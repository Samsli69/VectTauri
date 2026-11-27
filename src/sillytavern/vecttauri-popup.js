// VectTauri's own popup surfaces go through this wrapper, the one place that
// touches the host popup layer. It uses the GUI-DNA notice dialog already
// provided by VectFox alpha.
import { noticePopup } from './popup.js';

export function openVectTauriPopup(body, options = {}) {
    return noticePopup(options.lines || [], { body, isWide: options.isWide !== false });
}
