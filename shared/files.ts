import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { verifyRelease, type Bundle, type Pin } from './trust.js';

import { project } from './project.js';
export type Name = string;
export const assets = ['package.tgz', 'manifest.json', 'manifest.sig'] as const;
export const assetLimits = { 'package.tgz': 4 * 1024 * 1024, 'manifest.json': 64 * 1024, 'manifest.sig': 64 };
export function selectNames(target?: string): readonly Name[] {
  const { names } = project();
  if (target === undefined) return names;
  const name = names.find(candidate => candidate === target);
  if (!name) throw new Error('Choose a package from pims-types.json.');
  return [name];
}

export function versionArgument(version = process.argv[2]): string {
  if (!version || !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version)) {
    throw new Error('Supply an exact release version, e.g. 2.0.0.');
  }
  return version;
}

export function readPin(name: Name, version: string): Pin {
  const pin = JSON.parse(readFileSync(join('pins', name, version + '.json'), 'utf8'));
  if (pin.version !== version) throw new Error('Incorrect pin for ' + name);
  return pin;
}

export function readBundle(directory: string): Bundle {
  return {
    'package.tgz': readFileSync(join(directory, 'package.tgz')),
    'manifest.json': readFileSync(join(directory, 'manifest.json')),
    'manifest.sig': readFileSync(join(directory, 'manifest.sig'))
  };
}

export function saveBundle(root: string, name: Name, pin: Pin, bundle: Bundle) {
  verifyRelease(name, pin, bundle);
  const parent = join(root, name);
  const destination = join(parent, pin.version);
  if (existsSync(destination)) {
    verifyRelease(name, pin, readBundle(destination));
    return;
  }
  mkdirSync(parent, { recursive: true });
  const staging = mkdtempSync(join(parent, '.staging-'));
  try {
    for (const asset of assets) writeFileSync(join(staging, asset), bundle[asset]);
    renameSync(staging, destination);
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}
