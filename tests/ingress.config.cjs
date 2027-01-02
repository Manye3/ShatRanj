const { defineConfig } = require('@playwright/test');
const base = require('../playwright.config.cjs');

module.exports = defineConfig({
  ...base,
  testDir: __dirname,
  outputDir: require('node:path').join(__dirname, 'test-results', 'ingress'),
  metadata: { ingress: true },
  use: { ...base.use, baseURL: 'https://localhost:4175', launchOptions: {} },
});
