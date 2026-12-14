import { KafkaJS } from '@confluentinc/kafka-javascript';
import { Logger } from '@nestjs/common';

import { TransportMessage } from '@smartsoft001/ddd-messaging';

import { KafkaTransport } from './kafka.transport';

// The client is replaced here: a fatal error of an idempotent producer or a
// broken subscription cannot be caused on demand on a real broker.
interface MockClient {
  config: unknown;
  connect: jest.Mock;
  disconnect: jest.Mock;
  send: jest.Mock;
  subscribe: jest.Mock;
  run: jest.Mock;
  commitOffsets: jest.Mock;
}

const mockProducers: MockClient[] = [];
const mockConsumers: MockClient[] = [];
// False for a broker that does not answer: connecting, and tearing a
// connection down, then never end.
let mockBrokerAnswers = true;
const whenBrokerAnswers = () =>
  mockBrokerAnswers ? Promise.resolve() : new Promise<void>(() => undefined);

const mockClient = (config: unknown): MockClient => ({
  config,
  connect: jest.fn(whenBrokerAnswers),
  disconnect: jest.fn(whenBrokerAnswers),
  send: jest.fn(async () => []),
  subscribe: jest.fn(async () => undefined),
  run: jest.fn(async () => undefined),
  commitOffsets: jest.fn(async () => undefined),
});

jest.mock('@confluentinc/kafka-javascript', () => {
  const actual = jest.requireActual('@confluentinc/kafka-javascript');

  return {
    ...actual,
    KafkaJS: {
      ...actual.KafkaJS,
      Kafka: class {
        producer(config: unknown) {
          const producer = mockClient(config);
          mockProducers.push(producer);
          return producer;
        }

        consumer(config: unknown) {
          const consumer = mockClient(config);
          mockConsumers.push(consumer);
          return consumer;
        }
      },
    },
  };
});

const weighed: TransportMessage = {
  key: 'p1',
  value: JSON.stringify({ grams: 1250 }),
  headers: { id: 'm-0', type: 'ParcelWeighed' },
};

describe('ddd-messaging-kafka: KafkaTransport', () => {
  let transport: KafkaTransport;

  beforeEach(() => {
    mockProducers.length = 0;
    mockConsumers.length = 0;
    transport = new KafkaTransport({
      brokers: ['localhost:9092'],
      clientId: 'ddd-messaging-kafka-test',
    });
  });

  afterEach(async () => {
    await transport.close();
  });

  it('builds a new producer after a fatal error', async () => {
    await transport.publish('parcels', [weighed]);
    mockProducers[0].send.mockRejectedValueOnce(
      Object.assign(new Error('Fatal idempotent producer error'), {
        code: KafkaJS.ErrorCodes.ERR__FATAL,
        fatal: true,
      }),
    );

    await expect(transport.publish('parcels', [weighed])).rejects.toThrow(
      'Fatal idempotent producer error',
    );
    await transport.publish('parcels', [weighed]);

    expect(mockProducers).toHaveLength(2);
    expect(mockProducers[0].disconnect).toHaveBeenCalled();
    expect(mockProducers[1].send).toHaveBeenCalledTimes(1);
  });

  it('stops waiting after five seconds for a producer that still connects, and disconnects it', async () => {
    jest.useFakeTimers();
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    mockBrokerAnswers = false;
    try {
      void transport.publish('parcels', [weighed]).catch(() => undefined);
      let closed = false;
      void transport.close().then(() => {
        closed = true;
      });

      await jest.advanceTimersByTimeAsync(4999);
      expect(closed).toBe(false);
      await jest.advanceTimersByTimeAsync(1);

      expect(closed).toBe(true);
      // Disconnecting a producer that connects stops its retries.
      expect(mockProducers[0].disconnect).toHaveBeenCalledTimes(1);
    } finally {
      mockBrokerAnswers = true;
      jest.useRealTimers();
      jest.restoreAllMocks();
    }
  });

  it('leaves no consumer behind when a subscription fails', async () => {
    const subscription = {
      topics: ['parcels'],
      groupId: 'parcels-test',
      onMessage: async () => undefined,
    };
    const failing = transport.subscribe(subscription);
    mockConsumers[0].subscribe.mockRejectedValueOnce(
      new Error('Topic authorization failed'),
    );

    await expect(failing).rejects.toThrow('Topic authorization failed');
    // Disconnected at once, not left connected until the transport closes.
    expect(mockConsumers[0].disconnect).toHaveBeenCalledTimes(1);

    await transport.subscribe(subscription);
    await transport.close();

    expect(mockConsumers).toHaveLength(2);
    expect(mockConsumers[0].disconnect).toHaveBeenCalledTimes(1);
    expect(mockConsumers[1].disconnect).toHaveBeenCalledTimes(1);
  });
});
