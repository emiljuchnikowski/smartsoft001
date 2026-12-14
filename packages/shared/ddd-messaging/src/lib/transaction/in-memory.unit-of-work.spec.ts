import { ITransaction } from '@smartsoft001/domain-core';

import { InMemoryUnitOfWork, onRollback } from './in-memory.unit-of-work';

describe('ddd-messaging: InMemoryUnitOfWork', () => {
  it('runs the definition once with a transaction that has no connection', async () => {
    const seen: ITransaction[] = [];

    await new InMemoryUnitOfWork().scope(async (transaction) => {
      seen.push(transaction);
    });

    expect(seen).toHaveLength(1);
    expect(seen[0].connection).toBeNull();
  });

  it('passes the error of the definition on', async () => {
    await expect(
      new InMemoryUnitOfWork().scope(async () => {
        throw new Error('label printer offline');
      }),
    ).rejects.toThrow('label printer offline');
  });

  it('undoes what was registered, newest first, when the definition throws', async () => {
    const undone: string[] = [];

    await expect(
      new InMemoryUnitOfWork().scope(async (transaction) => {
        onRollback(transaction, () => undone.push('first'));
        onRollback(transaction, () => undone.push('second'));
        throw new Error('label printer offline');
      }),
    ).rejects.toThrow('label printer offline');

    expect(undone).toEqual(['second', 'first']);
  });

  it('keeps what was registered when the definition resolves', async () => {
    const undone: string[] = [];

    await new InMemoryUnitOfWork().scope(async (transaction) => {
      onRollback(transaction, () => undone.push('first'));
    });

    expect(undone).toEqual([]);
  });

  it('ignores an undo step outside an in-memory transaction', () => {
    expect(() =>
      onRollback({ connection: 'session-1' }, () => undefined),
    ).not.toThrow();
    expect(() => onRollback(undefined, () => undefined)).not.toThrow();
  });
});
