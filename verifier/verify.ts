import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { selectNames, readBundle, readPin, versionArgument } from '../shared/files.js';
import { verifyRelease } from '../shared/trust.js';
import { project } from '../shared/project.js';

export async function verify(runChecks: boolean) {
  const version = versionArgument();
  const root = process.argv[3] ?? 'releases';
  const verified = selectNames(process.argv[4]).map(name => {
    const pin = readPin(name, version);
    const bundle = readBundle(join(root, name, version));
    const api = verifyRelease(name, pin, bundle);
    return { name, archive: bundle['package.tgz'], pin, api };
  });

  if (!runChecks) {
    for (const { name, pin } of verified) console.log('Verified', name, version, pin.digest);
    return;
  }
  for (const { name, archive, pin, api } of verified) {
    const checks = api === '2.0.0' ? 'checks-v2.js' : 'checks.js';
    const { exercise } = await import(pathToFileURL(resolve('dist/test', checks)).href);
    const directory = mkdtempSync(join(tmpdir(), 'pims-verify-'));
    try {
      const read = (file: string) => execFileSync('tar', ['-xOf', '-', 'package/' + file], {
        input: archive, windowsHide: true
      });
      const metadata = JSON.parse(read('package.json').toString('utf8'));
      if (metadata.name !== '@' + project().scope + '/' + name || metadata.version !== version ||
          metadata.type !== 'module' || metadata.exports !== './index.js') {
        throw new Error('Unexpected archive metadata.');
      }
      writeFileSync(join(directory, 'package.json'), '{"type":"module"}');
      const files = execFileSync('tar', ['-tf', '-'], { input: archive, encoding: 'utf8', windowsHide: true })
        .split(/\r?\n/).filter(path => /^package\/[\w-]+\.js$/.test(path));
      for (const path of files) {
        const file = path.slice('package/'.length);
        writeFileSync(join(directory, file), read(file), { flag: 'wx' });
      }
      const module = await import(pathToFileURL(join(directory, 'index.js')).href);
      exercise(name, module.default);
      console.log('Verified and exercised', name, version, pin.digest);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  }
}
