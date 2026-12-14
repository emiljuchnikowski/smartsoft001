import { Collection, Db, MongoServerError } from 'mongodb';

import {
  DuplicateMessageError,
  IInboxStore,
  InboxEntry,
} from '@smartsoft001/ddd-messaging';
import { ITransaction } from '@smartsoft001/domain-core';

import { mongoSessionOf } from './mongo-transaction';

type InboxDocument = Omit<InboxEntry, 'id'> & { _id: string };

const DUPLICATE_KEY = 11000;

/**
 * The inbox as the MongoDB collection `inbox`. Entries go away on their own
 * after `ttlSeconds` (a TTL index on `processedAt`); a message redelivered
 * later than that is handled again.
 */
export class MongoInboxStore extends IInboxStore {
  private readonly collection: Collection<InboxDocument>;

  constructor(
    db: Db,
    private readonly ttlSeconds: number,
  ) {
    super();
    this.collection = db.collection<InboxDocument>('inbox');
  }

  async ensureIndexes(): Promise<void> {
    await this.collection.createIndex(
      { processedAt: 1 },
      { name: 'processed_expiry', expireAfterSeconds: this.ttlSeconds },
    );
  }

  async add(entry: InboxEntry, transaction?: ITransaction): Promise<void> {
    const { id, ...rest } = entry;

    try {
      await this.collection.insertOne(
        { _id: id, ...rest },
        { session: mongoSessionOf(transaction) },
      );
    } catch (error) {
      if (error instanceof MongoServerError && error.code === DUPLICATE_KEY) {
        throw new DuplicateMessageError(
          `Message ${entry.messageId} was already handled by ${entry.handler}`,
        );
      }
      throw error;
    }
  }
}
