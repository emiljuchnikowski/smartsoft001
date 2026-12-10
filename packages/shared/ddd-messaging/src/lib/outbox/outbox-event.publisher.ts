import { Inject, Injectable, OnApplicationBootstrap } from '@nestjs/common';
import { EventBus, IEvent, IEventPublisher } from '@nestjs/cqrs';

import { IDomainEvent } from '@smartsoft001/ddd-domain';

import type { DddMessagingOptions } from '../ddd-messaging.options';
import {
  DDD_MESSAGING_OPTIONS,
  defaultTopicFor,
} from '../ddd-messaging.options';
import { serializeDomainEvent } from '../envelope/domain-event.serializer';
import { TransactionContext } from '../transaction/transaction.context';
import { IOutboxStore, OutboxEntry } from './outbox.store';

/**
 * The publisher of the EventBus once messaging is on: events go to the
 * outbox, in the transaction of the command when there is one, instead of
 * to the handlers of this process. The relay sends them to the broker, and
 * handlers get them back from there.
 */
@Injectable()
export class OutboxEventPublisher
  implements IEventPublisher, OnApplicationBootstrap
{
  constructor(
    private readonly eventBus: EventBus,
    private readonly outbox: IOutboxStore,
    @Inject(DDD_MESSAGING_OPTIONS)
    private readonly options: DddMessagingOptions,
  ) {}

  onApplicationBootstrap(): void {
    this.eventBus.publisher = this;
  }

  publish<T extends IEvent>(event: T): Promise<void> {
    return this.publishAll([event]);
  }

  async publishAll<T extends IEvent>(events: T[]): Promise<void> {
    if (events.length === 0) return;

    const createdAt = new Date();
    const entries = events.map((event, sequence): OutboxEntry => {
      const envelope = serializeDomainEvent(
        event as unknown as IDomainEvent<unknown>,
        this.options.source,
      );

      return {
        ...envelope,
        topic: (this.options.topicFor ?? defaultTopicFor)(envelope.type),
        key: envelope.aggregateId,
        createdAt,
        sequence,
        sentAt: null,
        attempts: 0,
        lastError: null,
        blockedAt: null,
      };
    });

    await this.outbox.add(entries, TransactionContext.current());
  }
}
