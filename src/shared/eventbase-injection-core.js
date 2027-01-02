/**
 * ============================================================================
 * EVENTBASE INJECTION CORE
 * ============================================================================
 * Formats retrieved EventRecord objects, StoryArc lines, and Core Facts blocks
 * into prompt strings for injection. Formatters stay pure; callers pass byte
 * targets (formatStoryArcForInjection's maxBytes, formatCoreFactsBlock's maxBytes)
 * when a scene/profile or shared budget applies, and formatRetrievedMemories
 * applies the EventBase target around these formatters.
 *
 * Stored events are untrusted data (a collection can be imported, like a card or
 * a lorebook): every formatter neutralizes host macros and memory-block wrapper
 * tags in event text, and keeps it from forging block lines (D2/D4 of the
 * 22/12 audit). User-supplied framing and RAG context are added by the caller
 * and stay untouched.
 * ============================================================================
 */

import { storyNowForBlock, relativeStoryTimeLabel } from './story-time.js';

// ---------------------------------------------------------------------------
// Untrusted event text (D2: macros, D4: wrapper and structure)
// ---------------------------------------------------------------------------

/**
 * Wrapper tags always protected, whatever `rag_xml_tag` is set to: the default memory
 * tag, the Summarizer's own tag, and the generic `memory` name the audit names (a stale
 * or imported configuration may have wrapped the block in it, and an event must not
 * close any of them).
 */
const BUILTIN_WRAPPER_TAGS = ['VectFoxMemory', 'VectFoxSummarizer', 'memory'];

const _regexEscaped = text => String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * The wrapper tag names event text must not open or close for these settings: the
 * default memory tag, the generic `memory` name, the Summarizer tag, and the
 * configured `rag_xml_tag` when set. A configured tag is trimmed of spaces and
 * accidental angle brackets so `memory` protects `</memory>` and `</MEMORY>` alike.
 * @param {{rag_xml_tag?: string}|null|undefined} [settings]
 * @returns {string[]}
 */
export function eventWrapperTagNames(settings) {
    const configured = String(settings?.rag_xml_tag ?? '')
        .trim()
        .replace(/^<\s*\/?\s*/, '')
        .replace(/\s*\/?>$/, '')
        .trim();
    return [...new Set([...BUILTIN_WRAPPER_TAGS, ...(configured ? [configured] : [])])];
}

/**
 * Split every run of two or more braces with spaces: the host's macro engine looks
 * for `{{...}}`, so `{{user}}` becomes `{ {user} }` and runs nothing while the
 * original text stays readable. Single braces and ordinary prose are unchanged.
 * @param {string} text
 * @returns {string}
 */
function _defuseMacros(text) {
    return text
        .replace(/\{{2,}/g, braces => braces.split('').join(' '))
        .replace(/\}{2,}/g, braces => braces.split('').join(' '));
}

/**
 * Escape the angle brackets of every opening or closing tag whose name is one of
 * the protected wrappers (`</memory>` → `&lt;/memory&gt;`), so event text can
 * neither close a block nor open a fake one. Other markup, such as `<i>`, is left
 * alone. A tag whose closing `>` is missing or followed by attributes still loses
 * its opening `<` and cannot be read as a tag.
 * @param {string} text
 * @param {string[]} tags
 * @returns {string}
 */
function _defuseWrapperTags(text, tags) {
    if (!tags?.length) return text;
    const names = [...new Set(tags)].filter(Boolean).sort((a, b) => b.length - a.length).map(_regexEscaped).join('|');
    if (!names) return text;
    const wrapperTag = new RegExp(`<\\s*\\/?\\s*(?:${names})(?![\\w:.-])(?:\\s*>)?`, 'gi');
    return text.replace(wrapperTag, tag => tag.replace(/</g, '&lt;').replace(/>/g, '&gt;'));
}

/** Every kind of line break a reader or model can see: CR/LF, Unicode separators, VT, FF, NEL. */
const _LINE_BREAKS = /[\r\n\u2028\u2029\v\f\u0085]/;
const _LINE_BREAK_RUN = /[ \t]*[\r\n\u2028\u2029\v\f\u0085]+[ \t]*/g;
/** Raw line separators JSON.stringify leaves unescaped; folded so a string never looks like a new line. */
const _UNESCAPED_JSON_LINE_BREAKS = /[\u2028\u2029\u0085]/g;

/**
 * One event-derived value (or a whole formatted line) made safe for a single-line
 * block: macros and protected wrapper tags are neutralized, and line breaks are
 * folded to one space so event text cannot start a structure line (a fake
 * `# Event 2`, `summary:` or `- #N:` line). Text without line breaks, macros or a
 * protected tag is returned unchanged.
 * @param {unknown} value
 * @param {string[]} [tags] - Wrapper names, from eventWrapperTagNames
 * @returns {string}
 */
