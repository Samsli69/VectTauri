/**
 * The embedding sources VectTauri embeds itself, in the WebView, before a search or an insert on Standard. Every other
 * source is embedded by the TauriTavern host inside the Standard request that searches or stores.
 */
export const CLIENT_SIDE_SOURCES = Object.freeze(['electronhub', 'custom']);
