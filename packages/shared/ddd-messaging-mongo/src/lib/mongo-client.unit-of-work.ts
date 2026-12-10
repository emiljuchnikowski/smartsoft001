import { MongoClient } from 'mongodb';

import { ITransaction, IUnitOfWork } from '@smartsoft001/domain-core';

import { MongoTransaction } from './mongo-transaction';

/**
 * A unit of work on one MongoDB transaction. The driver runs the definition
 * again when MongoDB reports a transient error (the error label
 * `TransientTransactionError`), so the definition may run more than once.
 * Needs a replica set.
 *
 * It works on the client it is given, the one the stores of this package
 * share, which the application closes once at shutdown. `MongoUnitOfWork`
 * from `@smartsoft001/mongo` connects a new client for every `scope()`
 * instead; use that one where no shared client exists.
 */
export class MongoClientUnitOfWork extends IUnitOfWork {
  constructor(private readonly client: MongoClient) {
    super();
  }

  async scope(
    definition: (transaction: ITransaction) => Promise<void>,
  ): Promise<void> {
    const session = this.client.startSession();

    try {
      await session.withTransaction(
        () => {
          const transaction: MongoTransaction = {
            session,
            connection: this.client,
          };
          return definition(transaction);
        },
        {
          readPreference: 'primary',
          readConcern: { level: 'local' },
          writeConcern: { w: 'majority' },
        },
      );
    } finally {
      await session.endSession();
    }
  }
}
