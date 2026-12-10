import { Collection, Db, MongoServerError } from 'mongodb';

import { ILeaseStore } from '@smartsoft001/ddd-messaging';

interface LeaseDocument {
  _id: string;
  owner: string;
  expiresAt: Date;
}

const DUPLICATE_KEY = 11000;

/**
 * Leases as documents of the MongoDB collection `outbox_locks`. Expiry is
 * judged by the clock of each instance (`now`), so instances should keep
 * their clocks in sync (the relay lease lasts seconds; usual drift is far
 * below).
 */
export class MongoLeaseStore extends ILeaseStore {
  private readonly collection: Collection<LeaseDocument>;

  constructor(
    db: Db,
    private readonly now: () => Date = () => new Date(),
  ) {
    super();
    this.collection = db.collection<LeaseDocument>('outbox_locks');
  }

  async acquire(name: string, owner: string, ttlMs: number): Promise<boolean> {
    const now = this.now();

    try {
      await this.collection.updateOne(
        { _id: name, $or: [{ owner }, { expiresAt: { $lte: now } }] },
        { $set: { owner, expiresAt: new Date(now.getTime() + ttlMs) } },
        { upsert: true },
      );
      return true;
    } catch (error) {
      // Another owner holds a lease that has not expired: the upsert
      // tried to insert a second document with the same name.
      if (error instanceof MongoServerError && error.code === DUPLICATE_KEY) {
        return false;
      }
      throw error;
    }
  }

  async release(name: string, owner: string): Promise<void> {
    await this.collection.deleteOne({ _id: name, owner });
  }
}
