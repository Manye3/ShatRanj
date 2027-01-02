const { test, expect } = require('@playwright/test');

test('an account outage preserves a private deep link and never substitutes example games', async ({page}) => {
  await page.goto('/login');
  await page.getByRole('button',{name:'Sign Up'}).click();
  await page.getByLabel('Username').fill('Returning');
  await page.getByLabel('Password',{exact:true}).fill('returning browser player');
  await page.getByLabel('Confirm Password').fill('returning browser player');
  await page.getByRole('button',{name:'Create Account'}).click();
  await expect(page.getByRole('button',{name:'Create Room'})).toBeVisible();
  const samples = [];
  page.on('request', r => { if (r.url().includes('/training/example')) samples.push(r.url()); });
  await page.route('**/api/auth/me', route => route.fulfill({status:503,json:{message:'Maintenance'}}));
  for (const path of ['/lobby','/progress']) {
    await page.goto(path);
    await expect(page.getByRole('alert')).toContainText('check your account');
    expect(new URL(page.url()).pathname).toBe(path);
    await expect(page.getByText('Sample progress')).toHaveCount(0);
  }
  await page.unroute('**/api/auth/me');
  await page.getByRole('button',{name:'Retry sign-in check'}).click();
  await expect(page.getByRole('heading',{name:'Your progress'})).toBeVisible();
  await expect(page.getByText('Start with a finished game')).toBeVisible();
  expect(samples).toEqual([]);
});

test('training retains a due puzzle through backpressure, partial completion and a targeted retry', async ({page})=>{
  await page.setViewportSize({width:360,height:740});
  const scanId = 'a'.repeat(24);
  const card = {id:'b'.repeat(24),opponent:'Opponent',turn:4,color:'w',mate:true,version:0,
    fen:'r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4',
    misses:0,hint:null,sessions:0};
  let loads = 0, polls = 0, submits = 0;
  let status = 'idle';
  const summary = ()=>({scanId,status,total:2,failed:status==='partial'?1:0,
    completed:status==='completed'?2:status==='partial'||status==='retrying'?1:0,reasons:[]});
  await page.route('**/api/auth/me',route=>route.fulfill({json:{id:'player',username:'Player',rating:1200}}));
  await page.route('**/api/training',route=>{
    loads++;
    return route.fulfill({json:{...summary(),card,remaining:status==='idle'?2:0,scanned:1,due:1,
      progress:{recent:{total:0},previous:{total:0}}}});
  });
  await page.route('**/api/training/scan',route=>{
    if (++submits===1) return route.fulfill({status:503,headers:{'Retry-After':'1'},json:{message:'Busy'}});
    status = 'queued';
    return route.fulfill({status:202,json:summary()});
  });
  await page.route('**/api/training/scans/'+scanId,route=>{
    status = ['running','partial','completed'][polls++];
    return route.fulfill({json:summary()});
  });
  await page.route('**/api/training/scans/'+scanId+'/retry',route=>{
    status = 'retrying';
    return route.fulfill({status:202,json:summary()});
  });
  await page.route('**/api/training/'+card.id+'/attempt',route=>route.fulfill({json:{
    card:{...card,version:1,hint:'Look at the queen.'},
  }}));
  await page.goto('/training');
  const scan = page.getByRole('button',{name:'Analyze my games'});
  await scan.click();
  await expect(page.getByRole('alert')).toContainText('Training is busy');
  await expect(scan).toBeDisabled();
  await scan.click();
  await expect(page.getByText(/Waiting for Stockfish/)).toBeVisible();
  await page.getByRole('button',{name:'Hint'}).click();
  await expect(page.getByText(/Analyzing your games/)).toBeVisible();
  await expect(page.getByText(/Some games could not be analyzed/)).toBeVisible();
  await page.getByRole('button',{name:'Retry failed games'}).click();
  await expect(page.getByText(/Analysis will retry/)).toBeVisible();
  await expect(page.getByText(/Analysis complete/)).toBeVisible();
  await expect(page.getByText('Look at the queen.')).toBeVisible();
  expect(polls).toBe(3);
  expect(loads).toBe(3);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(360);
});

test('keyboard discovery, failed report load, retry and return to the training board', async ({page}) => {
  await page.setViewportSize({width:360,height:720});
  await page.goto('/');
  const skip = page.getByRole('link',{name:'Skip to content'});
  await skip.focus();
  await skip.press('Enter');
  await expect(page.getByRole('main')).toBeFocused();
  await page.route('**/api/training/example', route => route.abort(), { times: 1 });
  await page.getByRole('link',{name:'Explore sample progress'}).press('Enter');
  await expect(page).toHaveTitle('Progress · ShatRanj');
  await expect(page.getByRole('alert')).toContainText('Unable to load progress');
  await page.getByRole('button',{name:'Retry'}).click();
  await expect(page.getByText('38 of 62 · All choices')).toBeVisible();
  await page.getByRole('link',{name:'Open training'}).click();
  await expect(page).toHaveTitle('Training · ShatRanj');
  await expect(page.getByText('Keyboard moves')).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(360);
});

test('release entry points revalidate, immutable assets load and missing chunks stay 404', async ({request}) => {
  const entry = await request.get('/review?ply=9',{ headers:{Accept:'text/html'} });
  expect(entry.status()).toBe(200);
  expect(entry.headers()['cache-control']).toContain('no-store');
  expect(entry.headers()['content-security-policy']).toContain("frame-ancestors 'none'");
  const assets = [...(await entry.text()).matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)];
  expect(assets.length).toBeGreaterThan(1);
  for (const [,path] of assets) {
    const result = await request.get(path);
    expect(result.status()).toBe(200);
    expect(result.headers()['cache-control']).toContain('immutable');
  }
  expect((await request.get('/assets/expired.js',{headers:{Accept:'text/html'}})).status()).toBe(404);
  expect((await request.get('/api/ready')).status()).toBe(200);
});

