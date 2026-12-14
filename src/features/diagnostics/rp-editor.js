import { button, controlRow, field, fieldLabel, grid, input, stack } from '../../shared/gui-dna/gui-dna-core.js';
import { cardHeader } from '../../shared/gui-dna/panel-page-genes.js';

const action = (id, text, kind) => button({ text, kind, isDisabled: id !== 'load', data: { 'rp-edit': id } });
const box = (suffix, text) => {
    const id = 'vectfox_relation_' + suffix;
    return field([fieldLabel({ text, forId: id }), input({ id, isDisabled: suffix === 'note' })]);
};

export function editorMarkup() {
    return `<section class="vfx-card" data-rp-editor>${cardHeader({
        icon: 'fa-user-group', title: 'Relationship note',
        description: 'Edit one direction in this chat’s Story State. Load the pair before saving.',
    })}<div class="vfx-card-body">${stack([
        grid([box('from', 'Character'), box('to', 'Feels about')]),
        action('load', 'Load pair'),
        box('note', 'Relationship in one line'),
        controlRow([action('save', 'Save relationship', 'primary'), action('remove', 'Remove relationship', 'danger')]),
        '<div data-rp-message role="status" aria-live="polite"></div>',
    ])}</div></section>`;
}

const key = value => value.normalize('NFC').trim().toLowerCase();
const heading = /^\s*(?:#{1,6}\s*|\*{1,2}|\[)?(relationships|situation|player character|items and abilities|goals and open threads)(?:\]|\*{1,2})?\s*:?\s*$/iu;
const entry = /^- (.+?) → (.+?) — (.+)$/u;

// Only touch a line in our exact format under a single relationships heading.
// Unstructured prose and the opposite direction remain intact.
function locate(text, from, to) {
    const lines = text ? text.split('\n') : [];
    const headings = [];
    let inside = false;
    let index = -1;
    let note = '';
    for (const [i, line] of lines.entries()) {
        const title = heading.exec(line);
        if (title) {
            inside = title[1].toLowerCase() === 'relationships';
            if (inside) headings.push(i);
        }
        const row = entry.exec(line);
        if (!row || key(row[1]) !== key(from) || key(row[2]) !== key(to)) continue;
        if (!inside || index >= 0) return null;
        index = i;
        note = row[3];
    }
    if (headings.length > 1) return null;
    return { lines, index, section: headings[0], note };
}

const control = (form, field) => form.querySelector('#vectfox_relation_' + field);
const tell = (form, message) => { form.querySelector('[data-rp-message]').textContent = message; };

export function openRelationship(root, { from, to }) {
    const form = root.querySelector('[data-rp-editor]');
    if (!form) return;
    form.scrollIntoView?.({ block: 'nearest' });
    const note = control(form, 'note');
    if (!note.disabled && note.value !== note.defaultValue) {
        tell(form, 'Finish the pending edit before loading another relationship.');
        return;
    }
    control(form, 'from').value = from;
    control(form, 'to').value = to;
    form.querySelector('[data-rp-edit="load"]').click();
}

function changedText(loaded, note) {
    const { lines, index, section, from, to } = loaded;
    const updated = [...lines];
    const line = `- ${from} → ${to} — ${note}`;
    if (index >= 0) updated.splice(index, 1, ...(note ? [line] : []));
    else if (section !== undefined) updated.splice(section + 1, 0, line);
    else updated.push('RELATIONSHIPS', line);
    if (!note && updated.at(-1) === 'RELATIONSHIPS' && section === updated.length - 1) updated.pop();
    return updated.join('\n').trim();
}

export function bindEditor(root, settings) {
    let loaded = null;
    let revision = 0;
    const reset = (form) => {
        revision++;
        loaded = null;
        control(form, 'note').disabled = true;
        control(form, 'note').value = '';
        form.querySelector('[data-rp-edit="save"]').disabled = true;
        form.querySelector('[data-rp-edit="remove"]').disabled = true;
        tell(form, '');
    };
    root.addEventListener('input', event => {
        const form = event.target.closest('[data-rp-editor]');
        if (form && event.target !== control(form, 'note')) reset(form);
    });
    root.addEventListener('click', async event => {
        const button = event.target.closest('[data-rp-edit]');
        const form = button?.closest('[data-rp-editor]');
        if (!form || button.disabled) return;
        const mode = button.dataset.rpEdit;
        const from = control(form, 'from').value.trim();
        const to = control(form, 'to').value.trim();
        const box = control(form, 'note');
        const ticket = ++revision;
        try {
            const [story, { getChatUUID }] = await Promise.all([import('../vecttauri/index.js'), import('../../shared/collection-ids.js')]);
            if (ticket !== revision || !root.contains(form)) return;
            const uuid = getChatUUID();
            if (!uuid) return tell(form, 'Open a chat first.');
            const record = story.getStoryStateRecord(uuid);
            if (record.rebuildDraft) return tell(form, 'Finish the pending Story State update before editing.');
            const { maxChars, enabled } = story.resolveStoryStateConfig(settings);
            if (mode === 'load') {
                reset(form);
                if (!from || !to || key(from) === key(to) || [from, to].some(name => name.length > 64 || /[→—<>{}]/u.test(name))) {
                    return tell(form, 'Enter two different names of up to 64 characters without markup, arrows or em dashes.');
                }
                const row = locate(record.text, from, to);
                if (!row) return tell(form, 'Check duplicate sections or relationship lines in Story State.');
                loaded = { ...row, from, to, uuid, text: record.text, updatedAt: record.updatedAt };
                box.defaultValue = row.note;
                box.value = row.note;
                box.disabled = false;
                form.querySelector('[data-rp-edit="save"]').disabled = false;
                form.querySelector('[data-rp-edit="remove"]').disabled = row.index < 0;
                tell(form, `${row.index < 0 ? 'New relationship' : 'Loaded'} · ${from} → ${to} · ${record.text.length}/${maxChars} characters in Story State`);
                return;
            }
            if (!loaded || from !== loaded.from || to !== loaded.to || uuid !== loaded.uuid || record.text !== loaded.text || record.updatedAt !== loaded.updatedAt) {
                return tell(form, 'The pair, chat or note changed. Reload the pair before saving.');
            }
            if (mode !== 'save' && mode !== 'remove') return;
            const note = mode === 'remove' ? '' : box.value.trim();
            if (mode === 'save' && (!note || /[<>{}]/u.test(note))) return tell(form, 'Enter a relationship without markup or macros.');
            if (mode === 'remove' && loaded.index < 0) return;
            const text = changedText(loaded, note);
            if (text.length > maxChars) return tell(form, `Story State would use ${text.length}/${maxChars} characters. Shorten the note first.`);
            if (text === record.text) return tell(form, 'No changes.');
            story.setStoryStateText(uuid, text, maxChars);
            if (story.getStoryStateText(uuid) !== text) return tell(form, 'Could not verify the saved note. Reload the pair.');
            reset(form);
            story.runStoryStateInjection(settings);
            const doc = root.ownerDocument;
            doc.dispatchEvent(new doc.defaultView.CustomEvent('vecttauri:story-state-updated', { detail: { uuid } }));
            tell(form, enabled ? 'Story State saved.' : 'Saved. Story State is off, so this note stays out of the prompt.');
        } catch {
            if (ticket === revision) tell(form, 'Could not access Story State. Reload the pair.');
        }
    });
}
