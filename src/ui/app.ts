// App shell: boot / asset loading, Home + Game screens, HUD, pointer state machine
// (First-Pointer-Wins + 24 px drag cancel), items, ads/reward flows, win flow.
import { GEOMETRY, PRAISE_COLORS, RATE_CFG, SKIP_CFG, STREAK7, THEME_RECIPES, TIMING, WHEEL, WIN_STREAK, ITEMS_CONFIG } from '../core/constants';
import { AdditionalModeFlags, FullTubeEffectId, GameMode, type LevelData, type SettingKey } from '../core/types';
import { dateKey, weekKey } from '../core/rng';
import { customLevel, dailyLevel, mainLevel, replacementLevel, specifiedLevel } from '../core/levelGenerator';
import { Assets } from '../renderer/assets';
import { BoardRenderer, type RenderSkin } from '../renderer/boardRenderer';
import { AudioSystem } from '../systems/audioSystem';
import { HapticSystem } from '../systems/hapticSystem';
import { SaveStorage, applyRemoteDefaults } from '../systems/saveStorage';
import { BannerPolicy, InterstitialPolicy, MockAdAdapter, type InterstitialPoint, type RewardPlacement } from '../systems/monetizationSystem';
import { GameController } from '../systems/gameController';
import { boardSafeWidth, hitTest, rectsOverlap, type Rect } from '../systems/layoutEngine';
import { DailyCalendar, FortuneWheel, LevelCoins, SHOP_CATALOG, Streak7, WinStreak, shopItem } from '../systems/progressionSystem';
import { addDailyScore, ensureDaily, ensureWeekly } from '../systems/leaderboardSystem';
import { DifficultyAssist } from '../systems/difficultyAssist';
import type { PraiseEvent } from '../systems/behavioralFeedback';
import type { RecommendedItem } from '../systems/noMoveSystem';
import { btn3d, h, icon, setBadge } from './dom';
import * as M from './modals';

const RATE_AND_AWAKE = { awakeMs: 600_000 };

export type PlayMode = { kind: 'main' } | { kind: 'daily'; dk: string } | { kind: 'lab'; label: string; make: () => LevelData };

export class App {
  root: HTMLElement;
  canvas: HTMLCanvasElement;
  ui: HTMLElement;
  assets = new Assets();
  renderer: BoardRenderer;
  audio = new AudioSystem();
  haptic = new HapticSystem();
  store: SaveStorage;
  ads: MockAdAdapter;
  iads: InterstitialPolicy;
  banner = new BannerPolicy();
  game: GameController;
  screen: 'loading' | 'home' | 'game' = 'loading';
  mode: PlayMode = { kind: 'main' };
  sessionId = '';
  vw = 360;
  vh = 640;
  scale = 1 / 3;
  isPad = false;
  qaTimeOffset = 0;
  qaUnlockAll = false;
  qaForceFlags: number | null = null;
  water = false;
  replaceFlow = false;
  errors: string[] = [];
  private els: Record<string, HTMLElement> = {};
  private praiseEl: HTMLElement | null = null;
  private lastFrame = performance.now();
  private pointer: { id: number; x: number; y: number; tube: number } | null = null;
  private tipEl: HTMLElement | null = null;
  private handEl: HTMLElement | null = null;
  modalOpen = 0;

  constructor(root: HTMLElement) {
    this.root = root;
    this.canvas = root.querySelector('#board') as HTMLCanvasElement;
    this.ui = root.querySelector('#ui') as HTMLElement;
    this.renderer = new BoardRenderer(this.canvas, this.assets);
    this.store = new SaveStorage(window.localStorage);
    // remote/default config refresh: never overrides manual user choices
    applyRemoteDefaults(this.store.data, { vibration: true, music: true });
    this.store.save();
    this.iads = new InterstitialPolicy(this.store.data.ads);
    this.ads = new MockAdAdapter({ onAdOpen: () => this.onAdOpen(), onAdClose: () => this.onAdClose() }, () => this.now());
    this.game = new GameController(this.audio, this.haptic, {}, undefined);
    this.bindGameHooks();
    this.applySettings();
  }

  get save() {
    return this.store.data;
  }

  now(): number {
    return Date.now() + this.qaTimeOffset;
  }

  today(): string {
    return dateKey(this.now());
  }

  // ------------------------------------------------------------------ boot
  async boot(): Promise<void> {
    const loading = h('div', { class: 'loading' }, h('div', {}, 'COLOR BALL SORT'), h('div', { class: 'progress' }, h('i', { style: 'width:0%' })));
    this.ui.append(loading);
    this.measure();
    window.addEventListener('resize', () => this.measure());
    window.addEventListener('orientationchange', () => setTimeout(() => this.measure(), 50));
    document.addEventListener('visibilitychange', () => (document.hidden ? this.onAdOpen() : this.onAdClose()));
    window.addEventListener('pointerdown', () => this.audio.unlock(), { capture: true });
    this.bindInput();
    await this.assets.load((p) => ((loading.querySelector('i') as HTMLElement).style.width = `${Math.round(p * 100)}%`));
    loading.remove();
    this.showHome();
    requestAnimationFrame((t) => this.frame(t));
  }

  measure(): void {
    this.vw = window.innerWidth;
    this.vh = window.innerHeight;
    this.isPad = this.vw > this.vh;
    this.scale = this.isPad ? this.vh / 1920 : this.vw / 1080;
    this.root.style.setProperty('--s', String(this.scale));
    this.root.classList.toggle('pad', this.isPad);
    this.renderer.resize(this.vw, this.vh);
    this.updateBoardRects();
  }

  private safeInsets(): { top: number; bottom: number } {
    const probe = h('div', { style: 'position:absolute;top:env(safe-area-inset-top,0px);bottom:env(safe-area-inset-bottom,0px);visibility:hidden' });
    document.body.append(probe);
    const r = probe.getBoundingClientRect();
    probe.remove();
    return { top: Math.max(0, r.top), bottom: Math.max(0, window.innerHeight - r.bottom) };
  }

