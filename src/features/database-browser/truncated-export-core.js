/**
 * Whether an export result or an export file stopped at the export limit (collection-export.js flags it
 * `truncated`, on the file and in its stats, rather than presenting a partial export as complete), and the
 * words the Database Browser says about it on its export toasts and in its import confirmation, before an
 * overwrite can quietly replace a fuller collection with only part of it. Pure.
 */

/**
 * @param {unknown} exportData An exportCollection result, or a parsed export file
 * @returns {boolean}
 */
function isTruncatedExport(exportData) {
    return exportData?.truncated === true || exportData?.stats?.truncated === true;
}

/**
 * The chunk count the export or file carries, when it carries one.
 * @param {unknown} exportData
 * @returns {number|null}
 */
function truncatedExportChunkCount(exportData) {
    const fromStats = exportData?.stats?.chunkCount;
    if (Number.isFinite(fromStats)) return fromStats;
    if (Array.isArray(exportData?.chunks)) return exportData.chunks.length;
    return null;
}

const carriedCount = (exportData) => {
    const count = truncatedExportChunkCount(exportData);
    return count === null ? '' : ` — ${count} chunks exported`;
};

/**
 * The warning on a single export's toast, or null when the export is not truncated.
 * @param {unknown} exportData
 * @returns {string|null}
 */
export function describeTruncatedExport(exportData) {
    if (!isTruncatedExport(exportData)) return null;
    return `Warning: truncated at the export limit${carriedCount(exportData)}, and chunks beyond the limit may be missing.`;
}

/**
 * The warning in the import confirmation for a truncated export file, or null when the file is not truncated.
 * @param {unknown} data
 * @returns {string|null}
 */
export function describeTruncatedImport(data) {
    if (!isTruncatedExport(data)) return null;
    return `Warning: this file is a truncated export (truncated at the export limit)${carriedCount(data)}, and chunks beyond the limit may be missing, so it may hold only part of the collection it was exported from.`;
}

/**
 * The warning on the bulk export's toast, naming each truncated export and the count it carried, or null when
 * none of them truncated.
 * @param {Array<{name: string, exportData: unknown}>} exports
 * @returns {string|null}
 */
export function describeTruncatedBulkExport(exports) {
    const truncated = (exports ?? []).filter(({ exportData }) => isTruncatedExport(exportData));
    if (!truncated.length) return null;
    const named = truncated.map(({ name, exportData }) => `${name}${carriedCount(exportData)}`).join(', ');
    return `Warning: truncated at the export limit — ${named}; chunks beyond the limit may be missing.`;
}
