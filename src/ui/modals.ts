import {
  BALL_SKINS,
  FORTUNE_COOKIE_QUOTES,
  FORTUNE_WHEEL_SLICES,
  FULL_EFFECTS,
  GAMEPLAY_LIMITS,
  THEME_BACKGROUNDS,
  TUBE_SKINS,
} from '../core/constants';
import {
  AdditionalModeFlags,
  FullTubeEffectId,
  GameMode,
  MockAdBehavior,
  SaveData,
} from '../core/types';
import { GameController, LevelWinSummary } from '../systems/gameController';
import { LeaderboardSystem } from '../systems/leaderboardSystem';
import { MonetizationSystem } from '../systems/monetizationSystem';
import { ProgressionSystem } from '../systems/progressionSystem';
import { getLocalDateKey, setUserSetting } from '../systems/saveStorage';
import { ICONS } from './icons';

export interface ModalContext {
  modalLayer: HTMLElement;
  save: SaveData;
  controller: GameController;
  progression: ProgressionSystem;
  leaderboard: LeaderboardSystem;
  monetization: MonetizationSystem;
  playClick: () => void;
  onSaveAndRefresh: () => void;
  onClose: () => void;
  onToast: (msg: string) => void;
  onPlayLevel: (levelId: number, opts?: Parameters<GameController['startMainlineLevel']>[1]) => void;
  onNextLevel: (summary: LevelWinSummary) => void;
  onRestartConfirmed: () => void;
  onDoubleCoinsAd: (baseCoins: number, btn: HTMLButtonElement) => void;
  onThemeAdUnlock: (category: 'bg' | 'tube' | 'ball', id: string) => void;
  onStreakRestoreAd: () => void;
  onWheelSpinAd: (onGranted: () => void) => void;
  onDailyBackfillAd: (dateKey: string) => void;
  onOpenModal: (kind: ModalKind, payload?: unknown) => void;
}

export type ModalKind =
  | 'victory'
  | 'shop'
  | 'daily'
  | 'streak'
  | 'leaderboard'
  | 'wheel'
  | 'settings'
  | 'restart_warn'
  | 'nomove'
  | 'cookie'
  | 'qa'
  | 'ad_mock';

export function renderModal(kind: ModalKind, ctx: ModalContext, payload?: unknown): void {
  const { modalLayer } = ctx;
  modalLayer.innerHTML = '';
  modalLayer.classList.add('has-modal');

  const scrimClass =
    kind === 'victory' || kind === 'cookie' || kind === 'wheel'
      ? 'scrim-celebration'
      : 'scrim-modal';

  const backdrop = document.createElement('div');
  backdrop.className = `modal-backdrop ${scrimClass}`;
  backdrop.dataset.modalKind = kind;

  // Prevent accidental backdrop close during 233ms opening animation (design_spec 2.3)
  const openedAt = performance.now();
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop && kind !== 'victory' && kind !== 'ad_mock') {
      if (performance.now() - openedAt >= 233) {
        ctx.onClose();
      }
    }
  });

  const card = document.createElement('div');
  card.className = 'modal-card';
  backdrop.appendChild(card);
  modalLayer.appendChild(backdrop);

  switch (kind) {
    case 'victory':
      buildVictoryModal(card, ctx, payload as LevelWinSummary);
      break;
    case 'shop':
      buildShopModal(card, ctx, (payload as 'bg' | 'tube' | 'ball' | 'effect') ?? 'bg');
      break;
    case 'daily':
      buildDailyChallengeModal(card, ctx);
      break;
    case 'streak':
      buildDailyStreakModal(card, ctx);
      break;
    case 'leaderboard':
      buildLeaderboardModal(card, ctx, (payload as 'daily' | 'weekly') ?? 'daily');
      break;
    case 'wheel':
      buildFortuneWheelModal(card, ctx);
      break;
    case 'settings':
      buildSettingsModal(card, ctx);
      break;
    case 'restart_warn':
      buildRestartWarnModal(card, ctx);
      break;
    case 'nomove':
      buildNoMoveModal(card, ctx);
      break;
    case 'cookie':
      buildFortuneCookieModal(card, ctx);
      break;
    case 'qa':
      buildQaDrawerModal(card, ctx);
      break;
    case 'ad_mock':
      buildMockAdModal(card, payload as { kind: string; placement: string; durationMs: number });
      break;
  }
}

function buildHeader(titleHtml: string, ctx: ModalContext, closable = true): HTMLElement {
  const header = document.createElement('div');
  header.className = 'modal-header';
  header.innerHTML = `<h2 class="modal-title">${titleHtml}</h2>`;
  if (closable) {
    const closeBtn = document.createElement('button');
    closeBtn.className = 'modal-close';
    closeBtn.type = 'button';
    closeBtn.setAttribute('aria-label', 'Close');
    closeBtn.textContent = '×';
    closeBtn.onclick = () => {
      ctx.playClick();
      ctx.onClose();
    };
    header.appendChild(closeBtn);
  }
  return header;
}

