/**
 * The source and model a listing of Similharity's /chunks/list names. The external Similharity plugin keeps one
 * Standard index per source and model, so a collection embedded with another model than the one set now is read under
 * its own. TauriTavern's built-in transport keys chunks by collection alone and ignores both.
 */

import { getModelFromSettings } from '../embedding/index.js';

/**
 * The source and model a listing asks for: those the caller names for the collection (`options.source`, with its
 * model, '' when unknown), else the embedding model set now.
 *
 * @param {object} settings - VectFox settings
 * @param {{source?: string, model?: string}} [options] - The collection's own source and model, from its discovery
 * @returns {{source: string, model: string}}
 */
export function indexOfListing(settings, options = {}) {
    if (options.source) return { source: options.source, model: options.model || '' };
    return { source: settings.embedding_provider || 'transformers', model: getModelFromSettings(settings) };
}
