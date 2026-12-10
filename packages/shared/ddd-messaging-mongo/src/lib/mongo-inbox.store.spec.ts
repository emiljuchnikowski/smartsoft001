import { Db, MongoClient } from 'mongodb';

import { DuplicateMessageError, InboxEntry } from '@smartsoft001/ddd-messaging';

import { randomUUID } from 'node:crypto';

import { startMongoReplSet } from '../testing/mongo-repl-set';
import { MongoClientUnitOfWork } from './mongo-client.unit-of-work';
import { MongoInboxStore } from './mongo-inbox.store';

jest.setTimeout(60000);

const entry = (messageId: string, handler: string): InboxEntry => ({
  id: `${messageId}:${handler}`,
  messageId,
  handler,
  topic: 'parcels',
  type: 'ParcelDelivered',
  processedAt: new Date(),
});

describe('ddd-messaging-mongo: MongoInboxStore', () => {
  let mongo: { client: MongoClient; stop(): Promise<void> };
  let db: Db;
  let store: MongoInboxStore;

  beforeAll(async () => {
    mongo = await startMongoReplSet();
  });

  afterAll(async () => {
    await mongo.stop();
  });

  beforeEach(async () => {
    db = mongo.client.db(`inbox-${randomUUID()}`);
    store = new MongoInboxStore(db, 604800);
    await store.ensureIndexes();
  });

  it('throws DuplicateMessageError for a second entry with the same id', async () => {
    await store.add(entry('m-1', 'close-parcel'));

    await expect(store.add(entry('m-1', 'close-parcel'))).rejects.toThrow(
      DuplicateMessageError,
    );
    await expect(
      store.add(entry('m-1', 'notify-recipient')),
    ).resolves.toBeUndefined();
  });

  it('creates a TTL index on processedAt 604800', async () => {
    expect(await db.collection('inbox').indexes()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          key: { processedAt: 1 },
          expireAfterSeconds: 604800,
        }),
      ]),
    );
  });

  it('throws DuplicateMessageError inside a transaction too', async () => {
    await store.add(entry('m-1', 'close-parcel'));

    await expect(
      new MongoClientUnitOfWork(mongo.client).scope((transaction) =>
        store.add(entry('m-1', 'close-parcel'), transaction),
      ),
    ).rejects.toThrow(DuplicateMessageError);
  });

  it('writes inside the given transaction', async () => {
    await expect(
      new MongoClientUnitOfWork(mongo.client).scope(async (transaction) => {
        await store.add(entry('m-1', 'close-parcel'), transaction);
        throw new Error('parcel store offline');
      }),
    ).rejects.toThrow('parcel store offline');

    await expect(
      store.add(entry('m-1', 'close-parcel')),
    ).resolves.toBeUndefined();
  });
});
