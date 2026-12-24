import { MODULE_ID, Faction, FactionRank, Location, Tier, ModeValue } from '../../constants.js';
import * as Data from '../../data.js';
import * as Core from '../../core/index.js';
import { TreeNode } from '../../core/tree.js';
import { getRep, getMode } from '../../core/reputation.js';
import { describeAttitudeSource } from '../../core/disposition-colors.js';

/** v14 types dropped `async` (enrichHTML is always async); the runtime ignores the flag. */
const ENRICH_OPTIONS = { async: true } as unknown as foundry.applications.ux.TextEditor.EnrichmentOptions;

const LOCATION_TYPES = [
  { id: 'continent', icon: 'fa-globe' },
  { id: 'country', icon: 'fa-flag' },
  { id: 'settlement', icon: 'fa-city' },
  { id: 'poi', icon: 'fa-map-pin' }
];

const FACTION_TYPES = [
  { id: 'organization', icon: 'fa-landmark' },
  { id: 'group', icon: 'fa-users' }
];

export { LOCATION_TYPES, FACTION_TYPES };

export interface TypeInfo {
  type: string;
  icon: string;
  name: string;
}

export function getLocationTypeInfo(locationType: string | undefined, customTypeName: string | undefined): TypeInfo {
  const type = LOCATION_TYPES.find(t => t.id === locationType) || LOCATION_TYPES[3]!;
  return {
    type: locationType || 'poi',
    icon: type.icon,
    name: customTypeName || game.i18n.localize(`${MODULE_ID}.types.location.${type.id}`)
  };
}

export function getFactionTypeInfo(factionType: string | undefined, customTypeName: string | undefined): TypeInfo {
  const type = FACTION_TYPES.find(t => t.id === factionType) || FACTION_TYPES[1]!;
  return {
    type: factionType || 'group',
    icon: type.icon,
    name: customTypeName || game.i18n.localize(`${MODULE_ID}.types.faction.${type.id}`)
  };
}

export function canEditActor(actorId: string): boolean {
  if (game.user.isGM) return true;
  const actor = game.actors!.get(actorId);
  return actor?.isOwner ?? false;
}

export function canOpenSheet(actorId: string): boolean {
  const actor = game.actors!.get(actorId);
  return actor?.isOwner ?? false;
}

export interface ActorRelationRow {
  pcId: string;
  pcName: string;
  pcImg: string | null | undefined;
  value: number;
  tier: Tier;
  hidden: boolean;
  targetHidden: boolean;
  isPC: boolean;
  online?: boolean;
  acquainted: boolean;
}

export interface ActorFactionRelationRow {
  factionId: string;
  factionName: string;
  factionImg: string;
  value: number;
  tier: Tier;
  isMember: boolean;
  memberHidden: boolean;
  rank: FactionRank | null;
  hidden: boolean;
  factionHidden: boolean;
}

export interface ActorViewData {
  id: string;
  name: string;
  originalName: string;
  customName: string;
  img: string | null | undefined;
  reputation: number;
  mode: ModeValue;
  tier: Tier;
  hidden: boolean;
  description: string;
  descriptionRaw: string;
  gmNotes: string;
  gmNotesRaw: string;
  hasGmNotes: boolean;
  partySourceTooltip: string;
  canEdit: boolean;
  isPC: boolean;
  isActivePartyMember: boolean;
  acquaintedWithParty: boolean;
  partyReputation: number | null;
  partyTier: Tier | null;
  hasActiveParty: boolean;
  activePartyName: string | null;
  relations: ActorRelationRow[];
  playerRelations: ActorRelationRow[];
  npcRelations: ActorRelationRow[];
  factionRelations: ActorFactionRelationRow[];
}

function _isActorOwnerOnline(actor: Actor | null | undefined): boolean {
  if (!actor) return false;
  return Object.entries(actor.ownership || {}).some(([userId, level]) => {
    if (userId === 'default') return false;
    const user = game.users.get(userId);
    return user && !user.isGM && level === CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER && user.active;
  });
}

