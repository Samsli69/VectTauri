/**
 * Documentation truth contract (Phase 0, 17/12/2026).
 *
 * Pure filesystem checks, no imports of the extension: README and the living docs must keep naming the
 * current EventBase schema, the retired collections deletion, the real defaults and coverage floors, the
 * AGPL-3.0 license, Recall Lab, and the Phase 1A/1B provenance, refusal, memory-budget and embedding
 * contracts, plus the destructive/paid actions users can trigger. The final Phase 1B counters (357 files,
 * 5 672 tests) are pinned to the folder and to the docs; the test locks them so a later test addition or
 * run has to update the docs, the roadmap and this contract together.
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = relative => readFileSync(path.join(ROOT, relative), 'utf8');

const readme = read('README.md');
const roadmap = read('Doc/HISTORIQUE-ET-ROADMAP.md');
const eventbaseDoc = read('Doc/features/eventbase.md');
const faq = read('Doc/getting-started/faq.md');
const firstSetup = read('Doc/getting-started/first-setup.md');
const installDoc = read('Doc/getting-started/install.md');
const autoSyncDoc = read('Doc/technical/auto-sync.md');
const lorebaseDoc = read('Doc/features/lorebase.md');
const recallLabDoc = read('Doc/features/recall-lab.md');
const actionToolsDoc = read('Doc/features/action-page-tools.md');
const entityLoreDoc = read('Doc/features/entity-lore.md');
const agentToolsDoc = read('Doc/features/agent-tools.md');

/** One README section, from its `##` heading to the next `##` heading. */
function sectionOf(markdown, heading) {
    const start = markdown.indexOf(heading);
    expect(start, `missing section: ${heading}`).toBeGreaterThanOrEqual(0);
    const body = markdown.slice(start + heading.length);
    const next = body.search(/\n## /);
    return next < 0 ? body : body.slice(0, next);
}

/** Every test file under tests/, at any depth. */
function testFiles() {
    const files = [];
    const walk = directory => {
        for (const entry of readdirSync(path.join(ROOT, directory), { withFileTypes: true })) {
            const relative = path.posix.join(directory, entry.name);
            if (entry.isDirectory()) walk(relative);
            else if (entry.name.endsWith('.test.js')) files.push(relative);
        }
    };
    walk('tests');
    return files;
}

describe('EventBase schema documentation', () => {
    const schemaSource = read('src/features/eventbase/eventbase-schema.js');
    const version = /EVENTBASE_SCHEMA_VERSION\s*=\s*['"]?([0-9.]+)['"]?/.exec(schemaSource)?.[1];
    const optionalFields = ['informed_characters', 'resolved_threads', 'state_basis', 'evolution', 'sensory_detail', 'habit', 'updates'];

    it('pins the code at the 1.7 schema the docs describe', () => {
        expect(version).toBe('1.7');
    });

    it('tells how to see memory-aware extraction\'s skip lines, which log at Verbose', () => {
        const section = eventbaseDoc.slice(eventbaseDoc.indexOf('## Memory-aware extraction'), eventbaseDoc.indexOf('## The settings'));
        expect(section).toMatch(/Console verbosity[^\n]*Verbose/);
        expect(section).toMatch(/What the recall does with a link/);
        expect(section).toMatch(/superseded_by/);
        expect(section).toMatch(/updates: msg/);
    });

    it('states the current schema version in README and Doc/features/eventbase.md', () => {
        expect(readme).toContain(`schéma ${version}`);
        expect(eventbaseDoc).toMatch(new RegExp(`schema[^\\n]*${String(version).replace('.', '\\.')}`, 'i'));
    });

    it('does not present the 1.4 schema or a bi-temporal 1.5 schema as the current one', () => {
        expect(readme).not.toMatch(/Champs d[’']un événement \(schéma 1\.4\)/);
        expect(roadmap).not.toMatch(/schéma toujours en 1\.4/);
        expect(roadmap).not.toMatch(/F-D schéma 1\.5 bi-temporel/);
        expect(roadmap).not.toMatch(/schéma 1\.5 bi-temporel/);
    });

    it('documents the 1.5/1.6 optional fields and tells custom prompts to ask for them', () => {
        for (const field of optionalFields) {
            expect(readme, `README missing field ${field}`).toContain(`\`${field}\``);
            expect(eventbaseDoc, `eventbase.md missing field ${field}`).toContain(`\`${field}\``);
        }
        expect(readme).toMatch(/prompt d[’']extraction personnalisé/i);
        expect(eventbaseDoc).toMatch(/custom extraction prompt/i);
        expect(readme).toContain('1.4');
        expect(eventbaseDoc).toMatch(/1\.4[^\n]*`concepts`/);
    });
});

describe('Retired collections documentation', () => {
    it('describes the startup deletion instead of claiming the old collections are kept', () => {
        const section = sectionOf(readme, '## Anciennes collections');
        expect(section).toMatch(/supprime/i);
        expect(section).toMatch(/démarrage/i);
        expect(section).toContain('vf_lorebook');
        expect(section).toContain('vf_character');
        expect(section).toContain('vf_document');
        expect(section).toMatch(/LoreBase/);
        expect(readme).not.toMatch(/ne sont pas supprimées automatiquement/);
        expect(readme).not.toMatch(/VectTauri conserve les collections créées par les anciennes versions/);
    });

    it('explains in the FAQ that old lorebook and retired-source collections are deleted', () => {
        expect(faq).toMatch(/at startup VectTauri deletes those old/i);
        expect(faq).toMatch(/old character or document collections/i);
    });
});

describe('Retired options and stale UI claims', () => {
    it('never documents Group embedding calls as a live setting', () => {
        for (const [name, text] of [['README.md', readme], ['Doc/getting-started/faq.md', faq]]) {
            expect(text, `${name} still mentions Group embedding calls`).not.toMatch(/Group embedding calls/i);
            expect(text, `${name} still mentions vector_group_embedding_call`).not.toMatch(/vector_group_embedding_call/);
        }
    });

    it('never documents the retired StoryArc Debug switch as a control', () => {
        expect(readme).not.toMatch(/\*\*Debug\*\*\s*\|/);
        expect(readme).not.toContain('VectFox_story_arc_debug');
        expect(faq).not.toContain('VectFox_story_arc_debug');
        expect(readme).toMatch(/StoryArc[^\n]*Console verbosity/s);
    });

    it('does not send users to Group embedding calls in troubleshooting', () => {
        expect(readme).not.toMatch(/Décochez \*\*Core → Embedding → Group embedding calls\*\*/);
        expect(readme).toMatch(/Insert batch size/);
        expect(actionToolsDoc).not.toMatch(/\b4 tools\b/);
        expect(actionToolsDoc).toMatch(/## Recall Lab/);
        expect(actionToolsDoc).toMatch(/\[Recall Lab\]\(recall-lab\.md\)/);
        expect(actionToolsDoc).toMatch(/## Embedding calls & cache/);
        expect(actionToolsDoc).toMatch(/## Memory budget \(bytes\)/);
        expect(actionToolsDoc).toMatch(/5 seconds/);
        expect(actionToolsDoc).toMatch(/no tariff or USD cost/);
        expect(actionToolsDoc).toMatch(/prompt and total tokens/);
        expect(actionToolsDoc).toMatch(/Kept after deleted end/);
        expect(actionToolsDoc).toMatch(/batch-embeddings/);
        expect(actionToolsDoc).toMatch(/not been validated on a real host/);
        expect(actionToolsDoc).toMatch(/no text, prompt, URL, model, key or error message/);
    });
});

describe('EventBase default settings documentation', () => {
    const source = read('src/index.js');
    const defaults = {
        eventbase_shared_budget: false,
        eventbase_adaptive_budget: false,
        eventbase_context_profile: true,
        eventbase_scene_budget: true,
        eventbase_block_allocation: false,
        eventbase_thread_recall: true,
        eventbase_date_recall: true,
        eventbase_exact_quotes: true,
        eventbase_quote_similarity: 0.8,
        eventbase_state_hints: true,
        eventbase_character_evolution: true,
    };

    it('matches the defaults declared in src/index.js', () => {
        for (const [key, value] of Object.entries(defaults)) {
            expect(source, `${key} default changed; update Doc/features/eventbase.md`).toMatch(new RegExp(`\\b${key}:\\s*${value}\\b`));
        }
    });

    it('no longer calls scene budget, recalls or state hints off by default', () => {
        expect(eventbaseDoc).not.toMatch(/Scene-based memory budget\*\* is off by default/);
        expect(eventbaseDoc).not.toMatch(/The three options above are off by default/);
        expect(eventbaseDoc).not.toMatch(/Character state hints\*\* is off by default/);
    });

    it('states the real defaults for the budget and trace options', () => {
        expect(eventbaseDoc).toMatch(/Automatic context profile\*\* is on by default/);
        expect(eventbaseDoc).toMatch(/Scene-based memory budget\*\* is on by default/);
        expect(eventbaseDoc).toMatch(/Recall open threads\*\* and \*\*Recall by date\*\* are on by default/);
        expect(eventbaseDoc).toMatch(/Character state hints\*\* is on by default/);
        expect(eventbaseDoc).toMatch(/Shared memory budget\*\* is off by default/);
        expect(eventbaseDoc).toMatch(/Adaptive memory budget\*\* is off by default/);
        expect(eventbaseDoc).toMatch(/Split memory between blocks\*\* needs the scene-based budget and is off by default/);
    });
});

describe('Deleted messages documentation', () => {
    it('README describes immediate end-of-chat cleanup, the AutoSync refusal warning and refused cases', () => {
        expect(readme).toMatch(/dès que tu supprimes la fin du chat/i);
        expect(readme).toMatch(/avec ou sans \*\*Auto-sync this chat\*\*/);
        expect(readme).toMatch(/copie du chat au moment de la suppression/);
        expect(readme).toMatch(/Avant chaque réponse, VectTauri vérifie aussi la coupure avant de lancer la recherche/);
        expect(readme).toMatch(/Suppression au milieu du chat ou résumé/);
        expect(readme).toMatch(/Memories of messages deleted at the end of this chat were kept \(3 events\): the automatic purge was refused because the kept story moved or a summary replaced messages\. Review or delete those events in the Database Browser so they are not recalled\./);
        expect(readme).toMatch(/The automatic purge was refused: memories of messages deleted at the end of this chat were kept \(3 events\)/);
        expect(readme).toMatch(/prochain contrôle d[’']auto-sync qui reliste les événements encore conservés/);
        expect(readme).toMatch(/getDeletedTailRefusal/);
        expect(readme).toMatch(/page \*\*AutoSync\*\* affiche un avertissement avec le nombre d[’']événements conservés/);
        expect(readme).toMatch(/Chunk Visualizer\*\* du \*\*Database Browser\*\* marque les lignes concernées \*\*Kept after deleted end\*\*/);
        expect(readme).toMatch(/`eventKeys` liste au plus 50 clés/);
        expect(readme).toMatch(/`eventCount` compte tous les événements conservés/);
        expect(readme).toMatch(/removeDeletedTailRefusalKeys/);
        expect(readme).toMatch(/`\/vf-status` ajoute le même refus/);
        expect(readme).toMatch(/`deletedTailRefusal`, `eventCount`, `note`/);
        expect(readme).toMatch(/Warning:/);
        expect(readme).toMatch(/conservés dans la progression de la collection \(ils survivent au rechargement/);
        expect(readme).not.toMatch(/refus et ses clés ne vivent qu’en mémoire/);
        expect(autoSyncDoc).toMatch(/eventbaseProgress\.deletedTailRefusal/);
        expect(autoSyncDoc).not.toMatch(/memory-only \(lost on reload\)/);
        expect(readme).not.toMatch(/`\/vf-status` reste inchangé/);
        expect(readme).not.toMatch(/visibilité par événement[^\n]*reste à faire/);
        expect(readme).not.toMatch(/n[’']apparaît pour l[’']instant que dans les journaux/);
        expect(readme).not.toMatch(/visibilité dans l[’']interface est prévue en Phase 1/);
        expect(readme).not.toMatch(/Pour le nettoyage EventBase, garde \*\*Auto-sync this chat\*\* actif/);
    });

    it('auto-sync.md documents the new call sites and drops the stale re-growth claim', () => {
        expect(autoSyncDoc).toMatch(/noteMessagesDeleted/);
        expect(autoSyncDoc).toMatch(/purgeDeletedTailEventsBeforeReply/);
        expect(autoSyncDoc).toMatch(/MESSAGE_DELETED/);
        expect(autoSyncDoc).toMatch(/regrows the chat does not hide the cut/);
        expect(autoSyncDoc).not.toMatch(/grows back over before the next auto-sync run/);
        expect(autoSyncDoc).not.toMatch(/logged only at Verbose for now/);
        expect(autoSyncDoc).toMatch(/getDeletedTailRefusal/);
        expect(autoSyncDoc).toMatch(/Memories of messages deleted at the end of this chat were kept \(3 events\)/);
        expect(autoSyncDoc).toMatch(/eventKeys/);
        expect(autoSyncDoc).toMatch(/eventCount/);
        expect(autoSyncDoc).toMatch(/removeDeletedTailRefusalKeys/);
        expect(autoSyncDoc).toMatch(/Kept after deleted end/);
        expect(autoSyncDoc).toMatch(/clearWindowCache/);
        expect(autoSyncDoc).toMatch(/\/vf-status/);
        expect(autoSyncDoc).not.toMatch(/\/vf-status` stays unchanged|per-event visibility[^\n]*still to come/i);
    });
});

describe('Verification section and repository facts', () => {
    it('mirrors the coverage floors in vitest.config.js', () => {
        const thresholds = /thresholds:\s*\{([\s\S]*?)\}/.exec(read('vitest.config.js'))?.[1] ?? '';
        const floorOf = name => Number(new RegExp(`\\b${name}:\\s*(\\d+)`).exec(thresholds)?.[1]);
        const labels = { lines: 'lignes', statements: 'instructions', branches: 'branches', functions: 'fonctions' };
        for (const [key, label] of Object.entries(labels)) {
            const floor = floorOf(key);
            expect(floor, `vitest.config.js has no ${key} floor`).toBeGreaterThan(0);
            expect(readme, `README ${label} floor disagrees with vitest.config.js (${floor})`).toMatch(new RegExp(`${label}\\s+${floor}\\s*%`, 'i'));
        }
        for (const text of [readme, roadmap]) {
            expect(text).toMatch(/lignes 85,22 %/);
            expect(text).toMatch(/instructions 84,54 %/);
            expect(text).toMatch(/branches 79,99 %/);
            expect(text).toMatch(/fonctions 90,00 %/);
            expect(text).toMatch(/48 modules critiques/);
            expect(text).toMatch(/10 modules UI\/mountless/);
            expect(text).toMatch(/retrieval-trace\.js/);
        }
        const floorsSource = read('tools/check-coverage-floors.mjs');
        const floorsBlock = /export const FLOORS = \[([\s\S]*?)\n\];/.exec(floorsSource)?.[1] ?? '';
        const reportedBlock = /export const REPORT_ONLY = \[([\s\S]*?)\n\];/.exec(floorsSource)?.[1] ?? '';
        expect((floorsBlock.match(/\bfile:\s*'/g) ?? []).length, 'gated coverage floors changed').toBe(48);
        expect((reportedBlock.match(/\bfile:\s*'/g) ?? []).length, 'reported mountless modules changed').toBe(10);
    });

    it('names the Node 24+ prerequisite, Node 26 validation, npm ci and the coverage commands', () => {
        expect(readme).toMatch(/Node 24/);
        expect(readme).toMatch(/Node 26\.15\.1/);
        expect(readme).toMatch(/engines\.node >= 24/);
        expect(readme).toMatch(/npm ci/);
        expect(readme).toMatch(/npm run test:coverage/);
        expect(readme).toMatch(/check:coverage-floors/);
        expect(JSON.parse(read('package.json')).engines.node).toBe('>=24');
        expect(read('.nvmrc').trim()).toBe('24');
    });

    it('pins the final counters to the folder and carries no stale counters', () => {
        const count = testFiles().length;
        expect(count, 'test-file count changed; update README, roadmap and this contract').toBe(410);
        expect(readme).toMatch(/409 fichiers de tests passés, 1 ignoré \(410\)/);
        expect(readme).toMatch(/7 203 tests passés, 6 ignorés \(7 209\)/);
        expect(roadmap).toMatch(/409 fichiers passés \+ 1 ignoré \(410\)/);
        expect(roadmap).toMatch(/7 203 tests passés \+ 6 ignorés \(7 209\)/);
        expect(readme).not.toMatch(/6 070 tests passés|381 fichiers de tests passés|5 980 tests passés|6 058 tests passés|380 fichiers de tests passés|6 053 tests passés|6 050 tests passés|6 040 tests passés|379 fichiers de tests passés|6 031 tests passés|377 fichiers de tests passés|6 005 tests passés|376 fichiers de tests passés|375 fichiers de tests passés|5 972 tests passés|374 fichiers de tests passés|5 963 tests passés|369 fichiers de tests passés|5 911 tests passés|368 fichiers de tests passés|5 881 tests passés|366 fichiers de tests passés|5 844 tests passés|356 fichiers de tests passés|5 666 tests passés|5 680 tests passés|5 682 tests passés|5 686 tests passés|5 687 tests passés|5 710 tests passés|5 718 tests passés|5 719 tests passés|5 773 tests passés|5 776 tests passés|5 785 tests passés|5 828 tests passés|5 832 tests passés|5 837 tests passés|5 840 tests passés|365 fichiers de tests passés|358 fichiers de tests passés|361 fichiers de tests passés/);
        expect(readme).toMatch(/La sortie de `npm test` fait foi/);
        expect(readme).not.toMatch(/341 fichiers de tests/);
        expect(readme).not.toMatch(/5406 tests/);
        expect(readme).not.toMatch(/351 fichiers de tests|5 554 tests|5 560 tests|5 607 tests|5 613 tests/);
        expect(roadmap).not.toMatch(/5 400 tests/);
        expect(roadmap).not.toMatch(/345 fichiers/);
        expect(roadmap).not.toMatch(/6 070 tests passés|381 fichiers passés|5 980 tests passés|6 058 tests passés|380 fichiers passés|6 053 tests passés|6 050 tests passés|6 040 tests passés|379 fichiers passés|6 031 tests passés|377 fichiers passés|6 005 tests passés|376 fichiers passés|375 fichiers passés|5 972 tests passés|374 fichiers passés|5 963 tests passés|369 fichiers passés|5 911 tests passés|366 fichiers passés|5 844 tests passés|351 fichiers passés|5 554 tests|5 560 tests|5 607 tests|5 613 tests/);
        expect(readme).not.toMatch(/85,03 %|84,36 %|79,76 %|89,91 %/);
        expect(roadmap).not.toMatch(/85,03 %|84,36 %|79,76 %|89,91 %/);
        expect(readme).not.toMatch(/à compléter par le Lead/i);
        expect(roadmap).not.toMatch(/à compléter par le Lead/i);
    });

    it('uses the AGPL-3.0 license of LICENSE in README', () => {
        expect(read('LICENSE')).toMatch(/GNU AFFERO GENERAL PUBLIC LICENSE/);
        expect(readme).toMatch(/AGPL-3\.0/);
        expect(readme).not.toMatch(/Licence GPLv3/);
    });
});

describe('User-facing safety and onboarding facts', () => {
    it('README documents Recall Lab, embedding counters, dedup raw similarity and safety scope', () => {
        expect(readme).toMatch(/### Recall Lab/);
        expect(readme).toMatch(/\[Doc\/features\/recall-lab\.md\]\(Doc\/features\/recall-lab\.md\)/);
        expect(readme).toMatch(/Open Recall Lab/);
        expect(readme).toMatch(/Agent Mode et Story Arc forcés off/);
        expect(readme).toMatch(/embeddings de requête peuvent être envoyés/);
        expect(readme).toMatch(/aucune écriture dans EventBase ou Qdrant/);
        expect(readme).toMatch(/### Embedding calls & cache/);
        expect(readme).toMatch(/Diagnostics → Backend health/);
        expect(readme).toMatch(/rafraîchie toutes les 5 s/);
        expect(readme).toMatch(/Reset counters/);
        expect(readme).toMatch(/coût en USD/i);
        expect(readme).toMatch(/Prompt tokens/);
        expect(readme).toMatch(/Total tokens/);
        expect(readme).toMatch(/Calls with token report/);
        expect(readme).toMatch(/Calls without token report/);
        expect(readme).toMatch(/tokenReports \+ tokensUnknown = calls/);
        expect(readme).toMatch(/jamais estimés/);
        expect(readme).toMatch(/côté hôte/);
        expect(readme).toMatch(/batch-embeddings/);
        expect(readme).toMatch(/compteurs sont de \*\*session\*\*, non persistés/);
        expect(readme).toMatch(/dédoublonnage n[’']a pas été validé sur un hôte réel/);
        expect(readme).toMatch(/Aucun texte, prompt, URL, modèle, clé ni message d[’']erreur/);
        expect(readme).toMatch(/Memory budget \(bytes\)/);
        expect(readme).toMatch(/contextReport\(\)\.memoryBudget/);
        expect(readme).toMatch(/\[MemoryBudget\]/);
        expect(readme).toMatch(/Protected over target/);
        expect(readme).toMatch(/EventBase \/ StoryArc/);
        expect(readme).toMatch(/Within budget/);
        expect(readme).toMatch(/No budget applied/);
        expect(readme).toMatch(/framing, RAG et XML/);
        expect(readme).toMatch(/bonus de forte correspondance/);
        expect(readme).toMatch(/LoreBase n[’']a pas de compteur d[’']écartés/);
        expect(readme).toMatch(/StoryArc en fait partie/);
        expect(readme).toMatch(/chaînes StoryArc restent entières/);
        expect(readme).toMatch(/StoryArc n[’']a pas de part propre/);
        expect(readme).toMatch(/premier événement et la tête \+ première ligne StoryArc restent protégés/);
        expect(eventbaseDoc).toMatch(/StoryArc is now part of the budget/);
        expect(eventbaseDoc).not.toMatch(/Whole StoryArc chains and other protected blocks remain intact/);
        expect(eventbaseDoc).not.toMatch(/StoryArc chains stay outside the split/);
        expect(eventbaseDoc).toMatch(/StoryArc has no share of its own/);
        expect(eventbaseDoc).toMatch(/Memory budget \(bytes\)/);
        expect(eventbaseDoc).toMatch(/\[MemoryBudget\]/);
        const dedupRow = readme.split('\n').find(line => line.includes('**Dedup window gap**')) ?? '';
        expect(dedupRow).toMatch(/similarité brute/);
        expect(dedupRow).toMatch(/vectorScore/);
        expect(dedupRow).toMatch(/0,75/);
        expect(dedupRow).toMatch(/jamais un score fusionné/);
        expect(dedupRow).toMatch(/bonus d[’']ancre/);
        expect(dedupRow).toMatch(/natif\/formule/);
        expect(readme).toMatch(/Purge everything[^\n]*tout le dossier de vecteurs local de SillyTavern/);
        expect(readme).toMatch(/Vector Storage de TauriTavern/);
        expect(readme).toMatch(/Qdrant conserve ses données/);
        expect(readme).toMatch(/Production tests/);
        expect(readme).toMatch(/vf_test_/);
        expect(readme).toMatch(/peuvent être facturés/);
    });

    it('FAQ answers the Purge everything and Production tests questions', () => {
        expect(faq).toMatch(/What does "Purge everything" delete\?/);
        expect(faq).toMatch(/What do "Production tests" do\?/);
    });

    it('FAQ says local backups are kept on this device and deleted by Purge everything', () => {
        expect(faq).toMatch(/### Where are local backups kept\?/);
        expect(faq).toMatch(/every local EventBase backup kept on this device in IndexedDB/);
        expect(faq).toMatch(/Purge everything\*\* deletes them/);
        expect(faq).toMatch(/Download JSON/);
    });

    it('FAQ explains the keyless connection profile limit under TauriTavern and what to save instead', () => {
        expect(faq).toMatch(/### Can I use a local server that needs no API key\?/);
        expect(faq).toMatch(/TauriTavern refuses a profile that stores none/);
        expect(faq).toMatch(/save any word as that profile's key in TauriTavern \(for example `none`\)/);
        expect(faq).toMatch(/Ollama Text Completion is the exception/);
    });

    it('agent-tools.md documents cancelled refusals and the trace search_memory replaces', () => {
        expect((agentToolsDoc.match(/\| `cancelled` \|/g) ?? []).length).toBe(2);
        expect(agentToolsDoc).toMatch(/replaces what \*\*Last retrieval\*\* shows/);
        expect(agentToolsDoc).toMatch(/receipt keeps its own trace/);
        expect(agentToolsDoc).toMatch(/context\.signal/);
        expect(agentToolsDoc).toMatch(/refused at once with `cancelled`/);
    });

    it('auto-sync.md and lorebase.md keep their status and edited-book claims aligned with the code', () => {
        expect(autoSyncDoc).toContain('"N windows failed and hold no events. Open Backend health and check coverage to retry."');
        expect(autoSyncDoc).toContain('"Incomplete. Use Sync chat to check earlier windows."');
        expect(autoSyncDoc).not.toContain('Resume in Vectorize Content sends them again.');
        expect(autoSyncDoc).not.toContain('Behind. The next auto-sync catches up.');
        expect(lorebaseDoc).toContain('Delete an entry in World Info while LoreBase is on, and its keys and vectors go with it.');
    });

    it('states Qdrant is the shipped default while Standard stays the simplest start', () => {
        expect(readme).toMatch(/Qdrant est le backend par défaut/);
        expect(readme).toMatch(/choisis \*\*Standard\*\* pour démarrer/);
        expect(firstSetup).toMatch(/new install ships with \*\*Qdrant\*\*/);
        expect(firstSetup).toMatch(/pick \*\*Standard\*\* for now/);
        expect(installDoc).toMatch(/new install ships with \*\*Qdrant\*\* selected/);
        expect(installDoc).toMatch(/Standard is the simplest place to start/);
    });

    it('keeps the LoreBase Pick limit documented correctly (12 on High Accuracy, 6 as the base default)', () => {
        expect(lorebaseDoc).toMatch(/Pick limit\*\* goes to 12 entries/);
        expect(roadmap).not.toMatch(/pick limit 12 périmé/i);
        expect(roadmap).toMatch(/12 en High Accuracy, 6 par défaut/);
    });

    it('names the Try-it preset and says what it never changes', () => {
        expect(readme).toMatch(/Try-it preset/);
        expect(readme).toMatch(/ne touche ni au backend, ni aux profils, ni aux clés/);
        expect(firstSetup).toMatch(/Try-it preset/);
        expect(firstSetup).toMatch(/never changes the vector backend, connection profiles, keys or models/);
    });

    it('documents Write an entry for your persona as on by default, matching the code', () => {
        expect(read('src/index.js')).toMatch(/\[ENTITY_LORE_SETTING\.writePersona\]:\s*true\b/);
        expect(readme).toMatch(/\*\*Write an entry for your persona\*\*\s*\|\s*On\s*\|/);
        expect(readme).not.toMatch(/Votre persona est laissé de côté par défaut/);
        expect(entityLoreDoc).toMatch(/\*\*Write an entry for your persona\*\* \(on by default\)/);
        expect(entityLoreDoc).not.toMatch(/By default, your persona is left out too/);
        expect(entityLoreDoc).not.toMatch(/Off, the persona is left out as before/);
        expect(roadmap).toMatch(/passée à ON le 29\/12/);
    });
});

describe('Roadmap truth guards', () => {
    it('pins the Phases 0/1A/1B commits, CI, trace, refusal, memory-budget, embedding and dedup contracts', () => {
        expect(roadmap).toMatch(/plus de 1 989 commits/);
        expect(roadmap).not.toMatch(/1 988 commits/);
        expect(roadmap).not.toMatch(/1 986 commits/);
        expect(roadmap).not.toMatch(/1 985 commits/);
        expect(roadmap).not.toMatch(/1 984 commits/);
        expect(roadmap).not.toMatch(/1 979 commits/);
        expect(roadmap).toMatch(/c68a483c/);
        expect(roadmap).toMatch(/origin\/main/);
        expect(roadmap).toMatch(/50160342483/);
        expect(roadmap).toMatch(/125510f9/);
        expect(roadmap).toMatch(/50171441289/);
        expect(roadmap).toMatch(/81dca871/);
        expect(roadmap).toMatch(/50352149325/);
        expect(roadmap).toMatch(/88e9e30d/);
        expect(roadmap).toMatch(/50172520866/);
        expect(roadmap).toMatch(/53fe33d4/);
        expect(roadmap).toMatch(/50356207737/);
        expect(roadmap).toMatch(/phase0.*webkit-replay|phase0`? et `?webkit-replay/);
        expect(roadmap).toMatch(/schéma 1\.6/);
        expect(roadmap).toMatch(/### 1\.8 Phase 0 — 17\/12\/2026/);
        expect(roadmap).toMatch(/### 1\.9 Phase 1A — 17\/12\/2026 \(provenance, refus visible, cache\/coûts embeddings\)/);
        expect(roadmap).toMatch(/### 1\.10 Phase 1B — 18\/12\/2026 \(budget strict, refus par événement, tokens d'embeddings\)/);
        expect(roadmap).toMatch(/tests\/docs-truth\.test\.js/);
        expect(roadmap).toMatch(/42 questions, 34 événements/);
        expect(roadmap).toMatch(/Recall Lab/);
        expect(roadmap).toMatch(/pas encore de mesure réelle sur Qdrant\/LLM/i);
        expect(roadmap).toMatch(/code `81dca871` et documentation `53fe33d4`/);
        expect(readme).toMatch(/50160342483/);
        expect(readme).toMatch(/c68a483c/);
        expect(readme).toMatch(/phase0`? et `?webkit-replay/);
        expect(readme).toMatch(/125510f9/);
        expect(readme).toMatch(/50171441289/);
        expect(readme).toMatch(/81dca871/);
        expect(readme).toMatch(/50352149325/);
        expect(readme).toMatch(/88e9e30d/);
        expect(readme).toMatch(/50172520866/);
        expect(readme).toMatch(/53fe33d4/);
        expect(readme).toMatch(/50356207737/);
        expect(readme).toMatch(/Les Phases 0, 1A et 1B sont poussées/);
        expect(readme).toMatch(/Le commit de documentation `53fe33d4` \*\*suit\*\* le commit de code `81dca871`/);
        expect(roadmap).not.toMatch(/StoryArc hors répartition|StoryArc chains stay outside the split/);
        expect(readme).not.toMatch(/`\/vf-status` reste inchangé|visibilité par événement[^\n]*reste à faire/);

        // Last retrieval: provisional search trace, finalized block, bytes, budget state and new statuses.
        const lastRetrieval = sectionOf(readme, '### Last retrieval');
        expect(lastRetrieval).not.toMatch(/avant les éventuelles réductions de budget/);
        expect(lastRetrieval).toMatch(/provisoire/);
        expect(lastRetrieval).toMatch(/finalisée/);
        expect(lastRetrieval).toMatch(/octets UTF-8 du bloc complet/);
        expect(lastRetrieval).toMatch(/shared budget finalized/);
        expect(lastRetrieval).toMatch(/shared budget not used/);
        expect(lastRetrieval).toMatch(/Dropped by budget/);
        expect(lastRetrieval).toMatch(/Trimmed by formatting or budget/);
        expect(lastRetrieval).toMatch(/trimmed_by_budget/);
        expect(lastRetrieval).toMatch(/Replaced by StoryArc/);
        expect(lastRetrieval).toMatch(/replaced_by_story_arc/);
        expect(lastRetrieval).toMatch(/finalize\(\)/);
        expect(lastRetrieval).toMatch(/Agent Mode/);
        expect(lastRetrieval).toMatch(/StoryArc/);
        const traceSource = read('src/shared/retrieval-trace.js');
        expect(traceSource).toMatch(/TRIMMED_BY_BUDGET: 'trimmed_by_budget'/);
        expect(traceSource).toMatch(/REPLACED_BY_STORY_ARC: 'replaced_by_story_arc'/);
        expect(traceSource).toMatch(/export function finalizeRetrievalTrace/);
        const inspectorSource = read('src/features/vecttauri/retrieval-inspector.js');
        expect(inspectorSource).toContain("'Trimmed by formatting or budget'");
        expect(inspectorSource).toContain("'Replaced by StoryArc'");
        expect(roadmap).toMatch(/Trace finale Last retrieval/);
        expect(roadmap).toMatch(/trimmed_by_budget/);
        expect(roadmap).toMatch(/replaced_by_story_arc/);

        // Dedup reads raw similarity, while the rest of the RRF/recall issue stays open.
        expect(roadmap).toMatch(/Dédup : similarité brute \(corrigé Phase 1A/);
        expect(roadmap).toMatch(/eventSimilarityOf/);
        expect(roadmap).toMatch(/RRF/);
        expect(roadmap).not.toMatch(/^- \*\*Scores incomparables entre voies\*\* dans les déduplications/m);
        const retrievalSource = read('src/features/eventbase/eventbase-retrieval.js');
        expect(retrievalSource).toMatch(/eventSimilarityOf\(candidate\)/);
        expect(retrievalSource).toMatch(/const DUPLICATE_SCORE_OVERRIDE = 0\.75/);

        // AutoSync refusal warning with its kept count, per-event visibility and /vf-status.
        const warningWithCount = 'Memories of messages deleted at the end of this chat were kept (3 events): the automatic purge was refused because the kept story moved or a summary replaced messages. Review or delete those events in the Database Browser so they are not recalled.';
        expect(readme).toContain(warningWithCount);
        expect(autoSyncDoc).toContain(warningWithCount);
        expect(readme).toMatch(/`eventKeys` liste au plus 50 clés/);
        expect(readme).toMatch(/`eventCount` compte tous les événements conservés/);
        expect(readme).toMatch(/removeDeletedTailRefusalKeys/);
        expect(readme).toMatch(/Kept after deleted end/);
        expect(readme).toMatch(/deletedTailRefusal/);
        expect(readme).toMatch(/Warning:/);
        expect(readme).toMatch(/The automatic purge was refused: memories of messages deleted at the end of this chat were kept \(3 events\)/);
        expect(autoSyncDoc).toMatch(/The automatic purge was refused: memories of messages deleted at the end of this chat were kept \(N events\)/);
        expect(autoSyncDoc).toContain('The next auto-sync check lists the events still kept.');
        expect(roadmap).toMatch(/getDeletedTailRefusal/);
        expect(roadmap).toMatch(/eventKeys/);
        expect(roadmap).toMatch(/removeDeletedTailRefusalKeys/);
        expect(roadmap).toMatch(/\/vf-status/);
        expect(roadmap).toMatch(/The automatic purge was refused: memories of messages deleted at the end of this chat were kept \(N events\)/);
        expect(roadmap).toContain('The next auto-sync check lists the events still kept.');
        expect(roadmap).not.toMatch(/refus n'apparaît qu'en journal Verbose ; sa visibilité dans l'interface est renvoyée en Phase 1/);
        expect(roadmap).not.toMatch(/visibilité UI du refus est renvoyée en Phase 1/);
        const storeSource = read('src/features/eventbase/eventbase-store.js');
        expect(storeSource).toMatch(/export function getDeletedTailRefusal/);
        expect(storeSource).toMatch(/export function removeDeletedTailRefusalKeys/);
        expect(read('src/features/eventbase/eventbase-deleted-messages-core.js')).toMatch(/export function deletedTailCandidates/);
        expect(read('src/features/eventbase/eventbase-deleted-messages-core.js')).toMatch(/DELETED_TAIL_CANDIDATE_LIMIT = 50/);
        expect(read('src/features/settings-panel/autosync-page-markup.js')).toContain('Memories of messages deleted at the end of this chat were kept');
        expect(read('src/features/slash-commands/slash-commands-core.js')).toMatch(/export function deletedTailRefusalOf/);
        expect(read('src/features/slash-commands/slash-commands-core.js')).toContain('Warning:');
        expect(read('src/features/database-browser/chunk-visualizer-markup.js')).toContain('Kept after deleted end');
        expect(read('src/features/database-browser/chunk-visualizer-markup.js')).toMatch(/The automatic purge was refused/);

        // Embedding calls & cache: card, refresh, reset and the documented limits.
        const embeddingSection = sectionOf(readme, '### Embedding calls & cache');
        expect(embeddingSection).toMatch(/5 s/);
        expect(embeddingSection).toMatch(/Reset counters/);
        expect(embeddingSection).toMatch(/Provider requests/);
        expect(embeddingSection).toMatch(/Exact embedding cache/);
        expect(embeddingSection).toMatch(/coût en USD/i);
        expect(embeddingSection).toMatch(/Prompt tokens/);
        expect(embeddingSection).toMatch(/Total tokens/);
        expect(embeddingSection).toMatch(/Calls with token report/);
        expect(embeddingSection).toMatch(/Calls without token report/);
        expect(embeddingSection).toMatch(/tokenReports \+ tokensUnknown = calls/);
        expect(embeddingSection).toMatch(/jamais estimés/);
        expect(embeddingSection).toMatch(/côté hôte/);
        expect(embeddingSection).toMatch(/batch-embeddings/);
        expect(embeddingSection).toMatch(/session/);
        expect(embeddingSection).toMatch(/n[’']a pas été validé sur un hôte réel/);
        expect(embeddingSection).toMatch(/Aucun texte, prompt, URL, modèle, clé ni message d[’']erreur/);
        const usageSource = read('src/features/vector-backend/embedding-usage.js');
        expect(usageSource).toMatch(/embeddingDiagnosticsSnapshot/);
        expect(usageSource).toMatch(/promptTokens/);
        expect(usageSource).toMatch(/tokenReports/);
        expect(usageSource).toMatch(/tokensUnknown/);
        const diagnosticsMarkup = read('src/features/diagnostics/diagnostics-dialog-markup.js');
        expect(diagnosticsMarkup).toContain('Embedding calls & cache');
        expect(diagnosticsMarkup).toContain('Prompt tokens');
        expect(diagnosticsMarkup).toContain('Calls with token report');
        expect(diagnosticsMarkup).toContain('Memory budget (bytes)');
        expect(diagnosticsMarkup).toContain('Protected over target');
        expect(diagnosticsMarkup).toContain('Dropped by the budget');
        expect(actionToolsDoc).toMatch(/## Embedding calls & cache/);
        expect(actionToolsDoc).toMatch(/## Memory budget \(bytes\)/);
        expect(actionToolsDoc).toContain('Kept after deleted end');
        expect(roadmap).toMatch(/Embedding calls & cache/);
        expect(roadmap).toMatch(/embedding-usage\.js/);
        expect(roadmap).toMatch(/non validé sur hôte réel/);
        expect(roadmap).not.toMatch(/les embeddings restent hors comptabilité, Jev sans tokens de complétion\./);

        // Phase 1B: StoryArc joins the budget, memoryBudget/card, refusal and tokens are pinned.
        expect(readme).toMatch(/Memory budget \(bytes\)/);
        expect(readme).toMatch(/contextReport\(\)\.memoryBudget/);
        expect(readme).toMatch(/\[MemoryBudget\]/);
        expect(readme).toMatch(/Protected over target/);
        expect(readme).toMatch(/StoryArc en fait partie/);
        expect(readme).toMatch(/StoryArc n[’']a pas de part propre/);
        expect(readme).toMatch(/premier événement et la tête \+ première ligne StoryArc restent protégés/);
        expect(readme).toMatch(/bonus de forte correspondance/);
        expect(readme).toMatch(/LoreBase n[’']a pas de compteur d[’']écartés/);
        expect(readme).not.toMatch(/les chaînes StoryArc restent séparées|StoryArc chains stay outside/);
        expect(eventbaseDoc).toMatch(/StoryArc is now part of the budget/);
        expect(eventbaseDoc).not.toMatch(/Whole StoryArc chains and other protected blocks remain intact/);
        expect(eventbaseDoc).toMatch(/StoryArc has no share of its own/);
        expect(eventbaseDoc).toMatch(/Memory budget \(bytes\)/);
        const injectionCore = read('src/shared/eventbase-injection-core.js');
        expect(injectionCore).toMatch(/maxBytes/);
        expect(injectionCore).toMatch(/protectedOverBytes/);
        expect(read('src/shared/context-report.js')).toMatch(/memoryBudget/);
        expect(roadmap).toMatch(/formatStoryArcForInjection/);
        expect(roadmap).toMatch(/contextReport\(\)\.memoryBudget/);
        expect(roadmap).toMatch(/plafond dur absolu/);
        expect(roadmap).toMatch(/promptTokens/);
        expect(roadmap).toMatch(/tokensUnknown/);
        expect(roadmap).toMatch(/Flake sans cause[\s\S]{0,900}Phase 1B/);
        expect(roadmap).toMatch(/EventBase \/ StoryArc/);

        expect(recallLabDoc).toMatch(/^# Recall Lab/m);
        expect(recallLabDoc).toMatch(/^## Dataset JSON, versions 1 and 2/m);
        expect(recallLabDoc).toMatch(/^## Comparing two extractions of one chat/m);
        expect(recallLabDoc).toMatch(/Recall@K/);
        expect(recallLabDoc).toMatch(/recallAll/);
        expect(recallLabDoc).toMatch(/MRR/);
        expect(recallLabDoc).toMatch(/nDCG@K/);
        expect(recallLabDoc).toMatch(/[Cc]ontamination/);
        expect(recallLabDoc).toMatch(/[Ff]alse supersession/);
        expect(recallLabDoc).toMatch(/resolvedStaleInjectedIds/);
        expect(recallLabDoc).toMatch(/42 questions/);
        expect(recallLabDoc).toMatch(/34 scenario events/);
        expect(recallLabDoc).toMatch(/Limits of v0/);
        expect(recallLabDoc).toMatch(/shared budget/i);
        expect(recallLabDoc).toMatch(/locked/i);
        expect(recallLabDoc).toMatch(/jsdom/);
        expect(readme).toMatch(/npm audit --omit=dev/);
        expect(readme).toMatch(/webkit-replay/);
    });

    it('does not resurrect the retired documentation debt as open', () => {
        expect(roadmap).not.toMatch(/défauts « off by default » périmés dans `eventbase\.md`/);
        expect(roadmap).not.toMatch(/pointe vers un `CLAUDE\.md` absent/);
        expect(read('GEMINI.md')).not.toContain('CLAUDE.md');
    });
});
