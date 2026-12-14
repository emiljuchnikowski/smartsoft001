import { DynamicModule, Module } from '@nestjs/common';
import { DiscoveryModule } from '@nestjs/core';

import {
  DDD_MESSAGING_OPTIONS,
  DddMessagingOptions,
} from './ddd-messaging.options';
import { MessageConsumer } from './inbox/message.consumer';
import { OutboxEventPublisher } from './outbox/outbox-event.publisher';
import { OutboxRelay } from './outbox/outbox.relay';
import { CommandTransactionWrapper } from './transaction/command-transaction.wrapper';

/**
 * Connects the domain events of an application to a broker: every command
 * runs in a unit of work, published events go to the outbox, the relay
 * sends them, and the consumer runs the `@OnMessage` handlers once. Imported
 * by the application next to `CqrsModule.forRoot()`; libraries of modules
 * never import it. The modules in `options.imports` choose the broker and
 * the storage.
 */
@Module({})
export class DddMessagingModule {
  static forRoot(options: DddMessagingOptions): DynamicModule {
    return {
      module: DddMessagingModule,
      imports: [DiscoveryModule, ...options.imports],
      providers: [
        { provide: DDD_MESSAGING_OPTIONS, useValue: options },
        CommandTransactionWrapper,
        OutboxEventPublisher,
        OutboxRelay,
        MessageConsumer,
      ],
      exports: [OutboxRelay],
    };
  }
}
