import {
  THEME_BACKGROUNDS,
  TIMING,
} from '../core/constants';
import { AdditionalModeFlags, GameMode, SaveData } from '../core/types';
import { AudioSystem } from '../systems/audioSystem';
import { GameController, LevelWinSummary } from '../systems/gameController';
import { HapticSystem } from '../systems/hapticSystem';
import { LeaderboardSystem } from '../systems/leaderboardSystem';
import { MonetizationSystem } from '../systems/monetizationSystem';
import { NoMoveSnapshot } from '../systems/noMoveSystem';
import { ProgressionSystem } from '../systems/progressionSystem';
import { claimSessionOnce, setUserSetting } from '../systems/saveStorage';
import { ICONS } from './icons';
import { ModalContext, ModalKind, renderModal } from './modals';

export type AppScreen = 'home' | 'game';

export class UIManager {
  public screen: AppScreen = 'home';
  public settingsDropdownOpen = false;
  public activeModal: ModalKind | null = null;
  private lastButtonClickMs = 0;

  private appEl: HTMLElement;
  private bgImgEl: HTMLImageElement;
  private bgScrimEl: HTMLElement;
  private uiLayer: HTMLElement;
  private modalLayer: HTMLElement;
  private toastLayer: HTMLElement;

  private save: SaveData;
  private controller: GameController;
  private progression: ProgressionSystem;
  private leaderboard: LeaderboardSystem;
  private monetization: MonetizationSystem;
  private audio: AudioSystem;
  private haptics: HapticSystem;
  private onPersist: () => void;

  private noMoveSnap: NoMoveSnapshot = {
    isDeadlock: false,
    reason: 'none',
    strategy: null,
    recommendedProp: 'addTube',
    invalidTapCount: 0,
    breathStrong: false,
  };

  constructor(deps: {
    save: SaveData;
    controller: GameController;
    progression: ProgressionSystem;
    leaderboard: LeaderboardSystem;
    monetization: MonetizationSystem;
    audio: AudioSystem;
    haptics: HapticSystem;
    onPersist: () => void;
  }) {
    this.save = deps.save;
    this.controller = deps.controller;
    this.progression = deps.progression;
    this.leaderboard = deps.leaderboard;
    this.monetization = deps.monetization;
    this.audio = deps.audio;
    this.haptics = deps.haptics;
    this.onPersist = deps.onPersist;

    this.appEl = document.getElementById('app')!;
    this.bgImgEl = document.getElementById('bg-image') as HTMLImageElement;
    this.bgScrimEl = document.getElementById('bg-top-scrim')!;
    this.uiLayer = document.getElementById('ui-layer')!;
    this.modalLayer = document.getElementById('modal-layer')!;
    this.toastLayer = document.getElementById('toast-layer')!;

    this.monetization.setCallbacks({
      onAdStart: (kind, placement, durationMs) => {
        this.controller.isPaused = true;
        this.audio.setAdMuted(true);
        this.openModal('ad_mock', { kind, placement, durationMs });
      },
      onAdEnd: () => {
        this.audio.setAdMuted(false);
        this.controller.isPaused = false;
        if (this.activeModal === 'ad_mock') {
          this.closeModal();
        }
      },
    });
  }

  public applyTheme(): void {
    const theme =
      THEME_BACKGROUNDS.find((t) => t.id === this.save.selectedThemeBg) ??
      THEME_BACKGROUNDS[0];
    this.appEl.setAttribute('data-polarity', theme.polarity);
    if (this.bgImgEl.getAttribute('src') !== theme.image) {
      this.bgImgEl.src = theme.image;
    }
    this.bgScrimEl.classList.toggle('active', theme.needsTopScrim);
    this.audio.configure(this.save.settings.soundEnabled, this.save.settings.bgmEnabled);
    this.haptics.setEnabled(this.save.settings.vibrationEnabled);
  }

  private throttled(fn: () => void): void {
    const now = performance.now();
    if (now - this.lastButtonClickMs < TIMING.BUTTON_THROTTLE_MS) return;
    this.lastButtonClickMs = now;
    this.audio.unlock();
    this.audio.playSfx('btnclk', { volume: 0.72 });
    fn();
  }

