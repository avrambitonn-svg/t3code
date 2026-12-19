// The public broker sees an opaque topic and traffic metadata. Never publish room codes.
import { Client } from "paho-mqtt";
export async function openRelay(
  code: string,
  guest: boolean,
  hooks: {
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
  function send(type: string, text = "") {
    const body = encode(JSON.stringify([me, other, ++sent, type, text]));
    outgoing = outgoing.then(async () => {
      if (hooks.signal.aborted) return;
      // Space out bursts of status and transcript packets on the shared broker.
      const delay = 200 - (Date.now() - lastSent);
      if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
      lastSent = Date.now();
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const ciphertext = await crypto.subtle.encrypt(
        { name: "AES-GCM", iv, additionalData: encode(out) },
        key,
        body,
      );
      const bytes = new Uint8Array(12 + ciphertext.byteLength);
      bytes.set(iv);
      bytes.set(new Uint8Array(ciphertext), 12);
      if (!hooks.signal.aborted) client.send(out, bytes.buffer, 1, false);
    });
    return outgoing;
  }
  const pulse = setInterval(() => {
    if (!ready) return;
    if (Date.now() - last > 95000) fail();
    else void send("ping").catch(fail);
  }, 25000);
  hooks.signal.addEventListener(
    "abort",
    () => {
      clearInterval(pulse);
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
          ready = true;
          hooks.ready((payload) => send("data", payload));
          return;
        }
        if (type === "data" && typeof text === "string") hooks.message(text);
      })
      .catch(fail);
  };
  client.connect({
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
