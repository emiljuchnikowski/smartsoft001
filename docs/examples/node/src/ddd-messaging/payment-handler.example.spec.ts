import { CqrsModule } from '@nestjs/cqrs';
import { Test, TestingModule } from '@nestjs/testing';

import {
  IMessageTransport,
  InMemoryTransport,
  TransportMessage,
} from '@smartsoft001/ddd-messaging';

import { BillingModule, RecordPaymentHandler } from './payment-handler.example';

const payment = (value: string): TransportMessage => ({
  key: 'pay-1',
  value,
  headers: {},
});

describe('docs-examples-node: payment handler', () => {
  let moduleRef: TestingModule;
  let transport: InMemoryTransport;
  let handler: RecordPaymentHandler;

  beforeEach(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [CqrsModule.forRoot(), BillingModule],
    }).compile();
    await moduleRef.init();
    transport = moduleRef.get(IMessageTransport, { strict: false });
    handler = moduleRef.get(RecordPaymentHandler);
  });

  afterEach(async () => {
    await moduleRef.close();
  });

  it('should handle a payment that comes twice once', async () => {
    const message = payment(
      JSON.stringify({ payment_id: 'pay-1', amount: 100 }),
    );

    await transport.publish('payments', [message, message]);
    await transport.drained();

    expect(handler.recorded).toEqual(['pay-1']);
    expect(transport.published('payments.dlq')).toEqual([]);
  });

  it('should send a payment its mapper cannot read to the dead-letter topic', async () => {
    await transport.publish('payments', [payment('not json')]);
    await transport.drained();

    expect(handler.recorded).toEqual([]);
    expect(transport.published('payments.dlq')).toHaveLength(1);
  });
});
