import { connect } from 'amqplib';

import {
  PermanentTransportError,
  ReceivedMessage,
  TransportMessage,
} from '@smartsoft001/ddd-messaging';

import { randomUUID } from 'node:crypto';

import {
  closeRabbitMqConnections,
  createRabbitMqUser,
  deleteRabbitMqUser,
  rabbitMqUrlFromEnv,
} from '../testing/rabbitmq-broker';
import { RabbitMqTransport } from './rabbitmq.transport';

jest.setTimeout(60000);

const url = rabbitMqUrlFromEnv();
const describeOnRabbitMq = url ? describe : describe.skip;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const waitFor = async (condition: () => boolean, timeoutMs = 30000) => {
  for (let waited = 0; waited < timeoutMs && !condition(); waited += 50) {
    await sleep(50);
  }
};

const weighed = (key: string, id: string): TransportMessage => ({
  key,
  value: JSON.stringify({ id, grams: 1250 }),
  headers: { id, type: 'ParcelWeighed' },
});

describeOnRabbitMq(
  'ddd-messaging-rabbitmq: RabbitMqTransport on a real broker (skipped unless RABBITMQ_URL is set)',
  () => {
    const brokerUrl = url as string;
    let topic: string;
    let groupId: string;
    let connectionName: string;
    let transport: RabbitMqTransport;
    const others: RabbitMqTransport[] = [];

    const ids = (messages: ReceivedMessage[]) =>
      messages.map((message) => message.headers['id']);

    beforeEach(() => {
      const suffix = randomUUID();
      topic = `parcels-${suffix}`;
      groupId = `parcels-test-${suffix}`;
      connectionName = `parcels-test-${suffix}`;
      transport = new RabbitMqTransport({ url: brokerUrl, connectionName });
    });

    afterEach(async () => {
      await Promise.all(
        [transport, ...others.splice(0)].map((each) => each.close()),
      );
    });

    it('delivers messages of one key in order with key and headers', async () => {
      const received: ReceivedMessage[] = [];
      await transport.subscribe({
        topics: [topic],
        groupId,
        onMessage: async (message) => {
          received.push(message);
        },
      });

      const ordered = ['m-0', 'm-1', 'm-2', 'm-3', 'm-4'].map((id) =>
        weighed('p1', id),
      );
      await transport.publish(topic, ordered.slice(0, 2));
      await transport.publish(topic, [weighed('p2', 'other-0')]);
      await transport.publish(topic, ordered.slice(2));

      await waitFor(() => received.length === 6);

      expect(received.filter((message) => message.key === 'p1')).toEqual(
        ordered.map((message) => ({ ...message, topic })),
      );
      expect(received).toContainEqual({
        ...weighed('p2', 'other-0'),
        topic,
      });
    });

    it('delivers a message again when onMessage rejects, without losing it', async () => {
      const deliveries: string[] = [];
      let refused = false;
      await transport.subscribe({
        topics: [topic],
        groupId,
        onMessage: async (message) => {
          deliveries.push(message.headers['id']);
          if (message.headers['id'] === 'm-0' && !refused) {
            refused = true;
            throw new Error('parcel store offline');
          }
        },
      });

      await transport.publish(topic, [
        weighed('p1', 'm-0'),
        weighed('p1', 'm-1'),
      ]);
      await waitFor(() => deliveries.includes('m-1'));

      expect(deliveries).toEqual(['m-0', 'm-0', 'm-1']);
    });

    it('resumes a group after the last message it handled', async () => {
      const first: string[] = [];
      await transport.subscribe({
        topics: [topic],
        groupId,
        onMessage: async (message) => {
          first.push(message.headers['id']);
        },
      });
      await transport.publish(topic, [
        weighed('p1', 'm-0'),
        weighed('p1', 'm-1'),
      ]);
      await waitFor(() => first.length === 2);
      await transport.close();

      const second: string[] = [];
      transport = new RabbitMqTransport({ url: brokerUrl, connectionName });
      await transport.subscribe({
        topics: [topic],
        groupId,
        onMessage: async (message) => {
          second.push(message.headers['id']);
        },
      });
      await transport.publish(topic, [weighed('p1', 'm-2')]);
      await waitFor(() => second.length > 0);

      expect(first).toEqual(['m-0', 'm-1']);
      expect(second).toEqual(['m-2']);
    });

    it('acks a message whose handler is running when the transport closes', async () => {
      const first: string[] = [];
      let running = false;
      await transport.subscribe({
        topics: [topic],
        groupId,
        onMessage: async (message) => {
          running = true;
          await sleep(300);
          first.push(message.headers['id']);
        },
      });
      await transport.publish(topic, [weighed('p1', 'm-0')]);
      await waitFor(() => running);
      await transport.close();

      const second: string[] = [];
      transport = new RabbitMqTransport({ url: brokerUrl, connectionName });
      await transport.subscribe({
        topics: [topic],
        groupId,
        onMessage: async (message) => {
          second.push(message.headers['id']);
        },
      });
      await transport.publish(topic, [weighed('p1', 'm-1')]);
      await waitFor(() => second.includes('m-1'));

      expect(second).toEqual(['m-1']);
      expect(first).toEqual(['m-0']);
    });

    it('sends what a running handler publishes while the transport closes, and leaves no connection open', async () => {
      let running = false;
      let deadLetter: Promise<void> | undefined;
      await transport.subscribe({
        topics: [topic],
        groupId,
        onMessage: async () => {
          running = true;
          await sleep(300);
          // As the consumer does when it sends a message to its dead letters.
          deadLetter = transport.publish(`${topic}.dlq`, [
            weighed('p1', 'dead-0'),
          ]);
          await deadLetter;
        },
      });
      await transport.publish(topic, [weighed('p1', 'm-0')]);
      await waitFor(() => running);
      await transport.close();

      await expect(deadLetter).resolves.toBeUndefined();
      // The management API lists a connection after its next statistics
      // round, about 5 s.
      await sleep(6000);
      expect(await closeRabbitMqConnections(brokerUrl, connectionName)).toBe(0);
    });

    it('refuses to send or subscribe once it is closed, instead of connecting again', async () => {
      await transport.publish(topic, [weighed('p1', 'm-0')]);
      await transport.close();

      await expect(
        transport.publish(topic, [weighed('p1', 'm-1')]),
      ).rejects.toThrow('The RabbitMQ transport is closed');
      await expect(
        transport.subscribe({
          topics: [topic],
          groupId,
          onMessage: async () => undefined,
        }),
      ).rejects.toThrow('The RabbitMQ transport is closed');
    });

    it('lets only one of two consumers of a group read, so a key keeps its order', async () => {
      const first: ReceivedMessage[] = [];
      const second: ReceivedMessage[] = [];
      const standby = new RabbitMqTransport({ url: brokerUrl, connectionName });
      others.push(standby);
      await transport.subscribe({
        topics: [topic],
        groupId,
        onMessage: async (message) => {
          first.push(message);
        },
      });
      await standby.subscribe({
        topics: [topic],
        groupId,
        onMessage: async (message) => {
          second.push(message);
        },
      });

      await transport.publish(
        topic,
        ['m-0', 'm-1', 'm-2', 'm-3', 'm-4'].map((id) => weighed('p1', id)),
      );
      await waitFor(() => first.length + second.length === 5);

      expect(ids(first)).toEqual(['m-0', 'm-1', 'm-2', 'm-3', 'm-4']);
      expect(second).toEqual([]);

      // When the active consumer goes away, the other one takes over.
      await transport.close();
      await standby.publish(topic, [weighed('p1', 'm-5')]);
      await waitFor(() => second.length > 0);

      expect(ids(second)).toEqual(['m-5']);
    });

    it('refuses a message larger than the broker allows as permanent', async () => {
      const tooLarge: TransportMessage = {
        key: 'p1',
        value: 'x'.repeat(17 * 1024 * 1024),
        headers: { id: 'too-large', type: 'ParcelWeighed' },
      };

      await expect(transport.publish(topic, [tooLarge])).rejects.toThrow(
        PermanentTransportError,
      );

      const received: ReceivedMessage[] = [];
      await transport.subscribe({
        topics: [topic],
        groupId,
        onMessage: async (message) => {
          received.push(message);
        },
      });
      await transport.publish(topic, [weighed('p1', 'm-0')]);
      await waitFor(() => received.length > 0);

      expect(ids(received)).toEqual(['m-0']);
    });

    it('refuses a message the user may not publish as permanent', async () => {
      const user = `parcels-reader-${randomUUID()}`;
      const restricted = new RabbitMqTransport({
        url: await createRabbitMqUser(brokerUrl, user, '^$'),
      });

      try {
        await expect(
          restricted.publish(topic, [weighed('p1', 'm-0')]),
        ).rejects.toThrow(PermanentTransportError);
      } finally {
        await restricted.close();
        await deleteRabbitMqUser(brokerUrl, user);
      }
    });

    it('consumes again after the broker closed the connection', async () => {
      const received: ReceivedMessage[] = [];
      await transport.subscribe({
        topics: [topic],
        groupId,
        onMessage: async (message) => {
          received.push(message);
        },
      });
      await transport.publish(topic, [weighed('p1', 'm-0')]);
      await waitFor(() => received.length === 1);

      let closed = 0;
      for (let waited = 0; waited < 20000 && !closed; waited += 500) {
        closed = await closeRabbitMqConnections(brokerUrl, connectionName);
        if (!closed) await sleep(500);
      }
      expect(closed).toBeGreaterThan(0);

      // A publish that meets the lost connection fails as transient, and
      // the relay sends the entry again; so does this test.
      for (let attempt = 0; attempt < 100; attempt += 1) {
        const sent = await transport
          .publish(topic, [weighed('p1', 'm-1')])
          .then(() => true)
          .catch(() => false);
        if (sent) break;
        await sleep(100);
      }
      await waitFor(() => received.length >= 2);

      // At least once: a resend may bring m-1 twice.
      expect([...new Set(ids(received))]).toEqual(['m-0', 'm-1']);
    });

    it('consumes again after the broker cancelled the consumer', async () => {
      const received: string[] = [];
      await transport.subscribe({
        topics: [topic],
        groupId,
        onMessage: async (message) => {
          received.push(message.headers['id']);
        },
      });

      // Deleting the queue cancels its consumer, as a broker-side cancel does.
      const connection = await connect(brokerUrl);
      try {
        const channel = await connection.createChannel();
        await channel.deleteQueue(groupId);
      } finally {
        await connection.close();
      }

      // Until the queue is declared again, the exchange drops the messages.
      for (let n = 0; n < 50 && received.length === 0; n += 1) {
        await transport.publish(topic, [weighed('p1', `m-${n}`)]);
        await sleep(200);
      }

      expect(received.length).toBeGreaterThan(0);
    });

    it('subscribes once after a start that failed, without a second consumer', async () => {
      const user = `parcels-late-${randomUUID()}`;
      const lateUrl = new URL(brokerUrl);
      lateUrl.username = user;
      lateUrl.password = `${user}-password`;
      const late = new RabbitMqTransport({ url: lateUrl.toString() });
      others.push(late);
      const subscription = {
        topics: [topic],
        groupId,
        onMessage: async () => undefined,
      };

      try {
        // The user does not exist yet, so the first start fails.
        await expect(late.subscribe(subscription)).rejects.toThrow();
        await createRabbitMqUser(brokerUrl, user, '.*');
        await late.subscribe(subscription);

        const connection = await connect(brokerUrl);
        try {
          const channel = await connection.createChannel();
          const { consumerCount } = await channel.checkQueue(groupId);

          expect(consumerCount).toBe(1);
        } finally {
          await connection.close();
        }
      } finally {
        await late.close();
        await deleteRabbitMqUser(brokerUrl, user);
      }
    });

    it('keeps the dead letters of a subscribed topic in the queue <topic>.dlq', async () => {
      await transport.subscribe({
        topics: [topic],
        groupId,
        onMessage: async () => undefined,
      });

      await transport.publish(`${topic}.dlq`, [
        {
          ...weighed('p1', 'm-0'),
          headers: {
            id: 'm-0',
            type: 'ParcelWeighed',
            handler: 'close-parcel',
            error: 'parcel store offline',
          },
        },
      ]);

      const connection = await connect(brokerUrl);
      try {
        const channel = await connection.createChannel();
        const dead = await channel.get(`${topic}.dlq`, { noAck: true });

        expect(dead && dead.properties.headers).toMatchObject({
          id: 'm-0',
          handler: 'close-parcel',
          error: 'parcel store offline',
        });
      } finally {
        await connection.close();
      }
    });
  },
);
