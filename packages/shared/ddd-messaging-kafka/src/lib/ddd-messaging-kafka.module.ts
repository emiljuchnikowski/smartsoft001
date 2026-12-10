import { DynamicModule, Module, OnApplicationShutdown } from '@nestjs/common';

import { IMessageTransport } from '@smartsoft001/ddd-messaging';

import { KafkaTransport, KafkaTransportOptions } from './kafka.transport';

/** Provides Kafka as the broker of the whole application; closes it on shutdown. */
@Module({})
export class DddMessagingKafkaModule implements OnApplicationShutdown {
  constructor(private readonly transport: IMessageTransport) {}

  static forRoot(options: KafkaTransportOptions): DynamicModule {
    return {
      module: DddMessagingKafkaModule,
      global: true,
      providers: [
        {
          provide: IMessageTransport,
          useFactory: () => new KafkaTransport(options),
        },
      ],
      exports: [IMessageTransport],
    };
  }

  async onApplicationShutdown(): Promise<void> {
    await this.transport.close();
  }
}
