const { test, expect } = require('@playwright/test');

const online = 'https://shatranj-i1dg.onrender.com';
const button = (page,name) => page.getByRole('button',{name,exact:true});

test('guest routes, search, analysis and puzzles work with the web service asleep', async ({page}) => {
  const unexpected = [];
  page.on('pageerror',e=>unexpected.push(e.name));
  await page.route('**/online-ready*', route => route.fulfill({status:503,contentType:'text/html',body:'Starting'}));
  await page.route('**/api/**', route => {
    unexpected.push(new URL(route.request().url()).pathname);
    return route.abort();
  });
  await page.setViewportSize({width:390,height:844});
  const root = await page.goto('/');
  expect(root.status()).toBe(200);
  await page.getByRole('link',{name:'Play vs AI'}).click();
  await page.getByText('Grandmaster Coach').click();
  await page.getByRole('button',{name:/Switch Color/}).click();
  await button(page,'Moves').click();
  await expect(page.getByText('Nc3',{exact:true})).toBeVisible();
  await page.goto('/training');
  await page.getByText('Keyboard moves').click();
  const input = page.getByLabel('Move',{exact:true});
  await input.fill('h5f7');
  await input.press('Enter');
  await expect(page.getByRole('heading',{name:'First try!'})).toBeVisible();
  await page.goto('/progress');
  await expect(page.getByText('38 of 62 · All choices')).toBeVisible();
  await button(page,'Mate in one').click();
  await expect(page.getByText('5 of 6 solved unaided')).toBeVisible();
  await page.goto('/review');
  await button(page,'Final position').click();
  await button(page,'Explain Move').click();
  await expect(page.getByText(/Local evaluation.*offline/)).toContainText('7.Nd5#');
  await expect(page.getByText('On the board')).toBeVisible();
  await page.getByText('Import PGN',{exact:true}).click();
  await page.getByLabel('Paste PGN').fill('[SetUp "1"]\n[FEN "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 12"]\n\n12... c5 13. Nf3');
  await button(page,'Load game').click();
  await button(page,'12...c5').click();
  await button(page,'Explain Move').click();
  await expect(page.getByText(/Local evaluation.*offline/)).toContainText('12...c5');
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth)).toBe(390);
  expect(unexpected).toEqual([]);
});

test('online handoff waits for readiness and preserves a private invitation',async ({page})=>{
  let checks = 0;
  await page.route('**/online-ready*', route => {
    expect(route.request().headers().cookie).toBeUndefined();
    checks++;
    if (checks === 1) return route.fulfill({status:200,contentType:'text/html',body:'Starting'});
    return route.fulfill({json:{rated:true}});
  });
  await page.route(online+'/**',route=>route.fulfill({status:200,contentType:'text/html',body:'Ready'}));
  await page.goto('/login?room=1234abcd');
  await expect(page.getByRole('heading',{name:/Connecting/})).toBeVisible();
  await expect(page).toHaveURL(online+'/login?room=1234abcd');
  expect(checks).toBe(2);
});

test('leaving the connecting screen cancels the handoff',async ({page})=>{
  let finish;
  const waiting = new Promise(resolve=>{finish=resolve;});
  await page.route('**/online-ready*',async route=>{
    await waiting;
    await route.fulfill({json:{rated:true}});
  });
  await page.goto('/lobby');
  await page.getByRole('link',{name:'Try a training puzzle'}).click();
  await expect(page.getByText('Keyboard moves')).toBeVisible();
  const completed=page.waitForResponse('**/online-ready*');
  finish();
  await (await completed).finished();
  await button(page,'Show solution').click();
  await expect(button(page,'Qxf7#')).toBeVisible();
  await expect(page).toHaveURL(/\/training$/);
});
