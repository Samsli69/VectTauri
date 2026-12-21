/**
 * The open chat's bench labels made from the LoreBase tester (lorebase-bench-labels-core.js): Label for the bench
 * keeps a report's scene in the chat's metadata, and the bench card's Tester labels loads them. Each chat has its own.
 */
import { getContext, getCurrentChatId, saveChatMetadataField } from '../../sillytavern/chat.js';
import { labelsOfTesterScenes, testerSceneOf, testerScenesOf, withTesterScene } from './lorebase-bench-labels-core.js';

// The field of a chat's metadata that holds its tester labels.
const LABELS_KEY = 'vectfox_lorebase_bench_labels';

const scenesHere = () => testerScenesOf(getContext()?.chatMetadata?.[LABELS_KEY]);

/**
 * Keep a report's scene as a bench label of the open chat.
 * @param {object} report - A tester report, from loreBaseReports
 * @returns {Promise<number|null>} How many scenes the chat has labelled, or null when the report has no scene to label
 */
export async function labelReportForBench(report) {
    const scene = testerSceneOf(report);
    if (!scene) return null;
    const scenes = withTesterScene(scenesHere(), scene);
    await saveChatMetadataField(LABELS_KEY, scenes);
    return scenes.length;
}

/**
 * The open chat's tester labels, as the bench card's labels; null when it has none.
 * @returns {object|null}
 */
export function testerLabelsHere() {
    const scenes = scenesHere();
    return scenes.length ? labelsOfTesterScenes(scenes, getCurrentChatId() ?? null) : null;
}
