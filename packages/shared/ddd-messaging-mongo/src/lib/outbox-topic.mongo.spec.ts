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
  constructor(readonly parcelId: string) {}
}

class ParcelWeighedEvent implements IDomainEvent {
  readonly name = 'ParcelWeighed';
  readonly occurredAt = new Date();

  constructor(readonly aggregateId: string) {}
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
    await this.eventBus.publishAll([new ParcelWeighedEvent(command.parcelId)]);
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

  it('fails the command of an event without a module prefix and keeps nothing', async () => {
    const commandBus = moduleRef.get(CommandBus, { strict: false });

    await expect(
      commandBus.execute(new WeighParcelCommand('p1')),
    ).rejects.toThrow('Event type "ParcelWeighed" has no module prefix');

    expect(await db.collection('parcels').countDocuments()).toBe(0);
    expect(await db.collection('outbox').countDocuments()).toBe(0);
  });
});
