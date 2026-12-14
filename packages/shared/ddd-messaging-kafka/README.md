# @smartsoft001/ddd-messaging-kafka

Kafka as the broker of `@smartsoft001/ddd-messaging`: a transport on `@confluentinc/kafka-javascript` with an idempotent producer and consumer groups that commit a message only after its handler finished.

```bash
npm install @smartsoft001/ddd-messaging-kafka @smartsoft001/ddd-messaging @confluentinc/kafka-javascript
```

`@confluentinc/kafka-javascript` is an optional peer dependency that the project installs itself, so `@smartsoft001/ddd-stack` does not bring a Kafka client to a service that uses another broker. Its installation downloads a native binary (`librdkafka`); a project that installs with `--ignore-scripts` gets it with `npm rebuild @confluentinc/kafka-javascript`. The client loads that binary when this package is imported.

## What it is

`DddMessagingKafkaModule.forRoot({ brokers, clientId })` goes in the `imports` of `DddMessagingModule.forRoot` and provides `KafkaTransport` as the transport of the whole application. It connects at the first message it sends or the first topic it reads.

The producer is idempotent and waits for all in-sync replicas. A consumer group starts from the earliest offset the first time unless `fromBeginning` is `false`, and commits the offset of a message only after its handler finished, so a message whose handler failed comes again. A message the broker refuses for good is a permanent error. On shutdown the transport disconnects its clients, waiting 5 s at most.

## API

| Export | Kind | Description |
| --- | --- | --- |
| `DddMessagingKafkaModule.forRoot(options)` | Module | Kafka as the transport of the application; closes it on shutdown. |
| `KafkaTransport` | Class | The transport: `publish`, `subscribe`, `close`. |
| `KafkaTransportOptions` | Interface | `brokers`, `clientId`, `fromBeginning`. |
| `kafkaBrokersFromEnv`, `createKafkaTopics` from `/testing` | Functions | Helpers for tests against a real broker. |

## Related packages

- [@smartsoft001/ddd-messaging](https://www.npmjs.com/package/@smartsoft001/ddd-messaging): the outbox, relay and inbox this transport carries.
- [@smartsoft001/ddd-messaging-rabbitmq](https://www.npmjs.com/package/@smartsoft001/ddd-messaging-rabbitmq): the same port on RabbitMQ.
- [@smartsoft001/ddd-stack](https://www.npmjs.com/package/@smartsoft001/ddd-stack): the whole DDD set at one version.

The full documentation is at https://framework.smartflow.biz.pl/docs/packages/ddd-messaging-kafka/.
