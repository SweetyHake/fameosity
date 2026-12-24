import { MODULE_ID, Faction } from '../constants.js';
import * as Data from '../data.js';
import { cleanName } from '../data.js';
import * as Actors from './actors.js';
import * as Relations from './relations.js';
import * as Factions from './factions.js';
import * as Visibility from './visibility.js';
import { getRep, getMode } from './reputation.js';
import { showRelationChangeNotification, showNotification } from './notifications.js';

export const NOTIFICATION_MODES = {
  FORCE: 'force',
  DEFAULT: 'default',
  NONE: 'none'
};

/**
 * Permissive shape accepted by the public API: a UUID/ID string, an Actor
 * document, a module faction object, or an explicit `{ type, id }` reference.
 */
interface ApiEntity {
  documentName?: string;
  id?: string | null;
  name?: string;
  members?: string[];
  type?: string;
  uuid?: string;
  img?: string | null;
}

/** Duck-typing view for the `item.constructor.documentName` check below. */
type ConstructorNameCarrier = { constructor?: { documentName?: string } };

export type EntityRef = string | ApiEntity;

export interface ResolvedEntity {
  type: 'actor' | 'faction';
  id: string;
  name: string;
  /** Original input the entity was resolved from; carried for API consumers. */
  entity: unknown;
}

export type RelationType = 'individual' | 'faction' | 'actorFaction' | 'factionToFaction';

export interface SetRepOptions {
  notification?: string;
  bidirectional?: boolean;
  setBaseRep?: boolean;
  addBaseRep?: boolean;
}

export interface RepChange {
  source: string;
  target?: string;
  type?: 'partyRep' | 'factionBaseRep';
  relationType?: RelationType | null;
  oldValue: number;
  newValue: number;
  delta: number;
}

export interface RepResults {
  sources: { type: string; id: string; name: string }[];
  targets: { type: string; id: string; name: string }[];
  changes: RepChange[];
}

function resolveEntities(input: EntityRef | EntityRef[] | null): ResolvedEntity[] {
  if (!input) return [];
  const list: EntityRef[] = Array.isArray(input) ? input : [input];

  const factionLabel = (f: { id?: string | null; name?: string | null }): string => {
    const raw = String(f.name ?? '');
    const cleaned = Data.cleanName(raw) || raw.trim();
    if (cleaned) return cleaned;
    const key = f.id && Data.getData().activePartyId === f.id ? 'ui.active-party' : 'factions.new-faction';
    return game.i18n.localize(`${MODULE_ID}.${key}`);
  };

  return list.map((item): ResolvedEntity | null => {
    if (typeof item === 'string') {
      const actor = game.actors!.get(item);
      if (actor) return { type: 'actor', id: item, name: Actors.getDisplayName(item), entity: actor };
      const faction = Factions.getFaction(item);
      if (faction) return { type: 'faction', id: item, name: factionLabel(faction), entity: faction };
      return null;
    }
    if (item?.documentName === 'Actor' || (item as unknown as ConstructorNameCarrier)?.constructor?.documentName === 'Actor') {
      return { type: 'actor', id: item.id as string, name: Actors.getDisplayName(item.id as string), entity: item };
    }
    if (item?.id && item?.name !== undefined && item?.members !== undefined) {
      return { type: 'faction', id: item.id, name: factionLabel(item), entity: item };
    }
    if (item?.type && item?.id) {
      if (item.type === 'actor') {
        const actor = game.actors!.get(item.id);
        return actor ? { type: 'actor', id: item.id, name: Actors.getDisplayName(item.id), entity: actor } : null;
      }
      if (item.type === 'faction') {
        const faction = Factions.getFaction(item.id);
        return faction ? { type: 'faction', id: item.id, name: factionLabel(faction), entity: faction } : null;
      }
    }
    return null;
  }).filter((e): e is ResolvedEntity => Boolean(e));
}

function getRelationType(sourceType: 'actor' | 'faction', targetType: 'actor' | 'faction'): RelationType | null {
  if (sourceType === 'actor' && targetType === 'actor') return 'individual';
  if (sourceType === 'faction' && targetType === 'actor') return 'faction';
  if (sourceType === 'actor' && targetType === 'faction') return 'actorFaction';
  if (sourceType === 'faction' && targetType === 'faction') return 'factionToFaction';
  return null;
}