  /** board rect between the top bar and the item bar; compact variant for < 24 px balls */
  updateBoardRects(): void {
    const s = this.scale;
    const safe = this.safeInsets();
    const topH = 172 * s;
    const itemH = 168 * s;
    const bannerH = 50;
    const normalBottom = Math.max(240 * s, bannerH + safe.bottom + 8);
    const compactBottom = bannerH + safe.bottom + 8;
    const w = boardSafeWidth(this.vw, this.vh);
    const x = (this.vw - w) / 2;
    const top = safe.top + topH + 6;
    const normal: Rect = { x, y: top, w, h: this.vh - normalBottom - itemH - 8 - top };
    const compact: Rect = { x, y: top - 12, w, h: this.vh - compactBottom - itemH - 8 - (top - 12) };
    const maxD = Math.min(60, this.vw * 0.14);
    this.game.setBoardRects(normal, compact, maxD);
    this.root.style.setProperty('--item-bottom', `${this.game.state && this.game.layout?.compact ? compactBottom : normalBottom}px`);
    (this as unknown as { _bottoms: number[] })._bottoms = [normalBottom, compactBottom];
  }

  /** compact fallback: top bar whitespace −12 px and bottom reserve → banner + 8 px */
  private applyItemBottom(): void {
    const b = (this as unknown as { _bottoms?: number[] })._bottoms;
    if (!b) return;
    const compact = this.screen === 'game' && !!this.game.layout?.compact;
    this.root.style.setProperty('--item-bottom', `${compact ? b[1] : b[0]}px`);
    this.root.classList.toggle('compact', compact);
  }

  // ------------------------------------------------------------------ skins / settings
  skin(): RenderSkin {
    const sk = this.save.skins;
    const theme = shopItem(sk.theme) ?? shopItem('THEME_DEFAULT_V3')!;
    const tube = shopItem(sk.tube) ?? shopItem('TUBE_DEFAULT_V3')!;
    const ball = shopItem(sk.ball) ?? shopItem('BALL_1')!;
    return {
      theme: THEME_RECIPES[theme.recipe],
      themeHue: theme.hue,
      tubeTexture: tube.recipe,
      tubeHue: tube.hue,
      ballStyle: ball.recipe,
      effect: sk.effect,
      colorblind: this.save.settings.colorblind,
      water: this.water || this.game.level?.mode === GameMode.SpecialWater,
    };
  }

  applySettings(): void {
    const st = this.save.settings;
    this.audio.setSound(st.sound);
    this.audio.setMusic(st.music);
    this.haptic.enabled = st.vibration;
    this.game.opts.slowMode = st.slowMode;
    this.game.opts.autoImport = st.autoImport;
    this.game.opts.effect = this.save.skins.effect;
    this.game.opts.waterMode = this.water;
    const th = this.skin().theme;
    this.root.style.setProperty('--hud', th.hud);
    this.root.classList.toggle('light-theme', th.light);
  }

  setSetting(k: SettingKey, v: boolean): void {
    this.store.setSetting(k, v); // writes userManualOverrides[k] = true
    this.applySettings();
  }

  // ------------------------------------------------------------------ frame loop
  private frame(t: number): void {
    const dt = Math.min(64, t - this.lastFrame);
    this.lastFrame = t;
    try {
      if (this.screen === 'game' && this.game.state) {
        this.game.update(dt);
        this.renderer.render(this.game, this.skin());
      } else {
        this.renderer.ctx.setTransform(this.renderer.dpr, 0, 0, this.renderer.dpr, 0, 0);
        this.renderer.drawBackground(this.skin());
      }
    } catch (e) {
      this.errors.push(String(e));
      console.error(e);
    }
    requestAnimationFrame((n) => this.frame(n));
  }

  // ------------------------------------------------------------------ input
  private bindInput(): void {
    const c = this.canvas;
    c.addEventListener('pointerdown', (e) => {
      if (this.screen !== 'game') return;
      if (this.pointer) return; // First-Pointer-Wins: ignore any secondary pointer
      const L = this.game.layout;
      this.pointer = { id: e.pointerId, x: e.clientX, y: e.clientY, tube: L ? hitTest(L, e.clientX, e.clientY) : -1 };
      this.game.skipSpawn();
    });
    const up = (e: PointerEvent, cancel: boolean) => {
      const p = this.pointer;
      if (!p || p.id !== e.pointerId) return;
      this.pointer = null;
      if (cancel) return;
      const moved = Math.hypot(e.clientX - p.x, e.clientY - p.y);
      if (moved > TIMING.dragCancelPx) return; // slide-out cancel
      this.onBoardTap(p.tube);
    };
    c.addEventListener('pointerup', (e) => up(e, false));
    c.addEventListener('pointercancel', (e) => up(e, true));
  }

  onBoardTap(tube: number): void {
    if (this.modalOpen > 0) return;
    const before = this.game.selected;
    if (tube < 0) this.game.tapEmpty();
    else this.game.tapTube(tube);
    this.updateTutorial(before);
  }

  // ------------------------------------------------------------------ hooks
  private bindGameHooks(): void {
    this.game.hooks = {
      onPraise: (ev) => this.showPraise(ev),
      onWin: () => this.handleWin(),
      onDeadlock: (item, stage) => this.showDeadlock(item, stage),
      onDeadlockClear: () => this.clearDeadlock(),
      onToast: (m) => this.toast(m),
      onCookie: (color) => M.cookieModal(this, color),
      onStarArrive: (score) => this.onStar(score),
      onItemsChanged: () => {
        this.store.save();
        this.refreshItems();
      },
      onNeedRewarded: (kind) => void this.rewardFor(kind),
      hudStarTarget: () => {
        const el = this.els.starPill;
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { x: r.left + r.height / 2, y: r.top + r.height / 2 };
      },
      onShuffleMode: (on) => this.setShuffleHint(on),
      onMoveCommitted: () => this.refreshItems(),
    };
  }

