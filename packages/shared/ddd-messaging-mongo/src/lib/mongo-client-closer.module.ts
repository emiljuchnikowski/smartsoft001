import {
  DynamicModule,
  Inject,
  Module,
  OnApplicationShutdown,
} from '@nestjs/common';
import { MongoClient } from 'mongodb';

const CLIENT_TO_CLOSE = Symbol('CLIENT_TO_CLOSE');

/**
 * Closes the MongoDB client of the application when it shuts down, after the
 * relay, the consumer and the transport. Import it first in the root module:
 * Nest 12 shuts the root module down first and the global modules last, in
 * the reverse order of their registration, so this global module goes last.
 */
@Module({})
export class MongoClientCloserModule implements OnApplicationShutdown {
  constructor(@Inject(CLIENT_TO_CLOSE) private readonly client: MongoClient) {}

  static forRoot(client: MongoClient): DynamicModule {
    return {
      module: MongoClientCloserModule,
      global: true,
      providers: [{ provide: CLIENT_TO_CLOSE, useValue: client }],
    };
  }

  async onApplicationShutdown(): Promise<void> {
    await this.client.close();
  }
}
