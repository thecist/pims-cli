import { createPublicKey, sign, type KeyObject } from 'node:crypto';
import { lstatSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { readExactPin } from '../installer.js';
import { encode, sha256, type Signed } from '../shared/trust.js';
import { publicKey } from './crypto.js';
import { loadKey } from './keys.js';

type Operation = { id:string, behavior:string, inputSchema:object, cases:unknown[] };
type Group = { id:string, behavior:string, members:string[] };
type Source = { standards:string[], operations:Operation[], groups:Group[] };
type Member = { id:string, digest:string };
type Definition = Signed<{ format:string, publicKey:string, id:string, behavior:string,
  members?:Member[], inputSchema?:object, cases?:unknown[] }>;
type Inputs = { format:'pims.inputs.v1', standards:string[], definitions:Definition[] };
const digest = (value:unknown) => sha256(encode(value));

function index(definitions: Definition[]) {
  const available = new Map<string,Definition>();
  for (const def of definitions) {
    const existing = available.get(def.record.id);
    if (existing && digest(existing) !== digest(def)) throw Error('Conflicting definition for ' + def.record.id);
    available.set(def.record.id, def);
  }
  return available;
}

// Lock one level of exact members. A matching ID alone never resolves a conflict.
export function selectStandards(standards:string[], imports:Inputs[]):Inputs {
  const available = index(imports.flatMap(x => x.definitions));
  const chosen = new Map<string,Definition>();
  for (const id of standards) {
    const def = available.get(id);
    if (!def) throw Error('Missing standard ' + id);
    chosen.set(id, def);
    for (const member of def.record.members ?? []) {
      const op = available.get(member.id);
      if (!op || op.record.format !== 'pims.operation.v1' || digest(op) !== member.digest) {
        throw Error('Missing or changed direct operation ' + member.id);
      }
      chosen.set(member.id, op);
    }
  }
  return { format:'pims.inputs.v1', standards, definitions:[...chosen.keys()].sort().map(id => chosen.get(id)!) };
}

// Low-level authoring primitive. The command verifies every imported bundle with
// the host before composition and the complete output before writing it.
export function compileStandards(source:Source, key:KeyObject, imports:Inputs[] = []): Inputs {
  if (key.asymmetricKeyType !== 'ed25519') throw Error('Expected an Ed25519 key.');
  for (const op of source.operations) {
    if (op.cases.some(c=>c && typeof c==='object' && Object.hasOwn(c,'settings'))) {
      throw Error('Choose one settings configuration for the full suite.');
    }
  }
  const pub = publicKey(key);
  const signed = (record:Definition['record']):Definition =>
    ({ record, signature:sign(null,encode(record),key).toString('base64') });
  const definitions = source.operations.map(op => signed({
    ...op, format:'pims.operation.v1', publicKey:pub
  }));
  const available = index([...imports.flatMap(x => x.definitions), ...definitions]);
  for (const group of source.groups) {
    const members = group.members.map(id => {
      const op = available.get(id);
      if (op?.record.format !== 'pims.operation.v1') throw Error('Expected a direct operation for ' + id);
      return {id, digest:digest(op)};
    });
    definitions.push(signed({ ...group, members, format:'pims.group.v1', publicKey:pub }));
  }
  const out = selectStandards(source.standards, [...imports,{format:'pims.inputs.v1',standards:[],definitions}]);
  const ids = new Set(definitions.map(d => d.record.id));
  if (ids.size !== definitions.length || definitions.some(d => !out.definitions.includes(d))) {
    throw Error('Duplicate or unused local definition.');
  }
  return out;
}

function read(file:string) {
  const stat = lstatSync(file);
  if (!stat.isFile() || stat.size > 2 * 1024 * 1024) throw Error('Expected a local JSON file up to 2 MiB.');
  return JSON.parse(readFileSync(file,'utf8'));
}

export async function standards(command:string, args:string[], help:string) {
  const [root,...params] = args;
  if (!root) throw Error(help);
  const host = await import(pathToFileURL(resolve(root,'host/types/tooling.js')).href);
  if (host.version !== 1 || !host.inspectStandards) throw Error('This host lacks input standards support.');
  function pinned(path:string, expected:string): Inputs {
    if (!/^sha256:[0-9a-f]{64}$/.test(expected)) throw Error('Supply an independently reviewed digest.');
    const bundle = read(path);
    host.inspectStandards(bundle, expected);
    return bundle;
  }
  let result;
  if (command === 'standards:export') {
    const [directory,file,output] = params;
    if (!directory || !file || !output || params.length !== 3) throw Error(help);
    const types = await host.loadTypes(directory);
    const bundle = types.standards(readExactPin(file));
    if (!bundle) throw Error('This exact release does not declare standards.');
    result = host.inspectStandards(bundle);
    writeFileSync(output,JSON.stringify(bundle,null,2)+'\n',{flag:'wx'});
  } else if (command === 'standards:verify' || command === 'standards:check' || command === 'standards:embed') {
    const [path,expected,a,b,file] = params;
    if (!path || !expected || (command === 'standards:verify' ? params.length!==2 : ![4,5].includes(params.length))) {
      throw Error(help);
    }
    const settings = file === undefined ? undefined : read(file);
    if (settings !== undefined && (!settings || Array.isArray(settings) || typeof settings!=='object')) {
      throw Error('Expected a JSON object for the entire suite.');
    }
    const bundle = pinned(path, expected);
    if (command === 'standards:check') {
      const types = await host.loadTypes(a);
      result = host.checkStandards(types, readExactPin(b!), bundle, expected, settings);
      if (!Object.hasOwn(result,'settings')) throw Error('This host lacks fixed suite settings support.');
    } else {
      result = host.inspectStandards(bundle, expected);
      if (command === 'standards:embed') {
        const metadata = read(a!);
        if (metadata.type !== 'module' || !metadata.name || Object.hasOwn(metadata,'pimsStandards')) {
          throw Error('Expected staged ESM package metadata without standards.');
        }
        if (settings!==undefined && Object.hasOwn(metadata,'pimsStandardSettings')) {
          throw Error('The package already declares suite settings.');
        }
        if (settings!==undefined) metadata.pimsStandardSettings=settings;
        writeFileSync(b!, JSON.stringify({...metadata,pimsStandards:bundle},null,2)+'\n',{flag:'wx'});
      }
    }
  } else if (command === 'standards:sign' || command === 'standards:lock') {
    const signer = command === 'standards:sign' ? params.shift() : undefined;
    const [source, output,...pairs] = params;
    if (!source || !output || pairs.length % 2 ||
      (command === 'standards:sign' ? !signer : !pairs.length)) throw Error(help);
    const imports:Inputs[] = [];
    for (let i=0; i<pairs.length; i+=2) imports.push(pinned(pairs[i]!,pairs[i+1]!));
    const draft = read(source);
    const bundle = signer
      ? compileStandards(draft, loadKey(createPublicKey({key:Buffer.from(read(signer).publicKey,'base64'),
          type:'spki',format:'der'})), imports)
      : selectStandards(draft.standards,imports);
    result = host.inspectStandards(bundle);
    writeFileSync(output,JSON.stringify(bundle,null,2)+'\n',{flag:'wx'});
  } else throw Error(help);
  console.log(JSON.stringify(result,null,2));
}
