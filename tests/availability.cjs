// Read-only check of the public site. Never use the release monitor's private token here.
const { chromium, expect } = require('@playwright/test');
const { setTimeout: delay } = require('node:timers/promises');
const origin = 'https://shatranj-i1dg.onrender.com';

async function json(path, timeout = 12000) {
  const response = await fetch(origin + path, {
    redirect: 'error', signal: AbortSignal.timeout(timeout),
  });
  if (response.status !== 200 || !response.headers.get('content-type')?.includes('application/json')) {
    await response.body?.cancel();
    throw Error(path + ' did not return JSON with HTTP 200 (received ' + response.status + ')');
  }
  return response.json();
}

async function check() {
  // Give a suspended instance time to start. A provider's loading page is not a pass.
  const started = Date.now();
  let health;
  for (let attempt = 1; attempt <= 5; attempt++) {
    try {
      health = await json('/api/health', 20000);
      if (health.status !== 'ok' || health.rated !== true) throw Error('Rated play unavailable');
      if ((await json('/api/ready')).rated !== true) throw Error('Database unavailable');
      break;
    } catch (error) {
      if (attempt === 5) throw error;
      console.log('Waiting for startup, attempt', attempt, error.name);
      await delay(5000);
    }
  }
  expect(health.revision).toMatch(/^[a-f0-9]{16}$/);
  console.log('Ready in', Date.now() - started, 'ms. Build', health.revision);
  // Exercise a real indexed database read. Never print player information.
  const rows = await json('/api/users/leaderboard?limit=1');
  if (!Array.isArray(rows) || rows.length > 1) throw Error('Unexpected leaderboard response');

  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({baseURL: origin, viewport: {width: 390, height: 844}});
    const visible = locator => locator.waitFor({state: 'visible', timeout: 20000});
    const errors = [];
    page.on('pageerror', error => errors.push(error.name));
    await page.goto('/');
    await visible(page.getByText('Build ' + health.revision, {exact:true}));
    await visible(page.getByRole('link', {name:'Explore sample progress'}));
    await page.getByRole('link', {name:/Try a training puzzle/}).click();
    await page.getByText('Keyboard moves').click();
    const move = page.getByLabel('Move', {exact:true});
    await move.fill('h5f7');
    await move.press('Enter');
    await visible(page.getByRole('heading', {name:'First try!'}));
    await page.goto('/review');
    await visible(page.getByRole('button', {name:'Find the finish'}));
    expect(errors).toEqual([]);
    console.log('Database, guest home, training and review passed.');
  } finally {
    await browser.close();
  }
}

check().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
