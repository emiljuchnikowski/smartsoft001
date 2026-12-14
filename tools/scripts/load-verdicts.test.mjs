import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  loadVerdict,
  missingModule,
  notPackages,
} from './lib/load-verdicts.mjs';

const KAFKA = '@smartsoft001/ddd-messaging-kafka';
const KAFKA_CLIENT = '@confluentinc/kafka-javascript';
const MONGO = '@smartsoft001/ddd-messaging-mongo';

const needsOptionalPeer = new Map([[KAFKA, KAFKA_CLIENT]]);
const knownBroken = new Map([['@smartsoft001/legacy', 'FRA-1']]);

const notFound = (name) => `Error: Cannot find module '${name}'`;

const verdict = (name, error, { withOptionalPeers = false } = {}) =>
  loadVerdict({
    name,
    error,
    withOptionalPeers,
    knownBroken,
    needsOptionalPeer,
  });

/**
 * `verify:dist` installs the built packages without their optional peers by
 * default. The broker packages cannot load without the client of their
 * broker, which the project installs, and they may fail for that client
 * alone. Any other package has to load: an optional peer its main entry
 * required would break every project that leaves the peer out.
 */
describe('loadVerdict: what loading one built package says about it', () => {
  it('should pass a package that loads', () => {
    assert.deepEqual(verdict(MONGO, null), { verdict: 'ok' });
  });

  it('should fail a package that does not load', () => {
    assert.deepEqual(verdict(MONGO, 'SyntaxError: Unexpected token'), {
      verdict: 'fail',
    });
  });

  it('should accept a listed package that fails only for its optional peer', () => {
    assert.deepEqual(verdict(KAFKA, notFound(KAFKA_CLIENT)), {
      verdict: 'peer',
      peer: KAFKA_CLIENT,
    });
  });

  it('should accept a listed package that fails for a subpath of its optional peer', () => {
    assert.deepEqual(verdict(KAFKA, notFound(`${KAFKA_CLIENT}/lib/kafkajs`)), {
      verdict: 'peer',
      peer: KAFKA_CLIENT,
    });
  });

  it('should fail a package that is not listed and fails for an optional peer', () => {
    assert.deepEqual(verdict(MONGO, notFound('mongodb-memory-server-core')), {
      verdict: 'fail',
    });
  });

  it('should fail a listed package that fails for another module', () => {
    assert.deepEqual(verdict(KAFKA, notFound('amqplib')), { verdict: 'fail' });
  });

  it('should fail a listed package that loads without its optional peer, so the list cannot go stale', () => {
    assert.deepEqual(verdict(KAFKA, null), {
      verdict: 'loads-without-peer',
      peer: KAFKA_CLIENT,
    });
  });

  it('should hold a listed package to a full load once the optional peers are installed', () => {
    assert.deepEqual(
      verdict(KAFKA, notFound(KAFKA_CLIENT), { withOptionalPeers: true }),
      { verdict: 'fail' },
    );
    assert.deepEqual(verdict(KAFKA, null, { withOptionalPeers: true }), {
      verdict: 'ok',
    });
  });

  it('should accept a known broken package that fails', () => {
    assert.deepEqual(verdict('@smartsoft001/legacy', 'Error: boom'), {
      verdict: 'known',
    });
  });

  it('should fail a known broken package that loads, so the list cannot go stale', () => {
    assert.deepEqual(verdict('@smartsoft001/legacy', null), {
      verdict: 'loads-while-known-broken',
    });
  });
});

describe('missingModule: Node failing to find one module', () => {
  it('should match the module and its subpaths', () => {
    assert.equal(missingModule(notFound('amqplib'), 'amqplib'), true);
    assert.equal(
      missingModule(notFound('amqplib/channel_api'), 'amqplib'),
      true,
    );
  });

  it('should not match another module whose name starts the same way', () => {
    assert.equal(missingModule(notFound('amqplib-plus'), 'amqplib'), false);
  });

  it('should not match an error that is not a missing module', () => {
    assert.equal(missingModule('TypeError: x is not a function', 'x'), false);
    assert.equal(missingModule(null, 'amqplib'), false);
  });
});

describe('notPackages: entries of a list that name no built package', () => {
  it('should name the entries that are not packages any more', () => {
    assert.deepEqual(
      notPackages(
        new Map([
          [KAFKA, KAFKA_CLIENT],
          ['@smartsoft001/gone', 'x'],
        ]),
        [KAFKA, MONGO],
      ),
      ['@smartsoft001/gone'],
    );
  });
});
