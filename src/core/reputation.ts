import { Faction, ModeValue, ModeFlags } from '../constants.js';
import * as Data from '../data.js';
import { ReputationEvents } from '../events.js';
import { getIndRel } from './relations.js';
import { getActorFactionRel } from './relations.js';
import { getFactionToFactionRel } from './relations.js';
import { isRelationHidden } from './visibility.js';

export type ReputationTargetType = 'actor' | 'faction';

export function getMode(id: string, type: ReputationTargetType): ModeValue {
  const data = Data.getData();
  const modes: ModeFlags = data.modeFlags || {};
  const key = type === 'faction' ? 'factions' : 'actors';
  return modes[key]?.[id] || 'manual';
}

export async function setMode(id: string, type: ReputationTargetType, mode: ModeValue): Promise<void> {
  const data = Data.getData();
  data.modeFlags ??= { actors: {}, factions: {} };
  const key = type === 'faction' ? 'factions' : 'actors';
  data.modeFlags[key] ??= {};

  if (mode === 'manual') {
    delete data.modeFlags[key]![id];
  } else {
    data.modeFlags[key]![id] = mode;
  }

  await Data.setData(data);
  ReputationEvents.emit(ReputationEvents.EVENTS.AUTO_CHANGED, { id, type, mode });
}

export function getRep(id: string, type: ReputationTargetType): number {
  const mode = getMode(id, type);

  switch (mode) {
    case 'auto':
      return type === 'actor' ? _calcAutoActor(id) : _calcAutoFaction(id);
    case 'hybrid':
      return type === 'actor' ? _calcHybridActor(id) : _calcHybridFaction(id);
    default:
      return type === 'actor' ? _getManualActor(id) : _getManualFaction(id);
  }
}

function _getParty(): Faction | null {
  const data = Data.getData();
  const partyId = data.activePartyId;
  if (!partyId) return null;
  return (data.factions || []).find(f => f.id === partyId && f.factionType === 'group') || null;
}

function _getPartyMembers(excludeId: string | null = null): string[] {
  const party = _getParty();
  if (!party) return [];
  // hidden-from-players members still count here: hiding must not change how the
  // GM's auto/hybrid reputation math works, only what players see
  return (party.members || []).filter(id => id !== excludeId);
}

/**
 * Shared cascade for an NPC's attitude toward a party:
 * personal opinion (explicit 0 = "no opinion" is skipped) -> faction stance -> null.
 */
export function partyAttitude(npcId: string, partyId: string | null): number | null {
  if (!partyId) return null;
  const data = Data.getData();
  const personal = data.actorFactionRelations?.[npcId]?.[partyId];
  if (personal !== undefined && personal !== 0) return personal;
  const faction = (data.factions || []).find(f => (f.members || []).includes(npcId));
  if (faction) {
    const inherited = getFactionToFactionRel(faction.id, partyId);
    if (inherited !== undefined) return inherited;
  }
  return personal !== undefined ? personal : null;
}

function _getManualActor(actorId: string): number {
  const party = _getParty();
  if (!party) return 0;
  return partyAttitude(actorId, party.id) ?? 0;
}

function _getManualFaction(factionId: string): number {
  const party = _getParty();
  if (!party) return 0;
  const data = Data.getData();
  const personal = data.factionToFactionRelations?.[factionId]?.[party.id];
  if (personal !== undefined && personal !== 0) return personal;
  return personal !== undefined ? personal : 0;
}

function _calcAutoActor(actorId: string): number {
  const members = _getPartyMembers(actorId);
  if (!members.length) return 0;
  let count = 0;
  let sum = 0;
  for (const memberId of members) {
    if (isRelationHidden('individual', actorId, memberId)) continue;
    sum += getIndRel(actorId, memberId);
    count++;
  }
  return count > 0 ? Math.round(sum / count) : 0;
}

function _calcAutoFaction(factionId: string): number {
  const data = Data.getData();
  const faction = (data.factions || []).find(f => f.id === factionId);
  if (!faction?.members?.length) return 0;

  const tracked = data.trackedActors || [];
  let totalWeight = 0;
  let weightedSum = 0;

  for (const memberId of faction.members) {
    if (!tracked.includes(memberId)) continue;
    const memberRep = getRep(memberId, 'actor');
    const rank = _getRankMultiplier(faction, memberId);
    weightedSum += memberRep * rank;
    totalWeight += rank;
  }

  return totalWeight > 0 ? Math.round(weightedSum / totalWeight) : 0;
}

