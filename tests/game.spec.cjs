const { test, expect } = require('@playwright/test');
const { readFile } = require('node:fs/promises');
const { Chess } = require('../server/node_modules/chess.js');

const button = (p, name) => p.getByRole('button', {name, exact:true});
const click = (p, name) => button(p,name).click();
async function register(p, username) {
  await click(p,'Sign Up');
  await p.getByLabel('Username').fill(username);
  await p.getByLabel('Password',{exact:true}).fill('long browser test password');
  await p.getByLabel('Confirm Password').fill('long browser test password');
  await click(p,'Create Account');
}
async function move(p, from, to) {
  await p.locator('[data-square="'+from+'"]').click();
  await p.locator('[data-square="'+to+'"]').click();
}

test('signed-out invitation, video consent, reload, checkmate, replay and logout', async ({ browser, browserName, baseURL }) => {
  const a = await browser.newPage(), b = await browser.newPage();
  const errors = [];
  for (const p of [a,b]) {
    p.on('pageerror', error => errors.push(error.message));
    await p.route('https://**/*', route => new URL(route.request().url()).origin === baseURL ? route.continue() : route.abort());
    await p.addInitScript(engine => {
      window.tracks = [];
      if (engine === 'webkit') {
        Object.defineProperty(window, 'RTCPeerConnection', { value: undefined });
        return;
      }
      if (engine === 'firefox') {
        Object.defineProperty(navigator, 'mediaDevices', { value: {
          getUserMedia: async () => { throw new DOMException('Denied', 'NotAllowedError'); },
        } });
        return;
      }
      const get = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      navigator.mediaDevices.getUserMedia = async options => {
        const stream = await get(options);
        window.tracks.push(...stream.getTracks());
        return stream;
      };
      // Exercise local WebRTC only. No remote ICE services or real devices.
      const Peer = window.RTCPeerConnection;
      window.RTCPeerConnection = class extends Peer { constructor() { super({iceServers:[]}); } };
    }, browserName);
  }
  await a.goto('/login');
  await register(a,'Alice');
  await click(a,'Create Room');
  await expect(a.getByTestId('room-code')).toBeVisible();
  const url = a.url();
  await b.goto(url);
  await expect(b.getByLabel('Username')).toBeVisible();
  await expect(a.getByText('Waiting for opponent')).toBeVisible();
  await register(b,'Bobby');
  await expect(b).toHaveURL(url);
  await expect(a.getByText('Bobby',{exact:true})).toBeVisible();
  await click(a,'Offer Draw');
  await expect(button(b,'Decline')).toBeVisible();
  await click(a,'Withdraw Draw');
  await expect(button(b,'Decline')).toHaveCount(0);
  await click(a,'Offer Draw');await click(b,'Decline');
  await expect(button(a,'Offer Draw')).toBeEnabled();
  await click(a,'chat'); await click(b,'chat');
  await a.getByLabel('Message',{exact:true}).fill('Good luck!');
  await click(a,'Send message');
  await expect(b.getByText('Good luck!')).toBeVisible();
  for (const p of [a,b]) await click(p,'video');
  await click(a,'Start Call');
  await expect(button(b,'Accept call')).toBeVisible();
  for (const p of [a,b]) expect(await p.evaluate(()=>window.tracks.length)).toBe(0);
  await click(b,'Accept call');
  if (browserName === 'chromium') {
    for (const p of [a,b]) {
      await expect(p.getByText('Call in progress')).toBeVisible();
      await expect.poll(()=>p.locator('video').last().evaluate(v=>v.videoWidth)).toBeGreaterThan(0);
    }
    await click(a,'Mute'); await click(a,'Camera off');
    await click(a,'moves');
    await expect(button(b,'Start Call')).toBeVisible();
    for (const p of [a,b]) {
      expect(await p.evaluate(()=>window.tracks.map(t=>t.readyState))).toEqual(['ended','ended']);
    }
  } else {
    const warning = b.getByText(browserName === 'firefox' ? /Check camera and microphone permissions/ : /Video calls are unavailable/);
    await expect(warning).toBeVisible();
    await expect(button(a,'Start Call')).toBeVisible();
    await expect(warning).toBeVisible();
    for (const p of [a,b]) expect(await p.evaluate(()=>window.tracks.length)).toBe(0);
    await click(a,'moves');
  }
  await click(b,'moves');
  await move(a,'f2','f3');
  await expect(b.getByText('f3',{exact:true})).toBeVisible();
  await move(b,'e7','e5');
  await expect(a.getByText('e5',{exact:true})).toBeVisible();
  await a.reload();
  await expect(a.getByText('e5',{exact:true})).toBeVisible();
  await move(a,'g2','g4');
  await expect(b.getByText('g4',{exact:true})).toBeVisible();
  await move(b,'d8','h4');
  await expect(a.getByText('You Lost')).toBeVisible();
  await expect(b.getByText('You Won!')).toBeVisible();
  await expect(a.getByRole('navigation')).toContainText('1184');
  await click(a,'Rematch'); await expect(b.getByText('Opponent wants a rematch')).toBeVisible();
  await click(b,'Rematch');
  await click(b,'Resign'); await click(b,'Confirm Resign');
  await expect(a.getByText('You Won!')).toBeVisible();
  await click(a,'Back to Lobby');
  await a.getByRole('link',{name:'Profile'}).click();
  await a.getByRole('button',{name:/Bobby/}).last().click();
  await expect(a.getByText('[Event',{exact:false})).toHaveCount(0);
  const download = a.waitForEvent('download');await click(a,'PGN');
  const chess = new Chess();
  chess.loadPgn(await readFile(await (await download).path(),'utf8'));
  expect(chess.getHeaders().Result).toBe('0-1');
  expect(chess.history()).toEqual(['f3','e5','g4','Qh4#']);
  await a.getByRole('button',{name:/f3/}).click();
  await click(a,'Deep Analysis (Agent)');
  await expect(a.getByText(/Local evaluation/)).toContainText('1.f3');
  await a.getByTitle('Logout').click();
  await expect(a.getByRole('link',{name:'Login'})).toBeVisible();
  await a.goto('/lobby');
  await expect(a).toHaveURL(/login/);
  expect(errors).toEqual([]);
  await a.close();await b.close();
});

