import { ITransaction } from '@smartsoft001/domain-core';

import { TransactionContext } from './transaction.context';

describe('ddd-messaging: TransactionContext', () => {
  it('gives the transaction to code run inside, also after await', async () => {
    const transaction: ITransaction = { connection: 'session-1' };

    const seen = await TransactionContext.run(transaction, async () => {
      await new Promise((resolve) => setTimeout(resolve, 1));
      return TransactionContext.current();
    });

    expect(seen).toBe(transaction);
  });

  it('has no transaction outside run', async () => {
    await TransactionContext.run({ connection: 'session-1' }, async () => 1);

    expect(TransactionContext.current()).toBeUndefined();
  });
});