test('a dropped WebSocket reconnects both seats to the same position without a refresh', async ({browser,baseURL}) => {
  const first = await browser.newPage(), second = await browser.newPage();
  try {
    for (const [index, player] of [first,second].entries()) {
      const response = await player.request.post(baseURL+'/api/auth/register', {
        data: {username:'Reconnect'+index,password:'local reconnect exercise'},
      });
      expect(response.status()).toBe(201);
    }
    await first.addInitScript(() => {
      const NativeSocket = window.WebSocket;
      window.WebSocket = class extends NativeSocket {
        constructor(...args) {
          super(...args);
          if (this.url.includes('/socket.io/')) window.matchSocket = this;
        }
      };
    });
    await first.goto('/lobby');
    await first.getByRole('button',{name:'Create Room'}).click();
    await expect(first.getByTestId('room-code')).toBeVisible();
    await second.goto(first.url());
    await expect(first.getByText('Reconnect1',{exact:true})).toBeVisible();
    await first.locator('[data-square=e2]').click();
    await first.locator('[data-square=e4]').click();
    await expect(second.getByText('e4',{exact:true})).toBeVisible();
    await expect.poll(()=>first.evaluate(()=>window.matchSocket?.readyState)).toBe(1);
    await first.evaluate(() => {
      window.oldSocket = window.matchSocket;
      window.oldSocket.close();
    });
    await expect.poll(()=>first.evaluate(()=>window.matchSocket !== window.oldSocket && window.matchSocket.readyState===1)).toBe(true);
    await expect(first.getByText('Reconnecting…')).toHaveCount(0);
    await second.locator('[data-square=e7]').click();
    await second.locator('[data-square=e5]').click();
    await expect(first.getByText('e5',{exact:true})).toBeVisible();
    await expect(first.getByText('e4',{exact:true})).toHaveCount(1);
    await first.getByRole('button',{name:'Offer Draw'}).click();
    await second.getByRole('button',{name:'Accept',exact:true}).click();
    for (const p of [first,second]) await expect(p.getByRole('heading',{name:'Draw'})).toBeVisible();
  } finally {
    await first.close();
    await second.close();
  }
});

test('an HTML loading page cannot be mistaken for a signed-in account', async ({page}) => {
  await page.route('**/api/auth/me', route => route.fulfill({
    status: 200, contentType: 'text/html', body: '<title>Starting service</title>',
  }));
  await page.goto('/progress');
  await expect(page.getByRole('alert')).toContainText('check your account');
  await expect(page.getByRole('button',{name:'Logout'})).toHaveCount(0);
  await page.unroute('**/api/auth/me');
  await page.getByRole('button',{name:'Retry sign-in check'}).click();
  await expect(page.getByText('Sample progress')).toBeVisible();
});

test('an idle tab waits for startup before sending a single login request', async ({page}) => {
  await page.goto('/login');
  await page.getByLabel('Username').fill('Guest');
  await page.getByLabel('Password',{exact:true}).fill('synthetic input');
  let checks = 0;
  const submissions = [];
  await page.route('**/api/health', route => {
    checks++;
    return checks === 1
      ? route.fulfill({status:503, body:'Starting'})
      : route.fulfill({json:{status:'ok'}});
  });
  await page.route('**/api/auth/login', route => {
    submissions.push(checks);
    return route.fulfill({status:401,json:{message:'Test login rejected'}});
  });
  await page.clock.setFixedTime(new Date(Date.now() + 20 * 60 * 1000));
  await page.locator('form button[type="submit"]').click();
  await expect(page.getByText('Test login rejected')).toBeVisible();
  expect(submissions).toEqual([2]);
});

test('two days later a guest can load a new page after a startup interstitial', async ({page}) => {
  await page.goto('/');
  const link = page.getByRole('link',{name:'Explore sample progress'});
  await expect(link).toBeVisible();
  await expect(page.getByText(/^Build [a-f0-9]{16}$/)).toBeVisible();
  let checks = 0;
  await page.route('**/api/health', route => {
    checks++;
    return checks === 1
      ? route.fulfill({status:200,contentType:'text/html',body:'Waking up'})
      : route.continue();
  });
  await page.clock.setFixedTime(new Date(Date.now() + 2 * 86400000));
  await link.click();
  await expect(page.getByText('38 of 62 · All choices')).toBeVisible();
  expect(checks).toBe(2);
});

test('shared-network sign-in honors the retry delay and keeps form input', async ({page})=>{
  await page.goto('/login');
  const user = page.getByLabel('Username');
  const submit = page.locator('form button[type="submit"]');
  await user.fill('ClubPlayer');
  await page.getByLabel('Password',{exact:true}).fill('synthetic input');
  let calls=0;
  await page.route('**/api/auth/login',route=>{
    if (++calls===1) return route.fulfill({status:429,headers:{'Retry-After':'2'},json:{message:'Busy'}});
    return route.fulfill({status:401,json:{message:'Retry received'}});
  });
  await submit.click();
  await expect(page.getByText(/Try again in \d+ seconds/)).toBeVisible();
  await expect(submit).toBeDisabled();
  await expect(user).toHaveValue('ClubPlayer');
  await expect(submit).toBeEnabled();
  await submit.click();
  await expect(page.getByText('Retry received')).toBeVisible();
  expect(calls).toBe(2);
});
