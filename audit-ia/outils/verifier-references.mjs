import { readFileSync, readdirSync, existsSync } from 'node:fs';
import path from 'node:path';
const root = process.cwd();
const dirs = ['audit-ia/sections'];
const files = [];
for (const dir of dirs) for (const f of readdirSync(path.join(root, dir))) if (f.endsWith('.md')) files.push(path.join(dir, f));
const re = /\b((?:src|tests|Doc|tools)\/[A-Za-z0-9_./\-]+(?:\.[A-Za-z0-9]+)?):(\d+)(?:-(\d+))?/g;
const problems = []; let refs = 0;
for (const file of files) {
  const text = readFileSync(path.join(root, file), 'utf8');
  for (const m of text.matchAll(re)) {
    refs++;
    const [, p, a, b] = m;
    const abs = path.join(root, p);
    if (!existsSync(abs)) { problems.push(`${file}: missing file ${p}`); continue; }
    const raw = readFileSync(abs, 'utf8');
    const lines = raw.endsWith('\n') ? raw.split('\n').length - 1 : raw.split('\n').length;
    const start = Number(a), end = b ? Number(b) : start;
    if (start < 1 || end < start || end > lines) problems.push(`${file}: ${p}:${a}${b?`-${b}`:''} out of range (${lines} lines)`);
  }
}
console.log(`refs=${refs} problems=${problems.length}`);
for (const p of problems) console.log(p);