  private onAdOpen(): void {
    this.game.clock.pause();
    this.audio.duck(true);
    this.haptic.cancelAll();
  }

  private onAdClose(): void {
    if (document.hidden) return;
    this.game.clock.resume();
    this.audio.duck(false);
  }

  // ------------------------------------------------------------------ screens
  clearUi(): void {
    this.ui.innerHTML = '';
    this.els = {};
    this.praiseEl = null;
    this.tipEl = null;
    this.handEl = null;
    this.modalOpen = 0;
  }

  showHome(): void {
    this.screen = 'home';
    this.clearUi();
    this.applySettings();
    const s = this.save;
    FortuneWheel.refresh(s, this.today());
    const unlocked = (lv: number) => this.qaUnlockAll || s.mainWins + 1 >= lv;
    const coin = h('div', { class: 'coin-pill num' }, icon('icon_coin'), h('span', {}, String(s.coins)));
    this.els.coin = coin;
    const segs = Array.from({ length: WIN_STREAK.max }, (_, i) => h('i', { class: `seg ${i < s.winStreak.progress ? 'on' : ''}` }));
    const streak = unlocked(WIN_STREAK.start_level)
      ? h('button', { class: 'streak-badge', style: 'border:0;color:inherit;cursor:pointer', onclick: () => M.winStreakModal(this) }, icon('deco_chest', 'icon'), ...segs)
      : null;
    if (streak) (streak.firstChild as HTMLElement).setAttribute('style', 'width:26px;height:26px');
    const top = h('div', { class: 'htop' },
      h('div', { class: 'grp' }, btn3d('purple', [icon('icon_palette')], () => M.shopModal(this), 'icon-btn', { style: 'position:relative', 'aria-label': 'Skin shop', 'data-qa': 'shop' })),
      h('div', { class: 'grp' }, streak, coin, btn3d('purple', [icon('icon_settings')], () => M.settingsModal(this), 'icon-btn', { style: 'position:relative', 'aria-label': 'Settings', 'data-qa': 'settings' })),
    );
    const cards: HTMLElement[] = [];
    const card = (img: string, title: string, sub: string, fn: () => void, dot = false, qa = '') =>
      h('button', { class: 'card', onclick: fn, 'data-qa': qa }, icon(img), h('div', {}, title, h('small', {}, sub)), dot ? h('i', { class: 'dot' }) : null);
    if (unlocked(5)) {
      const d = ensureDaily(s, this.now());
      cards.push(card('icon_trophy', 'Daily Board', `${['Bronze', 'Silver', 'Gold', 'Platinum', 'Diamond', 'Master'][d.tierIndex]} · ${d.playerScore} pts`, () => M.leaderboardModal(this, 'daily'), false, 'dlb'));
      const w = ensureWeekly(s, this.now());
      cards.push(card('deco_crown', 'Weekly League', `${['Bronze', 'Silver', 'Gold', 'Platinum', 'Diamond', 'Master'][w.tierIndex]} · ${w.playerWins} wins`, () => M.leaderboardModal(this, 'weekly'), !!w.pendingReward, 'wlb'));
    }
    if (unlocked(STREAK7.start_level)) cards.push(card('icon_calendar', '7-Day Streak', `Day ${s.streak7.days}/7`, () => M.streak7Modal(this), Streak7.inspect(s, this.today()).restorable, 'streak7'));
    if (unlocked(WHEEL.start_level)) {
      const left = FortuneWheel.spinsLeft(s);
      cards.push(card('icon_wheel', 'Lucky Wheel', left.free ? '1 free spin' : `${left.ad} AD spins`, () => M.wheelModal(this), left.free > 0, 'wheel'));
    }
    cards.push(card('icon_addtube', 'Mode Lab', '6/8 tall tubes · 7 twists', () => M.labModal(this), false, 'lab'));
    const grid = h('div', { class: 'cards' }, ...cards);
    if (cards.length % 2 === 1) (cards[cards.length - 1] as HTMLElement).style.gridColumn = '1 / span 2'; // re-center odd entry
    const play = btn3d('green', [`▶ LEVEL ${s.level}`], () => this.startMain(), 'cta', { 'data-qa': 'play' });
    const daily = DailyCalendar.isUnlocked(s) || this.qaUnlockAll ? btn3d('purple', [icon('icon_calendar', 'icon'), 'DAILY CHALLENGE'], () => M.calendarModal(this), 'daily', { 'data-qa': 'daily' }) : null;
    if (daily) (daily.querySelector('img') as HTMLElement).setAttribute('style', 'width:1.4em;height:1.4em');
    const home = h('div', { class: 'home' }, top, icon('logo', 'logo'), grid, play, daily, h('div', { class: 'bottom-space' }));
    this.ui.append(home);
    this.ui.append(h('button', { class: 'qa-fab', onclick: () => M.qaModal(this), 'data-qa': 'qa', 'aria-label': 'QA drawer' }, 'QA'));
    this.renderBanner();
    const pending = s.wlb?.pendingReward;
    if (pending) M.weeklyRewardModal(this);
  }

  refreshCoins(): void {
    const el = this.els.coin?.querySelector('span');
    if (el) el.textContent = String(this.save.coins);
  }

  renderBanner(): void {
    this.els.banner?.remove();
    const show = this.banner.shouldShow(this.save.mainWins, this.save.ads.removeAds);
    if (!show) return;
    const b = h('div', { class: 'banner', 'data-qa': 'banner' }, icon('icon_ad', 'icon'), 'Banner ad placeholder (mock)');
    (b.firstChild as HTMLElement).setAttribute('style', 'width:22px;height:22px');
    this.els.banner = b;
    this.ui.append(b);
  }

