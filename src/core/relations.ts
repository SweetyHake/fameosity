import { MODULE_ID, SOCKET_TYPES, HiddenRelationType } from '../constants.js';
import * as Data from '../data.js';
import { ReputationEvents } from '../events.js';

export function getIndRel(fromId: string, toId: string): number {
  return Data.getData().individualRelations?.[fromId]?.[toId] ?? 0;
}

export async function setIndRel(fromId: string, toId: string, value: number): Promise<void> {
  const oldValue = getIndRel(fromId, toId);
  const clampedValue = Data.clamp(value);

  const data = Data.getData();
  data.individualRelations ??= {};
  data.individualRelations[fromId] ??= {};
  data.individualRelations[fromId]![toId] = clampedValue;
  ReputationEvents.emit(ReputationEvents.EVENTS.RELATION_CHANGED, { npcId: fromId, pcId: toId, oldValue, newValue: clampedValue });

  if (!game.user.isGM) {
    Data.requestOperation(SOCKET_TYPES.SET_IND_REL, { fromId, toId, value: clampedValue })
      .catch(err => console.warn(`${MODULE_ID} | Sync failed:`, err));
    return;
  }

  await Data.setData(data);
}

export function getFactionRel(factionId: string, pcId: string): number {
  return Data.getData().factionRelations?.[factionId]?.[pcId] ?? 0;
}

export async function setFactionRel(factionId: string, pcId: string, value: number): Promise<void> {
  const oldValue = getFactionRel(factionId, pcId);
  const clampedValue = Data.clamp(value);

  const data = Data.getData();
  data.factionRelations ??= {};
  data.factionRelations[factionId] ??= {};
  data.factionRelations[factionId]![pcId] = clampedValue;
  ReputationEvents.emit(ReputationEvents.EVENTS.RELATION_CHANGED, { factionId, pcId, oldValue, newValue: clampedValue, type: 'faction' });

  if (!game.user.isGM) {
    Data.requestOperation(SOCKET_TYPES.SET_FACTION_REL, { factionId, pcId, value: clampedValue })
      .catch(err => console.warn(`${MODULE_ID} | Sync failed:`, err));
    return;
  }

  await Data.setData(data);
}

export function getActorFactionRel(actorId: string, factionId: string): number {
  return Data.getData().actorFactionRelations?.[actorId]?.[factionId] ?? 0;
}

export async function setActorFactionRel(actorId: string, factionId: string, value: number): Promise<void> {
  const oldValue = getActorFactionRel(actorId, factionId);
  const clampedValue = Data.clamp(value);

  const data = Data.getData();
  data.actorFactionRelations ??= {};
  data.actorFactionRelations[actorId] ??= {};
  data.actorFactionRelations[actorId]![factionId] = clampedValue;
  ReputationEvents.emit(ReputationEvents.EVENTS.RELATION_CHANGED, { actorId, factionId, oldValue, newValue: clampedValue, type: 'actor-faction' });

  if (!game.user.isGM) {
    Data.requestOperation(SOCKET_TYPES.SET_ACTOR_FACTION_REL, { actorId, factionId, value: clampedValue })
      .catch(err => console.warn(`${MODULE_ID} | Sync failed:`, err));
    return;
  }

  await Data.setData(data);
}

export function getFactionToFactionRel(factionId1: string, factionId2: string): number {
  return Data.getData().factionToFactionRelations?.[factionId1]?.[factionId2] ?? 0;
}

export function getRelation(type: HiddenRelationType, sourceId: string, targetId: string): number {
  switch (type) {
    case 'individual': return getIndRel(sourceId, targetId);
    case 'faction': return getFactionRel(sourceId, targetId);
    case 'actorFaction': return getActorFactionRel(sourceId, targetId);
    case 'factionToFaction': return getFactionToFactionRel(sourceId, targetId);
    default: return 0;
  }
}

