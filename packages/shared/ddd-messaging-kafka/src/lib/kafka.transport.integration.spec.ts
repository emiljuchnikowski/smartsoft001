import {
  PermanentTransportError,
  ReceivedMessage,
  TransportMessage,
} from '@smartsoft001/ddd-messaging';

import { randomUUID } from 'node:crypto';

import {
  createKafkaTopics,
  kafkaBrokersFromEnv,
} from '../testing/kafka-topics';
import { KafkaTransport } from './kafka.transport';

jest.setTimeout(60000);

const brokers = kafkaBrokersFromEnv();
const describeOnKafka = brokers.length ? describe : describe.skip;

const waitFor = async (condition: () => boolean, timeoutMs = 30000) => {
  for (let waited = 0; waited < timeoutMs && !condition(); waited += 50) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
};

const weighed = (key: string, id: string): TransportMessage => ({
  key,
  value: JSON.stringify({ id, grams: 1250 }),
  headers: { id, type: 'ParcelWeighed' },
});

describeOnKafka(
  'ddd-messaging-kafka: KafkaTransport on a real broker (skipped unless KAFKA_BROKERS is set)',
  () => {
    let topic: string;
    let groupId: string;
    let transport: KafkaTransport;

    beforeEach(async () => {
      const suffix = randomUUID();
      topic = `parcels-${suffix}`;
      groupId = `parcels-test-${suffix}`;
      await createKafkaTopics(brokers, [topic]);
      transport = new KafkaTransport({
        brokers,
        clientId: 'ddd-messaging-kafka-test',
      });
    });

    afterEach(async () => {
      await transport.close();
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
      transport = new KafkaTransport({
        brokers,
        clientId: 'ddd-messaging-kafka-test',
      });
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

    it('starts a new group at the end of the topic when fromBeginning is false', async () => {
      await transport.publish(topic, [weighed('p1', 'm-0')]);

      const received: string[] = [];
      const latest = new KafkaTransport({
        brokers,
        clientId: 'ddd-messaging-kafka-test',
        fromBeginning: false,
      });
      try {
        await latest.subscribe({
          topics: [topic],
          groupId,
          onMessage: async (message) => {
            received.push(message.headers['id']);
          },
        });
        // The group gets its partitions a moment after it subscribes.
        for (let n = 1; n <= 50 && received.length === 0; n += 1) {
          await transport.publish(topic, [weighed('p1', `m-${n}`)]);
          await new Promise((resolve) => setTimeout(resolve, 200));
        }
      } finally {
        await latest.close();
      }

      expect(received.length).toBeGreaterThan(0);
      expect(received).not.toContain('m-0');
    });

    it('refuses a message larger than Kafka allows as permanent', async () => {
      const tooLarge: TransportMessage = {
        key: 'p1',
        value: 'x'.repeat(2 * 1024 * 1024),
        headers: { id: 'too-large', type: 'ParcelWeighed' },
      };

      await expect(transport.publish(topic, [tooLarge])).rejects.toThrow(
        PermanentTransportError,
      );
    });
  },
);
