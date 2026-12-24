import { MODULE_ID } from '../constants.js';
import * as Data from '../data.js';
import * as Core from './index.js';
import { ReputationEvents } from '../events.js';
import { isKnownToModule, resolveAttitude } from './reputation.js';

const ITEM_PILES_ID = 'item-piles';
const SYNC_DEBOUNCE_MS = 150;
const MIN_MODIFIER = 0.05;

export interface ItemPilesPriceModifier {
  actorUuid?: string;
  actor?: string;
  buyPriceModifier: number;
  sellPriceModifier: number;
  override?: boolean;
  fameosityManaged?: boolean;
  [key: string]: unknown;
}

interface ItemPilesFlagData {
  enabled?: boolean;
  type?: string;
  actorPriceModifiers?: ItemPilesPriceModifier[];
}

interface ItemPilesApi {
  updateItemPile(target: Actor | TokenDocument, data: Record<string, unknown>): Promise<unknown>;
}

interface ItemPilesGlobal {
  API?: ItemPilesApi;
  pile_types?: { MERCHANT?: string };
}

export interface PriceModifierResult {
  buyPriceModifier: number;
  sellPriceModifier: number;
  buyDeltaPct: number;
  sellDeltaPct: number;
  reputation: number;
}

const _syncingUuids = new Set<string>();
let _registered = false;
let _scheduleSync: (() => void) | null = null;

function _getItemPiles(): ItemPilesGlobal | null {
  if (!game.modules.get(ITEM_PILES_ID)?.active) return null;
  const ip = (game as unknown as { itempiles?: ItemPilesGlobal }).itempiles;
  return ip?.API ? ip : null;
}

export function isItemPilesActive(): boolean {
  return Boolean(_getItemPiles());
}

function _merchantType(): string {
  return _getItemPiles()?.pile_types?.MERCHANT || 'merchant';
}

function _getPileFlagData(actor: Actor | null | undefined): ItemPilesFlagData | undefined {
  if (!actor) return undefined;
  return (actor.flags as Record<string, { data?: ItemPilesFlagData }> | undefined)?.[ITEM_PILES_ID]?.data;
}

export function isItemPileMerchant(actor: Actor | null | undefined): boolean {
  const data = _getPileFlagData(actor);
  return Boolean(data?.enabled && data?.type === _merchantType());
}

function _isActiveGM(): boolean {
  const users = game.users as unknown as { activeGM?: User | null } | undefined;
  if (users && 'activeGM' in users) {
    return Boolean(users.activeGM?.isSelf);
  }
  return Boolean(game.user?.isGM);
}

function _round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Linear price modifier calculation from reputation within [min, max]:
 * - Positive rep: buy gets cheaper linearly up to maxDiscount%, sell gets better by the same factor.
 * - Negative rep: buy gets pricier linearly up to maxMarkup%, sell scales inversely 1 / (1 + markup)
 *   so sell modifier stays strictly positive even when maxMarkup >= 100%.
 */
export function calcPriceModifiers(reputation: number): {
  buyPriceModifier: number;
  sellPriceModifier: number;
  buyDeltaPct: number;
  sellDeltaPct: number;
} {
  const { min, max } = Data.getLimits();
  const settings = Data.getSettings();
  const maxDiscount = Math.max(0, Math.min(90, Number(settings.itemPilesMaxDiscount) || 0));
  const maxMarkup = Math.max(0, Math.min(200, Number(settings.itemPilesMaxMarkup) || 0));

  if (!Number.isFinite(reputation)) reputation = 0;
  let buy = 1;
  let sell = 1;

  if (reputation > 0 && max > 0 && maxDiscount > 0) {
    const ratio = Math.min(1, reputation / max);
    const factor = (maxDiscount / 100) * ratio;
    buy = _round2(Math.max(MIN_MODIFIER, 1 - factor));
    sell = _round2(1 + factor);
  } else if (reputation < 0 && min < 0 && maxMarkup > 0) {
    const ratio = Math.min(1, reputation / min);
    const factor = (maxMarkup / 100) * ratio;
    buy = _round2(1 + factor);
    sell = _round2(Math.max(MIN_MODIFIER, 1 / (1 + factor)));
  }

  return {
    buyPriceModifier: buy,
    sellPriceModifier: sell,
    buyDeltaPct: Math.round((buy - 1) * 100),
    sellDeltaPct: Math.round((sell - 1) * 100)
  };
}

/**
 * Compute Fameosity price modifiers for a merchant actor and optional buyer actor.
 * Returns null if discounts are disabled or the merchant is not tracked/known by Fameosity.
 */