/**
 * Biography fallback when the module has no description of its own.
 * dnd5e: only the player-visible part of the sheet biography (.public).
 */
function _getSystemBiography(actor: Actor): string {
  if (game.system?.id !== 'dnd5e') return '';
  const system = actor.system as { details?: { biography?: { public?: string } } } | undefined;
  return system?.details?.biography?.public || '';
}

export async function buildActorData(id: string, _min: number, _max: number, _pcs: Actor[], rawFactions: Faction[], isGM: boolean = game.user.isGM): Promise<ActorViewData | null> {
  const actor = game.actors!.get(id);
  if (!actor) return null;

  const mode = getMode(id, 'actor');
  const reputation = getRep(id, 'actor');
  const tier = Data.getTier(reputation);
  const hidden = Core.isHidden('actor', id);
  const descriptionRaw = Data.getDescription('actors', id) || _getSystemBiography(actor);
  const description = descriptionRaw
    ? await (foundry.applications.ux?.TextEditor?.implementation ?? TextEditor).enrichHTML(descriptionRaw, { ...ENRICH_OPTIONS, relativeTo: actor })
    : '';
  const gmNotesRaw = isGM ? (Data.getEntityInfo('actors', id).gm || '') : '';
  const gmNotes = gmNotesRaw
    ? await (foundry.applications.ux?.TextEditor?.implementation ?? TextEditor).enrichHTML(gmNotesRaw, { ...ENRICH_OPTIONS, relativeTo: actor })
    : '';
  const hasGmNotes = Boolean(gmNotesRaw.trim());
  const partySourceTooltip = isGM ? describeAttitudeSource(id) : '';
  const isPC = Core.isPlayerCharacter(id);
  const activeParty = Core.getActiveParty();
  const activePartyMembers = activeParty ? new Set(activeParty.members || []) : null;
  const isActivePartyMember = activePartyMembers ? activePartyMembers.has(id) : false;
  const acquaintedWithParty = !isActivePartyMember && Core.isAcquaintedWithParty(id);

  let partyReputation: number | null = null;
  let partyTier: Tier | null = null;
  const hasActiveParty = !!activeParty;

  if (activeParty && !isActivePartyMember) {
    partyReputation = reputation;
    partyTier = tier;
  }

  const pcRelations: ActorRelationRow[] = [];
  const npcRelations: ActorRelationRow[] = [];
  const allTracked = Core.getTracked();
  const data = Data.getData();
  const indRels = data.individualRelations || {};

  for (const targetId of allTracked) {
    if (targetId === id) continue;
    // "hide from players" never hides anything from the GM — rows stay visible, dimmed via targetHidden
    const targetHidden = Core.isHidden('actor', targetId);
    if (targetHidden && !isGM) continue;
    const targetActor = game.actors!.get(targetId);
    if (!targetActor) continue;

    const targetIsPC = Core.isPlayerCharacter(targetId);
    const isTargetPartyMember = activePartyMembers ? activePartyMembers.has(targetId) : targetIsPC;
    const value = Core.getIndRel(id, targetId);
    const relationExists = indRels[id]?.[targetId] !== undefined;

    if (isTargetPartyMember) {
      const targetOwnerOnline = _isActorOwnerOnline(targetActor);
      pcRelations.push({
        pcId: targetId,
        pcName: Core.getDisplayName(targetId),
        pcImg: targetActor.img,
        value,
        tier: Data.getTier(value),
        hidden: Core.isRelationHidden('individual', id, targetId),
        targetHidden,
        isPC: targetIsPC,
        online: targetOwnerOnline,
        acquainted: Core.isAcquainted(id, targetId)
      });
    } else {
      const relHidden = Core.isRelationHidden('individual', id, targetId);
      if (!relationExists && !relHidden) continue;

      const targetOwnerOnline = _isActorOwnerOnline(targetActor);
      npcRelations.push({
        pcId: targetId,
        pcName: Core.getDisplayName(targetId),
        pcImg: targetActor.img,
        value,
        tier: Data.getTier(value),
        hidden: relHidden,
        targetHidden,
        isPC: targetIsPC,
        online: targetOwnerOnline,
        acquainted: true
      });
    }
  }

  pcRelations.sort((a, b) => a.pcName.localeCompare(b.pcName));
  npcRelations.sort((a, b) => a.pcName.localeCompare(b.pcName));

  const actorFacRels = data.actorFactionRelations || {};
  const factionRelations = rawFactions.map(faction => {
    const value = Core.getActorFactionRel(id, faction.id);
    const isMember = (faction.members || []).includes(id);
    const relHidden = Core.isRelationHidden('actorFaction', id, faction.id);
    const relationExists = actorFacRels[id]?.[faction.id] !== undefined;

    if (!relationExists && !isMember && !relHidden) return null;

    const row: ActorFactionRelationRow = {
      factionId: faction.id, factionName: Data.cleanName(faction.name), factionImg: faction.image,
      value, tier: Data.getTier(value), isMember,
      memberHidden: Core.isMemberHidden(faction.id, id),
      rank: isMember ? Core.getFactionRank(faction.id, id) : null,
      hidden: relHidden,
      factionHidden: Core.isHidden('faction', faction.id)
    };
    return row;
  }).filter((row): row is ActorFactionRelationRow => Boolean(row));

  factionRelations.sort((a, b) => a.factionName.localeCompare(b.factionName));

  return {
    id, name: Core.getDisplayName(id), originalName: Data.cleanName(actor.name ?? ""),
    customName: Core.getCustomName(id), img: actor.img,
    reputation, mode, tier, hidden, description, descriptionRaw,
    gmNotes, gmNotesRaw, hasGmNotes, partySourceTooltip,
    canEdit: canEditActor(id), isPC, isActivePartyMember, acquaintedWithParty,
    partyReputation, partyTier, hasActiveParty,
    activePartyName: activeParty ? (Data.cleanName(activeParty.name) || activeParty.name.trim() || null) : null,
    relations: [...pcRelations, ...npcRelations],
    playerRelations: pcRelations, npcRelations, factionRelations
  };
}

