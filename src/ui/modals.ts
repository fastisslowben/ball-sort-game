// All pop modals (Layer 2) — result, settings, 4-dimension skin shop, daily calendar,
// 7-day streak, win-streak chest, daily/weekly leaderboards, fortune wheel, mode lab,
// fortune cookie, restart warning, replace level, no-move modal and the QA drawer.
import { BALL_COLORS, SCRIM, STREAK7, THEME_RECIPES, TIMING, WHEEL, WHEEL_PRIZES, WIN_STREAK, DAILY_CHALLENGE, COOKIE } from '../core/constants';
import { AdditionalModeFlags, FullTubeEffectId, type SettingKey } from '../core/types';
import { Rng, dateKey } from '../core/rng';
import { FORTUNES } from '../core/postProcessors/cookieProcessor';
import { DailyCalendar, FortuneWheel, SHOP_CATALOG, Streak7, buyWithCoins, equip, unlockFree, unlockState, type ShopCategory, type ShopItem, type StreakResult } from '../systems/progressionSystem';
import { PLAYER_NAME, dailyRanking, dailyRewardTubes, ensureDaily, ensureWeekly, weeklyRanking, weeklyReward } from '../systems/leaderboardSystem';
import type { MockAdMode } from '../systems/monetizationSystem';
import { TUBE_TEXTURES } from '../renderer/assets';
import { btn3d, h, icon, rollNumber } from './dom';
import { BallSortSolver } from '../core/solver';
import type { App } from './app';

void SCRIM;
const TIERS = ['Bronze', 'Silver', 'Gold', 'Platinum', 'Diamond', 'Master'];

export interface ModalHandle {
  close(): void;
  el: HTMLElement;
}

export function openModal(app: App, title: string, body: Node[], opts: { scrim?: 'light' | 'modal' | 'celebrate'; closable?: boolean; actions?: Node[]; qa?: string; onClose?: () => void } = {}): ModalHandle {
  const scrim = h('div', { class: `scrim ${opts.scrim ?? 'modal'}`, 'data-qa': opts.qa ?? 'modal' });
  const openedAt = performance.now();
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    scrim.remove();
    app.modalOpen = Math.max(0, app.modalOpen - 1);
    opts.onClose?.();
  };
  const dlg = h('div', { class: 'dialog', onclick: (e: Event) => e.stopPropagation() },
    h('h2', {}, title),
    h('div', { class: 'body' }, ...body),
    opts.actions?.length ? h('div', { class: 'actions' }, ...opts.actions) : null,
    opts.closable !== false ? h('button', { class: 'close', 'aria-label': 'Close', 'data-qa': 'close', onclick: close }, '✕') : null,
  );
  scrim.append(dlg);
  scrim.addEventListener('click', () => {
    // block outside-click dismissal during the 233 ms open animation
    if (performance.now() - openedAt < TIMING.dialogOpen) return;
    if (opts.closable !== false) close();
  });
  app.ui.append(scrim);
  app.modalOpen++;
  return { close, el: dlg };
}

// ------------------------------------------------------------------ result
export interface ResultInfo {
  coins: number;
  stars: number;
  levelCoinReward: number | null;
  streakResult: StreakResult | null;
  milestones: string[];
}

export function resultModal(app: App, info: ResultInfo): void {
  const s = app.save;
  const coinEl = h('span', { class: 'num' }, '0');
  const stars = h('div', { class: 'result-stars' }, ...Array.from({ length: 3 }, (_, i) => {
    const im = icon('icon_star');
    im.style.animationDelay = `${300 + i * 150}ms`;
    if (i >= info.stars) im.style.filter = 'grayscale(1) opacity(0.35)';
    return im;
  }));
  const extras: Node[] = [];
  if (app.mode.kind === 'main' && (s.mainWins >= WIN_STREAK.start_level || app.qaUnlockAll)) {
    extras.push(h('div', { style: 'text-align:center;font-weight:800;margin-top:6px' }, `Win streak ${s.winStreak.progress}/${WIN_STREAK.max}${s.winStreak.magnetArmed ? ' — magnet ball next level!' : ''}`));
  }
  if (info.levelCoinReward) extras.push(h('div', { style: 'text-align:center;color:#ffe27a;font-weight:900' }, `Level chest +${info.levelCoinReward} coins!`));
  else if (app.mode.kind === 'main') extras.push(h('div', { style: 'margin:6px 10%' }, h('div', { class: 'progress' }, h('i', { style: `width:${(s.levelCoins.progress / s.levelCoins.target) * 100}%` }))));
  if (info.milestones.length) extras.push(h('div', { style: 'text-align:center;color:#ffe27a;font-weight:900' }, `Monthly trophy unlocked!`));
  if (info.streakResult?.status === 'reward') extras.push(h('div', { style: 'text-align:center;color:#7cf29a;font-weight:900' }, `7-day streak! +${STREAK7.reward_counts} tubes`));
  let doubled = false;
  const dbl = info.coins > 0 ? btn3d('yellow', [icon('icon_ad', 'icon'), `×2 COINS`], async () => {
    if (doubled) return;
    const ok = await app.showRewarded('coins_double', dbl!);
    if (!ok) return;
    doubled = true;
    app.store.claimOnce(`${app.sessionId}:x2`, (d) => (d.coins += info.coins));
    rollNumber(coinEl, info.coins, info.coins * 2);
    dbl!.classList.add('disabled');
  }, '', { 'data-qa': 'double' }) : null;
  if (dbl) (dbl.querySelector('img') as HTMLElement).setAttribute('style', 'width:1.3em;height:1.3em');
  const next = btn3d('green', [app.mode.kind === 'main' ? 'NEXT LEVEL' : 'CONTINUE'], () => {
    m.close();
    void app.nextAfterWin();
  }, '', { 'data-qa': 'next' });
  const m = openModal(app, app.mode.kind === 'daily' ? 'Daily Complete!' : 'Level Complete!', [
    h('div', { class: 'result-wrap' }, stars, h('div', { class: 'big-num' }, icon('icon_coin'), h('span', {}, '+'), coinEl), ...extras),
  ], { scrim: 'celebrate', closable: false, actions: [next, dbl].filter(Boolean) as Node[], qa: 'result' });
  m.el.style.animationDuration = `${TIMING.resultEnter}ms`;
  setTimeout(() => rollNumber(coinEl, 0, info.coins), 300);
  if (info.streakResult?.status === 'restorable') setTimeout(() => streakRestoreModal(app), 400);
}

