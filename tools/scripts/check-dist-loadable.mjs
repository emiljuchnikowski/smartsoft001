#!/usr/bin/env node
/**
 * Loads every built package the way a consumer would, and fails if one of them
 * cannot be loaded at all.
 *
 * The unit tests compile the sources with ts-jest and never look at `dist`, so
 * a package can be green in every suite and still be impossible to install.
 * Five packages shipped for months emitting `export` statements from a manifest
 * that declared CommonJS, and `@smartsoft001/crud-shell-dtos` shipped the
 * mirror image. Nothing caught either, because nothing loaded the artefact.
 *
 * Run it after `nx run-many -t build`. It copies each `dist/packages/**` into a
 * throwaway `node_modules/@smartsoft001/<name>` so that the packages resolve
 * each other exactly as they would once installed. Symlinks would not do:
 * Node resolves a symlinked module's own requires from the link's real path,
 * which is inside `dist`, where the siblings are not reachable by name.
 *
 * Before installing anything, it reads the requires of each package's built
 * code against its manifest (`lib/declared-requires.mjs`): one tree of every
 * tarball resolves a module that only a sibling declares.
 *
 * Every install skips the install scripts of third-party packages: the release
 * runs this check next to a GitHub token that can write to the repository. An
 * optional peer dependency (the client of a broker) is not installed by
 * default: a package on `NEEDS_OPTIONAL_PEER` may fail only with "Cannot find
 * module" naming its peer, and every other package has to load
 * (`lib/load-verdicts.mjs`). With `--with-optional-peers`, the job of the
 * broker tests installs them, runs the install scripts of those packages alone
 * (the Kafka client builds its native binding there), loads every package in
 * full and every `/testing` entry.
 *
 * Usage: node tools/scripts/check-dist-loadable.mjs [--with-optional-peers]
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { undeclaredRequires } from './lib/declared-requires.mjs';
import { loadVerdict, notPackages } from './lib/load-verdicts.mjs';
import { optionalPeerSpecs } from './lib/optional-peers.mjs';
import {
  builtPackages,
  missingBuilds,
  notBuiltMessage,
  packTarballs,
} from './lib/dist-tarballs.mjs';

const repoRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
);

const withOptionalPeers = process.argv.includes('--with-optional-peers');

/**
 * Packages that are known not to load, each with the issue that tracks it. A
 * package on this list is allowed to fail, and the check fails if it starts
 * working, so the list cannot quietly go stale.
 */
const KNOWN_BROKEN = new Map();

/**
 * Packages that load only with an optional peer, each with that peer: the
 * broker packages, which leave the client of their broker to the project.
 * Without `--with-optional-peers` a package on this list may fail only with
 * "Cannot find module" naming its peer, and the check fails when it loads
 * without it, so the list cannot quietly go stale. Every other package has to
 * load without its optional peers.
 */
const NEEDS_OPTIONAL_PEER = new Map([
  ['@smartsoft001/ddd-messaging-kafka', '@confluentinc/kafka-javascript'],
  ['@smartsoft001/ddd-messaging-rabbitmq', 'amqplib'],
]);

/**
 * Packages whose built code requires a module their manifest does not
 * declare, each with those modules. All of them require `tslib`, which the
 * compiler adds under `importHelpers`: a project that gets no `tslib` from
 * another dependency cannot load them. A package on this list is allowed
 * exactly these modules, and the check fails when one of them is declared or
 * no longer required, so the list cannot go stale. A new package never goes
 * on it.
 */
const KNOWN_UNDECLARED = new Map(
  [
    '@smartsoft001/auth-domain',
    '@smartsoft001/auth-shell-app-services',
    '@smartsoft001/auth-shell-dtos',
    '@smartsoft001/auth-shell-nestjs',
    '@smartsoft001/crud-domain',
    '@smartsoft001/crud-shell-app-services',
    '@smartsoft001/crud-shell-dtos',
    '@smartsoft001/crud-shell-nestjs',
    '@smartsoft001/crud-shell-react',
    '@smartsoft001/domain-core',
    '@smartsoft001/fb',
    '@smartsoft001/google',
    '@smartsoft001/models',
    '@smartsoft001/mongo',
    '@smartsoft001/paynow',
    '@smartsoft001/paypal',
    '@smartsoft001/payu',
    '@smartsoft001/react',
    '@smartsoft001/revolut',
    '@smartsoft001/trans-domain',
    '@smartsoft001/trans-shell-app-services',
    '@smartsoft001/trans-shell-dtos-services',
    '@smartsoft001/trans-shell-nestjs',
  ].map((name) => [name, ['tslib']]),
);

