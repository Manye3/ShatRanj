const { insights } = require('./insights');

// Fixed fictional fixture for guests. Uses the same aggregation as private data.
function example() {
  const data = [
    [0, 1, 1, 2], [1, 2, 0, 2], [0, 1, 2, 2], [0, 1, 1, 2],
    [1, 1, 0, 1], [0, 2, 1, 2], [1, 1, 0, 1], [1, 2, 2, 3],
    [1, 1, 1, 1], [1, 1, 1, 2], [2, 2, 1, 2], [1, 1, 2, 2],
  ];
  const date = i => new Date(Date.UTC(2026, 0, 1, 10) + i * 86400000);
  const rows = data.map(([mates, finishes, captures, exchanges], i) => ({
    playedAt: date(i), turns: 22 + i, choices: [
      { theme: 'Mate in one', chances: finishes, found: mates },
      { theme: 'Capture', chances: exchanges, found: captures },
      { theme: 'Check', chances: 1, found: i % 3 === 0 ? 0 : 1 },
      { theme: 'Quiet move', chances: 1, found: i % 4 === 1 ? 0 : 1 },
    ],
    theme: i % 2 ? 'Capture' : 'Missed mate', firstPractice: i < 6 ? date(5.5) : null,
    history: i < 6 ? [{ at: date(5.5), outcome: 'assisted' },
      { at: date(13), outcome: i === 1 ? 'assisted' : 'clean' }] : [],
  }));
  return insights(rows.reverse());
}
module.exports = example;
