import { DynamicModule, Module, OnApplicationShutdown } from '@nestjs/common';

import { InMemoryTransport } from '../transport/in-memory.transport';
import { IMessageTransport } from '../transport/message-transport';

/** Provides one in-memory broker to the whole application; closes it on shutdown. */
@Module({})
export class InMemoryTransportModule implements OnApplicationShutdown {
  constructor(private readonly transport: IMessageTransport) {}

  static forRoot(): DynamicModule {
    return {
      module: InMemoryTransportModule,
      global: true,
      providers: [
        {
          provide: IMessageTransport,
          useFactory: () => new InMemoryTransport(),
        },
      ],
      exports: [IMessageTransport],
    };
  }

  async onApplicationShutdown(): Promise<void> {
    await this.transport.close();
  }
}