function readJson(absolute) {
  return JSON.parse(fs.readFileSync(absolute, 'utf8'));
}

/** The manifest of `name` as this repository installs it, or `undefined`. */
function installedManifest(name) {
  const manifest = path.join(repoRoot, 'node_modules', name, 'package.json');

  return fs.existsSync(manifest) ? readJson(manifest) : undefined;
}

/**
 * Fails when the built code of a package requires a module that its manifest
 * declares neither as a dependency nor as a peer, beyond `KNOWN_UNDECLARED`.
 */
function checkDeclaredRequires(packages) {
  const unexpected = [];
  const stale = [];

  for (const entry of packages) {
    const files = fs
      .globSync('**/*.js', {
        cwd: entry.distRoot,
        exclude: (name) => name === 'node_modules',
      })
      .map((file) => ({
        path: file,
        text: fs.readFileSync(path.join(entry.distRoot, file), 'utf8'),
      }));
    const actual = undeclaredRequires(
      readJson(path.join(entry.distRoot, 'package.json')),
      files,
    );
    const known = KNOWN_UNDECLARED.get(entry.name) ?? [];
    const added = actual.filter((name) => !known.includes(name));
    const gone = known.filter((name) => !actual.includes(name));

    if (added.length) unexpected.push(`${entry.name}: ${added.join(', ')}`);
    if (gone.length) stale.push(`${entry.name}: ${gone.join(', ')}`);
  }

  for (const name of KNOWN_UNDECLARED.keys()) {
    if (!packages.some((entry) => entry.name === name)) {
      stale.push(`${name}: not a package any more`);
    }
  }

  if (stale.length) {
    console.error(
      '\nThese entries of KNOWN_UNDECLARED are not undeclared requires any ' +
        'more. Remove them from the list:\n  ' +
        stale.join('\n  '),
    );
    process.exit(1);
  }

  if (unexpected.length) {
    console.error(
      '\nThe built code of these packages requires modules that their ' +
        'manifests do not declare. Add them to dependencies or ' +
        'peerDependencies:\n  ' +
        unexpected.join('\n  '),
    );
    process.exit(1);
  }

  console.log(
    `Every package declares what its built code requires` +
      (KNOWN_UNDECLARED.size
        ? `, but for the ${KNOWN_UNDECLARED.size} known to require tslib.`
        : '.'),
  );
}

/**
 * Decorated classes whose constructor metadata has to survive the build.
 *
 * Loading a package proves the module system is satisfied. It does not prove
 * the package is usable: NestJS resolves a class provider's constructor from
 * the `design:paramtypes` TypeScript emits under `emitDecoratorMetadata`, and
 * typeorm reads `design:type` for a column with no explicit type. Eighteen
 * packages spent months built by esbuild, which does not implement that
 * option, so every decorated class shipped without its metadata. The suites
 * stayed green throughout, because ts-jest compiles the sources and does emit
 * it, and the entry points still imported, so a load check alone would have
 * said nothing.
 *
 * Each entry names a class the framework itself injects, and the parameter
 * types Nest has to see to construct it.
 */
const DECORATED_CLASSES = [
  {
    package: '@smartsoft001/crud-shell-app-services',
    export: 'CrudService',
    // The fourth parameter is the CRUD config carrying the model type the
    // service validates request bodies against (FRA-386). The fifth, optional,
    // is the ModuleRef the service resolves PASSWORD_HASHER through.
    paramTypes: [
      'PermissionService',
      'IItemRepository',
      'IAttachmentRepository',
      'SharedConfig',
      'ModuleRef',
    ],
  },
];

