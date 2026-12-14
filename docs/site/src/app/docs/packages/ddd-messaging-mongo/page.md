---
title: '@smartsoft001/ddd-messaging-mongo'
section: Packages
order: 6.7
package: '@smartsoft001/ddd-messaging-mongo'
nextjs:
  metadata:
    title: '@smartsoft001/ddd-messaging-mongo'
    description: 'MongoDB stores for @smartsoft001/ddd-messaging: the outbox, the inbox and the relay lease on one shared client, a unit of work on that client, and a replica set for tests.'
---

MongoDB stores for `@smartsoft001/ddd-messaging`: the outbox, the inbox and the relay lease on one shared client, a unit of work on that client, and a replica set for tests. {% .lead %}

---

## Install

```bash
npm install @smartsoft001/ddd-messaging-mongo
```

It needs [`@smartsoft001/ddd-messaging`](/docs/packages/ddd-messaging) and [`@smartsoft001/domain-core`](/docs/packages/domain-core) at the same version, `@nestjs/common` 12 and the `mongodb` driver 7. The `/testing` entry also needs `mongodb-memory-server-core` 11, which a project installs only for its tests.

## What it is

`DddMessagingMongoModule.forRoot({ client, database })` goes in the `imports` of `DddMessagingModule.forRoot`. It provides the unit of work, the outbox, the inbox and the relay lease, kept in the collections `outbox`, `inbox` and `outbox_locks`, and creates their indexes on start.

The database must be a replica set. The outbox entries of a command are written in its transaction, and the relay learns about new entries from a change stream; when the stream stops, the relay keeps polling. Entries are stamped with the time of the database server, so instances whose clocks differ still send the events of an aggregate in order.

One client serves the stores and the unit of work. `MongoClientUnitOfWork` runs each command in a transaction on that client, where `MongoUnitOfWork` from [`@smartsoft001/mongo`](/docs/packages/mongo) connects a new client for every unit of work. The client connects when the indexes are created, so a service whose database does not answer does not start; the start fails after the driver's server selection timeout, 30 seconds by default. `MongoClientCloserModule.forRoot(client)` closes the client when the application shuts down. Import it first in the root module, so that it closes the client after the relay and the consumer.

Sent outbox entries and processed inbox entries are removed after seven days by TTL indexes (`outboxTtlSeconds`, `inboxTtlSeconds`). A message delivered again later than that is handled again.

The TTLs are set on the indexes at the first start, and MongoDB keeps them: a later start with another `outboxTtlSeconds` or `inboxTtlSeconds` fails with `IndexOptionsConflict`. To change a TTL, change the index first, as a user whose role grants `collMod`, such as `dbAdmin` (`readWrite` does not), and then start the service with the new value. For one day:

```js
db.runCommand({
  collMod: 'outbox',
  index: { name: 'sent_expiry', expireAfterSeconds: 86400 },
})
db.runCommand({
  collMod: 'inbox',
  index: { name: 'processed_expiry', expireAfterSeconds: 86400 },
})
```

## Usage

The root module of a service creates one client and passes it to the stores and to the closer:

{% snippet file="node/src/ddd-messaging-mongo/mongo-stores.example.ts" region="usage" /%}

The spec replaces the driver with a stub, checks that the unit of work and the three stores are the MongoDB ones, and that the client is closed when the application shuts down.

## Testing

`startMongoReplSet()` from `@smartsoft001/ddd-messaging-mongo/testing` starts a one-node replica set in memory, so transactions and change streams work in a test. It returns `{ client, uri, stop() }` and keeps the `mongod` binary in `~/.cache/mongodb-binaries`, downloading it only the first time.

## API

| Export                                                   | Kind                | Description                                                                         |
| -------------------------------------------------------- | ------------------- | ----------------------------------------------------------------------------------- |
| `DddMessagingMongoModule.forRoot(options)`               | Module              | The unit of work, the outbox, the inbox and the lease on MongoDB, with the indexes. |
| `DddMessagingMongoOptions`                               | Interface           | `client`, `database`, `outboxTtlSeconds`, `inboxTtlSeconds`.                        |
| `DEFAULT_MONGO_TTL_SECONDS`                              | Constant            | Seven days, how long sent outbox entries and inbox entries are kept.                |
| `MongoClientCloserModule.forRoot(client)`                | Module              | Closes the client when the application shuts down.                                  |
| `MongoClientUnitOfWork`                                  | Class               | A unit of work on a transaction of the shared client.                               |
| `MongoOutboxStore`, `MongoInboxStore`, `MongoLeaseStore` | Classes             | The stores behind the ports of `ddd-messaging`.                                     |
| `MongoTransaction`, `mongoSessionOf(transaction)`        | Interface, function | The transaction of the unit of work and the session a repository writes with.       |
| `startMongoReplSet()` from `/testing`                    | Function            | A one-node replica set in memory for tests.                                         |

## Related packages

- [`@smartsoft001/ddd-messaging`](/docs/packages/ddd-messaging) is the outbox, relay and inbox these stores serve.
- [`@smartsoft001/mongo`](/docs/packages/mongo) is MongoDB access for entities, with `MongoUnitOfWork`.
- [`@smartsoft001/ddd-stack`](/docs/packages/ddd-stack) installs the whole DDD set at one version.
