// toast.js — VectTauri's toasts, shown as plain text.
//
// Stock toastr renders the message (and title) as HTML unless its escapeHtml
// option is on, and VectTauri must not set that global: other extensions share
// the page. So every VectTauri toast goes through here, which neutralizes
// &, < and > in the message and title first — a lorebook name or a server
// error can then never become markup. When the host toastr already escapes
// (escapeHtml on), the text is passed through untouched so nothing is
// escaped twice. Quotes and apostrophes are safe in element text and are
// left alone. A missing toastr (tests, non-page contexts) is a no-op.

function hostEscapesItself() {
    try {
        return globalThis.toastr?.options?.escapeHtml === true;
    } catch {
        return false;
    }
}

const asText = value => (typeof value === 'string' && !hostEscapesItself()
    ? value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    : value);

function forward(kind, args) {
    const notify = globalThis.toastr?.[kind];
    if (typeof notify !== 'function') return undefined;
    const [message, title, ...rest] = args;
    return title === undefined
        ? notify(asText(message))
        : notify(asText(message), asText(title), ...rest);
}

/** Toasts in VectTauri's own voice: same shapes as toastr, text always plain. */
export const toast = {
    info: (...args) => forward('info', args),
    success: (...args) => forward('success', args),
    warning: (...args) => forward('warning', args),
    error: (...args) => forward('error', args),
};