export interface FactionActorRelationRow {
  pcId: string;
  pcName: string;
  pcImg: string | null | undefined;
  value: number;
  tier: Tier;
  hidden: boolean;
  targetHidden: boolean;
  isPC: boolean;
}

export interface FactionToFactionRelationRow {
  targetFactionId: string;
  targetFactionName: string;
  targetFactionImg: string;
  value: number;
  tier: Tier;
  hidden: boolean;
  targetHidden: boolean;
}

export interface FactionMemberRow {
  id: string;
  name: string;
  img: string | null | undefined;
  rank: FactionRank | null;
  manualRankId: string | null;
  hidden: boolean;
  actorHidden: boolean;
  sourceName: string | null;
  sourceFactionId: string;
  tier: Tier;
}

export interface FactionViewData extends Omit<Faction, 'members'> {
  name: string;
  reputation: number;
  mode: ModeValue;
  tier: Tier;
  members: FactionMemberRow[];
  hidden: boolean;
  typeInfo: TypeInfo;
  description: string;
  descriptionRaw: string;
  gmNotes: string;
  gmNotesRaw: string;
  hasGmNotes: boolean;
  partyReputation: number | null;
  partyTier: Tier | null;
  hasActiveParty: boolean;
  activePartyName: string | null;
  factionRels: FactionActorRelationRow[];
  factionPcRels: FactionActorRelationRow[];
  factionNpcRels: FactionActorRelationRow[];
  factionToFactionRels: FactionToFactionRelationRow[];
  hasRanks: boolean;
  isPartyActive: boolean;
  isGroup: boolean;
}

