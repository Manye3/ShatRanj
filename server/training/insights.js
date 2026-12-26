// A version pins the opportunity definition and engine budgets for comparisons.
const analysisVersion = 1;
const themes = ['Mate in one', 'Capture', 'Check', 'Quiet move'];
const advice = {
  'Mate in one': 'List every legal check. For each one, test king escapes, captures and blocks.',
  Capture: 'Before exchanging pieces, count the attackers and defenders and look for the next recapture.',
  Check: 'Calculate the strongest reply to each check before committing to it.',
  'Quiet move': 'Look for an undefended piece or a threatened square before choosing a forcing move.',
};

function rate(found, chances) {
  return { found, chances, percent: chances ? Math.round(100 * found / chances) : null };
}

function summarize(rows, theme) {
  let found = 0, chances = 0;
  for (const row of rows) {
    for (const c of row.choices) {
      if (theme && c.theme !== theme) continue;
      found += c.found;
      chances += c.chances;
    }
  }
  return rate(found, chances);
}

function change(previous, recent, games) {
  if (games < 3 || Math.min(previous.chances, recent.chances) < 5) return null;
  return recent.percent - previous.percent;
}

// Sessions are ordered inside each study. Count a delayed review only when
// its preceding session is still retained and the actual elapsed gap is known.
function recall(rows) {
  let found = 0, chances = 0;
  for (const { history } of rows) {
    for (let i = 1; i < history.length; i++) {
      if (history[i].at - history[i - 1].at < 7 * 86400000) continue;
      chances++;
      if (history[i].outcome === 'clean') found++;
    }
  }
  return rate(found, chances);
}

function insights(games) {
  const rows = games.slice(0, 20);
  const size = Math.floor(rows.length / 2);
  function breakdown(theme) {
    const recent = summarize(rows.slice(0, size), theme);
    const previous = summarize(rows.slice(size, size * 2), theme);
    const practiced = theme && rows.filter(row =>
      (row.theme === 'Missed mate' ? 'Mate in one' : row.theme) === theme && row.firstPractice);
    const first = practiced?.length ? Math.min(...practiced.map(r => r.firstPractice.getTime())) : null;
    const transfer = first === null ? null : {
      since: new Date(first),
      before: summarize(rows.filter(r => r.playedAt <= first), theme),
      after: summarize(rows.filter(r => r.playedAt > first), theme),
    };
    return {
      theme: theme || 'All choices', ...summarize(rows, theme), recent, previous,
      delta: change(previous, recent, size), transfer,
      series: rows.map(r => ({ at: r.playedAt, ...summarize([r], theme) })).reverse(),
    };
  }
  const groups = themes.map(breakdown);
  const gaps = groups.map(g => {
    const { chances, found } = summarize(rows.slice(0, 10), g.theme);
    return { theme: g.theme, missed: chances - found, chances, advice: advice[g.theme] };
  }).sort((a,b) => b.missed - a.missed || b.chances - a.chances);
  return {
    games: rows.length, turns: rows.reduce((sum, r) => sum + r.turns, 0), size,
    groups: [breakdown(), ...groups], recall: recall(rows),
    focus: gaps[0].missed ? gaps[0] : null,
  };
}

module.exports = { insights, analysisVersion, advice };
