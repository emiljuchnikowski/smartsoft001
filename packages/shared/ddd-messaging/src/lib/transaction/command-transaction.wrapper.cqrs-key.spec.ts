import { DiscoveryModule } from '@nestjs/core';
import { Test } from '@nestjs/testing';

import { IUnitOfWork } from '@smartsoft001/domain-core';

import { CommandTransactionWrapper } from './command-transaction.wrapper';

// A later @nestjs/cqrs that keeps the command of a handler under another
// metadata key: the wrapper would find no handler and leave every command
// outside a transaction without a word.
jest.mock('@nestjs/cqrs', () => ({
  ...jest.requireActual('@nestjs/cqrs'),
  CommandHandler: (command: unknown) => (target: object) =>
    Reflect.defineMetadata('__handlerOfCommand__', command, target),
}));

describe('ddd-messaging: CommandTransactionWrapper with an unknown @nestjs/cqrs', () => {
  it('refuses to start when @nestjs/cqrs marks command handlers in a way it does not know', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [DiscoveryModule],
      providers: [
        CommandTransactionWrapper,
        { provide: IUnitOfWork, useValue: {} },
      ],
    }).compile();

    try {
      await expect(moduleRef.init()).rejects.toThrow(/@nestjs\/cqrs/);
    } finally {
      await moduleRef.close();
    }
  });
});