  // ------------------------------------------------------------------ start levels
  startMain(level?: number): void {
    const s = this.save;
    if (level !== undefined) s.level = Math.max(1, level);
    const flags = this.qaForceFlags;
    const lv = mainLevel(s.level, flags ?? undefined);
    this.mode = { kind: 'main' };
    const magnet = (s.mainWins + 1 >= WIN_STREAK.start_level || this.qaUnlockAll) && WinStreak.consumeMagnet(s);
    this.store.save();
    this.beginLevel(lv, magnet);
  }

  startDaily(dk: string): void {
    const [y, m, d] = dk.split('-').map(Number);
    this.mode = { kind: 'daily', dk };
    this.beginLevel(dailyLevel(y, m, d), false);
  }

  startLab(label: string, make: () => LevelData, water = false): void {
    this.mode = { kind: 'lab', label, make };
    this.water = water;
    this.beginLevel(make(), false);
  }

  private wakeLock: { release(): Promise<void> } | null = null;
  private wakeTimer = 0;
  /** keep the screen awake during play (600 s window); silent no-op where unsupported */
  private keepAwake(): void {
    const nav = navigator as unknown as { wakeLock?: { request(t: 'screen'): Promise<{ release(): Promise<void> }> } };
    clearTimeout(this.wakeTimer);
    this.wakeTimer = window.setTimeout(() => { void this.wakeLock?.release().catch(() => undefined); this.wakeLock = null; }, RATE_AND_AWAKE.awakeMs);
    if (this.wakeLock || !nav.wakeLock) return;
    nav.wakeLock.request('screen').then((l) => (this.wakeLock = l)).catch(() => undefined);
  }

  beginLevel(level: LevelData, magnet: boolean, keepAdded = 0): void {
    this.keepAwake();
    if (this.mode.kind !== 'lab') this.water = false;
    this.screen = 'game';
    this.clearUi();
    this.sessionId = `${level.key}@${this.now()}`;
    this.game.inventory = this.save.items;
    this.applySettings();
    this.game.load(level, { magnet, keepAddedTubes: keepAdded });
    this.buildGameUi();
    this.updateBoardRects();
    this.game.relayout(false);
    this.applyItemBottom();
    this.banner.suppressDepth = 0;
    this.renderBanner();
    this.refreshItems();
    if (level.level === 1 && this.mode.kind === 'main' && !this.save.tutorialDone) this.startTutorial();
    if (level.flags & ~AdditionalModeFlags.Cookie && this.mode.kind === 'main') this.introVariantToast(level.flags);
  }

  private introVariantToast(flags: number): void {
    const names: Array<[number, string]> = [
      [AdditionalModeFlags.Question, 'Mystery balls: ? balls reveal when uncovered'],
      [AdditionalModeFlags.Vine, 'Vines lock tubes: seal any tube to cut one'],
      [AdditionalModeFlags.Curtain, 'Curtains hide tubes: seal a tube to open one'],
      [AdditionalModeFlags.Frozen, 'Frozen balls thaw a layer with every move'],
      [AdditionalModeFlags.LimitOut, 'Limited tube: only a few moves out'],
      [AdditionalModeFlags.Magnet, 'Magnet ball pulls its color together'],
    ];
    for (const [f, t] of names) if (flags & f) this.toast(t, 2600);
  }

  levelTitle(): string {
    if (this.mode.kind === 'daily') return this.mode.dk;
    if (this.mode.kind === 'lab') return this.mode.label;
    return `LEVEL ${this.game.level.level}`;
  }

  private buildGameUi(): void {
    const g = this.game;
    const lv = g.level;
    const chips: HTMLElement[] = [];
    if (lv.hard) chips.push(h('span', { class: 'chip hard' }, '🔥 HARD'));
    if (lv.mode === GameMode.Specified) chips.push(h('span', { class: 'chip' }, `${lv.capacity}-tall`));
    const flagNames: Array<[number, string]> = [
      [AdditionalModeFlags.Question, '?'], [AdditionalModeFlags.Vine, 'Vine'], [AdditionalModeFlags.Curtain, 'Curtain'],
      [AdditionalModeFlags.Frozen, 'Ice'], [AdditionalModeFlags.LimitOut, 'Limit'], [AdditionalModeFlags.Magnet, 'Magnet'],
    ];
    for (const [f, n] of flagNames) if (lv.flags & f) chips.push(h('span', { class: 'chip' }, n));
    if (g.magnetBallId && !(lv.flags & AdditionalModeFlags.Magnet)) chips.push(h('span', { class: 'chip' }, 'Magnet'));
    if (lv.cookieColor) {
      const dot = h('i', { style: `display:inline-block;width:10px;height:10px;border-radius:50%;background:${['', '#F67500', '#5C00B2', '#008D00', '#BB0000', '#838383', '#0045B4', '#E1CB00', '#00B3B3', '#9B0084', '#F47DE4', '#8885ED', '#00472E'][lv.cookieColor]}` });
      chips.push(h('span', { class: 'chip' }, icon('ov_cookie'), dot));
    }
    const pill = h('div', { class: 'star-pill num', 'data-qa': 'star-pill' }, icon('icon_star'), h('span', {}, '0'));
    this.els.starPill = pill;
    const title = h('div', { class: 'title' }, h('span', { class: 'lvl', 'data-qa': 'title' }, this.levelTitle()), ...chips, pill);
    const reset = btn3d('purple', [icon('icon_restart')], () => this.requestRestart(), 'icon-btn', { style: `left:calc(${97 - 57}px * var(--s));top:calc(${(172 - 114) / 2}px * var(--s))`, 'aria-label': 'Restart', 'data-qa': 'restart' });
    const setting = btn3d('purple', [icon('icon_settings')], () => this.toggleDrawer(), 'icon-btn', { style: `right:calc(${97 - 57}px * var(--s));top:calc(${(172 - 114) / 2}px * var(--s))`, 'aria-label': 'Settings', 'data-qa': 'game-settings' });
    const topbar = h('div', { class: 'topbar', 'data-qa': 'topbar' }, title, reset, setting);
    this.ui.append(topbar);
    // item bar: -268 / 0 / +268 around the center
    const mk = (key: string, img: string, dx: number, fn: () => void) => {
      const badge = h('span', { class: 'badge' });
      const b = btn3d('purple', [icon(img)], fn, 'item', { style: `left:calc(50% + ${dx}px * var(--s) - var(--item) / 2)`, 'data-qa': key, 'aria-label': key });
      b.append(badge);
      this.els[key] = b;
      this.els[key + 'Badge'] = badge;
      return b;
    };
    const bar = h('div', { class: 'itembar', 'data-qa': 'itembar' },
      mk('undo', 'icon_undo', -268, () => this.onUndo()),
      mk('shuffle', 'icon_shuffle', 0, () => this.onShuffle()),
      mk('addTube', 'icon_addtube', 268, () => this.onAddTube()),
    );
    const skip = btn3d('amber', [icon('icon_skip'), h('span', { class: 'label', style: 'font-size:9px' }, 'AD')], () => void this.onSkip(), 'skip-btn', { 'data-qa': 'skip', 'aria-label': 'Skip level' });
    skip.style.top = '0';
    this.els.skip = skip;
    bar.append(skip);
    this.ui.append(bar);
  }