test('guest bot, cancel a search, change colors and complete a game on a narrow screen', async ({ page }) => {
  await page.setViewportSize({width:390,height:844});
  await page.goto('/play-ai');
  await page.getByText('Magnus Carlsen').click();
  // Exercise the Expert worker to completion, then cancel a separate search.
  await page.getByRole('button',{name:/Switch Color/}).click();
  await click(page,'Moves');
  await expect(page.getByText('Nc3',{exact:true})).toBeVisible({timeout:16000});
  await page.getByRole('button',{name:/Switch Color/}).click();
  await move(page,'e2','e4');await click(page,'New Game');
  await click(page,'Moves');
  await expect(page.getByText('No moves yet')).toBeVisible();
  await expect(page.locator('[data-square=e2] [data-piece=wP]')).toHaveCount(1);
  await click(page,'Choose Another Bot');
  await page.getByText('Grandmaster Coach').click();
  await page.getByRole('button',{name:/Switch Color/}).click();
  await click(page,'Moves');
  await expect(page.getByText('Nc3',{exact:true})).toBeVisible();
  await page.getByRole('button',{name:/Switch Color/}).click();
  for (const [i,pair] of 'a2a3 a3a4 a4a5 a5a6 b2b3 b3b4 c2c3 c3c4 d2d3 e2e3 b1c3 c1d2 e3e4 f2f3 f3f4 f4f5 f5f6'.split(' ').entries()) {
    await move(page,pair.slice(0,2),pair.slice(2));
    await expect(page.locator('[data-testid="moves"] > div > div').nth(i).locator('span')).toHaveCount(3);
  }
  await expect(page.getByText('AI wins by checkmate')).toBeVisible();
  await page.getByRole('button',{name:/a3/}).first().click();
  await expect(page.getByText(/Local evaluation/)).toContainText('1.a3');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(390);
});

test('a nonexistent invitation is recoverable', async ({page}) => {
  await page.goto('/login');
  await register(page,'Chris');
  await page.getByPlaceholder('Room code or URL').fill('1234abcd');
  await click(page,'Join Room');
  await expect(page.getByText('Room not found or expired')).toBeVisible();
  await click(page,'Back to Lobby');
  await expect(button(page,'Create Room')).toBeVisible();
});

