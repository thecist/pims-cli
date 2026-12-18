import { project } from '../shared/project.js';
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { authority, type Identity } from '../shared/trust.js';
import { selectNames, saveBundle, versionArgument, type Name } from '../shared/files.js';
import { signRelease } from './crypto.js';
import { loadKey } from './keys.js';

function pack(name: Name, version: string, api: string): Buffer {
  const npm = process.env.npm_execpath;
  if (!npm) throw new Error('Run via npm run pims -- release.');
  const directory = mkdtempSync(join(tmpdir(), 'pims-pack-'));
  try {
    const metadata = {
      name: '@' + project().scope + '/' + name, version, type: 'module', private: true,
      exports: './index.js', types: './index.d.ts'
    };
    writeFileSync(join(directory, 'package.json'), JSON.stringify(metadata, null, 2) + '\n');
    if (api === '2.0.0') {
      const folder = join('dist', 'api2', name);
      const files = readdirSync(folder, { withFileTypes: true });
      for (const entry of files) {
        if (!entry.isFile() || !/^[\w-]+\.(js|d\.ts)$/.test(entry.name)) throw Error('Unexpected API 2 file.');
        copyFileSync(join(folder, entry.name), join(directory, entry.name));
      }
      if (!['index.js', 'index.d.ts'].every(file => existsSync(join(directory, file)))) {
        throw Error('Missing API 2 entry point or declarations.');
      }
    } else for (const ext of ['.js', '.d.ts']) {
      copyFileSync(join('dist', 'types', name + ext), join(directory, 'index' + ext));
      copyFileSync(join('dist', 'types', 'contract' + ext), join(directory, 'contract' + ext));
    }
    const output = execFileSync(process.execPath, [npm, 'pack', '--offline', '--ignore-scripts', '--json'], {
      cwd: directory, encoding: 'utf8', windowsHide: true
    });
    return readFileSync(join(directory, JSON.parse(output)[0].filename));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

const version = versionArgument();
const args = process.argv.slice(3);
const api = args.at(-2) === '--api' ? args.splice(-2)[1] : '1.0.0';
if ((api !== '1.0.0' && api !== '2.0.0') || args.length > 1) throw Error('Expected [NAME] [--api 1.0.0|2.0.0].');
for (const name of selectNames(args[0])) {
  const identity: Identity = JSON.parse(readFileSync(join('identities', name + '.json'), 'utf8'));
  const key = loadKey(authority(identity).current);
  const { pin, bundle } = signRelease(name, version, pack(name, version, api), identity, key, api);
  mkdirSync(join('pins', name), { recursive: true });
  const lock = join('pins', name, version + '.json');
  const encoded = JSON.stringify(pin, null, 2) + '\n';
  if (existsSync(lock)) {
    if (readFileSync(lock, 'utf8').replaceAll('\r\n', '\n') !== encoded) {
      throw new Error('This version is already pinned. Use a new version for changed releases.');
    }
  } else {
    writeFileSync(lock, encoded, { flag: 'wx' });
  }
  saveBundle('releases', name, pin, bundle);
  console.log('Signed', name, pin.version, pin.digest);
}
