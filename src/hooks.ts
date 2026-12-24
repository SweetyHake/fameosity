import { MODULE_ID, DEFAULT_SETTINGS, DEFAULT_DATA, DATA_SEGMENTS, SegmentName, SocketMessage, ReputationData } from './constants.js';
import { getSettings, handleSocketMessage, getData, setData, invalidateCache, invalidateSettingsCache, invalidateTiersCache, migrateLegacySettings, migrateToSegments } from './data.js';
import { ReputationEvents } from './events.js';
import { ReputationSettingsApp } from './apps/ReputationSettingsApp.js';
import { RelationsViewerApp } from './apps/RelationsViewerApp.js';
import { setRep, addRep, NOTIFICATION_MODES } from './core/api.js';
import { getRep, getMode, setMode } from './core/reputation.js';
import { showNotification } from './core/notifications.js';
import { findByName } from './core/search.js';
import { getTracked, addTracked, removeTracked, getDisplayName, getCustomName, setCustomName, getPCs, isPlayerCharacter } from './core/actors.js';
import { getFactions, getFaction, addFaction, updateFaction, deleteFaction, setFactionParent, addFactionMember, removeFactionMember, getFactionRank, setMemberRank, addFactionRank, updateFactionRank, removeFactionRank, reorderFactionRanks } from './core/factions.js';
import { getLocations, getLocation, addLocation, updateLocation, deleteLocation, setLocationParent, addActorToLocation, removeActorFromLocation, addFactionToLocation, removeFactionFromLocation } from './core/locations.js';
import { getActiveParty, getActivePartyId, setActiveParty } from './core/party.js';
import {
  introduceToParty, unintroduceFromParty, togglePartyAcquaintance, isAcquaintedWithParty,
  isAcquainted, introduceActors, unintroduceActors, toggleAcquaintance,
  getRelation, getFactionToFactionRelations,
  removeIndRel, removeFactionRel, removeActorFactionRel, removeFactionToFactionRel
} from './core/relations.js';
import { isHidden, setHidden, getHiddenItems, isRelationHidden, toggleRelationHidden, toggleMemberHidden, toggleLocationItemHidden } from './core/visibility.js';
import { getTiers, setTiers, getTier, setSettings, getDescription, setDescription, getEntityInfo, setEntityInfo, cleanupEntityData } from './data.js';
import { exportSnapshot, applySyncPatch } from './core/sync-api.js';
import { registerDispositionColors } from './core/disposition-colors.js';
import { registerAcquaintedNameplate } from './core/acquainted-nameplate.js';
import { registerShowstopperIntegration } from './core/showstopper.js';
import { registerTokenHudIntegration } from './core/token-hud.js';
import { registerItemPilesIntegration, getMerchantPriceModifiers, syncItemPilesMerchants } from './core/item-piles.js';
import { ensureRelationsTemplates } from './core/templates.js';
import { THUMB_SETTING_KEY, thumbImgAttrs, invalidateThumbnailMapCache } from './core/thumbnails.js';
import type { FameosityApi } from './foundry-env.js';

// Settings that are managed by this module's internal save mechanism and don't require cache invalidation
const CACHE_MANAGED_SETTINGS = new Set<string>([
  'reputationData',
  'reputationSettings',
  'relationTiers',
  ...Object.keys(DATA_SEGMENTS),
  'repData-migrated',
  THUMB_SETTING_KEY
]);

export function openRelationsViewer(): void {
  void new RelationsViewerApp().render(true);
}

export function openReputationSettings(): void {
  void new ReputationSettingsApp().render(true);
}

