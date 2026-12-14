import { MongoClient } from 'mongodb';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';

import { homedir } from 'node:os';
import { join } from 'node:path';

/**
 * Starts a one-node MongoDB replica set in memory, so that transactions and
 * change streams work in tests. Uses the mongod 7.0.48 binary from
 * ~/.cache/mongodb-binaries, downloading it only when it is missing.
 */
export async function startMongoReplSet(): Promise<{
  client: MongoClient;
  uri: string;
  stop(): Promise<void>;
}> {
  const replSet = await MongoMemoryReplSet.create({
    binary: {
      version: '7.0.48',
      downloadDir: join(homedir(), '.cache', 'mongodb-binaries'),
    },
    replSet: { count: 1, storageEngine: 'wiredTiger' },
  });
  const uri = replSet.getUri();
  const client = await MongoClient.connect(uri);

  return {
    client,
    uri,
    stop: async () => {
      await client.close();
      await replSet.stop();
    },
  };
}
