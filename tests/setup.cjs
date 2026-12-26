const database = require('../server/test/mongo');
const { start } = require('../server/server');
const site = require('./site.cjs');

module.exports = async () => {
  const db = await database();
  let app;
  const close = async () => {
    try { if (app) await app.close(); }
    finally { await db.close(); }
  };
  try {
    app = await start(site(db.uri), null);
    return close;
  } catch (err) {
    await close();
    throw err;
  }
};