// ------------------------------------------------------------------ settings
export function settingsModal(app: App): void {
  const st = app.save.settings;
  const row = (label: string, key: SettingKey) => {
    const sw = h('button', { class: `switch ${st[key] ? 'on' : ''}`, 'data-qa': `set-${key}`, 'aria-label': label });
    sw.addEventListener('click', () => {
      app.setSetting(key, !app.save.settings[key]);
      sw.classList.toggle('on', app.save.settings[key]);
    });
    return h('div', { class: 'row' }, h('span', {}, label), sw);
  };
  const water = h('button', { class: `switch ${app.water ? 'on' : ''}`, 'data-qa': 'set-water' });
  water.addEventListener('click', () => {
    app.water = !app.water;
    water.classList.toggle('on', app.water);
    app.applySettings();
  });
  const removeAds = h('button', { class: `switch ${app.save.ads.removeAds ? 'on' : ''}`, 'data-qa': 'set-removeads' });
  removeAds.addEventListener('click', () => {
    app.save.ads.removeAds = !app.save.ads.removeAds;
    removeAds.classList.toggle('on', app.save.ads.removeAds);
    app.store.save();
    app.renderBanner();
    app.toast(app.save.ads.removeAds ? 'Remove Ads purchased (mock) — banner & interstitials off' : 'Remove Ads restored to off');
  });
  openModal(app, 'Settings', [
    row('Sound effects', 'sound'),
    row('Piano music', 'music'),
    row('Vibration', 'vibration'),
    row('Color-blind shapes', 'colorblind'),
    row('Auto move (single target)', 'autoImport'),
    row('Slow lift mode', 'slowMode'),
    h('div', { class: 'row' }, h('span', {}, 'Liquid look (water mode)'), water),
    h('div', { class: 'row' }, h('span', {}, 'Remove Ads (mock IAP / restore)'), removeAds),
    h('div', { class: 'row' }, h('span', {}, 'Privacy & Terms'), h('span', { style: 'opacity:.7;font-size:12px' }, 'Offline · no data leaves device')),
    h('div', { class: 'row' }, h('span', {}, 'Contact & feedback'), h('span', { style: 'opacity:.7;font-size:12px' }, 'In-app (offline build)')),
    h('div', { class: 'row' }, h('span', {}, 'Rate us'), h('span', { style: 'font-size:18px' }, '★★★★★')),
  ], { qa: 'settings-modal' });
}

// ------------------------------------------------------------------ skin shop (tube / ball / theme / effect)
export function shopModal(app: App): void {
  let cat: ShopCategory = 'theme';
  const grid = h('div', { class: 'grid', 'data-qa': 'shop-grid' });
  const tabs = h('div', { class: 'tabs' });
  const coin = h('div', { class: 'coin-pill num', style: 'margin:0 auto 8px;width:max-content' }, icon('icon_coin'), h('span', {}, String(app.save.coins)));
  const render = () => {
    tabs.innerHTML = '';
    for (const [c, label] of [['tube', 'Tubes'], ['ball', 'Balls'], ['theme', 'Themes'], ['effect', 'Effects']] as Array<[ShopCategory, string]>) {
      tabs.append(h('button', { class: c === cat ? 'on' : '', 'data-qa': `tab-${c}`, onclick: () => { cat = c; render(); } }, label));
    }
    grid.innerHTML = '';
    for (const item of SHOP_CATALOG.filter((i) => i.category === cat)) grid.append(skinCard(app, item, render));
    (coin.querySelector('span') as HTMLElement).textContent = String(app.save.coins);
    app.refreshCoins();
  };
  render();
  openModal(app, 'Skin Shop', [coin, tabs, grid], { qa: 'shop' });
}

