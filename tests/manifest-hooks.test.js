/**
 * The manifest names its hooks by export: SillyTavern imports the manifest's "js" file and calls the export a hook
 * names. A hook the entry file does not export is never run.
 */
import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';

const manifest = JSON.parse(readFileSync(new URL('../manifest.json', import.meta.url), 'utf8'));
const entrySource = readFileSync(new URL(`../${manifest.js}`, import.meta.url), 'utf8');

/** The names a file exports, by declaration or by `export { a, b as c } from`. */
function exportedNames(source) {
    const names = new Set();
    for (const [, name] of source.matchAll(/^export\s+(?:async\s+)?(?:function\*?|const|let|class)\s+([A-Za-z_$][\w$]*)/gm)) names.add(name);
    for (const [, list] of source.matchAll(/^export\s*\{([^}]*)\}/gm)) {
        for (const item of list.split(',')) {
            const name = item.trim().split(/\s+as\s+/).at(-1);
            if (name) names.add(name);
        }
    }
    return names;
}

describe('manifest hooks', () => {
    it('are all exported by the manifest\'s entry file', () => {
        const hooks = Object.values(manifest.hooks ?? {});
        expect(hooks.length).toBeGreaterThan(0);
        expect([...exportedNames(entrySource)]).toEqual(expect.arrayContaining(hooks));
    });
});
