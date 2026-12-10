import {
  Inject,
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnApplicationShutdown,
} from '@nestjs/common';

import { randomUUID } from 'node:crypto';

import type { DddMessagingOptions } from '../ddd-messaging.options';
import {
  DDD_MESSAGING_OPTIONS,
  DEFAULT_RELAY_OPTIONS,
} from '../ddd-messaging.options';
import { MessageEnvelope } from '../envelope/message-envelope';
import { settledWithin } from '../settled-within';
import {
  IMessageTransport,
  PermanentTransportError,
  TransportMessage,
} from '../transport/message-transport';
import { ILeaseStore } from './lease.store';
import { IOutboxStore, OutboxEntry, OutboxStats } from './outbox.store';

const LEASE = 'outbox-relay';

const toMessage = (entry: OutboxEntry): TransportMessage => {
  const envelope: MessageEnvelope = {
    id: entry.id,
    type: entry.type,
    aggregateId: entry.aggregateId,
    occurredAt: entry.occurredAt,
    source: entry.source,
    data: entry.data,
  };

  return {
    key: entry.key,
    value: JSON.stringify(envelope),
    headers: { id: entry.id, type: entry.type },
  };
};

/**
 * Sends the outbox to the broker. Only the instance that holds the lease
 * sends, in the order of the outbox, so the events of an aggregate keep
 * their order. The lease is renewed every third of its time while a drain
 * runs; a drain that loses it stops before the next entry. An entry the
 * broker refuses for good is retried on later drains and blocked after the
 * last attempt; its key then waits and the other keys go on. An error that
 * may pass ends the drain; the entries wait for the next one.
 */
@Injectable()
export class OutboxRelay
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly logger = new Logger(OutboxRelay.name);
  private readonly owner = randomUUID();
  private readonly settings: typeof DEFAULT_RELAY_OPTIONS;
  private running: Promise<void> | null = null;
  private requested = false;
  private stopping = false;
  private timer: ReturnType<typeof setInterval> | null = null;
  private readonly renewals = new Set<ReturnType<typeof setInterval>>();
  private unwatch: (() => void) | null = null;

  constructor(
    private readonly outbox: IOutboxStore,
    private readonly leases: ILeaseStore,
    private readonly transport: IMessageTransport,
    @Inject(DDD_MESSAGING_OPTIONS) options: DddMessagingOptions,
  ) {
    this.settings = { ...DEFAULT_RELAY_OPTIONS, ...options.relay };
  }

  onApplicationBootstrap(): void {
    if (!this.settings.autoStart) return;

    this.unwatch = this.outbox.watch(() => this.request());
    this.timer = setInterval(
      () => this.request(),
      this.settings.pollIntervalMs,
    );
    this.request();
  }

  async onApplicationShutdown(): Promise<void> {
    this.stopping = true;
    this.unwatch?.();
    if (this.timer) clearInterval(this.timer);
    this.requested = false;

    // A send that hangs (a broker that does not answer) holds the shutdown
    // for one lease at most; the lease is then left to expire, so no other
    // instance sends that entry while this send may still go through.
    const finished = await settledWithin(
      this.running,
      this.settings.leaseTtlMs,
    );
    for (const renewal of this.renewals) clearInterval(renewal);
    this.renewals.clear();
    if (finished) await this.leases.release(LEASE, this.owner);
  }

  /** Sends what it can, while holding the lease. */
  async drain(): Promise<void> {
    if (this.stopping) return;

    const ttl = this.settings.leaseTtlMs;
    if (!(await this.leases.acquire(LEASE, this.owner, ttl))) return;

    const lease = { held: true };
    const renewal = setInterval(
      () => {
        this.leases.acquire(LEASE, this.owner, ttl).then(
          (held) => {
            lease.held &&= held;
          },
          () => {
            lease.held = false;
          },
        );
      },
      Math.max(1, Math.floor(ttl / 3)),
    );
    this.renewals.add(renewal);

    try {
      await this.sendBatches(lease);
    } finally {
      clearInterval(renewal);
      this.renewals.delete(renewal);
      await this.warnAboutWaitingEntries();
    }
  }

  stats(): Promise<OutboxStats> {
    return this.outbox.stats(
      new Date(Date.now() - this.settings.unsentWarningAfterMs),
    );
  }

  private async sendBatches(lease: { held: boolean }): Promise<void> {
    const failedKeys = new Set<string>();

    for (;;) {
      const batch = await this.outbox.findUnsent(this.settings.batchSize);
      const candidates = batch.filter((entry) => !failedKeys.has(entry.key));
      if (candidates.length === 0) return;

      for (const entry of candidates) {
        if (this.stopping) return;
        if (!lease.held) {
          this.logger.warn(
            'Outbox relay lost its lease; another instance sends from here',
          );
          return;
        }
        // An earlier entry of this key failed in this drain: keep the order.
        if (failedKeys.has(entry.key)) continue;

        try {
          await this.transport.publish(entry.topic, [toMessage(entry)]);
          await this.outbox.markSent(entry.id, new Date());
        } catch (error) {
          if (!(error instanceof PermanentTransportError)) {
            this.logger.warn(
              `Outbox sending paused, the broker failed: ${String(error)}`,
            );
            return;
          }

          const block = entry.attempts + 1 >= this.settings.maxAttempts;
          await this.outbox.recordFailure(entry.id, error.message, block);
          failedKeys.add(entry.key);
          if (block) {
            this.logger.error(
              `Outbox entry ${entry.id} (${entry.type}, key ${entry.key}) blocked after ${this.settings.maxAttempts} refusals: ${error.message}`,
            );
          }
        }
      }

      if (batch.length < this.settings.batchSize) return;
    }
  }

  private async warnAboutWaitingEntries(): Promise<void> {
    const { unsentOlderThan, blocked } = await this.stats();
    if (unsentOlderThan > 0) {
      this.logger.warn(
        `${unsentOlderThan} outbox ${unsentOlderThan === 1 ? 'entry' : 'entries'} unsent for longer than ${this.settings.unsentWarningAfterMs} ms`,
      );
    }
    if (blocked > 0) {
      this.logger.warn(`${blocked} outbox entries blocked`);
    }
  }

  // Runs one drain at a time; a request during a drain runs one more after it.
  private request(): void {
    this.requested = true;
    if (this.running) return;

    this.running = (async () => {
      while (this.requested) {
        this.requested = false;
        try {
          await this.drain();
        } catch (error) {
          this.logger.error(`Outbox drain failed: ${String(error)}`);
        }
      }
      this.running = null;
    })();
  }
}