  public showToast(msg: string): void {
    const el = document.createElement('div');
    el.className = 'toast-pill';
    el.textContent = msg;
    this.toastLayer.appendChild(el);
    window.setTimeout(() => {
      el.remove();
    }, 2400);
  }

  public onNoMoveChange(snap: NoMoveSnapshot): void {
    this.noMoveSnap = snap;
    if (snap.strategy === 'FullScreen' && this.screen === 'game' && !this.activeModal) {
      this.openModal('nomove');
    }
    this.render();
  }

  public onHudStarArrive(): void {
    const pill = this.uiLayer.querySelector('.star-hud-pill');
    if (pill) {
      pill.classList.remove('pop');
      void (pill as HTMLElement).offsetWidth;
      pill.classList.add('pop');
      window.setTimeout(() => pill.classList.remove('pop'), 130);
    }
  }

  public enterGame(
    levelId: number,
    opts?: Parameters<GameController['startMainlineLevel']>[1]
  ): void {
    this.screen = 'game';
    this.settingsDropdownOpen = false;
    this.closeModal();
    this.controller.startMainlineLevel(levelId, opts);
    this.controller.recomputeLayout(
      window.innerWidth,
      window.innerHeight,
      this.monetization.isBannerVisible(this.save)
    );
    this.render();
  }

  public resumeSavedGame(): boolean {
    if (!this.save.activeLevel) return false;
    const snap = this.save.activeLevel;
    this.screen = 'game';
    this.settingsDropdownOpen = false;
    this.closeModal();
    this.controller.startLevel(
      {
        levelId: snap.levelId,
        mode: snap.mode,
        capacity: snap.capacity,
        colorCount: 4,
        emptyTubes: 2,
        flags: snap.flags,
        isHard: snap.levelId >= 10 && snap.levelId % 10 === 0,
        seed: 0,
        dailyDateKey: snap.dailyDateKey,
        cookieColorId: snap.cookieColorId,
        initialTubes: snap.tubes,
        optimalSteps: 10,
      },
      snap
    );
    this.controller.recomputeLayout(
      window.innerWidth,
      window.innerHeight,
      this.monetization.isBannerVisible(this.save)
    );
    this.render();
    return true;
  }

  public goHome(): void {
    this.screen = 'home';
    this.settingsDropdownOpen = false;
    this.closeModal();
    this.controller.noMove.clear();
    this.render();
  }

  public handleLevelWin(summary: LevelWinSummary): void {
    // Idempotency lock (dev_spec 4.1) prevents duplicate reward claims on reload / double click
    if (claimSessionOnce(this.save, summary.levelSessionId)) {
      this.save.totalWins++;
      this.save.winsSinceLastInterstitial++;
      this.save.coins += summary.coinsEarned;

      if (summary.mode === GameMode.DailyChallenge && summary.dailyDateKey) {
        this.progression.recordDailyChallengeWin(this.save, summary.dailyDateKey);
      } else if (summary.mode === GameMode.Normal) {
        this.save.currentLevel = Math.max(this.save.currentLevel, summary.levelId + 1);
      }

      this.progression.advanceWinningStreak(this.save);
      this.progression.recordDailyCheckIn(this.save);
      this.progression.advanceLevelCoinsChest(this.save);
      this.progression.syncLevelUnlockedSkins(this.save);
      this.leaderboard.recordLevelWin(this.save, summary.starsEarned);
      this.onPersist();
    }

    this.monetization.beginResultFlowBannerSuppression();
    this.render();
    this.openModal('victory', summary);
  }

