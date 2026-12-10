import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { optionalPeerSpecs } from './lib/optional-peers.mjs';

const kafka = {
  name: '@smartsoft001/ddd-messaging-kafka',
  peerDependencies: {
    '@confluentinc/kafka-javascript': '^1.11.1',
    '@nestjs/common': '^12.5.1',
  },
  peerDependenciesMeta: {
    '@confluentinc/kafka-javascript': { optional: true },
  },
};
const models = {
  name: '@smartsoft001/models',
  peerDependencies: { '@angular/core': '^22.0.0' },
  peerDependenciesMeta: { '@angular/core': { optional: true } },
};
const installed = {
  '@confluentinc/kafka-javascript': {
    version: '1.11.1',
    scripts: { install: 'node-pre-gyp install --fallback-to-build' },
  },
  '@angular/core': { version: '22.3.0' },
  amqplib: { version: '2.4.3', scripts: { test: 'node --test' } },
};
const installedManifest = (name) => installed[name];

/**
 * The job of the broker tests installs the optional peers into its probe and
 * runs their install scripts. Taken by range, a new upstream release of a
 * client would run its script there unreviewed; pinned to the version the
 * repository's lockfile installed, it does not. A peer without an install
 * script keeps its range: pinning one Angular package would break the tree,
 * because Angular packages require the same version of each other.
 */
describe('optionalPeerSpecs: the optional peers the broker job installs', () => {
  it('should pin a peer with an install script to the version the repository installed', () => {
    assert.deepEqual(
      optionalPeerSpecs([kafka], installedManifest).get(
        '@confluentinc/kafka-javascript',
      ),
      {
        spec: '@confluentinc/kafka-javascript@1.11.1',
        installScript: true,
      },
    );
  });

  it('should keep the range of a peer without an install script', () => {
    assert.deepEqual(
      optionalPeerSpecs([models], installedManifest).get('@angular/core'),
      { spec: '@angular/core@^22.0.0', installScript: false },
    );
  });

  it('should leave the required peers to npm', () => {
    assert.equal(
      optionalPeerSpecs([kafka], installedManifest).has('@nestjs/common'),
      false,
    );
  });

  it('should name each peer once, however many packages declare it', () => {
    const rabbit = (name) => ({
      name,
      peerDependencies: { amqplib: '^2.4.3' },
      peerDependenciesMeta: { amqplib: { optional: true } },
    });

    assert.deepEqual(
      [
        ...optionalPeerSpecs(
          [rabbit('@smartsoft001/a'), rabbit('@smartsoft001/b')],
          installedManifest,
        ).values(),
      ],
      [{ spec: 'amqplib@^2.4.3', installScript: false }],
    );
  });

  it('should fail for an optional peer the repository does not install', () => {
    assert.throws(
      () => optionalPeerSpecs([kafka], () => undefined),
      /@confluentinc\/kafka-javascript, an optional peer of @smartsoft001\/ddd-messaging-kafka, is not installed/,
    );
  });
});
