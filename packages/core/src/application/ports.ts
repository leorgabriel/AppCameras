/**
 * What each environment (Node, React Native) must provide. The protocol code uses
 * nothing else, so it runs unchanged in the server and in the app.
 */
export type TcpConnection = {
  write(data: Uint8Array): void;
  onData(handler: (data: Uint8Array) => void): void;
  onClose(handler: (error?: Error) => void): void;
  close(): void;
};

export type UdpPair = {
  /** RTP port; RTCP is port + 1. */
  port: number;
  onRtp(handler: (data: Uint8Array, from: string) => void): void;
  send(data: Uint8Array, port: number, host: string): void;
  close(): void;
};

export type Platform = {
  connect(host: string, port: number, timeoutMs: number): Promise<TcpConnection>;
  openUdpPair(): Promise<UdpPair>;
  md5(text: string): string;
};

export const sleep = (ms: number): Promise<void> => new Promise(resolve => setTimeout(resolve, ms));
