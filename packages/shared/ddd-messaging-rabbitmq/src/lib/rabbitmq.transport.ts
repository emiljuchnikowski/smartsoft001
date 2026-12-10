import { Logger } from '@nestjs/common';
import {
  Channel,
  ChannelModel,
  ConfirmChannel,
  ConsumeMessage,
  RecoveringChannelModel,
  connect,
} from 'amqplib';

import {
  IMessageTransport,
  PermanentTransportError,
  TransportMessage,
  TransportSubscription,
  settledWithin,
} from '@smartsoft001/ddd-messaging';

/** Options of `RabbitMqTransport` and `DddMessagingRabbitMqModule.forRoot`. */
export interface RabbitMqTransportOptions {
  /** `amqp://user:password@host:5672/vhost` */
  url: string;
  /** The topic exchange of the messages; `ddd.events` unless given. */
  exchange?: string;
  /** The name of the connection in the management UI. */
  connectionName?: string;
  /**
   * The largest message body the broker takes (its `max_message_size`);
   * 16 MiB unless given, the default of RabbitMQ 4. A larger message is
   * refused here: sent, it would make the broker close the connection.
   */
  maxMessageBytes?: number;
}

/** The default `max_message_size` of RabbitMQ 4. */
export const DEFAULT_RABBITMQ_MAX_MESSAGE_BYTES = 16 * 1024 * 1024;

type ChannelError = Error & { code?: number };

interface Publisher {
  channel: ConfirmChannel;
  /** The error the broker closed the channel with, if it did. */
  closedBy?: ChannelError;
}

/** How one subscription is consumed. */
interface Consumer {
  /** The connection it is consumed on. */
  model: ChannelModel;
  channel: Channel;
  consumerTag: string;
  /** The deliveries whose `onMessage` has not finished yet. */
  running: Set<Promise<void>>;
}

/** How long `close` waits for the handlers that are running. */
const CLOSE_WAIT_MS = 5000;

/** What `publish` and `subscribe` of a closed transport reject with. */
const closedError = () => new Error('The RabbitMQ transport is closed');

/** Runs `step`; a channel or connection that is gone already fails it. */
const quietly = async (step: () => Promise<unknown>): Promise<void> => {
  try {
    await step();
  } catch {
    // Nothing to stop or close any more.
  }
};

const ACCESS_REFUSED = 403;
// Among others: a message larger than the broker allows.
const PRECONDITION_FAILED = 406;
const PERMANENT_CODES = new Set([ACCESS_REFUSED, PRECONDITION_FAILED]);

/** AMQP header values as strings. */
const toHeaders = (headers: Record<string, unknown> | undefined) =>
  Object.fromEntries(
    Object.entries(headers ?? {}).flatMap(([name, value]) =>
      value === undefined || value === null
        ? []
        : [[name, Buffer.isBuffer(value) ? value.toString() : String(value)]],
    ),
  ) as Record<string, string>;

/**
 * Messages through RabbitMQ on `amqplib`. A topic is a routing key of one
 * topic exchange; a group reads from its durable queue `<groupId>` with a
 * single active consumer, one message at a time, so the messages of a key
 * keep their order. A message is acknowledged after `onMessage` resolved
 * and goes back to the queue when it rejects. Messages are persistent and
 * published with broker confirms.
 *
 * Unlike a Kafka topic, an exchange keeps nothing for a routing key without
 * a queue: messages sent before a group first subscribed are lost for that
 * group. The dead letters of a subscribed topic are kept in the queue
 * `<topic>.dlq`, as Kafka keeps the topic `<topic>.dlq`.
 *
 * The connection is recovered after it is lost, and every subscription is
 * consumed again; at start, the transport gives up after five attempts. A
 * consumer the broker cancels or whose channel it closes while the
 * connection stays is consumed again on a new channel.
 *
 * `close` stops consuming, waits for the handlers that are running (5 s at
 * most) and closes their channels before the connection, so the broker has
 * their acknowledgements and does not deliver those messages again. What
 * those handlers send meanwhile goes out on the same connection. A closed
 * transport neither sends nor subscribes any more.
 */
export class RabbitMqTransport extends IMessageTransport {
  private readonly logger = new Logger(RabbitMqTransport.name);
  private readonly exchange: string;
  private readonly subscriptions: TransportSubscription[] = [];
  private readonly consumers = new Map<TransportSubscription, Consumer>();
  private readonly retries = new Map<
    TransportSubscription,
    ReturnType<typeof setTimeout>
  >();
  private connection?: Promise<RecoveringChannelModel>;
  private live?: ChannelModel;
  private publishing?: Promise<Publisher>;
  private sending: Promise<unknown> = Promise.resolve();
  private closed = false;

