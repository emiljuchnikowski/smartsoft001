import { Test } from '@nestjs/testing';
import { MongoClient } from 'mongodb';

import { MongoClientCloserModule } from './mongo-client-closer.module';

describe('ddd-messaging-mongo: MongoClientCloserModule', () => {
  it('closes the client when the application shuts down', async () => {
    // Never connected: closing it needs no server.
    const client = new MongoClient('mongodb://127.0.0.1:1');
    const close = jest.spyOn(client, 'close');
    const moduleRef = await Test.createTestingModule({
      imports: [MongoClientCloserModule.forRoot(client)],
    }).compile();
    await moduleRef.init();

    expect(close).not.toHaveBeenCalled();
    await moduleRef.close();

    expect(close).toHaveBeenCalledTimes(1);
  });
});
