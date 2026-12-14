import { memoryFields, memoryScopes } from '../../shared/memory-profiles.js';
import { formPopup, noticePopup } from '../../sillytavern/popup.js';
import { saveSettingsDebounced } from '../../sillytavern/settings.js';
import { chatBookNames, chatCharacters } from '../lorebase/index.js';

export async function editMemoryProfiles(settings) {
    const profiles = Array.isArray(settings.eventbase_memory_profiles) ? settings.eventbase_memory_profiles : [];
    const scopes = memoryScopes(chatCharacters(), chatBookNames());
    for (const row of profiles) {
        if (typeof row?.key === 'string' && !scopes.some(scope => scope.key === row.key)) {
            scopes.push({ key: row.key, label: 'Inactive · ' + row.key });
        }
    }
    if (!scopes.length) return noticePopup([{ text: 'Open a character or activate a lorebook first.' }]);
    const form = document.createElement('div');
    form.className = 'vfx-stack';
    const target = document.createElement('select');
    target.className = 'vfx-select';
    target.setAttribute('aria-label', 'Character or world');
    const drafts = new Map(profiles.map(row => [row?.key, row]));
    for (const { key, label } of scopes) {
        const option = document.createElement('option');
        option.value = key;
        option.textContent = label;
        target.append(option);
    }
    form.append(target);
    function control(title, max) {
        const label = document.createElement('label');
        const input = document.createElement('input');
        input.type = max ? 'number' : 'checkbox';
        if (max) {
            input.min = 1;
            input.max = max;
            input.className = 'vfx-input';
        }
        label.append(input, ' ' + title);
        form.append(label);
        return input;
    }
    const enabled = control('Use a custom profile here (uncheck to remove)');
    const fields = memoryFields.map(([, title, max]) => control(title, max));
    function render() {
        const draft = drafts.get(target.value);
        enabled.checked = Boolean(draft);
        memoryFields.forEach(([key, , max], i) => {
            const value = draft?.[key] ?? settings[key];
            if (max) fields[i].value = value ?? 1;
            else fields[i].checked = value === true;
            fields[i].disabled = !draft;
        });
    }
    function update() {
        const key = target.value;
        if (!enabled.checked) drafts.delete(key);
        else {
            const row = { key };
            memoryFields.forEach(([name, , max], i) => {
                row[name] = max ? Math.min(max, Math.max(1, Math.trunc(Number(fields[i].value)) || 1)) : fields[i].checked;
            });
            drafts.set(key, row);
        }
    }
    target.onchange = render;
    enabled.onclick = () => { update(); render(); };
    fields.forEach(input => { input.oninput = update; });
    render();
    if (!await formPopup([
        { text: 'Memory profiles' },
        { text: 'The current character takes priority, then the first active lorebook with a profile. Other replies use global settings. Save applies edits to all profiles.' },
    ], form, { okButton: 'Save' })) return;
    settings.eventbase_memory_profiles = [...drafts.values()].filter(row => typeof row?.key === 'string');
    saveSettingsDebounced();
}
