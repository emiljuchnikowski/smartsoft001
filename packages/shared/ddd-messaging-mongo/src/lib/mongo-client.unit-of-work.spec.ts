import { MongoClient } from 'mongodb';

import { startMongoReplSet } from '../testing/mongo-repl-set';
import { MongoClientUnitOfWork } from './mongo-client.unit-of-work';
import { mongoSessionOf } from './mongo-transaction';

jest.setTimeout(60000);

interface Named {
  _id: string;
}

describe('ddd-messaging-mongo: MongoClientUnitOfWork', () => {
  let mongo: { client: MongoClient; stop(): Promise<void> };

  beforeAll(async () => {
    mongo = await startMongoReplSet();
  });

  afterAll(async () => {
    await mongo.stop();
  });

  it('commits all writes of the scope together', async () => {
    const db = mongo.client.db('unit-of-work-commit');
    await db.createCollection('parcels');
    await db.createCollection('labels');

    await new MongoClientUnitOfWork(mongo.client).scope(async (transaction) => {
      const session = mongoSessionOf(transaction);
      await db
        .collection<Named>('parcels')
        .insertOne({ _id: 'p1' }, { session });
      await db
        .collection<Named>('labels')
        .insertOne({ _id: 'l1' }, { session });
    });

    expect(await db.collection('parcels').countDocuments()).toBe(1);
    expect(await db.collection('labels').countDocuments()).toBe(1);
  });

  it('rolls back every write when the definition throws', async () => {
    const db = mongo.client.db('unit-of-work-rollback');
    await db.createCollection('parcels');

    await expect(
      new MongoClientUnitOfWork(mongo.client).scope(async (transaction) => {
        await db
          .collection<Named>('parcels')
          .insertOne({ _id: 'p1' }, { session: mongoSessionOf(transaction) });
        throw new Error('label printer offline');
      }),
    ).rejects.toThrow('label printer offline');

    expect(await db.collection('parcels').countDocuments()).toBe(0);
  });

  it('finds no session outside a Mongo transaction', () => {
    expect(mongoSessionOf(undefined)).toBeUndefined();
    expect(mongoSessionOf({ connection: null })).toBeUndefined();
  });
});
