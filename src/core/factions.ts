import { MODULE_ID, Faction, FactionRank, ModeValue } from '../constants.js';
import * as Data from '../data.js';
import { ReputationEvents } from '../events.js';
import { ReputationTargetType } from './reputation.js';

export { getValidChildFactionTypes } from './tree.js';

export type FactionInput = Partial<Pick<Faction, 'id' | 'name' | 'image' | 'factionType' | 'customTypeName' | 'parentId' | 'reputation' | 'members' | 'ranks' | 'memberRanks'>>;

export function getFactions(): Faction[] {
  return Data.getData().factions || [];
}

export function getFaction(factionId: string): Faction | null {
  return getFactions().find(f => f.id === factionId) || null;
}

export async function setFactions(factions: Faction[]): Promise<void> {
  const data = Data.getData();
  data.factions = factions;
  await Data.setData(data);
  ReputationEvents.emit(ReputationEvents.EVENTS.FACTION_CHANGED, { factions });
}

export async function addFaction(factionData: FactionInput): Promise<Faction> {
  const settings = Data.getSettings();
  const factions = getFactions();
  const newFaction: Faction = {
    id: factionData.id || foundry.utils.randomID(),
    name: factionData.name || game.i18n.localize(`${MODULE_ID}.factions.new-faction`),
    image: factionData.image || "icons/svg/mystery-man.svg",
    factionType: factionData.factionType || 'group',
    customTypeName: factionData.customTypeName || "",
    parentId: factionData.parentId || null,
    reputation: factionData.reputation ?? 0,
    members: factionData.members || [],
    ranks: factionData.ranks || [],
    memberRanks: factionData.memberRanks || {}
  };
  factions.push(newFaction);
  await setFactions(factions);
  const { setMode } = await import('./reputation.js');
  await setMode(newFaction.id, 'faction', settings.defaultFactionMode || 'manual');
  return newFaction;
}

export async function updateFaction(factionId: string, updates: Partial<Faction>): Promise<Faction | null> {
  const factions = getFactions();
  const faction = factions.find(f => f.id === factionId);
  if (!faction) return null;
  Object.assign(faction, updates);
  await setFactions(factions);
  return faction;
}

export async function deleteFaction(factionId: string): Promise<boolean> {
  const factions = getFactions();
  const index = factions.findIndex(f => f.id === factionId);
  if (index > -1) {
    factions.splice(index, 1);
    Data.cleanupEntityData('faction', factionId);
    await setFactions(factions);
    return true;
  }
  return false;
}

export async function setFactionParent(factionId: string, parentId: string | null): Promise<boolean> {
  const factions = getFactions();
  const faction = factions.find(f => f.id === factionId);
  if (!faction) return false;
  faction.parentId = parentId || null;
  await setFactions(factions);
  return true;
}

export async function addFactionMember(factionId: string, actorId: string): Promise<boolean> {
  const factions = getFactions();
  const faction = factions.find(f => f.id === factionId);
  if (!faction) return false;
  faction.members ??= [];
  if (!faction.members.includes(actorId)) {
    faction.members.push(actorId);
    await setFactions(factions);
    ReputationEvents.emit(ReputationEvents.EVENTS.MEMBER_CHANGED, { factionId, actorId, added: true });
    return true;
  }
  return false;
}

export async function removeFactionMember(factionId: string, actorId: string): Promise<boolean> {
  const factions = getFactions();
  const faction = factions.find(f => f.id === factionId);
  if (!faction?.members) return false;
  const index = faction.members.indexOf(actorId);
  if (index > -1) {
    faction.members.splice(index, 1);
    if (faction.memberRanks?.[actorId]) delete faction.memberRanks[actorId];
    await setFactions(factions);
    ReputationEvents.emit(ReputationEvents.EVENTS.MEMBER_CHANGED, { factionId, actorId, removed: true });
    return true;
  }
  return false;
}

interface RepModule {
  getRep: ((id: string, type: ReputationTargetType) => number) | null;
  getMode: ((id: string, type: ReputationTargetType) => ModeValue) | null;
}