function skinCard(app: App, item: ShopItem, rerender: () => void): HTMLElement {
  const s = app.save;
  const equipped = item.category === 'effect' ? s.skins.effect === item.id : s.skins[item.category] === item.id;
  const st = unlockState(s, item);
  const cv = h('canvas', { width: 120, height: 120 });
  drawSkinPreview(app, cv, item);
  const label = st.state === 'owned' ? (equipped ? 'Equipped' : 'Owned') : st.state === 'buy' ? `${st.price}` : st.state === 'ad' ? 'AD unlock' : st.state === 'locked' ? `Lv ${st.level}` : 'Free';
  const cls = st.state === 'buy' ? 'buy' : st.state === 'ad' ? 'ad' : st.state === 'locked' ? 'lock' : '';
  const card = h('div', { class: `skin ${equipped ? 'eq' : ''}`, 'data-qa': `skin-${item.id}` }, cv, h('span', {}, item.name), h('span', { class: `st ${cls}` }, label));
  card.addEventListener('click', async () => {
    if (st.state === 'owned') equip(s, item);
    else if (st.state === 'free') {
      unlockFree(s, item);
      equip(s, item);
    } else if (st.state === 'buy') {
      if (!buyWithCoins(s, item)) {
        app.toast('Not enough coins');
        return;
      }
      equip(s, item);
    } else if (st.state === 'ad') {
      const ok = await app.showRewarded('skin_unlock');
      if (!ok) return;
      unlockFree(s, item);
      equip(s, item);
    } else {
      app.toast(`Unlocks at level ${(st as { level: number }).level}`);
      return;
    }
    app.store.save();
    app.applySettings();
    rerender();
  });
  return card;
}

function drawSkinPreview(app: App, cv: HTMLCanvasElement, item: ShopItem): void {
  const ctx = cv.getContext('2d')!;
  const W = cv.width;
  const draw = () => {
    ctx.clearRect(0, 0, W, W);
    if (item.category === 'theme') {
      const r = THEME_RECIPES[item.recipe];
      const img = app.assets.get(r.image);
      const g = ctx.createLinearGradient(0, 0, 0, W);
      g.addColorStop(0, r.top);
      g.addColorStop(0.5, r.mid);
      g.addColorStop(1, r.bottom);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, W);
      if (img) {
        ctx.save();
        if (item.hue) ctx.filter = `hue-rotate(${item.hue}deg)`;
        ctx.drawImage(img, 0, img.naturalHeight * 0.2, img.naturalWidth, img.naturalWidth, 0, 0, W, W);
        ctx.restore();
      }
      ctx.fillStyle = r.hud;
      ctx.font = '900 16px ui-rounded, system-ui';
      ctx.textAlign = 'center';
      ctx.fillText(r.light ? 'Aa (dark text)' : 'Aa', W / 2, W - 10);
    } else if (item.category === 'tube') {
      ctx.fillStyle = '#211c5c';
      ctx.fillRect(0, 0, W, W);
      const img = app.assets.get(TUBE_TEXTURES[item.recipe]);
      ctx.save();
      if (item.hue) ctx.filter = `hue-rotate(${item.hue}deg)`;
      if (img) ctx.drawImage(img, W / 2 - 16, 8, 32, W - 16);
      ctx.restore();
      [1, 3, 6].forEach((c, i) => {
        const spr = app.renderer.ballSprite(c, 0, 26);
        ctx.drawImage(spr, W / 2 - 13, W - 40 - i * 27, 26, 26);
      });
    } else if (item.category === 'ball') {
      ctx.fillStyle = '#211c5c';
      ctx.fillRect(0, 0, W, W);
      [1, 2, 3, 7].forEach((c, i) => {
        const spr = app.renderer.ballSprite(c, item.recipe, 48);
        ctx.drawImage(spr, 10 + (i % 2) * 52, 10 + Math.floor(i / 2) * 52, 48, 48);
      });
    } else {
      ctx.fillStyle = '#211c5c';
      ctx.fillRect(0, 0, W, W);
      const key = item.id === FullTubeEffectId.Stopper ? 'deco_cork' : item.id === FullTubeEffectId.Candle ? 'deco_candle' : 'icon_star';
      const img = app.assets.get(key);
      if (img) {
        const s = Math.min(90 / img.naturalWidth, 90 / img.naturalHeight);
        ctx.drawImage(img, W / 2 - (img.naturalWidth * s) / 2, W / 2 - (img.naturalHeight * s) / 2, img.naturalWidth * s, img.naturalHeight * s);
      }
    }
  };
  draw();
}