export async function buildFactionData(faction: Faction, _pcs: Actor[], _min: number, _max: number, isGM: boolean): Promise<FactionViewData> {
  const mode = getMode(faction.id, 'faction');
  const reputation = getRep(faction.id, 'faction');
  const tier = Data.getTier(reputation);
  const hidden = Core.isHidden('faction', faction.id);
  const typeInfo = getFactionTypeInfo(faction.factionType, faction.customTypeName);
  const descriptionRaw = Data.getDescription('factions', faction.id);
  const description = descriptionRaw
    ? await (foundry.applications.ux?.TextEditor?.implementation ?? TextEditor).enrichHTML(descriptionRaw, ENRICH_OPTIONS)
    : '';
  const gmNotesRaw = isGM ? (Data.getEntityInfo('factions', faction.id).gm || '') : '';
  const gmNotes = gmNotesRaw
    ? await (foundry.applications.ux?.TextEditor?.implementation ?? TextEditor).enrichHTML(gmNotesRaw, ENRICH_OPTIONS)
    : '';
  const hasGmNotes = Boolean(gmNotesRaw.trim());
  const isPartyActive = Core.isActiveParty(faction.id);
  const isGroup = faction.factionType === 'group';
  const activeParty = Core.getActiveParty();
  const activePartyMembers = activeParty ? new Set(activeParty.members || []) : null;

  let partyReputation: number | null = null;
  let partyTier: Tier | null = null;
  const hasActiveParty = !!activeParty;

  if (activeParty && !isPartyActive) {
    partyReputation = reputation;
    partyTier = tier;
  }

  const memberSet = new Set(faction.members || []);
  const pcRels: FactionActorRelationRow[] = [];
  const npcRels: FactionActorRelationRow[] = [];
  const allTracked = Core.getTracked();
  const data = Data.getData();
  const facRels = data.factionRelations || {};

  for (const targetId of allTracked) {
    if (memberSet.has(targetId)) continue;
    // same GM rule as actor relations: hidden targets stay listed for the GM, dimmed
    const targetHidden = Core.isHidden('actor', targetId);
    if (targetHidden && !isGM) continue;
    const targetActor = game.actors!.get(targetId);
    if (!targetActor) continue;

    const value = Core.getFactionRel(faction.id, targetId);
    const targetIsPC = Core.isPlayerCharacter(targetId);
    const isActiveMember = activePartyMembers ? activePartyMembers.has(targetId) : targetIsPC;
    const relationExists = facRels[faction.id]?.[targetId] !== undefined;

    if (isActiveMember) {
      pcRels.push({
        pcId: targetId, pcName: Core.getDisplayName(targetId), pcImg: targetActor.img,
        value, tier: Data.getTier(value),
        hidden: Core.isRelationHidden('faction', faction.id, targetId),
        targetHidden,
        isPC: targetIsPC
      });
    } else {
      const relHidden = Core.isRelationHidden('faction', faction.id, targetId);
      if (!relationExists && !relHidden) continue;

      npcRels.push({
        pcId: targetId, pcName: Core.getDisplayName(targetId), pcImg: targetActor.img,
        value, tier: Data.getTier(value),
        hidden: relHidden,
        targetHidden,
        isPC: targetIsPC
      });
    }
  }

  pcRels.sort((a, b) => a.pcName.localeCompare(b.pcName));
  npcRels.sort((a, b) => a.pcName.localeCompare(b.pcName));

  const allFactions = Core.getFactions();
  const facToFacRels = data.factionToFactionRelations || {};

  const factionToFactionRels = allFactions
    .filter(f => f.id !== faction.id)
    .map(f => {
      const value = Core.getFactionToFactionRel(faction.id, f.id);
      const relHidden = Core.isRelationHidden('factionToFaction', faction.id, f.id);
      const relationExists = facToFacRels[faction.id]?.[f.id] !== undefined;

      if (!relationExists && !relHidden) return null;

      const row: FactionToFactionRelationRow = {
        targetFactionId: f.id, targetFactionName: Data.cleanName(f.name),
        targetFactionImg: f.image || 'icons/svg/mystery-man.svg',
        value, tier: Data.getTier(value),
        hidden: relHidden,
        targetHidden: Core.isHidden('faction', f.id)
      };
      return row;
    }).filter((row): row is FactionToFactionRelationRow => Boolean(row));

  factionToFactionRels.sort((a, b) => a.targetFactionName.localeCompare(b.targetFactionName));

  const partyId = Core.getActivePartyId();
  const members: FactionMemberRow[] = (faction.members || []).map(id => {
    const actorHidden = Core.isHidden('actor', id);
    if (actorHidden && !isGM) return null;
    const actor = game.actors!.get(id);
    if (!actor) return null;
    const memberRep = partyId ? Core.getActorFactionRel(id, partyId) : 0;
    const row: FactionMemberRow = {
      id, name: Core.getDisplayName(id), img: actor.img,
      rank: Core.getFactionRank(faction.id, id),
      manualRankId: faction.memberRanks?.[id] || null,
      hidden: Core.isMemberHidden(faction.id, id),
      actorHidden,
      sourceName: null, sourceFactionId: faction.id,
      tier: Data.getTier(memberRep)
    };
    return row;
  }).filter((row): row is FactionMemberRow => Boolean(row));

  if (faction.factionType === 'organization') {
    const descendantGroups = _getDescendantFactions(allFactions, faction.id);
    const existingMemberIds = new Set(members.map(m => m.id));
    for (const childFac of descendantGroups) {
      for (const childMemberId of (childFac.members || [])) {
        if (existingMemberIds.has(childMemberId)) continue;
        const childActorHidden = Core.isHidden('actor', childMemberId);
        if (childActorHidden && !isGM) continue;
        const actor = game.actors!.get(childMemberId);
        if (!actor) continue;
        existingMemberIds.add(childMemberId);
        const memberRep = partyId ? Core.getActorFactionRel(childMemberId, partyId) : 0;
        members.push({
          id: childMemberId, name: Core.getDisplayName(childMemberId), img: actor.img,
          rank: Core.getFactionRank(childFac.id, childMemberId),
          manualRankId: childFac.memberRanks?.[childMemberId] || null,
          hidden: Core.isMemberHidden(childFac.id, childMemberId),
          actorHidden: childActorHidden,
          sourceName: Data.cleanName(childFac.name), sourceFactionId: childFac.id,
          tier: Data.getTier(memberRep)
        });
      }
    }
  }

  members.sort((a, b) => a.name.localeCompare(b.name));

  return {
    ...faction, name: Data.cleanName(faction.name), reputation, mode, tier, members, hidden, typeInfo, description, descriptionRaw,
    gmNotes, gmNotesRaw, hasGmNotes,
    partyReputation, partyTier, hasActiveParty,
    activePartyName: activeParty ? (Data.cleanName(activeParty.name) || activeParty.name.trim() || null) : null,
    factionRels: [...pcRels, ...npcRels],
    factionPcRels: pcRels, factionNpcRels: npcRels,
    factionToFactionRels,
    hasRanks: (faction.ranks || []).length > 0,
    isPartyActive, isGroup
  };
}

