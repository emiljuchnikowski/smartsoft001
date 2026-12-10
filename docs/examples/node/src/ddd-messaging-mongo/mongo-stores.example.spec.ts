import { Test, TestingModule } from '@nestjs/testing';
import { MongoClient } from 'mongodb';

import {
  IInboxStore,
  ILeaseStore,
  IOutboxStore,
} from '@smartsoft001/ddd-messaging';
import {
  MongoClientUnitOfWork,
  MongoInboxStore,
  MongoLeaseStore,
  MongoOutboxStore,
} from '@smartsoft001/ddd-messaging-mongo';
import { IUnitOfWork } from '@smartsoft001/domain-core';

import { AppModule } from './mongo-stores.example';

// A client that connects nowhere: the spec checks the wiring, not MongoDB.
// The relay gives its lease back on shutdown, the one call that reaches it.
jest.mock('mongodb', () => ({
  ...jest.requireActual('mongodb'),
  MongoClient: jest.fn().mockImplementation(() => ({
    db: () => ({
      collection: () => ({ deleteOne: jest.fn().mockResolvedValue({}) }),
    }),
    close: jest.fn().mockResolvedValue(undefined),
  })),
}));

describe('docs-examples-node: Mongo stores', () => {
  let moduleRef: TestingModule;

  beforeEach(async () => {
    jest.mocked(MongoClient).mockClear();
    moduleRef = await Test.createTestingModule({
      imports: [
        AppModule.forRoot({
          url: 'mongodb://localhost:27017/?replicaSet=rs0',
          database: 'orders',
        }),
      ],
    }).compile();
  });

  afterEach(async () => {
    await moduleRef.close();
  });

  it('should provide the unit of work and the stores on MongoDB', () => {
    expect(moduleRef.get(IUnitOfWork)).toBeInstanceOf(MongoClientUnitOfWork);
    expect(moduleRef.get(IOutboxStore)).toBeInstanceOf(MongoOutboxStore);
    expect(moduleRef.get(IInboxStore)).toBeInstanceOf(MongoInboxStore);
    expect(moduleRef.get(ILeaseStore)).toBeInstanceOf(MongoLeaseStore);
  });

  it('should close the client when the application shuts down', async () => {
    const client = jest.mocked(MongoClient).mock.results[0].value as {
      close: jest.Mock;
    };

    await moduleRef.close();

    expect(client.close).toHaveBeenCalledTimes(1);
  });
});
