const { randomBytes } = require('node:crypto');
const database = require('../server/test/mongo');
const { start } = require('../server/server');
const path = require('node:path');

module.exports = async () => {
  const db = await database();
  let app, ui;
  const close = async () => {
    if (ui) await ui.close();
    if (app) await app.close();
    await db.close();
  };
  try {
    app = await start({
      port: 4000, host: '127.0.0.1', mongo: db.uri,
      client: 'http://localhost:4173', secret: randomBytes(32).toString('hex'),
    }, null);
    const { preview } = await import('../client/node_modules/vite/dist/node/index.js');
    ui = await preview({ root: path.join(__dirname,'../client'), configFile: false,
      preview: { host:'127.0.0.1', port:4173, strictPort:true } });
    return close;
  } catch (err) {
    await close();
    throw err;
  }
};
