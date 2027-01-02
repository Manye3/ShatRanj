const { analyze } = require('./analyze');

// One isolated WASM instance per game. The engine package assumes that a
// worker thread is its own pthread, so use a child process with a clean env.
process.once('message', async ({ pgn, color }) => {
  try {
    process.send(await analyze(pgn, color), () => process.exit(0));
  } catch (error) {
    process.exit(error.code === 'INVALID_GAME' ? 2 : 1);
  }
});
