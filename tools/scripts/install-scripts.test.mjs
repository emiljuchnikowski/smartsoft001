import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, before, describe, it } from 'node:test';

import { parse } from 'yaml';

import { installStarter } from './build-starter.mjs';
import { install as installExampleApp } from './verify-example-app.mjs';
import { installFromLockfile } from './verify-starter.mjs';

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

/**
 * The scripts of the Publish workflow that install an application resolve
 * third-party versions nobody has reviewed, next to a GitHub token that can
 * write to this repository; the example application is installed right before
 * the packages go to npm. None of them may run an install script.
 */
describe('install scripts: the release installs an application without them', () => {
  const PROBE = 'install-script-probe';
  let scratch;

  // No audit: it would ask the registry.
  const npm = (args, cwd) =>
    execFileSync('npm', [...args, '--no-audit'], { cwd, stdio: 'pipe' });

  const write = (file, content) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  };

  // A project with a lockfile and one dependency, packed as a tarball, whose
  // postinstall leaves a file next to itself. The project lets npm run that
  // script, whatever the user's npm config says, so only the install under
  // test can stop it.
  before(() => {
    scratch = fs.mkdtempSync(
      path.join(fs.realpathSync(os.tmpdir()), 'install-scripts-'),
    );
    write(
      path.join(scratch, PROBE, 'package.json'),
      JSON.stringify({
        name: PROBE,
        version: '1.0.0',
        scripts: { postinstall: 'node postinstall.js' },
      }),
    );
    write(
      path.join(scratch, PROBE, 'postinstall.js'),
      "require('fs').writeFileSync(`${__dirname}/script-ran`, '');",
    );
    npm(['pack', `./${PROBE}`], scratch);

    const project = path.join(scratch, 'project');
    const tarball = `file:${path.join(scratch, `${PROBE}-1.0.0.tgz`)}`;

    write(path.join(project, '.npmrc'), 'ignore-scripts=false\n');
    write(
      path.join(project, 'package.json'),
      JSON.stringify({
        name: 'project',
        private: true,
        dependencies: { [PROBE]: tarball },
        allowScripts: { [tarball]: true },
      }),
    );
    npm(['install', '--package-lock-only'], project);
  });

  after(() => fs.rmSync(scratch, { recursive: true, force: true }));

  /** Runs `install` in a copy of the project and says what it did. */
  function runIn(copy, install) {
    const project = path.join(scratch, copy);
    const probe = path.join(project, 'node_modules', PROBE);

    fs.cpSync(path.join(scratch, 'project'), project, { recursive: true });
    install(project);

    return {
      installed: fs.existsSync(path.join(probe, 'package.json')),
      scriptRan: fs.existsSync(path.join(probe, 'script-ran')),
    };
  }

  // Without it the checks below would pass whatever the scripts do.
  it('should have a probe whose script a plain install runs', () => {
    assert.deepEqual(
      runIn('plain', (project) => npm(['install'], project)),
      { installed: true, scriptRan: true },
    );
  });

  for (const [what, install] of [
    ['the example application', installExampleApp],
    ['the starter', installStarter],
    ['a clean clone of the starter', installFromLockfile],
  ]) {
    it(`should install ${what} without running it`, () => {
      assert.deepEqual(runIn(install.name, install), {
        installed: true,
        scriptRan: false,
      });
    });
  }
});