/* ==================== 1. VICTORY SETTLEMENT (SuccessV3) ==================== */
function buildVictoryModal(card: HTMLElement, ctx: ModalContext, summary: LevelWinSummary): void {
  card.appendChild(buildHeader(`${ICONS.trophy} LEVEL ${summary.levelId} CLEAR!`, ctx, false));

  const body = document.createElement('div');
  body.className = 'modal-body';
  body.style.alignItems = 'center';
  body.style.textAlign = 'center';

  const chestImg = document.createElement('img');
  chestImg.src = './assets/images/prop_crown_chest.png';
  chestImg.alt = 'Victory Trophy';
  chestImg.style.width = '92px';
  chestImg.style.height = '92px';
  chestImg.style.objectFit = 'contain';
  body.appendChild(chestImg);

  const stats = document.createElement('div');
  stats.style.display = 'flex';
  stats.style.gap = '12px';
  stats.style.justifyContent = 'center';
  stats.innerHTML = `
    <div class="hud-pill">${ICONS.coin} +<span id="victory-coin-roll">0</span></div>
    <div class="hud-pill">${ICONS.star} +${summary.starsEarned}</div>
    <div class="hud-pill">Moves: ${summary.moves}</div>
  `;
  body.appendChild(stats);

  // Bounded 600ms integer coin roll-up (vfx_spec 6)
  const coinSpan = stats.querySelector('#victory-coin-roll') as HTMLElement;
  const startT = performance.now();
  const roll = (now: number) => {
    const t = Math.min(1, (now - startT) / 600);
    const eased = 1 - Math.pow(2, -10 * t);
    coinSpan.textContent = String(Math.round(summary.coinsEarned * eased));
    if (t < 1) requestAnimationFrame(roll);
  };
  requestAnimationFrame(roll);

  // Winning Streak progress bar (0..3 -> Magnet reward)
  const ws = ctx.save.winningStreak;
  const streakBox = document.createElement('div');
  streakBox.style.width = '100%';
  streakBox.style.background = 'rgba(255,255,255,0.08)';
  streakBox.style.padding = '10px 12px';
  streakBox.style.borderRadius = '14px';
  streakBox.innerHTML = `
    <div style="font-weight:800;font-size:12px;margin-bottom:6px;display:flex;justify-content:space-between;">
      <span>${ICONS.flame} Winning Streak (${ws.progress}/${GAMEPLAY_LIMITS.WINNING_STREAK_MAX})</span>
      <span style="color:#F9CA09">${ws.magnetActiveForNext ? 'Magnet Ready Next!' : '3 Wins = Magnet!'}</span>
    </div>
    <div style="height:8px;border-radius:99px;background:rgba(0,0,0,0.35);overflow:hidden;">
      <div style="height:100%;width:${(ws.progress / GAMEPLAY_LIMITS.WINNING_STREAK_MAX) * 100}%;background:linear-gradient(90deg,#F9CA09,#33C25D);border-radius:99px;"></div>
    </div>
  `;
  body.appendChild(streakBox);

  // Level Coins Chest progress bar
  const lcProg = ctx.save.levelCoinProgress;
  const lcBox = document.createElement('div');
  lcBox.style.width = '100%';
  lcBox.style.fontSize = '12px';
  lcBox.style.opacity = '0.9';
  lcBox.textContent = `Coin Chest Progress: ${lcProg}/${GAMEPLAY_LIMITS.LEVEL_COINS_CHEST_STEP} wins`;
  body.appendChild(lcBox);

  card.appendChild(body);

  const footer = document.createElement('div');
  footer.className = 'modal-footer';

  const doubleBtn = document.createElement('button');
  doubleBtn.className = 'btn-3d btn-reward modal-btn-full';
  doubleBtn.type = 'button';
  doubleBtn.dataset.testid = 'btn-double-coins';
  doubleBtn.textContent = `AD · Claim 2× Coins (+${summary.coinsEarned})`;
  doubleBtn.onclick = () => {
    ctx.playClick();
    ctx.onDoubleCoinsAd(summary.coinsEarned, doubleBtn);
  };
  footer.appendChild(doubleBtn);

  const nextBtn = document.createElement('button');
  nextBtn.className = 'btn-3d btn-primary modal-btn-full';
  nextBtn.type = 'button';
  nextBtn.dataset.testid = 'btn-next-level';
  nextBtn.textContent =
    summary.mode === GameMode.DailyChallenge
      ? 'Back to Calendar'
      : `Next Level (${summary.levelId + 1})`;
  nextBtn.onclick = () => {
    ctx.playClick();
    nextBtn.disabled = true;
    ctx.onNextLevel(summary);
  };
  footer.appendChild(nextBtn);

  card.appendChild(footer);
}

