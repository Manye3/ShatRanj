const {defineConfig} = require('@playwright/test');
const local = 'http://127.0.0.1:4187';
const deployed = process.env.STATIC_SITE_URL;
module.exports = defineConfig({
  testDir: __dirname,
  outputDir: require('node:path').join(__dirname, 'test-results', 'static'),
  testMatch: '**/*.cdn.cjs',
  workers: 1,
  timeout: 60000,
  expect: {timeout: 15000},
  use: {baseURL: deployed || local, actionTimeout: 15000},
  reporter: 'list',
  webServer: deployed ? undefined : {
    command: 'node node_modules/vite/bin/vite.js preview --outDir out --host 127.0.0.1 --port 4187 --strictPort',
    cwd: require('node:path').resolve(__dirname,'../client'),
    url: local,
  },
});
