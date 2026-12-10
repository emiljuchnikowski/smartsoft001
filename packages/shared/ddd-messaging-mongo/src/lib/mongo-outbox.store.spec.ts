import { Db, MongoClient } from 'mongodb';

import { OutboxEntry } from '@smartsoft001/ddd-messaging';

import { randomUUID } from 'node:crypto';

import { startMongoReplSet } from '../testing/mongo-repl-set';
import { MongoClientUnitOfWork } from './mongo-client.unit-of-work';
import { MongoOutboxStore } from './mongo-outbox.store';

jest.setTimeout(60000);

const at = (minute: number) => new Date(Date.UTC(2026, 11, 7, 10, minute));

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const entry = (
  id: string,
  key: string,
  createdAt: Date,
  sequence = 0,
): OutboxEntry => ({
  id,
  type: 'ParcelWeighed',
  aggregateId: key,
  occurredAt: createdAt.toISOString(),
  source: 'parcels',
  data: { grams: 1250 },
  topic: 'parcels',
  key,
  createdAt,
  sequence,
  sentAt: null,
  attempts: 0,
  lastError: null,
  blockedAt: null,
});

describe('ddd-messaging-mongo: MongoOutboxStore', () => {
  let mongo: { client: MongoClient; stop(): Promise<void> };
  let db: Db;
  let store: MongoOutboxStore;

  beforeAll(async () => {
    mongo = await startMongoReplSet();
  });

  afterAll(async () => {
    await mongo.stop();
  });

  beforeEach(async () => {
    db = mongo.client.db(`outbox-${randomUUID()}`);
    store = new MongoOutboxStore(db, 604800);
    await store.ensureIndexes();
  });

  it('stores the entry shape of the spec under _id', async () => {
    await store.add([entry('e1', 'p1', at(1))]);

    expect(
      await db.collection<{ _id: string }>('outbox').findOne({ _id: 'e1' }),
    ).toEqual({
      _id: 'e1',
      topic: 'parcels',
      key: 'p1',
      type: 'ParcelWeighed',
      aggregateId: 'p1',
      occurredAt: at(1).toISOString(),
      source: 'parcels',
      data: { grams: 1250 },
      createdAt: expect.any(Date),
      sequence: 0,
      sentAt: null,
      attempts: 0,
      lastError: null,
      blockedAt: null,
    });
  });

  it('stamps entries with the time of the database server, not of the instance', async () => {
    await store.add([entry('e1', 'p1', new Date(Date.UTC(2000, 0, 1)))]);

    const [stored] = await store.findUnsent(1);

    // The replica set runs on this machine, so its clock is the test's.
    expect(Math.abs(stored.createdAt.getTime() - Date.now())).toBeLessThan(
      60000,
    );
  });

  it('creates the indexes: sentAt+createdAt+sequence, TTL on sentAt 604800, key for blocked lookups', async () => {
    expect(await db.collection('outbox').indexes()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          key: { sentAt: 1, createdAt: 1, sequence: 1 },
        }),
        expect.objectContaining({
          key: { sentAt: 1 },
          expireAfterSeconds: 604800,
        }),
        expect.objectContaining({ key: { key: 1, blockedAt: 1 } }),
      ]),
    );
  });

  it('finds unsent entries in the order they were written, then by sequence, whatever the clock of the instance', async () => {
    await store.add([
      entry('first-b', 'p1', at(1), 1),
      entry('first-a', 'p1', at(1), 0),
      entry('sent', 'p3', at(1), 2),
    ]);
    await sleep(20);
    // Written later by an instance whose clock is an hour behind.
    await store.add([entry('late', 'p2', at(-60))]);
    await store.markSent('sent', new Date());

    expect((await store.findUnsent(10)).map((found) => found.id)).toEqual([
      'first-a',
      'first-b',
      'late',
    ]);
    expect(await store.findUnsent(1)).toEqual([
      { ...entry('first-a', 'p1', at(1)), createdAt: expect.any(Date) },
    ]);
  });

  it('skips every entry of a key that has a blocked entry', async () => {
    await store.add([
      entry('a1', 'A', at(1), 0),
      entry('a2', 'A', at(1), 1),
      entry('b1', 'B', at(1), 2),
    ]);

    await store.recordFailure('a1', 'message too large', true);

    expect((await store.findUnsent(10)).map((found) => found.id)).toEqual([
      'b1',
    ]);
  });

  it('records a failure as one more attempt with its error', async () => {
    await store.add([entry('a1', 'A', at(1))]);

    await store.recordFailure('a1', 'unknown topic', false);

    expect(await store.findUnsent(10)).toEqual([
      expect.objectContaining({
        id: 'a1',
        attempts: 1,
        lastError: 'unknown topic',
        blockedAt: null,
      }),
    ]);
  });

  it('lets a blocked entry go again after unblock', async () => {
    await store.add([entry('a1', 'A', at(1), 0), entry('a2', 'A', at(1), 1)]);
    await store.recordFailure('a1', 'not authorized', true);

    await store.unblock('a1');

    expect(await store.findUnsent(10)).toEqual([
      expect.objectContaining({ id: 'a1', attempts: 0, blockedAt: null }),
      expect.objectContaining({ id: 'a2' }),
    ]);
  });

  it('counts unsent, old unsent and blocked', async () => {
    // Written now by an instance whose clock says otherwise.
    await store.add([
      entry('old', 'A', at(30), 0),
      entry('sent', 'C', at(30), 1),
      entry('blocked', 'D', at(30), 2),
    ]);
    await sleep(50);
    const between = new Date();
    await sleep(50);
    await store.add([entry('new', 'B', at(-30))]);
    await store.markSent('sent', new Date());
    await store.recordFailure('blocked', 'not authorized', true);

    expect(await store.stats(between)).toEqual({
      unsent: 2,
      unsentOlderThan: 1,
      blocked: 1,
    });
  });

  it('writes inside the given transaction', async () => {
    await expect(
      new MongoClientUnitOfWork(mongo.client).scope(async (transaction) => {
        await store.add([entry('e1', 'p1', at(1))], transaction);
        throw new Error('save refused');
      }),
    ).rejects.toThrow('save refused');

    expect(await store.findUnsent(10)).toEqual([]);
  });

  it('notifies watchers on insert through a change stream', async () => {
    const onInsert = jest.fn();
    const unsubscribe = store.watch(onInsert);
    await new Promise((resolve) => setTimeout(resolve, 500));

    await store.add([entry('e1', 'p1', at(1))]);
    for (let wait = 0; wait < 100 && !onInsert.mock.calls.length; wait += 1) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    unsubscribe();

    expect(onInsert).toHaveBeenCalled();
  });
});