/* ==================== 2. 4D THEME STORE ==================== */
function buildShopModal(
  card: HTMLElement,
  ctx: ModalContext,
  initialTab: 'bg' | 'tube' | 'ball' | 'effect'
): void {
  card.appendChild(buildHeader(`${ICONS.shop} Theme Studio`, ctx));
  const body = document.createElement('div');
  body.className = 'modal-body';

  const coinRow = document.createElement('div');
  coinRow.style.display = 'flex';
  coinRow.style.justifyContent = 'space-between';
  coinRow.style.alignItems = 'center';
  coinRow.innerHTML = `<span style="font-size:12px;opacity:0.85;">Mix & match 4 independent dimensions</span><div class="hud-pill">${ICONS.coin} ${ctx.save.coins}</div>`;
  body.appendChild(coinRow);

  const tabBar = document.createElement('div');
  tabBar.className = 'tab-bar';
  const tabs: Array<{ id: 'bg' | 'tube' | 'ball' | 'effect'; label: string }> = [
    { id: 'bg', label: 'Themes' },
    { id: 'tube', label: 'Tubes' },
    { id: 'ball', label: 'Balls' },
    { id: 'effect', label: 'Effects' },
  ];
  for (const t of tabs) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `tab-btn ${initialTab === t.id ? 'active' : ''}`;
    b.textContent = t.label;
    b.dataset.testid = `shop-tab-${t.id}`;
    b.onclick = () => {
      ctx.playClick();
      renderModal('shop', ctx, t.id);
    };
    tabBar.appendChild(b);
  }
  body.appendChild(tabBar);

  const grid = document.createElement('div');
  grid.className = 'shop-grid';

  if (initialTab === 'bg') {
    for (const bg of THEME_BACKGROUNDS) {
      const unlocked = ctx.save.unlockedThemeBgs.includes(bg.id);
      const selected = ctx.save.selectedThemeBg === bg.id;
      const item = document.createElement('button');
      item.type = 'button';
      item.className = `shop-item ${selected ? 'selected' : ''}`;
      item.dataset.testid = `shop-bg-${bg.id}`;
      item.innerHTML = `
        <img class="shop-thumb bg-thumb" src="${bg.image}" alt="${bg.name}" />
        <div class="shop-name">${bg.name}</div>
        <div class="shop-status ${selected ? 'equipped' : unlocked ? 'owned' : bg.unlockType === 'coins' ? 'coins' : 'ad'}">
          ${selected ? 'Equipped' : unlocked ? 'Select' : bg.unlockType === 'coins' ? `${bg.unlockValue} Coins` : bg.unlockType === 'level' ? `Lv ${bg.unlockValue}` : 'AD Unlock'}
        </div>
      `;
      item.onclick = () => {
        ctx.playClick();
        if (unlocked) {
          ctx.save.selectedThemeBg = bg.id;
          ctx.onSaveAndRefresh();
          renderModal('shop', ctx, 'bg');
        } else if (bg.unlockType === 'coins') {
          if (ctx.progression.unlockWithCoins(ctx.save, 'bg', bg.id, bg.unlockValue)) {
            ctx.onToast(`Unlocked ${bg.name}!`);
            ctx.onSaveAndRefresh();
            renderModal('shop', ctx, 'bg');
          } else {
            ctx.onToast('Not enough coins yet!');
          }
        } else if (bg.unlockType === 'ad') {
          ctx.onThemeAdUnlock('bg', bg.id);
        } else {
          ctx.onToast(`Reach Level ${bg.unlockValue} to unlock!`);
        }
      };
      grid.appendChild(item);
    }
  } else if (initialTab === 'tube') {
    for (const tube of TUBE_SKINS) {
      const unlocked = ctx.save.unlockedTubeSkins.includes(tube.id);
      const selected = ctx.save.selectedTubeSkin === tube.id;
      const item = document.createElement('button');
      item.type = 'button';
      item.className = `shop-item ${selected ? 'selected' : ''}`;
      item.innerHTML = `
        <img class="shop-thumb" src="${tube.image}" alt="${tube.name}" />
        <div class="shop-name">${tube.name}</div>
        <div class="shop-status ${selected ? 'equipped' : unlocked ? 'owned' : tube.unlockType === 'coins' ? 'coins' : 'ad'}">
          ${selected ? 'Equipped' : unlocked ? 'Select' : tube.unlockType === 'coins' ? `${tube.unlockValue} Coins` : tube.unlockType === 'level' ? `Lv ${tube.unlockValue}` : 'AD Unlock'}
        </div>
      `;
      item.onclick = () => {
        ctx.playClick();
        if (unlocked) {
          ctx.save.selectedTubeSkin = tube.id;
          ctx.onSaveAndRefresh();
          renderModal('shop', ctx, 'tube');
        } else if (tube.unlockType === 'coins') {
          if (ctx.progression.unlockWithCoins(ctx.save, 'tube', tube.id, tube.unlockValue)) {
            ctx.onSaveAndRefresh();
            renderModal('shop', ctx, 'tube');
          } else {
            ctx.onToast('Not enough coins yet!');
          }
        } else if (tube.unlockType === 'ad') {
          ctx.onThemeAdUnlock('tube', tube.id);
        } else {
          ctx.onToast(`Reach Level ${tube.unlockValue} to unlock!`);
        }
      };
      grid.appendChild(item);
    }
  } else if (initialTab === 'ball') {
    for (const ball of BALL_SKINS) {
      const unlocked = ctx.save.unlockedBallSkins.includes(ball.id);
      const selected = ctx.save.selectedBallSkin === ball.id;
      const item = document.createElement('button');
      item.type = 'button';
      item.className = `shop-item ${selected ? 'selected' : ''}`;
      item.innerHTML = `
        <img class="shop-thumb" src="${ball.image}" alt="${ball.name}" />
        <div class="shop-name">${ball.name}</div>
        <div class="shop-status ${selected ? 'equipped' : unlocked ? 'owned' : ball.unlockType === 'coins' ? 'coins' : 'ad'}">
          ${selected ? 'Equipped' : unlocked ? 'Select' : ball.unlockType === 'coins' ? `${ball.unlockValue} Coins` : 'AD Unlock'}
        </div>
      `;
      item.onclick = () => {
        ctx.playClick();
        if (unlocked) {
          ctx.save.selectedBallSkin = ball.id;
          ctx.onSaveAndRefresh();
          renderModal('shop', ctx, 'ball');
        } else if (ball.unlockType === 'coins') {
          if (ctx.progression.unlockWithCoins(ctx.save, 'ball', ball.id, ball.unlockValue)) {
            ctx.onSaveAndRefresh();
            renderModal('shop', ctx, 'ball');
          } else {
            ctx.onToast('Not enough coins yet!');
          }
        } else {
          ctx.onThemeAdUnlock('ball', ball.id);
        }
      };
      grid.appendChild(item);
    }
  } else {
    const imgMap: Record<FullTubeEffectId, string> = {
      [FullTubeEffectId.Stopper]: './assets/images/prop_cork_stopper.png',
      [FullTubeEffectId.Candle]: './assets/images/prop_birthday_candle.png',
      [FullTubeEffectId.None]: './assets/images/prop_crown_chest.png',
    };
    for (const fx of FULL_EFFECTS) {
      const selected = ctx.save.selectedFullEffect === fx.id;
      const item = document.createElement('button');
      item.type = 'button';
      item.className = `shop-item ${selected ? 'selected' : ''}`;
      item.dataset.testid = `shop-fx-${fx.id}`;
      item.innerHTML = `
        <img class="shop-thumb" src="${imgMap[fx.id]}" alt="${fx.name}" />
        <div class="shop-name">${fx.name}</div>
        <div class="shop-status ${selected ? 'equipped' : 'owned'}">
          ${selected ? 'Equipped' : 'Select'}
        </div>
      `;
      item.onclick = () => {
        ctx.playClick();
        ctx.progression.selectFullEffect(ctx.save, fx.id);
        ctx.onSaveAndRefresh();
        renderModal('shop', ctx, 'effect');
      };
      grid.appendChild(item);
    }
  }

  body.appendChild(grid);
  card.appendChild(body);
}

/* ==================== 3. DAILY CHALLENGE CALENDAR ==================== */
let calYear = new Date().getFullYear();
let calMonth = new Date().getMonth();

