# @smartsoft001/ddd-messaging

Domain events through a broker for NestJS: a transactional outbox written together with the command, a relay that sends it, an inbox that handles every message once per handler, dead-letter topics, and in-memory stores and transport for tests.

```bash
npm install @smartsoft001/ddd-messaging @smartsoft001/ddd-domain @smartsoft001/domain-core @nestjs/cqrs
```

## What it is

`DddMessagingModule.forRoot` replaces the publisher of `EventBus` from `@nestjs/cqrs`. Every command runs in a unit of work; the events its aggregate records are written to the outbox in the same transaction, so an event of a saved change is never lost. A relay sends the outbox to the broker in order per aggregate. A consumer reads the subscribed topics, runs each `@OnMessage` handler in a unit of work together with an inbox entry, and retries a failing handler before it sends the message to `<topic>.dlq`. A mapper per topic reads messages of a foreign format. A message the mapper refuses or, on a topic without one, a message that is not a JSON object goes to `<topic>.dlq` at once. Command handlers have to be singletons: the application refuses to start with a request-scoped one, whose save and events could not commit together.

The stores and the transport are ports. `@smartsoft001/ddd-messaging-mongo` stores the outbox, inbox and lease in MongoDB; `@smartsoft001/ddd-messaging-kafka` and `@smartsoft001/ddd-messaging-rabbitmq` are the brokers. `InMemoryStoresModule` and `InMemoryTransportModule` keep tests without a database and a broker.

The topic of an event is its module, the part of the type before the first dot (`orders.OrderPaid` → `orders`), unless `topicFor` says otherwise. A type without a valid module name is refused when the command writes it, so nothing is committed.

## API

| Export | Kind | Description |
| --- | --- | --- |
| `DddMessagingModule.forRoot(options)` | Module | Outbox publisher, command transactions, relay and consumer. |
| `DddMessagingOptions` | Interface | `source`, `groupId`, `subscribe`, `mappers`, `topicFor`, `imports`, `relay`, `consumer`. |
| `OnMessage(messageClass, { id })` | Decorator | Marks a provider as a handler; `id` is its stable key in the inbox. |
| `IMessageHandler<T>` | Interface | `handle(message, { id, topic })`. |
| `MessageMapper` | Type | Reads a message of a foreign topic: `{ id, message }`, or `undefined` to skip it. |
| `IMessageTransport` | Abstract class | The broker port: `publish`, `subscribe`, `close`. |
| `IOutboxStore`, `IInboxStore`, `ILeaseStore` | Abstract classes | The storage ports. |
| `InMemoryStoresModule`, `InMemoryTransportModule`, `InMemoryTransport` | Modules, class | Stores and transport in memory, for tests. |
| `defaultTopicFor(type)` | Function | The module of an event type. |
| `deserializeDomainEvent(envelope)` | Function | The event in an envelope, or `undefined` for a type that is not registered. |
| `TransactionContext` | Class | The transaction of the running command. |

## Related packages

- [@smartsoft001/ddd-domain](https://www.npmjs.com/package/@smartsoft001/ddd-domain): the aggregate root and the domain events this package carries.
- [@smartsoft001/ddd-stack](https://www.npmjs.com/package/@smartsoft001/ddd-stack): the whole DDD set at one version.

The full documentation is at https://framework.smartflow.biz.pl/docs/packages/ddd-messaging/.