  refreshItems(): void {
    const g = this.game;
    if (!this.els.undo) return;
    const s = this.save;
    setBadge(this.els.undoBadge, g.undoLeft > 0 ? g.undoLeft : 'AD');
    this.els.undo.classList.toggle('disabled', !g.canUndo());
    setBadge(this.els.shuffleBadge, s.items.shuffle > 0 ? s.items.shuffle : 'AD');
    this.els.shuffle.classList.toggle('disabled', !g.state || !this.shuffleAvailable());
    const canAdd = g.canAddTube();
    setBadge(this.els.addTubeBadge, s.items.addTube > 0 ? s.items.addTube : 'AD');
    this.els.addTube.classList.toggle('disabled', !canAdd);
    const showSkip = this.mode.kind === 'main' && (s.level >= SKIP_CFG.start_level || this.qaUnlockAll) && !WinStreak.skipSuppressed(s);
    this.els.skip.classList.toggle('hidden', !showSkip);
    this.applyItemBottom();
  }

  private shuffleAvailable(): boolean {
    const st = this.game.state;
    return st.tubes.some((_, i) => {
      const t = st.tubes[i];
      return t.balls.length > 0 && !st.isComplete(i) && !t.curtain && !t.vine && new Set(t.balls.filter((b) => !((b.ice ?? 0) > 0)).map((b) => b.color)).size >= 2;
    });
  }

  private toggleDrawer(): void {
    if (this.els.drawer) {
      this.els.drawer.remove();
      delete this.els.drawer;
      return;
    }
    const st = this.save.settings;
    const mk = (label: string, on: boolean | null, fn: () => void, qa: string, img?: string) =>
      h('button', { class: `dbtn ${on === false ? 'off' : ''}`, onclick: (e: Event) => { e.stopPropagation(); fn(); }, title: label, 'aria-label': label, 'data-qa': qa }, img ? icon(img) : label.slice(0, 2));
    const d = h('div', { class: 'drawer', 'data-qa': 'drawer' },
      mk('Home', null, () => this.goHome(), 'd-home', 'icon_home'),
      mk('Sound', st.sound, () => { this.setSetting('sound', !st.sound); this.toggleDrawer(); this.toggleDrawer(); }, 'd-sound'),
      mk('Music', st.music, () => { this.setSetting('music', !st.music); this.toggleDrawer(); this.toggleDrawer(); }, 'd-music'),
      mk('Vibration', st.vibration, () => { this.setSetting('vibration', !st.vibration); this.toggleDrawer(); this.toggleDrawer(); }, 'd-vib'),
      mk('Skins', null, () => M.shopModal(this), 'd-skins', 'icon_palette'),
      mk('Colorblind', st.colorblind, () => { this.setSetting('colorblind', !st.colorblind); this.toggleDrawer(); this.toggleDrawer(); }, 'd-cb'),
    );
    const labels = ['', '♪', '♫', '≋', '', '◆'];
    d.querySelectorAll('.dbtn').forEach((b, i) => { if (labels[i]) b.textContent = labels[i]; });
    this.els.drawer = d;
    this.ui.append(d);
  }

  goHome(): void {
    this.game.sched.clear();
    this.water = false;
    this.showHome();
  }

  // ------------------------------------------------------------------ items
  private onUndo(): void {
    this.clearDeadlock();
    if (this.game.undoLeft <= 0 && this.game.canUndo()) {
      void this.rewardFor('undo');
      return;
    }
    this.game.undo();
    this.refreshItems();
  }

  private onShuffle(): void {
    if (this.game.shuffleMode) {
      this.game.exitShuffleMode();
      return;
    }
    this.game.enterShuffleMode();
  }

  private onAddTube(): void {
    if (this.game.addTube()) {
      this.store.save();
      this.updateBoardRects();
    }
    this.refreshItems();
  }

  async rewardFor(kind: 'undo' | 'addTube' | 'shuffle'): Promise<void> {
    const placement: RewardPlacement = kind === 'undo' ? 'undo_refill' : kind === 'addTube' ? 'add_tube' : 'shuffle';
    if (kind === 'addTube' && !this.game.canAddTube()) {
      this.toast('Tube limit reached for this level');
      return;
    }
    const ok = await this.showRewarded(placement, this.els[kind]);
    if (!ok) return;
    if (kind === 'undo') {
      this.game.undoLeft = ITEMS_CONFIG.freeUndoPerLevel;
    } else if (kind === 'addTube') {
      this.game.addTube(true);
      this.updateBoardRects();
    } else {
      this.save.items.shuffle += 1;
      this.game.enterShuffleMode();
    }
    this.store.save();
    this.refreshItems();
  }

