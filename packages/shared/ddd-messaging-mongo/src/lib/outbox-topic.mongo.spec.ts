import { Inject, Injectable } from '@nestjs/common';
import {
  CommandBus,
  CommandHandler,
  CqrsModule,
  EventBus,
  ICommandHandler,
} from '@nestjs/cqrs';
import { Test, TestingModule } from '@nestjs/testing';
import { Collection, Db, MongoClient } from 'mongodb';

import { IDomainEvent } from '@smartsoft001/ddd-domain';
import {
  DddMessagingModule,
  InMemoryTransportModule,
  TransactionContext,
} from '@smartsoft001/ddd-messaging';

import { randomUUID } from 'node:crypto';

import { startMongoReplSet } from '../testing/mongo-repl-set';
import { DddMessagingMongoModule } from './ddd-messaging-mongo.module';
import { mongoSessionOf } from './mongo-transaction';

jest.setTimeout(60000);

const PARCELS = Symbol('PARCELS');

class WeighParcelCommand {
  constructor(
    readonly parcelId: string,
    readonly eventType: string,
  ) {}
}

class ParcelWeighedEvent implements IDomainEvent {
  readonly occurredAt = new Date();

  constructor(
    readonly aggregateId: string,
    readonly name: string,
  ) {}
}

@CommandHandler(WeighParcelCommand)
@Injectable()
class WeighParcelCommandHandler implements ICommandHandler<WeighParcelCommand> {
  constructor(
    @Inject(PARCELS) private readonly parcels: Collection<{ _id: string }>,
    private readonly eventBus: EventBus,
  ) {}

  async execute(command: WeighParcelCommand): Promise<void> {
    await this.parcels.insertOne(
      { _id: command.parcelId },
      { session: mongoSessionOf(TransactionContext.current()) },
    );
    await this.eventBus.publishAll([
      new ParcelWeighedEvent(command.parcelId, command.eventType),
    ]);
  }
}

describe('ddd-messaging-mongo: the topic of an event in a MongoDB transaction', () => {
  let mongo: { client: MongoClient; stop(): Promise<void> };
  let db: Db;
  let moduleRef: TestingModule;

  beforeAll(async () => {
    mongo = await startMongoReplSet();
  });

  afterAll(async () => {
    await mongo.stop();
  });

  beforeEach(async () => {
    const database = `parcels-${randomUUID()}`;
    db = mongo.client.db(database);

    moduleRef = await Test.createTestingModule({
      imports: [
        CqrsModule.forRoot(),
        DddMessagingModule.forRoot({
          source: 'orders-api',
          groupId: 'parcels-test',
          subscribe: [],
          imports: [
            DddMessagingMongoModule.forRoot({ client: mongo.client, database }),
            InMemoryTransportModule.forRoot(),
          ],
          relay: { autoStart: false },
        }),
      ],
      providers: [
        WeighParcelCommandHandler,
        { provide: PARCELS, useValue: db.collection('parcels') },
      ],
    }).compile();
    await moduleRef.init();
  });

  afterEach(async () => {
    await moduleRef.close();
  });

  it('commits the command and its outbox entry for an event of a module', async () => {
    const commandBus = moduleRef.get(CommandBus, { strict: false });

    await commandBus.execute(
      new WeighParcelCommand('p1', 'orders.ParcelWeighed'),
    );

    expect(await db.collection('parcels').countDocuments()).toBe(1);
    expect(await db.collection('outbox').countDocuments()).toBe(1);
  });

  it('fails the command of an event without a module prefix and keeps nothing', async () => {
    const commandBus = moduleRef.get(CommandBus, { strict: false });

    await expect(
      commandBus.execute(new WeighParcelCommand('p1', 'ParcelWeighed')),
    ).rejects.toThrow('Event type "ParcelWeighed" has no module prefix');

    expect(await db.collection('parcels').countDocuments()).toBe(0);
    expect(await db.collection('outbox').countDocuments()).toBe(0);
  });

  it('fails the command of an event whose prefix is not a module name and keeps nothing', async () => {
    const commandBus = moduleRef.get(CommandBus, { strict: false });

    await expect(
      commandBus.execute(new WeighParcelCommand('p1', 'Orders.ParcelWeighed')),
    ).rejects.toThrow(
      'Event type "Orders.ParcelWeighed" starts with "Orders", which is not a module name',
    );

    expect(await db.collection('parcels').countDocuments()).toBe(0);
    expect(await db.collection('outbox').countDocuments()).toBe(0);
  });
});
