declare module "amqplib" {
  export interface ConsumeMessage {
    content: Buffer;
  }

  export interface Channel {
    assertExchange(
      exchange: string,
      type: string,
      options?: { durable?: boolean },
    ): Promise<unknown>;
    publish(
      exchange: string,
      routingKey: string,
      content: Buffer,
      options?: { persistent?: boolean },
    ): boolean;
    assertQueue(queue: string, options?: { durable?: boolean }): Promise<unknown>;
    bindQueue(queue: string, exchange: string, pattern: string): Promise<unknown>;
    consume(
      queue: string,
      onMessage: (message: ConsumeMessage | null) => void | Promise<void>,
    ): Promise<unknown>;
    ack(message: ConsumeMessage): void;
    nack(message: ConsumeMessage, allUpTo?: boolean, requeue?: boolean): void;
    close(): Promise<void>;
  }

  export interface Connection {
    createChannel(): Promise<Channel>;
    on(event: "close", listener: () => void): void;
    close(): Promise<void>;
  }

  export function connect(url: string): Promise<Connection>;

  const amqplib: {
    connect: typeof connect;
  };

  export default amqplib;
}