  /** rewarded video: Pending lock → mock playback → grant only on OnRewardGranted */
  async showRewarded(placement: RewardPlacement, btn?: HTMLElement): Promise<boolean> {
    btn?.classList.add('pending');
    const overlay = h('div', { class: 'ad-overlay', 'data-qa': 'ad-overlay' }, h('div', {}, 'Rewarded video (mock)'), h('div', { class: 'bar' }, h('i', { style: `animation-duration:${this.ads.playMs}ms` })),
      h('button', { class: 'link-btn', onclick: () => (this.ads.mode = 'close') }, 'Close ad early'));
    this.ui.append(overlay);
    const outcome = await this.ads.showRewarded(placement);
    overlay.remove();
    btn?.classList.remove('pending');
    if (outcome === 'Granted') {
      this.iads.markRewardGranted(this.now());
      this.store.save();
      return true;
    }
    if (this.ads.mode === 'close' && outcome === 'Cancelled') this.ads.mode = 'normal';
    this.toast('Ad not ready, please try again later');
    return false;
  }

  async maybeInterstitial(point: InterstitialPoint): Promise<void> {
    const r = this.iads.evaluate(point, this.now(), this.save.mainWins);
    this.lastInterstitial = { point, ...r, t: this.now() };
    if (!r.ok) return;
    const overlay = h('div', { class: 'ad-overlay', 'data-qa': 'interstitial' }, h('div', {}, 'Interstitial ad (mock)'), h('div', { class: 'bar' }, h('i', { style: `animation-duration:${this.ads.playMs}ms` })));
    this.ui.append(overlay);
    await this.ads.showInterstitial(point);
    overlay.remove();
    this.iads.markShown(this.now());
    this.store.save();
  }

  lastInterstitial: { point: string; ok: boolean; reason: string | null; t: number } | null = null;

  private async onSkip(): Promise<void> {
    const ok = await this.showRewarded('skip_level', this.els.skip);
    if (!ok) return;
    this.store.claimOnce(`${this.sessionId}:skip`, (d) => {
      d.level += 1;
      d.mainWins += 1;
    });
    DifficultyAssist.onLevelChanged(this.save);
    this.store.save();
    this.startMain();
  }

  // ------------------------------------------------------------------ restart / assist
  requestRestart(): void {
    if (this.game.won) return;
    if (this.mode.kind === 'main' && WinStreak.needsRestartWarning(this.save, this.game.netSteps)) {
      M.restartWarnModal(this, () => {
        WinStreak.breakStreak(this.save);
        void this.doRestart();
      });
      return;
    }
    void this.doRestart();
  }

  private async doRestart(): Promise<void> {
    if (this.mode.kind === 'main') await this.maybeInterstitial('game_replay');
    DifficultyAssist.onRestart(this.save, this.game.attemptMoves);
    const inherit = this.replaceFlow ? DifficultyAssist.resolveReplaceInheritAddTubeDepth(this.save, this.game.addedTubes, true) : 0;
    this.store.save();
    if (inherit) this.beginLevel({ ...this.game.level }, false, inherit);
    else {
      this.game.restart();
      this.updateBoardRects();
      this.refreshItems();
    }
    this.clearDeadlock();
    if (this.mode.kind === 'main') {
      const offer = DifficultyAssist.evaluate(this.save, this.game.level.key, this.now());
      if (offer?.kind === 'tube') this.offerFreeTube();
      else if (offer?.kind === 'change') M.replaceLevelModal(this, () => {
        DifficultyAssist.markTriggered(this.save, this.game.level.key, this.now(), 'change');
        this.replaceFlow = true;
        const keep = DifficultyAssist.resolveReplaceInheritAddTubeDepth(this.save, this.game.addedTubes, true);
        this.store.save();
        this.beginLevel(replacementLevel(this.save.level, this.save.difficultyAssistState.replacePoolCursor), false, keep);
      });
    }
  }

  private offerFreeTube(): void {
    const chip = btn3d('yellow', ['🎁 Free tube! Tap to add'], () => {
      DifficultyAssist.markTriggered(this.save, this.game.level.key, this.now(), 'tube');
      this.store.save();
      this.game.addedTubes = Math.max(0, this.game.addedTubes - 1); // gifted tube does not consume the manual limit
      this.game.addTube(true);
      this.updateBoardRects();
      chip.remove();
      this.refreshItems();
    }, 'free-tube', { 'data-qa': 'free-tube', style: 'height:40px;padding:0 14px;font-size:14px' });
    chip.style.bottom = `calc(var(--item-bottom) + var(--item) + 10px)`;
    this.ui.append(chip);
  }

  // ------------------------------------------------------------------ feedback HUD
  showPraise(ev: PraiseEvent): void {
    // a newer tier replaces the old banner within 80 ms (never two overlapping words)
    const old = this.praiseEl;
    if (old) {
      old.classList.add('out');
      setTimeout(() => old.remove(), TIMING.praiseReplaceFade);
    }
    const el = h('div', { class: 'praise layer-tip', 'data-qa': 'praise', style: `color:${PRAISE_COLORS[ev.tier - 1]};font-size:max(${26 + ev.tier * 2}px, calc(${84 + ev.tier * 4}px * var(--s)))` }, ev.word.toUpperCase());
    this.praiseEl = el;
    this.ui.append(el);
    setTimeout(() => {
      el.remove();
      if (this.praiseEl === el) this.praiseEl = null;
    }, TIMING.praise.end + 20);
  }

  private onStar(score: number): void {
    const p = this.els.starPill;
    if (!p) return;
    (p.querySelector('span') as HTMLElement).textContent = String(score);
    p.classList.remove('bounce');
    void p.offsetWidth;
    p.classList.add('bounce');
  }

  toast(msg: string, ms = 1600): void {
    const t = h('div', { class: 'toast', 'data-qa': 'toast' }, msg);
    t.style.bottom = `calc(var(--item-bottom, ${240 * this.scale}px) + var(--item) + 16px)`;
    this.ui.append(t);
    setTimeout(() => t.remove(), ms);
  }

