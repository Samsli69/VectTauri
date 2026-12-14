import { localizePanel } from '../../shared/rp-locale.js';
import { field, fieldLabel, hint, input, select, selectOption } from '../../shared/gui-dna/gui-dna-core.js';
import { buttonWithId, cardHeader, switchRow } from '../../shared/gui-dna/panel-page-genes.js';
import { listConnectionProfileChoices } from '../../sillytavern/connection-profiles.js';
import { saveSettingsDebounced } from '../../sillytavern/settings.js';
import { getCurrentUserHandle } from '../../sillytavern/user.js';
import { confirmPopup, noticePopup } from '../../sillytavern/popup.js';
import { collectionInUse } from '../eventbase/index.js';
import { downloadExport, exportCollection } from '../collections/index.js';
import { spendingSummary } from '../llm-provider/index.js';
import { bindNumberSetting } from './number-setting.js';
import { deleteBackup, listBackups, saveBackup } from './local-backups.js';

const flags = [
    ['eventbase_memory_tiers', 'Memory tiers', 'Favor recent and important events. Keep lasting memories accessible.'],
    ['eventbase_consolidate_memories', 'Consolidate overlapping memories', 'Combine verified copies in the prompt without editing stored events.'],
    ['eventbase_sensory_memory', 'Sensory memory', 'Extract sensory details and habits alongside new events.'],
    ['eventbase_branch_isolation', 'Strict branch isolation', 'Exclude unverified memories, other chats and Story State from replies.'],
    ['eventbase_auto_backup', 'Automatic local backup', 'After sync, keep one unencrypted copy per collection on this device. At most hourly.'],
];
const numbers = [
    ['llm_daily_limit_usd', 'Daily limit (USD)'],
    ['llm_monthly_limit_usd', 'Monthly limit (USD)'],
    ['llm_call_reserve_usd', 'Reserve per call (USD)'],
    ['eventbase_simple_max_chars', 'Short excerpt limit (characters)', 8000],
];
const action = (id, text, icon) => buttonWithId({ id: 'VectFox_' + id, text, icon });
export function rpOptionsMarkup() {
    return `<section class="vfx-card">
        ${cardHeader({ icon: 'fa-book', title: 'Roleplay memory', description: 'Memory preferences for this installation.' })}
        <div class="vfx-card-body vfx-grid">
        ${field([fieldLabel({ text: 'Interface · Langue', forId: 'VectFox_ui_language' }),
            select({ id: 'VectFox_ui_language', options: [selectOption({ value: 'en', text: 'English' }), selectOption({ value: 'fr', text: 'Français (partiel)' })] })])}
        ${flags.map(([key, title, description]) => switchRow({ id: 'VectFox_' + key, title, description, isSpan: true })).join('')}
        <div class="vfx-span">${hint({ text: 'Strict isolation pauses StoryArc, Agent Mode, recaps, pins, Story State and ghosting.' })}</div>
        ${action('backup_now', 'Back up now', 'fa-floppy-disk')}
        ${action('backup_list', 'Local backups', 'fa-folder-open')}
        <div class="vfx-span" role="status" id="VectFox_backup_status"></div>
        </div></section>
        <section class="vfx-card">
        ${cardHeader({ icon: 'fa-coins', title: 'Model routing and spending', description: 'Optional limits for VectTauri model calls, excluding embeddings and RP.' })}
        <div class="vfx-card-body vfx-grid">
        ${numbers.map(([key, text, max]) => field([
            fieldLabel({ text, forId: 'VectFox_' + key }),
            input({ id: 'VectFox_' + key, type: 'number', min: max ? 100 : 0, max, step: max ? 1 : 0.001 }),
        ])).join('')}
        ${field([fieldLabel({ text: 'Short extraction profile', forId: 'VectFox_eventbase_simple_profile_id' }),
            select({ id: 'VectFox_eventbase_simple_profile_id', options: [selectOption({ value: '', text: 'Disabled' })] }),
            hint({ text: 'Choose a compatible model for short excerpts. Check its context and output limits.' })])}
        <div class="vfx-span">${hint({ text: 'Zero disables a limit. Set a conservative reserve. Actual charges can exceed it.' })}
        ${hint({ text: 'Unknown costs retain the reserve. Counters use UTC and local device storage.' })}</div>
        ${action('check_spending', 'Check limits and usage', 'fa-chart-simple')}
        <div role="status" class="vfx-span" id="VectFox_spending_status"></div>
        </div></section>`;
}

