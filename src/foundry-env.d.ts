import type { Tier, ReputationSettings, ReputationData, Faction, FactionRank, Location, ModeValue, HiddenRelationType, HiddenItems, EntityGroup, EntityInfoEntry } from './constants.js';
import type { EntityRef, RepResults, SetRepOptions, FactionInput } from './core/api.js';
import type { LocationInput } from './core/locations.js';
import type { SearchEntry } from './core/search.js';
import type { ReputationEvents } from './events.js';
import type { ReputationTargetType } from './core/reputation.js';
import type { PriceModifierResult } from './core/item-piles.js';
import type { SaveSource } from './data/cache.js';
import type { SyncSnapshot, SyncPatch, SyncPatchResult } from './core/sync-api.js';

/**
 * Public API surface exposed at `game.modules.get("fameosity").api`
 * (assembled by createModuleAPI in hooks.ts).
 */
export interface FameosityApi {
  apiVersion: number;
  setRep(sources: EntityRef | EntityRef[] | null, targets: EntityRef | EntityRef[] | null, value: number, options?: SetRepOptions): Promise<RepResults>;
  addRep(sources: EntityRef | EntityRef[] | null, targets: EntityRef | EntityRef[] | null, delta: number, options?: SetRepOptions): Promise<RepResults>;
  getRep(id: string, type: ReputationTargetType): number;
  NOTIFICATION_MODES: { FORCE: string; DEFAULT: string; NONE: string };
  showNotification(message: string, delta: number, ownerIds?: string[] | null): void;
  findByName(name: string, type?: string | null): SearchEntry | null;
  getTracked(): string[];
  addTracked(actorId: string): Promise<boolean>;
  removeTracked(actorId: string): Promise<boolean>;
  getDisplayName(actorId: string): string;
  getCustomName(actorId: string): string;
  setCustomName(actorId: string, name: string): Promise<void>;
  getPCs(): Actor[];
  isPlayerCharacter(actorId: string): boolean;
  getFactions(): Faction[];
  getFaction(factionId: string): Faction | null;
  addFaction(factionData: FactionInput): Promise<Faction>;
  updateFaction(factionId: string, updates: Partial<Faction>): Promise<Faction | null>;
  deleteFaction(factionId: string): Promise<boolean>;
  setFactionParent(factionId: string, parentId: string | null): Promise<boolean>;
  addFactionMember(factionId: string, actorId: string): Promise<boolean>;
  removeFactionMember(factionId: string, actorId: string): Promise<boolean>;
  getFactionRank(factionId: string, actorId: string): FactionRank | null;
  setMemberRank(factionId: string, actorId: string, rankId: string | null): Promise<void>;
  addFactionRank(factionId: string, rankData: Partial<FactionRank>): Promise<FactionRank | null>;
  updateFactionRank(factionId: string, rankId: string, updates: Partial<FactionRank>): Promise<FactionRank | null>;
  removeFactionRank(factionId: string, rankId: string): Promise<boolean>;
  reorderFactionRanks(factionId: string, rankIds: string[]): Promise<void>;
  getLocations(): Location[];
  getLocation(locationId: string): Location | null;
  addLocation(locationData: LocationInput): Promise<Location>;
  updateLocation(locationId: string, updates: Partial<Location>): Promise<Location | null>;
  deleteLocation(locationId: string): Promise<boolean>;
  setLocationParent(locationId: string, parentId: string | null): Promise<boolean>;
  addActorToLocation(locationId: string, actorId: string): Promise<boolean>;
  removeActorFromLocation(locationId: string, actorId: string): Promise<boolean>;
  addFactionToLocation(locationId: string, factionId: string): Promise<boolean>;
  removeFactionFromLocation(locationId: string, factionId: string): Promise<boolean>;
  getActiveParty(): Faction | null;
  getActivePartyId(): string | null;
  setActiveParty(factionId: string | null): Promise<boolean>;
  getRelation(type: HiddenRelationType, sourceId: string, targetId: string): number;
  getFactionToFactionRelations(): Record<string, Record<string, number>>;
  removeIndRel(fromId: string, toId: string): Promise<void>;
  removeFactionRel(factionId: string, pcId: string): Promise<void>;
  removeActorFactionRel(actorId: string, factionId: string): Promise<void>;
  removeFactionToFactionRel(factionId1: string, factionId2: string): Promise<void>;
  isHidden(type: string, id: string | null | undefined): boolean;
  setHidden(type: string, id: string, hide: boolean): Promise<void>;
  getHiddenItems(): HiddenItems;
  isRelationHidden(type: HiddenRelationType, entityId: string, targetId: string): boolean;
  toggleRelationHidden(type: HiddenRelationType, entityId: string, targetId: string): Promise<void>;
  toggleMemberHidden(factionId: string, actorId: string): Promise<void>;
  toggleLocationItemHidden(locationId: string, type: string, itemId: string): Promise<void>;
  getDescription(entityType: EntityGroup, entityId: string): string;
  setDescription(entityType: EntityGroup, entityId: string, description: string): Promise<void>;
  getEntityInfo(entityType: EntityGroup, entityId: string): EntityInfoEntry;
  setEntityInfo(entityType: EntityGroup, entityId: string, info: EntityInfoEntry): Promise<void>;
  getTiers(): Tier[];
  setTiers(tiers: Tier[], options?: { source?: SaveSource }): Promise<void>;
  getTier(value: number): Tier;
  getSettings(): ReputationSettings;
  setSettings(settings: Partial<ReputationSettings>, options?: { source?: SaveSource }): Promise<void>;
  getMode(id: string, type: ReputationTargetType): ModeValue;
  setMode(id: string, type: ReputationTargetType, mode: ModeValue): Promise<void>;
  introduceToParty(actorId: string, options?: { notify?: boolean }): Promise<boolean>;
  unintroduceFromParty(actorId: string): Promise<boolean>;
  togglePartyAcquaintance(actorId: string, options?: { notify?: boolean }): Promise<boolean>;
  isAcquaintedWithParty(actorId: string): boolean;
  isAcquainted(actorA: string, actorB: string): boolean;
  introduceActors(actorA: string, actorB: string, options?: { notify?: boolean }): Promise<boolean>;
  unintroduceActors(actorA: string, actorB: string): Promise<boolean>;
  toggleAcquaintance(actorA: string, actorB: string, options?: { notify?: boolean }): Promise<boolean>;
  openRelationsViewer(): void;
  openReputationSettings(): void;
  getMerchantPriceModifiers(merchantId: string, buyerId?: string | null): PriceModifierResult | null;
  syncItemPilesMerchants(): Promise<void>;
  exportSnapshot(): SyncSnapshot;
  applySyncPatch(patch: SyncPatch, options?: { silent?: boolean }): Promise<SyncPatchResult>;
  ReputationEvents: typeof ReputationEvents;
}