  private setShuffleHint(on: boolean): void {
    this.els.shuffleScrim?.remove();
    this.els.shuffleHint?.remove();
    if (!on) return;
    const hint = h('div', { class: 'shuffle-hint', 'data-qa': 'shuffle-hint' }, 'Pick a tube to shuffle');
    hint.style.top = `calc(var(--safe-top) + var(--top-h) + 4px)`;
    this.els.shuffleHint = hint;
    this.ui.append(hint);
    this.canvas.style.filter = 'brightness(0.78)';
    const restore = () => (this.canvas.style.filter = '');
    const iv = setInterval(() => {
      if (!this.game.shuffleMode) {
        restore();
        hint.remove();
        clearInterval(iv);
      }
    }, 100);
  }

  // ------------------------------------------------------------------ deadlock UI
  private showDeadlock(item: RecommendedItem, stage: 'tip' | 'fullscreen'): void {
    if (stage === 'fullscreen') {
      this.clearDeadlock(false);
      M.noMoveModal(this);
      return;
    }
    const btn = this.els[item];
    if (!btn) return;
    btn.classList.add('breath');
    const r = btn.getBoundingClientRect();
    const tip = h('div', { class: 'tipbubble', 'data-qa': 'nomove-tip', onclick: () => this.clearDeadlock() }, 'No moves left — try adding a tube or undo!');
    this.ui.append(tip);
    const tr = tip.getBoundingClientRect();
    tip.style.left = `${Math.max(6, Math.min(this.vw - tr.width - 6, r.left + r.width / 2 - tr.width / 2))}px`;
    tip.style.top = `${r.top - tr.height - 12}px`;
    this.tipEl = tip;
  }

  clearDeadlock(resetSystem = true): void {
    for (const k of ['undo', 'shuffle', 'addTube']) this.els[k]?.classList.remove('breath');
    this.tipEl?.remove();
    this.tipEl = null;
    if (resetSystem && this.game.noMove.stage !== 'none') this.game.noMove.clear();
  }

  // ------------------------------------------------------------------ tutorial (Lv1 hand)
  private startTutorial(): void {
    const hand = h('div', { class: 'hand', 'data-qa': 'hand', html: HAND_SVG });
    this.handEl = hand;
    this.ui.append(hand);
    this.placeHand(0);
  }

  private placeHand(tube: number): void {
    const L = this.game.layout;
    if (!this.handEl || !L?.tubes[tube]) return;
    const t = L.tubes[tube];
    this.handEl.style.left = `${t.cx - 8}px`;
    this.handEl.style.top = `${t.y + t.h * 0.45}px`;
  }

  private updateTutorial(before: number): void {
    if (!this.handEl) return;
    if (this.game.selected === 0) this.placeHand(1);
    else if (before === 0 && this.game.selected < 0 && this.game.history.length > 0) {
      const h0 = this.handEl;
      h0.classList.add('disappear');
      setTimeout(() => h0.remove(), TIMING.handDisappear);
      this.handEl = null;
      this.save.tutorialDone = true;
      this.store.save();
    } else this.placeHand(0);
  }

  // ------------------------------------------------------------------ win flow
  private handleWin(): void {
    const g = this.game;
    this.banner.beginResultFlowBannerSuppression();
    this.renderBanner();
    const coins = 10 + Math.min(40, g.level.colors * 3) + (g.level.hard ? 20 : 0);
    const info: M.ResultInfo = { coins, stars: Math.min(3, 1 + Math.floor(g.starScore / Math.max(1, g.level.colors))), levelCoinReward: null, streakResult: null, milestones: [] };
    if (this.mode.kind === 'main') {
      this.store.claimOnce(this.sessionId, (d) => {
        d.coins += coins;
        d.level += 1;
        d.mainWins += 1;
        this.iads.onWin();
        if (d.mainWins >= WIN_STREAK.start_level || this.qaUnlockAll) WinStreak.onWin(d);
        info.levelCoinReward = LevelCoins.onWin(d);
        if (info.levelCoinReward) d.coins += info.levelCoinReward;
        if (d.mainWins >= STREAK7.start_level || this.qaUnlockAll) info.streakResult = Streak7.checkIn(d, this.today());
        addDailyScore(d, g.level.colors + d.winStreak.progress, this.now());
        const w = ensureWeekly(d, this.now());
        w.playerWins += 1;
        DifficultyAssist.onLevelChanged(d);
      });
      this.replaceFlow = false;
    } else if (this.mode.kind === 'daily') {
      const dk = this.mode.dk;
      this.store.claimOnce(this.sessionId, (d) => {
        d.coins += coins;
        info.milestones = DailyCalendar.complete(d, dk);
        if (d.mainWins >= STREAK7.start_level) info.streakResult = Streak7.checkIn(d, this.today());
      });
    } else {
      info.coins = 0;
    }
    M.resultModal(this, info);
    this.maybeRate();
  }

  /** rating prompt: after finish_games wins, at most once per last_pop_gap_days */
  private maybeRate(): void {
    const s = this.save as typeof this.save & { ratePromptTs?: number };
    if (this.mode.kind !== 'main' || s.mainWins < RATE_CFG.finish_games) return;
    if (s.ratePromptTs && this.now() - s.ratePromptTs < RATE_CFG.last_pop_gap_days * 86400000) return;
    s.ratePromptTs = this.now();
    this.store.save();
    this.pendingRate = true;
  }

  pendingRate = false;

  async nextAfterWin(): Promise<void> {
    this.banner.endResultFlowBannerSuppression();
    if (this.pendingRate) {
      this.pendingRate = false;
      await M.rateModal(this);
    }
    if (this.mode.kind === 'main') {
      await this.maybeInterstitial('show_beforenext');
      this.startMain();
    } else if (this.mode.kind === 'daily') {
      this.showHome();
      M.calendarModal(this);
    } else {
      const m = this.mode;
      this.startLab(m.label, m.make, this.water);
    }
  }

