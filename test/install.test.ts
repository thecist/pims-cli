
import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createIdentity, signRelease } from '../author/crypto.js';
import { install } from '../installer.js';
import { encode } from '../shared/trust.js';

function fixture(t: { after(callback: () => void): void }) {
  const dir = mkdtempSync(join(tmpdir(), 'pims-cli-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const key = () => generateKeyPairSync('ed25519').privateKey;
  const signer = key();
  const identity = createIdentity(signer, key());
  function pair(version: string, contents = version): [string, string] {
    const source = mkdtempSync(join(dir, 'release-'));
    const { pin, bundle } = signRelease('fixture', version, Buffer.from(contents), identity, signer);
    for (const [asset, bytes] of Object.entries(bundle)) writeFileSync(join(source, asset), bytes);
    const file = join(source, 'pin.json');
    writeFileSync(file, encode(pin));
    return [file, source];
  }
  return { dir, pair };
}

const lock = (dir: string) => join(dir, 'types.lock.json');
const preflight = async (dir: string) => readFileSync(lock(dir) + '.pending', 'utf8');

test('install is independent of order and preserves previously pinned versions', async t => {
  const { dir, pair } = fixture(t);
  const a = pair('2.0.0'), b = pair('2.1.0');
  const other = join(dir, 'replacement');
  await install(dir, [a], preflight);
  const first = await install(dir, [a, b], preflight);
  assert.equal(first, await install(other, [b, a], preflight));
  assert.equal(JSON.parse(first).packages.length, 2);
  await assert.rejects(install(dir, [pair('2.0.0', 'replacement')], preflight), /Cannot replace/);
  assert.equal(readFileSync(lock(dir), 'utf8'), first);
});

test('rejected candidates and tampered inputs preserve the active lock', async t => {
  const { dir, pair } = fixture(t);
  const first = await install(dir, [pair('2.0.0')], preflight);
  const newer = pair('2.1.0');
  await assert.rejects(install(dir, [newer], async () => {
    assert.equal(readFileSync(lock(dir), 'utf8'), first);
    throw new Error('Host declined the candidate');
  }), /Host declined/);
  assert(!existsSync(lock(dir) + '.pending'));
  writeFileSync(join(newer[1], 'package.tgz'), 'changed');
  await assert.rejects(install(dir, [newer], preflight), /digest/);
  assert.equal(readFileSync(lock(dir), 'utf8'), first);
  assert(!existsSync(lock(dir) + '.pending'));
});

test('malformed paths fail and a competing writer keeps its own pending lock', async t => {
  const { dir, pair } = fixture(t);
  const a = pair('2.0.0');
  writeFileSync(a[0], JSON.stringify({ manifestDigest: '../escape' }));
  await assert.rejects(install(dir, [a], preflight), /exact release pin/);
  writeFileSync(lock(dir) + '.pending', 'busy');
  await assert.rejects(install(dir, [a], preflight), /EEXIST/);
  assert.equal(readFileSync(lock(dir) + '.pending', 'utf8'), 'busy');
  assert(!existsSync(lock(dir)));
});
