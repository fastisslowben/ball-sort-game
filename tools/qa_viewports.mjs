// Three-viewport acceptance run (360×640, 375×812, 1024×768) against the production build.
// dist/ is served through Playwright request routing on a virtual origin (no sockets needed,
// any non-local request is aborted and reported). Produces qa/report.json + qa/screens/*.jpg.
// Usage: npm run build && npm run qa:viewports
import { chromium } from 'playwright';
import { readFile, mkdir, writeFile, rm } from 'node:fs/promises';
import { join, extname, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DIST = join(ROOT, 'dist');
const OUT = join(ROOT, 'qa');
const SHOTS = join(OUT, 'tmp', 'screens'); // full set (git-ignored)
const CURATED = join(OUT, 'screens'); // committed evidence subset
const KEEP = ['home_fresh', 'lv1', 'lv1_result', 'lv2_banner', 'board_dense14', 'board_max15', 'board_max14x8', 'board_tall6', 'board_water', 'board_1', 'board_2', 'board_4', 'board_8', 'board_32', 'board_64', 'board_16', 'deadlock_tip', 'deadlock_modal', 'home_unlocked', 'modal_shop', 'modal_calendar', 'modal_dlb', 'modal_wheel', 'theme_mint_dense14', 'colorblind_mint'];
const ORIGIN = 'http://cbs.test';
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webp': 'image/webp', '.mp3': 'audio/mpeg' };
const VIEWPORTS = [
  { name: '360x640', width: 360, height: 640, dpr: 2, mobile: true },
  { name: '375x812', width: 375, height: 812, dpr: 3, mobile: true },
  { name: '1024x768', width: 1024, height: 768, dpr: 2, mobile: false },
];
const BOARDS = ['deadlock', 'five', 'dense14', 'max15', 'max14x8', 'tall6', 'tall8', 'water', '1', '2', '4', '8', '16', '32', '64'];
const MODALS = [
  ['settings', '[data-qa=settings]'], ['shop', '[data-qa=shop]'], ['lab', '[data-qa=lab]'], ['qa', '[data-qa=qa]'],
  ['calendar', '[data-qa=daily]'], ['dlb', '[data-qa=dlb]'], ['wlb', '[data-qa=wlb]'], ['streak7', '[data-qa=streak7]'], ['wheel', '[data-qa=wheel]'],
];

await rm(SHOTS, { recursive: true, force: true });
await mkdir(OUT, { recursive: true });
await mkdir(SHOTS, { recursive: true });
const browser = await chromium.launch();
const report = { generatedAt: new Date().toISOString(), viewports: [], summary: {} };

async function route(ctx, sink) {
  await ctx.route('**/*', async (r) => {
    const url = new URL(r.request().url());
    if (url.origin !== ORIGIN) {
      sink.external.push(url.href);
      return r.abort();
    }
    let p = decodeURIComponent(url.pathname);
    if (p.endsWith('/')) p += 'index.html';
    try {
      const body = await readFile(join(DIST, p));
      sink.served++;
      await r.fulfill({ status: 200, body, headers: { 'content-type': TYPES[extname(p)] ?? 'application/octet-stream' } });
    } catch {
      sink.notFound.push(p);
      await r.fulfill({ status: 404, body: '' });
    }
  });
}

const rectInside = (r, vw, vh) => r.left >= -0.5 && r.top >= -0.5 && r.right <= vw + 0.5 && r.bottom <= vh + 0.5;

for (const vp of VIEWPORTS) {
  const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, deviceScaleFactor: vp.dpr, isMobile: vp.mobile, hasTouch: vp.mobile });
  const sink = { served: 0, notFound: [], external: [] };
  await route(ctx, sink);
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));
  const res = { viewport: vp.name, boards: [], modals: [], checks: {}, errors, notFound: sink.notFound, external: sink.external };
  const shot = (n) => page.screenshot({ path: join(SHOTS, `${vp.name}_${n}.jpg`), type: 'jpeg', quality: 55, scale: 'css' });
  const state = () => page.evaluate(() => {
    const s = window.__cbs.qaState();
    return { ...s, save: undefined };
  });

  await page.goto(ORIGIN + '/');
  await page.waitForFunction(() => window.__cbs && window.__cbs.screen === 'home', null, { timeout: 15000 });
  await page.waitForTimeout(400);
  await shot('home_fresh');

  // ---------------- Lv1 tutorial played through real pointer taps on the canvas
  await page.click('[data-qa=play]');
  await page.waitForTimeout(700);
  const L = await page.evaluate(() => window.__cbs.game.layout.tubes.map((t) => ({ x: t.cx, y: t.y + t.h / 2 })));
  await shot('lv1');
  await page.mouse.click(L[0].x, L[0].y);
  await page.waitForTimeout(150);
  await page.mouse.click(L[1].x, L[1].y);
  await page.waitForSelector('[data-qa=result]', { timeout: 6000 });
  await page.waitForTimeout(700);
  await shot('lv1_result');
  const tl = await page.evaluate(() => window.__cbs.game.timeline);
  res.checks.lv1Timeline = tl;
  await page.click('[data-qa=next]');
  await page.waitForTimeout(800);
  res.checks.afterLv1 = await page.evaluate(() => ({ level: window.__cbs.save.level, mainWins: window.__cbs.save.mainWins, banner: !!document.querySelector('[data-qa=banner]') }));
  await shot('lv2_banner');

  // ---------------- multi-ball move + undo + add tube + shuffle on Lv2
  await page.evaluate(() => {
    const g = window.__cbs.game;
    const m = g.state.legalMoves()[0];
    g.tapTube(m.from);
    g.tapTube(m.to);
  });
  await page.waitForTimeout(500);
  res.checks.undo = await page.evaluate(() => {
    const g = window.__cbs.game;
    const before = g.history.length;
    const ok = g.undo();
    return { ok, before, after: g.history.length, undoLeft: g.undoLeft };
  });
  await page.waitForTimeout(400);
  await page.click('[data-qa=addTube]');
  await page.waitForTimeout(500);
  res.checks.addTube = await page.evaluate(() => ({ tubes: window.__cbs.game.state.size, added: window.__cbs.game.addedTubes }));
  await shot('lv2_addtube');

  // ---------------- every board shape / variant: layout, overlaps, hit sizes
  for (const b of BOARDS) {
    await page.evaluate((k) => window.__cbs.qaLab(k), b);
    await page.waitForTimeout(650);
    const s = await state();
    // lift the top ball of the right-most bottom-row tube to check lift clearance visually
    await page.evaluate(() => {
      const g = window.__cbs.game;
      for (let i = g.state.size - 1; i >= 0; i--) if (g.state.canSelectSource(i)) { g.tapTube(i); break; }
    });
    await page.waitForTimeout(160);
    await shot(`board_${b}`);
    res.boards.push({ board: b, level: s.level, layout: s.layout, overlaps: s.overlaps, errors: s.errors.length });
  }

  // ---------------- a full auto-solved win on a 15-tube board (win path, fly stars, pools)
  await page.evaluate(() => window.__cbs.qaLab('max15'));
  await page.waitForTimeout(600);
  // use the QA "win current level" path (solver-driven taps)
  await page.evaluate(() => window.__cbs.qaWinNow());
  await page.waitForSelector('[data-qa=result]', { timeout: 30000 });
  await page.waitForTimeout(600);
  res.checks.autoWin = await page.evaluate(() => ({ timeline: window.__cbs.game.timeline.slice(-8), maxFrameMs: window.__cbs.renderer.maxFrameMs, pools: window.__cbs.qaState().pools, stars: window.__cbs.game.starScore }));
  await shot('max15_result');
  await page.click('[data-qa=next]');
  await page.waitForTimeout(500);

  // ---------------- home with everything unlocked + all modals
  await page.evaluate(() => { const a = window.__cbs; a.qaUnlockAll = true; a.save.mainWins = Math.max(a.save.mainWins, 20); a.save.level = Math.max(a.save.level, 21); a.goHome(); });
  await page.waitForTimeout(500);
  await shot('home_unlocked');
  res.checks.homeOverlaps = await page.evaluate(() => {
    const els = [...document.querySelectorAll('.home .htop .btn3d, .home .htop .coin-pill, .home .htop .streak-badge, .home .card, .home .cta, .home .daily, .home .logo, [data-qa=banner]')];
    const rs = els.map((e) => ({ k: e.dataset.qa || e.className, r: e.getBoundingClientRect() }));
    const out = [];
    for (let i = 0; i < rs.length; i++) for (let j = i + 1; j < rs.length; j++) {
      const a = rs[i].r, b = rs[j].r;
      if (a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5) out.push(`${rs[i].k}~${rs[j].k}`);
    }
    const offscreen = rs.filter((x) => x.r.left < -0.5 || x.r.right > innerWidth + 0.5 || x.r.top < -0.5 || x.r.bottom > innerHeight + 0.5).map((x) => x.k);
    return { overlaps: out, offscreen };
  });
  for (const [name, sel] of MODALS) {
    await page.evaluate(() => window.__cbs.goHome());
    await page.waitForTimeout(250);
    const exists = await page.$(sel);
    if (!exists) { res.modals.push({ name, ok: false, reason: 'entry missing' }); continue; }
    await page.click(sel);
    await page.waitForTimeout(450);
    const r = await page.evaluate(() => { const d = [...document.querySelectorAll('.dialog')].pop(); if (!d) return null; const b = d.getBoundingClientRect(); return { left: b.left, top: b.top, right: b.right, bottom: b.bottom }; });
    await shot(`modal_${name}`);
    res.modals.push({ name, ok: !!r && rectInside(r, vp.width, vp.height), rect: r });
    if (name === 'shop') for (const tab of ['tube', 'ball', 'effect']) {
      await page.click(`[data-qa=tab-${tab}]`);
      await page.waitForTimeout(150);
      await shot(`modal_shop_${tab}`);
    }
  }
  // light (mint) theme polarity flip in game
  await page.evaluate(() => { const a = window.__cbs; a.save.skins.unlocked.push('THEME_2'); a.save.skins.theme = 'THEME_2'; a.applySettings(); a.qaLab('dense14'); });
  await page.waitForTimeout(600);
  res.checks.lightTheme = await page.evaluate(() => ({ hud: getComputedStyle(document.querySelector('.topbar .lvl')).color, light: document.getElementById('app').classList.contains('light-theme') }));
  await shot('theme_mint_dense14');
  await page.evaluate(() => { const a = window.__cbs; a.save.settings.colorblind = true; a.applySettings(); });
  await page.waitForTimeout(200);
  await shot('colorblind_mint');
  await page.evaluate(() => { const a = window.__cbs; a.save.settings.colorblind = false; a.save.skins.theme = 'THEME_DEFAULT_V3'; a.applySettings(); });

  // ---------------- rewarded video path (inventory 0 → AD → granted → tube added) and failure path
  await page.evaluate(() => { const a = window.__cbs; a.save.items.addTube = 0; a.ads.playMs = 300; a.qaLab('five'); });
  await page.waitForTimeout(600);
  await page.click('[data-qa=addTube]');
  await page.waitForSelector('[data-qa=ad-overlay]', { timeout: 3000 });
  await shot('rewarded_overlay');
  await page.waitForTimeout(900);
  res.checks.rewarded = await page.evaluate(() => ({ tubes: window.__cbs.game.state.size, rvTs: window.__cbs.save.ads.lastRewardedTs > 0, log: window.__cbs.ads.log.slice(-1) }));
  await page.evaluate(() => { window.__cbs.ads.mode = 'fail'; });
  await page.click('[data-qa=addTube]');
  await page.waitForTimeout(800);
  res.checks.rewardedFail = await page.evaluate(() => ({ tubes: window.__cbs.game.state.size, toast: document.querySelector('[data-qa=toast]')?.textContent ?? null }));
  await page.evaluate(() => { window.__cbs.ads.mode = 'normal'; });

  // ---------------- gesture isolation: First-Pointer-Wins + 24 px slide-out cancel
  await page.evaluate(() => window.__cbs.qaLab('five'));
  await page.waitForTimeout(650);
  res.checks.gestures = await page.evaluate(() => {
    const a = window.__cbs;
    const c = a.canvas;
    const T = a.game.layout.tubes;
    const ev = (type, id, x, y) => c.dispatchEvent(new PointerEvent(type, { pointerId: id, clientX: x, clientY: y, bubbles: true, isPrimary: id === 1 }));
    const p0 = { x: T[0].cx, y: T[0].y + T[0].h / 2 };
    const p1 = { x: T[1].cx, y: T[1].y + T[1].h / 2 };
    ev('pointerdown', 1, p0.x, p0.y);
    ev('pointerdown', 2, p1.x, p1.y); // second finger ignored
    ev('pointerup', 2, p1.x, p1.y);
    ev('pointerup', 1, p0.x, p0.y);
    const multi = a.game.selected;
    a.game.tapEmpty();
    ev('pointerdown', 3, p1.x, p1.y);
    ev('pointerup', 3, p1.x + 40, p1.y); // slid 40 px → cancel
    const drag = a.game.selected;
    return { multiTouchSelected: multi, expected: 0, dragCancelSelected: drag };
  });

  // ---------------- deadlock: zero legal moves → tip bubble (non-blocking) → 2 more taps → modal
  await page.evaluate(() => window.__cbs.qaLab('deadlock'));
  await page.waitForTimeout(900);
  const tip = await page.$('[data-qa=nomove-tip]');
  await shot('deadlock_tip');
  await page.evaluate(() => { const g = window.__cbs.game; g.tapTube(0); g.tapTube(1); });
  await page.waitForTimeout(400);
  const nm = await page.$('[data-qa=nomove]');
  await shot('deadlock_modal');
  res.checks.deadlock = { tip: !!tip, fullscreen: !!nm };
  if (nm) await page.click('[data-qa=nm-add]');
  await page.waitForTimeout(500);
  res.checks.deadlock.afterAddTube = await page.evaluate(() => window.__cbs.game.state.size);

  // ---------------- interstitial QA script (dev spec §4.2): Lv6 Next shows, Lv7 < 60 s blocked, rv_offtime blocks
  if (vp.name === '375x812') {
    const winAndNext = async () => {
      await page.evaluate(() => window.__cbs.qaWinNow());
      await page.waitForSelector('[data-qa=result]', { timeout: 30000 });
      await page.waitForTimeout(300);
      await page.click('[data-qa=next]');
      await page.waitForTimeout(250);
      const shown = !!(await page.$('[data-qa=interstitial]'));
      await page.waitForTimeout(600);
      return { shown, last: await page.evaluate(() => window.__cbs.lastInterstitial) };
    };
    await page.evaluate(() => { const a = window.__cbs; a.qaUnlockAll = false; a.ads.playMs = 300; a.save.ads.lastInterstitialTs = 0; a.save.ads.lastRewardedTs = 0; a.save.ratePromptTs = a.now(); a.save.mainWins = 4; a.save.winStreak = { progress: 0, magnetArmed: false }; a.startMain(5); });
    await page.waitForTimeout(600);
    const lv5 = await winAndNext();
    const lv6 = await winAndNext();
    const lv7 = await winAndNext();
    await page.evaluate(() => (window.__cbs.qaTimeOffset += 61000));
    const lv8 = await winAndNext();
    await page.evaluate(() => { const a = window.__cbs; a.qaTimeOffset += 61000; a.iads.markRewardGranted(a.now()); a.qaTimeOffset += 30000; });
    const rv = await winAndNext();
    res.checks.interstitial = { lv5, lv6, lv7, lv8, rvOfftime: rv };
  }

  // ---------------- image integrity
  res.checks.images = await page.evaluate(() => ({ failed: window.__cbs.assets.failed, loaded: window.__cbs.assets.images.size, broken: [...document.images].filter((i) => i.complete && i.naturalWidth === 0).map((i) => i.src) }));
  res.checks.audio = await page.evaluate(() => ({ loaded: window.__cbs.audio.loaded, failed: window.__cbs.audio.failed }));
  report.viewports.push(res);
  await ctx.close();
}
await browser.close();

