import { Test, TestingModule } from '@nestjs/testing';
import { connect } from 'amqplib';

import { IMessageTransport } from '@smartsoft001/ddd-messaging';
import { RabbitMqTransport } from '@smartsoft001/ddd-messaging-rabbitmq';

import { ShippingModule } from './rabbitmq-transport.example';

// The broker is never reached: the spec checks the wiring only.
jest.mock('amqplib', () => ({ connect: jest.fn() }));

describe('docs-examples-node: RabbitMQ transport', () => {
  let moduleRef: TestingModule;

  beforeEach(async () => {
    jest.mocked(connect).mockClear();
    moduleRef = await Test.createTestingModule({
      imports: [ShippingModule],
    }).compile();
  });

  afterEach(async () => {
    await moduleRef.close();
  });

  it('should provide RabbitMQ as the transport without connecting to the broker', () => {
    expect(moduleRef.get(IMessageTransport)).toBeInstanceOf(RabbitMqTransport);
    expect(connect).not.toHaveBeenCalled();
  });
});