let _repModule: RepModule | null = null;
function _getRepModule(): RepModule {
  if (!_repModule) {
    _repModule = { getRep: null, getMode: null };
    import('./reputation.js').then(m => {
      _repModule!.getRep = m.getRep;
      _repModule!.getMode = m.getMode;
    });
  }
  if (!_repModule.getRep) {
    const data = Data.getData();
    const partyId = data.activePartyId;
    return {
      getRep: (id: string, _type: ReputationTargetType) => {
        if (!partyId) return 0;
        return data.factionToFactionRelations?.[id]?.[partyId] ?? 0;
      },
      getMode: () => 'manual'
    };
  }
  return _repModule;
}

export function getFactionRank(factionId: string, actorId: string): FactionRank | null {
  const faction = getFaction(factionId);
  if (!faction?.ranks?.length) return null;
  const manualRankId = faction.memberRanks?.[actorId];
  if (!manualRankId) return null;
  return faction.ranks.find(r => r.id === manualRankId) || null;
}

export async function setMemberRank(factionId: string, actorId: string, rankId: string | null): Promise<void> {
  const factions = getFactions();
  const faction = factions.find(f => f.id === factionId);
  if (!faction) return;
  faction.memberRanks ??= {};
  if (rankId === null || rankId === '') {
    delete faction.memberRanks[actorId];
  } else {
    faction.memberRanks[actorId] = rankId;
  }
  await setFactions(factions);
  ReputationEvents.emit(ReputationEvents.EVENTS.RANK_CHANGED, { factionId, actorId, rankId });
}

export async function addFactionRank(factionId: string, rankData: Partial<FactionRank>): Promise<FactionRank | null> {
  const factions = getFactions();
  const faction = factions.find(f => f.id === factionId);
  if (!faction) return null;
  faction.ranks ??= [];
  const newRank: FactionRank = {
    id: foundry.utils.randomID(),
    name: rankData.name || game.i18n.localize(`${MODULE_ID}.ranks.new-rank`),
    minReputation: rankData.minReputation ?? 0,
    color: rankData.color || "#6a6a6a",
    multiplier: rankData.multiplier ?? 1
  };
  faction.ranks.push(newRank);
  await setFactions(factions);
  ReputationEvents.emit(ReputationEvents.EVENTS.RANK_CHANGED, { factionId, rank: newRank });
  return newRank;
}

export async function updateFactionRank(factionId: string, rankId: string, updates: Partial<FactionRank>): Promise<FactionRank | null> {
  const factions = getFactions();
  const faction = factions.find(f => f.id === factionId);
  if (!faction) return null;
  const rank = faction.ranks?.find(r => r.id === rankId);
  if (!rank) return null;
  Object.assign(rank, updates);
  await setFactions(factions);
  ReputationEvents.emit(ReputationEvents.EVENTS.RANK_CHANGED, { factionId, rankId, updates });
  return rank;
}

export async function removeFactionRank(factionId: string, rankId: string): Promise<boolean> {
  const factions = getFactions();
  const faction = factions.find(f => f.id === factionId);
  if (!faction?.ranks) return false;
  const index = faction.ranks.findIndex(r => r.id === rankId);
  if (index === -1) return false;
  faction.ranks.splice(index, 1);
  if (faction.memberRanks) {
    for (const actorId in faction.memberRanks) {
      if (faction.memberRanks[actorId] === rankId) delete faction.memberRanks[actorId];
    }
  }
  await setFactions(factions);
  ReputationEvents.emit(ReputationEvents.EVENTS.RANK_CHANGED, { factionId, rankId, removed: true });
  return true;
}

export async function reorderFactionRanks(factionId: string, rankIds: string[]): Promise<void> {
  const factions = getFactions();
  const faction = factions.find(f => f.id === factionId);
  if (!faction?.ranks) return;
  const reordered: FactionRank[] = [];
  for (const id of rankIds) {
    const rank = faction.ranks.find(r => r.id === id);
    if (rank) reordered.push(rank);
  }
  faction.ranks = reordered;
  await setFactions(factions);
  ReputationEvents.emit(ReputationEvents.EVENTS.RANK_CHANGED, { factionId, reordered: true });
}