  constructor(private readonly options: RabbitMqTransportOptions) {
    super();
    this.exchange = options.exchange ?? 'ddd.events';
  }

  /**
   * Publishes one call at a time, so a refusal that closes the channel is
   * charged to the messages of the call that caused it.
   */
  publish(topic: string, messages: TransportMessage[]): Promise<void> {
    if (this.closed) return Promise.reject(closedError());

    const sent = this.sending.then(() => this.send(topic, messages));
    this.sending = sent.catch(() => undefined);
    return sent;
  }

  async subscribe(subscription: TransportSubscription): Promise<void> {
    if (this.closed) throw closedError();

    this.subscriptions.push(subscription);
    try {
      await this.connected();
    } catch (error) {
      // Forgotten, so that a later attempt does not consume it twice.
      this.subscriptions.splice(this.subscriptions.indexOf(subscription), 1);
      throw error;
    }

    // The first connection consumes every subscription in its setup.
    const model = this.live;
    if (model && this.consumers.get(subscription)?.model !== model) {
      await this.consume(model, subscription);
    }
  }

  async close(): Promise<void> {
    const consumers = [...this.consumers.values()];
    this.subscriptions.length = 0;
    this.consumers.clear();
    for (const retry of this.retries.values()) clearTimeout(retry);
    this.retries.clear();

    // No new deliveries; the handlers that are running finish and settle,
    // and what they send meanwhile (their dead letters) goes out on this
    // connection, so none is left open behind the transport.
    await Promise.all(
      consumers.map(({ channel, consumerTag }) =>
        quietly(() => channel.cancel(consumerTag)),
      ),
    );
    const running = Promise.all(
      consumers.flatMap((consumer) => [...consumer.running]),
    );
    if (!(await settledWithin(running, CLOSE_WAIT_MS))) {
      this.logger.warn(
        `RabbitMQ handlers still running after ${CLOSE_WAIT_MS} ms; closing without waiting for them`,
      );
    }

    this.closed = true;
    const connecting = this.connection;
    this.connection = undefined;
    this.publishing = undefined;
    this.live = undefined;

    // The broker confirms a channel close after every earlier frame of that
    // channel, the acknowledgements included.
    await Promise.all(
      consumers.map(({ channel }) => quietly(() => channel.close())),
    );

    const connection = await connecting?.catch(() => undefined);
    await connection?.close();
  }

  private async send(topic: string, messages: TransportMessage[]) {
    const maxBytes =
      this.options.maxMessageBytes ?? DEFAULT_RABBITMQ_MAX_MESSAGE_BYTES;
    const tooLarge = messages.find(
      ({ value }) => Buffer.byteLength(value) > maxBytes,
    );
    if (tooLarge) {
      throw new PermanentTransportError(
        `Message ${tooLarge.headers['id'] ?? ''} for ${topic} is larger than the ${maxBytes} bytes RabbitMQ takes`,
      );
    }

    const publisher = await this.publisher();

    try {
      for (const { key, value, headers } of messages) {
        publisher.channel.publish(this.exchange, topic, Buffer.from(value), {
          persistent: true,
          messageId: headers['id'],
          type: headers['type'],
          headers: { ...headers, key },
        });
      }
      await publisher.channel.waitForConfirms();
    } catch (error) {
      const cause = publisher.closedBy ?? (error as ChannelError);
      if (cause.code !== undefined && PERMANENT_CODES.has(cause.code)) {
        throw new PermanentTransportError(
          `RabbitMQ refused a message for ${topic}: ${cause.message}`,
        );
      }
      throw cause;
    }
  }

  private publisher(): Promise<Publisher> {
    if (!this.publishing) {
      const opening: Promise<Publisher> = (async () => {
        const connection = await this.connected();
        const channel = await connection.createConfirmChannel();
        const publisher: Publisher = { channel };

        channel.on('error', (error: ChannelError) => {
          publisher.closedBy = error;
          this.logger.warn(
            `RabbitMQ closed the publishing channel: ${error.message}`,
          );
        });
        // The next message opens a new channel.
        channel.on('close', () => {
          if (this.publishing === opening) this.publishing = undefined;
        });

        await channel.assertExchange(this.exchange, 'topic', { durable: true });
        return publisher;
      })();
      opening.catch(() => {
        if (this.publishing === opening) this.publishing = undefined;
      });
      this.publishing = opening;
    }

    return this.publishing;
  }

