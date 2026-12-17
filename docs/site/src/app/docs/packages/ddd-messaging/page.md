---
title: '@smartsoft001/ddd-messaging'
section: Packages
order: 6.6
package: '@smartsoft001/ddd-messaging'
nextjs:
  metadata:
    title: '@smartsoft001/ddd-messaging'
    description: 'Domain events through a broker for NestJS: a transactional outbox, a relay, an inbox that handles each message once per handler, dead-letter topics, and in-memory stores and transport for tests.'
---

Domain events through a broker for NestJS: a transactional outbox, a relay, an inbox that handles each message once per handler, dead-letter topics, and in-memory stores and transport for tests. {% .lead %}

---

## Install

```bash
npm install @smartsoft001/ddd-messaging
```

It needs `@nestjs/common`, `@nestjs/core` and `@nestjs/cqrs` 12, and [`@smartsoft001/ddd-domain`](/docs/packages/ddd-domain) with [`@smartsoft001/domain-core`](/docs/packages/domain-core) at the same version.

## What it is

`DddMessagingModule.forRoot` replaces the publisher of `EventBus`. Every command runs in a unit of work, and the events its aggregate records are written to the outbox in the same transaction, so an event of a saved change is never lost. A relay sends the outbox to the broker in order per aggregate. A consumer reads the subscribed topics and runs each `@OnMessage` handler in a unit of work together with an inbox entry keyed by the message and the handler, so a message delivered twice is handled once.

A handler that keeps failing sends its message to `<topic>.dlq`. A message that cannot be read goes there at once: one the mapper of its topic refuses or, on a topic without a mapper, one that is not a JSON object. An event of a type the application does not register is skipped with a warning. A message the dead letter topic does not take is delivered again and holds the ones behind it. Only a value that is not a JSON object is skipped instead once the broker refuses it for good, because there is no event in it. The transports read every value as text, so the dead letter of a binary message is not an exact copy of it.

A mapper reads every message of its topic, the event envelopes included. On a topic that also carries other formats it can return `undefined` for those and read the envelopes with `deserializeDomainEvent`.

Command handlers have to be singletons. The command bus builds a new instance of a request-scoped handler, or of one that depends on a request-scoped provider, for every command, and that instance could not run in the transaction, so the application refuses to start with such a handler. It also refuses to start with a version of `@nestjs/cqrs` that marks command handlers in a way the package does not know.

The stores and the transport are ports. [`@smartsoft001/ddd-messaging-mongo`](/docs/packages/ddd-messaging-mongo) stores the outbox, inbox and lease in MongoDB; [`@smartsoft001/ddd-messaging-kafka`](/docs/packages/ddd-messaging-kafka) and [`@smartsoft001/ddd-messaging-rabbitmq`](/docs/packages/ddd-messaging-rabbitmq) are the brokers. The in-memory modules keep tests without a database and a broker.

The topic of an event is its module, the part of the type before the first dot (`orders.OrderPaid` goes to `orders`), unless `topicFor` says otherwise. A type whose module is not a lowercase name is refused when the command writes it, and nothing is committed.

## Usage

A payment system reports payments on its own topic. A mapper reads its format, and the payment id becomes the id of the message:

{% snippet file="node/src/ddd-messaging/payment-handler.example.ts" region="usage" /%}

The spec delivers the same payment twice and checks that the handler ran once, and that a payment the mapper cannot read lands on `payments.dlq`.

## API

| Export                                                                 | Kind             | Description                                                                              |
| ---------------------------------------------------------------------- | ---------------- | ---------------------------------------------------------------------------------------- |
| `DddMessagingModule.forRoot(options)`                                  | Module           | Outbox publisher, command transactions, relay and consumer.                              |
| `DddMessagingOptions`                                                  | Interface        | `source`, `groupId`, `subscribe`, `mappers`, `topicFor`, `imports`, `relay`, `consumer`. |
| `OnMessage(messageClass, { id })`                                      | Decorator        | Marks a provider as a handler; `id` is its stable key in the inbox.                      |
| `IMessageHandler<T>`                                                   | Interface        | `handle(message, { id, topic })`.                                                        |
| `MessageMapper`                                                        | Type             | Reads a message of a foreign topic: `{ id, message }`, or `undefined` to skip it.        |
| `IMessageTransport`                                                    | Abstract class   | The broker port: `publish`, `subscribe`, `close`.                                        |
| `IOutboxStore`, `IInboxStore`, `ILeaseStore`                           | Abstract classes | The storage ports.                                                                       |
| `InMemoryStoresModule`, `InMemoryTransportModule`, `InMemoryTransport` | Modules, class   | Stores and transport in memory, for tests.                                               |
| `defaultTopicFor(type)`                                                | Function         | The module of an event type.                                                             |
| `deserializeDomainEvent(envelope)`                                     | Function         | The event in an envelope, or `undefined` for a type that is not registered.              |
| `TransactionContext`                                                   | Class            | The transaction of the running command.                                                  |

## Related packages

- [`@smartsoft001/ddd-domain`](/docs/packages/ddd-domain) records the events this package carries.
- [`@smartsoft001/ddd-stack`](/docs/packages/ddd-stack) installs the whole DDD set at one version.
