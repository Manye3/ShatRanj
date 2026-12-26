const database = require('../server/test/mongo');
const { start } = require('../server/server');
const site = require('./site.cjs');
const ingress = require('./ingress.cjs');

module.exports = async ({ metadata, projects }) => {
  const db = await database();
  let app, stopProxy;
  const close = async () => {
    try {
      if (stopProxy) await stopProxy();
      if (app) await app.close();
    } finally { await db.close(); }
  };
  try {
    const config = site(db.uri, Number(new URL(projects[0].use.baseURL).port));
    if (metadata.ingress) {
      app = await start({ ...config, port: 0, proxy: config.host, tls: undefined }, null);
      stopProxy = await ingress(config, app.server.address().port);
    } else {
      app = await start(config, null);
    }
    return close;
  } catch (err) {
    await close();
    throw err;
  }
};
