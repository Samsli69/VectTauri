// import-file-worker.js — parses an import file's text off the main thread,
// so a large file's JSON.parse does not freeze the page. Self-contained by
// design: a worker loads no imports from the extension graph. Load failures
// are the caller's to fall back from (collection-export.js parseImportJson).

self.onmessage = event => {
    try {
        self.postMessage({ ok: true, data: JSON.parse(event.data.text) });
    } catch (error) {
        self.postMessage({ ok: false, error: String(error?.message || error) });
    }
};
