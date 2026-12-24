export const MODULE_ID = "fameosity";

// ─── Root data model ─────────────────────────────────────────────────────────
// Shapes mirror DEFAULT_DATA below. Fields the code defends against with
// `?.` / `??=` / `|| {}` are optional: stored settings may predate them.

export type ReputationMode = 'auto' | 'hybrid';
export type ModeValue = ReputationMode | 'manual';

export interface Tier {
  name: string;
  minValue: number;
  color: string;
}

export interface FactionRank {
  id: string;
  name: string;
  minReputation: number;
  color: string;
  multiplier: number;
}

export interface Faction {
  id: string;
  name: string;
  image: string;
  factionType: string;
  customTypeName: string;
  parentId: string | null;
  reputation: number;
  members?: string[];
  ranks?: FactionRank[];
  memberRanks?: Record<string, string>;
}

export interface Location {
  id: string;
  name: string;
  image: string;
  locationType: string;
  customTypeName: string;
  parentId: string | null;
  factions?: string[];
  actors?: string[];
  controlledBy?: string;
}

export interface EntityInfoEntry {
  public: string;
  gm: string;
  perPlayer: Record<string, string>;
}

export type EntityGroup = 'actors' | 'factions' | 'locations';

export interface EntityInfoStore {
  actors?: Record<string, EntityInfoEntry>;
  factions?: Record<string, EntityInfoEntry>;
  locations?: Record<string, EntityInfoEntry>;
}

export interface DescriptionStore {
  actors?: Record<string, string>;
  factions?: Record<string, string>;
  locations?: Record<string, string>;
}

export interface ModeFlags {
  actors?: Record<string, ReputationMode>;
  factions?: Record<string, ReputationMode>;
}

export interface HiddenItems {
  factions?: string[];
  actors?: string[];
  locations?: string[];
}

export type HiddenRelationType = 'individual' | 'faction' | 'actorFaction' | 'factionToFaction';

export interface HiddenRelationMaps {
  individual?: Record<string, Record<string, boolean>>;
  faction?: Record<string, Record<string, boolean>>;
  actorFaction?: Record<string, Record<string, boolean>>;
  factionToFaction?: Record<string, Record<string, boolean>>;
}

export interface HiddenLocationItems {
  factions?: Record<string, string[]>;
  actors?: Record<string, string[]>;
}

export type ReputationData = {
  actors: Record<string, number>;
  factions?: Faction[];
  trackedActors?: string[];
  individualRelations?: Record<string, Record<string, number>>;
  factionRelations?: Record<string, Record<string, number>>;
  actorFactionRelations?: Record<string, Record<string, number>>;
  factionToFactionRelations?: Record<string, Record<string, number>>;
  modeFlags?: ModeFlags;
  hiddenItems?: HiddenItems;
  hiddenRelations?: HiddenRelationMaps;
  hiddenMembers?: Record<string, string[]>;
  hiddenLocationItems?: HiddenLocationItems;
  actorNames?: Record<string, string>;
  locations?: Location[];
  entityInfo?: EntityInfoStore;
  descriptions?: DescriptionStore;
  activePartyId: string | null;
  /** Legacy pre-modeFlags fields, removed by migrateData in hooks.ts */
  autoFlags?: { actors?: string[]; factions?: string[] };
  hybridFlags?: { actors?: string[]; factions?: string[] };
}

// ─── Socket protocol ─────────────────────────────────────────────────────────

export const SOCKET_TYPES = {
  SHOW_NOTIFICATION: "showNotification",
  UPDATE_DATA: "updateData",
  REQUEST_DATA_UPDATE: "requestDataUpdate",
  SET_IND_REL: "setIndRel",
  SET_FACTION_REL: "setFactionRel",
  SET_ACTOR_FACTION_REL: "setActorFactionRel",
  SET_CUSTOM_NAME: "setCustomName",
  SET_FACTION_TO_FACTION_REL: "setFactionToFactionRel"
} as const;

/** Messages emitted on `module.fameosity` that carry a `type` discriminator. */
export type SocketRequest =
  | { type: typeof SOCKET_TYPES.SHOW_NOTIFICATION; message: string; delta: number }
  | { type: typeof SOCKET_TYPES.UPDATE_DATA; data: ReputationData }
  | { type: typeof SOCKET_TYPES.REQUEST_DATA_UPDATE; data: ReputationData; requestId: string; userId: string }
  | { type: typeof SOCKET_TYPES.SET_IND_REL; fromId: string; toId: string; value: number; requestId: string; userId: string }
  | { type: typeof SOCKET_TYPES.SET_FACTION_REL; factionId: string; pcId: string; value: number; requestId: string; userId: string }
  | { type: typeof SOCKET_TYPES.SET_ACTOR_FACTION_REL; actorId: string; factionId: string; value: number; requestId: string; userId: string }
  | { type: typeof SOCKET_TYPES.SET_CUSTOM_NAME; actorId: string; name: string; requestId: string; userId: string }
  | { type: typeof SOCKET_TYPES.SET_FACTION_TO_FACTION_REL; factionId1: string; factionId2: string; value: number; requestId: string; userId: string };