export function getMerchantPriceModifiers(merchantId: string, buyerId: string | null = null): PriceModifierResult | null {
  const settings = Data.getSettings();
  if (!settings.enabled || !settings.itemPilesDiscounts) return null;
  if (!merchantId || !isKnownToModule(merchantId)) return null;

  const reputation = resolveAttitude(merchantId, buyerId);
  if (reputation === null || reputation === undefined) return null;

  return {
    ...calcPriceModifiers(reputation),
    reputation
  };
}

function _collectBuyerCandidates(merchantBaseId: string, extraBuyers: Actor[] = []): Actor[] {
  const byUuid = new Map<string, Actor>();
  const add = (actor: Actor | null | undefined) => {
    if (!actor?.uuid || !actor.id) return;
    if (actor.id === merchantBaseId) return;
    if (!byUuid.has(actor.uuid)) byUuid.set(actor.uuid, actor);
  };

  for (const pc of Core.getPCs()) add(pc);

  const party = Core.getActiveParty();
  if (party?.members?.length) {
    for (const memberId of party.members) {
      add(game.actors?.get(memberId));
    }
  }

  const indRels = Data.getData().individualRelations?.[merchantBaseId];
  if (indRels) {
    for (const targetId of Object.keys(indRels)) {
      add(game.actors?.get(targetId));
    }
  }

  for (const extra of extraBuyers) add(extra);

  return [...byUuid.values()].sort((a, b) => (a.uuid ?? '').localeCompare(b.uuid ?? ''));
}

function _modifiersEqual(a: ItemPilesPriceModifier[], b: ItemPilesPriceModifier[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const x = a[i]!;
    const y = b[i]!;
    if (
      x.actorUuid !== y.actorUuid ||
      x.buyPriceModifier !== y.buyPriceModifier ||
      x.sellPriceModifier !== y.sellPriceModifier ||
      Boolean(x.override) !== Boolean(y.override) ||
      Boolean(x.fameosityManaged) !== Boolean(y.fameosityManaged)
    ) {
      return false;
    }
  }
  return true;
}

export async function syncMerchant(merchant: Actor, extraBuyers: Actor[] = []): Promise<boolean> {
  if (!_isActiveGM()) return false;
  const ip = _getItemPiles();
  if (!ip?.API || !isItemPileMerchant(merchant)) return false;

  const merchantUuid = merchant.uuid;
  if (!merchantUuid || _syncingUuids.has(merchantUuid)) return false;

  const flagData = _getPileFlagData(merchant);
  const existing = Array.isArray(flagData?.actorPriceModifiers) ? flagData!.actorPriceModifiers : [];

  // Preserve every entry the GM configured manually in Item Piles.
  const manualEntries: ItemPilesPriceModifier[] = [];
  const manualUuids = new Set<string>();
  const manualActorIds = new Set<string>();

  for (const entry of existing) {
    if (entry.fameosityManaged) continue;
    manualEntries.push(entry);
    if (entry.actorUuid) manualUuids.add(entry.actorUuid);
    if (typeof entry.actor === 'string' && entry.actor) manualActorIds.add(entry.actor);
  }

  const settings = Data.getSettings();
  const active = settings.enabled && settings.itemPilesDiscounts;
  const merchantBaseId = merchant.id;
  const managedEntries: ItemPilesPriceModifier[] = [];

  if (active && merchantBaseId && isKnownToModule(merchantBaseId)) {
    const buyers = _collectBuyerCandidates(merchantBaseId, extraBuyers);
    for (const buyer of buyers) {
      const buyerUuid = buyer.uuid;
      if (!buyerUuid) continue;
      if (manualUuids.has(buyerUuid) || (buyer.id && manualActorIds.has(buyer.id))) continue;
      const rep = resolveAttitude(merchantBaseId, buyer.id);
      if (rep === null || rep === undefined) continue;
      const mods = calcPriceModifiers(rep);
      if (mods.buyPriceModifier === 1 && mods.sellPriceModifier === 1) continue;
      managedEntries.push({
        actorUuid: buyerUuid,
        actor: buyer.id!,
        buyPriceModifier: mods.buyPriceModifier,
        sellPriceModifier: mods.sellPriceModifier,
        override: false,
        fameosityManaged: true
      });
    }
  }

  const nextModifiers = [...manualEntries, ...managedEntries];
  if (_modifiersEqual(existing, nextModifiers)) return false;

  _syncingUuids.add(merchantUuid);
  try {
    await ip.API.updateItemPile(merchant, { actorPriceModifiers: nextModifiers });
    return true;
  } catch (err) {
    console.error(`${MODULE_ID} | Item Piles price sync failed for ${merchant.name}:`, err);
    return false;
  } finally {
    _syncingUuids.delete(merchantUuid);
  }
}

