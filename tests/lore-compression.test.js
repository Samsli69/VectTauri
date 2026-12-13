import { expect, it } from 'vitest';
import { EVENTBASE_PROMPT_TAG } from '../src/shared/constants.js';
import { compressPendingLore, contextReport, finishContextReport, recordMemoryBlocks, startContextReport } from '../src/shared/context-report.js';

const text = 'Elena garde la clef du vieux pont dans un coffre secret au fond de la grande salle.';
const block = 'summary: ' + text + '\nDateTime: 1620';
const lore = '<VectLorebook>\n<Elena>\n' + text + '\n</Elena>\n</VectLorebook>';
function prepare(enabled, content = lore, role = 'system') {
    recordMemoryBlocks(startContextReport([]), { [EVENTBASE_PROMPT_TAG]: { value: block } }, 65536, 200, [{ text }], enabled);
    return { prompt: [{ role: 'system', content: block }, { role, content }] };
}

it('only shortens the outbound copy and retains provenance and time', () => {
    const data = prepare(true);
    const source = data.prompt;
    compressPendingLore(data, 'VectLorebook');
    expect(data.prompt[0].content).toBe('summary: [See VectLorebook: Elena]\nDateTime: 1620');
    expect(data.prompt[1].content).toBe(lore);
    expect(source[0].content).toBe(block);
    finishContextReport(1, []);
    expect(contextReport().compressed.count).toBe(1);
    expect(contextReport().compressed.saved).toBeGreaterThan(0);
});

it.each([[false, lore], [true, lore, 'user'], [true, lore.replace('clef', 'clé')], [true, ''], [true, lore.split('</VectLorebook>')[0]], [true, lore + '\n' + lore]])('leaves unconfirmed copies untouched', (enabled, content, role) => {
    const data = prepare(enabled, content, role);
    compressPendingLore(data, 'VectLorebook');
    expect(data.prompt[0].content).toBe(block);
});

it('leaves read-only and text completion requests alone', () => {
    const data = Object.freeze(prepare(true));
    compressPendingLore(data, 'VectLorebook');
    expect(data.prompt[0].content).toBe(block);
    const raw = { prompt: block + '\n' + lore };
    compressPendingLore(raw, 'VectLorebook');
    expect(raw.prompt).toBe(block + '\n' + lore);
});
