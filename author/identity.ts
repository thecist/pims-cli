import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { authority, type Identity } from '../shared/trust.js';
import { project } from '../shared/project.js';
import { createIdentity, rotate } from './crypto.js';
import { keyPath, loadKey, newKey } from './keys.js';

const { names } = project();
const [action, target] = process.argv.slice(2);
if (!action || !['init', 'rotate', 'recover'].includes(action) ||
    (action !== 'init' && !names.some(name => name === target))) {
  throw new Error('Use init, rotate <name> or recover <name>.');
}

mkdirSync('identities', { recursive: true });
for (const name of names) {
  const file = join('identities', name + '.json');
  if (action === 'init') {
    if (!existsSync(file)) {
      const identity = createIdentity(newKey(), newKey());
      writeFileSync(file, JSON.stringify(identity, null, 2) + '\n', { flag: 'wx' });
    }
  } else {
    if (name !== target) continue;
    const identity: Identity = JSON.parse(readFileSync(file, 'utf8'));
    const { current, recovery } = authority(identity);
    const key = loadKey(action === 'recover' ? recovery : current);
    const updated = rotate(identity, key, newKey(), action === 'recover');
    writeFileSync(file + '.new', JSON.stringify(updated, null, 2) + '\n', { flag: 'wx' });
    renameSync(file + '.new', file);
  }
  const { id, current, recovery } = authority(JSON.parse(readFileSync(file, 'utf8')));
  console.log(name, id);
  console.log('Signing key', keyPath(current));
  console.log('Recovery key', keyPath(recovery));
}