  public openModal(kind: ModalKind, payload?: unknown): void {
    this.activeModal = kind;
    this.settingsDropdownOpen = false;
    if (kind !== 'victory' && kind !== 'ad_mock') {
      this.controller.isPaused = true;
    }
    const ctx: ModalContext = {
      modalLayer: this.modalLayer,
      save: this.save,
      controller: this.controller,
      progression: this.progression,
      leaderboard: this.leaderboard,
      monetization: this.monetization,
      playClick: () => {
        this.audio.unlock();
        this.audio.playSfx('btnclk', { volume: 0.72 });
      },
      onSaveAndRefresh: () => {
        this.applyTheme();
        this.onPersist();
        this.controller.recomputeLayout(
          window.innerWidth,
          window.innerHeight,
          this.monetization.isBannerVisible(this.save)
        );
        this.render();
      },
      onClose: () => this.closeModal(),
      onToast: (m) => this.showToast(m),
      onPlayLevel: (lv, opts) => this.enterGame(lv, opts),
      onNextLevel: async (summary) => {
        this.monetization.endResultFlowBannerSuppression();
        this.closeModal();
        // Evaluate show_beforenext Interstitial gate (IadsConfigV2)
        await this.monetization.tryShowInterstitial(this.save, 'show_beforenext');
        this.onPersist();
        if (summary.mode === GameMode.DailyChallenge) {
          this.goHome();
          this.openModal('daily');
        } else {
          const nextLv = summary.mode === GameMode.Normal ? this.save.currentLevel : summary.levelId + 1;
          this.enterGame(nextLv, { mode: summary.mode });
        }
      },
      onRestartConfirmed: () => {
        void this.performRestart(true);
      },
      onDoubleCoinsAd: async (baseCoins, btn) => {
        btn.disabled = true;
        const res = await this.monetization.showRewardedVideo(this.save, 'coins_double');
        if (res.granted) {
          this.save.coins += baseCoins;
          this.audio.playSfx('collect_coin', { volume: 0.9 });
          this.showToast(`Claimed +${baseCoins} Bonus Coins!`);
          this.onPersist();
          btn.textContent = '2× Coins Claimed ✓';
        } else {
          btn.disabled = false;
          this.showToast('Ad unavailable or closed early. No reward granted.');
        }
      },
      onThemeAdUnlock: async (category, id) => {
        const res = await this.monetization.showRewardedVideo(this.save, 'skin_unlock');
        if (res.granted) {
          this.progression.grantSkin(this.save, category, id);
          this.applyTheme();
          this.onPersist();
          this.showToast('Skin Unlocked & Equipped!');
          this.openModal('shop', category);
        } else {
          this.showToast('Ad closed early — skin not unlocked.');
          this.openModal('shop', category);
        }
      },
      onStreakRestoreAd: async () => {
        const res = await this.monetization.showRewardedVideo(this.save, 'streak_restore');
        if (res.granted) {
          this.progression.restoreDailyStreakViaAd(this.save);
          this.onPersist();
          this.showToast('Daily Streak Restored!');
        } else {
          this.showToast('Ad unavailable — streak not restored.');
        }
        this.openModal('streak');
      },
      onWheelSpinAd: async (onGranted) => {
        const res = await this.monetization.showRewardedVideo(this.save, 'wheel_spin');
        if (res.granted) {
          this.openModal('wheel');
          onGranted();
        } else {
          this.showToast('Ad closed early — spin cancelled.');
          this.openModal('wheel');
        }
      },
      onDailyBackfillAd: async (dateKey) => {
        const res = await this.monetization.showRewardedVideo(this.save, 'daily_backfill');
        if (res.granted) {
          const day = parseInt(dateKey.split('-')[2] ?? '1', 10) || 1;
          this.enterGame(day, { mode: GameMode.DailyChallenge, dailyDateKey: dateKey });
        } else {
          this.showToast('Ad closed early — backfill cancelled.');
          this.openModal('daily');
        }
      },
      onOpenModal: (nextKind, nextPayload) => this.openModal(nextKind, nextPayload),
    };

    renderModal(kind, ctx, payload);
  }

  public closeModal(): void {
    this.activeModal = null;
    this.modalLayer.innerHTML = '';
    this.modalLayer.classList.remove('has-modal');
    this.controller.isPaused = false;
  }

