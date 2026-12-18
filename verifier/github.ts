import { join } from 'node:path';
import { readExactPin } from '../installer.js';
import { assetLimits, saveBundle, versionArgument } from '../shared/files.js';
import { project } from '../shared/project.js';

const cdn = new Set(['https://release-assets.githubusercontent.com', 'https://objects.githubusercontent.com']);

async function download(url: string, limit: number) {
  const options = { redirect: 'manual', credentials: 'omit', signal: AbortSignal.timeout(30_000) } as const;
  let response = await fetch(url, options);
  if ([301, 302, 303, 307, 308].includes(response.status)) {
    await response.body?.cancel();
    const location = response.headers.get('location');
    const target = location && new URL(location, url);
    if (!target || !cdn.has(target.origin) || target.username || target.password) {
      throw new Error('Unexpected GitHub release redirect.');
    }
    response = await fetch(target, options);
  }
  if (response.status !== 200 || !response.body) {
    await response.body?.cancel();
    throw new Error('HTTP ' + response.status + ' downloading ' + url);
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > limit) throw new Error('Oversized release asset at ' + url);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size);
}

// Resolve the entire request against trusted local pins before contacting GitHub.
export async function fetchGitHub(specs: string[]): Promise<[string, string][]> {
  const { names, github } = project();
  if (typeof github !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9-]*\/[a-zA-Z0-9_][a-zA-Z0-9._-]*$/.test(github)) {
    throw new Error('Set "github" to the owner/repository in pims-types.json.');
  }
  const requests = Array.from(new Set(specs), spec => {
    const [name, requested, extra] = spec.split('@');
    if (!name || !requested || extra !== undefined) throw new Error('Expected NAME@VERSION, e.g. duration@2.0.0.');
    if (!names.includes(name)) throw new Error('Choose a package from pims-types.json.');
    const version = versionArgument(requested);
    const file = join('pins', name, version + '.json');
    const pin = readExactPin(file);
    if (pin.version !== version) throw new Error('Incorrect pin for ' + spec);
    return { name, version, file, pin };
  });
  const pairs: [string, string][] = [];
  for (const { name, version, file, pin } of requests) {
    const prefix = 'https://github.com/' + github + '/releases/download/v' + version + '/' + name + '-' + version;
    const bundle = {
      'manifest.json': await download(prefix + '.manifest.json', assetLimits['manifest.json']),
      'manifest.sig': await download(prefix + '.manifest.sig', assetLimits['manifest.sig']),
      'package.tgz': await download(prefix + '.tgz', assetLimits['package.tgz'])
    };
    saveBundle('downloads', name, pin, bundle);
    pairs.push([file, join('downloads', name, version)]);
  }
  return pairs;
}