async function showBackups() {
    const account = getCurrentUserHandle();
    if (!account) throw new Error('Account unavailable');
    const rows = await listBackups(account);
    const body = document.createElement('div');
    for (const row of rows.sort((a, b) => b.at - a.at)) {
        const line = document.createElement('div');
        line.className = 'vfx-stack';
        const download = document.createElement('button');
        const remove = document.createElement('button');
        download.className = remove.className = 'vfx-btn';
        download.textContent = 'Download JSON';
        remove.textContent = 'Delete local copy';
        download.onclick = async () => {
            if (getCurrentUserHandle() === account) downloadExport(new Blob([row.bytes], { type: 'application/json' }), 'vecttauri-' + row.name);
        };
        remove.onclick = async () => {
            if (await confirmPopup([{ text: 'Delete this backup from this device?', name: row.name }], { okButton: 'Delete', isDestructive: true })) {
                if (getCurrentUserHandle() !== account) return;
                await deleteBackup(row.key);
                line.remove();
            }
        };
        line.append(row.name + ' · ' + row.count + ' · ' + new Date(row.at).toLocaleString(), download, remove);
        body.append(line);
    }
    await noticePopup([{ text: rows.length ? 'Download the JSON and restore it using Import in the database browser.' : 'No local backups yet.' }], { body });
}

export function bindRpOptions(settings) {
    const element = key => document.getElementById('VectFox_' + key);
    const language = element('ui_language');
    language.value = settings.ui_language === 'fr' ? 'fr' : 'en';
    const translate = () => localizePanel(element('settings'), language.value);
    if (language.value === 'fr') translate();
    language.onchange = () => {
        settings.ui_language = language.value;
        saveSettingsDebounced();
        translate();
    };
    for (const [key] of flags) {
        const box = element(key);
        box.checked = settings[key] === true;
        box.onchange = () => { settings[key] = box.checked; saveSettingsDebounced(); };
    }
    for (const [key, , max] of numbers) {
        bindNumberSetting(settings, { id: 'VectFox_' + key, key, initial: settings[key] ?? (max ? 1000 : 0), isInteger: Boolean(max) });
    }
    const profile = element('eventbase_simple_profile_id');
    function availableProfiles() {
        try { return listConnectionProfileChoices().filter(row => row.isSupported); }
        catch { return []; }
    }
    function profiles() {
        const choices = availableProfiles();
        profile.options.length = 1;
        const id = settings.eventbase_simple_profile_id;
        if (id && !choices.some(row => row.id === id)) choices.unshift({ id, name: 'Unavailable profile' });
        for (const row of choices) {
            const option = document.createElement('option');
            option.value = row.id;
            option.textContent = row.name;
            profile.append(option);
        }
        profile.value = id || '';
    }
    profiles();
    profile.onfocus = profiles;
    profile.onchange = () => { settings.eventbase_simple_profile_id = profile.value; saveSettingsDebounced(); };
    function checkSpending() {
        const usage = spendingSummary();
        const problems = [];
        const reserve = settings.llm_call_reserve_usd;
        if ((settings.llm_daily_limit_usd || settings.llm_monthly_limit_usd) && !globalThis.navigator?.locks) {
            problems.push('Web Locks unavailable. Limited calls will be blocked.');
        }
        for (const limit of [settings.llm_daily_limit_usd, settings.llm_monthly_limit_usd]) {
            if (limit > 0 && (!(reserve > 0) || reserve > limit)) problems.push('Check the per-call reserve against the limit.');
        }
        if (settings.eventbase_simple_profile_id && !availableProfiles().some(row => row.isSupported && row.id === settings.eventbase_simple_profile_id)) problems.push('Choose an available extraction profile.');
        element('spending_status').textContent = [...new Set(problems), usage
            ? `UTC · Day $${usage.dayUsd.toFixed(5)} · Month $${usage.monthUsd.toFixed(5)} · Unpriced calls ${usage.unknownCalls}`
            : 'Local counters unavailable.'].join(' ');
    }
    element('check_spending').onclick = checkSpending;
    for (const [key] of numbers) element(key).addEventListener('change', checkSpending);
    profile.addEventListener('change', checkSpending);
    checkSpending();
    const status = element('backup_status');
    const running = new Set();
    async function backup(id) {
        const own = collectionInUse(settings).collection;
        if (!own || (id && own.collectionId !== id)) {
            if (!id) status.textContent = 'Select an EventBase collection first.';
            return;
        }
        const account = getCurrentUserHandle();
        if (!account || !own.registryKey) throw new Error('Backup identity unavailable');
        const key = JSON.stringify([account, own.registryKey]);
        if (running.has(key)) return;
        running.add(key);
        try {
            const current = () => getCurrentUserHandle() === account && collectionInUse(settings).collection?.registryKey === own.registryKey
                && (!id || settings.eventbase_auto_backup);
            const saved = await saveBackup({ account, key, automatic: Boolean(id), current,
                exportData: () => exportCollection(own.collectionId, settings, { quiet: true }) });
            if (saved) status.textContent = 'Local backup saved · ' + new Date().toLocaleString();
        } finally {
            running.delete(key);
        }
    }
    const failed = () => { status.textContent = 'Backup unavailable. Check storage and collection export. Previous copies remain.'; };
    element('backup_now').onclick = () => backup().catch(failed);
    element('backup_list').onclick = () => showBackups().catch(failed);
    document.addEventListener('vectfox:eventbase-synced', ({ detail }) => {
        if (settings.eventbase_auto_backup && detail?.collectionId && detail.windowsProcessed > 0) void backup(detail.collectionId).catch(failed);
    });
}
