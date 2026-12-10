// Dependencies point inwards (see AGENTS.md); this fails the build when they do not.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const packages = fileURLToPath(new URL('../../', import.meta.url));

/** Folders each layer may import from, besides itself and `constants.ts`. */
const RULES: Record<string, Record<string, string[]>> = {
  core: { domain: [], protocols: ['domain', 'application/ports'], application: ['domain', 'protocols'], adapters: ['application', 'domain'] },
  server: { domain: [], application: ['domain'], infrastructure: ['application', 'domain'], presentation: ['application', 'domain', 'infrastructure/camera-gateway'] },
};

for (const [name, layers] of Object.entries(RULES)) {
  test(`${name}: layers only import inwards`, () => {
    const source = path.join(packages, name, 'src');
    const wrong: string[] = [];
    for (const [layer, allowed] of Object.entries(layers)) {
      for (const file of readdirSync(path.join(source, layer))) {
        const text = readFileSync(path.join(source, layer, file), 'utf8');
        for (const [, target] of text.matchAll(/from '(\.[^']+)'/g)) {
          const relative = path.relative(source, path.resolve(source, layer, target)).replace(/\.ts$/, '');
          const fine = relative === 'constants' || relative.startsWith(`${layer}/`) || allowed.some(a => relative === a || relative.startsWith(`${a}/`));
          if (!fine) wrong.push(`${layer}/${file} -> ${relative}`);
        }
      }
    }
    assert.deepEqual(wrong, []);
  });
}
