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

const PROJECT_ROOT = 'docs/site';

const notNodeModules = { exclude: (name) => name === 'node_modules' };

/** The files the file inputs of `docs:test` name, relative to the root. */
function hashedFiles() {
  const project = JSON.parse(
    fs.readFileSync(path.join(repoRoot, PROJECT_ROOT, 'project.json'), 'utf8'),
  );
  const patterns = project.targets.test.inputs
    .filter((input) => typeof input === 'string')
    .map((input) =>
      input
        .replace('{workspaceRoot}/', '')
        .replace('{projectRoot}', PROJECT_ROOT),
    );

  return new Set(
    patterns.flatMap((pattern) =>
      fs.globSync(pattern, { cwd: repoRoot, ...notNodeModules }),
    ),
  );
}

/**
 * `docs:test` runs every test of tools/scripts and docs/site/tools, and Nx
 * replays it from the cache when none of its inputs changed. A file one of
 * those tests reads that is not an input can change without the tests running
 * again, so a pull request that breaks only that file stays green on a hit.
 */
describe('docs:test: the files its tests read are inputs of the target', () => {
  const hashed = hashedFiles();

  for (const [pattern, reason] of [
    ['tools/scripts/**/*.mjs', 'the scripts, their lib modules and the tests'],
    ['docs/examples/install/install.sh', 'install-smoke.test.mjs sources it'],
    ['docs/**/jest.config.ts', 'jest-env-inputs.test.mjs reads them'],
    ['package.json', 'install-scripts.test.mjs reads allowScripts'],
    ['package-lock.json', 'install-scripts.test.mjs reads the packages'],
  ]) {
    it(`should hash ${pattern} (${reason})`, () => {
      const files = fs.globSync(pattern, { cwd: repoRoot, ...notNodeModules });

      assert.ok(files.length > 0, `${pattern} matches no file`);
      assert.deepEqual(
        files.filter((file) => !hashed.has(file)),
        [],
        'files the tests read that docs:test does not hash',
      );
    });
  }
});
