import { Injectable, Logger } from '@nestjs/common';
import { DiscoveryModule } from '@nestjs/core';
import {
  CommandBus,
  CommandHandler,
  CqrsModule,
  EventsHandler,
  ICommandHandler,
  IEventHandler,
} from '@nestjs/cqrs';
import { Test, TestingModule } from '@nestjs/testing';

import { DomainEvent, IDomainEvent } from '@smartsoft001/ddd-domain';
import { ITransaction, IUnitOfWork } from '@smartsoft001/domain-core';

import {
  DDD_MESSAGING_OPTIONS,
  DddMessagingOptions,
} from '../ddd-messaging.options';
import { serializeDomainEvent } from '../envelope/domain-event.serializer';
import { CommandTransactionWrapper } from '../transaction/command-transaction.wrapper';
import { InMemoryUnitOfWork } from '../transaction/in-memory.unit-of-work';
import { TransactionContext } from '../transaction/transaction.context';
import { InMemoryTransport } from '../transport/in-memory.transport';
import {
  IMessageTransport,
  PermanentTransportError,
  ReceivedMessage,
  TransportMessage,
  TransportSubscription,
} from '../transport/message-transport';
import { IInboxStore, InMemoryInboxStore } from './inbox.store';
import { MessageConsumer } from './message.consumer';
import { IMessageHandler, OnMessage } from './on-message.decorator';

@DomainEvent('ParcelDelivered')
class ParcelDeliveredEvent implements IDomainEvent {
  readonly name = 'ParcelDelivered';
  readonly occurredAt = new Date();

  constructor(
    readonly aggregateId: string,
    readonly courier: string,
  ) {}
}

@OnMessage(ParcelDeliveredEvent)
@Injectable()
class NotifyRecipientOnParcelDelivered implements IMessageHandler<ParcelDeliveredEvent> {
  readonly calls: Array<{
    event: ParcelDeliveredEvent;
    transaction?: ITransaction;
    context?: unknown;
  }> = [];

  async handle(event: ParcelDeliveredEvent, context?: unknown): Promise<void> {
    this.calls.push({
      event,
      transaction: TransactionContext.current(),
      context,
    });
  }
}

@OnMessage(ParcelDeliveredEvent, { id: 'close-parcel' })
@Injectable()
class CloseParcelOnParcelDelivered implements IMessageHandler<ParcelDeliveredEvent> {
  calls = 0;
  failing = false;

  async handle(): Promise<void> {
    this.calls += 1;
    if (this.failing) throw new Error('parcel store offline');
  }
}

@EventsHandler(ParcelDeliveredEvent)
@Injectable()
class ParcelDeliveredProbe implements IEventHandler<ParcelDeliveredEvent> {
  readonly handled: ParcelDeliveredEvent[] = [];

  handle(event: ParcelDeliveredEvent): void {
    this.handled.push(event);
  }
}

// A message of another system, mapped from its own format.
class InvoiceDownloaded {
  invoiceId!: string;
  total!: number;
}

class ConfirmInvoiceCommand {
  constructor(readonly invoiceId: string) {}
}

@CommandHandler(ConfirmInvoiceCommand)
@Injectable()
class ConfirmInvoiceCommandHandler implements ICommandHandler<ConfirmInvoiceCommand> {
  readonly confirmed: Array<{ invoiceId: string; transaction?: ITransaction }> =
    [];

  async execute(command: ConfirmInvoiceCommand): Promise<void> {
    this.confirmed.push({
      invoiceId: command.invoiceId,
      transaction: TransactionContext.current(),
    });
  }
}

@OnMessage(InvoiceDownloaded)
@Injectable()
class ConfirmOnInvoiceDownloaded implements IMessageHandler<InvoiceDownloaded> {
  readonly contexts: unknown[] = [];

  constructor(private readonly commandBus: CommandBus) {}

  async handle(message: InvoiceDownloaded, context?: unknown): Promise<void> {
    this.contexts.push(context);
    await this.commandBus.execute(new ConfirmInvoiceCommand(message.invoiceId));
  }
}

class CountingUnitOfWork extends InMemoryUnitOfWork {
  scopes = 0;

  override async scope(
    definition: (transaction: ITransaction) => Promise<void>,
  ): Promise<void> {
    this.scopes += 1;
    await super.scope(definition);
  }
}

// A broker that is down for the first `failures` attempts to subscribe.
class LateBrokerTransport extends InMemoryTransport {
  subscribeAttempts = 0;

  constructor(private readonly failures: number) {
    super(0);
  }

