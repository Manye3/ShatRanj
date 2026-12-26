const knowledge = require('./chessKnowledge');

const documents = knowledge.map(d => d.title + '. ' + d.content);
const stop = new Set('with from this that their your when there should could would have what which the for and are how can one two'.split(' '));
const tokens = text => (text.toLowerCase().match(/[a-z]+[1-8]|[a-z]{3,}/g) || []).filter(t => !stop.has(t));
const terms = documents.map(text => new Set(tokens(text)));
const titleTerms = knowledge.map(d => new Set(tokens(d.title)));
const weights = new Map();
for (const words of terms) for (const term of words) weights.set(term,(weights.get(term) || 0)+1);

// Use only main-line moves printed in the notes. A shared starting move
// alone is not evidence that a particular variation was reached.
const openings = knowledge.map(d => {
  const line = d.category === 'opening' && d.content.match(/\((1\.[^)]+)\)/)?.[1];
  if (!line) return null;
  return line.replace(/\d+\./g,'').split(' ');
});

function rank(scores) {
  return scores.map((score,i)=>({score,entry:knowledge[i]})).filter(x=>x.score>0)
    .sort((a,b)=>b.score-a.score).slice(0,3).map(x=>x.entry);
}

function keywordScores(query) {
  const words = [...new Set(tokens(query))];
  return terms.map((terms,i) => words.reduce((score,w) => {
    if (!terms.has(w)) return score;
    const rarity = Math.log(1 + knowledge.length / weights.get(w));
    return score + rarity * (titleTerms[i].has(w) ? 2 : 1);
  },0));
}

function normalize(vector) {
  const length = Math.hypot(...vector);
  if (!Number.isFinite(length) || !length) throw Error('Invalid embedding');
  return vector.map(x=>x/length);
}

function retriever(provider) {
  let index, retryAt = 0;
  const recent = new Map();

  async function similarities(query,signal) {
    if (recent.has(query)) return recent.get(query);
    const now = Date.now();
    if (!provider?.embed || now < retryAt) return null;
    try {
      // A failed query must not discard a successfully built document index.
      index ??= provider.embed(documents,signal).then(v=>v.map(normalize)).catch(error=>{
        index = null;
        throw error;
      });
      const vectors = await index;
      const [vector] = await provider.embed([query],signal);
      const target = normalize(vector);
      const scores = vectors.map(v => {
        if (v.length !== target.length) throw Error('Embedding dimension mismatch');
        return v.reduce((sum,n,i)=>sum + n*target[i],0);
      });
      if (recent.size >= 128) recent.delete(recent.keys().next().value);
      recent.set(query,scores);
      return scores;
    } catch {
      retryAt = Date.now() + 60000;
      return null;
    }
  }

  return async (query,signal,options = {}) => {
    if (options.movesOnly) {
      // A SAN line is a sequence, not a sentence. Match it locally before
      // considering semantic search on an optional natural-language question.
      const moves = options.opening?.split(' ') || [];
      const exact = openings.map(line => line && line.every((san,i)=>san===moves[i]) ? line.length : 0);
      const docs = rank(exact).slice(0,1);
      return { retrieval:docs.length ? 'opening' : 'none', docs };
    }
    const lexical = keywordScores(query);
    const vector = await similarities(query,signal);
    const max = Math.max(...lexical,1);
    const scores = lexical.map((value,i) => vector ? 0.5 * value/max + 0.5 * vector[i] : value);
    const moves = options.opening?.split(' ');
    if (moves) {
      for (const [i,line] of openings.entries()) {
        if (!line) continue;
        const match = line.every((san,j)=>san === moves[j]);
        scores[i] = match ? 100 + line.length : 0;
      }
    }
    const docs = rank(scores);
    const retrieval = vector ? 'hybrid' : 'keyword';
    return {
      retrieval, docs,
      ...(options.compare && { keyword:rank(lexical), vector:vector && rank(vector) }),
    };
  };
}

module.exports = { retriever };
