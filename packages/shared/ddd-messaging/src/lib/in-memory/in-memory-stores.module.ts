import { DynamicModule, Module } from '@nestjs/common';

import { IUnitOfWork } from '@smartsoft001/domain-core';

import { IInboxStore, InMemoryInboxStore } from '../inbox/inbox.store';
import { InMemoryOutboxStore } from '../outbox/in-memory-outbox.store';
import { ILeaseStore, InMemoryLeaseStore } from '../outbox/lease.store';
import { IOutboxStore } from '../outbox/outbox.store';
import { InMemoryUnitOfWork } from '../transaction/in-memory.unit-of-work';

/**
 * Provides the outbox, the inbox, the relay lease and the unit of work in
 * memory, for tests and local work.
 */
@Module({})
export class InMemoryStoresModule {
  static forRoot(): DynamicModule {
    return {
      module: InMemoryStoresModule,
      global: true,
      providers: [
        { provide: IOutboxStore, useFactory: () => new InMemoryOutboxStore() },
        { provide: IInboxStore, useFactory: () => new InMemoryInboxStore() },
        { provide: ILeaseStore, useFactory: () => new InMemoryLeaseStore() },
        { provide: IUnitOfWork, useFactory: () => new InMemoryUnitOfWork() },
      ],
      exports: [IOutboxStore, IInboxStore, ILeaseStore, IUnitOfWork],
    };
  }
}