function _getDescendantFactions(allFactions: Faction[], parentId: string): Faction[] {
  const result: Faction[] = [];
  const children = allFactions.filter(f => f.parentId === parentId);
  for (const child of children) {
    result.push(child);
    result.push(..._getDescendantFactions(allFactions, child.id));
  }
  return result;
}

export interface LocationFactionListItem extends Omit<Faction, 'members'> {
  hidden?: boolean;
  typeInfo?: TypeInfo;
  locItemHidden: boolean;
  sourceName: string | null;
  sourceLocationId: string;
}

export interface LocationActorListItem {
  id: string;
  name: string;
  img: string | null | undefined;
  isTracked: boolean;
  locItemHidden: boolean;
  hidden?: boolean;
  sourceName: string | null;
  sourceLocationId: string;
  isPC?: boolean;
  tier?: Tier;
}

export interface LocationViewData extends Location {
  name: string;
  factionsList: LocationFactionListItem[];
  actorsList: LocationActorListItem[];
  factionCount: number;
  actorCount: number;
  hidden: boolean;
  typeInfo: TypeInfo;
  description: string;
  descriptionRaw: string;
  gmNotes: string;
  gmNotesRaw: string;
  hasGmNotes: boolean;
  controlledByFaction: { id: string; name: string; image: string } | null;
}

