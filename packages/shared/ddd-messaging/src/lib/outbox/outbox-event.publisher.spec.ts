import { Injectable } from '@nestjs/common';
import {
  CqrsModule,
  EventBus,
  EventsHandler,
  IEventHandler,
} from '@nestjs/cqrs';
import { Test, TestingModule } from '@nestjs/testing';

import { IDomainEvent } from '@smartsoft001/ddd-domain';
import { ITransaction } from '@smartsoft001/domain-core';

import {
  DDD_MESSAGING_OPTIONS,
  DddMessagingOptions,
} from '../ddd-messaging.options';
import { TransactionContext } from '../transaction/transaction.context';
import { InMemoryOutboxStore } from './in-memory-outbox.store';
import { OutboxEventPublisher } from './outbox-event.publisher';
import { IOutboxStore } from './outbox.store';

class OrderPackedEvent implements IDomainEvent {
  readonly name = 'orders.OrderPacked';
  readonly occurredAt = new Date();

  constructor(
    readonly aggregateId: string,
    readonly boxes: number,
  ) {}
}

class LooseEvent implements IDomainEvent {
  readonly occurredAt = new Date();

  constructor(
    readonly name: string,
    readonly aggregateId: string,
  ) {}
}

@EventsHandler(OrderPackedEvent)
@Injectable()
class OrderPackedProbe implements IEventHandler<OrderPackedEvent> {
  readonly handled: OrderPackedEvent[] = [];

  handle(event: OrderPackedEvent): void {
    this.handled.push(event);
  }
}

describe('ddd-messaging: OutboxEventPublisher', () => {
  let moduleRef: TestingModule;
  let eventBus: EventBus;
  let store: InMemoryOutboxStore;

  const start = async (options: Partial<DddMessagingOptions> = {}) => {
    store = new InMemoryOutboxStore();
    moduleRef = await Test.createTestingModule({
      imports: [CqrsModule.forRoot()],
      providers: [
        OutboxEventPublisher,
        OrderPackedProbe,
        { provide: IOutboxStore, useValue: store },
        {
          provide: DDD_MESSAGING_OPTIONS,
          useValue: {
            source: 'orders',
            groupId: 'orders-test',
            subscribe: [],
            imports: [],
            ...options,
          },
        },
      ],
    }).compile();
    await moduleRef.init();
    eventBus = moduleRef.get(EventBus, { strict: false });
  };

  afterEach(async () => {
    await moduleRef.close();
  });

  it('writes published events to the outbox instead of the in-process bus', async () => {
    await start();

    await eventBus.publishAll([
      new OrderPackedEvent('o1', 2),
      new OrderPackedEvent('o1', 3),
    ]);
    await new Promise((resolve) => setImmediate(resolve));

    expect(moduleRef.get(OrderPackedProbe).handled).toEqual([]);
    expect(await store.findUnsent(10)).toEqual([
      expect.objectContaining({
        topic: 'orders',
        key: 'o1',
        type: 'orders.OrderPacked',
        aggregateId: 'o1',
        source: 'orders',
        data: { boxes: 2 },
        sequence: 0,
        createdAt: expect.any(Date),
        sentAt: null,
        attempts: 0,
        lastError: null,
        blockedAt: null,
      }),
      expect.objectContaining({ data: { boxes: 3 }, sequence: 1 }),
    ]);
  });

  it('passes the transaction from the context to the store', async () => {
    await start();
    const add = jest.spyOn(store, 'add');
    const transaction: ITransaction = { connection: 'session-1' };

    await TransactionContext.run(transaction, () =>
      eventBus.publishAll([new OrderPackedEvent('o1', 2)]),
    );

    expect(add).toHaveBeenCalledWith([expect.anything()], transaction);
  });

  it('writes an event published outside a command on its own', async () => {
    await start();
    const add = jest.spyOn(store, 'add');

    await eventBus.publish(new OrderPackedEvent('o1', 2));

    expect(add).toHaveBeenCalledWith(
      [expect.objectContaining({ sequence: 0 })],
      undefined,
    );
  });

  it('sends an event to the topic of the module in its type', async () => {
    await start({ source: 'orders-api' });

    await eventBus.publishAll([new OrderPackedEvent('o1', 2)]);

    expect(await store.findUnsent(10)).toEqual([
      expect.objectContaining({
        topic: 'orders',
        type: 'orders.OrderPacked',
        source: 'orders-api',
      }),
    ]);
  });

  it.each(['OrderPaid', '.OrderPaid'])(
    'refuses the type "%s" without a module prefix and adds nothing to the outbox',
    async (type) => {
      await start({ source: 'orders-api' });

      await expect(
        eventBus.publishAll([new LooseEvent(type, 'o1')]),
      ).rejects.toThrow(`Event type "${type}" has no module prefix`);

      expect(await store.findUnsent(10)).toEqual([]);
    },
  );

  it('lets topicFor choose the topic of every type', async () => {
    await start({ topicFor: () => 'audit' });

    await eventBus.publishAll([
      new OrderPackedEvent('o1', 2),
      new LooseEvent('OrderPaid', 'o2'),
    ]);

    expect(await store.findUnsent(10)).toEqual([
      expect.objectContaining({ topic: 'audit', type: 'orders.OrderPacked' }),
      expect.objectContaining({ topic: 'audit', type: 'OrderPaid' }),
    ]);
  });

  it('writes nothing for an empty list of events', async () => {
    await start();
    const add = jest.spyOn(store, 'add');

    await eventBus.publishAll([]);

    expect(add).not.toHaveBeenCalled();
  });
});
