# @smartsoft001/ddd-messaging-mongo

MongoDB stores for `@smartsoft001/ddd-messaging`: the outbox, the inbox and the relay lease on one shared client, a unit of work on that client, and a replica set for tests.

```bash
npm install @smartsoft001/ddd-messaging-mongo @smartsoft001/ddd-messaging @smartsoft001/domain-core mongodb
```

## What it is

`DddMessagingMongoModule.forRoot({ client, database })` goes in the `imports` of `DddMessagingModule.forRoot`. It provides the unit of work, the outbox, the inbox and the relay lease, kept in the collections `outbox`, `inbox` and `outbox_locks`, and creates their indexes on start. The database must be a replica set: the outbox entries of a command are written in its transaction, and the relay learns about new entries from a change stream.

One client serves the stores and the unit of work. `MongoClientUnitOfWork` runs each command in a transaction on that client, where `MongoUnitOfWork` from `@smartsoft001/mongo` connects a new client for every unit of work. A service whose database does not answer does not start; the start fails after the driver's server selection timeout, 30 seconds by default. `MongoClientCloserModule.forRoot(client)` closes the client at shutdown; import it first in the root module.

Sent outbox entries and processed inbox entries are removed after seven days by TTL indexes (`outboxTtlSeconds`, `inboxTtlSeconds`).

The TTLs are set on the indexes at the first start, and MongoDB keeps them: a later start with another `outboxTtlSeconds` or `inboxTtlSeconds` fails with `IndexOptionsConflict`. To change a TTL, change the index first, as a user whose role grants `collMod`, such as `dbAdmin` (`readWrite` does not), and then start the service with the new value. For one day:

```js
db.runCommand({ collMod: 'outbox', index: { name: 'sent_expiry', expireAfterSeconds: 86400 } });
db.runCommand({ collMod: 'inbox', index: { name: 'processed_expiry', expireAfterSeconds: 86400 } });
```

`startMongoReplSet()` from `@smartsoft001/ddd-messaging-mongo/testing` starts a one-node replica set in memory for tests. It needs `mongodb-memory-server-core`, an optional peer dependency the project installs for its tests.

## API

| Export | Kind | Description |
| --- | --- | --- |
| `DddMessagingMongoModule.forRoot(options)` | Module | The unit of work, the outbox, the inbox and the lease on MongoDB, with the indexes. |
| `DddMessagingMongoOptions` | Interface | `client`, `database`, `outboxTtlSeconds`, `inboxTtlSeconds`. |
| `DEFAULT_MONGO_TTL_SECONDS` | Constant | Seven days, how long sent outbox entries and inbox entries are kept. |
| `MongoClientCloserModule.forRoot(client)` | Module | Closes the client when the application shuts down. |
| `MongoClientUnitOfWork` | Class | A unit of work on a transaction of the shared client. |
| `MongoOutboxStore`, `MongoInboxStore`, `MongoLeaseStore` | Classes | The stores behind the ports of `ddd-messaging`. |
| `MongoTransaction`, `mongoSessionOf(transaction)` | Interface, function | The transaction of the unit of work and the session a repository writes with. |
| `startMongoReplSet()` from `/testing` | Function | A one-node replica set in memory for tests. |

## Related packages

- [@smartsoft001/ddd-messaging](https://www.npmjs.com/package/@smartsoft001/ddd-messaging): the outbox, relay and inbox these stores serve.
- [@smartsoft001/mongo](https://www.npmjs.com/package/@smartsoft001/mongo): MongoDB access for entities, with `MongoUnitOfWork`.
- [@smartsoft001/ddd-stack](https://www.npmjs.com/package/@smartsoft001/ddd-stack): the whole DDD set at one version.

The full documentation is at https://framework.smartflow.biz.pl/docs/packages/ddd-messaging-mongo/.
