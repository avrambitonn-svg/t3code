// The public broker sees an opaque topic and traffic metadata. Never publish room codes.
import { Client, Message } from "paho-mqtt";
export async function openRelay(
  code: string,
  guest: boolean,
  hooks: {
    departed: () => void;
    waiting: () => void;
    ready: (send: (text: string) => Promise<void>) => void;
    message: (text: string) => void;
    failed: () => void;
    signal: AbortSignal;
  },
) {
  const encode = (s: string) => new TextEncoder().encode(s);
  const digest = (prefix: string) => crypto.subtle.digest("SHA-256", encode(prefix + code));
  const key = await crypto.subtle.importKey("raw", await digest("room-key-v1"), "AES-GCM", false, [
    "encrypt",
    "decrypt",
  ]);
  const topic =
    "yachad/1/" +
    Array.from(new Uint8Array(await digest("room-path-v1")), (x) =>
      x.toString(16).padStart(2, "0"),
    ).join("");
  if (hooks.signal.aborted) return;
  const client = new Client(
    "wss://broker.emqx.io:8084/mqtt",
    crypto.randomUUID().replaceAll("-", "").slice(0, 22),
  );
  const me = crypto.randomUUID();
  let other = "",
    ready = false,
    sent = 0,
    received = 0,
    last = Date.now();
  const out = topic + (guest ? "/guest" : "/host"),
    incoming = topic + (guest ? "/host" : "/guest");
  const fail = () => {
    if (!hooks.signal.aborted) hooks.failed();
  };
  let lastSent = 0;
  let outgoing = Promise.resolve(),
    incomingQueue = Promise.resolve();
  async function encrypt(body: Uint8Array<ArrayBuffer>) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ciphertext = await crypto.subtle.encrypt(
      { name: "AES-GCM", iv, additionalData: encode(out) },
      key,
      body,
    );
    const bytes = new Uint8Array(12 + ciphertext.byteLength);
    bytes.set(iv);
    bytes.set(new Uint8Array(ciphertext), 12);
    return bytes;
  }
  const goodbye = (await encrypt(encode(JSON.stringify([me, "", 0, "bye", ""])))).buffer;
  const willMessage = new Message(goodbye);
  willMessage.destinationName = out;
  willMessage.qos = 1;
  if (hooks.signal.aborted) return;
  let joinFrame: ArrayBuffer | undefined;
  const retry = setInterval(() => {
    if (!ready && joinFrame) {
      try {
        client.send(out, joinFrame, 1, false);
      } catch {
        fail();
      }
    }
  }, 3500);
  function send(type: string, text = "") {
    const body = encode(JSON.stringify([me, other, ++sent, type, text]));
    outgoing = outgoing.then(async () => {
      if (hooks.signal.aborted) return;
      // Space out bursts of status and transcript packets on the shared broker.
      const delay = 200 - (Date.now() - lastSent);
      if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
      lastSent = Date.now();
      const bytes = await encrypt(body);
      if (type === "join") joinFrame = bytes.buffer;
      if (!hooks.signal.aborted) client.send(out, bytes.buffer, 1, false);
    });
    return outgoing;
  }
  const pulse = setInterval(() => {
    if (!ready) return;
    if (Date.now() - last > 95000) hooks.departed();
    else void send("ping").catch(fail);
  }, 25000);
  hooks.signal.addEventListener(
    "abort",
    () => {
      clearInterval(pulse);
      clearInterval(retry);
      if (ready) {
        try {
          client.send(out, goodbye, 1, false);
        } catch {
          /* lost */
        }
      }
      try {
        client.disconnect();
      } catch {
        /* socket closed */
      }
    },
    { once: true },
  );
  client.onConnectionLost = fail;
  client.onMessageArrived = (msg) => {
    if (msg.retained || msg.payloadBytes.length > 230000) return;
    const bytes = new Uint8Array(msg.payloadBytes);
    incomingQueue = incomingQueue
      .then(async () => {
        const raw = await crypto.subtle
          .decrypt(
            { name: "AES-GCM", iv: bytes.slice(0, 12), additionalData: encode(incoming) },
            key,
            bytes.slice(12),
          )
          .catch(() => null);
        if (!raw || hooks.signal.aborted) return;
        const [from, to, seq, type, text] = JSON.parse(new TextDecoder().decode(raw));
        if (type === "bye" && other === from) {
          hooks.departed();
          return;
        }
        if (!guest && !ready && !other && type === "join" && to === "") {
          other = from;
          received = seq;
          await send("welcome");
          return;
        }
        if (to !== me || seq <= received || (other && other !== from)) return;
        if (seq !== received + 1) return fail();
        received = seq;
        last = Date.now();
        if (!ready) {
          if (guest && type === "welcome") {
            other = from;
            await send("ack");
          } else if (guest || type !== "ack" || !other) return;
          clearInterval(retry);
          ready = true;
          hooks.ready((payload) => send("data", payload));
          return;
        }
        if (type === "data" && typeof text === "string") hooks.message(text);
      })
      .catch(fail);
  };
  client.connect({
    willMessage,
    useSSL: true,
    mqttVersion: 4,
    timeout: 15,
    keepAliveInterval: 30,
    onFailure: fail,
    onSuccess: () => {
      if (hooks.signal.aborted) {
        client.disconnect();
        return;
      }
      client.subscribe(incoming, {
        qos: 1,
        onFailure: fail,
        onSuccess: () => {
          if (guest) void send("join").catch(fail);
          else hooks.waiting();
        },
      });
    },
  });
}