export async function buildLocationData(loc: Location, allFactions: FactionViewData[], allActors: ActorViewData[], isGM: boolean): Promise<LocationViewData> {
  const hidden = Core.isHidden('location', loc.id);
  const typeInfo = getLocationTypeInfo(loc.locationType, loc.customTypeName);
  const descriptionRaw = Data.getDescription('locations', loc.id);
  const description = descriptionRaw
    ? await (foundry.applications.ux?.TextEditor?.implementation ?? TextEditor).enrichHTML(descriptionRaw, ENRICH_OPTIONS)
    : '';
  const gmNotesRaw = isGM ? (Data.getEntityInfo('locations', loc.id).gm || '') : '';
  const gmNotes = gmNotesRaw
    ? await (foundry.applications.ux?.TextEditor?.implementation ?? TextEditor).enrichHTML(gmNotesRaw, ENRICH_OPTIONS)
    : '';
  const hasGmNotes = Boolean(gmNotesRaw.trim());

  let controlledByFaction: { id: string; name: string; image: string } | null = null;
  if (loc.controlledBy) {
    const fac = allFactions.find(f => f.id === loc.controlledBy);
    if (fac) {
      controlledByFaction = { id: fac.id, name: fac.name, image: fac.image || 'icons/svg/mystery-man.svg' };
    }
  }

  const factionsList: LocationFactionListItem[] = (loc.factions || []).map(fId => {
    const faction = allFactions.find(f => f.id === fId);
    if (!faction) return null;
    const row: LocationFactionListItem = { ...faction, locItemHidden: Core.isLocationItemHidden(loc.id, 'faction', fId), sourceName: null, sourceLocationId: loc.id };
    return row;
  }).filter((row): row is LocationFactionListItem => Boolean(row));

  const actorsList: LocationActorListItem[] = (loc.actors || []).map(aId => {
    const tracked = allActors.find(a => a.id === aId);
    const locItemHidden = Core.isLocationItemHidden(loc.id, 'actor', aId);
    if (tracked) {
      const trackedRow: LocationActorListItem = { ...tracked, isTracked: true, locItemHidden, sourceName: null, sourceLocationId: loc.id };
      return trackedRow;
    }
    const actor = game.actors!.get(aId);
    if (!actor) return null;
    const rep = Core.getActorFactionRel(aId, Core.getActivePartyId() as string);
    const row: LocationActorListItem = {
      id: aId, name: Core.getDisplayName(aId), img: actor.img,
      isTracked: false, locItemHidden, hidden: Core.isHidden('actor', aId),
      sourceName: null, sourceLocationId: loc.id,
      isPC: Core.isPlayerCharacter(aId),
      tier: Data.getTier(rep)
    };
    return row;
  }).filter((row): row is LocationActorListItem => Boolean(row));

  const allLocs = Core.getLocations();
  const ancestors = Core.getAncestorLocations(allLocs, loc.id);

  for (const parentLoc of ancestors) {
    const parentName = parentLoc.name;
    for (const fId of (parentLoc.factions || [])) {
      if (factionsList.some(f => f.id === fId)) continue;
      const faction = allFactions.find(f => f.id === fId);
      if (!faction) continue;
      factionsList.push({
        ...faction,
        locItemHidden: Core.isLocationItemHidden(parentLoc.id, 'faction', fId),
        sourceName: parentName,
        sourceLocationId: parentLoc.id
      });
    }
  }

  factionsList.sort((a, b) => a.name.localeCompare(b.name));
  actorsList.sort((a, b) => a.name.localeCompare(b.name));

  return {
    ...loc, name: Data.cleanName(loc.name), factionsList, actorsList,
    factionCount: factionsList.length, actorCount: actorsList.length,
    hidden, typeInfo, description, descriptionRaw, gmNotes, gmNotesRaw, hasGmNotes, controlledByFaction
  };
}

