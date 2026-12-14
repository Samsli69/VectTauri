import { waitUnlessAborted } from '../../shared/abortable-wait.js';
import { CONNECTION_PROFILE_PROVIDER } from '../../shared/constants.js';
import { extractionModelDetails } from '../../shared/extraction-model.js';
import { connectionProfileApi, connectionProfileSource } from '../../sillytavern/connection-profiles.js';
import { getRequestHeaders } from '../../sillytavern/requests.js';
import { describeChatConnectionProfile, readOpenRouterCatalogue, resolveModelParameterStyle } from '../llm-provider/index.js';

function routeOf(settings) {
    const provider = String(settings.chat_provider || 'openrouter').toLowerCase();
    if (provider === CONNECTION_PROFILE_PROVIDER) {
        const profile = describeChatConnectionProfile(settings.chat_connection_profile_id, { feature: 'EventBase', page: 'Core' });
        if (profile.problem) return { model: '', problem: profile.problem };
        // A custom profile owns its URL and key. Never substitute the manual endpoint or its active key.
        return { model: profile.model, api: connectionProfileApi(profile), source: connectionProfileSource(profile) };
    }
    const model = String(settings.chat_model || '').trim();
    if (provider === 'vllm') {
        const baseUrl = String(settings.chat_vllm_url || '').trim().replace(/\/+$/, '');
        return { model, api: 'chat', source: 'custom', baseUrl, problem: baseUrl ? '' : 'Set the EventBase base URL on Core.' };
    }
    if (provider === 'openrouter') return { model, api: 'chat', source: provider };
    return { model: '', problem: 'Choose a supported EventBase provider on Core.' };
}

// Same listing routes as Core → Choose. No chat messages or generation request.
async function catalogueFor(route, signal) {
    if (route.source === 'openrouter') return readOpenRouterCatalogue(signal);
    const response = await fetch('/api/backends/chat-completions/status', {
        method: 'POST', headers: getRequestHeaders(), signal,
        body: JSON.stringify({ chat_completion_source: 'custom', custom_url: route.baseUrl }),
    });
    if (!response.ok) return null;
    const body = await response.json();
    if (body?.error) return null;
    return Array.isArray(body) ? body : body?.data ?? body?.models;
}

/** Explicit, read-only estimation. A slow or unavailable catalogue leaves unknown figures blank. */
export async function extractionModelInfo(settings = {}) {
    const style = resolveModelParameterStyle(settings);
    const maxTokens = settings.eventbase_max_tokens || 4096; // _requestExtraction fallback
    let route;
    try {
        route = routeOf(settings);
    } catch {
        route = { model: '', problem: 'Cannot read the EventBase connection profile.' };
    }
    let catalogue;
    if (route.model && (route.source === 'openrouter' || route.baseUrl)) {
        const controller = new AbortController();
        try {
            catalogue = await Promise.race([catalogueFor(route, controller.signal), waitUnlessAborted(5000, controller.signal)]);
        } catch {
            // Provider errors can contain private endpoint details. Report missing metadata only.
            catalogue = null;
        } finally {
            controller.abort();
        }
    }
    return extractionModelDetails({ ...route, style, maxTokens, catalogue });
}
