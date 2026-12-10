import { KafkaJS } from '@confluentinc/kafka-javascript';
import { Logger } from '@nestjs/common';

import {
  IMessageTransport,
  PermanentTransportError,
  TransportMessage,
  TransportSubscription,
  settledWithin,
} from '@smartsoft001/ddd-messaging';

/** Options of `KafkaTransport` and `DddMessagingKafkaModule.forRoot`. */
export interface KafkaTransportOptions {
  /** The bootstrap brokers, `host:port`. */
  brokers: string[];
  /** The name of the client in the logs and quotas of the brokers. */
  clientId: string;
  /**
   * Where a consumer group starts the first time: at the earliest offset
   * (`true`, the default), so it misses nothing sent before it joined, or
   * at the end of the topic (`false`), so a service that joins a topic with
   * a long history does not handle that history.
   */
  fromBeginning?: boolean;
}

const { ErrorCodes } = KafkaJS;

/** Refusals that sending the same message again does not change. */
const PERMANENT_ERRORS = new Set<number>([
  ErrorCodes.ERR_MSG_SIZE_TOO_LARGE,
  ErrorCodes.ERR_RECORD_LIST_TOO_LARGE,
  ErrorCodes.ERR_INVALID_RECORD,
  ErrorCodes.ERR__INVALID_ARG,
  ErrorCodes.ERR_UNKNOWN_TOPIC_OR_PART,
  ErrorCodes.ERR__UNKNOWN_TOPIC,
  ErrorCodes.ERR_TOPIC_EXCEPTION,
  ErrorCodes.ERR_TOPIC_AUTHORIZATION_FAILED,
  ErrorCodes.ERR_CLUSTER_AUTHORIZATION_FAILED,
]);

const codesOf = (error: unknown): number[] => {
  const { code, errors } = error as { code?: unknown; errors?: unknown };
  const nested = Array.isArray(errors) ? errors.flatMap(codesOf) : [];

  return typeof code === 'number' ? [code, ...nested] : nested;
};

const isPermanent = (error: unknown): boolean =>
  codesOf(error).some((code) => PERMANENT_ERRORS.has(code));

/** A fatal error leaves an idempotent producer unusable for good. */
const isFatal = (error: unknown): boolean => {
  const { fatal, isFatal, code } = error as {
    fatal?: unknown;
    isFatal?: unknown;
    code?: unknown;
  };
  return fatal === true || isFatal === true || code === ErrorCodes.ERR__FATAL;
};

/** A header given more than once keeps its last value. */
const toHeaders = (headers: KafkaJS.IHeaders | undefined) =>
  Object.fromEntries(
    Object.entries(headers ?? {}).flatMap(([name, value]) => {
      const last = Array.isArray(value) ? value[value.length - 1] : value;
      return last === undefined ? [] : [[name, last.toString()]];
    }),
  ) as Record<string, string>;

/** How long `close()` waits for the clients to disconnect. */
const CLOSE_WAIT_MS = 5000;

interface ProducerConnection {
  client: KafkaJS.Producer;
  ready: Promise<KafkaJS.Producer>;
}

/**
 * Messages through Kafka on `@confluentinc/kafka-javascript` (its KafkaJS
 * API). The producer is idempotent and waits for all in-sync replicas. A
 * consumer group starts from the earliest offset the first time unless
 * `fromBeginning` is false, and commits the offset of a message only after
 * `onMessage` resolved; when `onMessage` rejects, the same message comes
 * again.
 */
export class KafkaTransport extends IMessageTransport {
  private readonly logger = new Logger(KafkaTransport.name);
  private readonly kafka: KafkaJS.Kafka;
  private readonly fromBeginning: boolean;
  private readonly consumers: KafkaJS.Consumer[] = [];
  private producer?: ProducerConnection;

  constructor(options: KafkaTransportOptions) {
    super();
    this.fromBeginning = options.fromBeginning ?? true;
    this.kafka = new KafkaJS.Kafka({
      kafkaJS: {
        brokers: options.brokers,
        clientId: options.clientId,
        logLevel: KafkaJS.logLevel.WARN,
      },
    });
  }

  async publish(topic: string, messages: TransportMessage[]): Promise<void> {
    const connecting = this.connectedProducer();
    const producer = await connecting.ready;

    try {
      await producer.send({
        topic,
        messages: messages.map(({ key, value, headers }) => ({
          key,
          value,
          headers,
        })),
      });
    } catch (error) {
      // The next publish builds a new producer.
      if (isFatal(error)) {
        if (this.producer === connecting) this.producer = undefined;
        await producer.disconnect().catch(() => undefined);
      }
      if (isPermanent(error)) {
        throw new PermanentTransportError(
          `Kafka refused a message for ${topic}: ${(error as Error).message}`,
        );
      }
      throw error;
    }
  }

  async subscribe({
    topics,
    groupId,
    onMessage,
  }: TransportSubscription): Promise<void> {
    const consumer = this.kafka.consumer({
      kafkaJS: {
        groupId,
        fromBeginning: this.fromBeginning,
        autoCommit: false,
      },
    });
    this.consumers.push(consumer);

    try {
      await consumer.connect();
      await consumer.subscribe({ topics });
      await consumer.run({
        eachMessage: async ({ topic, partition, message }) => {
          await onMessage({
            topic,
            key: message.key?.toString() ?? '',
            value: message.value?.toString() ?? '',
            headers: toHeaders(message.headers),
          });
          await consumer.commitOffsets([
            {
              topic,
              partition,
              offset: (BigInt(message.offset) + 1n).toString(),
            },
          ]);
        },
      });
    } catch (error) {
      // A consumer that did not start is let go at once, so attempts to
      // subscribe again do not pile up open clients.
      const index = this.consumers.indexOf(consumer);
      if (index >= 0) this.consumers.splice(index, 1);
      await consumer.disconnect().catch(() => undefined);
      throw error;
    }
  }

  async close(): Promise<void> {
    const clients: (KafkaJS.Consumer | KafkaJS.Producer)[] =
      this.consumers.splice(0);
    if (this.producer) clients.push(this.producer.client);
    this.producer = undefined;

    // A client that still connects to a broker that does not answer stops
    // retrying on disconnect, but finishes the attempt in flight first, which
    // takes seconds; the shutdown does not wait for it longer than this.
    const disconnected = Promise.all(
      clients.map((client) => client.disconnect()),
    );
    if (await settledWithin(disconnected, CLOSE_WAIT_MS)) {
      await disconnected;
      return;
    }
    disconnected.catch(() => undefined);
    this.logger.warn(
      `Kafka clients still disconnecting after ${CLOSE_WAIT_MS} ms; closing without waiting for them`,
    );
  }

  private connectedProducer(): ProducerConnection {
    if (!this.producer) {
      const client = this.kafka.producer({
        kafkaJS: { idempotent: true, acks: -1 },
      });
      const connection: ProducerConnection = {
        client,
        ready: client.connect().then(() => client),
      };
      // A failed connection is tried again on the next publish.
      connection.ready.catch(() => {
        if (this.producer === connection) this.producer = undefined;
      });
      this.producer = connection;
    }

    return this.producer;
  }
}