  private async performRestart(skipWarn = false): Promise<void> {
    if (
      !skipWarn &&
      this.progression.shouldWarnRestartForStreak(this.save, this.controller.startedSteps)
    ) {
      this.openModal('restart_warn');
      return;
    }

    const cfg = this.controller.levelConfig;
    if (!cfg) return;

    // Track Difficulty Assist replay count on mainline
    if (cfg.mode === GameMode.Normal) {
      const assist = this.progression.recordReplayForDifficultyAssist(
        this.save,
        cfg.levelId,
        this.controller.startedSteps
      );
      if (assist.offerFreeTube) {
        this.progression.markDifficultyAssistTriggered(this.save);
        this.showToast('Difficulty Assist: Free extra tube added for this retry!');
        this.save.difficultyAssist.inheritedExtraTubes = 1;
      }
    }

    await this.monetization.tryShowInterstitial(this.save, 'game_replay');
    this.onPersist();

    this.controller.startLevel(cfg);
    if (this.save.difficultyAssist.inheritedExtraTubes > 0 && cfg.mode === GameMode.Normal) {
      this.controller.executeAddTube(false);
    }
    this.render();
  }

  public render(): void {
    this.applyTheme();
    this.uiLayer.innerHTML = '';

    if (this.screen === 'home') {
      this.renderHomeView();
    } else {
      this.renderGameView();
    }

    // Bottom Banner isolation strip (dev_spec 4.2: shown after Lv1 win, hidden in ResultFlow or RemoveAds)
    if (this.monetization.isBannerVisible(this.save)) {
      const banner = document.createElement('div');
      banner.className = 'banner-strip';
      banner.dataset.testid = 'banner-ad-strip';
      banner.innerHTML = `<span class="banner-tag">AD</span><span>Color Ball Sort · Zen Puzzle Experience</span>`;
      this.uiLayer.appendChild(banner);
    }
  }

  /* ==================== HOME VIEW (MainView) ==================== */
  private renderHomeView(): void {
    const topBar = document.createElement('div');
    topBar.className = 'top-bar';

    const leftGrp = document.createElement('div');
    leftGrp.className = 'top-bar-group';

    const shopBtn = document.createElement('button');
    shopBtn.type = 'button';
    shopBtn.className = 'icon-btn';
    shopBtn.dataset.testid = 'btn-home-shop';
    shopBtn.setAttribute('aria-label', 'Theme Store');
    shopBtn.innerHTML = ICONS.shop;
    shopBtn.onclick = () => this.throttled(() => this.openModal('shop', 'bg'));
    leftGrp.appendChild(shopBtn);

    const qaBtn = document.createElement('button');
    qaBtn.type = 'button';
    qaBtn.className = 'icon-btn';
    qaBtn.dataset.testid = 'btn-qa-drawer';
    qaBtn.setAttribute('aria-label', 'QA Drawer');
    qaBtn.innerHTML = ICONS.qa;
    qaBtn.onclick = () => this.throttled(() => this.openModal('qa'));
    leftGrp.appendChild(qaBtn);

    const rightGrp = document.createElement('div');
    rightGrp.className = 'top-bar-group';

    const coinPill = document.createElement('div');
    coinPill.className = 'hud-pill';
    coinPill.dataset.testid = 'hud-coins';
    coinPill.innerHTML = `${ICONS.coin}<span>${this.save.coins}</span>`;
    rightGrp.appendChild(coinPill);

    const setBtn = document.createElement('button');
    setBtn.type = 'button';
    setBtn.className = 'icon-btn';
    setBtn.dataset.testid = 'btn-home-settings';
    setBtn.setAttribute('aria-label', 'Settings');
    setBtn.innerHTML = ICONS.settings;
    setBtn.onclick = () => this.throttled(() => this.openModal('settings'));
    rightGrp.appendChild(setBtn);

    topBar.append(leftGrp, rightGrp);
    this.uiLayer.appendChild(topBar);

    const shell = document.createElement('div');
    shell.className = 'home-shell';
    const center = document.createElement('div');
    center.className = 'home-center';

    // Logo emblem (original generated art!)
    const logoCard = document.createElement('div');
    logoCard.className = 'home-logo-card';
    logoCard.innerHTML = `
      <img class="home-logo-img" src="./assets/images/emblem_logo_tubes.webp" alt="Color Ball Sort" />
      <h1 class="home-brand-title">COLOR BALL SORT</h1>
    `;
    center.appendChild(logoCard);

    // Retention feature grid (Daily Leaderboard, Weekly League, 7-Day Streak, Fortune Wheel)
    const grid = document.createElement('div');
    grid.className = 'home-grid';
    const dRank = this.leaderboard.getDailyRanking(this.save);
    const wRank = this.leaderboard.getWeeklyRanking(this.save);

    const cards = [
      {
        id: 'btn-open-dlb',
        icon: ICONS.trophy,
        title: 'Daily Rank',
        sub: `#${dRank.playerRank} · ${this.save.leaderboard.dailyScore}★`,
        onClick: () => this.openModal('leaderboard', 'daily'),
      },
      {
        id: 'btn-open-wlb',
        icon: ICONS.trophy,
        title: `${wRank.tier.replace('_1', '')} League`,
        sub: `#${wRank.playerRank} · ${this.save.leaderboard.weeklyScore} Wins`,
        onClick: () => this.openModal('leaderboard', 'weekly'),
      },
      {
        id: 'btn-open-streak',
        icon: ICONS.flame,
        title: '7-Day Streak',
        sub: this.save.dailyStreak.canRestore
          ? 'Restore Available!'
          : `Day ${this.save.dailyStreak.currentStreak}/7`,
        onClick: () => this.openModal('streak'),
      },
      {
        id: 'btn-open-wheel',
        icon: ICONS.wheel,
        title: 'Fortune Wheel',
        sub: `${Math.max(0, 4 - this.save.fortuneWheelSpinsToday)} Spins Left`,
        onClick: () => this.openModal('wheel'),
      },
    ];

    for (const c of cards) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'home-feature-card';
      btn.dataset.testid = c.id;
      btn.innerHTML = `<div>${c.icon}</div><div><div class="fc-title">${c.title}</div><div class="fc-sub">${c.sub}</div></div>`;
      btn.onclick = () => this.throttled(c.onClick);
      grid.appendChild(btn);
    }
    center.appendChild(grid);

