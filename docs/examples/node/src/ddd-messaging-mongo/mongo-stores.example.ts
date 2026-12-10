// #region usage
import { DynamicModule, Module } from '@nestjs/common';
import { CqrsModule } from '@nestjs/cqrs';
import { MongoClient } from 'mongodb';

import {
  DddMessagingModule,
  InMemoryTransportModule,
} from '@smartsoft001/ddd-messaging';
import {
  DddMessagingMongoModule,
  MongoClientCloserModule,
} from '@smartsoft001/ddd-messaging-mongo';

/** Where the service keeps its data: a replica set and one database. */
export interface MongoSettings {
  url: string;
  database: string;
}

/**
 * The root module of an orders service that keeps its outbox, inbox and relay
 * lease in MongoDB. One client serves the stores and the unit of work. The
 * in-memory transport keeps the example without a broker; a service imports
 * a broker module instead.
 */
@Module({})
export class AppModule {
  static forRoot(settings: MongoSettings): DynamicModule {
    const client = new MongoClient(settings.url);
    const { database } = settings;

    return {
      module: AppModule,
      imports: [
        // First, so that it closes the client after every other module.
        MongoClientCloserModule.forRoot(client),
        CqrsModule.forRoot(),
        DddMessagingModule.forRoot({
          source: 'orders',
          groupId: 'orders',
          subscribe: [],
          imports: [
            DddMessagingMongoModule.forRoot({ client, database }),
            InMemoryTransportModule.forRoot(),
          ],
        }),
      ],
    };
  }
}
// #endregion
