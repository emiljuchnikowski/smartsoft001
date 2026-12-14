import { DynamicModule, Module, OnModuleInit } from '@nestjs/common';
import { MongoClient } from 'mongodb';

import {
  IInboxStore,
  ILeaseStore,
  IOutboxStore,
} from '@smartsoft001/ddd-messaging';
import { IUnitOfWork } from '@smartsoft001/domain-core';

import { MongoClientUnitOfWork } from './mongo-client.unit-of-work';
import { MongoInboxStore } from './mongo-inbox.store';
import { MongoLeaseStore } from './mongo-lease.store';
import { MongoOutboxStore } from './mongo-outbox.store';

/** Seven days: how long sent outbox entries and inbox entries are kept. */
export const DEFAULT_MONGO_TTL_SECONDS = 604800;

/** Options of `DddMessagingMongoModule.forRoot`. */
export interface DddMessagingMongoOptions {
  /**
   * A client of a replica set. It connects at its first operation, the
   * creation of the indexes on start, so an application whose database does
   * not answer does not start; the start fails only after the driver's
   * server selection timeout (`serverSelectionTimeoutMS`, 30 s by default).
   * The application closes it (`MongoClientCloserModule`).
   */
  client: MongoClient;
  /** The database that holds the outbox, inbox and lease collections. */
  database: string;
  /**
   * How long a sent outbox entry is kept. It is set on the TTL index at the
   * first start: a later start with another value fails with
   * `IndexOptionsConflict` until the index is changed with `collMod`.
   */
  outboxTtlSeconds?: number;
  /**
   * How long a processed message is remembered by the inbox. Like
   * `outboxTtlSeconds`, it is set on its TTL index at the first start.
   */
  inboxTtlSeconds?: number;
}

/**
 * Provides the unit of work, the outbox, the inbox and the relay lease on
 * MongoDB to the whole application, and creates their indexes on start.
 */
@Module({})
export class DddMessagingMongoModule implements OnModuleInit {
  constructor(
    private readonly outbox: MongoOutboxStore,
    private readonly inbox: MongoInboxStore,
  ) {}

  static forRoot(options: DddMessagingMongoOptions): DynamicModule {
    const db = options.client.db(options.database);

    return {
      module: DddMessagingMongoModule,
      global: true,
      providers: [
        {
          provide: MongoOutboxStore,
          useFactory: () =>
            new MongoOutboxStore(
              db,
              options.outboxTtlSeconds ?? DEFAULT_MONGO_TTL_SECONDS,
            ),
        },
        { provide: IOutboxStore, useExisting: MongoOutboxStore },
        {
          provide: MongoInboxStore,
          useFactory: () =>
            new MongoInboxStore(
              db,
              options.inboxTtlSeconds ?? DEFAULT_MONGO_TTL_SECONDS,
            ),
        },
        { provide: IInboxStore, useExisting: MongoInboxStore },
        { provide: ILeaseStore, useFactory: () => new MongoLeaseStore(db) },
        {
          provide: IUnitOfWork,
          useFactory: () => new MongoClientUnitOfWork(options.client),
        },
      ],
      exports: [IUnitOfWork, IOutboxStore, IInboxStore, ILeaseStore],
    };
  }

  async onModuleInit(): Promise<void> {
    await Promise.all([
      this.outbox.ensureIndexes(),
      this.inbox.ensureIndexes(),
    ]);
  }
}
