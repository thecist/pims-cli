
import {
  existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, unlinkSync, writeFileSync
} from 'node:fs';
import { join } from 'node:path';
import { assetLimits, assets } from './shared/files.js';
import { encode, type Bundle, type Pin, verifyRelease } from './shared/trust.js';

const format = 'pims.types.v1';
const key = (pin: Pin) => pin.id + '@' + pin.version;

function read(path: string, limit: number) {
  const info = lstatSync(path);
  if (!info.isFile() || info.size > limit) throw new Error('Invalid or oversized package file.');
  const bytes = readFileSync(path);
  if (bytes.length > limit) throw new Error('Oversized package file.');
  return bytes;
}

function pinFrom(input: Pin): Pin {
  if (!input || Object.keys(input).sort().join() !== 'digest,id,manifestDigest,version' ||
      ![input.id, input.digest, input.manifestDigest].every(x => typeof x === 'string' && /^sha256:[0-9a-f]{64}$/.test(x)) ||
      typeof input.version !== 'string' || !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(input.version)) {
    throw new Error('Expected an exact release pin.');
  }
  return input;
}

export function readExactPin(file: string) {
  return pinFrom(JSON.parse(read(file, 4096).toString('utf8')));
}

function checkedBundle(pin: Pin, source: string): Bundle {
  const bundle = {
    'manifest.json': read(join(source, 'manifest.json'), assetLimits['manifest.json']),
    'manifest.sig': read(join(source, 'manifest.sig'), assetLimits['manifest.sig']),
    'package.tgz': read(join(source, 'package.tgz'), assetLimits['package.tgz'])
  };
  verifyRelease(undefined, pin, bundle);
  return bundle;
}

function store(directory: string, pin: Pin, source: string) {
  const bundle = checkedBundle(pin, source);
  const parent = join(directory, 'packages');
  const target = join(parent, pin.manifestDigest.slice(7));
  if (existsSync(target)) {
    checkedBundle(pin, target);
    return;
  }
  mkdirSync(parent, { recursive: true });
  const stage = mkdtempSync(join(parent, '.pending-'));
  try {
    for (const asset of assets) writeFileSync(join(stage, asset), bundle[asset]);
    renameSync(stage, target);
  } catch (error) {
    rmSync(stage, { recursive: true, force: true });
    throw error;
  }
}

// The host checks package compatibility in its own engine before the lock becomes active.
export async function install<T>(
  directory: string, pairs: readonly [string, string][], verifyCandidate: (directory: string) => Promise<T>
) {
  if (!pairs.length) throw new Error('At least one pin and bundle are required.');
  mkdirSync(directory, { recursive: true });
  const lock = join(directory, 'types.lock.json');
  const pending = lock + '.pending';
  writeFileSync(pending, '', { flag: 'wx' });
  try {
    const pins = new Map<string, Pin>();
    if (existsSync(lock)) {
      const current = JSON.parse(read(lock, 64 * 1024).toString('utf8'));
      if (current?.format !== format || !Array.isArray(current.packages) || Object.keys(current).length !== 2) {
        throw new Error('Invalid type lock.');
      }
      for (const item of current.packages) {
        const pin = pinFrom(item);
        if (pins.has(key(pin))) throw new Error('Duplicate type release.');
        pins.set(key(pin), pin);
      }
    }
    for (const [file, source] of pairs) {
      const pin = readExactPin(file);
      const existing = pins.get(key(pin));
      if (existing && !encode(existing).equals(encode(pin))) {
        throw new Error('Cannot replace a pinned release. Publish a new version.');
      }
      store(directory, pin, source);
      pins.set(key(pin), pin);
    }
    const packages = Array.from(pins.keys()).sort().map(id => pins.get(id)!);
    writeFileSync(pending, encode({ format, packages }));
    const receipt = await verifyCandidate(directory);
    renameSync(pending, lock);
    return receipt;
  } catch (error) {
    unlinkSync(pending);
    throw error;
  }
}
