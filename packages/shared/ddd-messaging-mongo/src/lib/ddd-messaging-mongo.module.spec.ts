import { Test } from '@nestjs/testing';
import { MongoClient } from 'mongodb';

import {
  IInboxStore,
  ILeaseStore,
  IOutboxStore,
} from '@smartsoft001/ddd-messaging';
import { IUnitOfWork } from '@smartsoft001/domain-core';

import { randomUUID } from 'node:crypto';

import { startMongoReplSet } from '../testing/mongo-repl-set';
import { DddMessagingMongoModule } from './ddd-messaging-mongo.module';
import { MongoClientUnitOfWork } from './mongo-client.unit-of-work';
import { MongoInboxStore } from './mongo-inbox.store';
import { MongoLeaseStore } from './mongo-lease.store';
import { MongoOutboxStore } from './mongo-outbox.store';

jest.setTimeout(60000);

describe('ddd-messaging-mongo: DddMessagingMongoModule', () => {
  let mongo: { client: MongoClient; stop(): Promise<void> };

  beforeAll(async () => {
    mongo = await startMongoReplSet();
  });

  afterAll(async () => {
    await mongo.stop();
  });

  it('provides the unit of work and the stores on MongoDB', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        DddMessagingMongoModule.forRoot({
          client: mongo.client,
          database: `module-${randomUUID()}`,
        }),
      ],
    }).compile();

    expect(moduleRef.get(IUnitOfWork)).toBeInstanceOf(MongoClientUnitOfWork);
    expect(moduleRef.get(IOutboxStore)).toBeInstanceOf(MongoOutboxStore);
    expect(moduleRef.get(IInboxStore)).toBeInstanceOf(MongoInboxStore);
    expect(moduleRef.get(ILeaseStore)).toBeInstanceOf(MongoLeaseStore);

    await moduleRef.close();
  });

  it('creates the indexes on start, with TTLs of 604800 seconds unless given', async () => {
    const database = `module-${randomUUID()}`;
    const moduleRef = await Test.createTestingModule({
      imports: [
        DddMessagingMongoModule.forRoot({
          client: mongo.client,
          database,
          inboxTtlSeconds: 3600,
        }),
      ],
    }).compile();

    await moduleRef.init();

    const db = mongo.client.db(database);
    expect(await db.collection('outbox').indexes()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          key: { sentAt: 1 },
          expireAfterSeconds: 604800,
        }),
      ]),
    );
    expect(await db.collection('inbox').indexes()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          key: { processedAt: 1 },
          expireAfterSeconds: 3600,
        }),
      ]),
    );

    await moduleRef.close();
  });

  it('fails to start with other TTLs than its indexes have, until collMod changes the indexes', async () => {
    const database = `module-${randomUUID()}`;
    const start = async (ttlSeconds: number): Promise<void> => {
      const moduleRef = await Test.createTestingModule({
        imports: [
          DddMessagingMongoModule.forRoot({
            client: mongo.client,
            database,
            outboxTtlSeconds: ttlSeconds,
            inboxTtlSeconds: ttlSeconds,
          }),
        ],
      }).compile();

      try {
        await moduleRef.init();
      } finally {
        await moduleRef.close();
      }
    };

    await start(3600);

    await expect(start(7200)).rejects.toMatchObject({
      codeName: 'IndexOptionsConflict',
    });

    // The commands the package page and the README give.
    const db = mongo.client.db(database);
    await db.command({
      collMod: 'outbox',
      index: { name: 'sent_expiry', expireAfterSeconds: 7200 },
    });
    await db.command({
      collMod: 'inbox',
      index: { name: 'processed_expiry', expireAfterSeconds: 7200 },
    });

    await expect(start(7200)).resolves.toBeUndefined();
  });
});
