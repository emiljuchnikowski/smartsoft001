import { ModuleMetadata } from '@nestjs/common';

import { MessageMapper } from './transport/message-transport';

/** How an application connects its domain events to a broker. */
export interface DddMessagingOptions {
  /** The application that publishes; it goes to every envelope. */
  source: string;
  /** The consumer group of this service: each group gets a message once. */
  groupId: string;
  /** The topics this service reads, its own topic included when it reacts to its own events. */
  subscribe: string[];
  /**
   * Modules that provide IMessageTransport, IOutboxStore, IInboxStore,
   * ILeaseStore and IUnitOfWork.
   */
  imports: NonNullable<ModuleMetadata['imports']>;
  /**
   * The topic of every event type. By default the module prefix of the type
   * (`orders.OrderPaid` goes to `orders`); set it only for a topic that is
   * not a module.
   */
  topicFor?: (type: string) => string;
  /** Mappers of topics that carry messages of a foreign format. */
  mappers?: Record<string, MessageMapper>;
  relay?: {
    autoStart?: boolean;
    pollIntervalMs?: number;
    leaseTtlMs?: number;
    batchSize?: number;
    unsentWarningAfterMs?: number;
    maxAttempts?: number;
  };
  consumer?: {
    maxAttempts?: number;
    backoffMs?: (attempt: number) => number;
    /**
     * How long the start of the application waits for the subscription. A
     * broker that has not answered by then is tried again in the
     * background, so the service starts and its commands keep running.
     */
    startWaitMs?: number;
    /** The pause before the next attempt to subscribe. */
    subscribeRetryMs?: (attempt: number) => number;
  };
}

/** Injection token of the `DddMessagingOptions` that `DddMessagingModule.forRoot` was given. */
export const DDD_MESSAGING_OPTIONS = Symbol('DDD_MESSAGING_OPTIONS');

const MODULE_NAME = /^[a-z][a-z0-9-]*$/;

/**
 * The topic of an event type: its module, the text before the first dot.
 * The module has to be a module name (lowercase letters, digits and hyphens,
 * starting with a letter), so every broker accepts it as a topic. The
 * publisher calls this when the command writes the event to the outbox, so a
 * refused type fails the command before anything is committed.
 *
 * @throws `Error` when the type has no module prefix or the prefix is not a
 * module name.
 */
export function defaultTopicFor(type: string): string {
  const prefix = type.split('.', 1)[0];
  if (!type.includes('.') || prefix === '') {
    throw new Error(
      `Event type "${type}" has no module prefix, so it has no topic: name it <module>.<Aggregate><Fact> or set topicFor`,
    );
  }
  if (!MODULE_NAME.test(prefix)) {
    throw new Error(
      `Event type "${type}" starts with "${prefix}", which is not a module name (lowercase letters, digits and hyphens, starting with a letter): name it <module>.<Aggregate><Fact> or set topicFor`,
    );
  }

  return prefix;
}

/**
 * The relay settings used when `DddMessagingOptions.relay` leaves them out:
 * it starts with the application, reads the outbox every 5 s while it holds
 * a 15 s lease, sends at most 100 entries a turn, warns about entries unsent
 * for 5 minutes and blocks an entry after 5 failed attempts.
 */
export const DEFAULT_RELAY_OPTIONS = {
  autoStart: true,
  pollIntervalMs: 5000,
  leaseTtlMs: 15000,
  batchSize: 100,
  unsentWarningAfterMs: 300000,
  maxAttempts: 5,
};

/**
 * The consumer settings used when `DddMessagingOptions.consumer` leaves them
 * out: 5 attempts per message and handler with a back-off that doubles from
 * 100 ms up to 30 s, 10 s to wait for the subscriptions on start, and a
 * subscription retried after 1 s, doubling up to 30 s.
 */
export const DEFAULT_CONSUMER_OPTIONS = {
  maxAttempts: 5,
  backoffMs: (attempt: number) => Math.min(30000, 100 * 2 ** (attempt - 1)),
  startWaitMs: 10000,
  subscribeRetryMs: (attempt: number) =>
    Math.min(30000, 1000 * 2 ** (attempt - 1)),
};
