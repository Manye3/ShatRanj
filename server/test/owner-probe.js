const mongoose = require('mongoose');
const connectDB = require('../config/db');
const manager = require('../game/rooms');

async function run() {
  const other = manager({},true,()=>true);
  try {
    await connectDB(process.env.TEST_DB);
    await other.start();
    if (process.argv.includes('--crash')) process.exit(17);
    process.exitCode = 1;
  } catch (err) {
    if (!/owner/i.test(err.message)) throw err;
  } finally {
    await other.close();
    await mongoose.disconnect();
  }
}
run().catch(()=>{ process.exitCode = 2; });