async function getRelation(sourceType: 'actor' | 'faction', sourceId: string, targetType: 'actor' | 'faction', targetId: string): Promise<number> {
  const relType = getRelationType(sourceType, targetType);
  switch (relType) {
    case 'individual': return Relations.getIndRel(sourceId, targetId);
    case 'faction': return Relations.getFactionRel(sourceId, targetId);
    case 'actorFaction': return Relations.getActorFactionRel(sourceId, targetId);
    case 'factionToFaction': return Relations.getFactionToFactionRel(sourceId, targetId);
    default: return 0;
  }
}

async function applyRelation(sourceType: 'actor' | 'faction', sourceId: string, targetType: 'actor' | 'faction', targetId: string, value: number): Promise<void> {
  const relType = getRelationType(sourceType, targetType);
  const clamped = Data.clamp(value);
  switch (relType) {
    case 'individual': await Relations.setIndRel(sourceId, targetId, clamped); break;
    case 'faction': await Relations.setFactionRel(sourceId, targetId, clamped); break;
    case 'actorFaction': await Relations.setActorFactionRel(sourceId, targetId, clamped); break;
    case 'factionToFaction': await Relations.setFactionToFactionRel(sourceId, targetId, clamped); break;
  }
}

function shouldNotify(notificationMode: string, sourceType: 'actor' | 'faction', sourceId: string, targetType: 'actor' | 'faction', targetId: string): boolean {
  if (notificationMode === NOTIFICATION_MODES.NONE) return false;
  if (notificationMode === NOTIFICATION_MODES.FORCE) return true;
  if (Visibility.isHidden(sourceType, sourceId)) return false;
  if (Visibility.isHidden(targetType, targetId)) return false;
  const relType = getRelationType(sourceType, targetType);
  if (relType && Visibility.isRelationHidden(relType, sourceId, targetId)) return false;
  return true;
}

function getTargetPcId(targetType: 'actor' | 'faction', targetId: string): string | null {
  if (targetType === 'actor' && Actors.isPlayerCharacter(targetId)) return targetId;
  return null;
}

function collectOwnerIds(entityId: string): Set<string> {
  const ownerIds = new Set<string>();
  const actor = game.actors!.get(entityId);
  if (actor?.hasPlayerOwner) {
    Object.entries(actor.ownership || {})
      .filter(([userId, level]) => level === CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER && userId !== 'default')
      .forEach(([userId]) => ownerIds.add(userId));
  }
  return ownerIds;
}

function buildResults(sources: ResolvedEntity[], targets: ResolvedEntity[], changes: RepChange[]): RepResults {
  return {
    sources: sources.map(s => ({ type: s.type, id: s.id, name: s.name })),
    targets: targets.map(t => ({ type: t.type, id: t.id, name: t.name })),
    changes
  };
}

