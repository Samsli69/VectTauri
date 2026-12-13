// Only shorten a field if a unique named entry in the assembled system messages carries its full text.
// Never edit conversation turns, source records, or the host's reusable injection slots.
const encoder = new TextEncoder();

export function compressLoreCopies(messages, block, summaries, tag) {
    if (!Array.isArray(messages) || !block || !summaries?.length) return null;
    const system = messages.filter(m => m?.role === 'system' && typeof m.content === 'string');
    const targets = system.filter(m => m.content.includes(block));
    if (targets.length !== 1) return null;
    const target = targets[0];
    if (target.content.indexOf(block) !== target.content.lastIndexOf(block)) return null;
    const names = new Map();
    const references = new Map();
    const wanted = new Set(summaries);
    for (const message of system) {
        const lines = message.content.replace(block, '').split('\n');
        let end = -1;
        for (const [i, line] of lines.entries()) {
            if (line.trim() === `<${tag}>`) {
                if (i < end) return null;
                end = lines.indexOf(`</${tag}>`, i + 1);
                if (end < 0) return null;
                continue;
            }
            if (i + 2 >= end) continue;
            const name = line.match(/^<([\p{L}\p{N}_]{1,60})>$/u)?.[1];
            if (!name) continue;
            names.set(name, (names.get(name) ?? 0) + 1);
            const text = lines[i + 1];
            if (wanted.has(text) && lines[i + 2] === `</${name}>`) references.set(text, name);
        }
    }
    let count = 0;
    const shorter = block.split('\n').map(line => {
        if (!line.startsWith('summary: ')) return line;
        const text = line.slice(9);
        const name = references.get(text);
        if (!name || names.get(name) !== 1) return line;
        const ref = `[See ${tag}: ${name}]`;
        if (encoder.encode(text).length < encoder.encode(ref).length + 32) return line;
        count++;
        return 'summary: ' + ref;
    }).join('\n');
    if (!count) return null;
    const messagesOut = messages.map(m => m === target ? { ...m, content: m.content.replace(block, () => shorter) } : m);
    return { messages: messagesOut, count, shorter };
}
