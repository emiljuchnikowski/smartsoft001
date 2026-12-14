import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';

const repoRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
);

/** Every jest.config.ts of the workspace that reads the environment, with the variables it reads. */
function jestConfigsReadingTheEnvironment() {
  return fs
    .globSync(['packages/**/jest.config.ts', 'docs/**/jest.config.ts'], {
      cwd: repoRoot,
      exclude: (name) => name === 'node_modules',
    })
    .map((file) => ({
      dir: path.dirname(file),
      variables: [
        ...fs
          .readFileSync(path.join(repoRoot, file), 'utf8')
          .matchAll(
            /process\.env(?:\[\s*['"]([A-Za-z0-9_]+)['"]\s*\]|\.([A-Za-z0-9_]+))/g,
          ),
      ].map((match) => match[1] ?? match[2]),
    }))
    .filter(({ variables }) => variables.length);
}

/**
 * Nx hashes the environment into a task only for a variable the target names
 * as an input. The specs of the broker packages run only when the URL of
 * their broker is set (their jest.config.ts ignores them otherwise), so
 * without that input a run without a broker cached a green `test` that a
 * later run with the broker replayed instead of running the specs.
 */
describe('jest configs: an environment variable a config reads is an input of its test target', () => {
  const configs = jestConfigsReadingTheEnvironment();

  it('should find the broker packages, whose configs read the URL of their broker', () => {
    const dirs = configs.map(({ dir }) => dir);

    assert.ok(dirs.includes('packages/shared/ddd-messaging-kafka'), dirs);
    assert.ok(dirs.includes('packages/shared/ddd-messaging-rabbitmq'), dirs);
  });

  for (const { dir, variables } of configs) {
    it(`should hash ${variables.join(', ')} into the test target of ${dir}`, () => {
      const project = JSON.parse(
        fs.readFileSync(path.join(repoRoot, dir, 'project.json'), 'utf8'),
      );
      const inputs = project.targets?.test?.inputs ?? [];

      assert.ok(
        inputs.includes('...'),
        'the inputs keep what the Jest plugin infers ("...")',
      );

      for (const variable of variables) {
        assert.ok(
          inputs.some((input) => input?.env === variable),
          `${variable} is not an input of ${dir}:test`,
        );
      }
    });
  }
});
