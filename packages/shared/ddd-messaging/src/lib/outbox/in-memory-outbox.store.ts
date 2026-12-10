import { ITransaction } from '@smartsoft001/domain-core';

import { onRollback } from '../transaction/in-memory.unit-of-work';
import { IOutboxStore, OutboxEntry, OutboxStats } from './outbox.store';

const byCreationAndSequence = (a: OutboxEntry, b: OutboxEntry) =>
  a.createdAt.getTime() - b.createdAt.getTime() || a.sequence - b.sequence;

/**
 * An outbox in memory, for tests and local work. Entries added in an
 * in-memory transaction go away when that transaction fails.
 */
export class InMemoryOutboxStore extends IOutboxStore {
  private readonly entries = new Map<string, OutboxEntry>();
  private readonly watchers = new Set<() => void>();

  async add(entries: OutboxEntry[], transaction?: ITransaction): Promise<void> {
    for (const entry of entries) {
      this.entries.set(entry.id, { ...entry });
      onRollback(transaction, () => this.entries.delete(entry.id));
    }
    for (const watcher of this.watchers) watcher();
  }

  async findUnsent(limit: number): Promise<OutboxEntry[]> {
    const all = [...this.entries.values()];
    const blockedKeys = new Set(
      all.filter((entry) => entry.blockedAt).map((entry) => entry.key),
    );

    return all
      .filter(
        (entry) =>
          !entry.sentAt && !entry.blockedAt && !blockedKeys.has(entry.key),
      )
      .sort(byCreationAndSequence)
      .slice(0, limit)
      .map((entry) => ({ ...entry }));
  }

  async markSent(id: string, sentAt: Date): Promise<void> {
    this.get(id).sentAt = sentAt;
  }

  async unblock(id: string): Promise<void> {
    const entry = this.get(id);
    entry.blockedAt = null;
    entry.attempts = 0;
  }

  async recordFailure(
    id: string,
    error: string,
    block: boolean,
  ): Promise<void> {
    const entry = this.get(id);
    entry.attempts += 1;
    entry.lastError = error;
    if (block) entry.blockedAt = new Date();
  }

  async stats(olderThan: Date): Promise<OutboxStats> {
    const all = [...this.entries.values()];
    const waiting = all.filter((entry) => !entry.sentAt && !entry.blockedAt);

    return {
      unsent: waiting.length,
      unsentOlderThan: waiting.filter((entry) => entry.createdAt < olderThan)
        .length,
      blocked: all.filter((entry) => entry.blockedAt).length,
    };
  }

  watch(onInsert: () => void): () => void {
    this.watchers.add(onInsert);
    return () => this.watchers.delete(onInsert);
  }

  private get(id: string): OutboxEntry {
    const entry = this.entries.get(id);
    if (!entry) throw new Error(`Outbox entry ${id} does not exist`);
    return entry;
  }
}
