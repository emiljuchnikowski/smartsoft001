# @smartsoft001/ddd-messaging-rabbitmq

RabbitMQ as the broker of `@smartsoft001/ddd-messaging`: a transport on `amqplib` with a durable queue per group, broker confirms, recovery after a lost connection, dead-letter queues and a close that lets running handlers finish.

```bash
npm install @smartsoft001/ddd-messaging-rabbitmq @smartsoft001/ddd-messaging amqplib
```

`amqplib` is an optional peer dependency that the project installs itself, so `@smartsoft001/ddd-stack` does not bring a RabbitMQ client to a service that uses another broker.

## What it is

`DddMessagingRabbitMqModule.forRoot({ url })` goes in the `imports` of `DddMessagingModule.forRoot` and provides `RabbitMqTransport` as the transport of the whole application. It connects at the first message it sends or the first topic it reads.

A topic is a routing key of one topic exchange (`ddd.events` unless `exchange` names another). A group reads its durable queue, named after the group, with a single active consumer and one message at a time, so the messages of a key keep their order. A message is acknowledged after its handler finished and goes back to the queue when the handler failed. Messages sent before a group first subscribed are lost for that group. The dead letters of a subscribed topic are kept in the queue `<topic>.dlq`.

A lost connection is recovered and every subscription is consumed again. A message the broker refuses is a permanent error. On shutdown the transport stops consuming, waits for the running handlers (5 s at most) and closes their channels before the connection, so their messages are not delivered again.

## API

| Export | Kind | Description |
| --- | --- | --- |
| `DddMessagingRabbitMqModule.forRoot(options)` | Module | RabbitMQ as the transport of the application; closes it on shutdown. |
| `RabbitMqTransport` | Class | The transport: `publish`, `subscribe`, `close`. |
| `RabbitMqTransportOptions` | Interface | `url`, `exchange`, `connectionName`, `maxMessageBytes`. |
| `DEFAULT_RABBITMQ_MAX_MESSAGE_BYTES` | Constant | 16 MiB, the default `max_message_size` of RabbitMQ 4. |
| `rabbitMqUrlFromEnv`, `closeRabbitMqConnections`, `createRabbitMqUser`, `deleteRabbitMqUser` from `/testing` | Functions | Helpers for tests against a real broker. |

## Related packages

- [@smartsoft001/ddd-messaging](https://www.npmjs.com/package/@smartsoft001/ddd-messaging): the outbox, relay and inbox this transport carries.
- [@smartsoft001/ddd-messaging-kafka](https://www.npmjs.com/package/@smartsoft001/ddd-messaging-kafka): the same port on Kafka.
- [@smartsoft001/ddd-stack](https://www.npmjs.com/package/@smartsoft001/ddd-stack): the whole DDD set at one version.

The full documentation is at https://framework.smartflow.biz.pl/docs/packages/ddd-messaging-rabbitmq/.