test('cancel a room, sign back in, play by keyboard, underpromote and agree a draw', async ({browser}) => {
  const a = await browser.newPage(), b = await browser.newPage();
  await a.goto('/login');
  await register(a,'Rook');
  await click(a,'Create Room');
  await click(a,'Cancel room');
  await a.getByTitle('Logout').click();
  await a.getByRole('link',{name:'Login'}).click();
  await a.getByLabel('Username').fill('Rook');
  await a.getByLabel('Password',{exact:true}).fill('long browser test password');
  await a.locator('form').getByRole('button',{name:'Sign In'}).click();
  await click(a,'Create Room');
  await expect(a.getByTestId('room-code')).toBeVisible();
  await b.goto('/login');
  await register(b,'Pawn');
  await b.getByLabel('Room code or URL').fill(a.url());
  await click(b,'Join Room');
  await a.getByText('Keyboard moves').click();
  const input = a.getByLabel('Move',{exact:true});
  await input.fill('a2a5');
  await input.press('Enter');
  await expect(a.getByText(/Illegal move/)).toBeVisible();
  await input.fill('a2a4');
  await input.press('Enter');
  await expect(b.getByText('a4',{exact:true})).toBeVisible();
  for (const [p,q,from,to,san] of [
    [b,a,'h7','h5','h5'], [a,b,'a4','a5','a5'], [b,a,'h5','h4','h4'],
    [a,b,'a5','a6','a6'], [b,a,'h4','h3','h3'], [a,b,'a6','b7','axb7'], [b,a,'h3','g2','hxg2'],
  ]) {
    await move(p,from,to);
    await expect(q.getByText(san,{exact:true})).toBeVisible();
  }
  await move(a,'b7','a8');
  await click(a,'Knight');
  await expect(b.getByText('bxa8=N',{exact:true})).toBeVisible();
  await b.reload();
  await expect(b.getByText('bxa8=N',{exact:true})).toBeVisible();
  await click(b,'Offer Draw');
  await click(a,'Accept');
  for (const p of [a,b]) await expect(p.getByRole('heading',{name:'Draw'})).toBeVisible();
  await a.close();await b.close();
});

test('secure match to personal lesson, wrong move, hint, solve, variation and account progress', async ({browser,baseURL})=>{
  const a = await browser.newPage(), b = await browser.newPage();
  const sockets = [], errors = [];
  for (const page of [a,b]) {
    page.on('websocket', socket => sockets.push(socket.url()));
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', msg => { if (msg.text().includes('Content Security Policy')) errors.push(msg.text()); });
  }
  await a.goto('/login');
  await register(a,'Student');
  await click(a,'Create Room');
  await expect(a.getByTestId('room-code')).toBeVisible();
  const token = (await a.context().cookies()).find(c=>c.name === 'token');
  expect(token).toMatchObject({ secure:true, httpOnly:true, sameSite:'Lax' });
  await b.goto(a.url());
  await register(b,'Partner');
  await expect(a.getByText('Partner',{exact:true})).toBeVisible();
  for (const [p,q,from,to,san] of [
    [a,b,'e2','e4','e4'], [b,a,'e7','e5','e5'], [a,b,'f1','c4','Bc4'], [b,a,'b8','c6','Nc6'],
    [a,b,'d1','h5','Qh5'], [b,a,'g8','f6','Nf6'], [a,b,'a2','a3','a3'],
  ]) {
    await move(p,from,to);
    await expect(q.getByText(san,{exact:true})).toBeVisible();
  }
  await click(b,'Resign'); await click(b,'Confirm Resign');
  await a.getByRole('link',{name:'Train from my games'}).click();
  await click(a,'Analyze my games');
  await expect(a.getByRole('heading',{name:'Mate in one'})).toBeVisible({timeout:45000});
  await expect(a.getByText('Qxf7#')).toHaveCount(0);
  await move(a,'a2','a3');
  await expect(a.getByText(/misses the mate/)).toBeVisible();
  await click(a,'Hint');
  await expect(a.getByText(/queen on h5/)).toBeVisible();
  await a.reload();
  await expect(a.getByText(/queen on h5/)).toBeVisible();
  await move(a,'h5','f7');
  await expect(a.getByRole('heading',{name:'Solved with help'})).toBeVisible();
  await expect(a.getByText('Coach notes',{exact:true})).toBeVisible();
  await expect(a.getByText(/engine suggests Nxh5/)).toBeVisible();
  await click(a,'Nxh5');
  await expect(a.getByText(/captures a queen on h5/).last()).toBeVisible();
  await click(a,'a3');
  await expect(button(a,'a3')).toHaveAttribute('aria-pressed','true');
  await click(a,'Ask coach about this line');
  await expect(a.getByText(/Live commentary unavailable/)).toBeVisible();
  await a.getByText('Could the defender answer the check?').click();
  await expect(a.getByText(/Black is in check and has no legal move/)).toBeVisible();
  const replay = await a.getByRole('link',{name:'Replay game'}).getAttribute('href');
  expect(replay).toMatch(/ply=7$/);
  await click(a,'Continue training');
  await expect(a.getByText('0 / 1')).toBeVisible();
  await expect(a.getByText(/Next review/)).toBeVisible();
  await a.getByRole('link',{name:'View progress'}).click();
  await expect(a.getByRole('heading',{name:'Your progress'})).toBeVisible();
  await click(a,'Mate in one');
  await expect(a.getByText(/0 of 1 · Mate in one/)).toBeVisible();
  await expect(a.getByText(/Practice started/)).toBeVisible();
  await a.reload();
  await expect(a.getByText(/First game with full analysis/)).toBeVisible();
  await a.goto(replay);
  await expect(a.getByRole('heading',{name:'4.a3',exact:true})).toBeVisible();
  expect(sockets.filter(url=>url.startsWith(baseURL.replace('https:', 'wss:')+'/')).length).toBeGreaterThanOrEqual(2);
  expect(errors).toEqual([]);
  await a.close(); await b.close();
});

