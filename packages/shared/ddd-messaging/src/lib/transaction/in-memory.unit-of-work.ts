import { ITransaction, IUnitOfWork } from '@smartsoft001/domain-core';

interface InMemoryTransaction extends ITransaction {
  connection: null;
  rollbacks: Array<() => void>;
}

const isInMemory = (
  transaction: ITransaction | undefined,
): transaction is InMemoryTransaction =>
  Array.isArray((transaction as InMemoryTransaction | undefined)?.rollbacks);

/**
 * Registers how to take back a write made in memory, so that it goes away
 * when the in-memory transaction fails, as it would in a database. Does
 * nothing outside an in-memory transaction.
 */
export function onRollback(
  transaction: ITransaction | undefined,
  undo: () => void,
): void {
  if (isInMemory(transaction)) transaction.rollbacks.push(undo);
}

/**
 * A unit of work for stores kept in memory, for tests and local work. It
 * runs the definition once; when the definition throws, it takes back the
 * writes the stores registered with `onRollback`, newest first.
 */
export class InMemoryUnitOfWork extends IUnitOfWork {
  async scope(
    definition: (transaction: ITransaction) => Promise<void>,
  ): Promise<void> {
    const transaction: InMemoryTransaction = {
      connection: null,
      rollbacks: [],
    };

    try {
      await definition(transaction);
    } catch (error) {
      for (const undo of [...transaction.rollbacks].reverse()) undo();
      throw error;
    }
  }
}
