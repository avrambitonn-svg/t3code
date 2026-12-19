declare module "paho-mqtt" {
  export class Client {
    constructor(url: string, id: string);
    onConnectionLost: () => void;
    onMessageArrived: (message: { payloadBytes: Uint8Array; retained: boolean }) => void;
    connect(options: {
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
