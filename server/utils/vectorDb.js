const knowledge = require('./chessKnowledge');

const documents = knowledge.map(d => d.title + ': ' + d.content);
const tokens = s => s.toLowerCase().match(/[a-z]+[1-8]|[a-z]{3,}/g) || [];
const terms = documents.map(s => new Set(tokens(s)));

function best(scores) {
  return scores.map((score, i) => ({ score, entry: knowledge[i] }))
    .filter(x => x.score > 0).sort((a,b) => b.score - a.score).slice(0,3).map(x => x.entry);
}

function cosine(a, b) {
  if (a.length !== b.length) throw Error('Embedding dimension mismatch');
  let dot = 0, aa = 0, bb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    aa += a[i] * a[i];
    bb += b[i] * b[i];
  }
  return dot / (Math.sqrt(aa * bb) || 1);
}

function retriever(provider) {
  let index, retryAt = 0;
  return async (query, signal) => {
    if (provider?.embed && Date.now() >= retryAt) {
      try {
        // These 60 documents are immutable for the life of the process.
        index ??= provider.embed(documents, signal);
        const vectors = await index;
        const [target] = await provider.embed([query], signal);
        return { retrieval: 'vector', docs: best(vectors.map(v => cosine(v, target))) };
      } catch {
        index = null;
        retryAt = Date.now() + 60000;
      }
    }
    const words = [...new Set(tokens(query))];
    return { retrieval: 'keyword', docs: best(terms.map(set => words.filter(w => set.has(w)).length)) };
  };
}
module.exports = { retriever };
