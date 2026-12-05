import 'reflect-metadata';

import { Db, MongoClient } from 'mongodb';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';

import { IEntity, IItemRepositoryOptions } from '@smartsoft001/domain-core';
import { IUser } from '@smartsoft001/users';

import { MongoConfig } from './mongo.config';
import { MongoUnitOfWork } from './mongo.unitofwork';
import { getMongoUrl } from './mongo.utils';
import { MongoItemRepository } from './repositories/item.repository';

interface Item extends IEntity<string> {
  status: string;
}

interface ItemDocument {
  _id: string;
  status: string;
  __info?: Record<string, { username: string | null; date: Date }>;
}

type Statuses = Record<string, string>;

// The 7.0 line, like the `mongo:7` service of the pull request workflow.
const MONGODB_VERSION = '7.0.48';
// The first run downloads the MongoDB binary.
const START_TIMEOUT_MS = 300_000;

/**
 * Runs the unit of work and the item repository against a real MongoDB.
 * Transactions exist only on a replica set, and the other specs mock the
 * collection, so only this one can tell whether a repository call made with
 * `{ transaction }` really joins that transaction.
 */
describe('shared-mongo: MongoUnitOfWork with MongoItemRepository on a replica set', () => {
  const user: IUser = { username: 'tester', permissions: [] };
  const seeded: Statuses = { 'order-1': 'started', 'order-2': 'started' };
  const failure = new Error('the scope callback failed after its writes');

  let replSet: MongoMemoryReplSet;
  let client: MongoClient;
  let database: Db;
  let config: MongoConfig;
  let unitOfWork: MongoUnitOfWork;
  let orders: MongoItemRepository<Item>;
  let logChanges: Array<jest.SpyInstance<Promise<void>, []>>;

  /** A repository on one collection, whose background change log the spec can wait for. */
  function repositoryOn(collection: string): MongoItemRepository<Item> {
    const repository = new MongoItemRepository<Item>({ ...config, collection });

    // `logChange` is protected, hence the cast.
    logChanges.push(
      jest.spyOn(
        repository as unknown as { logChange(): Promise<void> },
        'logChange',
      ),
    );

    return repository;
  }

  /** What a reader outside any transaction sees: the status of every item in a collection. */
  async function statuses(collection: string): Promise<Statuses> {
    const documents = await database
      .collection<ItemDocument>(collection)
      .find()
      .toArray();

    return Object.fromEntries(
      documents.map((document) => [document._id, document.status]),
    );
  }

  beforeAll(async () => {
    replSet = await MongoMemoryReplSet.create({
      binary: { version: MONGODB_VERSION },
      replSet: { count: 1, storageEngine: 'wiredTiger' },
    });

    const { hostname, port } = new URL(replSet.getUri());
    config = { host: hostname, port: Number(port), database: 'unit-of-work' };

    client = await MongoClient.connect(getMongoUrl(config));
    database = client.db(config.database);
  }, START_TIMEOUT_MS);

  afterAll(async () => {
    await client?.close();
    await replSet?.stop();
  });

  beforeEach(async () => {
    logChanges = [];
    unitOfWork = new MongoUnitOfWork(config);
    orders = repositoryOn('orders');

    await database.collection('orders').deleteMany({});
    await database.collection('invoices').deleteMany({});
    await orders.create({ id: 'order-1', status: 'started' }, user);
    await orders.create({ id: 'order-2', status: 'started' }, user);
  });

  afterEach(async () => {
    // Every repository write also logs the change in the background, on a
    // connection of its own. Let those finish before the next test or the
    // shutdown of the server.
    await Promise.allSettled(
      logChanges.flatMap((spy) =>
        spy.mock.results.map((result) => result.value),
      ),
    );
    logChanges.forEach((spy) => spy.mockRestore());
  });

  describe('the example from the IUnitOfWork.scope documentation', () => {
    it('makes both writes visible once the scope has committed', async () => {
      await unitOfWork.scope(async (transaction) => {
        await orders.updatePartial(
          { id: 'order-1', status: 'finished' },
          user,
          { transaction },
        );

        await orders.updatePartial(
          { id: 'order-2', status: 'finished' },
          user,
          { transaction },
        );
      });

      expect(await statuses('orders')).toEqual({
        'order-1': 'finished',
        'order-2': 'finished',
      });
    });

    it('makes neither write visible when the callback throws', async () => {
      await expect(
        unitOfWork.scope(async (transaction) => {
          await orders.updatePartial(
            { id: 'order-1', status: 'finished' },
            user,
            { transaction },
          );

          await orders.updatePartial(
            { id: 'order-2', status: 'finished' },
            user,
            { transaction },
          );

          throw failure;
        }),
      ).rejects.toBe(failure);

      expect(await statuses('orders')).toEqual(seeded);
    });
  });

  describe.each<{
    method: string;
    write: (options: IItemRepositoryOptions) => Promise<unknown>;
    committed: Statuses;
  }>([
    {
      method: 'create',
      write: (options) =>
        orders.create({ id: 'order-3', status: 'started' }, user, options),
      committed: { ...seeded, 'order-3': 'started' },
    },
    {
      method: 'createMany',
      write: (options) =>
        orders.createMany(
          [
            { id: 'order-3', status: 'started' },
            { id: 'order-4', status: 'started' },
          ],
          user,
          options,
        ),
      committed: { ...seeded, 'order-3': 'started', 'order-4': 'started' },
    },
    {
      method: 'update',
      write: (options) =>
        orders.update({ id: 'order-1', status: 'finished' }, user, options),
      committed: { ...seeded, 'order-1': 'finished' },
    },
    {
      method: 'updatePartial',
      write: (options) =>
        orders.updatePartial(
          { id: 'order-1', status: 'finished' },
          user,
          options,
        ),
      committed: { ...seeded, 'order-1': 'finished' },
    },
    {
      method: 'updatePartialManyByCriteria',
      write: (options) =>
        orders.updatePartialManyByCriteria(
          { status: 'started' },
          { status: 'finished' },
          user,
          options,
        ),
      committed: { 'order-1': 'finished', 'order-2': 'finished' },
    },
    {
      method: 'updatePartialManyBySpecification',
      write: (options) =>
        orders.updatePartialManyBySpecification(
          { criteria: { status: 'started' } },
          { status: 'finished' },
          user,
          options,
        ),
      committed: { 'order-1': 'finished', 'order-2': 'finished' },
    },
    {
      method: 'compareAndSet',
      write: (options) =>
        orders.compareAndSet(
          'order-1',
          { status: 'started' },
          { status: 'finished' },
          user,
          options,
        ),
      committed: { ...seeded, 'order-1': 'finished' },
    },
    {
      method: 'delete',
      write: (options) => orders.delete('order-1', user, options),
      committed: { 'order-2': 'started' },
    },
    {
      method: 'clear',
      write: (options) => orders.clear(user, options),
      committed: {},
    },
  ])('$method with a transaction', ({ write, committed }) => {
    it('is applied when the scope commits', async () => {
      await unitOfWork.scope(async (transaction) => {
        await write({ transaction });
      });

      expect(await statuses('orders')).toEqual(committed);
    });

    it('is undone when the callback throws', async () => {
      await expect(
        unitOfWork.scope(async (transaction) => {
          await write({ transaction });

          throw failure;
        }),
      ).rejects.toBe(failure);

      expect(await statuses('orders')).toEqual(seeded);
    });
  });

  describe('two repositories in one scope', () => {
    it('commits the writes to both collections together', async () => {
      const invoices = repositoryOn('invoices');

      await unitOfWork.scope(async (transaction) => {
        await orders.updatePartial(
          { id: 'order-1', status: 'finished' },
          user,
          { transaction },
        );

        await invoices.create({ id: 'invoice-1', status: 'issued' }, user, {
          transaction,
        });
      });

      expect(await statuses('orders')).toEqual({
        ...seeded,
        'order-1': 'finished',
      });
      expect(await statuses('invoices')).toEqual({ 'invoice-1': 'issued' });
    });

    it('rolls back the writes to both collections together', async () => {
      const invoices = repositoryOn('invoices');

      await expect(
        unitOfWork.scope(async (transaction) => {
          await orders.updatePartial(
            { id: 'order-1', status: 'finished' },
            user,
            { transaction },
          );

          await invoices.create({ id: 'invoice-1', status: 'issued' }, user, {
            transaction,
          });

          throw failure;
        }),
      ).rejects.toBe(failure);

      expect(await statuses('orders')).toEqual(seeded);
      expect(await statuses('invoices')).toEqual({});
    });
  });

  describe('reads with a transaction', () => {
    it('getById sees the uncommitted write of its own transaction, a reader outside does not', async () => {
      const seen: { inside?: Item | null; outside?: Item | null } = {};

      await unitOfWork.scope(async (transaction) => {
        await orders.updatePartial(
          { id: 'order-1', status: 'finished' },
          user,
          { transaction },
        );

        seen.inside = await orders.getById('order-1', { transaction });
        seen.outside = await orders.getById('order-1');
      });

      expect(seen.inside).toEqual({ id: 'order-1', status: 'finished' });
      expect(seen.outside).toEqual({ id: 'order-1', status: 'started' });
    });

    it.each(['update', 'updatePartial'] as const)(
      '%s keeps the creation info of an item created in the same scope',
      async (method) => {
        await unitOfWork.scope(async (transaction) => {
          await orders.create({ id: 'order-3', status: 'started' }, user, {
            transaction,
          });

          await orders[method]({ id: 'order-3', status: 'finished' }, user, {
            transaction,
          });
        });

        const document = await database
          .collection<ItemDocument>('orders')
          .findOne({ _id: 'order-3' });

        expect(document?.status).toBe('finished');
        expect(document?.__info).toEqual({
          create: { username: user.username, date: expect.any(Date) },
          update: { username: user.username, date: expect.any(Date) },
        });
      },
    );
  });
});
