// #region usage
import { Module } from '@nestjs/common';
import { CqrsModule } from '@nestjs/cqrs';

import {
  DddMessagingModule,
  InMemoryStoresModule,
} from '@smartsoft001/ddd-messaging';
import { DddMessagingKafkaModule } from '@smartsoft001/ddd-messaging-kafka';

/**
 * An invoicing service that reads the `orders` topic through Kafka as the
 * consumer group `invoicing`, from the earliest offset the first time. The
 * in-memory stores keep the example without a database; a service imports
 * the Mongo stores instead.
 */
@Module({
  imports: [
    CqrsModule.forRoot(),
    DddMessagingModule.forRoot({
      source: 'invoicing',
      groupId: 'invoicing',
      subscribe: ['orders'],
      imports: [
        InMemoryStoresModule.forRoot(),
        DddMessagingKafkaModule.forRoot({
          brokers: (process.env['KAFKA_BROKERS'] ?? 'localhost:9092').split(
            ',',
          ),
          clientId: 'invoicing',
        }),
      ],
    }),
  ],
})
export class InvoicingModule {}
// #endregion