function createModuleAPI(): FameosityApi {
  return {
    apiVersion: 3,
    setRep, addRep, getRep, NOTIFICATION_MODES, showNotification, findByName,
    getTracked, addTracked, removeTracked, getDisplayName, getCustomName, setCustomName, getPCs, isPlayerCharacter,
    getFactions, getFaction, addFaction, updateFaction, deleteFaction, setFactionParent, addFactionMember, removeFactionMember,
    getFactionRank, setMemberRank, addFactionRank, updateFactionRank, removeFactionRank, reorderFactionRanks,
    getLocations, getLocation, addLocation, updateLocation, deleteLocation, setLocationParent,
    addActorToLocation, removeActorFromLocation, addFactionToLocation, removeFactionFromLocation,
    getActiveParty, getActivePartyId, setActiveParty,
    getRelation, getFactionToFactionRelations,
    removeIndRel, removeFactionRel, removeActorFactionRel, removeFactionToFactionRel,
    isHidden, setHidden, getHiddenItems, isRelationHidden, toggleRelationHidden, toggleMemberHidden, toggleLocationItemHidden,
    getDescription, setDescription, getEntityInfo, setEntityInfo,
    getTiers, setTiers, getTier, getSettings, setSettings,
    getMode, setMode,
    introduceToParty, unintroduceFromParty, togglePartyAcquaintance, isAcquaintedWithParty,
    isAcquainted, introduceActors, unintroduceActors, toggleAcquaintance,
    openRelationsViewer, openReputationSettings,
    getMerchantPriceModifiers, syncItemPilesMerchants,
    exportSnapshot, applySyncPatch,
    ReputationEvents
  };
}

async function migrateData(): Promise<void> {
  if (!game.user.isGM) return;
  const data = getData();
  let dirty = false;

  if (!data.modeFlags) {
    data.modeFlags = { actors: {}, factions: {} };
    const autoActors = data.autoFlags?.actors || [];
    const hybridActors = data.hybridFlags?.actors || [];
    for (const id of autoActors) data.modeFlags.actors![id] = 'auto';
    for (const id of hybridActors) data.modeFlags.actors![id] = 'hybrid';
    const autoFactions = data.autoFlags?.factions || [];
    const hybridFactions = data.hybridFlags?.factions || [];
    for (const id of autoFactions) data.modeFlags.factions![id] = 'auto';
    for (const id of hybridFactions) data.modeFlags.factions![id] = 'hybrid';
    delete data.autoFlags;
    delete data.hybridFlags;
    dirty = true;
  }

  if (!data.factionToFactionRelations) {
    data.factionToFactionRelations = {};
    dirty = true;
  }

  if (data.actors && Object.keys(data.actors).length > 0 && data.activePartyId) {
    data.actorFactionRelations ??= {};
    for (const [actorId, rep] of Object.entries(data.actors)) {
      if (rep === 0) continue;
      data.actorFactionRelations[actorId] ??= {};
      if (data.actorFactionRelations[actorId]![data.activePartyId] === undefined) {
        data.actorFactionRelations[actorId]![data.activePartyId] = rep;
        dirty = true;
      }
    }
  }

  if (dirty) {
    await setData(data);
    console.log(`${MODULE_ID} | Data migration completed`);
  }
}

