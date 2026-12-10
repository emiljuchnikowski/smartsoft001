export default {
  displayName: 'ddd-messaging-rabbitmq',
  preset: '../../../jest.preset.js',
  testEnvironment: 'node',
  transform: {
    '^.+\\.[tj]s$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.spec.json' }],
  },
  moduleFileExtensions: ['ts', 'js', 'html'],
  coverageDirectory: '../../../coverage/packages/shared/ddd-messaging-rabbitmq',
  // The only spec needs a broker: without RABBITMQ_URL it is not run at all,
  // so the broker job, which asks for at least one test, cannot pass when it
  // has no broker to run against.
  ...(process.env['RABBITMQ_URL'] ? {} : { testPathIgnorePatterns: ['.*'] }),
};
