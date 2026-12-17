import {
  Inject,
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnApplicationShutdown,
} from '@nestjs/common';
import { DiscoveryService } from '@nestjs/core';
import { EventBus, IEvent } from '@nestjs/cqrs';

import { IUnitOfWork } from '@smartsoft001/domain-core';

import type { DddMessagingOptions } from '../ddd-messaging.options';
import {
  DDD_MESSAGING_OPTIONS,
  DEFAULT_CONSUMER_OPTIONS,
} from '../ddd-messaging.options';
import { deserializeDomainEvent } from '../envelope/domain-event.serializer';
import { MessageEnvelope } from '../envelope/message-envelope';
import { settledWithin } from '../settled-within';
import { TransactionContext } from '../transaction/transaction.context';
import {
  IMessageTransport,
  PermanentTransportError,
  ReceivedMessage,
} from '../transport/message-transport';
import { DuplicateMessageError, IInboxStore } from './inbox.store';
import {
  IMessageHandler,
  ON_MESSAGE_METADATA,
  OnMessageMetadata,
} from './on-message.decorator';

interface MessageHandler extends OnMessageMetadata {
  instance: IMessageHandler<object>;
}

interface ReadMessage {
  id: string;
  type: string;
  payload: object;
}

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** A message on a topic without a mapper that cannot be an event envelope. */
class UnreadableEnvelopeError extends Error {}

/** A value that is not a JSON object: there is no event in it to lose. */
class NoEventError extends UnreadableEnvelopeError {}

/**
 * Reads the subscribed topics. For every message it runs each `@OnMessage`
 * handler of the message's class once: in a unit of work, after an inbox
 * entry that makes a repeated delivery a no-op. A handler that keeps
 * failing goes to `<topic>.dlq`, and so does at once a message the mapper
 * of its topic cannot read (header `handler: 'mapper'`) or, on a topic
 * without a mapper, a value that is not a JSON object or an envelope of a
 * registered event without an id (header `handler: 'envelope'`). A message
 * its mapper leaves out is skipped quietly; a JSON object no registered type
 * gives a class to is skipped with a warning. Then the message goes on to
 * the `@EventsHandler` handlers and sagas of the EventBus, without a
 * guarantee. The transport takes the message as handled only when this
 * resolves, so a message the dead letter topic does not take comes again and
 * holds the ones behind it, except a value that is not a JSON object: it
 * holds no event, so it is skipped once the broker refuses it for good.
 *
 * A broker that is down at start does not stop the service: the start waits
 * for the subscription for `startWaitMs` at most, and the subscription is
 * tried again in the background until it succeeds.
 */
