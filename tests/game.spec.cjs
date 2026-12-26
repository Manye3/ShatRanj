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

test('signed-out invitation, video consent, reload, checkmate, replay and logout', async ({ browser }) => {
  const a = await browser.newPage(), b = await browser.newPage();
  const errors = [];
  for (const p of [a,b]) {
    p.on('pageerror', error => errors.push(error.message));
    await p.route('https://**/*', route => route.abort());
    await p.addInitScript(() => {
      const get = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      window.tracks = [];
      navigator.mediaDevices.getUserMedia = async options => {
        const stream = await get(options);
        window.tracks.push(...stream.getTracks());
        return stream;
      };
      // Exercise local WebRTC only. No remote ICE services or real devices.
      const Peer = window.RTCPeerConnection;
      window.RTCPeerConnection = class extends Peer { constructor() { super({iceServers:[]}); } };
    });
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