export function getFactionToFactionRelations(): Record<string, Record<string, number>> {
  const source = Data.getData().factionToFactionRelations || {};
  const copy: Record<string, Record<string, number>> = {};
  for (const [fromId, map] of Object.entries(source)) {
    if (map && typeof map === 'object') copy[fromId] = { ...map };
  }
  return copy;
}

export async function setFactionToFactionRel(factionId1: string, factionId2: string, value: number): Promise<void> {
  const oldValue = getFactionToFactionRel(factionId1, factionId2);
  const clampedValue = Data.clamp(value);

  const data = Data.getData();
  data.factionToFactionRelations ??= {};
  data.factionToFactionRelations[factionId1] ??= {};
  data.factionToFactionRelations[factionId1]![factionId2] = clampedValue;
  ReputationEvents.emit(ReputationEvents.EVENTS.RELATION_CHANGED, { factionId1, factionId2, oldValue, newValue: clampedValue, type: 'faction-to-faction' });

  if (!game.user.isGM) {
    Data.requestOperation(SOCKET_TYPES.SET_FACTION_TO_FACTION_REL, { factionId1, factionId2, value: clampedValue })
      .catch(err => console.warn(`${MODULE_ID} | Sync failed:`, err));
    return;
  }

  await Data.setData(data);
}

export async function removeIndRel(fromId: string, toId: string): Promise<void> {
  const data = Data.getData();
  if (data.individualRelations?.[fromId]) {
    delete data.individualRelations[fromId]![toId];
    if (Object.keys(data.individualRelations[fromId]!).length === 0) {
      delete data.individualRelations[fromId];
    }
  }
  await Data.setData(data);
  ReputationEvents.emit(ReputationEvents.EVENTS.RELATION_CHANGED, { npcId: fromId, pcId: toId, removed: true });
}

export async function removeFactionRel(factionId: string, pcId: string): Promise<void> {
  const data = Data.getData();
  if (data.factionRelations?.[factionId]) {
    delete data.factionRelations[factionId]![pcId];
    if (Object.keys(data.factionRelations[factionId]!).length === 0) {
      delete data.factionRelations[factionId];
    }
  }
  await Data.setData(data);
  ReputationEvents.emit(ReputationEvents.EVENTS.RELATION_CHANGED, { factionId, pcId, removed: true, type: 'faction' });
}

export async function removeActorFactionRel(actorId: string, factionId: string): Promise<void> {
  const data = Data.getData();
  if (data.actorFactionRelations?.[actorId]) {
    delete data.actorFactionRelations[actorId]![factionId];
    if (Object.keys(data.actorFactionRelations[actorId]!).length === 0) {
      delete data.actorFactionRelations[actorId];
    }
  }
  await Data.setData(data);
  ReputationEvents.emit(ReputationEvents.EVENTS.RELATION_CHANGED, { actorId, factionId, removed: true, type: 'actor-faction' });
}

export async function removeFactionToFactionRel(factionId1: string, factionId2: string): Promise<void> {
  const data = Data.getData();
  if (data.factionToFactionRelations?.[factionId1]) {
    delete data.factionToFactionRelations[factionId1]![factionId2];
    if (Object.keys(data.factionToFactionRelations[factionId1]!).length === 0) {
      delete data.factionToFactionRelations[factionId1];
    }
  }
  await Data.setData(data);
  ReputationEvents.emit(ReputationEvents.EVENTS.RELATION_CHANGED, { factionId1, factionId2, removed: true, type: 'faction-to-faction' });
}

export function isAcquainted(actorA: string, actorB: string): boolean {
  if (!actorA || !actorB || actorA === actorB) return false;
  const ind = Data.getData().individualRelations;
  return ind?.[actorA]?.[actorB] !== undefined || ind?.[actorB]?.[actorA] !== undefined;
}