export function registerSettings(): void {
  game.settings.register(MODULE_ID, "reputationData", { scope: "world", config: false, type: Object, default: { ...DEFAULT_DATA } });
  game.settings.register(MODULE_ID, "relationTiers", { scope: "world", config: false, type: Array, default: [] });
  game.settings.register(MODULE_ID, "reputationSettings", { scope: "world", config: false, type: Object, default: { ...DEFAULT_SETTINGS } });
  game.settings.register(MODULE_ID, THUMB_SETTING_KEY, { scope: "world", config: false, type: Object, default: {} });

  game.settings.register(MODULE_ID, "enabled", {
    name: game.i18n.localize(`${MODULE_ID}.settings.enabled.name`),
    hint: game.i18n.localize(`${MODULE_ID}.settings.enabled.hint`),
    scope: "world", config: true, type: Boolean, default: true
  });
  game.settings.register(MODULE_ID, "min", {
    name: game.i18n.localize(`${MODULE_ID}.settings.reputationMin.name`),
    scope: "world", config: true, type: Number, default: DEFAULT_SETTINGS.min
  });
  game.settings.register(MODULE_ID, "max", {
    name: game.i18n.localize(`${MODULE_ID}.settings.reputationMax.name`),
    scope: "world", config: true, type: Number, default: DEFAULT_SETTINGS.max
  });
  game.settings.register(MODULE_ID, "tokenHud", {
    name: game.i18n.localize(`${MODULE_ID}.settings.tokenHud.name`),
    hint: game.i18n.localize(`${MODULE_ID}.settings.tokenHud.hint`),
    scope: "world", config: true, type: Boolean, default: true
  });
  game.settings.register(MODULE_ID, "displayMode", {
    name: game.i18n.localize(`${MODULE_ID}.settings.displayMode.name`),
    hint: game.i18n.localize(`${MODULE_ID}.settings.displayMode.hint`),
    scope: "world", config: true, type: String, choices: {
      show: game.i18n.localize(`${MODULE_ID}.settings.displayMode.show`),
      hide: game.i18n.localize(`${MODULE_ID}.settings.displayMode.hide`)
    }, default: "show"
  });
  const modeChoices = {
    manual: game.i18n.localize(`${MODULE_ID}.mode.manual`),
    auto: game.i18n.localize(`${MODULE_ID}.mode.auto`),
    hybrid: game.i18n.localize(`${MODULE_ID}.mode.hybrid`)
  };
  game.settings.register(MODULE_ID, "defaultActorMode", {
    name: game.i18n.localize(`${MODULE_ID}.settings.defaultActorMode.name`),
    hint: game.i18n.localize(`${MODULE_ID}.settings.defaultActorMode.hint`),
    scope: "world", config: true, type: String, choices: modeChoices, default: "manual"
  });
  game.settings.register(MODULE_ID, "defaultFactionMode", {
    name: game.i18n.localize(`${MODULE_ID}.settings.defaultFactionMode.name`),
    hint: game.i18n.localize(`${MODULE_ID}.settings.defaultFactionMode.hint`),
    scope: "world", config: true, type: String, choices: modeChoices, default: "manual"
  });
  game.settings.register(MODULE_ID, "dynamicDispositionColors", {
    name: game.i18n.localize(`${MODULE_ID}.settings.dynamicDispositionColors.name`),
    hint: game.i18n.localize(`${MODULE_ID}.settings.dynamicDispositionColors.hint`),
    scope: "world", config: true, type: Boolean, default: true
  });
  game.settings.register(MODULE_ID, "acquaintedNameplate", {
    name: game.i18n.localize(`${MODULE_ID}.settings.acquaintedNameplate.name`),
    hint: game.i18n.localize(`${MODULE_ID}.settings.acquaintedNameplate.hint`),
    scope: "world", config: true, type: Boolean, default: true
  });
  game.settings.register(MODULE_ID, "customNameplate", {
    name: game.i18n.localize(`${MODULE_ID}.settings.customNameplate.name`),
    hint: game.i18n.localize(`${MODULE_ID}.settings.customNameplate.hint`),
    scope: "world", config: true, type: Boolean, default: true
  });
  const hasShowstopper = Boolean(game.modules.get("showstopper")?.active);
  game.settings.register(MODULE_ID, "showstopperIntroAcquaint", {
    name: game.i18n.localize(`${MODULE_ID}.settings.showstopperIntroAcquaint.name`),
    hint: game.i18n.localize(`${MODULE_ID}.settings.showstopperIntroAcquaint.hint`),
    scope: "world", config: hasShowstopper, type: Boolean, default: true
  });
  game.settings.register(MODULE_ID, "hybridBalance", {
    name: game.i18n.localize(`${MODULE_ID}.settings.hybridBalance.name`),
    hint: game.i18n.localize(`${MODULE_ID}.settings.hybridBalance.hint`),
    scope: "world",
    config: true,
    type: Number,
    range: { min: 0, max: 100, step: 5 },
    default: DEFAULT_SETTINGS.hybridBalance
  } as unknown as Parameters<typeof game.settings.register>[2]);

  const hasItemPiles = Boolean(game.modules.get("item-piles")?.active);
  game.settings.register(MODULE_ID, "itemPilesDiscounts", {
    name: game.i18n.localize(`${MODULE_ID}.settings.itemPilesDiscounts.name`),
    hint: game.i18n.localize(`${MODULE_ID}.settings.itemPilesDiscounts.hint`),
    scope: "world",
    config: hasItemPiles,
    type: Boolean,
    default: DEFAULT_SETTINGS.itemPilesDiscounts
  });
  game.settings.register(MODULE_ID, "itemPilesMaxDiscount", {
    name: game.i18n.localize(`${MODULE_ID}.settings.itemPilesMaxDiscount.name`),
    hint: game.i18n.localize(`${MODULE_ID}.settings.itemPilesMaxDiscount.hint`),
    scope: "world",
    config: hasItemPiles,
    type: Number,
    range: { min: 0, max: 90, step: 5 },
    default: DEFAULT_SETTINGS.itemPilesMaxDiscount
  } as unknown as Parameters<typeof game.settings.register>[2]);
  game.settings.register(MODULE_ID, "itemPilesMaxMarkup", {
    name: game.i18n.localize(`${MODULE_ID}.settings.itemPilesMaxMarkup.name`),
    hint: game.i18n.localize(`${MODULE_ID}.settings.itemPilesMaxMarkup.hint`),
    scope: "world",
    config: hasItemPiles,
    type: Number,
    range: { min: 0, max: 200, step: 5 },
    default: DEFAULT_SETTINGS.itemPilesMaxMarkup
  } as unknown as Parameters<typeof game.settings.register>[2]);
  game.settings.register(MODULE_ID, "settings-granular-migrated", { scope: "world", config: false, type: Boolean, default: false });

  // Incremental data segments
  for (const segKey of Object.keys(DATA_SEGMENTS)) {
    game.settings.register(MODULE_ID, segKey as SegmentName, { scope: "world", config: false, type: Object, default: {} });
  }
  game.settings.register(MODULE_ID, "repData-migrated", { scope: "world", config: false, type: Boolean, default: false });

  game.settings.register(MODULE_ID, "relationsViewerPosition", { scope: "client", config: false, type: Object, default: {} });
  game.settings.register(MODULE_ID, "relationsViewerState", { scope: "client", config: false, type: Object, default: { closedNavGroups: [], openSections: [], treeExpandedLocations: [], treeExpandedFactions: [], navWidth: null } });

  game.keybindings.register(MODULE_ID, "increaseReputation", {
    name: game.i18n.localize(`${MODULE_ID}.keybindings.increase.name`),
    hint: game.i18n.localize(`${MODULE_ID}.keybindings.increase.hint`),
    editable: [{ key: "Digit1", modifiers: ["Shift" as KeyboardManager.ModifierKeys["SHIFT"]] }],
    onDown: (async () => { (await import('./core/notifications.js')).changeReputation(1); return true; }) as unknown as () => boolean,
    restricted: true, precedence: CONST.KEYBINDING_PRECEDENCE.NORMAL
  });

  game.keybindings.register(MODULE_ID, "decreaseReputation", {
    name: game.i18n.localize(`${MODULE_ID}.keybindings.decrease.name`),
    hint: game.i18n.localize(`${MODULE_ID}.keybindings.decrease.hint`),
    editable: [{ key: "Digit2", modifiers: ["Shift" as KeyboardManager.ModifierKeys["SHIFT"]] }],
    onDown: (async () => { (await import('./core/notifications.js')).changeReputation(-1); return true; }) as unknown as () => boolean,
    restricted: true, precedence: CONST.KEYBINDING_PRECEDENCE.NORMAL
  });
}

