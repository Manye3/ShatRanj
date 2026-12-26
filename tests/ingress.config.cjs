const { defineConfig } = require('@playwright/test');
const base = require('../playwright.config.cjs');

module.exports = defineConfig({
  ...base,
  testDir: __dirname,
  metadata: { ingress: true },
  use: { ...base.use, baseURL: 'https://localhost:4175', launchOptions: {} },
});