function buildDailyChallengeModal(card: HTMLElement, ctx: ModalContext): void {
  card.appendChild(buildHeader(`${ICONS.calendar} Daily Challenge`, ctx));
  const body = document.createElement('div');
  body.className = 'modal-body';

  const todayKey = getLocalDateKey();
  const monthNames = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  const doneCount = ctx.progression.getMonthCompletedCount(ctx.save, calYear, calMonth);
  const daysInMonth = new Date(calYear, calMonth + 1, 0).getDate();

  const nav = document.createElement('div');
  nav.style.display = 'flex';
  nav.style.justifyContent = 'space-between';
  nav.style.alignItems = 'center';
  nav.innerHTML = `
    <button type="button" class="icon-btn" id="cal-prev">◀</button>
    <div style="font-family:var(--font-display);font-weight:900;font-size:16px;">${monthNames[calMonth]} ${calYear}</div>
    <button type="button" class="icon-btn" id="cal-next">▶</button>
  `;
  body.appendChild(nav);

  (nav.querySelector('#cal-prev') as HTMLButtonElement).onclick = () => {
    ctx.playClick();
    calMonth--;
    if (calMonth < 0) { calMonth = 11; calYear--; }
    renderModal('daily', ctx);
  };
  (nav.querySelector('#cal-next') as HTMLButtonElement).onclick = () => {
    ctx.playClick();
    calMonth++;
    if (calMonth > 11) { calMonth = 0; calYear++; }
    renderModal('daily', ctx);
  };

  // Monthly trophy milestone bar (7 / 14 / 21 / All)
  const mile = document.createElement('div');
  mile.style.background = 'rgba(255,255,255,0.08)';
  mile.style.padding = '8px 12px';
  mile.style.borderRadius = '12px';
  mile.style.fontSize = '12px';
  mile.innerHTML = `
    <div style="display:flex;justify-content:space-between;font-weight:800;margin-bottom:5px;">
      <span>Monthly Crowns: ${doneCount}/${daysInMonth}</span>
      <span style="color:#F9CA09">7 · 14 · 21 · Full</span>
    </div>
    <div style="height:8px;border-radius:99px;background:rgba(0,0,0,0.35);overflow:hidden;">
      <div style="height:100%;width:${(doneCount / daysInMonth) * 100}%;background:#F9CA09;border-radius:99px;"></div>
    </div>
  `;
  body.appendChild(mile);

  const grid = document.createElement('div');
  grid.className = 'cal-grid';

  for (let d = 1; d <= daysInMonth; d++) {
    const key = `${calYear}-${String(calMonth + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const isDone = ctx.save.dailyCompletedDates.includes(key);
    const isToday = key === todayKey;
    const isFuture = key > todayKey;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `cal-day ${isDone ? 'done' : ''} ${isToday ? 'today' : ''} ${isFuture ? 'future' : ''}`;
    btn.disabled = isFuture;
    btn.innerHTML = `<span>${d}</span>${isDone ? '<span style="font-size:10px;color:#F9CA09">★</span>' : ''}`;
    btn.onclick = () => {
      ctx.playClick();
      if (isToday || isDone) {
        ctx.onClose();
        ctx.onPlayLevel(d, { mode: GameMode.DailyChallenge, dailyDateKey: key });
      } else {
        ctx.onDailyBackfillAd(key);
      }
    };
    grid.appendChild(btn);
  }
  body.appendChild(grid);
  card.appendChild(body);
}

/* ==================== 4. 7-DAY DAILY STREAK ==================== */
function buildDailyStreakModal(card: HTMLElement, ctx: ModalContext): void {
  ctx.progression.refreshDailyStreakStatus(ctx.save);
  const ds = ctx.save.dailyStreak;
  card.appendChild(buildHeader(`${ICONS.flame} 7-Day Daily Streak`, ctx));

  const body = document.createElement('div');
  body.className = 'modal-body';
  body.style.alignItems = 'center';

  const chest = document.createElement('img');
  chest.src = './assets/images/prop_crown_chest.png';
  chest.alt = '7-Day Chest';
  chest.style.width = '84px';
  chest.style.height = '84px';
  chest.style.objectFit = 'contain';
  body.appendChild(chest);

  const desc = document.createElement('div');
  desc.style.fontSize = '13px';
  desc.style.textAlign = 'center';
  desc.textContent = ds.canRestore
    ? `You missed ${ds.missedDays} day(s)! Restore your ${ds.currentStreak}-day streak now.`
    : `Complete 1 level each day! Reach Day 7 for +2 Extra Tubes & +100 Coins.`;
  body.appendChild(desc);

  const row = document.createElement('div');
  row.className = 'streak-row';
  row.style.width = '100%';
  for (let d = 1; d <= 7; d++) {
    const pip = document.createElement('div');
    pip.className = `streak-pip ${d <= ds.currentStreak ? 'filled' : ''}`;
    pip.innerHTML = `<div>D${d}</div><div>${d === 7 ? '🎁' : d <= ds.currentStreak ? '✓' : '·'}</div>`;
    row.appendChild(pip);
  }
  body.appendChild(row);
  card.appendChild(body);

  const footer = document.createElement('div');
  footer.className = 'modal-footer';

  if (ds.chestReady) {
    const claim = document.createElement('button');
    claim.type = 'button';
    claim.className = 'btn-3d btn-primary modal-btn-full';
    claim.textContent = 'Claim 7-Day Chest (+2 Tubes, +100 Coins)';
    claim.onclick = () => {
      ctx.playClick();
      ctx.progression.claimDailyStreakChest(ctx.save);
      ctx.onToast('Claimed +2 Tubes & +100 Coins!');
      ctx.onSaveAndRefresh();
      renderModal('streak', ctx);
    };
    footer.appendChild(claim);
  } else if (ds.canRestore) {
    const restoreBtn = document.createElement('button');
    restoreBtn.type = 'button';
    restoreBtn.className = 'btn-3d btn-primary modal-btn-full';
    restoreBtn.textContent = 'AD · Restore Streak';
    restoreBtn.onclick = () => {
      ctx.playClick();
      ctx.onStreakRestoreAd();
    };
    footer.appendChild(restoreBtn);

    const abandonBtn = document.createElement('button');
    abandonBtn.type = 'button';
    abandonBtn.className = 'btn-3d btn-secondary modal-btn-full';
    abandonBtn.textContent = 'Start Fresh from Day 1';
    abandonBtn.onclick = () => {
      ctx.playClick();
      ctx.progression.abandonDailyStreakRestore(ctx.save);
      ctx.onSaveAndRefresh();
      renderModal('streak', ctx);
    };
    footer.appendChild(abandonBtn);
  } else {
    const okBtn = document.createElement('button');
    okBtn.type = 'button';
    okBtn.className = 'btn-3d btn-primary modal-btn-full';
    okBtn.textContent = 'Keep Playing';
    okBtn.onclick = () => {
      ctx.playClick();
      ctx.onClose();
    };
    footer.appendChild(okBtn);
  }

  card.appendChild(footer);
}

/* ==================== 5. DUAL LEADERBOARDS (DLB + WLB) ==================== */
function buildLeaderboardModal(
  card: HTMLElement,
  ctx: ModalContext,
  tab: 'daily' | 'weekly'
): void {
  ctx.leaderboard.tickOfflineProgression(ctx.save);
  card.appendChild(buildHeader(`${ICONS.trophy} Leagues & Rankings`, ctx));

  const body = document.createElement('div');
  body.className = 'modal-body';

  const tabBar = document.createElement('div');
  tabBar.className = 'tab-bar';
  const dBtn = document.createElement('button');
  dBtn.type = 'button';
  dBtn.className = `tab-btn ${tab === 'daily' ? 'active' : ''}`;
  dBtn.textContent = 'Daily Sprint (DLB)';
  dBtn.onclick = () => { ctx.playClick(); renderModal('leaderboard', ctx, 'daily'); };

  const wBtn = document.createElement('button');
  wBtn.type = 'button';
  wBtn.className = `tab-btn ${tab === 'weekly' ? 'active' : ''}`;
  wBtn.textContent = 'Weekly League (WLB)';
  wBtn.onclick = () => { ctx.playClick(); renderModal('leaderboard', ctx, 'weekly'); };

  tabBar.append(dBtn, wBtn);
  body.appendChild(tabBar);

  const tierName = ctx.save.leaderboard.tier.replace('_1', '');
  const info = document.createElement('div');
  info.style.display = 'flex';
  info.style.justifyContent = 'space-between';
  info.style.fontSize = '12px';

  const list = document.createElement('div');
  list.className = 'lb-list';

  if (tab === 'daily') {
    const ranking = ctx.leaderboard.getDailyRanking(ctx.save);
    info.innerHTML = `<span>Tier: <strong style="color:#F9CA09">${tierName}</strong> · Your Rank: <strong>#${ranking.playerRank}</strong></span><span>Top 10: up to ${ranking.topRewardTubes} Tubes</span>`;
    body.appendChild(info);

    for (const entry of ranking.entries.slice(0, 20)) {
      const row = document.createElement('div');
      row.className = `lb-row ${entry.isPlayer ? 'is-player' : ''}`;
      row.innerHTML = `<span class="lb-rank">#${entry.rank}</span><span style="flex:1">${entry.name}</span><span>${entry.score} ★</span>`;
      list.appendChild(row);
    }
    if (ranking.playerRank > 20) {
      const me = ranking.entries[ranking.playerRank - 1];
      const row = document.createElement('div');
      row.className = 'lb-row is-player';
      row.innerHTML = `<span class="lb-rank">#${me.rank}</span><span style="flex:1">${me.name}</span><span>${me.score} ★</span>`;
      list.appendChild(row);
    }
  } else {
    const ranking = ctx.leaderboard.getWeeklyRanking(ctx.save);
    info.innerHTML = `<span>League: <strong style="color:#F9CA09">${tierName}</strong> · Rank: <strong>#${ranking.playerRank}</strong></span><span>Top 10 Promote · #1: ${ranking.topCoins}c + ${ranking.topTubes}T</span>`;
    body.appendChild(info);

    for (const entry of ranking.entries.slice(0, 20)) {
      const row = document.createElement('div');
      row.className = `lb-row ${entry.isPlayer ? 'is-player' : ''}`;
      row.innerHTML = `<span class="lb-rank">#${entry.rank}</span><span style="flex:1">${entry.name}</span><span>${entry.score} Wins</span>`;
      list.appendChild(row);
    }
    if (ranking.playerRank > 20) {
      const me = ranking.entries[ranking.playerRank - 1];
      const row = document.createElement('div');
      row.className = 'lb-row is-player';
      row.innerHTML = `<span class="lb-rank">#${me.rank}</span><span style="flex:1">${me.name}</span><span>${me.score} Wins</span>`;
      list.appendChild(row);
    }
  }

  body.appendChild(list);
  card.appendChild(body);
}

