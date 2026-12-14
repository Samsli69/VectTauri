import { graphEvidence } from '../../shared/rp-social.js';
import { branchFollowUps } from '../../shared/rp-timeline.js';
import { openRelationship } from './rp-editor.js';

function node(tag, text, css) {
    const el = document.createElement(tag);
    if (css) el.className = css;
    el.textContent = text;
    return el;
}

function selector(label, choices) {
    const input = node('select', '', 'vfx-select');
    input.setAttribute('aria-label', label);
    input.append(new Option(label, ''));
    for (const name of [...new Set(choices)].sort()) input.append(new Option(name, name));
    return input;
}

function graphRow(left, label, right, action) {
    const row = node('button', '', 'vfx-btn vfx-rp-edge');
    row.type = 'button';
    row.append(node('span', left), node('small', label), node('span', right));
    row.onclick = action;
    return row;
}

function recordOf(event, t) {
    const evidence = graphEvidence(event);
    if (!evidence) return null;
    const subjects = [];
    if (!evidence.private) {
        for (const [type, values] of [['Place', event.locations], ['Item', event.items]]) {
            if (!Array.isArray(values)) continue;
            for (const value of values.slice(0, 20)) {
                if (typeof value === 'string' && value.trim()) subjects.push(t(type) + ' · ' + value.trim());
            }
        }
    }
    return { event, evidence, subjects };
}

const labels = {
    'All characters': 'Tous les personnages', 'Places and items': 'Lieux et objets', 'Through message': 'Jusqu’au message',
    events: 'événements', 'Open threads': 'Fils en suspens', 'Consequences and promises': 'Conséquences et promesses',
    'Timeline · last 20 matches': 'Chronologie · 20 derniers résultats', 'Private disclosure': 'Révélation privée',
    'Relationships · select a pair to edit': 'Relations · choisir un duo à modifier',
    'Same event · filter by subject': 'Même événement · filtrer par sujet',
    Item: 'Objet', Place: 'Lieu', mentioned: 'mention', witness: 'témoin', belief: 'croyance', informed: 'informé',
    Trust: 'Confiance', Distrust: 'Méfiance', Love: 'Amour', 'Love ended': 'Fin de l’amour', Fear: 'Peur',
    Resentment: 'Rancune', Forgiveness: 'Pardon', Hostility: 'Hostilité', Jealousy: 'Jalousie', Attachment: 'Attachement',
    Detachment: 'Détachement', Gratitude: 'Gratitude', 'Fear subsided': 'Peur dissipée',
};

export function mountDashboard(root, events, language) {
    const box = root.querySelector('[data-rp-dashboard]');
    if (!box || !events.length) return;
    const t = key => language === 'fr' ? labels[key] ?? key : key;
    const records = events.map(event => recordOf(event, t)).filter(Boolean);
    const positions = [...new Set(records.map(row => row.event.source_window_end))];
    if (!positions.length) return;
    const who = selector(t('All characters'), records.flatMap(row => row.evidence.people.map(person => person.name)));
    const subject = selector(t('Places and items'), records.flatMap(row => row.subjects));
    const until = node('input', '', 'vfx-range');
    until.type = 'range';
    until.min = 0;
    until.value = until.max = positions.length - 1;
    until.setAttribute('aria-label', t('Through message'));
    const output = node('div', '', 'vfx-stack');
    box.replaceChildren(who, subject, until, output);
    function draw() {
        const end = positions[Number(until.value)];
        const branch = records.filter(row => row.event.source_window_end <= end);
        const selected = branch.filter(row => (!who.value || row.evidence.people.some(person => person.name === who.value))
            && (!subject.value || row.subjects.includes(subject.value)));
        const active = new Set(selected.map(row => row.event));
        const { pending, links } = branchFollowUps(branch.map(row => row.event));
        const edges = selected.filter(row => row.evidence.pair);
        output.replaceChildren(node('strong', t('Through message') + ' ' + end + ' · ' + selected.length + ' ' + t('events')));
        if (edges.length) output.append(node('strong', t('Relationships · select a pair to edit')));
        for (const { event, evidence: { pair } } of edges.slice(-12).reverse()) {
            output.append(graphRow(pair.from, t(pair.label) + ' → #' + event.source_window_end, pair.to, () => openRelationship(root, pair)));
        }
        // Co-occurrence is a navigation aid and does not establish ownership or knowledge.
        const connections = selected.filter(row => row.subjects.length && row.evidence.people.length);
        if (connections.length) output.append(node('strong', t('Same event · filter by subject')));
        for (const row of connections.slice(-6).reverse()) {
            const names = row.evidence.people.map(person => person.name).join(', ');
            for (const item of row.subjects.slice(0, 3)) {
                output.append(graphRow(names, '↔ #' + row.event.source_window_end, item, () => {
                    subject.value = item;
                    draw();
                }));
            }
        }
        for (const [heading, rows] of [['Open threads', pending], ['Consequences and promises', links]]) {
            const matches = rows.filter(row => active.has(row.event) || active.has(row.source));
            output.append(node('strong', t(heading) + ' · ' + matches.length));
            for (const { line } of matches.slice(-10)) output.append(node('div', line.text + ' · ' + line.name));
        }
        output.append(node('strong', t('Timeline · last 20 matches')));
        for (const { event, evidence, subjects } of selected.slice(-20).reverse()) {
            const detail = node('details', '');
            const people = evidence.people.map(person => person.name + ' (' + t(person.kind) + ')');
            detail.append(node('summary', '#' + event.source_window_end + ' · ' + people.join(', ')),
                node('div', evidence.private ? t('Private disclosure') : evidence.summary));
            if (subjects.length) detail.append(node('div', subjects.join(', ')));
            output.append(detail);
        }
    }
    who.onchange = subject.onchange = until.onchange = draw;
    draw();
}