function _collectAllMerchants(): Actor[] {
  const seen = new Set<string>();
  const merchants: Actor[] = [];

  for (const actor of (game.actors ?? [])) {
    if (actor.uuid && !seen.has(actor.uuid) && isItemPileMerchant(actor)) {
      seen.add(actor.uuid);
      merchants.push(actor);
    }
  }

  for (const scene of (game.scenes ?? [])) {
    for (const token of scene.tokens) {
      if (token.actorLink) continue;
      const deltaFlags = (token.delta?.flags as Record<string, { data?: ItemPilesFlagData }> | undefined)?.[ITEM_PILES_ID]?.data;
      const tokenFlags = (token.flags as Record<string, { data?: ItemPilesFlagData }> | undefined)?.[ITEM_PILES_ID]?.data;
      const baseActor = token.actorId ? game.actors?.get(token.actorId) : undefined;
      const baseFlags = _getPileFlagData(baseActor);
      const enabled = deltaFlags?.enabled ?? tokenFlags?.enabled ?? baseFlags?.enabled;
      const type = deltaFlags?.type ?? tokenFlags?.type ?? baseFlags?.type;
      if (!enabled || type !== _merchantType()) continue;
      const synthActor = token.actor;
      if (synthActor?.uuid && !seen.has(synthActor.uuid) && isItemPileMerchant(synthActor)) {
        seen.add(synthActor.uuid);
        merchants.push(synthActor);
      }
    }
  }

  return merchants;
}

export async function syncItemPilesMerchants(extraBuyers: Actor[] = []): Promise<void> {
  if (!_isActiveGM() || !isItemPilesActive()) return;
  const merchants = _collectAllMerchants();
  for (const merchant of merchants) {
    await syncMerchant(merchant, extraBuyers);
  }
}

export function registerItemPilesIntegration(): void {
  if (_registered) return;
  if (!game.modules.get(ITEM_PILES_ID)?.active) return;
  _registered = true;

  const debouncedSync = foundry.utils.debounce(() => {
    void syncItemPilesMerchants();
  }, SYNC_DEBOUNCE_MS);
  _scheduleSync = debouncedSync;

  const events = [
    ReputationEvents.EVENTS.DATA_CHANGED,
    ReputationEvents.EVENTS.DATA_LOADED,
    ReputationEvents.EVENTS.SETTINGS_CHANGED,
    ReputationEvents.EVENTS.ACTOR_REP_CHANGED,
    ReputationEvents.EVENTS.RELATION_CHANGED,
    ReputationEvents.EVENTS.FACTION_CHANGED,
    ReputationEvents.EVENTS.MEMBER_CHANGED,
    ReputationEvents.EVENTS.AUTO_CHANGED
  ];
  for (const event of events) {
    ReputationEvents.on(event, debouncedSync);
  }

  Hooks.on('updateSetting', (setting: { key?: string }) => {
    const key = String(setting?.key ?? '');
    if (!key.startsWith(`${MODULE_ID}.`)) return;
    const name = key.slice(MODULE_ID.length + 1);
    if ([
      'enabled', 'min', 'max', 'hybridBalance',
      'itemPilesDiscounts', 'itemPilesMaxDiscount', 'itemPilesMaxMarkup'
    ].includes(name)) {
      debouncedSync();
    }
  });

  Hooks.on('updateActor', (actor: Actor, changes: Record<string, unknown>) => {
    if (!_isActiveGM()) return;
    if (actor.uuid && _syncingUuids.has(actor.uuid)) return;
    const flags = changes?.flags as Record<string, unknown> | undefined;
    if (flags && ITEM_PILES_ID in flags && isItemPileMerchant(actor)) {
      void syncMerchant(actor);
    }
  });

  Hooks.on('createActor', (actor: Actor) => {
    if (!_isActiveGM()) return;
    if (actor.id && Core.isPlayerCharacter(actor.id)) {
      debouncedSync();
    }
  });

  Hooks.on('createToken', (tokenDoc: TokenDocument) => {
    if (!_isActiveGM() || tokenDoc.actorLink) return;
    const synthActor = tokenDoc.actor;
    if (synthActor && isItemPileMerchant(synthActor)) {
      void syncMerchant(synthActor);
    }
  });

  Hooks.on('item-piles-preOpenInterface' as Parameters<typeof Hooks.on>[0], ((merchant: Actor, recipient: Actor | null) => {
    if (!_isActiveGM()) return;
    if (merchant && isItemPileMerchant(merchant)) {
      void syncMerchant(merchant, recipient ? [recipient] : []);
    }
  }) as unknown as Parameters<typeof Hooks.on>[1]);

  if (isItemPilesActive()) {
    void syncItemPilesMerchants();
  } else {
    Hooks.once('item-piles-ready' as Parameters<typeof Hooks.once>[0], (() => {
      void syncItemPilesMerchants();
    }) as unknown as Parameters<typeof Hooks.once>[1]);
  }
}

export function triggerItemPilesSync(): void {
  _scheduleSync?.();
}