/* ==================== 6. FORTUNE WHEEL ==================== */
function buildFortuneWheelModal(card: HTMLElement, ctx: ModalContext): void {
  card.appendChild(buildHeader(`${ICONS.wheel} Fortune Wheel`, ctx));
  const body = document.createElement('div');
  body.className = 'modal-body';
  body.style.alignItems = 'center';

  const today = getLocalDateKey();
  if (ctx.save.fortuneWheelDateKey !== today) {
    ctx.save.fortuneWheelDateKey = today;
    ctx.save.fortuneWheelSpinsToday = 0;
  }
  const spinsUsed = ctx.save.fortuneWheelSpinsToday;
  const maxSpins = 4; // 1 free + 3 ad

  // Render crisp SVG 8-slice Fortune Wheel
  const wrap = document.createElement('div');
  wrap.style.position = 'relative';
  wrap.style.width = '220px';
  wrap.style.height = '220px';

  const pointer = document.createElement('div');
  pointer.style.cssText = 'position:absolute;top:-8px;left:50%;transform:translateX(-50%);width:0;height:0;border-left:10px solid transparent;border-right:10px solid transparent;border-top:18px solid #F9CA09;z-index:2;';
  wrap.appendChild(pointer);

  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 220 220');
  svg.style.width = '220px';
  svg.style.height = '220px';
  svg.style.transition = 'transform 2.2s cubic-bezier(0.12, 0.85, 0.22, 1)';

  const sliceAngle = 360 / FORTUNE_WHEEL_SLICES.length;
  FORTUNE_WHEEL_SLICES.forEach((s, i) => {
    const startA = ((i * sliceAngle - 90) * Math.PI) / 180;
    const endA = (((i + 1) * sliceAngle - 90) * Math.PI) / 180;
    const x1 = 110 + 102 * Math.cos(startA);
    const y1 = 110 + 102 * Math.sin(startA);
    const x2 = 110 + 102 * Math.cos(endA);
    const y2 = 110 + 102 * Math.sin(endA);

    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', `M 110 110 L ${x1} ${y1} A 102 102 0 0 1 ${x2} ${y2} Z`);
    path.setAttribute('fill', s.color);
    path.setAttribute('stroke', '#1B174D');
    path.setAttribute('stroke-width', '2');
    svg.appendChild(path);

    const midA = ((i + 0.5) * sliceAngle - 90) * (Math.PI / 180);
    const tx = 110 + 66 * Math.cos(midA);
    const ty = 110 + 66 * Math.sin(midA);
    const text = document.createElementNS('http://www.w3.org/2000/svg', 'text');
    text.setAttribute('x', String(tx));
    text.setAttribute('y', String(ty));
    text.setAttribute('fill', s.color === '#F9CA09' || s.color === '#EBB036' ? '#4E2E00' : '#FFFFFF');
    text.setAttribute('font-size', '9.5');
    text.setAttribute('font-weight', '900');
    text.setAttribute('text-anchor', 'middle');
    text.setAttribute('dominant-baseline', 'middle');
    text.textContent = s.label;
    svg.appendChild(text);
  });

  const hub = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
  hub.setAttribute('cx', '110');
  hub.setAttribute('cy', '110');
  hub.setAttribute('r', '18');
  hub.setAttribute('fill', '#F9CA09');
  hub.setAttribute('stroke', '#4E2E00');
  hub.setAttribute('stroke-width', '3');
  svg.appendChild(hub);

  wrap.appendChild(svg);
  body.appendChild(wrap);

  const resultLabel = document.createElement('div');
  resultLabel.style.fontFamily = 'var(--font-display)';
  resultLabel.style.fontWeight = '900';
  resultLabel.style.fontSize = '14px';
  resultLabel.style.color = '#F9CA09';
  resultLabel.textContent = `Spins today: ${spinsUsed}/${maxSpins} (1 Free + 3 AD)`;
  body.appendChild(resultLabel);
  card.appendChild(body);

  const footer = document.createElement('div');
  footer.className = 'modal-footer';
  const spinBtn = document.createElement('button');
  spinBtn.type = 'button';
  spinBtn.className = `btn-3d ${spinsUsed === 0 ? 'btn-primary' : 'btn-reward'} modal-btn-full`;
  spinBtn.disabled = spinsUsed >= maxSpins;
  spinBtn.textContent =
    spinsUsed >= maxSpins
      ? 'Come Back Tomorrow!'
      : spinsUsed === 0
      ? 'Free Spin!'
      : `AD · Spin Again (${maxSpins - spinsUsed} left)`;

  const performSpin = () => {
    spinBtn.disabled = true;
    const outcome = ctx.progression.spinFortuneWheel(ctx.save);
    const targetAngle = 360 * 4 + (360 - (outcome.sliceIndex + 0.5) * sliceAngle);
    svg.style.transform = `rotate(${targetAngle}deg)`;
    window.setTimeout(() => {
      resultLabel.textContent = `Won: ${outcome.rewardText}!`;
      ctx.onToast(`Fortune Wheel: ${outcome.rewardText}!`);
      ctx.onSaveAndRefresh();
    }, 2250);
  };

  spinBtn.onclick = () => {
    ctx.playClick();
    if (spinsUsed === 0) {
      performSpin();
    } else {
      ctx.onWheelSpinAd(performSpin);
    }
  };
  footer.appendChild(spinBtn);
  card.appendChild(footer);
}

