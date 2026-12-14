import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, it } from 'node:test';

const repoRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
);

const INSTALL_SH = path.join(
  repoRoot,
  'docs',
  'examples',
  'install',
  'install.sh',
);

/**
 * A stand-in for npm, first on PATH: `npm install` fails with
 * FAKE_NPM_ERROR for its first FAKE_NPM_FAILURES calls and then succeeds, and
 * every other command fails, so nothing here ever reaches the registry.
 */
const FAKE_NPM = `#!/usr/bin/env bash
if [ "\${1:-}" != 'install' ]; then
  echo "fake npm: only install is faked" >&2
  exit 1
fi
calls_file="\${FAKE_NPM_DIR}/calls"
calls=$(( $(cat "$calls_file" 2>/dev/null || echo 0) + 1 ))
echo "$calls" > "$calls_file"
if [ "$calls" -le "\${FAKE_NPM_FAILURES:-0}" ]; then
  echo "npm error code \${FAKE_NPM_ERROR:-E404}" >&2
  exit 1
fi
echo 'added 1 package'
`;

const scratch = [];

afterEach(() => {
  for (const dir of scratch.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function scratchDir(prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));

  scratch.push(dir);

  return dir;
}

function fakeNpm({ failures = 0, error = 'E404' } = {}) {
  const dir = scratchDir('fake-npm-');

  fs.writeFileSync(path.join(dir, 'npm'), FAKE_NPM, { mode: 0o755 });

  return {
    calls: () => {
      const file = path.join(dir, 'calls');

      return fs.existsSync(file) ? Number(fs.readFileSync(file, 'utf8')) : 0;
    },
    env: {
      PATH: `${dir}${path.delimiter}${process.env.PATH}`,
      FAKE_NPM_DIR: dir,
      FAKE_NPM_FAILURES: String(failures),
      FAKE_NPM_ERROR: error,
    },
  };
}

/**
 * Runs `command` in bash after sourcing install.sh, which then only defines
 * its functions and settings, with the fake npm first on PATH.
 */
function inInstallScript(command, { cwd, npm = fakeNpm(), env = {} } = {}) {
  const base = { ...process.env };

  delete base.INSTALL_ATTEMPTS;
  delete base.INSTALL_RETRY_SECONDS;

  return spawnSync(
    'bash',
    [
      '-c',
      `source "$1" && set +e && trap - ERR && ${command}`,
      'bash',
      INSTALL_SH,
    ],
    {
      cwd: cwd ?? scratchDir('install-smoke-'),
      env: { ...base, ...npm.env, ...env },
      encoding: 'utf8',
    },
  );
}

/**
 * A project whose node_modules holds a stub of every package the step loads
 * or resolves; `broken` names one whose entry point throws.
 */
function stackProject({ broken } = {}) {
  const dir = scratchDir('install-smoke-project-');
  const stub = (name, files = {}) => {
    const root = path.join(dir, 'node_modules', ...name.split('/'));

    fs.mkdirSync(root, { recursive: true });
    fs.writeFileSync(
      path.join(root, 'package.json'),
      JSON.stringify({ name, version: '0.0.0', main: 'index.js' }),
    );
    fs.writeFileSync(
      path.join(root, 'index.js'),
      name === broken ? `throw new Error('${name} is broken');\n` : '',
    );

    for (const [file, text] of Object.entries(files)) {
      fs.writeFileSync(path.join(root, file), text);
    }
  };

  for (const name of [
    '@smartsoft001/utils',
    '@smartsoft001/models',
    '@smartsoft001/nestjs',
    '@smartsoft001/ddd-domain',
    '@smartsoft001/angular',
  ]) {
    stub(name);
  }
  stub('@smartsoft001/react', { 'styles.css': '' });
  stub('@smartsoft001/crud-shell-react', { 'styles.css': '' });

  return dir;
}

/**
 * The installation smoke test runs in the Docs workflow against what Publish
 * has just put on npm, so these tests source the script for its functions and
 * replace npm and the installed packages.
 */
describe('install.sh: the libraries the stacks pulled in', () => {
  it('should load them when every one loads', () => {
    const run = inInstallScript('load_stack_packages', {
      cwd: stackProject(),
    });

    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stdout, /^ok$/m);
  });

  it('should fail when @smartsoft001/ddd-domain, which the DDD stack brings, cannot be loaded', () => {
    const run = inInstallScript('load_stack_packages', {
      cwd: stackProject({ broken: '@smartsoft001/ddd-domain' }),
    });

    assert.notEqual(run.status, 0);
    assert.match(run.stderr, /@smartsoft001\/ddd-domain is broken/);
  });
});

/**
 * A release reaches the registry one package at a time, and the Docs workflow
 * starts the moment Publish ends. A version that is not served yet fails with
 * ETARGET; a package published for the first time can fail with E404, because
 * the registry answers a missing package's document with
 * `Cache-Control: public, max-age=300` too, so a CDN edge asked before the
 * publish keeps answering 404 for up to five minutes.
 */
describe('install.sh: an install the registry does not serve yet', () => {
  const install = 'npm install @smartsoft001/ddd-stack';

  it('should try again while the registry answers E404 for a package it has just published', () => {
    const npm = fakeNpm({ failures: 2, error: 'E404' });
    const run = inInstallScript(install, {
      npm,
      env: { INSTALL_RETRY_SECONDS: '0' },
    });

    assert.equal(run.status, 0, run.stderr);
    assert.equal(npm.calls(), 3);
  });

  it('should try again while the registry does not serve the version yet', () => {
    const npm = fakeNpm({ failures: 2, error: 'ETARGET' });
    const run = inInstallScript(install, {
      npm,
      env: { INSTALL_RETRY_SECONDS: '0' },
    });

    assert.equal(run.status, 0, run.stderr);
    assert.equal(npm.calls(), 3);
  });

  it('should give up after INSTALL_ATTEMPTS installs', () => {
    const npm = fakeNpm({ failures: 100, error: 'E404' });
    const run = inInstallScript(install, {
      npm,
      env: { INSTALL_ATTEMPTS: '3', INSTALL_RETRY_SECONDS: '0' },
    });

    assert.notEqual(run.status, 0);
    assert.equal(npm.calls(), 3);
  });

  it('should fail at once on any other error', () => {
    const npm = fakeNpm({ failures: 100, error: 'EACCES' });
    const run = inInstallScript(install, {
      npm,
      env: { INSTALL_RETRY_SECONDS: '0' },
    });

    assert.notEqual(run.status, 0);
    assert.equal(npm.calls(), 1);
  });

  it('should keep trying for longer than the five minutes the registry keeps a 404', () => {
    const run = inInstallScript(
      'echo "$(( (INSTALL_ATTEMPTS - 1) * INSTALL_RETRY_SECONDS ))"',
    );

    assert.equal(run.status, 0, run.stderr);
    assert.ok(
      Number(run.stdout.trim()) > 300,
      `waits ${run.stdout.trim()} s in all`,
    );
  });
});
