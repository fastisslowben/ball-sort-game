import { describe, expect, it } from 'vitest';
import { MemoryStorage, MigrateInt, MigrateString, SAVE_KEY, SaveStorage, applyRemoteDefaults, migrate, migrateV1toV2, migrateV2toV3, type SaveDataV1, type SaveDataV2 } from '../src/systems/saveStorage';

const v1: SaveDataV1 = {
  version: 1,
  level: '57' as unknown as number,
  coins: '1234',
  soundOn: 1,
  musicOn: 0,
  vibrateOn: true,
  theme: 'THEME_8',
  unlockedThemes: ['THEME_8', 'THEME_2'],
  wholeTubeState: { granted: 3, lastTs: 1700000000000 },
  undoCount: 4,
};

describe('SaveMigration v1 → v2 → v3', () => {
  it('MigrateInt / MigrateString coerce legacy values safely', () => {
    expect(MigrateInt('42', 0)).toBe(42);
    expect(MigrateInt('x', 7)).toBe(7);
    expect(MigrateInt(3.9, 0)).toBe(3);
    expect(MigrateString('', 'd')).toBe('d');
    expect(MigrateString('abc', 'd')).toBe('abc');
  });

  it('v1 → v2 keeps progress, coins, settings and the chosen theme', () => {
    const v2 = migrateV1toV2(v1);
    expect(v2.schemaVersion).toBe(2);
    expect(v2.level).toBe(57);
    expect(v2.coins).toBe(1234);
    expect(v2.settings).toEqual({ sound: true, music: false, vibration: true });
    expect(v2.skins.theme).toBe('THEME_8');
    expect(v2.wholeTubeState).toEqual({ granted: 3, lastTs: 1700000000000 });
  });

  it('v2 → v3 moves wholeTubeState into difficultyAssistState and adds userManualOverrides', () => {
    const v3 = migrateV2toV3(migrateV1toV2(v1));
    expect(v3.schemaVersion).toBe(3);
    expect(v3.difficultyAssistState.wholeTubeGranted).toBe(3);
    expect(v3.difficultyAssistState.lastTriggerTs).toBe(1700000000000);
    expect((v3 as unknown as Record<string, unknown>).wholeTubeState).toBeUndefined();
    expect(v3.userManualOverrides).toEqual({ music: true }); // the legacy non-default choice is protected
    expect(v3.skins.theme).toBe('THEME_8'); // never force a new theme on old users
    expect(v3.skins.unlocked).toEqual(expect.arrayContaining(['THEME_8', 'THEME_2', 'THEME_DEFAULT_V3']));
    expect(v3.items.undo).toBe(4);
  });

  it('migrate() runs the full chain once and is idempotent on v3', () => {
    const a = migrate(JSON.parse(JSON.stringify(v1)));
    const b = migrate(JSON.parse(JSON.stringify(a)));
    expect(a.schemaVersion).toBe(3);
    expect(b).toEqual(a);
  });

  it('handles a v2 save directly and corrupt input', () => {
    const v2: SaveDataV2 = { schemaVersion: 2, level: 9, coins: 50, settings: { vibration: false }, skins: { ball: 'BALL_13' } };
    const s = migrate(v2);
    expect(s.level).toBe(9);
    expect(s.skins.ball).toBe('BALL_13');
    expect(s.settings.vibration).toBe(false);
    expect(migrate('garbage').schemaVersion).toBe(3);
    expect(migrate(null).level).toBe(1);
  });

  it('SaveStorage loads + migrates + persists through storage', () => {
    const mem = new MemoryStorage();
    mem.setItem(SAVE_KEY, JSON.stringify(v1));
    const store = new SaveStorage(mem);
    expect(store.data.schemaVersion).toBe(3);
    expect(JSON.parse(mem.getItem(SAVE_KEY)!).schemaVersion).toBe(3);
    mem.setItem(SAVE_KEY, '{broken json');
    expect(new SaveStorage(mem).data.schemaVersion).toBe(3);
  });
});

describe('userManualOverrides persistence contract', () => {
  it('remote default changes only apply to keys the user never toggled', () => {
    const store = new SaveStorage(new MemoryStorage());
    store.setSetting('vibration', false); // user turns vibration off manually
    expect(store.data.userManualOverrides.vibration).toBe(true);
    applyRemoteDefaults(store.data, { vibration: true, music: false });
    expect(store.data.settings.vibration).toBe(false); // manual choice survives
    expect(store.data.settings.music).toBe(false); // untouched key follows the new default
  });

  it('survives restart (reload from storage) and a second remote refresh', () => {
    const mem = new MemoryStorage();
    const s1 = new SaveStorage(mem);
    s1.setSetting('music', true);
    applyRemoteDefaults(s1.data, { music: false });
    s1.save();
    const s2 = new SaveStorage(mem); // "restart"
    expect(s2.data.userManualOverrides.music).toBe(true);
    applyRemoteDefaults(s2.data, { music: false });
    expect(s2.data.settings.music).toBe(true);
  });

  it('claimOnce is idempotent per levelSessionId (refresh / double tap safe)', () => {
    const store = new SaveStorage(new MemoryStorage());
    const c0 = store.data.coins;
    expect(store.claimOnce('N:6@1', (d) => { d.coins += 50; d.level += 1; })).toBe(true);
    expect(store.claimOnce('N:6@1', (d) => { d.coins += 50; d.level += 1; })).toBe(false);
    expect(store.data.coins).toBe(c0 + 50);
    expect(store.data.level).toBe(2);
  });
});
