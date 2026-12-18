import { createPublicKey, randomBytes, sign, type KeyObject } from 'node:crypto';
import { authority, encode, sha256, type Bundle, type Identity, type Signed } from '../shared/trust.js';

export function publicKey(key: KeyObject): string {
  const publicPart = key.type === 'public' ? key : createPublicKey(key);
  return publicPart.export({ type: 'spki', format: 'der' }).toString('base64');
}

function signed<RecordType>(record: RecordType, key: KeyObject): Signed<RecordType> {
  return { record, signature: sign(null, encode(record), key).toString('base64') };
}

export function createIdentity(signer: KeyObject, recovery: KeyObject): Identity {
  return {
    genesis: signed({
      kind: 'datatype' as const,
      initialPublicKey: publicKey(signer),
      recoveryPublicKey: publicKey(recovery),
      nonce: randomBytes(32).toString('hex')
    }, signer),
    rotations: []
  };
}

export function rotate(identity: Identity, key: KeyObject, next: KeyObject, useRecovery: boolean): Identity {
  const { head } = authority(identity);
  const rotation = signed({
    previous: head,
    authority: useRecovery ? 'recovery' as const : 'signing' as const,
    nextPublicKey: publicKey(next)
  }, key);
  const result = { genesis: identity.genesis, rotations: [...identity.rotations, rotation] };
  authority(result);
  return result;
}

export function signRelease(name: string, version: string, archive: Buffer, identity: Identity,
                            key: KeyObject, apiVersion: '1.0.0' | '2.0.0' = '1.0.0') {
  if (!['1.0.0', '2.0.0'].includes(apiVersion)) throw new Error('Unsupported type API.');
  const { id, current } = authority(identity);
  if (!current.equals(createPublicKey(key))) throw new Error('Wrong signing key.');
  const digest = sha256(archive);
  const manifest = encode({
    format: 'pims.datatype.v1', apiVersion, name, version, id, digest, identity
  });
  const bundle: Bundle = {
    'package.tgz': archive,
    'manifest.json': manifest,
    'manifest.sig': sign(null, manifest, key)
  };
  return { pin: { id, version, digest, manifestDigest: sha256(manifest) }, bundle };
}