export async function setRep(sources: EntityRef | EntityRef[] | null, targets: EntityRef | EntityRef[] | null, value: number, options: SetRepOptions = {}): Promise<RepResults> {
  const {
    notification = NOTIFICATION_MODES.DEFAULT,
    bidirectional = false,
    setBaseRep = false
  } = options;

  const resolvedSources = resolveEntities(sources);
  const resolvedTargets = resolveEntities(targets);
  const changes: RepChange[] = [];

  if (setBaseRep && resolvedTargets.length === 0) {
    for (const source of resolvedSources) {
      if (source.type === 'actor') {
        const { getActiveParty } = await import('./party.js');
        const party = getActiveParty();
        if (!party) {
          ui.notifications.warn(game.i18n.localize(`${MODULE_ID}.remember.warn-no-party`));
          continue;
        }
        const oldValue = Relations.getActorFactionRel(source.id, party.id);
        const newValue = Data.clamp(value);
        await Relations.setActorFactionRel(source.id, party.id, newValue);
        const delta = newValue - oldValue;
        changes.push({ source: source.id, type: 'partyRep', oldValue, newValue, delta });
        if (delta !== 0 && notification !== NOTIFICATION_MODES.NONE) {
          notifyAllPlayers(source.name, party.name, delta, source.id);
        }
      } else if (source.type === 'faction') {
        const { getActiveParty } = await import('./party.js');
        const party = getActiveParty();
        if (!party) {
          ui.notifications.warn(game.i18n.localize(`${MODULE_ID}.remember.warn-no-party`));
          continue;
        }
        const oldValue = Relations.getFactionToFactionRel(source.id, party.id);
        const newValue = Data.clamp(value);
        await Relations.setFactionToFactionRel(source.id, party.id, newValue);
        const delta = newValue - oldValue;
        changes.push({ source: source.id, type: 'factionBaseRep', oldValue, newValue, delta });
        if (delta !== 0 && notification !== NOTIFICATION_MODES.NONE) {
          notifyAllPlayers(source.name, party.name, delta, null);
        }
      }
    }
    return buildResults(resolvedSources, resolvedTargets, changes);
  }

  for (const source of resolvedSources) {
    for (const target of resolvedTargets) {
      if (source.type === target.type && source.id === target.id) continue;
      const oldValue = await getRelation(source.type, source.id, target.type, target.id);
      const newValue = Data.clamp(value);
      await applyRelation(source.type, source.id, target.type, target.id, newValue);
      const delta = newValue - oldValue;
      changes.push({ source: source.id, target: target.id, relationType: getRelationType(source.type, target.type), oldValue, newValue, delta });

      if (delta !== 0 && shouldNotify(notification, source.type, source.id, target.type, target.id)) {
        if (_isActivePartyRelation(source, target)) {
          notifyAllPlayers(source.name, target.name, delta, source.type === 'actor' ? source.id : null);
        } else {
          const pcId = getTargetPcId(target.type, target.id);
          showRelationChangeNotification(source.name, target.name, delta, pcId, { sourceId: source.id, targetId: target.id, relationType: getRelationType(source.type, target.type) });
        }
      }

      if (bidirectional) {
        const reverseOld = await getRelation(target.type, target.id, source.type, source.id);
        const reverseNew = Data.clamp(value);
        await applyRelation(target.type, target.id, source.type, source.id, reverseNew);
        const reverseDelta = reverseNew - reverseOld;
        changes.push({ source: target.id, target: source.id, relationType: getRelationType(target.type, source.type), oldValue: reverseOld, newValue: reverseNew, delta: reverseDelta });

        if (reverseDelta !== 0 && shouldNotify(notification, target.type, target.id, source.type, source.id)) {
          if (_isActivePartyRelation(target, source)) {
            notifyAllPlayers(target.name, source.name, reverseDelta, target.type === 'actor' ? target.id : null);
          } else {
            const pcId = getTargetPcId(source.type, source.id);
            showRelationChangeNotification(target.name, source.name, reverseDelta, pcId, { sourceId: target.id, targetId: source.id, relationType: getRelationType(target.type, source.type) });
          }
        }
      }
    }
  }

  return buildResults(resolvedSources, resolvedTargets, changes);
}