function main() {
  const packages = builtPackages(repoRoot);

  assert.ok(
    packages.length > 0,
    'found no publishable package; this check has drifted from the workspace',
  );

  const missing = missingBuilds(packages);

  if (missing.length) {
    console.error(notBuiltMessage(missing));
    process.exit(1);
  }

  const notBuilt = notPackages(
    NEEDS_OPTIONAL_PEER,
    packages.map((entry) => entry.name),
  );

  if (notBuilt.length) {
    console.error(
      '\nThese entries of NEEDS_OPTIONAL_PEER are not packages any more. ' +
        'Remove them from the list:\n  ' +
        notBuilt.join('\n  '),
    );
    process.exit(1);
  }

  checkDeclaredRequires(packages);

  // Those with an install script pinned to the lockfile (lib/optional-peers.mjs).
  const peerSpecs = withOptionalPeers
    ? optionalPeerSpecs(
        packages.map((entry) =>
          readJson(path.join(entry.distRoot, 'package.json')),
        ),
        installedManifest,
      )
    : new Map();

  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'dist-loadable-'));
  const tarballs = path.join(workspace, 'tarballs');

  try {
    fs.writeFileSync(
      path.join(workspace, 'package.json'),
      `${JSON.stringify({ name: 'dist-loadable-probe', private: true, type: 'commonjs' }, null, 2)}\n`,
    );

    // Pack each build and let npm install the tarballs, which is what a
    // consumer does. An earlier version of this check copied the builds into
    // `node_modules` and symlinked the repository's own installed packages
    // beside them. That resolved everything, declared or not, so it could not
    // see a manifest missing a dependency the code imports. Four packages went
    // to npm unloadable while it reported them fine. Here npm resolves only
    // what the manifests declare, which is the whole point.
    execFileSync(
      'npm',
      [
        'install',
        '--no-audit',
        '--no-fund',
        '--silent',
        // No third-party install script: the release runs this check next to
        // a GitHub token that can write to the repository.
        '--ignore-scripts',
        ...packTarballs(packages, tarballs).values(),
        ...[...peerSpecs.values()].map(({ spec }) => spec),
      ],
      { cwd: workspace, stdio: 'pipe' },
    );

    // Only the install scripts of the optional peers, which the job of the
    // broker tests needs: the Kafka client builds its native binding there.
    const withInstallScripts = [...peerSpecs]
      .filter(([, { installScript }]) => installScript)
      .map(([name]) => name);

    if (withInstallScripts.length) {
      execFileSync('npm', ['rebuild', ...withInstallScripts], {
        cwd: workspace,
        stdio: 'pipe',
      });
    }

    const unexpectedFailures = [];
    const unexpectedPasses = [];
    const loadsWithoutPeer = [];
    const withoutPeer = [];

    let checked = 0;

    for (const entry of packages) {
      if (entry.mode === 'skip') {
        console.log(`skip  ${entry.name} (no code of its own)`);
        continue;
      }

      // An Angular library also has to ship its compiled stylesheet as a
      // subpath. The file was produced by a separate target for months and
      // dropped whenever `build` was restored from the cache, so no published
      // version carried it (FRA-389). Resolving it through the installed
      // package proves both the file and the `exports` entry.
      const expression =
        entry.mode === 'resolve'
          ? `require.resolve(${JSON.stringify(entry.name)});` +
            `require.resolve(${JSON.stringify(`${entry.name}/styles.css`)})`
          : `require(${JSON.stringify(entry.name)})`;

      checked += 1;

      const error = loadError(workspace, expression);
      const { verdict, peer } = loadVerdict({
        name: entry.name,
        error,
        withOptionalPeers,
        knownBroken: KNOWN_BROKEN,
        needsOptionalPeer: NEEDS_OPTIONAL_PEER,
      });

      if (verdict === 'peer') {
        withoutPeer.push(entry.name);
      } else if (verdict === 'fail') {
        unexpectedFailures.push(`${entry.name}: ${error}`);
      } else if (verdict === 'loads-while-known-broken') {
        unexpectedPasses.push(
          `${entry.name} (${KNOWN_BROKEN.get(entry.name)})`,
        );
      } else if (verdict === 'loads-without-peer') {
        loadsWithoutPeer.push(`${entry.name} (${peer})`);
      }

      const label =
        { ok: 'ok   ', peer: 'peer ', known: 'known', fail: 'FAIL ' }[
          verdict
        ] ?? 'STALE';

      console.log(
        `${label} ${entry.name} (${entry.mode})` +
          (verdict === 'peer' ? `: needs ${peer}, not installed` : '') +
          (verdict === 'loads-without-peer' ? `: loads without ${peer}` : ''),
      );

      // The broker job also loads the test helpers, with their own peers.
      const testing = `${entry.name}/testing`;

      if (
        withOptionalPeers &&
        entry.mode === 'load' &&
        readJson(path.join(entry.distRoot, 'package.json')).exports?.[
          './testing'
        ]
      ) {
        checked += 1;

        const testingError = loadError(
          workspace,
          `require(${JSON.stringify(testing)})`,
        );

        if (testingError) {
          unexpectedFailures.push(`${testing}: ${testingError}`);
        }
        console.log(`${testingError ? 'FAIL ' : 'ok   '} ${testing} (load)`);
      }
    }

    if (unexpectedPasses.length) {
      console.error(
        '\nThese packages load now and are still on the known-broken list. ' +
          'Remove them from KNOWN_BROKEN:\n  ' +
          unexpectedPasses.join('\n  '),
      );
      process.exit(1);
    }

    if (loadsWithoutPeer.length) {
      console.error(
        '\nThese packages load without their optional peer now. Remove them ' +
          'from NEEDS_OPTIONAL_PEER:\n  ' +
          loadsWithoutPeer.join('\n  '),
      );
      process.exit(1);
    }

    if (unexpectedFailures.length) {
      console.error(
        '\nThese packages cannot be loaded from what the build produced:\n  ' +
          unexpectedFailures.join('\n  '),
      );
      process.exit(1);
    }

    console.log(
      `\n${checked - KNOWN_BROKEN.size - withoutPeer.length} of ${checked} ` +
        'checked entry points load' +
        (withoutPeer.length
          ? `; ${withoutPeer.length} need an optional peer this run does not ` +
            `install (${withoutPeer.join(', ')})`
          : '') +
        (KNOWN_BROKEN.size
          ? `; ${KNOWN_BROKEN.size} are known broken and tracked.`
          : '.'),
    );

    checkDecoratorMetadata(workspace);
  } finally {
    fs.rmSync(workspace, { recursive: true, force: true });
  }
}

