import { Logger } from '@nestjs/common';

import { DddMessagingOptions } from '../ddd-messaging.options';
import { InMemoryTransport } from '../transport/in-memory.transport';
import {
  PermanentTransportError,
  TransportMessage,
} from '../transport/message-transport';
import { InMemoryOutboxStore } from './in-memory-outbox.store';
import { InMemoryLeaseStore } from './lease.store';
import { OutboxRelay } from './outbox.relay';
import { OutboxEntry } from './outbox.store';

// A broker that takes `delayMs` to accept each message.
class SlowTransport extends InMemoryTransport {
  constructor(private readonly delayMs: number) {
    super(0);
  }

  override async publish(
    topic: string,
    messages: TransportMessage[],
  ): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, this.delayMs));
    await super.publish(topic, messages);
  }
}

// A broker that never answers.
class HangingTransport extends InMemoryTransport {
  override publish(): Promise<void> {
    return new Promise<void>(() => undefined);
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// A broker that refuses messages of chosen keys.
class RefusingTransport extends InMemoryTransport {
  readonly refusals = new Map<string, () => Error>();
  attempts = 0;

  override async publish(
    topic: string,
    messages: TransportMessage[],
  ): Promise<void> {
    this.attempts += 1;
    const refusal =
      this.refusals.get(messages[0].key) ?? this.refusals.get('*');
    if (refusal) throw refusal();
    await super.publish(topic, messages);
  }
}

const entry = (id: string, key: string, minutesAgo = 0, sequence = 0) =>
  ({
    id,
    type: 'ParcelWeighed',
    aggregateId: key,
    occurredAt: new Date().toISOString(),
    source: 'parcels',
    data: { grams: 1250 },
    topic: 'parcels',
    key,
    createdAt: new Date(Date.now() - minutesAgo * 60000),
    sequence,
    sentAt: null,
    attempts: 0,
    lastError: null,
    blockedAt: null,
  }) satisfies OutboxEntry;

const options = (
  relay: DddMessagingOptions['relay'] = {},
): DddMessagingOptions => ({
  source: 'parcels',
  groupId: 'parcels-test',
  subscribe: [],
  imports: [],
  relay: { autoStart: false, ...relay },
});

const sentIds = (transport: InMemoryTransport) =>
  transport.published('parcels').map((message) => message.headers['id']);

describe('ddd-messaging: OutboxRelay', () => {
  let store: InMemoryOutboxStore;
  let leases: InMemoryLeaseStore;
  let transport: RefusingTransport;
  let relay: OutboxRelay;

  beforeEach(() => {
    store = new InMemoryOutboxStore();
    leases = new InMemoryLeaseStore();
    transport = new RefusingTransport(0);
    relay = new OutboxRelay(store, leases, transport, options());
  });

  afterEach(async () => {
    await relay.onApplicationShutdown();
    jest.restoreAllMocks();
  });

  it('sends unsent entries in order with key and headers and marks them sent', async () => {
    await store.add([entry('e2', 'p1', 1), entry('e1', 'p1', 2)]);

    await relay.drain();

    expect(transport.published('parcels')).toEqual([
      {
        key: 'p1',
        value: expect.any(String),
        headers: { id: 'e1', type: 'ParcelWeighed' },
      },
      {
        key: 'p1',
        value: expect.any(String),
        headers: { id: 'e2', type: 'ParcelWeighed' },
      },
    ]);
    expect(JSON.parse(transport.published('parcels')[0].value)).toEqual({
      id: 'e1',
      type: 'ParcelWeighed',
      aggregateId: 'p1',
      occurredAt: expect.any(String),
      source: 'parcels',
      data: { grams: 1250 },
    });
    expect(await store.findUnsent(10)).toEqual([]);
  });

  it('stops on a transient error and leaves the entries unsent', async () => {
    await store.add([entry('e1', 'p1', 2), entry('e2', 'p2', 1)]);
    transport.refusals.set('*', () => new Error('broker unreachable'));

    await relay.drain();

    expect(transport.attempts).toBe(1);
    expect(await store.findUnsent(10)).toEqual([
      expect.objectContaining({ id: 'e1', attempts: 0, sentAt: null }),
      expect.objectContaining({ id: 'e2', attempts: 0, sentAt: null }),
    ]);
  });

  it('blocks a key after 5 permanent errors and keeps sending other keys', async () => {
    await store.add([
      entry('a1', 'A', 3),
      entry('a2', 'A', 2),
      entry('b1', 'B', 1),
    ]);
    transport.refusals.set(
      'A',
      () => new PermanentTransportError('message too large'),
    );

    for (let drain = 0; drain < 5; drain += 1) await relay.drain();

    expect(sentIds(transport)).toEqual(['b1']);
    expect(await relay.stats()).toEqual({
      unsent: 1,
      unsentOlderThan: 0,
      blocked: 1,
    });
    expect(await store.findUnsent(10)).toEqual([]);

    await relay.drain();
    expect(sentIds(transport)).toEqual(['b1']);
  });

  it('sends the waiting entries of a key in order once it is unblocked', async () => {
    await store.add([entry('a1', 'A', 3), entry('a2', 'A', 2)]);
    transport.refusals.set(
      'A',
      () => new PermanentTransportError('unknown topic'),
    );
    for (let drain = 0; drain < 5; drain += 1) await relay.drain();

    transport.refusals.clear();
    await store.unblock('a1');
    await relay.drain();

    expect(sentIds(transport)).toEqual(['a1', 'a2']);
  });

  it('only the holder of the lease sends', async () => {
    const second = new OutboxRelay(store, leases, transport, options());
    await store.add([
      entry('e1', 'p1', 3),
      entry('e2', 'p2', 2),
      entry('e3', 'p3', 1),
    ]);

    await Promise.all([relay.drain(), second.drain()]);
    await second.drain();

    expect(sentIds(transport)).toEqual(['e1', 'e2', 'e3']);
    await second.onApplicationShutdown();
  });

  it('keeps its lease for the whole drain, so a second relay sends nothing twice', async () => {
    // Five messages of 40 ms each take twice the lease of 100 ms.
    const slow = new SlowTransport(40);
    relay = new OutboxRelay(store, leases, slow, options({ leaseTtlMs: 100 }));
    const second = new OutboxRelay(
      store,
      leases,
      slow,
      options({ leaseTtlMs: 100 }),
    );
    await store.add(
      ['e1', 'e2', 'e3', 'e4', 'e5'].map((id, index) =>
        entry(id, `p${index}`, 5 - index),
      ),
    );

    const first = relay.drain();
    await sleep(150);
    await second.drain();
    await first;

    expect(sentIds(slow)).toEqual(['e1', 'e2', 'e3', 'e4', 'e5']);
    await second.onApplicationShutdown();
  });

  it('shuts down without waiting longer than one lease for a send that hangs', async () => {
    relay = new OutboxRelay(
      store,
      leases,
      new HangingTransport(0),
      options({ autoStart: true, pollIntervalMs: 60000, leaseTtlMs: 100 }),
    );
    await store.add([entry('e1', 'p1')]);
    relay.onApplicationBootstrap();
    await sleep(20);

    const started = Date.now();
    await relay.onApplicationShutdown();
    expect(Date.now() - started).toBeLessThan(1000);

    // The lease runs out by itself, and another relay sends the entry.
    await sleep(150);
    const next = new OutboxRelay(
      store,
      leases,
      transport,
      options({ leaseTtlMs: 100 }),
    );
    await next.drain();
    await next.onApplicationShutdown();

    expect(sentIds(transport)).toEqual(['e1']);
  });

  it('warns about entries unsent for longer than 300000 ms', async () => {
    const warn = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    await store.add([entry('old', 'p1', 6), entry('new', 'p2', 1)]);
    transport.refusals.set('*', () => new Error('broker unreachable'));

    await relay.drain();

    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining(
        '1 outbox entry unsent for longer than 300000 ms',
      ),
    );
  });

  it('drains on insert when started', async () => {
    relay = new OutboxRelay(
      store,
      leases,
      transport,
      options({ autoStart: true, pollIntervalMs: 60000 }),
    );
    relay.onApplicationBootstrap();

    await store.add([entry('e1', 'p1')]);
    for (
      let wait = 0;
      wait < 50 && sentIds(transport).length === 0;
      wait += 1
    ) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }

    expect(sentIds(transport)).toEqual(['e1']);
  });
});