test('guest lesson at phone width, keyboard solve, retry and reveal', async ({page})=>{
  await page.setViewportSize({width:320,height:800});
  await page.goto('/');
  await expect(page.getByText(/^Build [a-f0-9]{16}$/)).toBeVisible();
  await page.getByRole('link',{name:/Try a training puzzle/}).click();
  await page.getByText('Keyboard moves').click();
  const input = page.getByLabel('Move',{exact:true});
  await input.fill('h5f7');
  await input.press('Enter');
  await expect(page.getByRole('heading',{name:'First try!'})).toBeVisible();
  await click(page,'Try again');
  await click(page,'Show solution');
  await expect(button(page,'Qxf7#')).toBeVisible();
  await page.setViewportSize({width:1280,height:820});
  await expect.poll(()=>page.locator('[data-square="a8"]').first().evaluate(el=>el.clientWidth)).toBeGreaterThan(48);
  await page.setViewportSize({width:320,height:800});
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth)).toBe(320);
  await click(page,'Starting position');
  await expect(button(page,'Qxf7#')).toHaveAttribute('aria-pressed','false');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});

test('sample progress is clearly labeled, keyboard navigable and responsive', async ({page})=>{
  await page.goto('/training');
  await page.getByRole('link',{name:'Explore sample progress'}).click();
  await expect(page.getByText(/fictional games/)).toBeVisible();
  await expect(page.getByText('38 of 62 · All choices')).toBeVisible();
  await click(page,'Mate in one');
  await expect(page.getByText('+63 percentage points')).toBeVisible();
  await expect(page.getByText('5 of 6 solved unaided')).toBeVisible();
  await expect(button(page,'Next game')).toBeDisabled();
  await button(page,'Previous game').press('Enter');
  await expect(button(page,'Next game')).toBeEnabled();
  await page.setViewportSize({width:320,height:800});
  const timeline=page.getByRole('group',{name:'Select a game, oldest first'})
  // Scroll the page to the chart without scrolling the selected bar horizontally.
  await timeline.scrollIntoViewIfNeeded()
  const bars=timeline.getByRole('button')
  expect(await bars.first().evaluate(el=>el.clientWidth)).toBeGreaterThanOrEqual(32)
  await expect(bars.nth(10)).toBeInViewport({ratio:0.95})
  await click(page,'Quiet move');
  await expect(button(page,'Quiet move')).toHaveAttribute('aria-pressed','true');
  await page.getByText('How these numbers work').click();
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth)).toBe(320);
});
