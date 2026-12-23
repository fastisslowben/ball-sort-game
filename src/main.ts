import './styles/main.css';
import { AssetLoader } from './renderer/assetLoader';
import { BoardRenderer } from './renderer/boardRenderer';
import { VfxSystem } from './renderer/vfxPools';
import { AudioSystem } from './systems/audioSystem';
import { GameController } from './systems/gameController';
import { HapticSystem } from './systems/hapticSystem';
import { LeaderboardSystem } from './systems/leaderboardSystem';
import { MonetizationSystem } from './systems/monetizationSystem';
import { ProgressionSystem } from './systems/progressionSystem';
import { SaveStorage } from './systems/saveStorage';
import { UIManager } from './ui/uiManager';

function bootstrap(): void {
  const storage = new SaveStorage();
  const save = storage.load();

  const progression = new ProgressionSystem();
  const leaderboard = new LeaderboardSystem();
  const monetization = new MonetizationSystem();
  const audio = new AudioSystem();
  const haptics = new HapticSystem();
  const vfx = new VfxSystem();
  const assets = new AssetLoader();

  progression.refreshDailyStreakStatus(save);
  progression.syncLevelUnlockedSkins(save);
  leaderboard.ensureInitialized(save);
  leaderboard.tickOfflineProgression(save);
  audio.configure(save.settings.soundEnabled, save.settings.bgmEnabled);
  haptics.setEnabled(save.settings.vibrationEnabled);

  const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
  const renderer = new BoardRenderer(canvas, assets);

  let ui!: UIManager;

  const controller = new GameController(vfx, audio, haptics, () => save, {
    onHudUpdate: () => {
      if (ui && ui.screen === 'game') ui.render();
    },
    onToast: (msg) => ui?.showToast(msg),
    onNoMoveChange: (snap) => ui?.onNoMoveChange(snap),
    onLevelComplete: (summary) => ui?.handleLevelWin(summary),
    onFortuneCookieTriggered: () => ui?.openModal('cookie'),
    onHudStarArrive: () => ui?.onHudStarArrive(),
    onSaveRequested: () => storage.save(save),
  });

  ui = new UIManager({
    save,
    controller,
    progression,
    leaderboard,
    monetization,
    audio,
    haptics,
    onPersist: () => storage.save(save),
  });

  // Preload all 36 original generated art images
  void assets.preloadAll();

  // First-gesture audio unlock anywhere in window
  const unlockOnce = () => {
    audio.unlock();
  };
  window.addEventListener('pointerdown', unlockOnce, { passive: true });

  // Canvas pointer events (9-node FSM + First-Pointer-Wins)
  canvas.addEventListener('pointerdown', (e) => {
    if (ui.screen !== 'game' || ui.activeModal) return;
    if (ui.settingsDropdownOpen) {
      ui.settingsDropdownOpen = false;
      ui.render();
      return;
    }
    const rect = canvas.getBoundingClientRect();
    controller.onPointerDown(e.pointerId, e.clientX - rect.left, e.clientY - rect.top);
  });

  canvas.addEventListener('pointermove', (e) => {
    if (ui.screen !== 'game' || ui.activeModal) return;
    const rect = canvas.getBoundingClientRect();
    controller.onPointerMove(e.pointerId, e.clientX - rect.left, e.clientY - rect.top);
  });

  canvas.addEventListener('pointerup', (e) => {
    if (ui.screen !== 'game' || ui.activeModal) return;
    const rect = canvas.getBoundingClientRect();
    controller.onPointerUp(e.pointerId, e.clientX - rect.left, e.clientY - rect.top);
  });

  canvas.addEventListener('pointercancel', (e) => {
    controller.onPointerCancel(e.pointerId);
  });

  // Resize handler across 360x640, 375x812, 1024x768 & dynamic orientation changes
  const handleResize = () => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    renderer.resize(vw, vh);
    controller.recomputeLayout(vw, vh, monetization.isBannerVisible(save));
    ui.render();
  };
  window.addEventListener('resize', handleResize);
  handleResize();

  // Background visibility pause & audio mute (vfx_spec 10.2)
  document.addEventListener('visibilitychange', () => {
    const hidden = document.hidden;
    audio.setHiddenMuted(hidden);
    if (hidden) {
      controller.isPaused = true;
    } else if (!ui.activeModal) {
      controller.isPaused = false;
    }
  });

  // Main 60 FPS loop
  let lastTime = performance.now();
  const loop = (now: number) => {
    const dtMs = Math.min(50, Math.max(0, now - lastTime));
    lastTime = now;

    if (ui.screen === 'game') {
      controller.update(dtMs);
    }
    renderer.render(controller, save, dtMs, ui.screen === 'home');
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);

  // Expose clean QA inspection API for Playwright automated gate verification
  (window as unknown as Record<string, unknown>).__BALL_SORT_QA__ = {
    getSave: () => save,
    getController: () => controller,
    getUI: () => ui,
    getAssets: () => assets,
    getAudio: () => audio,
    getHaptics: () => haptics,
    getMonetization: () => monetization,
    getLayout: () => controller.layout,
    storage,
  };
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bootstrap);
} else {
  bootstrap();
}
