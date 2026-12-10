import { InMemoryUnitOfWork } from '../transaction/in-memory.unit-of-work';
import { InMemoryOutboxStore } from './in-memory-outbox.store';
import { OutboxEntry } from './outbox.store';

const at = (minute: number) => new Date(Date.UTC(2026, 11, 7, 10, minute));

const entry = (
  id: string,
  key: string,
  createdAt: Date,
  sequence = 0,
): OutboxEntry => ({
  id,
  type: 'ParcelWeighed',
  aggregateId: key,
  occurredAt: createdAt.toISOString(),
  source: 'parcels',
  data: { grams: 1250 },
  topic: 'parcels',
  key,
  createdAt,
  sequence,
  sentAt: null,
  attempts: 0,
  lastError: null,
  blockedAt: null,
});

describe('ddd-messaging: InMemoryOutboxStore', () => {
  let store: InMemoryOutboxStore;

  beforeEach(() => {
    store = new InMemoryOutboxStore();
  });

  it('finds unsent entries in order of creation and sequence', async () => {
    await store.add([entry('late', 'p2', at(2))]);
    await store.add([
      entry('first-b', 'p1', at(1), 1),
      entry('sent', 'p3', at(0)),
    ]);
    await store.add([entry('first-a', 'p1', at(1), 0)]);
    await store.markSent('sent', at(3));

    expect((await store.findUnsent(10)).map((found) => found.id)).toEqual([
      'first-a',
      'first-b',
      'late',
    ]);
    expect((await store.findUnsent(2)).map((found) => found.id)).toEqual([
      'first-a',
      'first-b',
    ]);
  });

  it('skips every entry of a key that has a blocked entry', async () => {
    await store.add([
      entry('a1', 'A', at(1)),
      entry('a2', 'A', at(2)),
      entry('b1', 'B', at(3)),
    ]);

    await store.recordFailure('a1', 'message too large', true);

    expect((await store.findUnsent(10)).map((found) => found.id)).toEqual([
      'b1',
    ]);
  });

  it('records a failure as one more attempt with its error', async () => {
    await store.add([entry('a1', 'A', at(1))]);

    await store.recordFailure('a1', 'unknown topic', false);

    expect(await store.findUnsent(10)).toEqual([
      expect.objectContaining({
        id: 'a1',
        attempts: 1,
        lastError: 'unknown topic',
        blockedAt: null,
      }),
    ]);
  });

  it('counts unsent, old unsent and blocked', async () => {
    await store.add([
      entry('old', 'A', at(0)),
      entry('new', 'B', at(5)),
      entry('sent', 'C', at(0)),
      entry('blocked', 'D', at(0)),
    ]);
    await store.markSent('sent', at(1));
    await store.recordFailure('blocked', 'not authorized', true);

    expect(await store.stats(at(3))).toEqual({
      unsent: 2,
      unsentOlderThan: 1,
      blocked: 1,
    });
  });

  it('calls watchers on insert', async () => {
    const onInsert = jest.fn();
    const unsubscribe = store.watch(onInsert);

    await store.add([entry('a1', 'A', at(1))]);
    unsubscribe();
    await store.add([entry('a2', 'A', at(2))]);

    expect(onInsert).toHaveBeenCalledTimes(1);
  });

  it('takes the entries back when the in-memory transaction fails', async () => {
    await expect(
      new InMemoryUnitOfWork().scope(async (transaction) => {
        await store.add([entry('a1', 'A', at(1))], transaction);
        throw new Error('save refused');
      }),
    ).rejects.toThrow('save refused');

    expect(await store.findUnsent(10)).toEqual([]);
  });
});
