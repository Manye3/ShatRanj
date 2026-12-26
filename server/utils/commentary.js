// Position facts and references come from the server. A prose answer should
// never present a different numbered ply as a continuation of this one.
function commentary(text, move) {
  const fragments = [];
  // A period after a move number (4.Ba4 or 4. Ba4) is part of the SAN label.
  const normalized = text.replace(/\b(\d+\.{1,3})\s+(?=[KQRBN]?[a-h]?[1-8]?x?[a-h][1-8]|O-O)/g, '$1');
  for (const segment of normalized.split(/(?<=[.!?])\s+/u)) {
    const sentence = segment.trim();
    const labels = sentence.match(/\b\d+\.{1,3}\s*(?:[KQRBN]?[a-h]?[1-8]?x?[a-h][1-8](?:=[QRBN])?|O-O(?:-O)?)[+#]?/g) || [];
    if (labels.some(label=>label.replace(/\s/g,'') !== move.label)) continue;
    if (!sentence || /https?:\/\/|www\.|\b(?:forced mate|best move|mate in \d+)\b/i.test(sentence)) continue;
    // A fluent answer can also smuggle in a different unnumbered move.
    const plain = sentence.replaceAll(move.label, '');
    if (/\b(?:[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h]x[a-h][1-8]|O-O(?:-O)?)\b/.test(plain)) continue;
    const squares = plain.match(/\b[a-h][1-8]\b/g) || [];
    if (squares.some(square => square !== move.from && square !== move.to)) continue;
    if (move.checkmate && /\b(draw|stalemate|sacrifice|escape|survive|defend|next move|reply|replies)\b/i.test(plain)) continue;
    if (move.checkmate === false && /\b(?:checkmate|mating|mate)\b/i.test(plain)) continue;
    if (move.check === false && /\b(?:gives?|delivers?|with) (?:a )?check\b/i.test(plain)) continue;
    if (sentence.length > 350) continue;
    fragments.push(sentence);
    if (fragments.length === 2) break;
  }
  if (!fragments.length) throw Object.assign(Error('No usable commentary'), {code:'UNVERIFIED_COMMENTARY'});
  return fragments.join(' ');
}

module.exports = commentary;