  private connected(): Promise<RecoveringChannelModel> {
    if (!this.connection) {
      const connecting = (async () => {
        const connection = await connect(this.options.url, {
          clientProperties: this.options.connectionName
            ? { connection_name: this.options.connectionName }
            : {},
          recovery: {
            waitForConnect: false,
            initialMaxRetries: 5,
            setup: (model: ChannelModel) => this.setUp(model),
          },
        });

        connection.on('error', (error: Error) =>
          this.logger.warn(`RabbitMQ connection error: ${error.message}`),
        );
        connection.on('disconnect', (error: Error) => {
          this.live = undefined;
          this.logger.warn(
            `RabbitMQ connection lost, reconnecting: ${error.message}`,
          );
        });
        connection.on('reconnect-failed', (error: Error) =>
          this.logger.error(`RabbitMQ gave up reconnecting: ${error.message}`),
        );

        return connection.waitForConnect();
      })();
      connecting.catch(() => {
        if (this.connection === connecting) this.connection = undefined;
      });
      this.connection = connecting;
    }

    return this.connection;
  }

  /** Runs after every successful connection, the first one included. */
  private async setUp(model: ChannelModel): Promise<void> {
    for (const subscription of this.subscriptions) {
      await this.consume(model, subscription);
    }
    this.live = model;
  }

  private async consume(
    model: ChannelModel,
    subscription: TransportSubscription,
  ): Promise<void> {
    const { topics, groupId, onMessage } = subscription;
    const channel = await model.createChannel();
    channel.on('error', (error: Error) =>
      this.logger.warn(
        `RabbitMQ closed the channel of ${groupId}: ${error.message}`,
      ),
    );

    const running = new Set<Promise<void>>();
    let consumerTag: string;
    try {
      await channel.assertExchange(this.exchange, 'topic', { durable: true });
      await channel.assertQueue(groupId, {
        durable: true,
        arguments: { 'x-single-active-consumer': true },
      });
      for (const topic of topics) {
        await channel.bindQueue(groupId, this.exchange, topic);
        await channel.assertQueue(`${topic}.dlq`, { durable: true });
        await channel.bindQueue(`${topic}.dlq`, this.exchange, `${topic}.dlq`);
      }
      await channel.prefetch(1);
      ({ consumerTag } = await channel.consume(groupId, (delivery) => {
        if (delivery) {
          const delivered = this.deliver(channel, delivery, onMessage);
          running.add(delivered);
          void delivered.finally(() => running.delete(delivered));
          return;
        }
        this.logger.warn(
          `RabbitMQ cancelled the consumer of ${groupId}; consuming again`,
        );
        // Its close consumes the subscription again.
        channel.close().catch(() => undefined);
      }));
    } catch (error) {
      await channel.close().catch(() => undefined);
      throw error;
    }

    // Closed while the connection stays (a cancelled consumer, a consumer
    // timeout): consume again on a new channel. After a lost connection the
    // recovery consumes every subscription again instead.
    channel.on('close', () => this.consumeAgain(model, subscription));
    this.consumers.set(subscription, { model, channel, consumerTag, running });
  }

  private consumeAgain(
    model: ChannelModel,
    subscription: TransportSubscription,
    attempt = 1,
  ): void {
    if (
      this.retries.has(subscription) ||
      !this.subscriptions.includes(subscription)
    ) {
      return;
    }

    const retry = setTimeout(
      () => {
        this.retries.delete(subscription);
        if (this.live !== model || !this.subscriptions.includes(subscription)) {
          return;
        }
        this.consume(model, subscription).catch((error: Error) => {
          this.logger.warn(
            `Consuming ${subscription.groupId} again failed: ${error.message}`,
          );
          this.consumeAgain(model, subscription, attempt + 1);
        });
      },
      Math.min(30000, 500 * 2 ** (attempt - 1)),
    );
    this.retries.set(subscription, retry);
  }

  private async deliver(
    channel: Channel,
    delivery: ConsumeMessage,
    onMessage: TransportSubscription['onMessage'],
  ): Promise<void> {
    const { key = '', ...headers } = toHeaders(delivery.properties.headers);

    try {
      await onMessage({
        topic: delivery.fields.routingKey,
        key,
        value: delivery.content.toString(),
        headers,
      });
    } catch {
      // Back to the head of the queue: the same message comes again.
      this.settle(() => channel.nack(delivery, false, true));
      return;
    }
    this.settle(() => channel.ack(delivery));
  }

  private settle(settle: () => void): void {
    try {
      settle();
    } catch {
      // The channel closed; the broker puts unsettled messages back.
    }
  }
}