export interface MerchantPriceBadge {
  kind: 'discount' | 'markup';
  label: string;
  tooltip: string;
}

export type EntityDetail =
  | (LocationViewData & { entityType: 'location'; canAddChild: boolean; isEditingDescription?: boolean; descTab?: 'public' | 'gm' })
  | (FactionViewData & { entityType: 'faction'; canAddChild: boolean; image: string; isEditingDescription?: boolean; descTab?: 'public' | 'gm' })
  | (ActorViewData & { entityType: 'actor'; canOpenSheet: boolean; priceBadge?: MerchantPriceBadge | null; isEditingDescription?: boolean; descTab?: 'public' | 'gm' });

function _buildMerchantPriceBadge(actorId: string, buyerId: string | null): MerchantPriceBadge | null {
  if (!Core.isItemPilesActive()) return null;
  const actor = game.actors?.get(actorId);
  if (!actor || !Core.isItemPileMerchant(actor)) return null;
  const mods = Core.getMerchantPriceModifiers(actorId, buyerId);
  if (!mods || (mods.buyDeltaPct === 0 && mods.sellDeltaPct === 0)) return null;
  const fmtPct = (v: number) => (v > 0 ? `+${v}%` : v < 0 ? `−${Math.abs(v)}%` : '0%');
  const kind: 'discount' | 'markup' = mods.buyDeltaPct <= 0 ? 'discount' : 'markup';
  const label = fmtPct(mods.buyDeltaPct);
  const tooltip = game.i18n.format(`${MODULE_ID}.tooltips.merchant-price-modifier`, {
    buy: fmtPct(mods.buyDeltaPct),
    sell: fmtPct(mods.sellDeltaPct)
  });
  return { kind, label, tooltip };
}

export function buildDetail(app: unknown, type: string, id: string, allLocations: TreeNode<LocationViewData>[], allFactions: TreeNode<FactionViewData>[], allActors: ActorViewData[]): EntityDetail | null {
  if (type === 'location') {
    const loc = allLocations.find(l => l.id === id);
    if (!loc) return null;
    const validChildren = Core.getValidChildLocationTypes(loc.locationType || loc.typeInfo?.type);
    return { ...loc, entityType: 'location', canAddChild: validChildren.length > 0 };
  }
  if (type === 'faction') {
    const fac = allFactions.find(f => f.id === id);
    if (!fac) return null;
    const validChildren = Core.getValidChildFactionTypes(fac.factionType || fac.typeInfo?.type);
    return { ...fac, entityType: 'faction', canAddChild: validChildren.length > 0, image: fac.image || 'icons/svg/mystery-man.svg' };
  }
  if (type === 'actor') {
    const act = allActors.find(a => a.id === id);
    if (!act) return null;
    const buyerId = (app as { selectedCharacterId?: string | null } | null)?.selectedCharacterId ?? null;
    const priceBadge = act.isActivePartyMember ? null : _buildMerchantPriceBadge(id, buyerId);
    return { ...act, entityType: 'actor', canOpenSheet: canOpenSheet(id), priceBadge };
  }
  return null;
}
