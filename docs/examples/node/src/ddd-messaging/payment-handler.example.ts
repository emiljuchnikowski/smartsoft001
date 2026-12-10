// #region usage
import { Injectable, Module } from '@nestjs/common';

import {
  DddMessagingModule,
  IMessageHandler,
  InMemoryStoresModule,
  InMemoryTransportModule,
  MessageMapper,
  OnMessage,
} from '@smartsoft001/ddd-messaging';

/** A payment reported by an outside payment system. */
export class PaymentReceived {
  constructor(
    readonly paymentId: string,
    readonly amount: number,
  ) {}
}

/**
 * Reads the payment system's own format. The payment id is the id of the
 * message, so a payment delivered twice is recognised by the inbox.
 */
export const mapPayments: MessageMapper = (message) => {
  const body = JSON.parse(message.value) as {
    payment_id: string;
    amount: number;
  };

  return {
    id: body.payment_id,
    message: new PaymentReceived(body.payment_id, body.amount),
  };
};

/** Reacts to a payment; this one records the id of the payment. */
@Injectable()
@OnMessage(PaymentReceived, { id: 'record-payment' })
export class RecordPaymentHandler implements IMessageHandler<PaymentReceived> {
  readonly recorded: string[] = [];

  async handle(message: PaymentReceived): Promise<void> {
    this.recorded.push(message.paymentId);
  }
}

/**
 * Subscribes to the `payments` topic. The in-memory stores and transport keep
 * the example without a database and a broker; a service imports the Mongo
 * stores and a broker module instead.
 */
@Module({
  imports: [
    DddMessagingModule.forRoot({
      source: 'billing',
      groupId: 'billing',
      subscribe: ['payments'],
      mappers: { payments: mapPayments },
      imports: [
        InMemoryStoresModule.forRoot(),
        InMemoryTransportModule.forRoot(),
      ],
    }),
  ],
  providers: [RecordPaymentHandler],
})
export class BillingModule {}
// #endregion
