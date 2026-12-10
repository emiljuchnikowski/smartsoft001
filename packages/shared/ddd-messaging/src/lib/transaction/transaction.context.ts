import { ITransaction } from '@smartsoft001/domain-core';

import { AsyncLocalStorage } from 'node:async_hooks';

const storage = new AsyncLocalStorage<ITransaction>();

/**
 * The transaction of the code that runs now. The command wrapper opens it,
 * and every store that has to join it takes it from here, so that handlers
 * never pass a transaction around.
 */
export class TransactionContext {
  /** Runs `fn` with `transaction` as the current one, across every await. */
  static run<T>(transaction: ITransaction, fn: () => Promise<T>): Promise<T> {
    return storage.run(transaction, fn);
  }

  /** The current transaction, or `undefined` outside of one. */
  static current(): ITransaction | undefined {
    return storage.getStore();
  }
}