    // Single focal Green Primary CTA (design_spec 2.1)
    const playBtn = document.createElement('button');
    playBtn.type = 'button';
    playBtn.className = 'btn-3d btn-primary home-cta-play';
    playBtn.dataset.testid = 'btn-home-play';
    playBtn.textContent = `▶  LEVEL ${this.save.currentLevel}`;
    playBtn.onclick = () =>
      this.throttled(() => {
        if (this.save.activeLevel && this.save.activeLevel.levelId === this.save.currentLevel) {
          this.resumeSavedGame();
        } else {
          this.enterGame(this.save.currentLevel);
        }
      });
    center.appendChild(playBtn);

    // Secondary Purple Daily Challenge CTA
    const dailyBtn = document.createElement('button');
    dailyBtn.type = 'button';
    dailyBtn.className = 'btn-3d btn-secondary home-cta-daily';
    dailyBtn.dataset.testid = 'btn-home-daily';
    dailyBtn.innerHTML = `${ICONS.calendar}<span>DAILY CHALLENGE</span>`;
    dailyBtn.onclick = () => this.throttled(() => this.openModal('daily'));
    center.appendChild(dailyBtn);

    shell.appendChild(center);
    this.uiLayer.appendChild(shell);
  }

  /* ==================== IN-GAME VIEW (GameView) ==================== */
  private renderGameView(): void {
    const cfg = this.controller.levelConfig;
    const layout = this.controller.layout;

    // 1. Top Bar
    const topBar = document.createElement('div');
    topBar.className = 'top-bar';

    const leftGrp = document.createElement('div');
    leftGrp.className = 'top-bar-group';

    const resetBtn = document.createElement('button');
    resetBtn.type = 'button';
    resetBtn.className = 'icon-btn';
    resetBtn.dataset.testid = 'btn-reset';
    resetBtn.setAttribute('aria-label', 'Restart Level');
    resetBtn.innerHTML = ICONS.reset;
    resetBtn.onclick = () => this.throttled(() => void this.performRestart(false));
    leftGrp.appendChild(resetBtn);

    const qaBtn = document.createElement('button');
    qaBtn.type = 'button';
    qaBtn.className = 'icon-btn';
    qaBtn.dataset.testid = 'btn-qa-drawer';
    qaBtn.setAttribute('aria-label', 'QA Drawer');
    qaBtn.innerHTML = ICONS.qa;
    qaBtn.onclick = () => this.throttled(() => this.openModal('qa'));
    leftGrp.appendChild(qaBtn);

    // Center Level Header
    const header = document.createElement('div');
    header.className = 'level-header';
    const titleStr =
      cfg?.mode === GameMode.DailyChallenge
        ? `DAILY ${cfg.dailyDateKey?.slice(5) ?? ''}`
        : cfg?.mode === GameMode.Specified
        ? `TALL ${cfg.capacity}-BALL`
        : `LEVEL ${cfg?.levelId ?? this.save.currentLevel}`;

    const variants: string[] = [];
    if (cfg) {
      if (cfg.flags & AdditionalModeFlags.Question) variants.push('?');
      if (cfg.flags & AdditionalModeFlags.Curtain) variants.push('Curtain');
      if (cfg.flags & AdditionalModeFlags.Frozen) variants.push('Ice');
      if (cfg.flags & AdditionalModeFlags.Vine) variants.push('Vine');
      if (cfg.flags & AdditionalModeFlags.LimitOut) variants.push('Limit');
      if (cfg.flags & AdditionalModeFlags.Magnet) variants.push('Magnet');
      if (cfg.flags & AdditionalModeFlags.Cookie) variants.push('Cookie');
    }

    header.innerHTML = `
      <div class="level-title" data-testid="game-level-title">
        <span>${titleStr}</span>
        ${cfg?.isHard ? '<span class="hard-badge">HARD</span>' : ''}
      </div>
      <div class="level-subtitle">
        <span>Moves: ${this.controller.startedSteps}</span>
        ${variants.map((v) => `<span class="variant-chip">${v}</span>`).join('')}
      </div>
    `;

    // Right group: Theme quick + Settings pull-down
    const rightGrp = document.createElement('div');
    rightGrp.className = 'top-bar-group';

    const setBtn = document.createElement('button');
    setBtn.type = 'button';
    setBtn.className = 'icon-btn';
    setBtn.dataset.testid = 'btn-game-settings';
    setBtn.setAttribute('aria-label', 'Game Menu');
    setBtn.innerHTML = ICONS.settings;
    setBtn.onclick = () =>
      this.throttled(() => {
        this.settingsDropdownOpen = !this.settingsDropdownOpen;
        this.render();
      });
    rightGrp.appendChild(setBtn);

    topBar.append(leftGrp, header, rightGrp);
    this.uiLayer.appendChild(topBar);

    // 2. Right Top Star HUD Pill (FullTubeScoreTarget)
    const starPill = document.createElement('div');
    starPill.className = 'star-hud-pill';
    starPill.dataset.testid = 'hud-stars';
    starPill.innerHTML = `${ICONS.star}<span>${this.controller.feedback.getTotalStars()}</span>`;
    this.uiLayer.appendChild(starPill);

    // 3. Left Wing Skip Button (suppressed if winning streak active per design_spec 4.4(4))
    if (
      cfg &&
      cfg.mode === GameMode.Normal &&
      cfg.levelId >= 2 &&
      this.save.winningStreak.progress === 0
    ) {
      const skipBtn = document.createElement('button');
      skipBtn.type = 'button';
      skipBtn.className = 'btn-3d btn-amber skip-side-btn';
      skipBtn.dataset.testid = 'btn-skip-level';
      skipBtn.innerHTML = `${ICONS.skip}<span>Skip</span>`;
      skipBtn.onclick = () =>
        this.throttled(async () => {
          const res = await this.monetization.showRewardedVideo(this.save, 'skip_level');
          if (res.granted) {
            this.save.currentLevel = Math.max(this.save.currentLevel, cfg.levelId + 1);
            this.onPersist();
            this.showToast(`Skipped to Level ${this.save.currentLevel}!`);
            this.enterGame(this.save.currentLevel);
          } else {
            this.showToast('Ad closed early — level not skipped.');
          }
        });
      this.uiLayer.appendChild(skipBtn);
    }

    // 4. Shuffle Selection Top Banner
    if (this.controller.shuffleSelectionMode) {
      const sb = document.createElement('div');
      sb.className = 'shuffle-banner';
      sb.innerHTML = `<span>Tap a highlighted tube to shuffle</span>`;
      const cancelB = document.createElement('button');
      cancelB.type = 'button';
      cancelB.className = 'modal-close';
      cancelB.style.width = '24px';
      cancelB.style.height = '24px';
      cancelB.style.fontSize = '14px';
      cancelB.textContent = '×';
      cancelB.onclick = () => this.throttled(() => this.controller.cancelShuffleSelection());
      sb.appendChild(cancelB);
      this.uiLayer.appendChild(sb);
    }

    // 5. Settings Pull-down Drawer (GameView)
    if (this.settingsDropdownOpen) {
      const dd = document.createElement('div');
      dd.className = 'settings-dropdown';
      dd.dataset.testid = 'game-settings-dropdown';

      const makeRow = (label: string, testId: string, rightText: string, onClick: () => void) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'dropdown-row';
        b.dataset.testid = testId;
        b.innerHTML = `<span>${label}</span><span style="color:#F9CA09">${rightText}</span>`;
        b.onclick = () => this.throttled(onClick);
        dd.appendChild(b);
      };

      makeRow('Home', 'dd-home', '↩', () => this.goHome());
      makeRow('Sound', 'dd-sound', this.save.settings.soundEnabled ? 'ON' : 'OFF', () => {
        setUserSetting(this.save, 'soundEnabled', !this.save.settings.soundEnabled);
        this.applyTheme();
        this.onPersist();
        this.render();
      });
      makeRow('Piano BGM', 'dd-bgm', this.save.settings.bgmEnabled ? 'ON' : 'OFF', () => {
        setUserSetting(this.save, 'bgmEnabled', !this.save.settings.bgmEnabled);
        this.applyTheme();
        this.onPersist();
        this.render();
      });
      makeRow('Vibration', 'dd-vibe', this.save.settings.vibrationEnabled ? 'ON' : 'OFF', () => {
        setUserSetting(this.save, 'vibrationEnabled', !this.save.settings.vibrationEnabled);
        this.applyTheme();
        this.onPersist();
        this.render();
      });
      makeRow('Colorblind', 'dd-glyphs', this.save.settings.colorblindGlyphs ? 'ON' : 'OFF', () => {
        setUserSetting(this.save, 'colorblindGlyphs', !this.save.settings.colorblindGlyphs);
        this.onPersist();
        this.render();
      });
      makeRow('Theme Studio', 'dd-shop', '🎨', () => this.openModal('shop', 'bg'));
      makeRow('All Settings', 'dd-all-settings', '⚙', () => this.openModal('settings'));

      this.uiLayer.appendChild(dd);
    }

    // 6. Bottom 3-Prop Toolbar (Undo, Shuffle, Add Tube) positioned strictly above bottom reserve
    const toolbar = document.createElement('div');
    toolbar.className = 'bottom-toolbar';
    toolbar.dataset.testid = 'bottom-toolbar';
    toolbar.style.bottom = `${Math.max(12, layout.bottomReserveHeight)}px`;

    const nm = this.noMoveSnap;

    // Prop 1: Undo
    const undoWrap = this.buildPropButton({
      testId: 'btn-prop-undo',
      icon: ICONS.undo,
      label: 'Undo',
      badge: this.controller.undoRemaining > 0 ? String(this.controller.undoRemaining) : 'AD',
      isAd: this.controller.undoRemaining <= 0,
      disabled: !this.controller.canUndo(),
      highlight: nm.isDeadlock && nm.recommendedProp === 'undo' ? (nm.breathStrong ? 'strong' : 'weak') : null,
      tipText: nm.strategy === 'Tip' && nm.recommendedProp === 'undo' ? 'No moves left — try Undo!' : null,
      onClick: async () => {
        if (this.controller.needsAdForUndo()) {
          const res = await this.monetization.showRewardedVideo(this.save, 'undo_refill');
          if (res.granted) {
            this.controller.refillUndoFromAd();
            this.controller.executeUndo();
          } else {
            this.showToast('Ad closed early — undo not refilled.');
          }
        } else {
          this.controller.executeUndo();
        }
      },
    });

    // Prop 2: Shuffle
    const shuffleEligible = this.controller.getEligibleShuffleTubes().length > 0;
    const shuffleWrap = this.buildPropButton({
      testId: 'btn-prop-shuffle',
      icon: ICONS.shuffle,
      label: 'Shuffle',
      badge: this.save.shuffleStock > 0 ? String(this.save.shuffleStock) : 'AD',
      isAd: this.save.shuffleStock <= 0,
      disabled: !shuffleEligible || this.controller.globalInputLocked,
      highlight: nm.isDeadlock && nm.recommendedProp === 'shuffle' ? (nm.breathStrong ? 'strong' : 'weak') : null,
      tipText: nm.strategy === 'Tip' && nm.recommendedProp === 'shuffle' ? 'Stuck? Try Shuffle!' : null,
      onClick: async () => {
        if (!shuffleEligible) {
          this.showToast('No tubes can be shuffled right now.');
          return;
        }
        if (this.save.shuffleStock <= 0) {
          const res = await this.monetization.showRewardedVideo(this.save, 'shuffle');
          if (res.granted) {
            this.save.shuffleStock++;
            this.onPersist();
            this.controller.enterShuffleSelection();
          } else {
            this.showToast('Ad closed early — shuffle cancelled.');
          }
        } else {
          this.controller.enterShuffleSelection();
        }
      },
    });

    // Prop 3: Add Tube
    const canAdd = this.controller.canAddMoreTube();
    const addWrap = this.buildPropButton({
      testId: 'btn-prop-addtube',
      icon: ICONS.addTube,
      label: '+Tube',
      badge: this.save.addTubeStock > 0 ? String(this.save.addTubeStock) : 'AD',
      isAd: this.save.addTubeStock <= 0,
      disabled: !canAdd || this.controller.globalInputLocked,
      highlight: nm.isDeadlock && nm.recommendedProp === 'addTube' ? (nm.breathStrong ? 'strong' : 'weak') : null,
      tipText: nm.strategy === 'Tip' && nm.recommendedProp === 'addTube' ? 'No moves left — add a tube!' : null,
      onClick: async () => {
        if (!canAdd) {
          this.showToast('Extra tube limit reached for this level!');
          return;
        }
        if (this.save.addTubeStock <= 0) {
          const res = await this.monetization.showRewardedVideo(this.save, 'add_tube');
          if (res.granted) {
            this.controller.executeAddTube(false);
          } else {
            this.showToast('Ad closed early — tube not added.');
          }
        } else {
          this.controller.executeAddTube(true);
        }
      },
    });

    toolbar.append(undoWrap, shuffleWrap, addWrap);
    this.uiLayer.appendChild(toolbar);
  }

  private buildPropButton(cfg: {
    testId: string;
    icon: string;
    label: string;
    badge: string;
    isAd: boolean;
    disabled: boolean;
    highlight: 'weak' | 'strong' | null;
    tipText: string | null;
    onClick: () => void | Promise<void>;
  }): HTMLElement {
    const wrap = document.createElement('div');
    wrap.className = 'prop-btn-wrap';

    if (cfg.tipText) {
      const tip = document.createElement('div');
      tip.className = 'nomove-tip-bubble';
      tip.dataset.testid = 'nomove-tip';
      tip.textContent = cfg.tipText;
      tip.onclick = () => this.throttled(() => void cfg.onClick());
      wrap.appendChild(tip);
    }

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `btn-3d btn-secondary prop-btn ${cfg.disabled ? 'is-disabled' : ''} ${
      cfg.highlight === 'strong'
        ? 'highlight-strong'
        : cfg.highlight === 'weak'
        ? 'highlight-weak'
        : ''
    }`;
    btn.dataset.testid = cfg.testId;
    btn.setAttribute('aria-label', cfg.label);
    btn.innerHTML = `${cfg.icon}<span>${cfg.label}</span>`;
    btn.onclick = () => this.throttled(() => void cfg.onClick());
    wrap.appendChild(btn);

    const badge = document.createElement('span');
    badge.className = `prop-badge ${cfg.isAd ? 'is-ad' : ''}`;
    badge.textContent = cfg.badge;
    wrap.appendChild(badge);

    return wrap;
  }
}
