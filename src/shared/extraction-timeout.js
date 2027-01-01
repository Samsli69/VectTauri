// Adapt only to recent calls on this EventBase provider and model. Timeouts give
// a lower bound on latency. Ignore user cancellations and unrelated failures.
export function extractionTimeoutMs(settings, { provider, model }, history) {
    const floor = Number(settings.eventbase_timeout_ms) || 60000;
    const cap = Math.min(300000, Math.floor(Number(settings.eventbase_adaptive_timeout_cap_ms)));
    if (!(cap > floor) || !provider || !model) return floor;
    // recentLlmCalls bounds its labels before retaining them.
    const providerLabel = provider.trim().slice(0, 160);
    const modelLabel = model.trim().slice(0, 160);
    const durations = history.filter(call => call.feature === 'eventbase'
        && call.provider === providerLabel && call.model === modelLabel
        && (call.outcome === 'ok' || call.outcome === 'timed-out')
        && Number.isFinite(call.durationMs)).slice(-8).map(call => call.durationMs);
    return Math.max(floor, Math.min(cap, Math.ceil(1.5 * Math.max(0, ...durations))));
}

// Caller cancellation is checked first by the workflow and the part splitter. Some hosts, TauriTavern among them,
// report a request deadline as AbortError (never TimeoutError); an aborted caller signal is a cancellation, never a
// timeout, so the signal a caller passes tells the two apart even when the error name alone cannot.
export function isExtractionTimeout(error, callerSignal = null) {
    if (callerSignal?.aborted) return false;
    return error?.name === 'TimeoutError' || error?.name === 'AbortError'
        || /aborted|timeout|timed out/i.test(error?.message || '');
}
