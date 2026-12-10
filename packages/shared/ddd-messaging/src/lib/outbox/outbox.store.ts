import { ITransaction } from '@smartsoft001/domain-core';

import { MessageEnvelope } from '../envelope/message-envelope';

/** An event waiting in the outbox, with the state of its sending. */
export interface OutboxEntry extends MessageEnvelope {
  topic: string;
  key: string;
  /**
   * When the entry was written. A store may stamp it with its own clock;
   * the MongoDB store uses the time of the database server.
   */
  createdAt: Date;
  /** Position within the events published together. */
  sequence: number;
  sentAt: Date | null;
  /** Failed attempts the broker refused for good. */
  attempts: number;
  lastError: string | null;
  /** Set when the broker kept refusing the entry; its key waits. */
  blockedAt: Date | null;
}

/** Counts of the outbox that the relay reports and logs. */
export interface OutboxStats {
  /** Entries waiting to be sent, blocked ones not counted. */
  unsent: number;
  /** Waiting entries created before the given moment. */
  unsentOlderThan: number;
  /** Entries the relay stopped sending after their last failed attempt. */
  blocked: number;
}

/** Storage of the events that wait to be sent to the broker. */
export abstract class IOutboxStore {
  /** Stores the entries; inside `transaction` when one is given. */
  abstract add(
    entries: OutboxEntry[],
    transaction?: ITransaction,
  ): Promise<void>;

  /**
   * Entries to send, oldest first (creation time, then sequence). Entries
   * of a key that has a blocked entry wait, so the order of a key holds.
   */
  abstract findUnsent(limit: number): Promise<OutboxEntry[]>;

  abstract markSent(id: string, sentAt: Date): Promise<void>;

  /** Counts one more failed attempt; blocks the entry when `block` is set. */
  abstract recordFailure(
    id: string,
    error: string,
    block: boolean,
  ): Promise<void>;

  /**
   * Lets a blocked entry be sent again, with a fresh count of attempts.
   * Meant for the person who removed the cause of the refusals.
   */
  abstract unblock(id: string): Promise<void>;

  abstract stats(olderThan: Date): Promise<OutboxStats>;

  /** Calls `onInsert` after new entries are stored; returns the unsubscribe. */
  abstract watch(onInsert: () => void): () => void;
}
