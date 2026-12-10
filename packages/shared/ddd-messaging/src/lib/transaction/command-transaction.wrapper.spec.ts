import { Injectable, Scope } from '@nestjs/common';
import { DiscoveryModule } from '@nestjs/core';
import {
  CommandBus,
  CommandHandler,
  CqrsModule,
  ICommandHandler,
} from '@nestjs/cqrs';
import { Test, TestingModule } from '@nestjs/testing';

import { ITransaction, IUnitOfWork } from '@smartsoft001/domain-core';

import { CommandTransactionWrapper } from './command-transaction.wrapper';
import { TransactionContext } from './transaction.context';

class LabelParcelCommand {
  constructor(readonly parcelId: string) {}
}

@CommandHandler(LabelParcelCommand)
@Injectable()
class LabelParcelCommandHandler implements ICommandHandler<
  LabelParcelCommand,
  string
> {
  readonly seen: Array<ITransaction | undefined> = [];

  async execute(command: LabelParcelCommand): Promise<string> {
    this.seen.push(TransactionContext.current());
    return `label-${command.parcelId}-${this.seen.length}`;
  }
}

@Injectable()
class ParcelsService {
  async execute(): Promise<string> {
    return 'plain';
  }
}

// Counts the units it opens and can repeat the definition, as a storage
// does after a transient error.
class RecordingUnitOfWork extends IUnitOfWork {
  scopes = 0;
  runs = 1;
  readonly transaction: ITransaction = { connection: 'session-1' };

  async scope(
    definition: (transaction: ITransaction) => Promise<void>,
  ): Promise<void> {
    this.scopes += 1;
    for (let run = 0; run < this.runs; run += 1) {
      await definition(this.transaction);
    }
  }
}

describe('ddd-messaging: CommandTransactionWrapper', () => {
  let moduleRef: TestingModule;
  let commandBus: CommandBus;
  let unitOfWork: RecordingUnitOfWork;
  let handler: LabelParcelCommandHandler;

  beforeEach(async () => {
    unitOfWork = new RecordingUnitOfWork();
    moduleRef = await Test.createTestingModule({
      imports: [CqrsModule.forRoot(), DiscoveryModule],
      providers: [
        LabelParcelCommandHandler,
        ParcelsService,
        CommandTransactionWrapper,
        { provide: IUnitOfWork, useValue: unitOfWork },
      ],
    }).compile();
    await moduleRef.init();
    commandBus = moduleRef.get(CommandBus, { strict: false });
    handler = moduleRef.get(LabelParcelCommandHandler);
  });

  afterEach(async () => {
    await moduleRef.close();
  });

  it('runs every command handler inside a unit of work and returns its result', async () => {
    const result = await commandBus.execute(new LabelParcelCommand('p1'));

    expect(result).toBe('label-p1-1');
    expect(unitOfWork.scopes).toBe(1);
    expect(handler.seen).toEqual([unitOfWork.transaction]);
  });

  it('joins a transaction that is already in the context instead of opening one', async () => {
    const outer: ITransaction = { connection: 'outer' };

    await TransactionContext.run(outer, () =>
      commandBus.execute(new LabelParcelCommand('p1')),
    );

    expect(unitOfWork.scopes).toBe(0);
    expect(handler.seen).toEqual([outer]);
  });

  it('runs the whole execute again when the unit of work repeats the definition', async () => {
    unitOfWork.runs = 2;

    const result = await commandBus.execute(new LabelParcelCommand('p1'));

    expect(handler.seen).toHaveLength(2);
    expect(result).toBe('label-p1-2');
  });

  it('runs a handler that a factory provides inside a unit of work', async () => {
    const factoryUnitOfWork = new RecordingUnitOfWork();
    const factoryRef = await Test.createTestingModule({
      imports: [CqrsModule.forRoot(), DiscoveryModule],
      providers: [
        {
          provide: LabelParcelCommandHandler,
          useFactory: () => new LabelParcelCommandHandler(),
        },
        CommandTransactionWrapper,
        { provide: IUnitOfWork, useValue: factoryUnitOfWork },
      ],
    }).compile();
    await factoryRef.init();

    try {
      await factoryRef
        .get(CommandBus, { strict: false })
        .execute(new LabelParcelCommand('p1'));

      expect(factoryUnitOfWork.scopes).toBe(1);
      expect(factoryRef.get(LabelParcelCommandHandler).seen).toEqual([
        factoryUnitOfWork.transaction,
      ]);
    } finally {
      await factoryRef.close();
    }
  });

  it('refuses to start with a command handler that is not a singleton', async () => {
    // The command bus resolves a new instance of such a handler for every
    // command, so no wrapped instance would ever run.
    const requestRef = await Test.createTestingModule({
      imports: [CqrsModule.forRoot(), DiscoveryModule],
      providers: [
        {
          provide: LabelParcelCommandHandler,
          useClass: LabelParcelCommandHandler,
          scope: Scope.REQUEST,
        },
        CommandTransactionWrapper,
        { provide: IUnitOfWork, useValue: new RecordingUnitOfWork() },
      ],
    }).compile();

    try {
      await expect(requestRef.init()).rejects.toThrow(
        /LabelParcelCommandHandler is not a singleton/,
      );
    } finally {
      await requestRef.close();
    }
  });

  it('leaves classes without @CommandHandler alone', async () => {
    const service = moduleRef.get(ParcelsService);

    expect(await service.execute()).toBe('plain');
    expect(unitOfWork.scopes).toBe(0);
  });
});