// ------------------------------------------------------------------ daily calendar
export function calendarModal(app: App): void {
  const now = new Date(app.now());
  let y = now.getFullYear();
  let mo = now.getMonth() + 1;
  const today = app.today();
  const body = h('div', {});
  const render = () => {
    body.innerHTML = '';
    const month = `${y}-${String(mo).padStart(2, '0')}`;
    const count = DailyCalendar.monthCount(app.save, month);
    const days = new Date(y, mo, 0).getDate();
    const head = h('div', { style: 'display:flex;align-items:center;justify-content:space-between;margin-bottom:8px' },
      h('button', { class: 'link-btn', 'data-qa': 'cal-prev', onclick: () => { mo--; if (mo < 1) { mo = 12; y--; } render(); } }, '◀'),
      h('b', {}, new Date(y, mo - 1, 1).toLocaleString('en', { month: 'long', year: 'numeric' })),
      h('button', { class: 'link-btn', 'data-qa': 'cal-next', onclick: () => { mo++; if (mo > 12) { mo = 1; y++; } render(); } }, '▶'));
    const grid = h('div', { class: 'cal' }, ...['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d) => h('div', { class: 'wk' }, d)));
    const lead = (new Date(y, mo - 1, 1).getDay() + 6) % 7;
    for (let i = 0; i < lead; i++) grid.append(h('div', {}));
    for (let d = 1; d <= days; d++) {
      const dk = `${month}-${String(d).padStart(2, '0')}`;
      const done = !!app.save.dailyChallenge.completed[dk];
      const future = dk > today;
      const cell = h('button', { class: `d ${done ? 'done' : ''} ${dk === today ? 'today' : ''} ${future ? 'future' : ''}`, 'data-qa': `day-${dk}` }, done ? icon('deco_crown') : null, String(d));
      if (!future) cell.addEventListener('click', async () => {
        if (dk < today && !done) {
          // past missed day: make-up via rewarded video
          const ok = await app.showRewarded('calendar_makeup');
          if (!ok) return;
        }
        app.startDaily(dk);
      });
      grid.append(cell);
    }
    const ms = [...DAILY_CHALLENGE.milestones, days];
    const bar = h('div', { style: 'margin-top:10px' }, h('div', { style: 'display:flex;justify-content:space-between;font-size:11px;font-weight:800' }, ...ms.map((m) => h('span', {}, `${m === days ? '🏆' : '🎁'} ${m}`))),
      h('div', { class: 'progress' }, h('i', { style: `width:${Math.min(100, (count / days) * 100)}%` })));
    body.append(head, grid, bar, h('div', { style: 'text-align:center;margin-top:6px;font-size:12px;opacity:.8' }, `${count}/${days} crowns · bank ${DAILY_CHALLENGE.bankSize} puzzles`));
  };
  render();
  const play = btn3d('green', ['PLAY TODAY'], () => app.startDaily(today), '', { 'data-qa': 'cal-play' });
  openModal(app, 'Daily Challenge', [body], { actions: [play], qa: 'calendar' });
}

// ------------------------------------------------------------------ 7-day streak
export function streak7Modal(app: App): void {
  const s = app.save;
  const ins = Streak7.inspect(s, app.today());
  const days = h('div', { class: 'days7' }, ...Array.from({ length: 7 }, (_, i) => h('div', { class: `day ${i < s.streak7.days ? 'on' : ''} ${i === 6 ? 'big' : ''}` }, i === 6 ? '🎁' : `D${i + 1}`)));
  const acts: Node[] = [];
  if (ins.restorable) {
    acts.push(btn3d('yellow', ['RESTORE STREAK (AD)'], () => { m.close(); streakRestoreModal(app); }, '', { 'data-qa': 'restore' }));
  }
  const m = openModal(app, '7-Day Streak', [
    h('div', { style: 'text-align:center' }, `Win one level each day. Day 7 reward: ${STREAK7.reward_counts} extra tubes.`),
    days,
    h('div', { style: 'text-align:center;font-size:12px;opacity:.8' }, ins.missed ? `Missed ${ins.missed} day(s) — ${ins.restorable ? 'still restorable' : 'chain will restart'}` : `Current: day ${s.streak7.days}`),
  ], { actions: acts, qa: 'streak7' });
}

export function streakRestoreModal(app: App): void {
  const restore = btn3d('yellow', [icon('icon_ad', 'icon'), 'KEEP MY STREAK'], async () => {
    const ok = await app.showRewarded('streak_restore', restore);
    if (!ok) return;
    const r = Streak7.checkIn(app.save, app.today(), true);
    app.store.save();
    m.close();
    app.toast(r.status === 'reward' ? `Streak complete! +${STREAK7.reward_counts} tubes` : `Streak kept: day ${r.days}`);
  }, '', { 'data-qa': 'restore-ad' });
  (restore.querySelector('img') as HTMLElement).setAttribute('style', 'width:1.3em;height:1.3em');
  const giveup = h('button', { class: 'link-btn', 'data-qa': 'giveup', onclick: () => { Streak7.giveUp(app.save, app.today()); app.store.save(); m.close(); } }, 'Start over from day 1');
  const m = openModal(app, 'Streak broken!', [h('div', { style: 'text-align:center' }, `You missed a day. Watch one video to keep your ${app.save.streak7.days}-day streak (within ${STREAK7.restore_days} days, up to ${STREAK7.miss_days} missed).`)], { actions: [restore, giveup], qa: 'streak-restore' });
}

// ------------------------------------------------------------------ win streak chest
export function winStreakModal(app: App): void {
  const s = app.save;
  const segs = h('div', { class: 'days7', style: 'grid-template-columns:repeat(3,1fr)' }, ...Array.from({ length: WIN_STREAK.max }, (_, i) => h('div', { class: `day ${i < s.winStreak.progress ? 'on' : ''}` }, `${i + 1}`)));
  const chest = icon('deco_chest', 'chest appear');
  const acts: Node[] = [];
  if (s.winStreak.magnetArmed) {
    acts.push(btn3d('green', ['OPEN'], () => {
      chest.className = 'chest open';
      setTimeout(() => app.toast('Magnet ball ready for your next level!'), TIMING.chestOpen / 2);
    }, '', { 'data-qa': 'chest-open' }));
  }
  openModal(app, 'Win Streak', [chest, segs, h('div', { style: 'text-align:center' }, `Win ${WIN_STREAK.max} levels in a row to start the next level with a magnet ball. Restarting after more than ${WIN_STREAK.restartWarnSteps} moves breaks the streak.`)], { actions: acts, scrim: 'celebrate', qa: 'winstreak' });
}

// ------------------------------------------------------------------ leaderboards
export function leaderboardModal(app: App, tab: 'daily' | 'weekly'): void {
  const body = h('div', {});
  const tabs = h('div', { class: 'tabs' });
  let cur = tab;
  const render = () => {
    tabs.innerHTML = '';
    tabs.append(h('button', { class: cur === 'daily' ? 'on' : '', onclick: () => { cur = 'daily'; render(); }, 'data-qa': 'lb-daily' }, 'Daily'), h('button', { class: cur === 'weekly' ? 'on' : '', onclick: () => { cur = 'weekly'; render(); }, 'data-qa': 'lb-weekly' }, 'Weekly'));
    body.innerHTML = '';
    const now = app.now();
    let rows: Array<{ name: string; score: number; player: boolean }>;
    let header: string;
    let reward: (r: number) => string;
    if (cur === 'daily') {
      const d = ensureDaily(app.save, now);
      rows = dailyRanking(d);
      const end = new Date(now);
      end.setHours(24, 0, 0, 0);
      header = `${TIERS[d.tierIndex]} · resets in ${Math.max(0, Math.round((end.getTime() - now) / 3600000))}h · bots refresh every 30 min`;
      reward = (r) => (dailyRewardTubes(r) ? `+${dailyRewardTubes(r)} tubes` : '');
    } else {
      const w = ensureWeekly(app.save, now);
      rows = weeklyRanking(w, now);
      header = `${TIERS[w.tierIndex]} league · top 10 promote, bottom 10 demote`;
      reward = (r) => {
        const x = weeklyReward(r);
        return x.coins ? `${x.coins}c${x.tubes ? ` +${x.tubes}t` : ''}` : '';
      };
    }
    app.store.save();
    const list = h('div', { 'data-qa': 'lb-list' }, ...rows.map((r, i) => h('div', { class: `lb-row ${r.player ? 'me' : ''}` }, h('span', { class: 'rk' }, String(i + 1)), h('span', {}, r.player ? `${PLAYER_NAME} ⭐` : r.name, h('small', { style: 'margin-left:6px;opacity:.7' }, reward(i + 1))), h('span', { class: 'num' }, String(r.score)))));
    body.append(h('div', { style: 'text-align:center;font-size:12px;margin-bottom:6px;opacity:.85' }, header), list);
  };
  render();
  openModal(app, 'Leaderboards', [tabs, body], { qa: 'leaderboard' });
}

export function weeklyRewardModal(app: App): void {
  const w = app.save.wlb;
  const p = w?.pendingReward;
  if (!w || !p) return;
  const claim = btn3d('green', ['CLAIM'], () => {
    app.store.claimOnce(`wlb:${w.lastSettledWeek}`, (d) => {
      d.coins += p.coins;
      d.items.addTube += p.tubes;
    });
    w.pendingReward = null;
    app.store.save();
    app.refreshCoins();
    m.close();
  }, '', { 'data-qa': 'wlb-claim' });
  const m = openModal(app, 'Weekly League Results', [h('div', { style: 'text-align:center' }, `You finished #${p.rank}. ${p.tierChange > 0 ? 'Promoted!' : p.tierChange < 0 ? 'Demoted.' : 'Tier kept.'}`), h('div', { class: 'big-num' }, icon('icon_coin'), `+${p.coins}`), p.tubes ? h('div', { style: 'text-align:center' }, `+${p.tubes} tubes`) : null].filter(Boolean) as Node[], { scrim: 'celebrate', closable: false, actions: [claim], qa: 'wlb-reward' });
}

// ------------------------------------------------------------------ wheel
export function wheelModal(app: App): void {
  const s = app.save;
  FortuneWheel.refresh(s, app.today());
  const cv = h('canvas', { width: 520, height: 520 });
  const wrap = h('div', { class: 'wheelwrap' }, cv, h('i', { class: 'ptr' }));
  const total = FortuneWheel.totalWeight();
  let rot = 0;
  const colors = ['#F67500', '#634FC6', '#E84545', '#33C25D', '#0085F4', '#F9CA09', '#00B3B3', '#F47DE4'];
  const draw = () => {
    const ctx = cv.getContext('2d')!;
    const R = 250;
    ctx.clearRect(0, 0, 520, 520);
    ctx.save();
    ctx.translate(260, 260);
    ctx.rotate(rot);
    let a0 = -Math.PI / 2;
    WHEEL.weights.forEach((wgt, i) => {
      const a1 = a0 + (Math.PI * 2) / WHEEL.weights.length; // equal visual slices, weighted odds
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, R, a0, a1);
      ctx.closePath();
      ctx.fillStyle = colors[i];
      ctx.fill();
      ctx.strokeStyle = '#fff3';
      ctx.lineWidth = 4;
      ctx.stroke();
      ctx.save();
      ctx.rotate((a0 + a1) / 2);
      ctx.fillStyle = '#fff';
      ctx.font = '900 26px ui-rounded, system-ui';
      ctx.textAlign = 'right';
      ctx.fillText(WHEEL_PRIZES[i].label, R - 18, 9);
      ctx.restore();
      void wgt;
      a0 = a1;
    });
    ctx.restore();
    ctx.lineWidth = 14;
    ctx.strokeStyle = '#F9CA09';
    ctx.beginPath();
    ctx.arc(260, 260, 252, 0, Math.PI * 2);
    ctx.stroke();
  };
  draw();
  const info = h('div', { style: 'text-align:center;font-size:12px;margin-top:6px' });
  const updInfo = () => {
    const l = FortuneWheel.spinsLeft(s);
    info.textContent = `Free spins: ${l.free} · AD spins left: ${l.ad} · odds ${WHEEL.weights.join('/')} (Σ=${total})`;
  };
  updInfo();
  let spinning = false;
  const spin = btn3d('yellow', ['SPIN'], async () => {
    if (spinning) return;
    const l = FortuneWheel.spinsLeft(s);
    if (l.free <= 0) {
      if (l.ad <= 0) {
        app.toast('No spins left today');
        return;
      }
      const ok = await app.showRewarded('wheel_spin', spin);
      if (!ok) return;
      s.wheel.adSpins++;
    } else s.wheel.freeUsed = true;
    spinning = true;
    const idx = FortuneWheel.pick(new Rng((app.now() ^ 0x9e37) >>> 0));
    const slice = (Math.PI * 2) / 8;
    const target = Math.PI * 2 * 5 - (idx + 0.5) * slice;
    const start = rot % (Math.PI * 2);
    const t0 = performance.now();
    const anim = () => {
      const k = Math.min(1, (performance.now() - t0) / 3000);
      rot = start + (target - start) * (1 - Math.pow(1 - k, 3));
      draw();
      if (k < 1) requestAnimationFrame(anim);
      else {
        spinning = false;
        const label = FortuneWheel.grant(s, idx);
        app.store.save();
        app.refreshCoins();
        app.audio.playSfx('collect_coin');
        app.toast(`You won: ${label}`);
        updInfo();
      }
    };
    requestAnimationFrame(anim);
  }, '', { 'data-qa': 'spin' });
  openModal(app, 'Lucky Wheel', [wrap, info], { actions: [spin], qa: 'wheel' });
}

// ------------------------------------------------------------------ mode lab (experience entry for every variant)
export function labModal(app: App): void {
  const items: Array<[string, string]> = [
    ['tall6', '6-ball tall tubes'], ['tall8', '8-ball tall tubes'], [String(AdditionalModeFlags.Question), 'Mystery ? balls'],
    [String(AdditionalModeFlags.Curtain), 'Curtain tubes'], [String(AdditionalModeFlags.Frozen), 'Frozen balls'], [String(AdditionalModeFlags.Vine), 'Vine-locked tubes'],
    [String(AdditionalModeFlags.LimitOut), 'Limited exits'], [String(AdditionalModeFlags.Magnet), 'Magnet ball'], [String(AdditionalModeFlags.Cookie), 'Fortune cookie'],
    ['water', 'Liquid water look'], ['max15', '15 tubes (peak)'], ['max14x8', '14 × 8-tall (extreme)'],
  ];
  const grid = h('div', { class: 'qa' }, h('div', { class: 'grid2' }, ...items.map(([k, label]) => h('button', { 'data-qa': `lab-${k}`, onclick: () => app.qaLab(k) }, label))));
  openModal(app, 'Mode Lab', [h('div', { style: 'margin-bottom:8px;text-align:center' }, 'Try every special mode and twist.'), grid], { qa: 'lab' });
}

// ------------------------------------------------------------------ cookie
export function cookieModal(app: App, color: number): void {
  const fortune = FORTUNES[(color + app.save.cookiesCollected.length) % FORTUNES.length];
  const cookie = icon('ov_cookie', 'cookie');
  const slot = h('div', {});
  let opened = false;
  cookie.addEventListener('click', () => {
    if (opened) return;
    opened = true;
    cookie.classList.add('open');
    setTimeout(() => {
      slot.append(h('div', { class: 'slip', 'data-qa': 'fortune' }, fortune));
      app.store.claimOnce(`${app.sessionId}:cookie`, (d) => {
        d.coins += COOKIE.reward;
        d.cookiesCollected.push(app.game.level.key);
      });
    }, TIMING.cookieOpen);
  });
  const ok = btn3d('green', ['COLLECT'], () => {
    if (!opened) cookie.click();
    setTimeout(() => m.close(), opened ? 0 : TIMING.cookieOpen + TIMING.paperSlip);
  }, '', { 'data-qa': 'cookie-collect' });
  const m = openModal(app, 'Fortune Cookie!', [h('div', { style: 'text-align:center;margin-bottom:6px' }, `Tap the cookie · +${COOKIE.reward} coins · color ${BALL_COLORS[color].name}`), cookie, slot], { actions: [ok], scrim: 'celebrate', qa: 'cookie' });
}

// ------------------------------------------------------------------ restart warning / replace / no-move
export function restartWarnModal(app: App, onConfirm: () => void): void {
  const keep = btn3d('green', ['KEEP PLAYING'], () => m.close(), '', { 'data-qa': 'keep' });
  const reset = btn3d('amber', ['RESTART ANYWAY'], () => { m.close(); onConfirm(); }, '', { 'data-qa': 'restart-anyway' });
  const m = openModal(app, 'Lose your win streak?', [h('div', { style: 'text-align:center' }, `Restarting now resets your ${app.save.winStreak.progress}/${WIN_STREAK.max} win streak.`)], { actions: [keep, reset], qa: 'restart-warn' });
}

export function replaceLevelModal(app: App, onAccept: () => void): void {
  const ok = btn3d('green', ['TRY NEW BOARD'], () => { m.close(); onAccept(); }, '', { 'data-qa': 'replace-ok' });
  const no = h('button', { class: 'link-btn', onclick: () => m.close() }, 'Keep this board');
  const m = openModal(app, 'Stuck? Try a fresh board', [h('div', { style: 'text-align:center' }, 'We can swap in a smoother puzzle of similar difficulty. Extra tubes you added are kept.')], { actions: [ok, no], qa: 'replace' });
}

export function noMoveModal(app: App): void {
  const add = btn3d('green', [icon('icon_addtube', 'icon'), 'ADD TUBE'], () => { m.close(); app.game.noMove.clear(); app.clearDeadlock(); if (!app.game.addTube()) void app.rewardFor('addTube'); else app.updateBoardRects(); app.refreshItems(); }, '', { 'data-qa': 'nm-add' });
  const undo = btn3d('purple', [icon('icon_undo', 'icon'), 'UNDO'], () => { m.close(); app.game.noMove.clear(); app.clearDeadlock(); if (!app.game.undo()) void app.rewardFor('undo'); app.refreshItems(); }, '', { 'data-qa': 'nm-undo' });
  for (const b of [add, undo]) (b.querySelector('img') as HTMLElement).setAttribute('style', 'width:1.4em;height:1.4em');
  const restart = h('button', { class: 'link-btn', 'data-qa': 'nm-restart', onclick: () => { m.close(); app.game.noMove.clear(); app.requestRestart(); } }, 'Restart level');
  app.game.clock.pause(); // timers pause while the modal is up
  const m = openModal(app, 'No moves left', [h('div', { style: 'text-align:center' }, 'Add an empty tube or undo a step to keep going.')], { actions: [add, undo, restart], qa: 'nomove', onClose: () => app.game.clock.resume() });
}

// ------------------------------------------------------------------ QA drawer
export function qaModal(app: App): void {
  const s = app.save;
  const pre = h('pre', { 'data-qa': 'qa-state' });
  const upd = () => {
    const now = app.now();
    const ads = s.ads;
    const gap = ads.lastInterstitialTs ? Math.max(0, 60 - (now - ads.lastInterstitialTs) / 1000) : 0;
    const rv = ads.lastRewardedTs ? Math.max(0, 60 - (now - ads.lastRewardedTs) / 1000) : 0;
    pre.textContent = [
      `level ${s.level} · wins ${s.mainWins} · coins ${s.coins} · today ${dateKey(now)} (offset ${Math.round(app.qaTimeOffset / 3600000)}h)`,
      `items undo/shuffle/tube ${s.items.undo}/${s.items.shuffle}/${s.items.addTube} · removeAds ${ads.removeAds}`,
      `interstitial show_gap left ${gap.toFixed(0)}s · rv_offtime left ${rv.toFixed(0)}s · last ${JSON.stringify(app.lastInterstitial)}`,
      `ad mode ${app.ads.mode} · streak7 ${s.streak7.days}@${s.streak7.lastDate} · winStreak ${s.winStreak.progress}${s.winStreak.magnetArmed ? '+magnet' : ''}`,
      `overrides ${JSON.stringify(s.userManualOverrides)} · schema v${s.schemaVersion}`,
      `frame ${app.renderer.frameMs.toFixed(2)}ms (max ${app.renderer.maxFrameMs.toFixed(2)}) · timeline ${app.game.timeline.map((e) => `${e.t}:${e.ev}`).join(' ')}`,
    ].join('\n');
  };
  upd();
  const iv = setInterval(upd, 500);
  const B = (label: string, fn: () => void, qa = '') => h('button', { onclick: () => { fn(); upd(); }, 'data-qa': qa || undefined }, label);
  const lvIn = h('input', { type: 'number', value: String(s.level), min: '1', style: 'width:100%' }) as HTMLInputElement;
  const mode = h('select', {}, ...(['normal', 'close', 'fail', 'timeout'] as MockAdMode[]).map((m) => h('option', { value: m, selected: app.ads.mode === m }, `ad: ${m}`))) as HTMLSelectElement;
  mode.addEventListener('change', () => (app.ads.mode = mode.value as MockAdMode));
  const variants: Array<[string, number]> = [['Question', 1], ['Vine', 2], ['Curtain', 4], ['Frozen', 8], ['Cookie', 16], ['LimitOut', 32], ['Magnet', 64]];
  const body = h('div', { class: 'qa' },
    pre,
    h('h4', {}, 'Levels'),
    h('div', { class: 'grid2' }, lvIn, B('Jump to level', () => { m.close(); app.startMain(Math.max(1, Number(lvIn.value) || 1)); }, 'qa-jump'),
      B('Win current level', () => { m.close(); qaWin(app); }, 'qa-win'), B('Unlock all features (demo)', () => { app.qaUnlockAll = !app.qaUnlockAll; app.toast(`unlock all: ${app.qaUnlockAll}`); }, 'qa-unlock')),
    h('h4', {}, 'Variants (force on main levels)'),
    h('div', { class: 'grid2' }, ...variants.map(([n, f]) => B(n, () => { app.qaForceFlags = f; m.close(); app.startMain(); }, `qa-flag-${f}`)), B('Clear forced variant', () => (app.qaForceFlags = null))),
    h('h4', {}, 'Extreme boards'),
    h('div', { class: 'grid2' }, ...['five', 'dense14', 'max15', 'max14x8', 'tall6', 'tall8', 'water'].map((k) => B(k, () => { m.close(); app.qaLab(k); }, `qa-lab-${k}`))),
    h('h4', {}, 'Ads & cooldowns'),
    h('div', { class: 'grid2' }, mode, B('Toggle Remove Ads', () => { s.ads.removeAds = !s.ads.removeAds; app.store.save(); app.renderBanner(); }),
      B('Test rewarded video', () => void app.showRewarded('wheel_spin')), B('Test interstitial (next)', () => void app.maybeInterstitial('show_beforenext')),
      B('Reset cooldowns', () => { s.ads.lastInterstitialTs = 0; s.ads.lastRewardedTs = 0; app.store.save(); }), B('+61 s clock', () => (app.qaTimeOffset += 61000))),
    h('h4', {}, 'Time travel / resets'),
    h('div', { class: 'grid2' }, B('+30 min (DLB tick)', () => (app.qaTimeOffset += 30 * 60000)), B('+1 day', () => (app.qaTimeOffset += 86400000)), B('+1 week', () => (app.qaTimeOffset += 7 * 86400000)), B('Reset clock', () => (app.qaTimeOffset = 0)),
      B('Reset 7-day streak', () => { s.streak7 = { days: 0, lastDate: null, totalCycles: 0 }; app.store.save(); }), B('Reset daily board', () => { s.dlb = null; app.store.save(); }),
      B('Coins +1000', () => { s.coins += 1000; app.store.save(); }), B('Effect: none/cork/candle', () => { const order = [FullTubeEffectId.None, FullTubeEffectId.Stopper, FullTubeEffectId.Candle]; app.selectEffect(order[(order.indexOf(s.skins.effect) + 1) % 3]); app.toast(`effect ${app.save.skins.effect}`); }),
      B('Reset save', () => { app.store.reset(); location.reload(); })),
  );
  const m = openModal(app, 'QA Debug Drawer', [body], { qa: 'qa-drawer', onClose: () => clearInterval(iv) });
}

/** QA: auto-solve the current board instantly via the solver (exercises the win path) */
export function qaWin(app: App): void {
  const g = app.game;
  if (app.screen !== 'game') app.startMain();
  {
    const r = BallSortSolver.solve(app.game.state);
    if (r.status !== 'Solved') {
      app.toast(`solver: ${r.status}`);
      return;
    }
    let i = 0;
    const stepFn = () => {
      if (i >= r.path.length || g.won) return;
      if (g.reservations.size || g.gateActive()) return void setTimeout(stepFn, 60);
      const mv = r.path[i++];
      g.tapTube(mv.from);
      g.tapTube(mv.to);
      setTimeout(stepFn, 70);
    };
    stepFn();
  }
}

// ------------------------------------------------------------------ rating prompt
export function rateModal(app: App): Promise<void> {
  return new Promise((resolve) => {
    const stars = h('div', { style: 'text-align:center;font-size:34px;letter-spacing:4px;color:#ffe27a;cursor:pointer' }, '★★★★★');
    const ok = btn3d('green', ['RATE 5 STARS'], () => { app.toast('Thank you!'); m.close(); }, '', { 'data-qa': 'rate-ok' });
    const later = h('button', { class: 'link-btn', onclick: () => m.close() }, 'Maybe later');
    const m = openModal(app, 'Enjoying Color Ball Sort?', [h('div', { style: 'text-align:center' }, 'A quick rating helps a lot.'), stars], { actions: [ok, later], qa: 'rate', onClose: resolve });
  });
}
