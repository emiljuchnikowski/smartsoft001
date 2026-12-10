import { Logger } from '@nestjs/common';
import { Collection, Db, ReadPreference } from 'mongodb';

import {
  IOutboxStore,
  OutboxEntry,
  OutboxStats,
} from '@smartsoft001/ddd-messaging';
import { ITransaction } from '@smartsoft001/domain-core';

import { mongoSessionOf } from './mongo-transaction';

type OutboxDocument = Omit<OutboxEntry, 'id'> & { _id: string };

const toDocument = ({ id, ...rest }: OutboxEntry): OutboxDocument => ({
  _id: id,
  ...rest,
});

const toEntry = ({ _id, ...rest }: OutboxDocument): OutboxEntry => ({
  id: _id,
  ...rest,
});

/**
 * The outbox as the MongoDB collection `outbox`. Sent entries go away on
 * their own after `ttlSeconds` (a TTL index on `sentAt`); unsent ones stay.
 *
 * Entries are stamped with the time of the database server when they are
 * written (`createdAt`), not with the clock of the instance, so instances
 * whose clocks differ cannot swap the events of an aggregate: a command can
 * only save an aggregate after the previous command on it committed.
 */
export class MongoOutboxStore extends IOutboxStore {
  private readonly logger = new Logger(MongoOutboxStore.name);
  private readonly collection: Collection<OutboxDocument>;

  constructor(
    private readonly db: Db,
    private readonly ttlSeconds: number,
  ) {
    super();
    this.collection = db.collection<OutboxDocument>('outbox');
  }

  async ensureIndexes(): Promise<void> {
    await this.collection.createIndexes([
      {
        key: { sentAt: 1, createdAt: 1, sequence: 1 },
        name: 'unsent_in_order',
      },
      {
        key: { sentAt: 1 },
        name: 'sent_expiry',
        expireAfterSeconds: this.ttlSeconds,
      },
      { key: { key: 1, blockedAt: 1 }, name: 'blocked_keys' },
    ]);
  }

  async add(entries: OutboxEntry[], transaction?: ITransaction): Promise<void> {
    if (!entries.length) return;

    const createdAt = await this.serverTime();
    await this.collection.insertMany(
      entries.map((entry) => toDocument({ ...entry, createdAt })),
      { session: mongoSessionOf(transaction) },
    );
  }

  /** The clock of the primary, read outside the transaction. */
  private async serverTime(): Promise<Date> {
    const { localTime } = await this.db.command(
      { hello: 1 },
      { readPreference: ReadPreference.primary },
    );

    return localTime as Date;
  }

  async findUnsent(limit: number): Promise<OutboxEntry[]> {
    const blockedKeys = await this.collection.distinct('key', {
      sentAt: null,
      blockedAt: { $ne: null },
    });

    const documents = await this.collection
      .find({ sentAt: null, key: { $nin: blockedKeys } })
      .sort({ createdAt: 1, sequence: 1 })
      .limit(limit)
      .toArray();

    return documents.map(toEntry);
  }

  async markSent(id: string, sentAt: Date): Promise<void> {
    await this.collection.updateOne({ _id: id }, { $set: { sentAt } });
  }

  async recordFailure(
    id: string,
    error: string,
    block: boolean,
  ): Promise<void> {
    await this.collection.updateOne(
      { _id: id },
      {
        $inc: { attempts: 1 },
        $set: block
          ? { lastError: error, blockedAt: new Date() }
          : { lastError: error },
      },
    );
  }

  async unblock(id: string): Promise<void> {
    await this.collection.updateOne(
      { _id: id },
      { $set: { blockedAt: null, attempts: 0 } },
    );
  }

  async stats(olderThan: Date): Promise<OutboxStats> {
    const waiting = { sentAt: null, blockedAt: null };

    const [unsent, unsentOlderThan, blocked] = await Promise.all([
      this.collection.countDocuments(waiting),
      this.collection.countDocuments({
        ...waiting,
        createdAt: { $lt: olderThan },
      }),
      this.collection.countDocuments({
        sentAt: null,
        blockedAt: { $ne: null },
      }),
    ]);

    return { unsent, unsentOlderThan, blocked };
  }

  /**
   * Watches inserts through a change stream. The driver resumes the stream
   * after errors it can recover from; after any other error the stream
   * stops with a warning and the relay keeps polling.
   */
  watch(onInsert: () => void): () => void {
    const stream = this.collection.watch([
      { $match: { operationType: 'insert' } },
    ]);

    stream.on('change', () => onInsert());
    stream.on('error', (error: Error) => {
      this.logger.warn(
        `Outbox change stream stopped, the relay keeps polling: ${error.message}`,
      );
      void stream.close();
    });

    return () => void stream.close();
  }
}
