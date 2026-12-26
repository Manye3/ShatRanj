const { spawn } = require('node:child_process');
const { mkdtemp, rm } = require('node:fs/promises');
const { once } = require('node:events');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { createServer } = require('node:net');
const { setTimeout: delay } = require('node:timers/promises');
const { mongo: { MongoClient } } = require('mongoose');

async function database(replica = true) {
  const listener = createServer().listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const port = listener.address().port;
  await new Promise(resolve => listener.close(resolve));
  const dir = await mkdtemp(join(tmpdir(), 'shatranj-test-'));
  const uri = 'mongodb://127.0.0.1:' + port + '/test?directConnection=true';
  const proc = spawn(process.env.MONGOD_BIN || 'mongod', [
    '--bind_ip', '127.0.0.1', '--port', String(port), '--dbpath', dir, '--wiredTigerCacheSizeGB', '0.25',
    '--logpath', join(dir, 'mongo.log'), ...(replica ? ['--replSet', 'rs0'] : []),
  ], { windowsHide: true, stdio: 'ignore' });
  const exited = new Promise(resolve => proc.once('exit', resolve).once('error', resolve));
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 12000 });
  async function close() {
    if (proc.exitCode === null && client.topology) {
      await client.db('admin').command({ shutdown: 1, force: true, timeoutSecs: 0 }).catch(() => {});
    }
    await client.close();
    if (proc.pid && proc.exitCode === null) {
      const kill = setTimeout(() => proc.kill(), 6000);
      await exited;
      clearTimeout(kill);
    }
    await rm(dir, { recursive: true, force: true, maxRetries: 3 });
  }
  try {
    await once(proc, 'spawn');
    await client.connect();
    const admin = client.db('admin');
    if (replica) {
      await admin.command({ replSetInitiate: { _id: 'rs0', members: [{ _id: 0, host: '127.0.0.1:' + port }] } });
      for (let i = 0; !(await admin.command({ hello: 1 })).isWritablePrimary; i++) {
        if (i > 100) throw Error('Database primary unavailable');
        await delay(100);
      }
    }
    return { uri, close };
  } catch (err) {
    await close();
    throw err;
  }
}
module.exports = database;
