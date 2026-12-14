import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';

import { parse } from 'yaml';

const repoRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
);

const KAFKA_CLIENT = '@confluentinc/kafka-javascript';

/**
 * The Kafka client builds its native binding in an install script that
 * downloads a binary from a GitHub release. Only the job of the broker tests,
 * which holds no secret, may run it. The other CI jobs install with
 * --ignore-scripts, but the Nx Cloud agents of the release install with a
 * plain `npm ci`, next to the artefacts they build for npm. A denial in the
 * root manifest's allowScripts keeps the script from every install there.
 */
describe('install scripts: the Kafka client builds its binding only in the brokers job', () => {
  it('should deny the install script of the Kafka client in the root manifest', () => {
    const manifest = JSON.parse(
      fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'),
    );

    assert.equal(manifest.allowScripts?.[KAFKA_CLIENT], false);
  });

  it('should rebuild the Kafka client only in the brokers job, overriding the denial', () => {
    const workflows = path.join(repoRoot, '.github', 'workflows');
    const rebuilds = [];

    for (const file of fs.readdirSync(workflows)) {
      if (!/\.ya?ml$/.test(file)) continue;

      const workflow = parse(
        fs.readFileSync(path.join(workflows, file), 'utf8'),
      );

      for (const [name, job] of Object.entries(workflow.jobs ?? {})) {
        for (const step of job.steps ?? []) {
          if (String(step.run ?? '').includes(`npm rebuild ${KAFKA_CLIENT}`)) {
            rebuilds.push({ file, job: name, run: step.run.trim() });
          }
        }
      }
    }

    assert.deepEqual(rebuilds, [
      {
        file: 'pull-request.yml',
        job: 'brokers',
        run: `npm rebuild ${KAFKA_CLIENT} --dangerously-allow-all-scripts`,
      },
    ]);
  });

  // The job runs a third-party install script after its checkout, so the
  // checkout does not leave the job's token in .git/config for it to read.
  it('should not keep the token in the checkout of the brokers job', () => {
    const workflow = parse(
      fs.readFileSync(
        path.join(repoRoot, '.github', 'workflows', 'pull-request.yml'),
        'utf8',
      ),
    );
    const checkouts = workflow.jobs.brokers.steps.filter((step) =>
      String(step.uses ?? '').startsWith('actions/checkout@'),
    );

    assert.equal(checkouts.length, 1);
    assert.equal(checkouts[0].with?.['persist-credentials'], false);
  });
});