export async function introduceActors(
  actorA: string,
  actorB: string,
  options: { notify?: boolean } = {}
): Promise<boolean> {
  if (!actorA || !actorB || actorA === actorB) return false;

  const { getTracked, addTracked, ensureImportant, getDisplayName } = await import('./actors.js');
  const dataBefore = Data.getData();
  const hasAB = dataBefore.individualRelations?.[actorA]?.[actorB] !== undefined;
  const hasBA = dataBefore.individualRelations?.[actorB]?.[actorA] !== undefined;
  const wasAcquainted = hasAB || hasBA;
  const trackedSet = new Set(getTracked());
  const hiddenSet = new Set(dataBefore.hiddenItems?.actors || []);

  if (hasAB && hasBA && trackedSet.has(actorA) && trackedSet.has(actorB) && !hiddenSet.has(actorA) && !hiddenSet.has(actorB)) {
    return false;
  }

  for (const id of [actorA, actorB]) {
    const actor = game.actors!.get(id);
    if (actor && !getTracked().includes(id)) {
      if (!actor.hasPlayerOwner) void ensureImportant(actor);
      await addTracked(id);
    }
  }

  const data = Data.getData();
  data.hiddenItems ??= { factions: [], actors: [], locations: [] };
  if (Array.isArray(data.hiddenItems.actors)) {
    data.hiddenItems.actors = data.hiddenItems.actors.filter(id => id !== actorA && id !== actorB);
  }

  data.individualRelations ??= {};
  data.individualRelations[actorA] ??= {};
  if (data.individualRelations[actorA]![actorB] === undefined) {
    data.individualRelations[actorA]![actorB] = 0;
  }
  data.individualRelations[actorB] ??= {};
  if (data.individualRelations[actorB]![actorA] === undefined) {
    data.individualRelations[actorB]![actorA] = 0;
  }

  await Data.setData(data);
  ReputationEvents.emit(ReputationEvents.EVENTS.RELATION_CHANGED, { npcId: actorA, pcId: actorB, introduced: true });

  if (options.notify !== false && !wasAcquainted) {
    const { showAcquaintanceNotification } = await import('./notifications.js');
    showAcquaintanceNotification(getDisplayName(actorA), getDisplayName(actorB));
  }
  return true;
}

export async function unintroduceActors(actorA: string, actorB: string): Promise<boolean> {
  if (!actorA || !actorB || actorA === actorB) return false;
  if (!isAcquainted(actorA, actorB)) return false;

  const data = Data.getData();
  if (data.individualRelations?.[actorA]) {
    delete data.individualRelations[actorA]![actorB];
    if (Object.keys(data.individualRelations[actorA]!).length === 0) {
      delete data.individualRelations[actorA];
    }
  }
  if (data.individualRelations?.[actorB]) {
    delete data.individualRelations[actorB]![actorA];
    if (Object.keys(data.individualRelations[actorB]!).length === 0) {
      delete data.individualRelations[actorB];
    }
  }

  await Data.setData(data);
  ReputationEvents.emit(ReputationEvents.EVENTS.RELATION_CHANGED, { npcId: actorA, pcId: actorB, unintroduced: true });
  return true;
}

export async function toggleAcquaintance(
  actorA: string,
  actorB: string,
  options: { notify?: boolean } = {}
): Promise<boolean> {
  if (isAcquainted(actorA, actorB)) {
    await unintroduceActors(actorA, actorB);
    return false;
  }
  await introduceActors(actorA, actorB, options);
  return true;
}

export function isAcquaintedWithParty(actorId: string): boolean {
  const data = Data.getData();
  const partyId = data.activePartyId;
  if (!partyId) return false;
  const party = (data.factions || []).find(f => f.id === partyId && f.factionType === 'group');
  if (!party) return false;
  if (!(data.trackedActors || []).includes(actorId)) return false;
  if ((data.hiddenItems?.actors || []).includes(actorId)) return false;
  const members = (party.members || []).filter(m => m !== actorId);
  if (members.length === 0) {
    return data.actorFactionRelations?.[actorId]?.[partyId] !== undefined;
  }
  return members.every(memberId => isAcquainted(actorId, memberId));
}

