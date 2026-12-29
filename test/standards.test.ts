import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, verify } from 'node:crypto';
import { compileStandards, selectStandards } from '../author/standards.js';
import { encode, sha256 } from '../shared/trust.js';

const text = 'pims.text.splice@1';
const op = { id: text, behavior: 'Insert text.', inputSchema: {}, cases: [] };
const publisher = () => generateKeyPairSync('ed25519');

test('INPUT-05/06/07 direct imports keep the original signature and lock only selected operations', () => {
  const original = publisher();
  const foreign = publisher();
  const source = { standards: [text, 'pims.text.delete@1'],
    operations: [op,{...op,id:'pims.text.delete@1'}], groups: [] };
  const first = compileStandards(source, original.privateKey);
  assert.throws(()=>compileStandards({...source,operations:[
    {...op,cases:[{settings:{}}]},source.operations[1]!
  ]},original.privateKey),/settings/i);
  const def = first.definitions.find(d => d.record.id === text)!;
  const id = 'example.markdown.edit@1';
  const second = compileStandards({ standards: [id], operations: [],
    groups: [{id, behavior:'Edit the source.',members:[text]}] }, foreign.privateKey, [first]);
  assert.equal(second.definitions.length, 2);
  assert.deepEqual(second.definitions.find(d => d.record.id === text), def);
  assert.ok(verify(null, encode(def.record), original.publicKey, Buffer.from(def.signature,'base64')));
  const group = second.definitions.find(d => d.record.id === id)!;
  assert.ok(verify(null, encode(group.record), foreign.publicKey, Buffer.from(group.signature,'base64')));
  assert.deepEqual(group.record.members, [{id:text,digest:sha256(encode(def))}]);
  assert.deepEqual(selectStandards([text], [second, first]).definitions, [def]);
  assert.throws(() => selectStandards([text], [first, compileStandards(source, foreign.privateKey)]), /Conflicting/);
  assert.throws(() => selectStandards(['pims.text.splice@2'], [second]), /Missing/);
  assert.throws(() => compileStandards({standards:['example.edit@1'], operations:[],
    groups:[{id:'example.edit@1', behavior:'Edit.',members:[id]}]},foreign.privateKey,[second]), /direct/);
});
