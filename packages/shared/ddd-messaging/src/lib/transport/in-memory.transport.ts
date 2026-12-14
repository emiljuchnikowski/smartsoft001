import {
  IMessageTransport,
  ReceivedMessage,
  TransportMessage,
  TransportSubscription,
} from './message-transport';

interface Group {
  subscription: TransportSubscription;
  queue: ReceivedMessage[];
  running: Promise<void> | null;
}

/**
 * A broker in the memory of one process, for tests and local work. Each
 * group reads its queue in order and gets a message again until its
 * `onMessage` resolves. A second subscription of the same group waits as a
 * standby and receives nothing.
 */
export class InMemoryTransport extends IMessageTransport {
  private readonly log = new Map<string, TransportMessage[]>();
  private readonly groups = new Map<string, Group>();
  private closed = false;

  constructor(private readonly redeliveryDelayMs = 10) {
    super();
  }

  async publish(topic: string, messages: TransportMessage[]): Promise<void> {
    if (this.closed) throw new Error('The in-memory transport is closed');

    this.log.set(topic, [...(this.log.get(topic) ?? []), ...messages]);

    for (const group of this.groups.values()) {
      if (!group.subscription.topics.includes(topic)) continue;
      group.queue.push(...messages.map((message) => ({ topic, ...message })));
      this.run(group);
    }
  }

  async subscribe(subscription: TransportSubscription): Promise<void> {
    if (this.groups.has(subscription.groupId)) return;

    this.groups.set(subscription.groupId, {
      subscription,
      queue: [],
      running: null,
    });
  }

  async close(): Promise<void> {
    this.closed = true;
    await Promise.all([...this.groups.values()].map((group) => group.running));
    this.groups.clear();
  }

  /** Every message ever published to the topic, in order. */
  published(topic: string): TransportMessage[] {
    return [...(this.log.get(topic) ?? [])];
  }

  /** Resolves when every group has handled its whole queue. */
  async drained(): Promise<void> {
    for (;;) {
      const running = [...this.groups.values()]
        .map((group) => group.running)
        .filter((promise): promise is Promise<void> => promise !== null);
      if (running.length === 0) return;

      await Promise.all(running);
    }
  }

  private run(group: Group): void {
    if (group.running) return;

    group.running = (async () => {
      while (group.queue.length > 0 && !this.closed) {
        try {
          await group.subscription.onMessage(group.queue[0]);
          group.queue.shift();
        } catch {
          // Not handled: the same message comes again, as from a broker
          // whose offset was not committed.
          await new Promise((resolve) =>
            setTimeout(resolve, this.redeliveryDelayMs),
          );
        }
      }
      group.running = null;
    })();
  }
}
