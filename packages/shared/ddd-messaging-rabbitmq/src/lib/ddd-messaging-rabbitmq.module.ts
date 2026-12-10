import { DynamicModule, Module, OnApplicationShutdown } from '@nestjs/common';

import { IMessageTransport } from '@smartsoft001/ddd-messaging';

import {
  RabbitMqTransport,
  RabbitMqTransportOptions,
} from './rabbitmq.transport';

/** Provides RabbitMQ as the broker of the whole application; closes it on shutdown. */
@Module({})
export class DddMessagingRabbitMqModule implements OnApplicationShutdown {
  constructor(private readonly transport: IMessageTransport) {}

  static forRoot(options: RabbitMqTransportOptions): DynamicModule {
    return {
      module: DddMessagingRabbitMqModule,
      global: true,
      providers: [
        {
          provide: IMessageTransport,
          useFactory: () => new RabbitMqTransport(options),
        },
      ],
      exports: [IMessageTransport],
    };
  }

  async onApplicationShutdown(): Promise<void> {
    await this.transport.close();
  }
}
