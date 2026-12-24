import { MODULE_ID, DEFAULT_SETTINGS, DEFAULT_TIER_KEYS, Tier, ReputationSettings } from '../constants.js';
import { ReputationEvents } from '../events.js';
import type { SaveSource } from './cache.js';

const GRANULAR_SETTINGS = [
  'enabled', 'tokenHud', 'min', 'max', 'displayMode',
  'defaultActorMode', 'defaultFactionMode', 'dynamicDispositionColors', 'acquaintedNameplate', 'customNameplate', 'showstopperIntroAcquaint', 'hybridBalance',
  'itemPilesDiscounts', 'itemPilesMaxDiscount', 'itemPilesMaxMarkup'
] as const;
type GranularKey = (typeof GRANULAR_SETTINGS)[number];

let _settingsCache: ReputationSettings | null = null;
let _tiersCache: Tier[] | null = null;
let _positiveTiersCache: Tier[] | null = null;
let _negativeTiersCache: Tier[] | null = null;

export async function migrateLegacySettings(): Promise<void> {
  if (!game.user.isGM) {
    getSettings();
    return;
  }
  const flag = game.settings.get(MODULE_ID, 'settings-granular-migrated');
  if (!flag) {
    const legacy = game.settings.get(MODULE_ID, 'reputationSettings') as Partial<ReputationSettings> | null;
    if (legacy && typeof legacy === 'object') {
      for (const key of GRANULAR_SETTINGS) {
        if (legacy[key] !== undefined) {
          await game.settings.set(MODULE_ID, key, legacy[key]);
        }
      }
    }
    await game.settings.set(MODULE_ID, 'settings-granular-migrated', true);
  }
  _settingsCache = null;
}

export function getSettings(): ReputationSettings {
  if (!_settingsCache) {
    const settings = {} as Record<GranularKey, unknown>;
    for (const key of GRANULAR_SETTINGS) {
      let value: unknown;
      try {
        value = game.settings.get(MODULE_ID, key);
      } catch {
        value = undefined;
      }
      if (value === undefined) value = DEFAULT_SETTINGS[key];
      settings[key] = value;
    }
    _settingsCache = settings as ReputationSettings;
  }
  return _settingsCache;
}

export async function setSettings(
  settings: Partial<ReputationSettings>,
  options?: { source?: SaveSource }
): Promise<void> {
  const prev = _settingsCache;
  _settingsCache = { ...getSettings(), ...settings };
  try {
    await Promise.all(
      Object.entries(settings)
        .filter(([key]) => (GRANULAR_SETTINGS as readonly string[]).includes(key))
        .map(([key, value]) => game.settings.set(MODULE_ID, key as GranularKey, value as ReputationSettings[GranularKey]))
    );
  } catch (err) {
    _settingsCache = prev;
    throw err;
  }
  ReputationEvents.emit(ReputationEvents.EVENTS.SETTINGS_CHANGED, { settings: getSettings() });
  (Hooks.callAll as (hook: string, ...args: unknown[]) => boolean)(`${MODULE_ID}.dataSaved`, { segments: ['settings'], source: options?.source ?? 'local' });
}

export function getLimits(): { min: number; max: number } {
  const settings = getSettings();
  return { min: settings.min, max: settings.max };
}

export function clamp(value: number, min: number | null = null, max: number | null = null): number {
  if (min === null || max === null) {
    const limits = getLimits();
    min = min ?? limits.min;
    max = max ?? limits.max;
  }
  if (!Number.isFinite(value)) value = 0;
  return Math.max(min, Math.min(max, value));
}

export function getDefaultTiers(): Tier[] {
  return DEFAULT_TIER_KEYS.map(tier => ({
    name: game.i18n.localize(`${MODULE_ID}.${tier.nameKey}`),
    minValue: tier.minValue,
    color: tier.color
  }));
}

export function getTiers(): Tier[] {
  if (!_tiersCache) {
    _tiersCache = (game.settings.get(MODULE_ID, "relationTiers") as Tier[] | null) || getDefaultTiers();
    _positiveTiersCache = null;
    _negativeTiersCache = null;
  }
  return _tiersCache;
}

export async function setTiers(
  tiers: Tier[],
  options?: { source?: SaveSource }
): Promise<void> {
  const prev = _tiersCache;
  _tiersCache = tiers;
  _positiveTiersCache = null;
  _negativeTiersCache = null;
  try {
    await game.settings.set(MODULE_ID, "relationTiers", tiers);
  } catch (err) {
    _tiersCache = prev;
    _positiveTiersCache = null;
    _negativeTiersCache = null;
    throw err;
  }
  (Hooks.callAll as (hook: string, ...args: unknown[]) => boolean)(`${MODULE_ID}.dataSaved`, { segments: ['tiers'], source: options?.source ?? 'local' });
}

export function getTier(value: number): Tier {
  const tiers = getTiers();
  if (!tiers || tiers.length === 0) {
    return { name: "Unknown", color: "#666666", minValue: -Infinity };
  }
  if (!Number.isFinite(value)) value = 0;
  if (value >= 0) {
    if (!_positiveTiersCache) {
      _positiveTiersCache = tiers.filter(t => t.minValue >= 0).sort((a, b) => b.minValue - a.minValue);
    }
    return _positiveTiersCache.find(tier => value >= tier.minValue) || _positiveTiersCache[_positiveTiersCache.length - 1] || tiers[0];
  } else {
    if (!_negativeTiersCache) {
      _negativeTiersCache = tiers.filter(t => t.minValue < 0).sort((a, b) => a.minValue - b.minValue);
    }
    return _negativeTiersCache.find(tier => value <= tier.minValue) || _negativeTiersCache[_negativeTiersCache.length - 1] || tiers[0];
  }
}

export function getRepColor(value: number): string {
  return getTier(value).color;
}

export function clearSettingsCache(): void {
  _settingsCache = null;
}

export function clearTiersCache(): void {
  _tiersCache = null;
  _positiveTiersCache = null;
  _negativeTiersCache = null;
}
