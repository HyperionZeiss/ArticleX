import amqplib, { type Channel, type Connection, type ConsumeMessage } from "amqplib";
import type { Logger } from "winston";

const maxConnectAttempts = 12;
const baseRetryDelayMs = 1000;
const maxRetryDelayMs = 5000;

export interface RabbitMessageEnvelope {
  eventType: string;
  payload: unknown;
  occurredAt: string;
}

export class RabbitMQClient {
  private connection?: Connection;
  private channel?: Channel;

  constructor(
    private readonly url: string,
    private readonly exchange: string,
    private readonly logger?: Logger,
  ) {}

  async connect() {
    if (this.channel) {
      return;
    }

    let connection: Connection | undefined;
    let channel: Channel | undefined;

    for (let attempt = 1; attempt <= maxConnectAttempts; attempt += 1) {
      try {
        connection = await amqplib.connect(this.url);
        channel = await connection.createChannel();
        await channel.assertExchange(this.exchange, "topic", { durable: true });
        break;
      } catch (error) {
        await channel?.close().catch(() => undefined);
        await connection?.close().catch(() => undefined);

        channel = undefined;
        connection = undefined;

        if (attempt === maxConnectAttempts) {
          throw error;
        }

        const retryDelayMs = Math.min(baseRetryDelayMs * attempt, maxRetryDelayMs);
        this.logger?.warn(
          `RabbitMQ connection failed. Retrying in ${retryDelayMs}ms (${attempt}/${maxConnectAttempts})`,
        );
        await delay(retryDelayMs);
      }
    }

    if (!connection || !channel) {
      throw new Error("RabbitMQ connection not initialized");
    }

    this.connection = connection;
    this.channel = channel;

    connection.on("close", () => {
      this.logger?.warn("RabbitMQ connection closed");
      this.channel = undefined;
      this.connection = undefined;
    });

    this.logger?.info(`RabbitMQ connected to exchange ${this.exchange}`);
  }

  async publish(routingKey: string, payload: unknown) {
    await this.connect();

    const envelope: RabbitMessageEnvelope = {
      eventType: routingKey,
      payload,
      occurredAt: new Date().toISOString(),
    };

    this.channel?.publish(
      this.exchange,
      routingKey,
      Buffer.from(JSON.stringify(envelope)),
      { persistent: true },
    );
  }

  async subscribe(
    queue: string,
    bindingKeys: string[],
    onMessage: (payload: RabbitMessageEnvelope) => Promise<void>,
  ) {
    await this.connect();

    const channel = this.channel;
    if (!channel) {
      throw new Error("RabbitMQ channel not initialized");
    }

    await channel.assertQueue(queue, { durable: true });

    for (const key of bindingKeys) {
      await channel.bindQueue(queue, this.exchange, key);
    }

    await channel.consume(queue, async (msg: ConsumeMessage | null) => {
      if (!msg) {
        return;
      }

      try {
        const envelope = JSON.parse(msg.content.toString()) as RabbitMessageEnvelope;
        await onMessage(envelope);
        channel.ack(msg);
      } catch (error) {
        this.logger?.error(`RabbitMQ consume error: ${String(error)}`);
        channel.nack(msg, false, false);
      }
    });
  }

  async close() {
    await this.channel?.close();
    await this.connection?.close();
  }
}

function delay(milliseconds: number) {
  return new Promise<void>((resolve) => {
    setTimeout(resolve, milliseconds);
  });
}
