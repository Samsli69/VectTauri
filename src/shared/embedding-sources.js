/**
 * The embedding sources VectTauri embeds itself, in the WebView, before a search or an insert on Standard. Every other
 * source is embedded by the TauriTavern host inside the Standard request that searches or stores.
 */
export const CLIENT_SIDE_SOURCES = Object.freeze(['electronhub', 'custom']);

/**
 * The sources the TauriTavern built-in Similharity transport embeds in the WebView: the client-side sources and the
 * manual HTTP providers. transformers and the host-held sources are not in it (builtin-embedding.js).
 */
export const WEBVIEW_EMBEDDING_SOURCES = Object.freeze([
    ...CLIENT_SIDE_SOURCES, 'llamacpp', 'koboldcpp', 'vllm', 'ollama', 'openrouter',
]);