/** RPC responses emitted back on the same channel (no `type` field). */
export type SocketResponse =
  | { type?: undefined; requestId: string; success: true; result?: unknown }
  | { type?: undefined; requestId: string; success: false; error?: string };

export type SocketMessage = SocketRequest | SocketResponse;

// ─── Defaults ────────────────────────────────────────────────────────────────

export interface RememberConfig {
  displayDuration: number;
  fadeInDuration: number;
  fadeOutDuration: number;
  positionTop: string;
  positionLeft: string;
  sound: string | null;
  soundVolume: number;
}

export const CONFIG_REMEMBER: RememberConfig = {
  displayDuration: 3500,
  fadeInDuration: 600,
  fadeOutDuration: 400,
  positionTop: "80px",
  positionLeft: "120px",
  sound: null,
  soundVolume: 0.5
};

export interface TierKey {
  nameKey: string;
  minValue: number;
  color: string;
}

export const DEFAULT_TIER_KEYS: TierKey[] = [
  { nameKey: "tiers.nemesis", minValue: -80, color: "#8b0000" },
  { nameKey: "tiers.hostile", minValue: -50, color: "#c45a2a" },
  { nameKey: "tiers.unfriendly", minValue: -30, color: "#b89a3a" },
  { nameKey: "tiers.wary", minValue: -10, color: "#7a7a6a" },
  { nameKey: "tiers.neutral", minValue: 10, color: "#717171" },
  { nameKey: "tiers.friendly", minValue: 30, color: "#659365" },
  { nameKey: "tiers.allied", minValue: 50, color: "#3a9a3a" },
  { nameKey: "tiers.devoted", minValue: 80, color: "#2a7a9a" }
];

export interface ReputationSettings {
  enabled: boolean;
  tokenHud: boolean;
  displayMode: string;
  min: number;
  max: number;
  defaultActorMode: ModeValue;
  defaultFactionMode: ModeValue;
  dynamicDispositionColors: boolean;
  acquaintedNameplate: boolean;
  customNameplate: boolean;
  showstopperIntroAcquaint: boolean;
  hybridBalance: number;
  itemPilesDiscounts: boolean;
  itemPilesMaxDiscount: number;
  itemPilesMaxMarkup: number;
}

export const DEFAULT_SETTINGS: ReputationSettings = {
  enabled: true,
  tokenHud: true,
  displayMode: "show",
  min: -100,
  max: 100,
  defaultActorMode: "manual",
  defaultFactionMode: "manual",
  dynamicDispositionColors: true,
  acquaintedNameplate: true,
  customNameplate: true,
  showstopperIntroAcquaint: true,
  hybridBalance: 50,
  itemPilesDiscounts: true,
  itemPilesMaxDiscount: 25,
  itemPilesMaxMarkup: 50
};

export const DEFAULT_DATA: ReputationData = {
  actors: {},
  factions: [],
  trackedActors: [],
  individualRelations: {},
  factionRelations: {},
  actorFactionRelations: {},
  factionToFactionRelations: {},
  modeFlags: {
    actors: {},
    factions: {}
  },
  hiddenItems: {
    factions: [],
    actors: [],
    locations: []
  },
  hiddenRelations: {
    individual: {},
    faction: {},
    actorFaction: {},
    factionToFaction: {}
  },
  hiddenMembers: {},
  hiddenLocationItems: {
    factions: {},
    actors: {}
  },
  actorNames: {},
  locations: [],
  entityInfo: {},
  descriptions: {
    actors: {},
    factions: {},
    locations: {}
  },
  activePartyId: null
};

export type SegmentName = 'repData-entities' | 'repData-relations' | 'repData-modes' | 'repData-visibility' | 'repData-content';

export const DATA_SEGMENTS: Record<SegmentName, string[]> = {
  'repData-entities': ['factions', 'locations', 'trackedActors', 'actors', 'actorNames', 'activePartyId'],
  'repData-relations': ['individualRelations', 'factionRelations', 'actorFactionRelations', 'factionToFactionRelations'],
  'repData-modes': ['modeFlags'],
  'repData-visibility': ['hiddenItems', 'hiddenRelations', 'hiddenMembers', 'hiddenLocationItems'],
  'repData-content': ['entityInfo', 'descriptions']
};
