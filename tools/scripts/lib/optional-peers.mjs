/**
 * The optional peer dependencies of the built packages (the clients of the
 * brokers, among others), as the install specs `verify:dist
 * --with-optional-peers` gives npm in its probe.
 *
 * The probe runs the install scripts of these peers, the Kafka client's
 * native binding among them. A peer with an install script is pinned to the
 * version the lockfile installs here: the reviewed one, not the newest release
 * in the range, which would run unreviewed in CI and could turn unrelated pull
 * requests red. A peer without one keeps its range, so npm resolves it with
 * the rest of the tree: Angular packages, for one, require the same version
 * of each other, and pinning one of them alone breaks the install.
 */

const INSTALL_SCRIPTS = ['preinstall', 'install', 'postinstall'];

/**
 * One spec per optional peer of `manifests`, in the order the manifests name
 * them.
 *
 * @param {{ name: string, peerDependencies?: object, peerDependenciesMeta?: object }[]} manifests
 * @param {(name: string) => { version: string, scripts?: object } | undefined} installedManifest
 *   the manifest of a package as this repository installs it, or `undefined`
 * @returns {Map<string, { spec: string, installScript: boolean }>}
 */
export function optionalPeerSpecs(manifests, installedManifest) {
  const specs = new Map();

  for (const manifest of manifests) {
    for (const [name, meta] of Object.entries(
      manifest.peerDependenciesMeta ?? {},
    )) {
      if (!meta?.optional || specs.has(name)) continue;

      const installed = installedManifest(name);

      if (!installed) {
        throw new Error(
          `${name}, an optional peer of ${manifest.name}, is not installed ` +
            'in this repository: add it to the root devDependencies, so the ' +
            'lockfile pins the version the checks install.',
        );
      }

      const installScript = INSTALL_SCRIPTS.some(
        (script) => installed.scripts?.[script],
      );
      const range = manifest.peerDependencies?.[name];

      specs.set(name, {
        spec: installScript
          ? `${name}@${installed.version}`
          : range
            ? `${name}@${range}`
            : name,
        installScript,
      });
    }
  }

  return specs;
}