/**
 * The first error line of requiring in `workspace` as `expression` does, or
 * `null` when it loads.
 */
function loadError(workspace, expression) {
  try {
    execFileSync(process.execPath, ['-e', expression], {
      cwd: workspace,
      stdio: 'pipe',
    });
    return null;
  } catch (caught) {
    return (
      String(caught.stderr ?? caught.message)
        .split('\n')
        .find((line) => /Error/.test(line))
        ?.trim() ?? String(caught.message)
    );
  }
}

/**
 * Reads the constructor metadata off each class in `DECORATED_CLASSES`, in a
 * child process so that `reflect-metadata` is loaded the way a consumer loads
 * it, and fails when a class lost the types Nest needs.
 */
function checkDecoratorMetadata(workspace) {
  const offenders = [];

  for (const entry of DECORATED_CLASSES) {
    const program = `
      require('reflect-metadata');
      const mod = require(${JSON.stringify(entry.package)});
      const target = mod[${JSON.stringify(entry.export)}];
      if (!target) throw new Error('export not found');
      const types = Reflect.getMetadata('design:paramtypes', target);
      process.stdout.write(JSON.stringify(types ? types.map((t) => (t ? t.name : null)) : null));
    `;

    let actual = null;

    try {
      actual = JSON.parse(
        execFileSync(process.execPath, ['-e', program], {
          cwd: workspace,
          stdio: 'pipe',
        }).toString(),
      );
    } catch (caught) {
      offenders.push(
        `${entry.package} ${entry.export}: ${String(caught.stderr ?? caught.message).split('\n')[0]}`,
      );
      continue;
    }

    const label = `${entry.package} ${entry.export}`;

    if (actual === null) {
      offenders.push(
        `${label}: no design:paramtypes at all, so Nest cannot construct it`,
      );
    } else if (actual.join() !== entry.paramTypes.join()) {
      offenders.push(
        `${label}: expected [${entry.paramTypes.join(', ')}], got [${actual.join(', ')}]`,
      );
    } else {
      console.log(`ok    ${label} (metadata)`);
    }
  }

  if (offenders.length) {
    console.error(
      '\nDecorator metadata did not survive the build:\n  ' +
        offenders.join('\n  ') +
        '\n\nThe build has to emit "emitDecoratorMetadata". esbuild does not implement it.',
    );
    process.exit(1);
  }
}

main();
