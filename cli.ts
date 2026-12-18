#!/usr/bin/env node
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { install } from './installer.js';

const help = [
  'pims [--project DIR] identity init | rotate NAME | recover NAME',
  'pims [--project DIR] release VERSION [NAME] [--api 1.0.0|2.0.0]',
  'pims [--project DIR] verify VERSION [BUNDLE_ROOT] [NAME]',
  'pims [--project DIR] exercise VERSION [BUNDLE_ROOT] [NAME]',
  'pims [--project DIR] fetch:aws VERSION [NAME]',
  'pims [--project DIR] publish:aws VERSION [NAME]',
  'pims types:install HOST_DIR DESTINATION PIN BUNDLE [PIN BUNDLE ...]',
  'pims types:verify HOST_DIR DESTINATION [EXPECTED_FINGERPRINT]'
].join('\n');

async function main(args: string[]) {
  if (args[0] === '--project') {
    if (!args[1]) throw new Error(help);
    process.chdir(args[1]);
    args = args.slice(2);
  }
  const [command, ...inputs] = args;
  if (!command || command === '--help' || command === '-h') return console.log(help);
  if (command === 'types:install' || command === 'types:verify') {
    const [root, destination, ...rest] = inputs;
    if (!root || !destination ||
        (command === 'types:install' ? !rest.length || rest.length % 2 !== 0 : rest.length > 1)) {
      throw new Error(help);
    }
    const url = pathToFileURL(resolve(root, 'host/types/tooling.js'));
    const host = await import(url.href);
    if (host.version !== 1) throw new Error('Expected host type tooling API 1.');
    if (command === 'types:verify') {
      console.log(JSON.stringify(await host.verifyInstallation(destination, rest[0]), null, 2));
      return;
    }
    const pairs: [string, string][] = [];
    for (let i = 0; i < rest.length; i += 2) pairs.push([rest[i]!, rest[i + 1]!]);
    const receipt = await install(destination, pairs, host.verifyCandidate);
    console.log(JSON.stringify(receipt, null, 2));
    return;
  }

  // Keep project-relative paths for the author and registry commands.
  process.argv.splice(2, Infinity, ...inputs);
  switch (command) {
    case 'identity': return import('./author/identity.js');
    case 'release': return import('./author/release.js');
    case 'verify':
    case 'exercise': {
      const { verify } = await import('./verifier/verify.js');
      return verify(command === 'exercise');
    }
    case 'fetch:aws': return import('./verifier/fetch.js');
    case 'publish:aws': return import('./author/publish.js');
    default: throw new Error(help);
  }
}

try {
  await main(process.argv.slice(2));
} catch (error) {
  console.error(error instanceof Error ? error.message : 'PIMS command failed.');
  process.exitCode = 1;
}
