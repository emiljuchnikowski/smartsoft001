/**
 * The modules a built package requires without declaring them.
 *
 * In this repository every package resolves every other dependency, because
 * they are all hoisted into one `node_modules`, and `verify:dist` installs all
 * the tarballs into one tree as well. So a package whose built code requires a
 * module its manifest does not declare loads in every check here, and fails in
 * a consumer's project, where nothing else brought that module.
 * `@smartsoft001/ddd-domain` went that way with `tslib`, which the compiler
 * adds under `importHelpers`, until a review caught it before its first
 * release. Reading the requires of the built code against the manifest
 * catches it without installing anything.
 *
 * It reads only literal `require("…")` calls in the `.js` files it is given,
 * which is what a CommonJS build emits: the `import` statements and
 * `import()` calls of an ES module build, such as the Angular libraries, are
 * not read, and a module listed only in `optionalDependencies` does not count
 * as declared.
 */
import { builtinModules } from 'node:module';

// Only literal specifiers: a computed `require(name)` decides at run time.
const REQUIRE = /\brequire\(\s*(['"])([^'"\n]+)\1\s*\)/g;

/** `@scope/pkg/sub` → `@scope/pkg`, `pkg/sub` → `pkg`. */
function packageOf(specifier) {
  const parts = specifier.split('/');

  return specifier.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
}

function isBuiltin(specifier) {
  return (
    specifier.startsWith('node:') ||
    builtinModules.includes(packageOf(specifier))
  );
}

/**
 * The packages that `require("…")` calls in `files` name, but that are in
 * neither `dependencies` nor `peerDependencies` of `manifest`, sorted. Node's
 * built-in modules, relative files and the package itself are skipped.
 *
 * @param {{ name: string, dependencies?: object, peerDependencies?: object }} manifest
 * @param {{ path: string, text: string }[]} files the built JavaScript
 * @returns {string[]}
 */
export function undeclaredRequires(manifest, files) {
  const declared = new Set([
    ...Object.keys(manifest.dependencies ?? {}),
    ...Object.keys(manifest.peerDependencies ?? {}),
  ]);
  const missing = new Set();

  for (const { text } of files) {
    for (const [, , specifier] of text.matchAll(REQUIRE)) {
      if (specifier.startsWith('.') || specifier.startsWith('/')) continue;
      if (isBuiltin(specifier)) continue;

      const name = packageOf(specifier);

      if (name !== manifest.name && !declared.has(name)) missing.add(name);
    }
  }

  return [...missing].sort();
}