/* ==================== 7. SETTINGS MODAL ==================== */
function buildSettingsModal(card: HTMLElement, ctx: ModalContext): void {
  card.appendChild(buildHeader(`${ICONS.settings} Settings`, ctx));
  const body = document.createElement('div');
  body.className = 'modal-body';

  const toggles: Array<{
    key: keyof SaveData['settings'];
    label: string;
    desc: string;
  }> = [
    { key: 'soundEnabled', label: 'Sound Effects & Voice', desc: 'Crisp glass clicks & 5-tier combo praise' },
    { key: 'bgmEnabled', label: 'Piano BGM', desc: 'Soothing seamless solo piano loop' },
    { key: 'vibrationEnabled', label: 'Haptic Vibration', desc: 'Tactile feedback on select & tube seal' },
    { key: 'colorblindGlyphs', label: 'Colorblind Symbols', desc: 'High-contrast geometric symbols on balls' },
    { key: 'slowMode', label: 'Relaxed Motion', desc: 'Gentler ball lift & arc speed' },
  ];

  for (const item of toggles) {
    const row = document.createElement('div');
    row.className = 'setting-row';
    const isOn = ctx.save.settings[item.key];
    row.innerHTML = `
      <div>
        <div style="font-family:var(--font-display);font-weight:800;font-size:14px;">${item.label}</div>
        <div style="font-size:11px;opacity:0.75;">${item.desc}</div>
      </div>
    `;
    const sw = document.createElement('button');
    sw.type = 'button';
    sw.className = `toggle-switch ${isOn ? 'on' : ''}`;
    sw.setAttribute('role', 'switch');
    sw.setAttribute('aria-checked', String(isOn));
    sw.dataset.testid = `toggle-${item.key}`;
    sw.onclick = () => {
      const next = !ctx.save.settings[item.key];
      setUserSetting(ctx.save, item.key, next);
      ctx.playClick();
      ctx.onSaveAndRefresh();
      renderModal('settings', ctx);
    };
    row.appendChild(sw);
    body.appendChild(row);
  }

  // Remove Ads IAP button
  const iapBtn = document.createElement('button');
  iapBtn.type = 'button';
  iapBtn.className = `btn-3d ${ctx.save.removeAds ? 'btn-secondary' : 'btn-reward'} modal-btn-full`;
  iapBtn.dataset.testid = 'btn-remove-ads';
  iapBtn.textContent = ctx.save.removeAds ? 'Remove Ads Active ✓' : 'Remove Ads (No Interstitials / Banner)';
  iapBtn.onclick = () => {
    ctx.playClick();
    ctx.save.removeAds = !ctx.save.removeAds;
    ctx.onToast(ctx.save.removeAds ? 'Ads Permanently Removed!' : 'Ads Re-enabled (Demo Toggle)');
    ctx.onSaveAndRefresh();
    renderModal('settings', ctx);
  };
  body.appendChild(iapBtn);

  card.appendChild(body);
}

