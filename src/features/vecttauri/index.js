// VectTauri-specific additions kept after the VectFox alpha rebase.
export { fetchCoreFacts } from './eventbase-core-facts.js';
export {
    clearStoryState,
    currentStoryStateText,
    estimateRebuildCalls,
    getStoryStateRecord,
    getStoryStateText,
    onExtractionRun,
    onFullIngestionRun,
    rebuildStoryState,
    rewindStoryState,
    resolveStoryStateConfig,
    runStoryStateInjection,
    setStoryStateText,
    undoStoryState,
    updateStoryState,
} from './story-state.js';
export { openRetrievalInspector } from './retrieval-inspector.js';
