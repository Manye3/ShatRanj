const { test, expect } = require('@playwright/test');
const { readFile } = require('node:fs/promises');
const { Chess } = require('../server/node_modules/chess.js');
const positions = require('../client/src/lib/demoPositions.json');
const button = (page,name) => page.getByRole('button',{name,exact:true});
const board = page => page.locator('svg[data-fen]');
async function fits(page,width) {
  await page.setViewportSize({width,height:840});
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth)).toBe(width);
}

test('home preview, every demo position, keyboard review, export and import',async ({page})=>{
  await page.goto('/');
  await expect(board(page)).toHaveAttribute('data-fen',positions[8].fen);
  for(const width of [320,390,768,1280]) await fits(page,width);
  await button(page,'Next preview move').click();
  await expect(board(page)).toHaveAttribute('data-fen',positions[9].fen);
  await page.getByRole('link',{name:/Review this move/}).click();
  await expect(board(page)).toHaveAttribute('data-fen',positions[9].fen);
  const download = page.waitForEvent('download');
  await button(page,'PGN').click();
  const file = await (await download).path();
  const game = new Chess();
  game.loadPgn(await readFile(file, 'utf8'));
  expect(game.isCheckmate()).toBeTruthy();
  const moves = game.history({verbose:true});
  expect(moves.length).toBe(13);
  await button(page,'Starting position').click();
  await expect(board(page)).toHaveAttribute('data-fen',moves[0].before);
  await button(page,'Flip board').focus();
  for(const move of moves){
    await page.keyboard.press('ArrowRight');
    await expect(board(page)).toHaveAttribute('data-fen',move.after);
  }
  await button(page,'Flip board').click();
  await expect(button(page,'Flip board')).toHaveAttribute('aria-pressed','true');
  await page.getByText('Import PGN',{exact:true}).click();
  await page.getByLabel('Choose PGN').setInputFiles(file);
  await button(page,'Load game').click();
  await expect(board(page)).toHaveAttribute('data-fen',moves[0].after);
  await button(page,'Final position').click();
  await expect(board(page)).toHaveAttribute('data-fen',moves.at(-1).after);
  await button(page,'Explain Move').click();
  await expect(page.getByText(/Local evaluation.*offline/)).toContainText('7.Nd5#');
  for(const width of [320,390,768,1280]) await fits(page,width);
});

test('invalid PGN, nonstandard starting position, private annotations, cancelled analysis and retry', async ({page})=>{
  await page.goto('/review');
  await page.getByText('Import PGN',{exact:true}).click();
  const input = page.getByLabel('Paste PGN');
  await input.fill('1. e4 e5 2. Impossible');
  await button(page,'Load game').click();
  await expect(page.getByRole('alert')).toContainText('Could not read');
  const pgn = '[White "private player"]\n[SetUp "1"]\n[FEN "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 12"]\n\n12... c5 {private note} 13. Nf3';
  await input.fill(pgn);
  await button(page,'Load game').click();
  await expect(button(page,'12...c5')).toBeVisible();
  const seen = [];
  let hold;
  const blocked = new Promise(resolve=>{hold=resolve});
  await page.route('**/api/ai/coach/explain*',async route=>{
    seen.push(route.request().postDataJSON());
    if (seen.length===1) await blocked;
    if (seen.length===2) return route.fulfill({status:503,json:{message:'Unavailable'}});
    await route.continue().catch(()=>{});
  });
  await button(page,'Explain Move').click();
  await expect.poll(()=>seen.length).toBe(1);
  await button(page,'13.Nf3').click();
  hold();
  await button(page,'Explain Move').click();
  await expect(page.getByText(/Analysis unavailable/)).toBeVisible();
  await button(page,'Explain Move').click();
  await expect(page.getByText(/Local evaluation.*offline/)).toContainText('13.Nf3');
  expect(seen.map(x=>x.moveIndex)).toEqual([0,1,1]);
  expect(JSON.stringify(seen)).not.toContain('private');
});

test('guest navigation and difficulty filters remain usable at narrow widths', async ({page})=>{
  await page.setViewportSize({width:320,height:800});
  await page.goto('/');
  await button(page,'Navigation menu').click();
  await expect(button(page,'Navigation menu')).toHaveAttribute('aria-expanded','true');
  await page.keyboard.press('Escape');
  await expect(button(page,'Navigation menu')).toBeFocused();
  await expect(button(page,'Navigation menu')).toHaveAttribute('aria-expanded','false');
  await button(page,'Navigation menu').click();
  await button(page,'Next preview move').click();
  await expect(button(page,'Navigation menu')).toHaveAttribute('aria-expanded','false');
  await page.getByRole('link',{name:'Play vs AI'}).click();
  await button(page,'Club').click();
  await expect(page.getByText('Grandmaster Coach')).toBeVisible();
  await expect(page.getByText('Magnus Carlsen')).toHaveCount(0);
  await fits(page,320);
  await button(page,'All levels').click();
  await expect(page.getByText('Magnus Carlsen')).toBeVisible();
  await page.goto('/does-not-exist');
  await page.getByRole('link',{name:'Return home'}).click();
  await expect(board(page)).toBeVisible();
});

test('practice the finishing move, see a legal reply and solve by keyboard', async ({page})=>{
  await page.goto('/review');
  await button(page,'Find the finish').click();
  await page.getByText('Keyboard moves').click();
  const input = page.getByLabel('Move',{exact:true});
  await input.fill('a2a3');
  await input.press('Enter');
  await expect(page.getByText(/opponent can reply/)).toBeVisible();
  await input.fill('c3d5');
  await input.press('Enter');
  await expect(page.getByText('Checkmate! Nd5# ends the game.')).toBeVisible();
  await button(page,'Back to replay').click();
  await expect(board(page)).toHaveAttribute('data-fen',positions[0].fen);
});
