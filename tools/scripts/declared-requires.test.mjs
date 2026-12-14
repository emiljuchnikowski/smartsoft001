import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { undeclaredRequires } from './lib/declared-requires.mjs';

const manifest = (fields = {}) => ({ name: '@smartsoft001/probe', ...fields });
const files = (...texts) =>
  texts.map((text, index) => ({ path: `src/file-${index}.js`, text }));

/**
 * A package that requires a module its manifest does not declare loads in
 * this repository, where the module is hoisted from another package, and
 * fails in a consumer's project, where nothing brought it. `tslib` did that
 * to `@smartsoft001/ddd-domain` before its first release: verify:dist could
 * not see it, because every tarball was installed into one tree.
 */
describe('undeclaredRequires: the built code requires only what its manifest declares', () => {
  it('should report tslib when the manifest does not declare it', () => {
    assert.deepEqual(
      undeclaredRequires(
        manifest(),
        files('const tslib_1 = require("tslib");'),
      ),
      ['tslib'],
    );
  });

  it('should accept tslib declared in dependencies', () => {
    assert.deepEqual(
      undeclaredRequires(
        manifest({ dependencies: { tslib: '^2.8.1' } }),
        files('const tslib_1 = require("tslib");'),
      ),
      [],
    );
  });

  it('should accept a module declared as a peer dependency', () => {
    assert.deepEqual(
      undeclaredRequires(
        manifest({ peerDependencies: { amqplib: '^2.4.3' } }),
        files('const amqplib_1 = require("amqplib");'),
      ),
      [],
    );
  });

  it('should ignore the built-in modules of Node and relative files', () => {
    assert.deepEqual(
      undeclaredRequires(
        manifest(),
        files(
          'require("node:crypto"); require("path"); require("./lib/x");',
          "require('../testing/broker');",
        ),
      ),
      [],
    );
  });

  it('should ignore the package requiring its own entry points', () => {
    assert.deepEqual(
      undeclaredRequires(
        manifest(),
        files('require("@smartsoft001/probe/testing");'),
      ),
      [],
    );
  });

  it('should check a subpath of a scoped package by the package name', () => {
    assert.deepEqual(
      undeclaredRequires(manifest(), files("require('@scope/pkg/sub');")),
      ['@scope/pkg'],
    );
    assert.deepEqual(
      undeclaredRequires(
        manifest({ dependencies: { '@scope/pkg': '1.0.0' } }),
        files("require('@scope/pkg/sub');"),
      ),
      [],
    );
  });

  it('should name each missing module once, in order, across files', () => {
    assert.deepEqual(
      undeclaredRequires(
        manifest(),
        files(
          'require("tslib"); require("rxjs/operators");',
          'require("tslib");',
        ),
      ),
      ['rxjs', 'tslib'],
    );
  });
});
