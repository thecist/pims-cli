// Preload in the CLI subprocess. Every fetch stays local, including CDN redirects.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

globalThis.fetch = async (input, init) => {
  const url = new URL(String(input));
  assert.equal(init?.redirect, 'manual');
  assert.equal(init?.credentials, 'omit');
  assert.equal(new Headers(init?.headers).has('authorization'), false);
  if (url.origin === 'https://github.com') {
    assert.match(url.pathname, /^\/fixture\/types\/releases\/download\/v2\.0\.0\/[\w.-]+$/);
    if (existsSync('redirect')) return Response.redirect('https://unrelated.example/other');
    return Response.redirect('https://release-assets.githubusercontent.com/' + url.pathname.split('/').pop());
  }
  assert.equal(url.origin, 'https://release-assets.githubusercontent.com');
  const file = join('remote', url.pathname.slice(1));
  if (!existsSync(file)) return new Response(null, { status: 404 });
  return new Response(new Uint8Array(readFileSync(file)));
};
