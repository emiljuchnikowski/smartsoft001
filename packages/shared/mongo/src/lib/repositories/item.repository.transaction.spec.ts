import 'reflect-metadata';

import { BSON, ClientSession, MongoClient } from 'mongodb';

import { IItemRepositoryOptions } from '@smartsoft001/domain-core';
import { IUser } from '@smartsoft001/users';

import { MongoConfig } from '../mongo.config';
import { IMongoTransaction } from '../mongo.unitofwork';
import { MongoItemRepository } from './item.repository';

type Item = { id: string; name?: string };

type CollectionDouble = Record<string, jest.Mock>;

type ClientDouble = {
  collections: Record<string, CollectionDouble>;
  close: jest.Mock;
  db: () => { collection: (name: string) => CollectionDouble };
};

type Call = (
  repository: MongoItemRepository<Item>,
  options?: IItemRepositoryOptions,
) => Promise<unknown>;

// Records the calls and answers like an empty collection of the driver.
function collectionDouble(): CollectionDouble {
  return {
    insertOne: jest.fn().mockResolvedValue({ acknowledged: true }),
    insertMany: jest.fn().mockResolvedValue({ acknowledged: true }),
    replaceOne: jest.fn().mockResolvedValue({ matchedCount: 0 }),
    updateOne: jest.fn().mockResolvedValue({ matchedCount: 0 }),
    updateMany: jest.fn().mockResolvedValue({ matchedCount: 0 }),
    deleteOne: jest.fn().mockResolvedValue({ deletedCount: 0 }),
    deleteMany: jest.fn().mockResolvedValue({ deletedCount: 0 }),
    findOne: jest.fn().mockResolvedValue(null),
    aggregate: jest
      .fn()
      .mockReturnValue({ toArray: jest.fn().mockResolvedValue([]) }),
  };
}

// A connected client with one collection double per collection name, so a
// test can tell which client was asked for which collection.
function clientDouble(): ClientDouble {
  const collections: Record<string, CollectionDouble> = {};

  return {
    collections,
    close: jest.fn().mockResolvedValue(undefined),
    db: () => ({
      collection: (name: string) => {
        collections[name] ??= collectionDouble();
        return collections[name];
      },
    }),
  };
}

// The change log is written without being awaited.
async function changeLogWritten(): Promise<void> {
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
}

const user: IUser = { username: 'testuser', permissions: [''] };

const CALLS: Array<[string, string, Call]> = [
  [
    'create',
    'insertOne',
    (repository, options) =>
      repository.create({ id: '1', name: 'first' }, user, options),
  ],
  [
    'createMany',
    'insertMany',
    (repository, options) =>
      repository.createMany([{ id: '1', name: 'first' }], user, options),
  ],
  [
    'update',
    'replaceOne',
    (repository, options) =>
      repository.update({ id: '1', name: 'first' }, user, options),
  ],
  [
    'updatePartial',
    'updateOne',
    (repository, options) =>
      repository.updatePartial({ id: '1', name: 'first' }, user, options),
  ],
  [
    'updatePartialManyByCriteria',
    'updateMany',
    (repository, options) =>
      repository.updatePartialManyByCriteria(
        { name: 'first' },
        { name: 'second' },
        user,
        options,
      ),
  ],
  [
    'updatePartialManyBySpecification',
    'updateMany',
    (repository, options) =>
      repository.updatePartialManyBySpecification(
        { criteria: { name: 'first' } },
        { name: 'second' },
        user,
        options,
      ),
  ],
  [
    'compareAndSet',
    'updateOne',
    (repository, options) =>
      repository.compareAndSet(
        '1',
        { name: 'first' },
        { name: 'second' },
        user,
        options,
      ),
  ],
  [
    'delete',
    'deleteOne',
    (repository, options) => repository.delete('1', user, options),
  ],
  [
    'clear',
    'deleteMany',
    (repository, options) => repository.clear(user, options),
  ],
  [
    'getById',
    'findOne',
    (repository, options) => repository.getById('1', options),
  ],
];