export async function addRep(sources: EntityRef | EntityRef[] | null, targets: EntityRef | EntityRef[] | null, delta: number, options: SetRepOptions = {}): Promise<RepResults> {
  const {
    notification = NOTIFICATION_MODES.DEFAULT,
    bidirectional = false,
    addBaseRep = false
  } = options;

  const resolvedSources = resolveEntities(sources);
  const resolvedTargets = resolveEntities(targets);
  const changes: RepChange[] = [];

  if (addBaseRep && resolvedTargets.length === 0) {
    for (const source of resolvedSources) {
      if (source.type === 'actor') {
        const { getActiveParty } = await import('./party.js');
        const party = getActiveParty();
        if (!party) {
          ui.notifications.warn(game.i18n.localize(`${MODULE_ID}.remember.warn-no-party`));
          continue;
        }
        const oldValue = Relations.getActorFactionRel(source.id, party.id);
        const newValue = Data.clamp(oldValue + delta);
        await Relations.setActorFactionRel(source.id, party.id, newValue);
        const actualDelta = newValue - oldValue;
        changes.push({ source: source.id, type: 'partyRep', oldValue, newValue, delta: actualDelta });
        if (actualDelta !== 0 && notification !== NOTIFICATION_MODES.NONE) {
          notifyAllPlayers(source.name, party.name, actualDelta, source.id);
        }
      } else if (source.type === 'faction') {
        const { getActiveParty } = await import('./party.js');
        const party = getActiveParty();
        if (!party) {
          ui.notifications.warn(game.i18n.localize(`${MODULE_ID}.remember.warn-no-party`));
          continue;
        }
        const oldValue = Relations.getFactionToFactionRel(source.id, party.id);
        const newValue = Data.clamp(oldValue + delta);
        await Relations.setFactionToFactionRel(source.id, party.id, newValue);
        const actualDelta = newValue - oldValue;
        changes.push({ source: source.id, type: 'factionBaseRep', oldValue, newValue, delta: actualDelta });
        if (actualDelta !== 0 && notification !== NOTIFICATION_MODES.NONE) {
          notifyAllPlayers(source.name, party.name, actualDelta, null);
        }
      }
    }
    return buildResults(resolvedSources, resolvedTargets, changes);
  }

  for (const source of resolvedSources) {
    for (const target of resolvedTargets) {
      if (source.type === target.type && source.id === target.id) continue;
      const oldValue = await getRelation(source.type, source.id, target.type, target.id);
      const newValue = Data.clamp(oldValue + delta);
      await applyRelation(source.type, source.id, target.type, target.id, newValue);
      const actualDelta = newValue - oldValue;
      changes.push({ source: source.id, target: target.id, relationType: getRelationType(source.type, target.type), oldValue, newValue, delta: actualDelta });

      if (actualDelta !== 0 && shouldNotify(notification, source.type, source.id, target.type, target.id)) {
        if (_isActivePartyRelation(source, target)) {
          notifyAllPlayers(source.name, target.name, actualDelta, source.type === 'actor' ? source.id : null);
        } else {
          const pcId = getTargetPcId(target.type, target.id);
          showRelationChangeNotification(source.name, target.name, actualDelta, pcId, { sourceId: source.id, targetId: target.id, relationType: getRelationType(source.type, target.type) });
        }
      }

      if (bidirectional) {
        const reverseOld = await getRelation(target.type, target.id, source.type, source.id);
        const reverseNew = Data.clamp(reverseOld + delta);
        await applyRelation(target.type, target.id, source.type, source.id, reverseNew);
        const reverseDelta = reverseNew - reverseOld;
        changes.push({ source: target.id, target: source.id, relationType: getRelationType(target.type, source.type), oldValue: reverseOld, newValue: reverseNew, delta: reverseDelta });

        if (reverseDelta !== 0 && shouldNotify(notification, target.type, target.id, source.type, source.id)) {
          if (_isActivePartyRelation(target, source)) {
            notifyAllPlayers(target.name, source.name, reverseDelta, target.type === 'actor' ? target.id : null);
          } else {
            const pcId = getTargetPcId(source.type, source.id);
            showRelationChangeNotification(target.name, source.name, reverseDelta, pcId, { sourceId: target.id, targetId: source.id, relationType: getRelationType(target.type, source.type) });
          }
        }
      }
    }
  }

  return buildResults(resolvedSources, resolvedTargets, changes);
}

function _isActivePartyRelation(source: ResolvedEntity, target: ResolvedEntity): boolean {
  let partyId: string | null = null;
  try {
    const data = Data.getData();
    partyId = data.activePartyId;
  } catch { return false; }
  if (!partyId) return false;
  if (target.type === 'faction' && target.id === partyId) return true;
  if (source.type === 'faction' && source.id === partyId) return true;
  return false;
}

function notifyAllPlayers(sourceName: string, targetName: string, delta: number, sourceActorId: string | null): void {
  const locKey = delta > 0 ? `${MODULE_ID}.remember.relation-improved` : `${MODULE_ID}.remember.relation-worsened`;
  const message = game.i18n.format(locKey, { source: sourceName, target: targetName });

  game.socket!.emit(`module.${MODULE_ID}`, {
    type: "showNotification", message, delta
  });

  showNotification(message, delta);
}

export { getRep } from './reputation.js';