async function preloadHandlebarsTemplates(): Promise<void> {
  await ensureRelationsTemplates();
}

export function registerHooks(): void {
  console.log(`${MODULE_ID} | hooks registered, waiting for init`);
  Hooks.once('init', async () => {
    console.log(`${MODULE_ID} | init: registering settings`);
    registerSettings();
    registerTokenHudIntegration();

    Handlebars.registerHelper('eq', (a, b) => a === b);
    Handlebars.registerHelper('ne', (a, b) => a !== b);
    Handlebars.registerHelper('gt', (a, b) => a > b);
    Handlebars.registerHelper('gte', (a, b) => a >= b);
    Handlebars.registerHelper('lt', (a, b) => a < b);
    Handlebars.registerHelper('lte', (a, b) => a <= b);
    Handlebars.registerHelper('and', (...args) => args.slice(0, -1).every(Boolean));
    Handlebars.registerHelper('or', (...args) => args.slice(0, -1).some(Boolean));
    Handlebars.registerHelper('not', a => !a);
    Handlebars.registerHelper('sum', (a, b) => ((Array.isArray(a) ? a.length : +a || 0)) + ((Array.isArray(b) ? b.length : +b || 0)));
    Handlebars.registerHelper('concat', (...args) => args.slice(0, -1).join(''));
    Handlebars.registerHelper('navIndent', (level) => 8 + (level || 0) * 16);
    Handlebars.registerHelper('indentStyle', (level) => {
      const n = Number(level);
      if (!Number.isFinite(n) || n < 1) return '';
      return new Handlebars.SafeString(`padding-left:${n * 20}px`);
    });
    Handlebars.registerHelper('percentage', (value, min, max) => ((value - min) / (max - min)) * 100);
    Handlebars.registerHelper('fillLeft', (value, min, max) => {
      const percentage = ((value - min) / (max - min)) * 100;
      const midPercentage = ((0 - min) / (max - min)) * 100;
      return Math.min(midPercentage, percentage);
    });
    Handlebars.registerHelper('fillWidth', (value, min, max) => {
      const percentage = ((value - min) / (max - min)) * 100;
      const midPercentage = ((0 - min) / (max - min)) * 100;
      return Math.abs(percentage - midPercentage);
    });
    Handlebars.registerHelper('zeroPosition', (min, max) => {
      return ((0 - min) / (max - min)) * 100;
    });
    Handlebars.registerHelper('tierBadge', (tier, small) => {
      if (!tier) return '';
      const cls = small === true ? 'fame-tier-badge small' : 'fame-tier-badge';
      const len = tier.name ? tier.name.length : 0;
      const safeColor = Handlebars.Utils.escapeExpression(String(tier.color ?? ''));
      return new Handlebars.SafeString(`<span class="${cls}" style="--text-length:${len};color:${safeColor};border-color:${safeColor}">${Handlebars.Utils.escapeExpression(tier.name)}</span>`);
    });
    Handlebars.registerHelper('tierText', (tier) => {
      if (!tier) return '';
      const safeColor = Handlebars.Utils.escapeExpression(String(tier.color ?? ''));
      return new Handlebars.SafeString(`<span class="fame-tier-text" style="color:${safeColor}">${Handlebars.Utils.escapeExpression(tier.name)}</span>`);
    });
    Handlebars.registerHelper('thumbAttrs', (src: unknown, fallback?: unknown) => {
      const fb = typeof fallback === 'string' ? fallback : undefined;
      return new Handlebars.SafeString(thumbImgAttrs(typeof src === 'string' ? src : undefined, fb));
    });

    await preloadHandlebarsTemplates();

    game.modules.get(MODULE_ID)!.api = createModuleAPI();
  });

  Hooks.once('ready', async () => {
    const savedTiers = game.settings.get(MODULE_ID, "relationTiers");
    if (!savedTiers || savedTiers.length === 0 || savedTiers.some(t => t.name?.startsWith('FAMEOCITY.'))) {
      void import('./data.js').then(m => game.settings.set(MODULE_ID, "relationTiers", m.getDefaultTiers()));
    }
    game.socket!.on(`module.${MODULE_ID}`, (data: unknown, senderId?: string) => handleSocketMessage(data as SocketMessage, senderId));

    try {
      registerDispositionColors();
    } catch (err) {
      console.error(`${MODULE_ID} | Disposition colors init failed:`, err);
    }

    try {
      registerAcquaintedNameplate();
    } catch (err) {
      console.error(`${MODULE_ID} | Acquainted nameplate init failed:`, err);
    }

    await migrateLegacySettings();
    await migrateData();
    await migrateToSegments();

    try {
      registerItemPilesIntegration();
    } catch (err) {
      console.error(`${MODULE_ID} | Item Piles integration init failed:`, err);
    }

    try {
      registerShowstopperIntegration();
    } catch (err) {
      console.error(`${MODULE_ID} | Showstopper integration init failed:`, err);
    }

    window.addEventListener('beforeunload', () => {
      void import('./data.js').then(m => m.flushData());
    });
  });

  Hooks.on('updateSetting', setting => {
    const key = setting.key || '';
    if (key.startsWith(`${MODULE_ID}.`)) {
      const settingName = key.slice(MODULE_ID.length + 1);
      if (settingName === 'relationTiers') {
        invalidateTiersCache();
      } else if (settingName === THUMB_SETTING_KEY) {
        invalidateThumbnailMapCache();
      } else if (['enabled', 'tokenHud', 'min', 'max', 'displayMode', 'defaultActorMode', 'defaultFactionMode', 'dynamicDispositionColors', 'acquaintedNameplate', 'customNameplate', 'showstopperIntroAcquaint', 'hybridBalance', 'itemPilesDiscounts', 'itemPilesMaxDiscount', 'itemPilesMaxMarkup'].includes(settingName)) {
        invalidateSettingsCache();
        // apply HUD toggles to an already-open token HUD without waiting for reselection
        if (['enabled', 'tokenHud'].includes(settingName) && canvas.tokens?.hud?.rendered) canvas.tokens.hud.render();
      } else if (settingName && !CACHE_MANAGED_SETTINGS.has(settingName)) {
        invalidateCache();
      }
    }
  });

  Hooks.on('deleteActor', (actor: Actor) => {
    if (!game.user.isGM || !actor?.id) return;
    const actorId = actor.id;
    const data = getData();
    const isTracked = (data.trackedActors || []).includes(actorId);
    const isReferenced =
      isTracked ||
      Boolean(data.actors?.[actorId]) ||
      (data.factions || []).some(f => (f.members || []).includes(actorId)) ||
      (data.locations || []).some(l => (l.actors || []).includes(actorId)) ||
      Boolean(data.individualRelations?.[actorId]) ||
      Object.values(data.individualRelations || {}).some(m => m?.[actorId] !== undefined) ||
      Boolean(data.actorFactionRelations?.[actorId]) ||
      Object.values(data.factionRelations || {}).some(m => m?.[actorId] !== undefined);
    if (!isReferenced) return;
    if (isTracked) {
      void removeTracked(actorId);
    } else {
      cleanupEntityData('actor', actorId);
      void setData(data);
    }
  });

  Hooks.on('getSceneControlButtons', controls => {
    if (!getSettings().enabled) return;
    const tokenControls = controls.tokens;
    if (!tokenControls?.tools) return;
    tokenControls.tools["sweety-relations"] = {
      name: "sweety-relations",
      title: game.i18n.localize(`${MODULE_ID}.relations.viewer-title`),
      icon: "fa-solid fa-users",
      visible: true,
      onClick: openRelationsViewer,
      button: true
    } as unknown as foundry.applications.ui.SceneControls.Tool;
  });
}
