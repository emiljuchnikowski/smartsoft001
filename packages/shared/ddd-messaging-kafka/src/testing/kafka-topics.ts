import { KafkaJS } from '@confluentinc/kafka-javascript';

/**
 * The brokers from `KAFKA_BROKERS` (comma separated); empty when it is not
 * set, and then the tests that need a broker are skipped.
 */
export function kafkaBrokersFromEnv(): string[] {
  return (process.env['KAFKA_BROKERS'] ?? '')
    .split(',')
    .map((broker) => broker.trim())
    .filter(Boolean);
}

/**
 * Creates the topics before a test subscribes, so the consumer group does
 * not wait for a topic that does not exist yet.
 */
export async function createKafkaTopics(
  brokers: string[],
  topics: string[],
  numPartitions = 3,
): Promise<void> {
  const admin = new KafkaJS.Kafka({
    kafkaJS: { brokers, logLevel: KafkaJS.logLevel.ERROR },
  }).admin();

  await admin.connect();
  try {
    await admin.createTopics({
      topics: topics.map((topic) => ({
        topic,
        numPartitions,
        replicationFactor: 1,
      })),
    });
  } finally {
    await admin.disconnect();
  }
}
