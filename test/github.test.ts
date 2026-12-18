import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createIdentity, signRelease } from '../author/crypto.js';
import { encode } from '../shared/trust.js';

function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'pims-github-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const write = (path: string, bytes: string | Buffer) => writeFileSync(join(dir, path), bytes);
  const read = (path: string) => readFileSync(join(dir, path), 'utf8');
  const config = { github: 'fixture/types', scope: 'fixture', names: ['duration', 'tag-set'] };
  write('pims-types.json', JSON.stringify(config));
  mkdirSync(join(dir, 'host/types'), { recursive: true });
  write('package.json', '{"type":"module"}');
  write('host/types/tooling.js', `
    import { readFileSync } from 'node:fs';
    export const version = 1;
    export async function verifyCandidate(dir) {
      return JSON.parse(readFileSync(dir + '/types.lock.json.pending', 'utf8'));
    }
  `);
  mkdirSync(join(dir, 'remote'));
  for (const name of config.names) {
    const key = () => generateKeyPairSync('ed25519').privateKey;
    const signer = key();
    const { pin, bundle } = signRelease(name, '2.0.0', Buffer.from(name), createIdentity(signer, key()), signer);
    mkdirSync(join(dir, 'pins', name), { recursive: true });
    write('pins/' + name + '/2.0.0.json', encode(pin));
    write('remote/' + name + '-2.0.0.tgz', bundle['package.tgz']);
    for (const file of ['manifest.json', 'manifest.sig'] as const) {
      write('remote/' + name + '-2.0.0.' + file, bundle[file]);
    }
  }
  const run = (...args: string[]) => spawnSync(process.execPath, [
    '--import', new URL('./github-stub.js', import.meta.url).href,
    fileURLToPath(new URL('../cli.js', import.meta.url)), '--project', dir, ...args
  ], { encoding: 'utf8', env: { SystemRoot: process.env.SystemRoot } });
  return { dir, read, write, run, config };
}

const lock = '.pims/types/types.lock.json';

test('public install verifies exact local pins and passes the full batch to the host without AWS', t => {
  const { run, read } = fixture(t);
  const result = run('install', '.', 'duration@2.0.0', 'tag-set@2.0.0');
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), JSON.parse(read(lock)));
  assert.equal(JSON.parse(read(lock)).packages.length, 2);
  const again = run('install', '.', 'tag-set@2.0.0');
  assert.equal(again.status, 0, again.stderr);
  assert.equal(again.stdout, result.stdout);
});

test('fetch:github supports one name or the full collection without activating an installation', t => {
  const { run, read, dir } = fixture(t);
  const one = run('fetch:github', '2.0.0', 'tag-set');
  assert.equal(one.status, 0, one.stderr);
  assert.equal(read('downloads/tag-set/2.0.0/package.tgz'), 'tag-set');
  assert(!existsSync(join(dir, 'downloads/duration')));
  const both = run('fetch:github', '2.0.0');
  assert.equal(both.status, 0, both.stderr);
  assert.equal(read('downloads/duration/2.0.0/package.tgz'), 'duration');
  assert(!existsSync(join(dir, lock)));
});

test('a substituted asset in a batch cannot change the lock or become a verified download', t => {
  const { run, read, write, dir } = fixture(t);
  const first = run('install', '.', 'duration@2.0.0');
  assert.equal(first.status, 0, first.stderr);
  const before = read(lock);
  write('remote/tag-set-2.0.0.tgz', 'changed');
  const bad = run('install', '.', 'duration@2.0.0', 'tag-set@2.0.0');
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /Archive digest/);
  assert.equal(read(lock), before);
  assert(!existsSync(join(dir, lock + '.pending')));
  assert(!existsSync(join(dir, 'downloads/tag-set')));
});

test('invalid specs, missing pins and unsafe repository paths fail before any download', t => {
  const { run, dir, write, config } = fixture(t);
  for (const spec of ['tag-set@latest', 'duration', '../duration@2.0.0', 'other@2.0.0', 'duration@2.0.1']) {
    const failed = run('install', '.', 'duration@2.0.0', spec);
    assert.equal(failed.status, 1, spec);
    assert.match(failed.stderr, /NAME@VERSION|package from|pin|exact release/i);
  }
  write('pims-types.json', JSON.stringify({ ...config, github: 'fixture/../other' }));
  assert.match(run('fetch:github', '2.0.0').stderr, /repository/i);
  assert(!existsSync(join(dir, 'downloads')));
  assert(!existsSync(join(dir, lock)));
});

test('HTTP failures, excess streamed bytes and untrusted redirects fail closed', t => {
  const { dir, run, write } = fixture(t);
  const fetchOne = () => run('fetch:github', '2.0.0', 'duration');
  rmSync(join(dir, 'remote/duration-2.0.0.manifest.sig'));
  assert.match(fetchOne().stderr, /404/);
  write('remote/duration-2.0.0.manifest.sig', Buffer.alloc(65));
  assert.match(fetchOne().stderr, /oversized/i);
  write('redirect', 'untrusted');
  assert.match(fetchOne().stderr, /redirect/i);
  assert(!existsSync(join(dir, 'downloads')));
});

test('the collection may omit AWS settings and a modified cache is never silently reused', t => {
  const { dir, run, read, write } = fixture(t);
  const aws = run('fetch:aws', '2.0.0', 'duration');
  assert.equal(aws.status, 1);
  assert.match(aws.stderr, /Configure the registry/);
  const result = run('fetch:github', '2.0.0', 'duration');
  assert.equal(result.status, 0, result.stderr);
  const path = 'downloads/duration/2.0.0/package.tgz';
  write(path, 'tampered');
  const rejected = run('install', '.', 'duration@2.0.0');
  assert.equal(rejected.status, 1);
  assert.match(rejected.stderr, /Archive digest/);
  assert.equal(read(path), 'tampered');
  assert(!existsSync(join(dir, lock)));
});
