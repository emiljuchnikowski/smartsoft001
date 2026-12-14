import { InMemoryTransport } from './in-memory.transport';
import { ReceivedMessage, TransportMessage } from './message-transport';

const message = (key: string, value: string): TransportMessage => ({
  key,
  value,
  headers: { id: `${key}-${value}`, type: 'ParcelWeighed' },
});

describe('ddd-messaging: InMemoryTransport', () => {
  let transport: InMemoryTransport;

  beforeEach(() => {
    transport = new InMemoryTransport(0);
  });

  afterEach(async () => {
    await transport.close();
  });

  it('delivers to every group subscribed to the topic, once per group', async () => {
    const received: string[] = [];
    for (const groupId of ['billing', 'labels']) {
      await transport.subscribe({
        topics: ['parcels'],
        groupId,
        onMessage: async (incoming) => {
          received.push(`${groupId}:${incoming.value}`);
        },
      });
    }
    await transport.subscribe({
      topics: ['quotes'],
      groupId: 'quotes-only',
      onMessage: async (incoming) => {
        received.push(`quotes-only:${incoming.value}`);
      },
    });

    await transport.publish('parcels', [message('p1', 'a')]);
    await transport.drained();

    expect(received.sort()).toEqual(['billing:a', 'labels:a']);
  });

  it('keeps the order of one key within a group', async () => {
    const received: string[] = [];
    await transport.subscribe({
      topics: ['parcels'],
      groupId: 'billing',
      onMessage: async (incoming) => {
        await new Promise((resolve) => setTimeout(resolve, 5));
        received.push(incoming.value);
      },
    });

    await transport.publish('parcels', [
      message('p1', 'a'),
      message('p1', 'b'),
    ]);
    await transport.publish('parcels', [message('p1', 'c')]);
    await transport.drained();

    expect(received).toEqual(['a', 'b', 'c']);
  });

  it('delivers a message again when onMessage rejects', async () => {
    const calls: ReceivedMessage[] = [];
    await transport.subscribe({
      topics: ['parcels'],
      groupId: 'billing',
      onMessage: async (incoming) => {
        calls.push(incoming);
        if (calls.length === 1) throw new Error('database down');
      },
    });

    await transport.publish('parcels', [message('p1', 'a')]);
    await transport.drained();

    expect(calls).toHaveLength(2);
    expect(calls[1]).toEqual({ topic: 'parcels', ...message('p1', 'a') });
  });

  it('drained() waits for queued messages', async () => {
    let handled = 0;
    await transport.subscribe({
      topics: ['parcels'],
      groupId: 'billing',
      onMessage: async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
        handled += 1;
      },
    });

    await transport.publish('parcels', [
      message('p1', 'a'),
      message('p2', 'b'),
    ]);
    await transport.drained();

    expect(handled).toBe(2);
  });

  it('published() lists messages of a topic', async () => {
    await transport.publish('parcels', [message('p1', 'a')]);
    await transport.publish('quotes', [message('q1', 'b')]);
    await transport.publish('parcels', [message('p2', 'c')]);

    expect(transport.published('parcels')).toEqual([
      message('p1', 'a'),
      message('p2', 'c'),
    ]);
    expect(transport.published('labels')).toEqual([]);
  });
});