  override async subscribe(subscription: TransportSubscription): Promise<void> {
    this.subscribeAttempts += 1;
    if (this.subscribeAttempts <= this.failures) {
      throw new Error('broker unreachable');
    }
    await super.subscribe(subscription);
  }
}

// A broker that never answers a subscription.
class SilentBrokerTransport extends InMemoryTransport {
  override subscribe(): Promise<void> {
    return new Promise<void>(() => undefined);
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// Refuses to write the dead letter topic.
class NoDeadLetterTransport extends InMemoryTransport {
  constructor(
    redeliveryDelayMs: number,
    private readonly refusal = new Error('dead letter topic down'),
  ) {
    super(redeliveryDelayMs);
  }

  override async publish(
    topic: string,
    messages: TransportMessage[],
  ): Promise<void> {
    if (topic.endsWith('.dlq')) throw this.refusal;
    await super.publish(topic, messages);
  }
}

const messageOf = (
  event: ParcelDeliveredEvent,
  id = 'm-1',
): ReceivedMessage => {
  const envelope = { ...serializeDomainEvent(event, 'parcels'), id };
  return {
    topic: 'parcels',
    key: envelope.aggregateId,
    value: JSON.stringify(envelope),
    headers: { id, type: envelope.type },
  };
};

describe('ddd-messaging: MessageConsumer', () => {
  let moduleRef: TestingModule;
  let consumer: MessageConsumer;
  let transport: InMemoryTransport;
  let unitOfWork: CountingUnitOfWork;

  const start = async (
    useTransport = new InMemoryTransport(0),
    consumerOptions: DddMessagingOptions['consumer'] = {},
  ) => {
    transport = useTransport;
    unitOfWork = new CountingUnitOfWork();
    const options: DddMessagingOptions = {
      source: 'parcels',
      groupId: 'parcels-test',
      subscribe: ['parcels'],
      imports: [],
      consumer: {
        backoffMs: () => 0,
        subscribeRetryMs: () => 10,
        ...consumerOptions,
      },
      mappers: {
        'billing.downloaded': (message) => ({
          id: message.headers['id'],
          message: Object.assign(
            new InvoiceDownloaded(),
            JSON.parse(message.value),
          ),
        }),
        // A mapper that leaves every message out, like a payment that is not completed.
        'billing.ignored': () => undefined,
        // A mapper that reads the id from a field the sender does not send.
        'billing.renamed': (message) => ({
          id: JSON.parse(message.value).downloadId,
          message: Object.assign(
            new InvoiceDownloaded(),
            JSON.parse(message.value),
          ),
        }),
      },
    };
    moduleRef = await Test.createTestingModule({
      imports: [CqrsModule.forRoot(), DiscoveryModule],
      providers: [
        MessageConsumer,
        CommandTransactionWrapper,
        NotifyRecipientOnParcelDelivered,
        CloseParcelOnParcelDelivered,
        ParcelDeliveredProbe,
        ConfirmInvoiceCommandHandler,
        ConfirmOnInvoiceDownloaded,
        { provide: IMessageTransport, useValue: transport },
        { provide: IInboxStore, useValue: new InMemoryInboxStore() },
        { provide: IUnitOfWork, useValue: unitOfWork },
        { provide: DDD_MESSAGING_OPTIONS, useValue: options },
      ],
    }).compile();
    await moduleRef.init();
    consumer = moduleRef.get(MessageConsumer);
  };

  afterEach(async () => {
    await moduleRef.close();
    await transport.close();
    jest.restoreAllMocks();
  });

  it('calls every @OnMessage handler of the class once, inside a unit of work', async () => {
    await start();

    await consumer.handle(messageOf(new ParcelDeliveredEvent('p1', 'van-3')));

    const notify = moduleRef.get(NotifyRecipientOnParcelDelivered);
    expect(notify.calls).toHaveLength(1);
    expect(notify.calls[0].event).toBeInstanceOf(ParcelDeliveredEvent);
    expect(notify.calls[0].event).toMatchObject({
      aggregateId: 'p1',
      courier: 'van-3',
    });
    expect(notify.calls[0].transaction).toBeDefined();
    expect(moduleRef.get(CloseParcelOnParcelDelivered).calls).toBe(1);
    expect(unitOfWork.scopes).toBe(2);
  });

  it('skips a handler that already processed the message id', async () => {
    await start();
    const message = messageOf(new ParcelDeliveredEvent('p1', 'van-3'));

    await consumer.handle(message);
    await consumer.handle(message);

    expect(moduleRef.get(NotifyRecipientOnParcelDelivered).calls).toHaveLength(
      1,
    );
    expect(moduleRef.get(CloseParcelOnParcelDelivered).calls).toBe(1);
  });

  it('retries a failing handler and gives up after 5 attempts into <topic>.dlq', async () => {
    await start();
    moduleRef.get(CloseParcelOnParcelDelivered).failing = true;
    const message = messageOf(new ParcelDeliveredEvent('p1', 'van-3'));

    await consumer.handle(message);

    expect(moduleRef.get(CloseParcelOnParcelDelivered).calls).toBe(5);
    expect(transport.published('parcels.dlq')).toEqual([
      {
        key: 'p1',
        value: message.value,
        headers: {
          id: 'm-1',
          type: 'ParcelDelivered',
          handler: 'close-parcel',
          error: 'parcel store offline',
          attempts: '5',
        },
      },
    ]);
  });

  it('still runs the other handlers of a message once, also when it comes again from the dead letter topic', async () => {
    await start();
    const close = moduleRef.get(CloseParcelOnParcelDelivered);
    close.failing = true;
    await consumer.handle(messageOf(new ParcelDeliveredEvent('p1', 'van-3')));

    // Someone fixed the store and puts the dead letter back on its topic.
    close.failing = false;
    const [deadLetter] = transport.published('parcels.dlq');
    await transport.publish('parcels', [deadLetter]);
    await transport.drained();

    expect(moduleRef.get(NotifyRecipientOnParcelDelivered).calls).toHaveLength(
      1,
    );
    expect(close.calls).toBe(6);
  });

  it('puts the event on subject$ after the handlers', async () => {
    await start();

    await consumer.handle(messageOf(new ParcelDeliveredEvent('p1', 'van-3')));
    await new Promise((resolve) => setImmediate(resolve));

    const handled = moduleRef.get(ParcelDeliveredProbe).handled;
    expect(handled).toHaveLength(1);
    expect(handled[0]).toBeInstanceOf(ParcelDeliveredEvent);
  });

  it('logs and skips an unknown type', async () => {
    await start();
    const warn = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    const envelope = {
      ...serializeDomainEvent(
        new ParcelDeliveredEvent('p1', 'van-3'),
        'parcels',
      ),
      type: 'ParcelTeleported',
    };

    await consumer.handle({
      topic: 'parcels',
      key: 'p1',
      value: JSON.stringify(envelope),
      headers: { id: envelope.id, type: envelope.type },
    });

    expect(moduleRef.get(NotifyRecipientOnParcelDelivered).calls).toEqual([]);
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('ParcelTeleported'),
    );
  });

  it('maps a foreign message with the topic mapper and uses its id', async () => {
    await start();

    await consumer.handle({
      topic: 'billing.downloaded',
      key: 'inv-7',
      value: JSON.stringify({ invoiceId: 'inv-7', total: 120 }),
      headers: { id: 'billing-42' },
    });
    await consumer.handle({
      topic: 'billing.downloaded',
      key: 'inv-7',
      value: JSON.stringify({ invoiceId: 'inv-7', total: 120 }),
      headers: { id: 'billing-42' },
    });

    const confirmed = moduleRef.get(ConfirmInvoiceCommandHandler).confirmed;
    expect(confirmed).toHaveLength(1);
    expect(confirmed[0].invoiceId).toBe('inv-7');
    expect(confirmed[0].transaction).toBeDefined();
    expect(unitOfWork.scopes).toBe(2);
  });

  it('gives a handler the id and the topic of the message', async () => {
    await start();

    await consumer.handle(
      messageOf(new ParcelDeliveredEvent('p1', 'van-3'), 'm-7'),
    );
    await consumer.handle({
      topic: 'billing.downloaded',
      key: 'inv-7',
      value: JSON.stringify({ invoiceId: 'inv-7', total: 120 }),
      headers: { id: 'billing-42' },
    });

    expect(
      moduleRef.get(NotifyRecipientOnParcelDelivered).calls[0].context,
    ).toEqual({ id: 'm-7', topic: 'parcels' });
    expect(moduleRef.get(ConfirmOnInvoiceDownloaded).contexts).toEqual([
      { id: 'billing-42', topic: 'billing.downloaded' },
    ]);
  });

  it('puts a message its mapper cannot read on the dead letter topic at once and reads on', async () => {
    await start();
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);

    await consumer.handle({
      topic: 'billing.downloaded',
      key: 'inv-7',
      value: 'not json',
      headers: { id: 'billing-41' },
    });
    await consumer.handle({
      topic: 'billing.downloaded',
      key: 'inv-7',
      value: JSON.stringify({ invoiceId: 'inv-7', total: 120 }),
      headers: { id: 'billing-42' },
    });

    expect(transport.published('billing.downloaded.dlq')).toEqual([
      {
        key: 'inv-7',
        value: 'not json',
        headers: {
          id: 'billing-41',
          handler: 'mapper',
          error: expect.stringMatching(/./),
          attempts: '1',
        },
      },
    ]);
    expect(moduleRef.get(ConfirmInvoiceCommandHandler).confirmed).toHaveLength(
      1,
    );
  });

  it('puts a message on the dead letter topic when its mapper gives no id', async () => {
    await start();
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const message = {
      topic: 'billing.renamed',
      key: 'inv-8',
      value: JSON.stringify({ invoiceId: 'inv-8', total: 80 }),
      headers: {},
    };

    await consumer.handle(message);
    await consumer.handle({ ...message, key: 'inv-9' });

    expect(moduleRef.get(ConfirmInvoiceCommandHandler).confirmed).toEqual([]);
    expect(transport.published('billing.renamed.dlq')).toEqual([
      expect.objectContaining({
        key: 'inv-8',
        headers: expect.objectContaining({ handler: 'mapper' }),
      }),
      expect.objectContaining({
        key: 'inv-9',
        headers: expect.objectContaining({ handler: 'mapper' }),
      }),
    ]);
  });

  it('skips a message its mapper leaves out without a warning', async () => {
    await start();
    const warn = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);

    await consumer.handle({
      topic: 'billing.ignored',
      key: 'inv-1',
      value: '{}',
      headers: {},
    });

    expect(warn).not.toHaveBeenCalled();
    expect(transport.published('billing.ignored.dlq')).toEqual([]);
  });

