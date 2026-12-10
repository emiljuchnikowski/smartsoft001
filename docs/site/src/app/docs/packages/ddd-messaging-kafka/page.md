---
title: '@smartsoft001/ddd-messaging-kafka'
section: Packages
order: 6.8
package: '@smartsoft001/ddd-messaging-kafka'
nextjs:
  metadata:
    title: '@smartsoft001/ddd-messaging-kafka'
    description: 'Kafka as the broker of @smartsoft001/ddd-messaging: a transport on @confluentinc/kafka-javascript with an idempotent producer and consumer groups that commit a message only after its handler finished.'
---

Kafka as the broker of `@smartsoft001/ddd-messaging`: a transport on `@confluentinc/kafka-javascript` with an idempotent producer and consumer groups that commit a message only after its handler finished. {% .lead %}

---

## Install

```bash
npm install @smartsoft001/ddd-messaging-kafka @confluentinc/kafka-javascript
```

The project adds `@confluentinc/kafka-javascript` 1 itself. It is an optional peer dependency, so [`@smartsoft001/ddd-stack`](/docs/packages/ddd-stack) does not bring a Kafka client to a service that uses another broker. Its installation downloads a native binary, `librdkafka` built for the platform and the Node version; a project that installs with `--ignore-scripts` gets it with `npm rebuild @confluentinc/kafka-javascript`. The package also needs [`@smartsoft001/ddd-messaging`](/docs/packages/ddd-messaging) at the same version and `@nestjs/common` 12.

The client loads that binary when the package is imported, so a service imports this package only where it uses Kafka. Without the client, the import fails with `Cannot find module '@confluentinc/kafka-javascript'`.

## What it is

`DddMessagingKafkaModule.forRoot({ brokers, clientId })` goes in the `imports` of `DddMessagingModule.forRoot` and provides `KafkaTransport` as the transport of the whole application. It connects at the first message it sends or the first topic it reads, not when the application is built, and it closes the transport when the application shuts down.

The transport uses the KafkaJS API of the Confluent client. The producer is idempotent and waits for all in-sync replicas. The messages of a key go to one partition, so they keep their order. A consumer group starts from the earliest offset the first time, so it misses nothing sent before it joined, unless `fromBeginning` is `false`. It commits the offset of a message only after its handler finished, so a message whose handler failed comes again. The dead letters of a topic go to the topic `<topic>.dlq`.

A message the broker refuses for good, such as one that is too large or one for a topic the client may not write, is a permanent error: the relay counts it against its outbox entry instead of pausing every send. After a fatal error of the idempotent producer, the next send builds a new producer. On shutdown the transport disconnects its clients and waits for them five seconds at most.

## Usage

An invoicing service reads the events of the orders service as the consumer group `invoicing`:

{% snippet file="node/src/ddd-messaging-kafka/kafka-transport.example.ts" region="usage" /%}

The spec replaces the client in full, without its native binary, and checks that the transport is `KafkaTransport` built with the brokers and the client id, and that building the application creates no producer and no consumer.

## Testing

The `/testing` entry holds the helpers of the integration tests:

- `kafkaBrokersFromEnv()` reads `KAFKA_BROKERS`, comma separated; without it the tests that need a broker are skipped.
- `createKafkaTopics(brokers, topics, numPartitions)` creates the topics before a test subscribes, so the consumer group does not wait for a topic that does not exist yet.

## API

| Export                                                     | Kind      | Description                                                       |
| ---------------------------------------------------------- | --------- | ----------------------------------------------------------------- |
| `DddMessagingKafkaModule.forRoot(options)`                 | Module    | Kafka as the transport of the application; closes it on shutdown. |
| `KafkaTransport`                                           | Class     | The transport: `publish`, `subscribe`, `close`.                   |
| `KafkaTransportOptions`                                    | Interface | `brokers`, `clientId`, `fromBeginning`.                           |
| `kafkaBrokersFromEnv`, `createKafkaTopics` from `/testing` | Functions | Helpers for tests against a real broker.                          |

## Related packages

- [`@smartsoft001/ddd-messaging`](/docs/packages/ddd-messaging) is the outbox, relay and inbox this transport carries.
- [`@smartsoft001/ddd-messaging-rabbitmq`](/docs/packages/ddd-messaging-rabbitmq) is the same port on RabbitMQ.
- [`@smartsoft001/ddd-stack`](/docs/packages/ddd-stack) installs the whole DDD set at one version.
