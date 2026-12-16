import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assets, selectNames, readBundle, readPin, saveBundle, versionArgument } from '../shared/files.js';
import { codeArtifact, describe } from '../shared/registry.js';

const version = versionArgument();
for (const name of selectNames(process.argv[3])) {
  const pin = readPin(name, version);
  const remote = describe(name, version);
  if (remote?.status !== 'Published') throw new Error(name + ' is unavailable for this version.');
  const directory = mkdtempSync(join(tmpdir(), 'pims-download-'));
  try {
    for (const asset of assets) {
      codeArtifact(name, 'get-package-version-asset', [
        '--package-version', version, '--package-version-revision', remote.revision,
        '--asset', asset, join(directory, asset)
      ]);
    }
    const bundle = readBundle(directory);
    saveBundle('downloads', name, pin, bundle);
    console.log('Fetched and verified', name, version, pin.digest);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
