import { MongoClient } from 'mongodb';

import { randomUUID } from 'node:crypto';

import { startMongoReplSet } from '../testing/mongo-repl-set';
import { MongoLeaseStore } from './mongo-lease.store';

jest.setTimeout(60000);

describe('ddd-messaging-mongo: MongoLeaseStore', () => {
  let mongo: { client: MongoClient; stop(): Promise<void> };

  beforeAll(async () => {
    mongo = await startMongoReplSet();
  });

  afterAll(async () => {
    await mongo.stop();
  });

  it('gives the lease to one owner until it expires', async () => {
    const start = Date.UTC(2026, 11, 7, 10, 0, 0);
    let now = start;
    const store = new MongoLeaseStore(
      mongo.client.db(`lease-${randomUUID()}`),
      () => new Date(now),
    );

    expect(await store.acquire('outbox-relay', 'a', 200)).toBe(true);
    now = start + 100;
    expect(await store.acquire('outbox-relay', 'b', 200)).toBe(false);
    expect(await store.acquire('outbox-relay', 'a', 200)).toBe(true);

    now = start + 250;
    expect(await store.acquire('outbox-relay', 'b', 200)).toBe(false);

    now = start + 300;
    expect(await store.acquire('outbox-relay', 'b', 200)).toBe(true);
    expect(await store.acquire('outbox-relay', 'a', 200)).toBe(false);
  });

  it('lets another owner take the lease once it is released', async () => {
    const store = new MongoLeaseStore(mongo.client.db(`lease-${randomUUID()}`));
    await store.acquire('outbox-relay', 'a', 60000);

    await store.release('outbox-relay', 'b');
    expect(await store.acquire('outbox-relay', 'b', 60000)).toBe(false);

    await store.release('outbox-relay', 'a');
    expect(await store.acquire('outbox-relay', 'b', 60000)).toBe(true);
  });
});
