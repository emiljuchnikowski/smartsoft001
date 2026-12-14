---
title: '@smartsoft001/ddd-messaging-rabbitmq'
section: Packages
order: 6.9
package: '@smartsoft001/ddd-messaging-rabbitmq'
nextjs:
  metadata:
    title: '@smartsoft001/ddd-messaging-rabbitmq'
    description: 'RabbitMQ as the broker of @smartsoft001/ddd-messaging: a transport on amqplib with a durable queue per group, broker confirms, recovery after a lost connection, dead-letter queues and a close that lets running handlers finish.'
---

RabbitMQ as the broker of `@smartsoft001/ddd-messaging`: a transport on `amqplib` with a durable queue per group, broker confirms, recovery after a lost connection, dead-letter queues and a close that lets running handlers finish. {% .lead %}

---

## Install

```bash
npm install @smartsoft001/ddd-messaging-rabbitmq amqplib
```

The project adds `amqplib` 2 itself. It is an optional peer dependency, so [`@smartsoft001/ddd-stack`](/docs/packages/ddd-stack) does not bring a RabbitMQ client to a service that uses another broker. The package also needs [`@smartsoft001/ddd-messaging`](/docs/packages/ddd-messaging) at the same version and `@nestjs/common` 12.

## What it is

`DddMessagingRabbitMqModule.forRoot({ url })` goes in the `imports` of `DddMessagingModule.forRoot` and provides `RabbitMqTransport` as the transport of the whole application. It connects at the first message it sends or the first topic it reads, not when the application is built, and it closes the transport when the application shuts down.

A topic is a routing key of one topic exchange, `ddd.events` unless `exchange` names another. A group reads its durable queue, named after the group, with a single active consumer and one message at a time, so the messages of a key keep their order. A message is acknowledged after its handler finished and goes back to the queue when the handler failed. Messages are persistent and published with broker confirms.

Unlike a Kafka topic, an exchange keeps nothing for a routing key without a queue, so messages sent before a group first subscribed are lost for that group. The dead letters of a subscribed topic are kept in the queue `<topic>.dlq`.

A lost connection is recovered and every subscription is consumed again; at start, the transport gives up after five attempts. A message the broker refuses, such as one the user may not write or one larger than `maxMessageBytes` (16 MiB, the default of RabbitMQ 4), is a permanent error: the relay counts it against its outbox entry instead of pausing every send.

On shutdown the transport stops consuming, waits for the handlers that are running, five seconds at most, and closes their channels before the connection. The broker then has their acknowledgements and does not deliver those messages again.

## Usage

A shipping service reads the events of the orders service as the group `shipping`:

{% snippet file="node/src/ddd-messaging-rabbitmq/rabbitmq-transport.example.ts" region="usage" /%}

The spec replaces `amqplib` with a stub and checks that the transport is `RabbitMqTransport` and that building the application does not connect to the broker.

## Testing

The `/testing` entry holds the helpers of the integration tests:

- `rabbitMqUrlFromEnv()` reads `RABBITMQ_URL`; without it the tests that need a broker are skipped.
- `closeRabbitMqConnections(url, connectionName)` closes the named connections through the management API, as a broker restart would.
- `createRabbitMqUser(url, name, write)` and `deleteRabbitMqUser(url, name)` manage a user who may write only where `write` allows.

## API

| Export                                                                                                       | Kind      | Description                                                          |
| ------------------------------------------------------------------------------------------------------------ | --------- | -------------------------------------------------------------------- |
| `DddMessagingRabbitMqModule.forRoot(options)`                                                                | Module    | RabbitMQ as the transport of the application; closes it on shutdown. |
| `RabbitMqTransport`                                                                                          | Class     | The transport: `publish`, `subscribe`, `close`.                      |
| `RabbitMqTransportOptions`                                                                                   | Interface | `url`, `exchange`, `connectionName`, `maxMessageBytes`.              |
| `DEFAULT_RABBITMQ_MAX_MESSAGE_BYTES`                                                                         | Constant  | 16 MiB, the default `max_message_size` of RabbitMQ 4.                |
| `rabbitMqUrlFromEnv`, `closeRabbitMqConnections`, `createRabbitMqUser`, `deleteRabbitMqUser` from `/testing` | Functions | Helpers for tests against a real broker.                             |

## Related packages

- [`@smartsoft001/ddd-messaging`](/docs/packages/ddd-messaging) is the outbox, relay and inbox this transport carries.
- [`@smartsoft001/ddd-messaging-kafka`](/docs/packages/ddd-messaging-kafka) is the same port on Kafka.
- [`@smartsoft001/ddd-stack`](/docs/packages/ddd-stack) installs the whole DDD set at one version.