export async function introduceToParty(actorId: string, options: { notify?: boolean } = {}): Promise<boolean> {
  const { getActiveParty } = await import('./party.js');
  const activeParty = getActiveParty();
  if (!activeParty) {
    ui.notifications.warn(game.i18n.localize(`${MODULE_ID}.remember.warn-no-party`));
    return false;
  }

  if (isAcquaintedWithParty(actorId)) {
    return false;
  }

  const { getTracked, addTracked, ensureImportant, getDisplayName } = await import('./actors.js');
  const actor = game.actors!.get(actorId);
  if (actor && !getTracked().includes(actorId)) {
    if (!actor.hasPlayerOwner) void ensureImportant(actor);
    await addTracked(actorId);
  }

  const data = Data.getData();
  data.hiddenItems ??= { factions: [], actors: [], locations: [] };
  if (Array.isArray(data.hiddenItems.actors)) {
    data.hiddenItems.actors = data.hiddenItems.actors.filter(id => id !== actorId);
  }

  data.actorFactionRelations ??= {};
  data.actorFactionRelations[actorId] ??= {};
  if (data.actorFactionRelations[actorId]![activeParty.id] === undefined) {
    data.actorFactionRelations[actorId]![activeParty.id] = 0;
  }

  const partyMembers = (activeParty.members || []).filter(m => m !== actorId);
  data.individualRelations ??= {};

  for (const memberId of partyMembers) {
    data.individualRelations[actorId] ??= {};
    if (data.individualRelations[actorId]![memberId] === undefined) {
      data.individualRelations[actorId]![memberId] = 0;
    }

    data.individualRelations[memberId] ??= {};
    if (data.individualRelations[memberId]![actorId] === undefined) {
      data.individualRelations[memberId]![actorId] = 0;
    }
  }

  await Data.setData(data);
  ReputationEvents.emit(ReputationEvents.EVENTS.RELATION_CHANGED, { npcId: actorId, introduced: true });

  if (options.notify !== false) {
    const { showAcquaintanceNotification } = await import('./notifications.js');
    const partyLabel = Data.cleanName(activeParty.name) || activeParty.name.trim() || game.i18n.localize(`${MODULE_ID}.ui.active-party`);
    showAcquaintanceNotification(getDisplayName(actorId), partyLabel);
  }
  return true;
}

export async function unintroduceFromParty(actorId: string): Promise<boolean> {
  const { getActiveParty } = await import('./party.js');
  const activeParty = getActiveParty();
  if (!activeParty) return false;

  const data = Data.getData();
  let changed = false;

  if (data.actorFactionRelations?.[actorId]?.[activeParty.id] !== undefined) {
    delete data.actorFactionRelations[actorId]![activeParty.id];
    if (Object.keys(data.actorFactionRelations[actorId]!).length === 0) {
      delete data.actorFactionRelations[actorId];
    }
    changed = true;
  }

  const partyMembers = (activeParty.members || []).filter(m => m !== actorId);
  for (const memberId of partyMembers) {
    if (data.individualRelations?.[actorId]?.[memberId] !== undefined) {
      delete data.individualRelations[actorId]![memberId];
      if (Object.keys(data.individualRelations[actorId]!).length === 0) {
        delete data.individualRelations[actorId];
      }
      changed = true;
    }
    if (data.individualRelations?.[memberId]?.[actorId] !== undefined) {
      delete data.individualRelations[memberId]![actorId];
      if (Object.keys(data.individualRelations[memberId]!).length === 0) {
        delete data.individualRelations[memberId];
      }
      changed = true;
    }
  }

  if (!changed) return false;

  await Data.setData(data);
  ReputationEvents.emit(ReputationEvents.EVENTS.RELATION_CHANGED, { npcId: actorId, unintroduced: true });
  return true;
}

export async function togglePartyAcquaintance(
  actorId: string,
  options: { notify?: boolean } = {}
): Promise<boolean> {
  if (isAcquaintedWithParty(actorId)) {
    await unintroduceFromParty(actorId);
    return false;
  }
  return introduceToParty(actorId, options);
}
