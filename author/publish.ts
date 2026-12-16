import { join, resolve } from 'node:path';
import { assets, selectNames, readBundle, readPin, versionArgument } from '../shared/files.js';
import { codeArtifact, describe, listing, missingAssets } from '../shared/registry.js';
import { sha256, verifyRelease } from '../shared/trust.js';

const version = versionArgument();
const plans = selectNames(process.argv[3]).map(name => {
  const directory = join('releases', name, version);
  const bundle = readBundle(directory);
  verifyRelease(name, readPin(name, version), bundle);
  const remote = describe(name, version);
  if (remote && !['Published', 'Unfinished'].includes(remote.status)) {
    throw new Error(name + ' has status ' + remote.status + '. Refusing to modify it.');
  }
  const missing = remote ? missingAssets(listing(name, version).assets, bundle) : assets;
  if (remote?.status === 'Published' && missing.length) {
    throw new Error(name + ' is already published with a different asset set.');
  }
  return { name, directory, bundle, missing, published: remote?.status === 'Published' };
});

for (const { name, directory, bundle, missing, published } of plans) {
  if (published) {
    console.log('Already published and identical', name, version);
    continue;
  }
  for (const asset of missing) {
    codeArtifact(name, 'publish-package-version', [
      '--package-version', version, '--asset-name', asset,
      '--asset-content', resolve(directory, asset),
      '--asset-sha256', sha256(bundle[asset]).slice(7), '--unfinished'
    ]);
  }
  const staged = listing(name, version);
  if (missingAssets(staged.assets, bundle).length) throw new Error('Incomplete upload for ' + name);
  const result = codeArtifact<{ successfulVersions: Record<string, { status: string }> }>(
    name, 'update-package-versions-status', [
      '--versions', version, '--version-revisions', JSON.stringify({ [version]: staged.versionRevision }),
      '--expected-status', 'Unfinished', '--target-status', 'Published'
    ]
  );
  if (result.successfulVersions[version]?.status !== 'Published') {
    throw new Error('Could not finalize ' + name + '. Recheck remote state before retrying.');
  }
  console.log('Published', name, version);
}
