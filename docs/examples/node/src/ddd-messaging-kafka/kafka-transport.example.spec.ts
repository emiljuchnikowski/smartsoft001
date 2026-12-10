import { KafkaJS } from '@confluentinc/kafka-javascript';
import { Test, TestingModule } from '@nestjs/testing';

import { IMessageTransport } from '@smartsoft001/ddd-messaging';
import { KafkaTransport } from '@smartsoft001/ddd-messaging-kafka';

import { InvoicingModule } from './kafka-transport.example';

// The client is replaced in full, so the example runs where its native
// binding is not built. The error codes are the real ones the transport uses.
jest.mock('@confluentinc/kafka-javascript', () => ({
  KafkaJS: {
    Kafka: jest.fn().mockImplementation(() => ({
      producer: jest.fn(),
      consumer: jest.fn(),
    })),
    logLevel: { WARN: 2 },
    ErrorCodes: {
      ERR_MSG_SIZE_TOO_LARGE: 10,
      ERR_RECORD_LIST_TOO_LARGE: 18,
      ERR_INVALID_RECORD: 87,
      ERR__INVALID_ARG: -186,
      ERR_UNKNOWN_TOPIC_OR_PART: 3,
      ERR__UNKNOWN_TOPIC: -188,
      ERR_TOPIC_EXCEPTION: 17,
      ERR_TOPIC_AUTHORIZATION_FAILED: 29,
      ERR_CLUSTER_AUTHORIZATION_FAILED: 31,
      ERR__FATAL: -150,
    },
  },
}));

describe('docs-examples-node: Kafka transport', () => {
  let moduleRef: TestingModule;

  beforeEach(async () => {
    jest.mocked(KafkaJS.Kafka).mockClear();
    moduleRef = await Test.createTestingModule({
      imports: [InvoicingModule],
    }).compile();
  });

  afterEach(async () => {
    await moduleRef.close();
  });

  it('should provide Kafka as the transport with the brokers and the client id', () => {
    expect(moduleRef.get(IMessageTransport)).toBeInstanceOf(KafkaTransport);
    expect(KafkaJS.Kafka).toHaveBeenCalledWith({
      kafkaJS: expect.objectContaining({
        brokers: ['localhost:9092'],
        clientId: 'invoicing',
      }),
    });
  });

  it('should not connect to the broker while the application is built', () => {
    const kafka = jest.mocked(KafkaJS.Kafka).mock.results[0].value as {
      producer: jest.Mock;
      consumer: jest.Mock;
    };

    expect(kafka.producer).not.toHaveBeenCalled();
    expect(kafka.consumer).not.toHaveBeenCalled();
  });
});
