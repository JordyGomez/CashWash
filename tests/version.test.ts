import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { appVersion } from '../packages/config/src/version.js';

test('versión única: paquetes raíz y web coinciden con la constante usada por /health', async () => {
  for (const file of ['package.json', 'apps/web/package.json']) {
    const pkg = JSON.parse(await readFile(new URL('../' + file, import.meta.url), 'utf8')) as { version: string };
    assert.equal(pkg.version, appVersion, `${file} debe declarar ${appVersion}`);
  }
});
