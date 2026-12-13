/**
 * ============================================================================
 * PICK FILES
 * ============================================================================
 * The one door to the browser's file picker, copied from mvu-helper's
 * shared/pick-files.js. The input is created for each pick and never joins the
 * page, as SillyTavern's own pickers do (promptForAvatarFile in its utils.js). An
 * input inside a VectFox dialog would sit in a SillyTavern popup: dismissing its
 * picker fires a `cancel` event that bubbles from the input to the popup's
 * <dialog>, the popup takes any `cancel` for Escape, and the whole dialog closes.
 * tests/file-picker-boundary.test.js refuses a file input anywhere else in src.
 * ============================================================================
 */

/** Ceiling for a picked file a caller reads whole as text, aligned on the collections import ceiling
 *  (MAX_IMPORT_FILE_BYTES, collections/collection-export.js): a chat archive is the same kind of file. */
export const MAX_PICKED_FILE_BYTES = 400 * 1024 * 1024;

/** Ceilings for a picture picked only to be drawn on a canvas (a PNG export card): bytes, and pixels
 *  before decoding — a small file can still describe a canvas of gigabytes. 32 MiB and 32
 *  megapixels cover ordinary photos whole while a 20000×20000 bomb is refused before it is drawn. */
export const MAX_PICKED_IMAGE_BYTES = 32 * 1024 * 1024;
export const MAX_PICKED_IMAGE_PIXELS = 32_000_000;

/**
 * Why a picked file is over the byte ceiling, or '' when it is within it (or carries no size, as
 * the plain objects some callers and tests hand over do not). Callers check before any read.
 */
export function pickedFileTooLarge(file, maxBytes = MAX_PICKED_FILE_BYTES) {
    return typeof file?.size === 'number' && file.size > maxBytes
        ? `File too large: ${file.size} bytes (max ${maxBytes} bytes).`
        : '';
}

/**
 * Why a picked picture is over the image ceilings, or '' when it is within them. Dimensions come
 * from the browser's own decoder where it offers one, before anything is drawn on a canvas; where
 * it does not, the byte ceiling alone stands.
 *
 * @param {{size?: number}} file
 * @returns {Promise<string>}
 */
export async function imageFileProblem(file) {
    const tooLarge = pickedFileTooLarge(file, MAX_PICKED_IMAGE_BYTES);
    if (tooLarge) return tooLarge;
    if (typeof createImageBitmap !== 'function') return '';
    try {
        const bitmap = await createImageBitmap(file);
        const pixels = bitmap.width * bitmap.height;
        bitmap.close?.();
        return pixels > MAX_PICKED_IMAGE_PIXELS
            ? `Image too large: ${bitmap.width}×${bitmap.height} (${pixels} pixels, max ${MAX_PICKED_IMAGE_PIXELS}).`
            : '';
    } catch {
        return 'This image could not be read.';
    }
}

/**
 * Ask the user for files. Call it straight from a click handler: a browser opens a picker only during the user's
 * gesture. Resolves with the picked files, or [] when the picker is dismissed; a browser that fires no `cancel` on a
 * file input leaves the promise pending, which holds nothing.
 *
 * @param {{accept?: string, isMultiple?: boolean}} [options] - accept: the input's accept list
 * @returns {Promise<File[]>}
 */
export function pickFiles({ accept = '', isMultiple = false } = {}) {
    return new Promise((resolve) => {
        const input = document.createElement('input');
        input.type = 'file';
        if (accept) input.accept = accept;
        input.multiple = isMultiple;
        input.onchange = () => resolve([...(input.files || [])]);
        input.oncancel = () => resolve([]);
        input.click();
    });
}
