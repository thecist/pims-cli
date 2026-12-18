
import { readFileSync } from 'node:fs';

interface Project {
  names: string[];
  scope: string;
  github?: string;
  registry?: {
    profile: string; region: string; domain: string; repository: string; namespace: string;
  };
}

// Read project data only for commands which operate on a collection.
export function project(): Project {
  const config = JSON.parse(readFileSync('pims-types.json', 'utf8'));
  const label = (s: unknown) => typeof s === 'string' && /^[a-z0-9][a-z0-9._-]*$/.test(s);
  if (!Array.isArray(config.names) || !config.names.length || !config.names.every(label) ||
      new Set(config.names).size !== config.names.length || !label(config.scope)) {
    throw new Error('Check the package names and scope in pims-types.json.');
  }
  return config;
}