@Injectable()
export class MessageConsumer
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly logger = new Logger(MessageConsumer.name);
  private readonly settings: typeof DEFAULT_CONSUMER_OPTIONS;
  private handlers: MessageHandler[] = [];
  private stopped = false;
  private retry: {
    timer: ReturnType<typeof setTimeout>;
    wake: () => void;
  } | null = null;

  constructor(
    private readonly discovery: DiscoveryService,
    private readonly transport: IMessageTransport,
    private readonly inbox: IInboxStore,
    private readonly unitOfWork: IUnitOfWork,
    private readonly eventBus: EventBus,
    @Inject(DDD_MESSAGING_OPTIONS)
    private readonly options: DddMessagingOptions,
  ) {
    this.settings = { ...DEFAULT_CONSUMER_OPTIONS, ...options.consumer };
  }

  async onApplicationBootstrap(): Promise<void> {
    this.handlers = this.discovery
      .getProviders()
      .filter(
        ({ instance, metatype }) =>
          instance &&
          typeof metatype === 'function' &&
          Reflect.getMetadata(ON_MESSAGE_METADATA, metatype),
      )
      .map(({ instance, metatype }) => ({
        ...(Reflect.getMetadata(
          ON_MESSAGE_METADATA,
          metatype as object,
        ) as OnMessageMetadata),
        instance: instance as IMessageHandler<object>,
      }));

    if (this.options.subscribe.length === 0) return;

    await settledWithin(this.subscribeUntilDone(), this.settings.startWaitMs);
  }

  onApplicationShutdown(): void {
    this.stopped = true;
    if (this.retry) {
      clearTimeout(this.retry.timer);
      this.retry.wake();
    }
  }

  private async subscribeUntilDone(): Promise<void> {
    const { subscribe: topics, groupId } = this.options;

    for (let attempt = 1; !this.stopped; attempt += 1) {
      try {
        await this.transport.subscribe({
          topics,
          groupId,
          onMessage: (message) => this.handle(message),
        });
        if (attempt > 1) {
          this.logger.log(
            `Subscribed to ${topics.join(', ')} after ${attempt} attempts`,
          );
        }
        return;
      } catch (error) {
        const wait = this.settings.subscribeRetryMs(attempt);
        this.logger.error(
          `Subscribing to ${topics.join(', ')} failed (attempt ${attempt}), trying again in ${wait} ms: ${String(error)}`,
        );
        await new Promise<void>((resolve) => {
          this.retry = { timer: setTimeout(resolve, wait), wake: resolve };
        });
        this.retry = null;
      }
    }
  }

  async handle(message: ReceivedMessage): Promise<void> {
    let read: ReadMessage | undefined;
    try {
      read = this.read(message);
    } catch (error) {
      // Reading the same message again cannot succeed, so it is not retried.
      await this.deadLetterUnread(message, error);
      return;
    }
    if (!read) {
      // A mapper that gives nothing leaves the message out on purpose.
      if (this.options.mappers?.[message.topic]) return;
      this.logger.warn(
        `Skipped a message on "${message.topic}" that no mapper or registered type gives a class to (type: ${message.headers['type'] ?? 'none'})`,
      );
      return;
    }

    for (const handler of this.handlers) {
      if (read.payload instanceof handler.messageClass) {
        await this.handleOnce(handler, read, message);
      }
    }

    this.eventBus.subject$.next(read.payload as IEvent);
  }

  private read(message: ReceivedMessage): ReadMessage | undefined {
    const mapper = this.options.mappers?.[message.topic];
    if (mapper) {
      const mapped = mapper(message);
      // Without an id the inbox would take every next message for a duplicate.
      if (mapped && (typeof mapped.id !== 'string' || mapped.id === '')) {
        throw new Error(
          `The mapper of "${message.topic}" gave a message without an id`,
        );
      }
      return (
        mapped && {
          id: mapped.id,
          type: mapped.message.constructor.name,
          payload: mapped.message,
        }
      );
    }

    // The errors name only the kind of the value: the dead letter carries its
    // text already, and a long one twice could make it larger than the broker
    // takes.
    let value: unknown;
    try {
      value = JSON.parse(message.value);
    } catch {
      throw new NoEventError('the value is not JSON');
    }
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
      const kind =
        value === null
          ? 'null'
          : Array.isArray(value)
            ? 'an array'
            : `a ${typeof value}`;
      throw new NoEventError(`the value is ${kind}, not an object`);
    }
    const envelope = value as MessageEnvelope;
    const event = deserializeDomainEvent(envelope);
    // Without an id the inbox would take every next one for a duplicate.
    if (event && (typeof envelope.id !== 'string' || envelope.id === '')) {
      throw new UnreadableEnvelopeError('the envelope has no id');
    }

    return event && { id: envelope.id, type: envelope.type, payload: event };
  }

  private async handleOnce(
    handler: MessageHandler,
    read: ReadMessage,
    message: ReceivedMessage,
  ): Promise<void> {
    for (let attempt = 1; ; attempt += 1) {
      try {
        await this.unitOfWork.scope((transaction) =>
          TransactionContext.run(transaction, async () => {
            await this.inbox.add(
              {
                id: `${read.id}:${handler.id}`,
                messageId: read.id,
                handler: handler.id,
                topic: message.topic,
                type: read.type,
                processedAt: new Date(),
              },
              transaction,
            );
            await handler.instance.handle(read.payload, {
              id: read.id,
              topic: message.topic,
            });
          }),
        );
        return;
      } catch (error) {
        if (error instanceof DuplicateMessageError) return;

        if (attempt >= this.settings.maxAttempts) {
          await this.deadLetter(message, handler.id, error, attempt);
          return;
        }
        await delay(this.settings.backoffMs(attempt));
      }
    }
  }

  // Throws when the dead letter topic cannot be written: the transport then
  // delivers the message again. Only a value without an event is let go when
  // the broker refuses its dead letter for good, or when it is a dead letter
  // itself: it must not stop the events behind it.
  private async deadLetterUnread(
    message: ReceivedMessage,
    error: unknown,
  ): Promise<void> {
    const reader =
      error instanceof UnreadableEnvelopeError ? 'envelope' : 'mapper';
    const reason = error instanceof Error ? error.message : String(error);
    const id = message.headers['id'] ?? message.key;
    const line =
      reader === 'mapper'
        ? `The mapper of "${message.topic}" could not read message ${id}: ${reason}`
        : `Message ${id} on "${message.topic}" is not an event envelope: ${reason}`;
    const noEvent = error instanceof NoEventError;

    if (noEvent && message.topic.endsWith('.dlq')) {
      this.logger.warn(
        `${line}; it is a dead letter already, so it is skipped`,
      );
      return;
    }

    try {
      await this.sendToDeadLetter(message, reader, reason, 1);
    } catch (refusal) {
      const skipped = noEvent && refusal instanceof PermanentTransportError;
      this.logger.error(
        `${line}; ${message.topic}.dlq did not take it${skipped ? ', so it is skipped' : ''}: ${String(refusal)}`,
      );
      if (skipped) return;
      throw refusal;
    }
    this.logger.error(`${line}; sent to ${message.topic}.dlq`);
  }

  // Throws when the dead letter topic cannot be written: the transport then
  // delivers the message again, and the inbox skips what already succeeded.
  private async deadLetter(
    message: ReceivedMessage,
    handlerId: string,
    error: unknown,
    attempts: number,
  ): Promise<void> {
    const reason = error instanceof Error ? error.message : String(error);
    this.logger.error(
      `Handler ${handlerId} gave up on message ${message.headers['id'] ?? message.key} after ${attempts} attempts: ${reason}`,
    );

    await this.sendToDeadLetter(message, handlerId, reason, attempts);
  }

  // Throws when the dead letter topic cannot be written: the transport then
  // delivers the message again.
  private async sendToDeadLetter(
    message: ReceivedMessage,
    handlerId: string,
    reason: string,
    attempts: number,
  ): Promise<void> {
    await this.transport.publish(`${message.topic}.dlq`, [
      {
        key: message.key,
        value: message.value,
        headers: {
          ...message.headers,
          handler: handlerId,
          error: reason,
          attempts: String(attempts),
        },
      },
    ]);
  }
}
