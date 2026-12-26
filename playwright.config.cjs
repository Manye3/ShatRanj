const { defineConfig } = require('@playwright/test');

module.exports = defineConfig({
  testDir: './tests',
  globalSetup: require.resolve('./tests/setup.cjs'),
  timeout: 90000,
  expect: { timeout: 10000 },
  workers: 1,
  reporter: 'list',
  use: {
    actionTimeout: 8000,
    navigationTimeout: 15000,
    baseURL: 'https://localhost:4173',
    ignoreHTTPSErrors: true, // Ephemeral self-signed certificate in tests/site.cjs
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--mute-audio'] },
  },
});
