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
    verifyRelease(name, pin, bundle);
    return { name, archive: bundle['package.tgz'], pin };
  });

  if (!runChecks) {
    for (const { name, pin } of verified) console.log('Verified', name, version, pin.digest);
    return;
  }
  const { exercise } = await import(pathToFileURL(resolve('dist/test/checks.js')).href);
  for (const { name, archive, pin } of verified) {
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
      for (const file of ['index.js', 'contract.js']) writeFileSync(join(directory, file), read(file));
      const module = await import(pathToFileURL(join(directory, 'index.js')).href);
      exercise(name, module.default);
      console.log('Verified and exercised', name, version, pin.digest);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  }
}