const all = report.viewports;
report.summary = {
  viewports: all.map((v) => v.viewport),
  boardOverlaps: all.flatMap((v) => v.boards.filter((b) => b.overlaps.length).map((b) => `${v.viewport}:${b.board}:${b.overlaps.join(',')}`)),
  minHitCss: Math.min(...all.flatMap((v) => v.boards.map((b) => b.layout?.minHit ?? 99))),
  minBallCss: Math.min(...all.flatMap((v) => v.boards.map((b) => b.layout?.D ?? 99))),
  homeOverlaps: all.flatMap((v) => v.checks.homeOverlaps.overlaps.map((o) => `${v.viewport}:${o}`)),
  homeOffscreen: all.flatMap((v) => v.checks.homeOverlaps.offscreen.map((o) => `${v.viewport}:${o}`)),
  modalsOutOfViewport: all.flatMap((v) => v.modals.filter((m) => !m.ok).map((m) => `${v.viewport}:${m.name}`)),
  consoleErrors: all.flatMap((v) => v.errors.map((e) => `${v.viewport}:${e}`)),
  notFound: all.flatMap((v) => v.notFound),
  externalRequests: all.flatMap((v) => v.external),
  brokenImages: all.flatMap((v) => [...v.checks.images.failed, ...v.checks.images.broken]),
};
report.summary.gestures = all.map((v) => v.checks.gestures);
report.summary.deadlock = all.map((v) => v.checks.deadlock);
report.summary.interstitial = all.find((v) => v.checks.interstitial)?.checks.interstitial;
const it = report.summary.interstitial;
report.summary.interstitialScriptOk = !!it && !it.lv5.shown && it.lv6.shown && !it.lv7.shown && it.lv8.shown && !it.rvOfftime.shown && it.rvOfftime.last?.reason === 'rv_offtime';
report.summary.gesturesOk = all.every((v) => v.checks.gestures.multiTouchSelected === 0 && v.checks.gestures.dragCancelSelected === -1);
report.summary.deadlockOk = all.every((v) => v.checks.deadlock.tip && v.checks.deadlock.fullscreen);
report.summary.pass = report.summary.interstitialScriptOk && report.summary.gesturesOk && report.summary.deadlockOk && !report.summary.boardOverlaps.length && !report.summary.homeOverlaps.length && !report.summary.homeOffscreen.length && !report.summary.modalsOutOfViewport.length && !report.summary.consoleErrors.length && !report.summary.notFound.length && !report.summary.externalRequests.length && !report.summary.brokenImages.length && report.summary.minHitCss >= 36.8;
await writeFile(join(OUT, 'report.json'), JSON.stringify(report, null, 2));
{
  const { readdir, copyFile } = await import('node:fs/promises');
  await rm(CURATED, { recursive: true, force: true });
  await mkdir(CURATED, { recursive: true });
  for (const f of await readdir(SHOTS)) if (KEEP.some((k) => f.endsWith(`_${k}.jpg`))) await copyFile(join(SHOTS, f), join(CURATED, f));
}
console.log(JSON.stringify(report.summary, null, 2));
for (const v of all) {
  console.log(`\n[${v.viewport}]`);
  for (const b of v.boards) console.log(`  ${b.board.padEnd(8)} tubes=${b.level?.tubes} cap=${b.level?.capacity} D=${b.layout?.D.toFixed(1)} tube=${b.layout?.tubeW.toFixed(1)}x${b.layout?.tubeH.toFixed(1)} gap=${b.layout?.gap.toFixed(1)} hit=${b.layout?.minHit.toFixed(1)} compact=${b.layout?.compact} overlaps=${b.overlaps.length}`);
  console.log('  checks', JSON.stringify({ afterLv1: v.checks.afterLv1, undo: v.checks.undo, addTube: v.checks.addTube, rewarded: v.checks.rewarded, rewardedFail: v.checks.rewardedFail, light: v.checks.lightTheme, images: v.checks.images.loaded, audio: v.checks.audio }));
}
process.exit(report.summary.pass ? 0 : 1);
