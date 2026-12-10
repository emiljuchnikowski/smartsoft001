import { Injectable, OnModuleInit } from '@nestjs/common';
import { DiscoveryService } from '@nestjs/core';

import { IUnitOfWork } from '@smartsoft001/domain-core';

import { TransactionContext } from './transaction.context';

// The metadata key @CommandHandler sets in @nestjs/cqrs 12.1.3
// (dist/decorators/constants.d.ts); the package does not export it.
const COMMAND_HANDLER_METADATA = '__commandHandler__';
const WRAPPED = Symbol('wrappedInUnitOfWork');

interface CommandHandlerInstance {
  execute(command: unknown): Promise<unknown>;
  [WRAPPED]?: true;
}

/**
 * Runs every command handler of the application inside a unit of work, so
 * that the save of an aggregate and the outbox entries of its events commit
 * together. A command sent from code that already runs in a transaction
 * joins it. The handlers themselves stay unaware of the transaction.
 */
@Injectable()
export class CommandTransactionWrapper implements OnModuleInit {
  constructor(
    private readonly discovery: DiscoveryService,
    private readonly unitOfWork: IUnitOfWork,
  ) {}

  onModuleInit(): void {
    for (const { instance, metatype } of this.discovery.getProviders()) {
      if (!instance || typeof metatype !== 'function') continue;
      if (!Reflect.getMetadata(COMMAND_HANDLER_METADATA, metatype)) continue;

      this.wrap(instance as CommandHandlerInstance);
    }
  }

  private wrap(handler: CommandHandlerInstance): void {
    if (handler[WRAPPED]) return;

    const execute = handler.execute.bind(handler);
    const unitOfWork = this.unitOfWork;

    // The command bus calls handler.execute on every command, so replacing
    // it on the instance is enough.
    handler.execute = async (command: unknown) => {
      if (TransactionContext.current()) return execute(command);

      // The unit of work may run the definition again after a transient
      // error; then the whole execute runs again, from loading the aggregate.
      let result: unknown;
      await unitOfWork.scope(async (transaction) => {
        result = await TransactionContext.run(transaction, () =>
          execute(command),
        );
      });
      return result;
    };
    handler[WRAPPED] = true;
  }
}