function _calcHybridActor(actorId: string): number {
  const base = _getManualActor(actorId);
  const bonus = _calcHybridBonus(actorId);
  return Data.clamp(base + bonus);
}

function _getHybridAutoWeight(): number {
  const raw = Data.getSettings().hybridBalance;
  const pct = Number.isFinite(raw) ? Math.max(0, Math.min(100, raw)) : 50;
  return pct / 100;
}

function _calcHybridFaction(factionId: string): number {
  const base = _getManualFaction(factionId);
  const autoRep = _calcAutoFaction(factionId);
  const { max, min } = Data.getLimits();
  const maxBonus = Math.round((max - min) * 0.25);
  const diff = autoRep - base;
  const weight = _getHybridAutoWeight();
  const bonus = Math.round(Math.max(-maxBonus, Math.min(maxBonus, diff * weight)));
  return Data.clamp(base + bonus);
}

function _calcHybridBonus(actorId: string): number {
  const members = _getPartyMembers(actorId);
  if (!members.length) return 0;

  const base = _getManualActor(actorId);
  let count = 0;
  let sum = 0;
  for (const memberId of members) {
    if (isRelationHidden('individual', actorId, memberId)) continue;
    sum += getIndRel(actorId, memberId);
    count++;
  }
  if (!count) return 0;
  const avg = sum / count;

  const { max, min } = Data.getLimits();
  const maxBonus = Math.round((max - min) * 0.25);
  const diff = avg - base;
  const weight = _getHybridAutoWeight();
  return Math.round(Math.max(-maxBonus, Math.min(maxBonus, diff * weight)));
}

function _getRankMultiplier(faction: Faction, actorId: string): number {
  if (!faction.ranks?.length) return 1;
  const rankId = faction.memberRanks?.[actorId];
  if (!rankId) return 1;
  const rank = faction.ranks.find(r => r.id === rankId);
  return rank?.multiplier ?? 1;
}

export function isKnownToModule(actorId: string): boolean {
  const data = Data.getData();
  if ((data.trackedActors || []).includes(actorId)) return true;
  if ((data.factions || []).some(f => (f.members || []).includes(actorId))) return true;
  if (data.individualRelations?.[actorId]) return true;
  if (data.actorFactionRelations?.[actorId]) return true;
  return false;
}

function _factionIdOf(actorId: string): string | null {
  const faction = (Data.getData().factions || []).find(f => (f.members || []).includes(actorId));
  return faction?.id ?? null;
}

function _effectivePartyAttitude(npcId: string, partyId: string): number | null {
  const mode = getMode(npcId, 'actor');
  if (mode !== 'manual') {
    if (isKnownToModule(npcId) || partyAttitude(npcId, partyId) !== null) {
      return getRep(npcId, 'actor');
    }
    return null;
  }
  return partyAttitude(npcId, partyId);
}

/**
 * Shared cascade for an NPC's attitude toward a specific actor (or active party when refId is null):
 * 1. Direct individual relation (non-zero)
 * 2. Faction-to-faction stance (when refActor is not in active party)
 * 3. Effective attitude toward active party (respecting manual/auto/hybrid and faction inheritance)
 * 4. Explicit direct 0 if set, else null.
 */
export function resolveAttitude(npcId: string, refId: string | null = null): number | null {
  const data = Data.getData();
  const party = _getParty();

  if (refId && refId !== npcId) {
    const direct = data.individualRelations?.[npcId]?.[refId];
    if (direct !== undefined && direct !== 0) return direct;

    const inParty = Boolean(party && (party.members || []).includes(refId));
    if (!inParty) {
      const refFaction = _factionIdOf(refId);
      const npcFaction = _factionIdOf(npcId);
      if (refFaction && npcFaction && refFaction !== npcFaction) {
        const factionStance = data.factionToFactionRelations?.[npcFaction]?.[refFaction];
        if (factionStance !== undefined) return factionStance;
      }
    }

    if (party) {
      const partyVal = _effectivePartyAttitude(npcId, party.id);
      if (partyVal !== null && partyVal !== undefined) return partyVal;
    }
    return direct !== undefined ? direct : null;
  }

  return party ? _effectivePartyAttitude(npcId, party.id) : null;
}