  it('logs one line with the topic and its dead letter topic when a mapper cannot read a message', async () => {
    await start();
    const error = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);

    await consumer.handle({
      topic: 'billing.downloaded',
      key: 'inv-7',
      value: 'not json',
      headers: { id: 'billing-41' },
    });

    expect(error).toHaveBeenCalledTimes(1);
    const line = String(error.mock.calls[0][0]);
    expect(line).toContain('"billing.downloaded"');
    expect(line).toContain('billing.downloaded.dlq');
    expect(line).not.toContain('attempts');
  });

  it.each([
    ['plain text', 'not json'],
    ['a cut-off envelope', '{"id":"m-1","type":"ParcelDelivered"'],
    ['an empty value', ''],
  ])(
    'puts a value that is not JSON (%s) on the dead letter topic as an envelope and reads on',
    async (_, value) => {
      await start();
      jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);

      await consumer.handle({
        topic: 'parcels',
        key: 'p1',
        value,
        headers: { id: 'm-1' },
      });
      await consumer.handle(
        messageOf(new ParcelDeliveredEvent('p1', 'van-3'), 'm-2'),
      );

      // The error does not quote the value, which the dead letter carries.
      expect(transport.published('parcels.dlq')).toEqual([
        {
          key: 'p1',
          value,
          headers: {
            id: 'm-1',
            handler: 'envelope',
            error: 'the value is not JSON',
            attempts: '1',
          },
        },
      ]);
      expect(
        moduleRef.get(NotifyRecipientOnParcelDelivered).calls,
      ).toHaveLength(1);
    },
  );

  it.each(['null', '42', '"text"', '[]', 'true'])(
    'puts an envelope that is not an object (%s) on the dead letter topic as an envelope',
    async (value) => {
      await start();
      jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);

      await consumer.handle({
        topic: 'parcels',
        key: 'p1',
        value,
        headers: { id: 'm-1' },
      });

      expect(transport.published('parcels.dlq')).toEqual([
        {
          key: 'p1',
          value,
          headers: {
            id: 'm-1',
            handler: 'envelope',
            error: expect.stringMatching(/./),
            attempts: '1',
          },
        },
      ]);
    },
  );

  // Such a value must not stop the events behind it on its partition.
  it.each(['not json', 'null'])(
    'skips a value that holds no event (%s) when the broker refuses its dead letter for good',
    async (value) => {
      await start(
        new NoDeadLetterTransport(0, new PermanentTransportError('too large')),
      );
      const error = jest
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);

      await consumer.handle({
        topic: 'parcels',
        key: 'p1',
        value,
        headers: { id: 'm-1' },
      });
      await consumer.handle(
        messageOf(new ParcelDeliveredEvent('p1', 'van-3'), 'm-2'),
      );

      expect(
        moduleRef.get(NotifyRecipientOnParcelDelivered).calls,
      ).toHaveLength(1);
      expect(error.mock.calls.map(([line]) => String(line))).toEqual([
        expect.stringMatching(
          /m-1 on "parcels".*parcels\.dlq did not take it, so it is skipped: .*too large/,
        ),
      ]);
    },
  );

  it.each<[string, Partial<ReceivedMessage>, Error]>([
    [
      'a value that is not JSON while the topic is down',
      { value: 'not json' },
      new Error('dead letter topic down'),
    ],
    [
      'an envelope without an id',
      {
        value: JSON.stringify({
          ...serializeDomainEvent(
            new ParcelDeliveredEvent('p1', 'van-3'),
            'parcels',
          ),
          id: undefined,
        }),
      },
      new PermanentTransportError('not allowed'),
    ],
    [
      'a message its mapper cannot read',
      { topic: 'billing.downloaded', value: 'not json' },
      new PermanentTransportError('not allowed'),
    ],
  ])(
    'rejects when the dead letter topic does not take %s, so the transport delivers again',
    async (_, message, refusal) => {
      await start(new NoDeadLetterTransport(0, refusal));
      const error = jest
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);

      await expect(
        consumer.handle({
          topic: 'parcels',
          key: 'p1',
          value: '',
          headers: { id: 'm-1' },
          ...message,
        }),
      ).rejects.toBe(refusal);

      expect(error.mock.calls.map(([line]) => String(line))).toEqual([
        expect.stringContaining(`.dlq did not take it: ${String(refusal)}`),
      ]);
    },
  );

  it('skips a dead letter that holds no event instead of writing a dead letter of it', async () => {
    await start();
    const warn = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);

    await consumer.handle({
      topic: 'parcels.dlq',
      key: 'p1',
      value: 'not json',
      headers: { id: 'm-1' },
    });

    expect(transport.published('parcels.dlq.dlq')).toEqual([]);
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('it is a dead letter already, so it is skipped'),
    );
  });

  it('names only the kind of a value that is not an object, however long it is', async () => {
    await start();
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);

    await consumer.handle({
      topic: 'parcels',
      key: 'p1',
      value: JSON.stringify('x'.repeat(10000)),
      headers: { id: 'm-1' },
    });

    expect(transport.published('parcels.dlq')[0].headers['error']).toBe(
      'the value is a string, not an object',
    );
  });

  it('puts an envelope of a known event without an id on the dead letter topic as an envelope', async () => {
    await start();
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    // Without an id the inbox would take every next one for a duplicate.
    const message: ReceivedMessage = {
      topic: 'parcels',
      key: 'p1',
      value: JSON.stringify({
        ...serializeDomainEvent(
          new ParcelDeliveredEvent('p1', 'van-3'),
          'parcels',
        ),
        id: undefined,
      }),
      headers: {},
    };

    await consumer.handle(message);
    await consumer.handle(message);

    expect(moduleRef.get(CloseParcelOnParcelDelivered).calls).toBe(0);
    expect(
      transport
        .published('parcels.dlq')
        .map(({ headers }) => [headers['handler'], headers['error']]),
    ).toEqual([
      ['envelope', 'the envelope has no id'],
      ['envelope', 'the envelope has no id'],
    ]);
  });

  it('rejects when the dead letter topic cannot be written, so the transport delivers again', async () => {
    await start(new NoDeadLetterTransport(0));
    moduleRef.get(CloseParcelOnParcelDelivered).failing = true;

    await expect(
      consumer.handle(messageOf(new ParcelDeliveredEvent('p1', 'van-3'))),
    ).rejects.toThrow('dead letter topic down');
  });

  it('subscribes to the configured topics with its group', async () => {
    await start();

    await transport.publish('parcels', [
      messageOf(new ParcelDeliveredEvent('p1', 'van-3')),
    ]);
    await transport.drained();

    expect(moduleRef.get(NotifyRecipientOnParcelDelivered).calls).toHaveLength(
      1,
    );
  });

  it('starts while the broker is down and subscribes once it answers', async () => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const late = new LateBrokerTransport(2);

    await start(late);
    for (
      let waited = 0;
      waited < 5000 && late.subscribeAttempts < 3;
      waited += 10
    ) {
      await sleep(10);
    }
    await late.publish('parcels', [
      messageOf(new ParcelDeliveredEvent('p1', 'van-3')),
    ]);
    await late.drained();

    expect(late.subscribeAttempts).toBe(3);
    expect(moduleRef.get(NotifyRecipientOnParcelDelivered).calls).toHaveLength(
      1,
    );
  });

  it('does not hold the start longer than the wait for a broker that does not answer', async () => {
    const started = Date.now();

    await start(new SilentBrokerTransport(0), { startWaitMs: 50 });

    expect(Date.now() - started).toBeLessThan(2000);
  });
});
