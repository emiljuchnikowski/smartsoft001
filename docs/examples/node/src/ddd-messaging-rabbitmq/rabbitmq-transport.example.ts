// #region usage
import { Module } from '@nestjs/common';
import { CqrsModule } from '@nestjs/cqrs';

import {
  DddMessagingModule,
  InMemoryStoresModule,
} from '@smartsoft001/ddd-messaging';
import { DddMessagingRabbitMqModule } from '@smartsoft001/ddd-messaging-rabbitmq';

/**
 * A shipping service that reads the `orders` topic through RabbitMQ: its
 * queue is `shipping`, bound to the routing key `orders` of the exchange
 * `ddd.events`. The in-memory stores keep the example without a database; a
 * service imports the Mongo stores instead.
 */
@Module({
  imports: [
    CqrsModule.forRoot(),
    DddMessagingModule.forRoot({
      source: 'shipping',
      groupId: 'shipping',
      subscribe: ['orders'],
      imports: [
        InMemoryStoresModule.forRoot(),
        DddMessagingRabbitMqModule.forRoot({
          url: process.env['RABBITMQ_URL'] ?? 'amqp://localhost:5672',
          // The name of the connection in the management UI.
          connectionName: 'shipping',
        }),
      ],
    }),
  ],
})
export class ShippingModule {}
// #endregion