/* ==================== 8. WINNING STREAK RESTART WARNING ==================== */
function buildRestartWarnModal(card: HTMLElement, ctx: ModalContext): void {
  card.appendChild(buildHeader(`${ICONS.flame} Lose Winning Streak?`, ctx));
  const body = document.createElement('div');
  body.className = 'modal-body';
  body.innerHTML = `<p style="margin:0;font-size:14px;line-height:1.5;">Restarting now after ${ctx.controller.startedSteps} moves will reset your <strong>${ctx.save.winningStreak.progress}-win streak</strong> back to 0. Are you sure?</p>`;
  card.appendChild(body);

  const footer = document.createElement('div');
  footer.className = 'modal-footer';

  const keepBtn = document.createElement('button');
  keepBtn.type = 'button';
  keepBtn.className = 'btn-3d btn-primary modal-btn-full';
  keepBtn.textContent = 'Keep Playing';
  keepBtn.onclick = () => { ctx.playClick(); ctx.onClose(); };

  const confirmBtn = document.createElement('button');
  confirmBtn.type = 'button';
  confirmBtn.className = 'btn-3d btn-danger modal-btn-full';
  confirmBtn.dataset.testid = 'btn-confirm-restart';
  confirmBtn.textContent = 'Restart & Reset Streak';
  confirmBtn.onclick = () => {
    ctx.playClick();
    ctx.progression.resetWinningStreak(ctx.save);
    ctx.onClose();
    ctx.onRestartConfirmed();
  };

  footer.append(keepBtn, confirmBtn);
  card.appendChild(footer);
}

/* ==================== 9. NO MOVE FULLSCREEN MODAL ==================== */
function buildNoMoveModal(card: HTMLElement, ctx: ModalContext): void {
  card.appendChild(buildHeader('Out of Moves!', ctx));
  const body = document.createElement('div');
  body.className = 'modal-body';
  body.innerHTML = `<p style="margin:0;font-size:14px;line-height:1.45;">No valid winning sequence remains from this state. Add an extra tube, undo a move, or restart cleanly!</p>`;
  card.appendChild(body);

  const footer = document.createElement('div');
  footer.className = 'modal-footer';

  if (ctx.controller.canAddMoreTube()) {
    const addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.className = 'btn-3d btn-primary modal-btn-full';
    addBtn.textContent = ctx.save.addTubeStock > 0 ? 'Add Extra Tube' : 'AD · Add Extra Tube';
    addBtn.onclick = () => {
      ctx.playClick();
      ctx.onClose();
      if (ctx.save.addTubeStock > 0) {
        ctx.controller.executeAddTube(true);
      } else {
        ctx.controller.executeAddTube(false);
      }
    };
    footer.appendChild(addBtn);
  }

  if (ctx.controller.canUndo()) {
    const undoBtn = document.createElement('button');
    undoBtn.type = 'button';
    undoBtn.className = 'btn-3d btn-secondary modal-btn-full';
    undoBtn.textContent = 'Undo Last Move';
    undoBtn.onclick = () => {
      ctx.playClick();
      ctx.onClose();
      ctx.controller.executeUndo();
    };
    footer.appendChild(undoBtn);
  }

  const restartBtn = document.createElement('button');
  restartBtn.type = 'button';
  restartBtn.className = 'btn-3d btn-amber modal-btn-full';
  restartBtn.textContent = 'Restart Level';
  restartBtn.onclick = () => {
    ctx.playClick();
    ctx.onClose();
    ctx.onRestartConfirmed();
  };
  footer.appendChild(restartBtn);
  card.appendChild(footer);
}

/* ==================== 10. FORTUNE COOKIE MODAL ==================== */
function buildFortuneCookieModal(card: HTMLElement, ctx: ModalContext): void {
  card.appendChild(buildHeader('Fortune Cookie!', ctx));
  const body = document.createElement('div');
  body.className = 'modal-body';
  body.style.alignItems = 'center';
  body.style.textAlign = 'center';

  const img = document.createElement('img');
  img.src = './assets/images/prop_fortune_cookie.png';
  img.alt = 'Fortune Cookie';
  img.style.width = '112px';
  img.style.height = '112px';
  img.style.objectFit = 'contain';
  body.appendChild(img);

  const quote = FORTUNE_COOKIE_QUOTES[ctx.save.collectedCookies % FORTUNE_COOKIE_QUOTES.length];
  const slip = document.createElement('div');
  slip.style.cssText = 'background:#FFF9E6;color:#4E2E00;padding:12px 16px;border-radius:12px;border:2px dashed #EBB036;font-style:italic;font-weight:700;font-size:14px;';
  slip.textContent = `"${quote}"`;
  body.appendChild(slip);

  ctx.save.collectedCookies++;
  ctx.save.coins += 30;
  ctx.onSaveAndRefresh();

  card.appendChild(body);
  const footer = document.createElement('div');
  footer.className = 'modal-footer';
  const ok = document.createElement('button');
  ok.type = 'button';
  ok.className = 'btn-3d btn-primary modal-btn-full';
  ok.textContent = 'Collect +30 Coins';
  ok.onclick = () => { ctx.playClick(); ctx.onClose(); };
  footer.appendChild(ok);
  card.appendChild(footer);
}

