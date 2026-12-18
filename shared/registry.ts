import { project } from './project.js';
import { spawnSync } from 'node:child_process';
import { sha256, type Bundle } from './trust.js';
import { assets, type Name } from './files.js';

export type Asset = { name: string; hashes: Record<string, string> };
type Listing = { assets: Asset[]; versionRevision: string };
type Description = { packageVersion: { status: string; revision: string } };
type AssetName = typeof assets[number];

export function codeArtifact<Result>(name: Name, action: string, args: string[]): Result {
  const registry = project().registry;
  const fields = ['profile', 'region', 'domain', 'repository', 'namespace'] as const;
  if (!registry || !fields.every(k => typeof registry[k] === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(registry[k]))) {
    throw new Error('Configure the registry in pims-types.json.');
  }
  const result = spawnSync('aws', [
    'codeartifact', action, '--profile', registry.profile, '--region', registry.region,
    '--domain', registry.domain, '--repository', registry.repository, '--format', 'generic',
    '--namespace', registry.namespace, '--package', name, '--no-cli-pager', '--output', 'json', ...args
  ], { encoding: 'utf8', windowsHide: true });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    if (action === 'describe-package-version' && result.stderr.includes('ResourceNotFoundException')) {
      throw new MissingRelease(name);
    }
    throw new Error(action + ' failed: ' + result.stderr.trim());
  }
  return JSON.parse(result.stdout);
}

class MissingRelease extends Error {}

export function describe(name: Name, version: string) {
  try {
    return codeArtifact<Description>(name, 'describe-package-version', [
      '--package-version', version
    ]).packageVersion;
  } catch (error) {
    if (error instanceof MissingRelease) return undefined;
    throw error;
  }
}

export function listing(name: Name, version: string) {
  return codeArtifact<Listing>(name, 'list-package-version-assets', ['--package-version', version]);
}

export function missingAssets(remote: Asset[], local: Bundle): AssetName[] {
  const missing = new Set<AssetName>(assets);
  for (const asset of remote) {
    const name = asset.name as AssetName;
    if (!missing.delete(name) || sha256(local[name]) !== 'sha256:' + asset.hashes['SHA-256']) {
      throw new Error('Unexpected or conflicting remote asset: ' + name);
    }
  }
  return [...missing];
}
