import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import test from 'node:test';
import { createIdentity, rotate, signRelease } from '../author/crypto.js';
import { assets } from '../shared/files.js';
import { missingAssets } from '../shared/registry.js';
import { authority, encode, sha256, verifyRelease } from '../shared/trust.js';

const newKey = () => generateKeyPairSync('ed25519').privateKey;
const signing = newKey();
const recovery = newKey();
const identity = createIdentity(signing, recovery);
const archive = Buffer.from('test archive');
const { pin, bundle } = signRelease('duration', '2.0.0', archive, identity, signing);

test('only the API 2 contract is accepted, independently of package version', () => {
  const next = signRelease('duration', '2.1.0', archive, identity, signing);
  verifyRelease('duration', next.pin, next.bundle);
  const manifest = JSON.parse(next.bundle['manifest.json'].toString('utf8'));
  assert.equal(manifest.apiVersion, '2.0.0');
  for (const apiVersion of ['1.0.0', '3.0.0']) {
    const bytes = encode({ ...manifest, apiVersion });
    const altered = { ...next.bundle, 'manifest.json': bytes, 'manifest.sig': sign(null, bytes, signing) };
    assert.throws(() => verifyRelease('duration', { ...next.pin, manifestDigest: sha256(bytes) }, altered), /contract/);
  }
});

test('an independently pinned release survives redistribution and detects substituted bytes', () => {
  verifyRelease('duration', pin, bundle);
  assert.throws(() => verifyRelease('duration', pin, {
    ...bundle, 'package.tgz': Buffer.from('modified')
  }), /Archive digest/);
  assert.throws(() => verifyRelease('duration', pin, {
    ...bundle, 'manifest.json': Buffer.from('{}')
  }), /Manifest differs/);
  assert.throws(() => verifyRelease('duration', pin, {
    ...bundle, 'manifest.sig': Buffer.alloc(64)
  }), /release signature/);
  assert.throws(() => verifyRelease('tag-set', pin, bundle), /Unexpected package/);
  assert.throws(() => verifyRelease('duration', { ...pin, version: '1.1.0' }, bundle), /version/);
  const replacement = signRelease('duration', '2.0.0', Buffer.from('new'), identity, signing);
  assert.throws(() => verifyRelease('duration', pin, replacement.bundle), /Manifest differs/);
});

test('a copied name or ID does not grant release authority', () => {
  const stranger = newKey();
  const other = createIdentity(stranger, newKey());
  assert.notEqual(authority(createIdentity(signing, recovery)).id, pin.id);
  assert.throws(() => signRelease('duration', '2.0.0', archive, identity, stranger), /Wrong signing key/);
  const manifest = JSON.parse(bundle['manifest.json'].toString());
  manifest.identity = other;
  const bytes = encode(manifest);
  const forged = { 'manifest.json': bytes, 'manifest.sig': sign(null, bytes, stranger), 'package.tgz': archive };
  assert.throws(() => verifyRelease('duration', { ...pin, manifestDigest: sha256(bytes) }, forged),
    /identity mismatch/);
  assert.throws(() => verifyRelease('duration', pin, {
    ...bundle, 'manifest.sig': sign(null, bundle['manifest.json'], stranger)
  }), /release signature/);
});

test('signed rotations and recovery retain the original ID and protect the complete chain', () => {
  const second = newKey();
  const third = newKey();
  const changed = rotate(identity, signing, second, false);
  const restored = rotate(changed, recovery, third, true);
  const next = signRelease('duration', '2.0.0', archive, restored, third);
  assert.equal(next.pin.id, pin.id);
  verifyRelease('duration', next.pin, next.bundle);
  verifyRelease('duration', pin, bundle);
  assert.throws(() => rotate(changed, signing, third, false), /identity signature/);
  assert.throws(() => rotate(changed, second, third, true), /identity signature/);
  assert.throws(() => authority({ ...restored, rotations: restored.rotations.slice(1) }), /Broken key/);
  assert.throws(() => authority({ ...restored, rotations: [...restored.rotations].reverse() }), /Broken key/);
  const changedOrigin = structuredClone(restored);
  changedOrigin.genesis.record.nonce = '0'.repeat(64);
  assert.throws(() => authority(changedOrigin), /identity signature/);
});

test('publishing resumes only matching unfinished assets and rejects extra files', () => {
  const remote = assets.map(name => ({ name, hashes: { 'SHA-256': sha256(bundle[name]).slice(7) } }));
  assert.deepEqual(missingAssets(remote, bundle), []);
  assert.deepEqual(missingAssets(remote.slice(0, 1), bundle), ['manifest.json', 'manifest.sig']);
  assert.throws(() => missingAssets([{ name: 'manifest.json', hashes: {} }], bundle));
  assert.throws(() => missingAssets([{ name: 'extra.js', hashes: {} }], bundle));
});
