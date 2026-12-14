/**
 * What loading one built package says about it, in `verify:dist`.
 *
 * By default the check installs the built packages without their optional
 * peers. A package on `needsOptionalPeer` cannot load without its peer (the
 * client of a broker, which the project installs) and may fail for that peer
 * alone. Any other package has to load: if its main entry required an
 * optional peer, every project that leaves the peer out could not load it.
 * With `--with-optional-peers` the peers are installed and every package has
 * to load.
 *
 * Both lists fail the check when an entry allows something that no longer
 * happens, so they cannot quietly go stale.
 */

/** Whether `error` is Node failing to find `name` or a subpath of it. */
export function missingModule(error, name) {
  const specifier = error?.match(/Cannot find module '([^']+)'/)?.[1];

  return specifier === name || Boolean(specifier?.startsWith(`${name}/`));
}

/**
 * The verdict on loading the package `name`:
 *
 * - `ok`: it loads;
 * - `peer`: it fails only for the optional peer `needsOptionalPeer` names;
 * - `known`: it fails and `knownBroken` lists it;
 * - `fail`: it fails, and nothing allows it;
 * - `loads-without-peer`: it loads without the peer `needsOptionalPeer`
 *   names, so that entry is stale;
 * - `loads-while-known-broken`: it loads, so its `knownBroken` entry is
 *   stale.
 *
 * @param {object} load
 * @param {string} load.name the package
 * @param {string | null} load.error the first error line of loading it, or
 *   `null` when it loads
 * @param {boolean} load.withOptionalPeers whether this run installed the
 *   optional peers
 * @param {Map<string, string>} load.knownBroken packages known not to load,
 *   each with the issue that tracks it
 * @param {Map<string, string>} load.needsOptionalPeer packages that load only
 *   with an optional peer, each with that peer
 * @returns {{ verdict: string, peer?: string }}
 */
export function loadVerdict({
  name,
  error,
  withOptionalPeers,
  knownBroken,
  needsOptionalPeer,
}) {
  const peer = withOptionalPeers ? undefined : needsOptionalPeer.get(name);

  if (peer) {
    if (!error) return { verdict: 'loads-without-peer', peer };

    return missingModule(error, peer)
      ? { verdict: 'peer', peer }
      : { verdict: 'fail' };
  }

  if (knownBroken.has(name)) {
    return { verdict: error ? 'known' : 'loads-while-known-broken' };
  }

  return { verdict: error ? 'fail' : 'ok' };
}

/** The keys of `list` that are none of `packageNames`, sorted. */
export function notPackages(list, packageNames) {
  return [...list.keys()].filter((name) => !packageNames.includes(name)).sort();
}
