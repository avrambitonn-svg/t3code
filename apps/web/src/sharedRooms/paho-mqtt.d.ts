declare module "paho-mqtt" {
  export class Message {
    constructor(bytes: ArrayBuffer);
    destinationName: string;
    qos: number;
  }
  export class Client {
    constructor(url: string, id: string);
    onConnectionLost: () => void;
    onMessageArrived: (message: { payloadBytes: Uint8Array; retained: boolean }) => void;
    connect(options: {
      willMessage: Message;
      useSSL: boolean;
      mqttVersion: number;
      timeout: number;
      keepAliveInterval: number;
      onSuccess: () => void;
      onFailure: () => void;
    }): void;
    subscribe(
      topic: string,
      options: { qos: number; onSuccess: () => void; onFailure: () => void },
    ): void;
    send(topic: string, payload: ArrayBuffer, qos: number, retained: boolean): void;
    disconnect(): void;
  }
}