describe('shared-mongo: MongoItemRepository inside a unit of work', () => {
  let repository: MongoItemRepository<Item>;
  let ownClient: ClientDouble;
  let transactionClient: ClientDouble;
  let sessionOwner: MongoClient;
  let session: ClientSession;
  let transaction: IMongoTransaction;

  beforeEach(() => {
    ownClient = clientDouble();
    transactionClient = clientDouble();
    jest
      .spyOn(MongoClient, 'connect')
      .mockResolvedValue(ownClient as unknown as MongoClient);

    // A real session of the driver, never connected: the change log has to
    // cope with what a unit of work really hands over.
    sessionOwner = new MongoClient('mongodb://localhost:27017');
    session = sessionOwner.startSession();
    transaction = {
      session,
      connection: transactionClient as unknown as MongoClient,
    };

    const config: MongoConfig = {
      host: 'localhost',
      port: 27017,
      database: 'test',
      collection: 'items',
    };
    repository = new MongoItemRepository<Item>(config);
  });

  afterEach(async () => {
    await changeLogWritten();
    await session.endSession();
    await sessionOwner.close();
    jest.restoreAllMocks();
  });

  it.each(CALLS)(
    '%s runs on the connection of the transaction',
    async (_name, driverMethod, call) => {
      await call(repository, { transaction });

      expect(Object.keys(ownClient.collections)).not.toContain('items');
      const calls = transactionClient.db().collection('items')[driverMethod]
        .mock.calls as unknown[][];
      expect(calls).toHaveLength(1);
      expect(calls[0][calls[0].length - 1]).toEqual({ session });
    },
  );

  it.each(CALLS)(
    '%s leaves the connection of the transaction open',
    async (_name, _driverMethod, call) => {
      await call(repository, { transaction });

      expect(transactionClient.close).not.toHaveBeenCalled();
    },
  );

  it.each([CALLS[2], CALLS[3]])(
    '%s reads the stored change info inside the transaction',
    async (_name, _driverMethod, call) => {
      await call(repository, { transaction });

      expect(
        transactionClient.db().collection('items').aggregate,
      ).toHaveBeenCalledWith(
        [{ $match: { _id: '1' } }, { $project: { __info: 1 } }],
        { session },
      );
    },
  );

  it('closes the connection it opened when the transaction carries none', async () => {
    jest
      .spyOn(
        repository as unknown as { logChange: () => Promise<void> },
        'logChange',
      )
      .mockResolvedValue(undefined);

    await repository.create({ id: '1', name: 'first' }, user, {
      transaction: { session } as IMongoTransaction,
    });

    expect(ownClient.db().collection('items').insertOne).toHaveBeenCalledTimes(
      1,
    );
    expect(ownClient.close).toHaveBeenCalledTimes(1);
  });

  it('stores a change log entry for a write made in a transaction', async () => {
    await repository.create({ id: '1', name: 'first' }, user, { transaction });
    await changeLogWritten();

    const [entry] = ownClient.collections['changes'].insertOne.mock.calls[0];
    expect(() => BSON.serialize(entry)).not.toThrow();
    expect(entry).toMatchObject({
      type: 'create',
      collection: 'items',
      item: { id: '1', name: 'first' },
      options: { transaction: true },
      user,
      error: null,
    });
  });
});

describe('shared-mongo: MongoItemRepository outside a unit of work', () => {
  let repository: MongoItemRepository<Item>;
  let ownClient: ClientDouble;

  beforeEach(() => {
    ownClient = clientDouble();
    jest
      .spyOn(MongoClient, 'connect')
      .mockResolvedValue(ownClient as unknown as MongoClient);

    const config: MongoConfig = {
      host: 'localhost',
      port: 27017,
      database: 'test',
      collection: 'items',
    };
    repository = new MongoItemRepository<Item>(config);
    // The change log opens and closes a client of its own, which would hide
    // what the call itself does with its connection.
    jest
      .spyOn(
        repository as unknown as { logChange: () => Promise<void> },
        'logChange',
      )
      .mockResolvedValue(undefined);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it.each(CALLS)(
    '%s opens its own connection and closes it',
    async (_name, driverMethod, call) => {
      await call(repository);

      expect(MongoClient.connect).toHaveBeenCalledTimes(1);
      expect(
        ownClient.collections['items'][driverMethod],
      ).toHaveBeenCalledTimes(1);
      expect(ownClient.close).toHaveBeenCalledTimes(1);
    },
  );

  it('closes its own connection also when the driver call fails', async () => {
    const failure = new Error('insert failed');
    ownClient.db().collection('items').insertOne.mockRejectedValue(failure);

    await expect(
      repository.create({ id: '1', name: 'first' }, user),
    ).rejects.toThrow(failure);

    expect(ownClient.close).toHaveBeenCalledTimes(1);
  });
});