export function sanitizeEventLine(value, tags = BUILTIN_WRAPPER_TAGS) {
    const text = _defuseWrapperTags(_defuseMacros(String(value ?? '')), tags);
    if (!_LINE_BREAKS.test(text)) return text;
    return text.replace(_LINE_BREAK_RUN, ' ').replace(/^ +| +$/g, '');
}

/**
 * A JSON value with event text neutralized: macros and protected wrapper tags are
 * defused; JSON.stringify escapes quotes and line breaks, so no string can break
 * the array or forge a structure line. Recurses through arrays and plain objects
 * (an imported field can hold either).
 * @param {unknown} value
 * @param {string[]} tags
 * @returns {unknown}
 */
function _sanitizeJsonValue(value, tags) {
    if (typeof value === 'string') {
        return _defuseWrapperTags(_defuseMacros(value), tags).replace(_UNESCAPED_JSON_LINE_BREAKS, ' ');
    }
    if (Array.isArray(value)) return value.map(item => _sanitizeJsonValue(item, tags));
    if (value && typeof value === 'object') {
        return Object.fromEntries(Object.entries(value).map(([key, item]) => [
            _defuseWrapperTags(_defuseMacros(key), tags).replace(_UNESCAPED_JSON_LINE_BREAKS, ' '),
            _sanitizeJsonValue(item, tags),
        ]));
    }
    return value;
}

/** One cleaned event row prepared for the JSON formats. */
function _sanitizeJsonRow(row, tags) {
    return Object.fromEntries(Object.entries(row).map(([key, value]) => [key, _sanitizeJsonValue(value, tags)]));
}

/** Every line of an event block sanitized as a single line. */
const _sanitizeEventLines = (lines, tags) => lines.map(line => sanitizeEventLine(line, tags));

/**
 * An entity name kept from starting its mapping line as a block structure line:
 * `- #999: forged` becomes `\- #999: forged` and `# Event 2` becomes `\# Event 2`,
 * while ordinary names are returned untouched. (Only StoryArc's entity-name lines
 * start with event-derived text; every other structure line has a fixed prefix.)
 * @param {unknown} name
 * @returns {string}
 */
