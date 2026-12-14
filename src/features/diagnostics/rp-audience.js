import { eventSummaryFromText } from '../../shared/eventbase-injection-core.js';
import { button, checkList, fieldLabel, notice, select, selectOption, stack } from '../../shared/gui-dna/gui-dna-core.js';

const summary = row => row.summary || eventSummaryFromText(row.text);

function editable(row) {
    return typeof row.event_id === 'string' && row.event_id && summary(row)
        && Array.isArray(row.characters) && row.characters.length > 0 && row.characters.length <= 40
        && row.characters.every(name => typeof name === 'string' && name.trim())
        && (row.informed_characters == null || (Array.isArray(row.informed_characters)
            && row.informed_characters.every(name => row.characters.includes(name))));
}

// Check again inside the collection's text edit turn, after loading the stored
// point. A re-extraction may have reused the same id with a different cast.
export function sameDisclosure(before, stored) {
    return summary(before) === stored.summary
        && ['characters', 'informed_characters', 'source_message_hashes', 'source_message_ids'].every(key =>
            JSON.stringify(before[key] ?? []) === JSON.stringify(stored[key] ?? []));
}

export function mountAudience(host, recent, save, finish) {
    const rows = recent.filter(editable).reverse();
    if (!rows.length) return;
    const id = 'vectfox_review_audience';
    host.innerHTML = stack([
        fieldLabel({ forId: id, text: 'Who knows this memory?' }),
        select({ id, options: [
            selectOption({ value: '', text: 'Select a memory to review its audience' }),
            ...rows.map((event, i) => selectOption({ value: i, name: `Msg ${event.source_window_end} · ${event.event_type} · #${i + 1}` })),
        ] }),
        '<div data-audience-form></div>',
    ]);
    const picker = host.querySelector('select');
    const form = host.querySelector('[data-audience-form]');
    picker.addEventListener('change', () => {
        form.replaceChildren();
        const event = rows[picker.value];
        if (!event) return;
        const informed = new Set(event.informed_characters);
        form.innerHTML = stack([
            '<p data-audience-summary></p>',
            checkList({ items: event.characters.map(name => ({ name, isChecked: informed.has(name) })) }),
            notice({ text: 'Select only informed characters. Clearing all removes the private audience. Saving marks the event as edited and sends it to your embedding provider. Charges may apply.' }),
            button({ text: 'Save audience', kind: 'primary' }),
            '<div data-audience-status role="status"></div>',
        ]);
        form.querySelector('[data-audience-summary]').textContent = summary(event);
        const status = form.querySelector('[data-audience-status]');
        const controls = [...form.querySelectorAll('input')];
        const submit = form.querySelector('button');
        submit.addEventListener('click', async () => {
            const names = event.characters.filter((_, i) => controls[i].checked);
            if (names.length === informed.size && names.every(name => informed.has(name))) {
                status.textContent = 'No changes.';
                return;
            }
            for (const element of [picker, submit, ...controls]) element.disabled = true;
            status.textContent = 'Saving…';
            try {
                const saved = await save(event, names);
                finish(saved ? 'Audience saved. Review the story again for updated results.' : 'Chat or memory changed. Review the story again.');
            } catch {
                finish('Could not confirm the change. Review the story again before retrying.');
            }
        });
    });
}