/* ==================== 11. QA DEBUG DRAWER (Gate #8) ==================== */
function buildQaDrawerModal(card: HTMLElement, ctx: ModalContext): void {
  card.appendChild(buildHeader(`${ICONS.qa} QA Verification Drawer`, ctx));
  const body = document.createElement('div');
  body.className = 'modal-body';

  const evalInter = ctx.monetization.checkInterstitial(ctx.save, 'show_beforenext');
  const stat = document.createElement('div');
  stat.className = 'qa-stat';
  stat.textContent =
    `Level: ${ctx.save.currentLevel} | Wins: ${ctx.save.totalWins} | Coins: ${ctx.save.coins}\n` +
    `Ad Mock: ${ctx.monetization.mockBehavior} | RemoveAds: ${ctx.save.removeAds}\n` +
    `Interstitial Gate: ${evalInter.shouldShow ? 'READY' : evalInter.reason}\n` +
    `Layout: ${ctx.controller.layout.viewportWidth}x${ctx.controller.layout.viewportHeight} | BallD: ${ctx.controller.layout.ballDiameter.toFixed(1)}px | HitW: ${ctx.controller.layout.effectiveHitWidth.toFixed(1)}px`;
  body.appendChild(stat);

  const grid = document.createElement('div');
  grid.className = 'qa-grid';

  const addAction = (label: string, testId: string, fn: () => void) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'qa-btn';
    b.dataset.testid = testId;
    b.textContent = label;
    b.onclick = () => {
      ctx.playClick();
      fn();
    };
    grid.appendChild(b);
  };

  addAction('Jump Lv1 (Tutorial)', 'qa-lv1', () => {
    ctx.save.currentLevel = 1;
    ctx.onClose();
    ctx.onPlayLevel(1);
  });
  addAction('Jump Lv15 (15 Tubes 8+7)', 'qa-15tubes', () => {
    ctx.onClose();
    ctx.onPlayLevel(35, { overrideColorCount: 13, overrideEmptyTubes: 2, overrideCapacity: 4, overrideFlags: 0 });
  });
  addAction('Tall 6-Ball Special', 'qa-tall6', () => {
    ctx.onClose();
    ctx.onPlayLevel(15, { mode: GameMode.Specified, overrideCapacity: 6, overrideColorCount: 6, overrideEmptyTubes: 2 });
  });
  addAction('Extreme 14T × 8-Ball', 'qa-tall8', () => {
    ctx.onClose();
    ctx.onPlayLevel(30, { mode: GameMode.Specified, overrideCapacity: 8, overrideColorCount: 12, overrideEmptyTubes: 2 });
  });
  addAction('Variant: Question (?)', 'qa-question', () => {
    ctx.onClose();
    ctx.onPlayLevel(11, { overrideColorCount: 4, overrideEmptyTubes: 2, overrideFlags: AdditionalModeFlags.Question });
  });
  addAction('Variant: Curtain + Vine', 'qa-curtain-vine', () => {
    ctx.onClose();
    ctx.onPlayLevel(18, { overrideColorCount: 4, overrideEmptyTubes: 2, overrideFlags: AdditionalModeFlags.Curtain | AdditionalModeFlags.Vine });
  });
  addAction('Variant: Frozen + LimitOut', 'qa-frozen-limit', () => {
    ctx.onClose();
    ctx.onPlayLevel(22, { overrideColorCount: 4, overrideEmptyTubes: 2, overrideFlags: AdditionalModeFlags.Frozen | AdditionalModeFlags.LimitOut });
  });
  addAction('Variant: Magnet + Cookie', 'qa-magnet-cookie', () => {
    ctx.onClose();
    ctx.onPlayLevel(14, { overrideColorCount: 4, overrideEmptyTubes: 2, overrideFlags: AdditionalModeFlags.Magnet | AdditionalModeFlags.Cookie });
  });
  addAction('Trigger Deadlock Tip', 'qa-nomove-tip', () => {
    ctx.onClose();
    ctx.controller.noMove.forceTriggerForQA('Tip', 'addTube');
  });
  addAction('Trigger Deadlock Modal', 'qa-nomove-modal', () => {
    ctx.onClose();
    ctx.controller.noMove.forceTriggerForQA('FullScreen', 'addTube');
  });
  addAction('Cycle Ad Mock (OK/Cancel/Fail)', 'qa-ad-mode', () => {
    const order: MockAdBehavior[] = ['success', 'cancel', 'fail'];
    const next = order[(order.indexOf(ctx.monetization.mockBehavior) + 1) % order.length];
    ctx.monetization.mockBehavior = next;
    ctx.onToast(`Ad Mock Mode -> ${next.toUpperCase()}`);
    renderModal('qa', ctx);
  });
  addAction('Ready Interstitial (Wins=6, Clear 60s)', 'qa-ad-ready', () => {
    ctx.save.totalWins = Math.max(6, ctx.save.totalWins);
    ctx.save.lastInterstitialTimeMs = 0;
    ctx.save.lastRewardedVideoTimeMs = 0;
    ctx.onSaveAndRefresh();
    ctx.onToast('Interstitial gate unlocked (Wins>=6, cooldown cleared)');
    renderModal('qa', ctx);
  });
  addAction('Simulate 30m DLB Tick', 'qa-dlb-tick', () => {
    ctx.save.leaderboard.dailyLastTickMs -= 31 * 60 * 1000;
    const c = ctx.leaderboard.tickOfflineProgression(ctx.save);
    ctx.onSaveAndRefresh();
    ctx.onToast(`Advanced ${c} DLB bot cycle(s)!`);
    renderModal('qa', ctx);
  });
  addAction('Simulate Missed Streak Day', 'qa-miss-streak', () => {
    ctx.save.dailyStreak.currentStreak = 4;
    ctx.save.dailyStreak.lastClaimDate = getLocalDateKey(Date.now() - 2 * 86400000);
    ctx.progression.refreshDailyStreakStatus(ctx.save);
    ctx.onSaveAndRefresh();
    renderModal('streak', ctx);
  });
  addAction('Grant +500 Coins & +3 Props', 'qa-grant', () => {
    ctx.save.coins += 500;
    ctx.save.addTubeStock += 3;
    ctx.save.shuffleStock += 3;
    ctx.onSaveAndRefresh();
    ctx.onToast('Granted +500 Coins & +3 Props');
    renderModal('qa', ctx);
  });
  addAction('Open Fortune Wheel', 'qa-wheel', () => {
    ctx.onOpenModal('wheel');
  });

  body.appendChild(grid);
  card.appendChild(body);
}

/* ==================== 12. MOCK AD OVERLAY ==================== */
function buildMockAdModal(
  card: HTMLElement,
  info: { kind: string; placement: string; durationMs: number }
): void {
  const body = document.createElement('div');
  body.className = 'modal-body';
  body.style.alignItems = 'center';
  body.style.textAlign = 'center';
  body.style.padding = '28px 20px';
  body.innerHTML = `
    <div style="font-size:12px;letter-spacing:0.08em;text-transform:uppercase;color:#F9CA09;font-weight:900;">
      Simulated ${info.kind.toUpperCase()} Ad
    </div>
    <h3 style="margin:6px 0;font-family:var(--font-display);font-size:20px;">Placement: ${info.placement}</h3>
    <p style="margin:0;font-size:13px;opacity:0.8;">Timer paused & BGM muted during playback...</p>
  `;
  card.appendChild(body);
}