function _structureSafeEntityName(name) {
    return String(name ?? '')
        .replace(/^(\s*)(-)(?=\s*#)/, '$1\\$2')
        .replace(/^(\s*)(#)/, '$1\\$2');
}

// ---------------------------------------------------------------------------
// Relative story time
// ---------------------------------------------------------------------------

/**
 * Per-event relative-time labels ("3 days earlier"), measured against the newest
 * parseable DateTime in the block (needs 2+ dated events). Returns all-empty labels
 * when the setting is off, when the block mixes conversation frames (archive /
 * cross-chat timelines are not comparable), or when no DateTime parses.
 * @param {object[]} events
 * @param {object} [settings]
 * @returns {string[]} one label per event ('' = none)
 */
function _relativeTimeLabels(events, settings) {
    const none = events.map(() => '');
    if (settings?.eventbase_relative_time === false) return none;
    if (new Set(events.map(e => e._sortFrame ?? '__default__')).size > 1) return none;
    const now = storyNowForBlock(events.map(e => e.DateTime));
    if (now === null) return none;
    return events.map(e => relativeStoryTimeLabel(e.DateTime, now));
}

// ---------------------------------------------------------------------------
// JSON format
// ---------------------------------------------------------------------------

/**
 * Extract the summary line from an event's stored embed text.
 * The text is built by buildEmbedText() and starts with "[event_type] summary"
 * on its first line. Strips the bracketed event_type prefix.
 * @param {string} text
 * @returns {string}
 */
export function eventSummaryFromText(text) {
    if (!text) return '';
    const firstLine = String(text).split('\n')[0];
    const match = firstLine.match(/^\[[^\]]+\]\s*(.*)$/);
    return match ? match[1] : firstLine;
}

/**
 * Strip internal scoring/ingestion fields that should not be injected.
 * Returns only the canonical EventRecord fields (schema 1.4, without dead factions).
 * @param {object} event
 * @param {string} [timeAgo]
 * @returns {object}
 */
function _cleanEventForInjection(event, timeAgo = '') {
    const hints = [...(event.state_hints ?? [])];
    if (Array.isArray(event.informed_characters) && event.informed_characters.length) {
        hints.push(audienceCue(event));
    }
    return {
        event_type: event.event_type,
        // Relative retrieval-relevance rank within this injected batch (1 = closest
        // match to the current moment). Stamped from score order before the
        // chronological re-sort. A rank, NOT the raw score — the raw _finalScore is
        // uncalibrated and its scale shifts across backends, so it would mislead.
        context_relevance_rank: event._contextRelevanceRank != null
            ? `${event._contextRelevanceRank} of ${event._contextRelevanceTotal}`
            : null,
        importance: event.importance,
        message_order: event.source_window_end ?? null,
        summary: eventSummaryFromText(event.text),
        DateTime: event.DateTime || null,
        scene_time: event.scene_time || '',
        ...(timeAgo ? { time_ago: timeAgo } : {}),
        cause: event.cause || '',
        result: event.result || '',
        characters: event.characters || [],
        locations: event.locations || [],
        items: event.items || [],
        concepts: event.concepts || [],
        keywords: event.keywords || [],
        ...(event.thread_status?.length ? { thread_status: event.thread_status } : { open_threads: event.open_threads || [] }),
        ...(hints.length ? { state_hints: hints } : {}),
        should_persist: event.should_persist === true,
        ...(typeof event._changedSince === 'number' ? { changed_since: `msg ${event._changedSince} (may be outdated)` } : {}),
        ...(_isNotPresentMarked(event) ? { not_present: `${event._notPresent.join(', ')} (may not know this)` } : {}),
        ...(event._supersededBy ? { superseded_by: _updateMarkText(event._supersededBy) } : {}),
        ...(event._updates ? { updates: _updateMarkText(event._updates) } : {}),
    };
}

/**
 * One update mark as the prompt shows it: "msg 40", or "msg 40 — <summary>" when the referenced event is not in
 * the block. The summary is one line; newlines in a stored summary are folded to spaces.
 * @param {{position: number, summary?: string}} mark
 * @returns {string}
 */
function _updateMarkText(mark) {
    if (!mark || !Number.isSafeInteger(mark.position) || mark.position < 0) return '';
    const summary = typeof mark.summary === 'string' ? mark.summary.trim().replace(/\s+/gu, ' ') : '';
    return summary ? `msg ${mark.position} — ${summary}` : `msg ${mark.position}`;
}

/**
 * Format events as a JSON array string.
 * @param {object[]} events
 * @param {string[]} [labels]
 * @param {boolean} [compact] - Omit empty fields and pretty printing
 * @param {string[]} [tags] - Wrapper tag names to neutralize in event text
 * @returns {string}
 */
function _formatAsJson(events, labels = [], compact = false, tags = BUILTIN_WRAPPER_TAGS) {
    const rows = events.map((e, i) => _sanitizeJsonRow(_cleanEventForInjection(e, labels?.[i]), tags));
    if (!compact) return JSON.stringify(rows, null, 2);
    // Drop only missing fields. In particular keep message 0 and explicit false.
    return JSON.stringify(rows.map(row => Object.fromEntries(Object.entries(row)
        .filter(([, value]) => value != null && value !== '' && !(Array.isArray(value) && !value.length)))));
}

// ---------------------------------------------------------------------------
// Dense text format
// ---------------------------------------------------------------------------

/**
 * @param {unknown} value
 * @returns {string}
 */
function _stringifyList(value) {
    if (!Array.isArray(value) || value.length === 0) return '-';
    return value.map(v => String(v)).join(', ');
}

/**
 * Format the shared leading lines of a dense-text or summary-only event block.
 * @param {object} event
 * @param {number} idx
 * @param {string} [label]
 * @param {boolean} includeEventTypeAndImportance - Dense text; summary-only otherwise, which marks a possibly
 *   outdated event at the end of its summary line instead of on a line of its own
 * @param {number} [changedSince] - Where a later event that may have outdated it is
 * @param {string[]} [notPresent] - Recent characters who may lack this knowledge
 * @returns {string[]}
 */
function _formatEventHeaderLines(event, idx, label, includeEventTypeAndImportance, changedSince, notPresent) {
    const isChanged = typeof changedSince === 'number';
    const isNotPresent = Array.isArray(notPresent) && notPresent.length > 0;
    const lines = [
        `# Event ${idx + 1}`,
        `context_relevance_rank: ${event.context_relevance_rank || '-'}`,
    ];
    if (includeEventTypeAndImportance) {
        lines.push(
            `event_type: ${event.event_type || '-'}`,
            `importance: ${event.importance ?? '-'}`,
        );
    }
    lines.push(
        `message_order: ${event.message_order ?? '-'}`,
        ...(isChanged && includeEventTypeAndImportance ? [`changed_since: ${event.changed_since}`] : []),
        ...(isNotPresent && includeEventTypeAndImportance ? [`not_present: ${event.not_present}`] : []),
        ...(includeEventTypeAndImportance && event.superseded_by ? [`superseded_by: ${event.superseded_by}`] : []),
        ...(includeEventTypeAndImportance && event.updates ? [`updates: ${event.updates}`] : []),
        `summary: ${event.summary || '-'}${isChanged && !includeEventTypeAndImportance ? _changedSinceMention(changedSince) : ''}${isNotPresent && !includeEventTypeAndImportance ? _notPresentMention(notPresent) : ''}${!includeEventTypeAndImportance && event.superseded_by ? ` (superseded by ${event.superseded_by})` : ''}${!includeEventTypeAndImportance && event.updates ? ` (updates ${event.updates})` : ''}`,
        `DateTime: ${event.DateTime || '-'}${label && event.DateTime ? ` (${label})` : ''}`,
        `scene_time: ${event.scene_time || '-'}`,
    );
    return lines;
}

/**
 * Format events as schema-1.4 dense text lines (one field per line).
 * @param {object[]} events
 * @param {string[]} [labels]
 * @param {string[]} [tags] - Wrapper tag names to neutralize in event text
 * @returns {string}
 */
function _formatAsDenseText(events, labels = [], tags = BUILTIN_WRAPPER_TAGS) {
    return events.map((rawEvent, idx) => {
        const event = _cleanEventForInjection(rawEvent);
        const lines = [
            ..._formatEventHeaderLines(event, idx, labels?.[idx], true, rawEvent._changedSince, rawEvent._notPresent),
            `cause: ${event.cause || '-'}`,
            `result: ${event.result || '-'}`,
            `characters: ${_stringifyList(event.characters)}`,
            `locations: ${_stringifyList(event.locations)}`,
            `items: ${_stringifyList(event.items)}`,
            `concepts: ${_stringifyList(event.concepts)}`,
            `keywords: ${_stringifyList(event.keywords)}`,
            ...(event.state_hints ? [`state_hints: ${event.state_hints.join(' ')}`] : []),
            event.thread_status ? `thread_status: ${event.thread_status.join('; ')}` : `open_threads: ${_stringifyList(event.open_threads)}`,
            `should_persist: ${event.should_persist ? 'true' : 'false'}`,
        ];
        return _sanitizeEventLines(lines, tags).join('\n');
    }).join('\n\n');
}

/**
 * An event's position in the conversation, as its story line shows it.
 * @param {object} event
 * @returns {number|undefined}
 */
export function storyLinePosition(event) {
    return event.source_window_start ?? event.source_window_end;
}

/**
 * One event as a single line under a given label: cause, summary and result.
 * @param {object} event
 * @param {string} label - What follows the #
 * @returns {string}
 */
export function formatLabelledStoryLine(event, label) {
    const parts = [event.cause, eventSummaryFromText(event.text), event.result].filter(Boolean);
    return sanitizeEventLine(`- #${label}: ${parts.join(' ')}`);
}

/**
 * One event as a single line: its position in the conversation, then cause, summary and
 * result, then when and where it happened, as far as the event records them.
 * @param {object} event
 * @returns {string}
 */
export function formatStoryLine(event) {
    return sanitizeEventLine(`${formatLabelledStoryLine(event, storyLinePosition(event) ?? '?')}${_whenAndWhere(event)}`);
}

/**
 * When and where an event happened, as its stored fields say: the story's DateTime and
 * scene_time, then its locations. Empty when it records none of them.
 * @param {object} event
 * @returns {string}
 */
function _whenAndWhere(event) {
    const when = [...new Set([event.DateTime, event.scene_time].filter(Boolean))].join(', ');
    const where = (Array.isArray(event.locations) ? event.locations : []).filter(Boolean).join(', ');
    const parts = [when && `when: ${when}`, where && `where: ${where}`].filter(Boolean);
    return parts.length ? ` (${parts.join('; ')})` : '';
}

/**
 * Format events as summary + DateTime only — minimal prompt footprint.
 * @param {object[]} events
 * @param {string[]} [labels]
 * @param {string[]} [tags] - Wrapper tag names to neutralize in event text
 * @returns {string}
 */
function _formatAsSummaryOnly(events, labels = [], tags = BUILTIN_WRAPPER_TAGS) {
    return events.map((rawEvent, idx) => {
        const event = _cleanEventForInjection(rawEvent);
        const lines = _formatEventHeaderLines(event, idx, labels?.[idx], false, rawEvent._changedSince, rawEvent._notPresent);
        if (event.state_hints) lines.push(`state_hints: ${event.state_hints.join(' ')}`);
        if (event.thread_status) lines.push(`thread_status: ${event.thread_status.join('; ')}`);
        return _sanitizeEventLines(lines, tags).join('\n');
    }).join('\n\n');
}

// ---------------------------------------------------------------------------
// Presentation order
// ---------------------------------------------------------------------------

/**
 * One-line instruction prepended to every injected block so the model knows the
 * events are in chronological order and which field encodes it.
 */
const INJECTION_HEADER =
    'Past events, ordered oldest → newest by message_order (position in the conversation). '
    + "Use each event's DateTime/scene_time to place it on the story timeline. "
    + 'context_relevance_rank shows how closely each event matches the current moment '
    + '(1 = closest match) — this is retrieval relevance, NOT story importance '
    + '(see the separate importance field for how significant the event is).';

/** Appended to the header only when at least one event carries a relative label. */
const RELATIVE_TIME_NOTE =
    'time_ago / "(… earlier)" is measured against the latest dated event in this block, '
    + 'not against real-world time.';

/** Appended to the header only when at least one event is marked as possibly outdated. */
const CHANGED_SINCE_NOTE =
    'changed_since / "(changed since msg N …)" marks an event that may be outdated: '
    + 'a later event about the same people or item exists at msg N.';

/** Appended only when a character may lack knowledge of an event. */
const NOT_PRESENT_NOTE =
    'not_present marks uncertain knowledge. Let those characters act on this only if the story shows they learned it. A mention alone proves nothing.';

/** Appended only when an event is marked as superseded or as changing an earlier event. */
const UPDATE_NOTE =
    'superseded_by names the newest event that changed this one; treat it as current. '
    + 'Other events that changed it, when shown, are earlier branches. '
    + 'updates names the earlier event a record changes. A summary after "—" belongs to the named event.';

/**
 * Whether an event carries characters who may lack this knowledge.
 * @param {object} event
 * @returns {boolean}
 */
function _isNotPresentMarked(event) {
    return Array.isArray(event._notPresent) && event._notPresent.length > 0;
}

/**
 * The end-of-line mention of the characters who may lack this knowledge.
 * @param {string[]} names
 * @returns {string}
 */
function _notPresentMention(names) {
    return ` (${names.join(', ')} may not know this)`;
}

/**
 * The end-of-line mention of an event a later one may have outdated.
 * @param {number} position - Where the later event is
 * @returns {string}
 */
function _changedSinceMention(position) {
    return ` (changed since msg ${position}, may be outdated)`;
}

/**
 * Copies of the events, each carrying its marks, so they survive the presentation re-sort: the position of the later
 * event that may have outdated it, and the characters who may lack this knowledge.
 * @param {object[]} events
 * @param {{changedSince?: Array<number|null>, notPresent?: Array<string[]|null>}} marks - One entry per event, in the
 *   events' order
 * @returns {object[]}
 */
function _withMarks(events, { changedSince, notPresent } = {}) {
    return events.map((event, i) => {
        const isChanged = typeof changedSince?.[i] === 'number';
        const isNotPresent = Array.isArray(notPresent?.[i]) && notPresent[i].length > 0;
        if (!isChanged && !isNotPresent) return event;
        return {
            ...event,
            ...(isChanged ? { _changedSince: changedSince[i] } : {}),
            ...(isNotPresent ? { _notPresent: notPresent[i] } : {}),
        };
    });
}

/**
 * Re-order retrieved events for presentation: chronological, oldest → newest.
 *
 * @param {object[]} events
 * @returns {object[]} new array, same members, presentation order
 */
function _orderEventsForPresentation(events) {
    const byWindow = (a, b) => {
        const av = typeof a.source_window_end === 'number' ? a.source_window_end : Infinity;
        const bv = typeof b.source_window_end === 'number' ? b.source_window_end : Infinity;
        return av - bv;
    };

    // Fast path: a single (or absent) frame — no cross-conversation risk.
    const frames = new Set(events.map(e => e._sortFrame ?? '__default__'));
    if (frames.size <= 1) {
        return [...events].sort(byWindow);
    }

    const groups = new Map();
    for (const e of events) {
        const key = e._sortFrame ?? '__default__';
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(e);
    }

    // A frame's timeline position = the newest real-world send time it contains.
    const frameAnchor = (list) => {
        let max = -Infinity;
        for (const e of list) {
            const t = e.real_world_date ? Date.parse(e.real_world_date) : NaN;
            if (!Number.isNaN(t) && t > max) max = t;
        }
        return max;
    };

    return [...groups.values()]
        .map(list => ({ list: [...list].sort(byWindow), anchor: frameAnchor(list) }))
        .sort((a, b) => a.anchor - b.anchor)
        .flatMap(g => g.list);
}

// ---------------------------------------------------------------------------
// StoryArc block
// ---------------------------------------------------------------------------

const STORY_LINE_NOTE = 'Each line starts with its position in the conversation: a smaller # happened earlier. Do not quote these numbers.';

const STORY_ARC_HEADER_BY_SHAPE = {
    scene: `Earlier events tied to this moment, oldest → newest. ${STORY_LINE_NOTE}`,
    first_time: `The earliest recorded events about this, oldest → newest, with the events closest to what is being asked. ${STORY_LINE_NOTE}`,
    last_time: `The latest recorded events about this, oldest → newest, with the events closest to what is being asked. ${STORY_LINE_NOTE}`,
    chain: `The events of this thread, oldest → newest. ${STORY_LINE_NOTE}`,
    why: `The events leading up to this, oldest → newest, each with its cause. ${STORY_LINE_NOTE}`,
    bigger_plot: `Events connected to this matter, oldest → newest. ${STORY_LINE_NOTE}`,
    current: `The latest events of this thread, newest → oldest. ${STORY_LINE_NOTE}`,
};

/**
 * Whether a memory block is StoryArc's, by the note every StoryArc header ends with. Block size sets how many lines
 * such a block has, on an ordinary turn too, where Events per reply sets the length of any other memory block.
 *
 * @param {string} text - The memory block, as placed in the prompt
 * @returns {boolean}
 */
export function isStoryArcBlock(text) {
    return text.includes(STORY_LINE_NOTE);
}

const UNPROVEN_NOTES = new Map([['belief', 'Character belief. May be mistaken.'], ['report', 'Reported account. Unconfirmed.']]);
/** What a line says of an event known by a belief or a report, by its state_basis; '' for one the story shows. */
export const unprovenNoteOf = event => UNPROVEN_NOTES.get(event?.state_basis) ?? '';

const MAX_LATER_NAMES = 8;
const isPlainName = person => typeof person === 'string' && person.trim() && !/[<>\r\n]/u.test(person);

/** Who was told an event's secret later, each with the message, the first told first: `_informedLater`, from the memory block. */
function informedLaterText(event) {
    const later = (event._informedLater ?? []).filter(({ name }) => isPlainName(name));
    if (!later.length) return '';
    const shown = later.slice(0, MAX_LATER_NAMES).map(({ name, position }) => `${name} (msg ${position})`);
    if (later.length > shown.length) shown.push(`${later.length - shown.length} more`);
    return ` Informed later: ${shown.join(', ')}.`;
}

/** Who knows a private event, then and since, and whether it is a belief or a report. */
function audienceCue(event) {
    const people = event.informed_characters;
    if (!Array.isArray(people) || !people.length) return '';
    const valid = people.every(isPlainName);
    const label = event.state_basis === 'edited' ? 'Edited audience' : 'Informed then';
    const audience = valid ? label + ': ' + people.join(', ') : 'Private audience uncertain';
    const note = unprovenNoteOf(event);
    const check = event.state_basis === 'edited' ? ' Verify against the story.' : '';
    return `${audience}.${check}${informedLaterText(event)}${note ? ` ${note}` : ''} Others need separate evidence.`;
}

function arcAudience(event) {
    const cue = audienceCue(event);
    return cue ? ' (' + cue + ')' : '';
}

// Keep every link, all audience/state annotations and the position in story order.
// Only reduce details of verified older events. A why/chain query needs both causal fields.
function arcLine(event, shape, age) {
    if (!(age > 100) || event.importance >= 8 || event.thread_status?.length ||
        event.informed_characters?.length || !eventSummaryFromText(event.text)) return formatStoryLine(event);
    const compact = age > 500 && !['why', 'chain'].includes(shape)
        ? { ...event, cause: null } : event;
    return formatLabelledStoryLine(compact, storyLinePosition(event) ?? '?');
}

const _arcEncoder = new TextEncoder();
const _arcBytes = text => _arcEncoder.encode(text).length;

/**
 * Format a StoryArc recipe's events as one short line each, under a header that
 * says what the block is.
 *
 * With a finite `maxBytes` (a scene/profile share or the shared budget's remaining
 * room) the block keeps its header and whole event lines only, in presentation order.
 * A line is never cut; the first line is kept even when it alone exceeds the target
 * (the protected minimum), and the returned `budget` counts the kept and dropped
 * bytes around that target. Without `maxBytes` the output is unchanged and the
 * result carries only the three original fields.
 *
 * @param {object[]} events - In time order
 * @param {string} shape - The question shape the router chose
 * @param {{name: string, keptName: string}[]} [entityNames] - Other names the player used, which the lines write as the kept name, but where they quote them
 * @param {object} [options]
 * @param {Array<number|null>} [options.changedSince]
 * @param {Array<string[]|null>} [options.notPresent]
 * @param {(event: object) => number} [options.arcAgeAt]
 * @param {number} [options.maxBytes] - UTF-8 byte target for the block text; finite only when a budget applies
 * @param {string} [options.xmlTag] - The configured memory tag (`rag_xml_tag`), whose tags event text must not forge;
 *   `options.rag_xml_tag` is accepted as the same value
 * @param {{rag_xml_tag?: string}} [options.settings] - Alternatively, the settings holding `rag_xml_tag`
 * @param {(text: string) => string[]} [options.everydayWordNotesFor] - The lines saying who each everyday word the
 *   event lines hold means, which the block shows after the entity-name lines; a callback since src/shared/ never
 *   imports a feature (everydayWordNotes in story-arc-entity-core.js)
 * @returns {{text: string, includedCount: number, requestedCount: number, keptIndexes?: number[], budget?: object}}
 */
export function formatStoryArcForInjection(events, shape, entityNames = [], { changedSince, notPresent, arcAgeAt, maxBytes: maxBytesOption, xmlTag, rag_xml_tag: ragXmlTag, settings, everydayWordNotesFor } = {}) {
    if (!events?.length) {
        return { text: '', includedCount: 0, requestedCount: 0 };
    }
    const tags = eventWrapperTagNames({ rag_xml_tag: xmlTag ?? ragXmlTag ?? settings?.rag_xml_tag });
    const marked = _withMarks(events, { changedSince, notPresent });
    const inputIndex = new Map();
    marked.forEach((event, index) => { if (!inputIndex.has(event)) inputIndex.set(event, index); });
    const ordered = _orderEventsForPresentation(marked);
    const presentation = shape === 'current' ? [...ordered].reverse() : ordered;
    const rows = presentation
        .map(event => {
            const line = arcLine(event, shape, arcAgeAt?.(event))
                + arcAudience(event)
                + (event.state_hints?.length ? ` (${event.state_hints.join(' ')})` : '')
                + (event.thread_status?.length ? ` (${event.thread_status.join('; ')})` : '')
                + (typeof event._changedSince === 'number' ? _changedSinceMention(event._changedSince) : '')
                + (_isNotPresentMarked(event) ? _notPresentMention(event._notPresent) : '')
                + (event._supersededBy ? ` (superseded by ${_updateMarkText(event._supersededBy)})` : '')
                + (event._updates ? ` (updates ${_updateMarkText(event._updates)})` : '');
            return { index: inputIndex.get(event) ?? -1, line: sanitizeEventLine(line, tags) };
        });
    const header = [
        STORY_ARC_HEADER_BY_SHAPE[shape] ?? STORY_ARC_HEADER_BY_SHAPE.chain,
        ordered.some(event => typeof event._changedSince === 'number') && CHANGED_SINCE_NOTE,
        ordered.some(_isNotPresentMarked) && NOT_PRESENT_NOTE,
        ordered.some(event => event._supersededBy || event._updates) && UPDATE_NOTE,
    ].filter(Boolean).join(' ');
    const lines = rows.map(row => row.line);
    const wordNotes = typeof everydayWordNotesFor === 'function' ? everydayWordNotesFor(lines.join('\n')) : [];
    const headerLines = [
        header,
        ...entityNames.map(({ name, keptName }) => sanitizeEventLine(`${_structureSafeEntityName(name)} is written ${keptName} here, except inside quotation marks.`, tags)),
        ...wordNotes.map(note => sanitizeEventLine(note, tags)),
    ];
    const fullText = [...headerLines, ...lines].join('\n');
    if (typeof maxBytesOption !== 'number' || !Number.isFinite(maxBytesOption)) {
        return { text: fullText, includedCount: rows.length, requestedCount: events.length };
    }

    const maxBytes = Math.max(0, Math.floor(maxBytesOption));
    const headerBytes = _arcBytes(headerLines.join('\n'));
    let keptBytes = headerBytes;
    const keptRows = [];
    for (const row of rows) {
        const candidateBytes = keptBytes + 1 + _arcBytes(row.line);
        if (keptRows.length > 0 && candidateBytes > maxBytes) break;
        keptRows.push(row);
        keptBytes = candidateBytes;
        // The first event line (with the header) is the protected minimum: keep it whole
        // even past the target, and report the overage instead of dropping it silently.
        if (keptRows.length === 1 && keptBytes > maxBytes) break;
    }
    const keptText = [...headerLines, ...keptRows.map(row => row.line)].join('\n');
    const fullBytes = _arcBytes(fullText);
    const droppedCount = rows.length - keptRows.length;
    const overBytes = Math.max(0, keptBytes - maxBytes);
    const keptIndexes = [...new Set(keptRows.map(row => row.index))].filter(index => index >= 0).sort((a, b) => a - b);
    return {
        text: keptText,
        includedCount: keptRows.length,
        requestedCount: events.length,
        keptIndexes,
        budget: {
            maxBytes,
            bytes: keptBytes,
            fullBytes,
            droppedCount,
            droppedBytes: Math.max(0, fullBytes - keptBytes),
            overBytes,
            protectedOverBytes: overBytes > 0 && keptRows.length === 1 ? overBytes : 0,
        },
    };
}

// ---------------------------------------------------------------------------
// Main formatter
// ---------------------------------------------------------------------------

/**
 * Format retrieved events into a prompt injection string.
 * No hard cap is applied here; Top-K and retrieval filters control payload size.
 * Events are re-ordered chronologically for presentation before formatting.
 *
 * @param {object[]} events   - Re-ranked EventRecord objects (highest score first)
 * @param {object}   settings - VectTauri settings (format, relative time, configured `rag_xml_tag`)
 * @param {object}   [options]
 * @param {Array<number|null>} [options.changedSince] - Per event, in the events' order: where a later event about its
 *   subject is (changedSinceLabels), or null
 * @param {Array<string[]|null>} [options.notPresent] - Per event, in the events' order: the characters present now it
 *   does not name (notPresentLabels), or null
 * @returns {{ text: string, includedCount: number, requestedCount: number }}
 */
export function formatEventsForInjectionDetailed(events, settings, { changedSince, notPresent } = {}) {
    if (!events?.length) {
        return { text: '', includedCount: 0, requestedCount: 0 };
    }

    const total = events.length;
    const ranked = _withMarks(events, { changedSince, notPresent }).map((e, i) => ({ ...e, _contextRelevanceRank: i + 1, _contextRelevanceTotal: total }));

    const ordered = _orderEventsForPresentation(ranked);

    const format = String(settings?.eventbase_injection_format || 'densetext').toLowerCase();
    const tags = eventWrapperTagNames(settings);
    const labels = _relativeTimeLabels(ordered, settings);
    const body = format === 'densetext'
        ? _formatAsDenseText(ordered, labels, tags)
        : format === 'summaryonly'
            ? _formatAsSummaryOnly(ordered, labels, tags)
            : _formatAsJson(ordered, labels, format === 'compactjson', tags);
    const isAnyChanged = ordered.some(e => typeof e._changedSince === 'number');
    const isAnyUpdate = ordered.some(e => e._supersededBy || e._updates);
    const header = [INJECTION_HEADER, labels.some(Boolean) && RELATIVE_TIME_NOTE, isAnyChanged && CHANGED_SINCE_NOTE, ordered.some(_isNotPresentMarked) && NOT_PRESENT_NOTE, isAnyUpdate && UPDATE_NOTE]
        .filter(Boolean).join(' ');

    return {
        text: `${header}\n${body}`,
        includedCount: ordered.length,
        requestedCount: events.length,
    };
}

// ---------------------------------------------------------------------------
// Core facts block (pinned events)
// ---------------------------------------------------------------------------

/**
 * Header for the pinned block. Stronger than INJECTION_HEADER on purpose: these
 * are premises the user marked as permanently true, not recalled memories.
 */
const CORE_FACTS_HEADER =
    'Core facts — always true. The user pinned these events as established premises of the story; '
    + 'they hold regardless of the current scene and must never be contradicted. '
    + 'Ordered oldest → newest by message_order.';

/**
 * Format pinned events as a standalone "Core facts" block, using the same
 * per-event formatters as retrieved events (so densetext/jsonarray/summaryonly
 * stay consistent). Pinned events are not ranked by retrieval, so the
 * relevance-rank field is left empty. Not part of Top-K.
 *
 * @param {object[]} events   - pinned EventRecord objects
 * @param {object}   settings - VectTauri settings (eventbase_injection_format)
 * @param {number}   [maxBytes] - The block's share of a split scene budget in UTF-8 bytes: pins leave from the end of
 *   `events` until the block fits, and none that fits gives an empty block
 * @returns {{ text: string, includedCount: number }}
 */
export function formatCoreFactsBlock(events, settings, maxBytes = Infinity) {
    if (!events?.length) return { text: '', includedCount: 0 };
    if (maxBytes !== Infinity) {
        const encoder = new TextEncoder();
        for (let count = events.length; count > 0; count--) {
            const block = formatCoreFactsBlock(events.slice(0, count), settings);
            if (encoder.encode(block.text).length <= maxBytes) return block;
        }
        return { text: '', includedCount: 0 };
    }

    const ordered = _orderEventsForPresentation(events);
    const format = String(settings?.eventbase_injection_format || 'densetext').toLowerCase();
    const tags = eventWrapperTagNames(settings);
    const body = format === 'densetext'
        ? _formatAsDenseText(ordered, [], tags)
        : format === 'summaryonly'
            ? _formatAsSummaryOnly(ordered, [], tags)
            : _formatAsJson(ordered, [], format === 'compactjson', tags);

    return { text: `${CORE_FACTS_HEADER}\n${body}`, includedCount: ordered.length };
}
