import { execFileSync } from 'node:child_process';
import { createPrivateKey, generateKeyPairSync, type KeyObject } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { sha256 } from '../shared/trust.js';
import { publicKey } from './crypto.js';

function protect(operation: 'Protect' | 'Unprotect', bytes: Buffer): Buffer {
  const command = [
    "$ErrorActionPreference = 'Stop'",
    'Add-Type -AssemblyName System.Security',
    '$bytes = [Convert]::FromBase64String([Console]::In.ReadToEnd())',
    '$result = [System.Security.Cryptography.ProtectedData]::' + operation +
      '($bytes, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser)',
    '[Console]::Out.Write([Convert]::ToBase64String($result))'
  ].join('\n');
  const shell = join(process.env.SystemRoot!, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const result = execFileSync(shell, ['-NoProfile', '-NonInteractive', '-Command', command], {
    windowsHide: true, input: bytes.toString('base64'), encoding: 'utf8'
  });
  return Buffer.from(result, 'base64');
}

export function keyPath(key: KeyObject) {
  if (process.platform !== 'win32' || !process.env.LOCALAPPDATA) {
    throw new Error('This signer requires Windows user key protection.');
  }
  const hash = sha256(Buffer.from(publicKey(key), 'base64')).slice(7);
  return join(process.env.LOCALAPPDATA, 'PIMS', 'keys', hash + '.dpapi');
}

export function loadKey(key: KeyObject): KeyObject {
  const decrypted = protect('Unprotect', readFileSync(keyPath(key)));
  try {
    const loaded = createPrivateKey({ key: decrypted, type: 'pkcs8', format: 'der' });
    if (publicKey(loaded) !== publicKey(key)) throw new Error('Unexpected signing key.');
    return loaded;
  } finally {
    decrypted.fill(0);
  }
}

export function newKey(): KeyObject {
  const { privateKey, publicKey: expected } = generateKeyPairSync('ed25519');
  const file = keyPath(expected);
  mkdirSync(dirname(file), { recursive: true });
  const bytes = privateKey.export({ type: 'pkcs8', format: 'der' });
  try {
    writeFileSync(file, protect('Protect', bytes), { flag: 'wx' });
  } finally {
    bytes.fill(0);
  }
  return loadKey(expected);
}
