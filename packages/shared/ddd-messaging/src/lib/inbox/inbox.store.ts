import { ITransaction } from '@smartsoft001/domain-core';

import { onRollback } from '../transaction/in-memory.unit-of-work';

/** A record that one handler processed one message. */
export interface InboxEntry {
  /** `<message id>:<handler id>`, unique. */
  id: string;
  messageId: string;
  handler: string;
  topic: string;
  type: string;
  processedAt: Date;
}

/** The handler already processed this message. */
export class DuplicateMessageError extends Error {}

/**
 * Storage of processed messages. An entry is written in the transaction of
 * the handler's work, so the work and the entry commit together.
 */
export abstract class IInboxStore {
  /** @throws `DuplicateMessageError` when an entry with this id exists. */
  abstract add(entry: InboxEntry, transaction?: ITransaction): Promise<void>;
}

/**
 * An inbox in memory, for tests and local work. Entries added in an
 * in-memory transaction go away when that transaction fails.
 */
export class InMemoryInboxStore extends IInboxStore {
  private readonly entries = new Map<string, InboxEntry>();

  async add(entry: InboxEntry, transaction?: ITransaction): Promise<void> {
    if (this.entries.has(entry.id)) {
      throw new DuplicateMessageError(
        `Message ${entry.messageId} was already handled by ${entry.handler}`,
      );
    }

    this.entries.set(entry.id, { ...entry });
    onRollback(transaction, () => this.entries.delete(entry.id));
  }
}
