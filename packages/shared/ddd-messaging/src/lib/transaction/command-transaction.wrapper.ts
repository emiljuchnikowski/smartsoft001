import { Injectable, OnModuleInit } from '@nestjs/common';
import { DiscoveryService } from '@nestjs/core';
import { CommandHandler } from '@nestjs/cqrs';

import { IUnitOfWork } from '@smartsoft001/domain-core';

import { TransactionContext } from './transaction.context';

// The metadata key @CommandHandler sets in @nestjs/cqrs 12.1.3
// (dist/decorators/constants.d.ts); the package does not export it, so
// `commandHandlerKeyHolds` checks it against the installed version.
const COMMAND_HANDLER_METADATA = '__commandHandler__';
const WRAPPED = Symbol('wrappedInUnitOfWork');

interface CommandHandlerInstance {
  execute(command: unknown): Promise<unknown>;
  [WRAPPED]?: true;
}

/**
 * Whether the installed @nestjs/cqrs still marks a command handler with its
 * command under `COMMAND_HANDLER_METADATA`. Without it the wrapper would find
 * no handler and leave every command outside a transaction, without a word.
 */
function commandHandlerKeyHolds(): boolean {
  class ProbeCommand {}
  class ProbeHandler {}
  CommandHandler(ProbeCommand)(ProbeHandler);

  return (
    Reflect.getMetadata(COMMAND_HANDLER_METADATA, ProbeHandler) === ProbeCommand
  );
}

/**
 * Runs every command handler of the application inside a unit of work, so
 * that the save of an aggregate and the outbox entries of its events commit
 * together. A command sent from code that already runs in a transaction
 * joins it. The handlers themselves stay unaware of the transaction.
 *
 * Command handlers must be singletons. The command bus builds a new instance
 * of a request-scoped handler, or of one that depends on a request-scoped
 * provider, for every command, so such a handler is refused at start: its
 * save and its events would not commit together.
 */
@Injectable()
export class CommandTransactionWrapper implements OnModuleInit {
  constructor(
    private readonly discovery: DiscoveryService,
    private readonly unitOfWork: IUnitOfWork,
  ) {}

  onModuleInit(): void {
    if (!commandHandlerKeyHolds()) {
      throw new Error(
        'The installed @nestjs/cqrs marks command handlers in a way ' +
          '@smartsoft001/ddd-messaging does not know, so it cannot run ' +
          'commands in a transaction. Install a version of @nestjs/cqrs ' +
          'within the peer dependency range of @smartsoft001/ddd-messaging.',
      );
    }

    for (const wrapper of this.discovery.getProviders()) {
      // Found the way the command bus of @nestjs/cqrs finds its handlers, so
      // a handler that a factory provides is wrapped as well.
      if (wrapper.isAlias) continue;
      const handlerClass: unknown =
        wrapper.instance?.constructor ?? wrapper.metatype;
      if (typeof handlerClass !== 'function') continue;
      if (!Reflect.getMetadata(COMMAND_HANDLER_METADATA, handlerClass)) {
        continue;
      }

      if (!wrapper.isDependencyTreeStatic()) {
        throw new Error(
          `Command handler ${handlerClass.name} is not a singleton: it is ` +
            'request-scoped or depends on a request-scoped provider, so the ' +
            'command bus builds a new instance for every command, which ' +
            'DddMessagingModule cannot run in a transaction. Make it and ' +
            'its dependencies singletons.',
        );
      }

      this.wrap(wrapper.instance as CommandHandlerInstance);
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