/**
 * Fameosity TypeScript environment.
 *
 * The module only runs its logic after Foundry's "ready" lifecycle point, so the
 * lifecycle-aware `game` global is declared fully initialized here.
 */
declare global {
  interface AssumeHookRan {
    ready: never;
  }

  /** Registered world/client settings of this module (see registerSettings in hooks.ts). */
  interface SettingConfig {
    "fameosity.reputationData": ReputationData;
    "fameosity.relationTiers": Tier[];
    "fameosity.reputationSettings": Partial<ReputationSettings>;
    "fameosity.enabled": boolean;
    "fameosity.min": number;
    "fameosity.max": number;
    "fameosity.tokenHud": boolean;
    "fameosity.displayMode": string;
    "fameosity.defaultActorMode": string;
    "fameosity.defaultFactionMode": string;
    "fameosity.dynamicDispositionColors": boolean;
    "fameosity.acquaintedNameplate": boolean;
    "fameosity.customNameplate": boolean;
    "fameosity.showstopperIntroAcquaint": boolean;
    "fameosity.hybridBalance": number;
    "fameosity.itemPilesDiscounts": boolean;
    "fameosity.itemPilesMaxDiscount": number;
    "fameosity.itemPilesMaxMarkup": number;
    "fameosity.settings-granular-migrated": boolean;
    "fameosity.repData-entities": Record<string, unknown>;
    "fameosity.repData-relations": Record<string, unknown>;
    "fameosity.repData-modes": Record<string, unknown>;
    "fameosity.repData-visibility": Record<string, unknown>;
    "fameosity.repData-content": Record<string, unknown>;
    "fameosity.repData-migrated": boolean;
    "fameosity.relationsViewerPosition": Record<string, unknown>;
    "fameosity.relationsViewerState": Record<string, unknown>;
    "fameosity.thumbnailMap": Record<string, string>;
  }
}

declare module "@league-of-foundry-developers/foundry-vtt-types/configuration" {
  interface ModuleConfig {
    "fameosity": {
      api: FameosityApi;
    };
  }
  interface RequiredModules {
    "fameosity": never;
  }
}

export {};