  // ------------------------------------------------------------------ QA helpers (also used by Playwright)
  qaLab(kind: string): void {
    const L = (label: string, f: () => LevelData, water = false) => this.startLab(label, f, water);
    switch (kind) {
      case 'tall6': return L('6-TALL', () => specifiedLevel(3, 6));
      case 'tall8': return L('8-TALL', () => specifiedLevel(5, 8));
      case 'max15': return L('15 TUBES', () => customLevel(12, 3, 4));
      case 'max14x8': return L('14 × 8', () => customLevel(12, 2, 8));
      case 'dense14': return L('14 TUBES', () => customLevel(12, 2, 4));
      case 'five': return L('5 TUBES', () => customLevel(3, 2, 4));
      case 'deadlock': return L('NO MOVES', () => ({ ...customLevel(3, 2, 4, 0, 'dl'), tubes: [[1, 2, 1, 2], [2, 1, 2, 1], [3, 3, 3]].map((c, i) => ({ id: i, capacity: 4, balls: c.map((color, k) => ({ id: `dl${i}_${k}`, color })) })) }));
      case 'water': return L('LIQUID', () => ({ ...customLevel(5, 2, 4, 0, 'water'), mode: GameMode.SpecialWater }), true);
      default: {
        const flag = Number(kind);
        const names: Record<number, string> = { 1: 'QUESTION', 2: 'VINE', 4: 'CURTAIN', 8: 'FROZEN', 16: 'COOKIE', 32: 'LIMIT OUT', 64: 'MAGNET' };
        return L(names[flag] ?? 'LAB', () => customLevel(7, 2, 4, flag, 'lab'));
      }
    }
  }

  qaState() {
    const g = this.game;
    const L = g.layout;
    const rect = (el?: HTMLElement) => (el ? el.getBoundingClientRect() : null);
    const tubesRect: Rect | null = L ? L.envelope : null;
    const ui = [this.ui.querySelector('[data-qa=topbar]'), this.ui.querySelector('[data-qa=itembar]'), this.els.banner, ...['undo', 'shuffle', 'addTube', 'skip'].map((k) => this.els[k])]
      .filter(Boolean)
      .map((el) => ({ qa: (el as HTMLElement).dataset.qa, r: (el as HTMLElement).getBoundingClientRect(), hidden: (el as HTMLElement).classList.contains('hidden') }));
    const overlaps: string[] = [];
    if (L) {
      for (const u of ui) {
        if (u.hidden || u.qa === 'itembar' || u.qa === 'topbar') continue;
        for (let i = 0; i < L.tubes.length; i++) {
          const t = L.tubes[i];
          if (rectsOverlap({ x: t.x, y: t.y, w: t.w, h: t.h }, { x: u.r.left, y: u.r.top, w: u.r.width, h: u.r.height })) overlaps.push(`${u.qa}~tube${i}`);
        }
      }
      const top = rect(this.ui.querySelector('[data-qa=topbar]') as HTMLElement);
      if (top && L.envelope.y < top.bottom - 0.5) overlaps.push('envelope~topbar');
      const bar = this.els.undo?.getBoundingClientRect();
      if (bar && L.envelope.y + L.envelope.h > bar.top + 0.5) overlaps.push('envelope~itembar');
      for (let i = 0; i < L.tubes.length; i++) for (let j = i + 1; j < L.tubes.length; j++) {
        const a = L.tubes[i];
        const b = L.tubes[j];
        if (rectsOverlap({ x: a.x, y: a.y, w: a.w, h: a.h }, { x: b.x, y: b.y, w: b.w, h: b.h })) overlaps.push(`tube${i}~tube${j}`);
      }
      if (L.envelope.x < -0.5 || L.envelope.x + L.envelope.w > this.vw + 0.5) overlaps.push('envelope~viewport');
    }
    return {
      screen: this.screen,
      vw: this.vw,
      vh: this.vh,
      scale: this.scale,
      level: g.level ? { key: g.level.key, tubes: g.state.size, capacity: g.level.capacity, flags: g.level.flags } : null,
      layout: L ? { D: L.D, tubeW: L.tubeW, tubeH: L.tubeH, gap: L.gap, pitch: L.pitch, compact: L.compact, minHit: Math.min(...L.tubes.map((t) => t.hit.w)), rows: L.rows, envelope: L.envelope } : null,
      overlaps,
      tubesRect,
      errors: this.errors,
      failedImages: this.assets.failed,
      timeline: g.timeline,
      haptics: this.haptic.log.slice(-10),
      frameMs: this.renderer.frameMs,
      maxFrameMs: this.renderer.maxFrameMs,
      pools: { confetti: g.particles.confetti.activeCount(), sparkle: g.particles.sparkle.activeCount(), flyStars: g.flyStars.activeCount() },
      save: this.save,
      lastInterstitial: this.lastInterstitial,
      ads: this.ads.log,
      catalog: SHOP_CATALOG.length,
    };
  }

  /** QA: solver-driven taps until the board is won */
  qaWinNow(): void {
    M.qaWin(this);
  }

  selectEffect(effect: FullTubeEffectId): void {
    this.save.skins.effect = effect;
    this.store.save();
    this.applySettings();
  }

  weekKey(): string {
    return weekKey(this.now());
  }

  geometryRef() {
    return GEOMETRY;
  }
}

const HAND_SVG = `<svg viewBox="0 0 64 64" width="56" height="56"><defs><linearGradient id="hg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff"/><stop offset="1" stop-color="#ffd9b8"/></linearGradient></defs><circle cx="20" cy="10" r="9" fill="none" stroke="#fff" stroke-width="3" opacity=".8"/><path d="M17 10c0-3 5-3 5 0v18l3-2c0-3 5-3 5 0v2c0-3 5-3 5 0v2c0-3 5-3 5 0v12c0 9-6 16-14 16h-2c-6 0-10-4-12-9l-6-12c-1-3 3-5 5-3l6 6z" fill="url(#hg)" stroke="#4e2e00" stroke-width="2.2" stroke-linejoin="round"/></svg>`;
