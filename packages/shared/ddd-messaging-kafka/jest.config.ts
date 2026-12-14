export default {
  displayName: 'ddd-messaging-kafka',
  preset: '../../../jest.preset.js',
  testEnvironment: 'node',
  transform: {
    '^.+\\.[tj]s$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.spec.json' }],
  },
  moduleFileExtensions: ['ts', 'js', 'html'],
  coverageDirectory: '../../../coverage/packages/shared/ddd-messaging-kafka',
  // Both specs load the Kafka client, whose native binding only the broker
  // job of CI builds: without KAFKA_BROKERS no spec of this package runs.
  // The root package.json denies its install script; to run them locally,
  // `npm rebuild @confluentinc/kafka-javascript --dangerously-allow-all-scripts`
  // and start the broker of the framework sandbox.
  ...(process.env['KAFKA_BROKERS'] ? {} : { testPathIgnorePatterns: ['.*'] }),
};
