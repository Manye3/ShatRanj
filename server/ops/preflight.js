// Run from the release root with the same environment as the application.
// Only reads configuration, files and the database handshake. No index writes.
require('dotenv').config({ quiet:true });
const { mongo: { MongoClient } } = require('mongoose');
const settings = require('../config/settings');
const { preflight } = require('../config/preflight');
const { createProvider } = require('../utils/provider');

async function check() {
  const config = settings();
  if (!config.production || !config.serveClient) throw Error('Set NODE_ENV=production and SERVE_CLIENT=true');
  if (!config.metricsToken) throw Error('Set METRICS_TOKEN for deployment checks');
  if (!process.env.EXPECTED_REVISION) throw Error('Set EXPECTED_REVISION to the packaged build identifier');
  const result = preflight(config, process.env.EXPECTED_REVISION);
  const provider = createProvider(process.env);
  require.resolve('stockfish/src/stockfish-18-lite-single.wasm');
  const client = new MongoClient(config.mongo, { serverSelectionTimeoutMS:5000, socketTimeoutMS:8000 });
  try {
    const hello = await client.db('admin').command({hello:1});
    if (!hello.isWritablePrimary || (!hello.setName && hello.msg !== 'isdbgrid'))
      throw Error('Use a writable replica set or sharded database');
    console.log(JSON.stringify({ ...result, database:'writable topology',
      coaching:provider ? 'configured' : 'offline', tls:config.tls ? 'direct' : 'proxy' }));
  } finally { await client.close(); }
}
check().catch(error=>{
  console.error('Preflight failed', error.name === 'Error' ? error.message : error.name);
  process.exitCode=1;
});
