import { bench, vi } from 'vitest';
import { BM25Scorer } from '../src/features/keyword-search/bm25-scorer.js';

vi.mock('../src/sillytavern/log.js', () => ({ log: { verbose() {}, warn() {}, enabled: () => false } }));

const terms = ['magic', 'wizard', 'spell', 'dragon', 'fire', 'healing', 'mana', 'power'];
const corpus = Array.from({ length: 100 }, (_, id) => ({
    id, text: `Document ${id}: ${terms[id % terms.length]} content with some random text`,
}));
const scorer = new BM25Scorer();
scorer.indexDocuments(corpus);

bench('index 100 documents', () => {
    new BM25Scorer().indexDocuments(corpus);
});
bench('top 10 of 100', () => {
    scorer.search('magic wizard spell dragon', 10);
});
