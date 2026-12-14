import { ClientSession, MongoClient } from 'mongodb';

import { ITransaction } from '@smartsoft001/domain-core';

/**
 * A MongoDB transaction: the session every write of the unit of work uses,
 * and the client it belongs to. Same shape as the transaction of
 * `@smartsoft001/mongo`.
 */
export interface MongoTransaction extends ITransaction {
  session: ClientSession;
  connection: MongoClient;
}

/**
 * The session to write with inside `transaction`; `undefined` outside a
 * MongoDB transaction, so the write runs on its own.
 */
export function mongoSessionOf(
  transaction: ITransaction | undefined,
): ClientSession | undefined {
  const session = (transaction as Partial<MongoTransaction> | undefined)
    ?.session;

  return session instanceof ClientSession ? session : undefined;
}
