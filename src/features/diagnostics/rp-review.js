import { contextUsage, observeReview, reviewSample } from '../../shared/context-report.js';
import { button, field, grid, input, notice, resultList, stack } from '../../shared/gui-dna/gui-dna-core.js';
import { semanticReport } from '../../shared/rp-semantic.js';
import { socialReport } from '../../shared/rp-social.js';
import { timelineReport } from '../../shared/rp-timeline.js';

const tools = [
    ['story', 'Review story', 'fa-book-open'],
    ['books', 'Check lorebooks', 'fa-book'],
    ['tokens', 'Count block tokens', 'fa-calculator'],
    ['history', 'Token history', 'fa-chart-line'],
];

const control = ([key, text, icon]) => button({ text, icon, data: { 'rp-review': key } });

export function reviewMarkup() {
    return stack([
        grid(tools.map(tool => field([control(tool)])), { isPair: true }),
        notice({ text: 'Compare by meaning sends up to 8 memories and 16 World Info passages to your embedding provider. Charges may apply.' }),
        control(['semantic', 'Compare by meaning', 'fa-brain']),
        input({ id: 'vectfox_review_filter', title: 'Search review', placeholder: 'Filter by name, event or date' }),
        '<div data-rp-results aria-live="polite"></div>',
    ]);
}

export function storyReview(records, messages, current, world) {
    if (!Array.isArray(records) || !Array.isArray(messages)) throw new Error('Missing story');
    const onBranch = current(messages);
    const verified = records.filter(record => record && onBranch(record))
        .sort((a, b) => a.source_window_end - b.source_window_end);
    const recent = verified.slice(-100);
    const { timeline, threads } = timelineReport(recent, world);
    return [
        ['Current branch', [{ text: 'Verified events', name: `${verified.length} / ${records.length}` },
            { text: 'Recent events reviewed', name: String(recent.length) }]],
        ['Relationships and knowledge', socialReport(recent)],
        ['Timeline and changes', timeline],
        ['Threads and consequences within the reviewed events', threads],
    ];
}

async function reviewStory(settings, world, signal) {
    const [{ collectionInUse, listStoryEvents, branchCheck }, { storyMessages }, { getChatUUID }] = await Promise.all([
        import('../eventbase/index.js'), import('../../shared/chat-messages.js'), import('../../shared/collection-ids.js'),
    ]);
    const uuid = getChatUUID();
    const own = collectionInUse(settings).collection;
    if (!uuid || !own) return [['Story', [{ name: 'Select an EventBase collection for this chat.' }]]];
    if (signal.aborted) return [];
    const records = await listStoryEvents(own.collectionId, settings);
    if (signal.aborted || getChatUUID() !== uuid || collectionInUse(settings).collection?.registryKey !== own.registryKey) return [];
    return storyReview(records, storyMessages(), branchCheck, world);
}

async function reviewTokens(sample, signal) {
    const { getTokenCountAsync } = await import('../../sillytavern/tokenizers.js');
    const lines = [];
    const labels = { eventBase: 'EventBase / StoryArc', recap: 'Recent memory', pins: 'Core Facts', state: 'Story State', world: 'World Info' };
    for (const [key, text] of Object.entries({ ...sample.texts, world: sample.world })) {
        if (signal.aborted) return [];
        const count = text ? await getTokenCountAsync(text) : null;
        lines.push({ text: labels[key], name: Number.isFinite(count) ? String(count) : '—' });
    }
    return [['Host tokenizer · individual blocks before final trimming', lines]];
}

async function runReview(key, settings, signal) {
    const sample = reviewSample();
    if (key === 'history') {
        return [['Last 20 generations in this chat', contextUsage().reverse().map(row => ({
            text: `#${row.index} · ${row.estimated ? '≈ ' : ''}${row.total ?? '—'} / ${row.limit ?? '—'} tokens`,
            name: `${row.repeatedCount}/${row.events} repeated · ≈ ${row.saved} saved`,
            utilization: row.limit && row.total != null ? Math.round(row.total / row.limit * 100) : null,
        }))]];
    }
    if (key === 'story') return reviewStory(settings, sample?.world ?? '', signal);
    if (key === 'books') {
        const { loreHealth } = await import('../lorebase/index.js');
        return signal.aborted ? [] : [['Chat lorebooks', await loreHealth()]];
    }
    if (!sample) return [['Last reply', [{ name: 'Generate a reply in this chat first.' }]]];
    if (key === 'tokens') return reviewTokens(sample, signal);
    if (key !== 'semantic') return [];
    const { getQueryVectors } = await import('../vector-backend/index.js');
    return [['Similarity only · no automatic removal', await semanticReport(sample.summaries, sample.world, settings, getQueryVectors, { signal })]];
}

export function bindReview(root, settings) {
    const output = root.querySelector('[data-rp-results]');
    const filter = root.querySelector('#vectfox_review_filter');
    let sections = [];
    let job;
    function draw() {
        const term = filter.value.trim().toLowerCase();
        output.innerHTML = sections.map(([title, rows]) => {
            const lines = rows.filter(row => [row.text, row.name].some(value => String(value ?? '').toLowerCase().includes(term)));
            if (lines.some(row => Number.isFinite(row.utilization))) {
                return resultList({ heading: { text: title } }) + lines.map(row => {
                    const bar = Number.isFinite(row.utilization)
                        ? `<progress class="vfx-context-meter" aria-label="Input used · ${row.utilization}%" value="${Math.min(100, row.utilization)}" max="100"></progress>`
                        : '';
                    return resultList({ lines: [row] }) + bar;
                }).join('');
            }
            return resultList({ heading: { text: title }, lines: lines.length ? lines : [{ name: term ? 'No match' : 'No records' }] });
        }).join('');
    }
    function clear() {
        job?.abort();
        sections = [];
        filter.value = '';
        output.textContent = '';
    }
    const unsubscribe = observeReview(clear);
    filter.addEventListener('input', draw);
    root.addEventListener('click', async event => {
        const key = event.target.closest('[data-rp-review]')?.dataset.rpReview;
        if (!key) return;
        clear();
        job = new AbortController();
        const { signal } = job;
        output.textContent = 'Reading…';
        try {
            const result = await runReview(key, settings, signal);
            if (signal.aborted) return;
            sections = result;
            draw();
        } catch {
            if (!signal.aborted) output.textContent = 'Review unavailable. Check the current chat and backend.';
        }
    });
    return () => { unsubscribe(); clear(); };
}
