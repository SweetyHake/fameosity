import {
  MODULE_ID,
  Faction,
  FactionRank,
  Location,
  ModeValue,
  ReputationData,
  ReputationSettings,
  Tier,
  HiddenRelationType
} from '../constants.js';
import * as Data from '../data.js';
import { getMode } from './reputation.js';
import { getPCs, isPlayerCharacter } from './actors.js';
import { isHidden, isRelationHidden } from './visibility.js';

export type SyncEntityKind = 'faction' | 'location' | 'actor';

export interface SyncStateSettings {
  min: number;
  max: number;
  hybridBalance: number;
  displayMode: string;
  defaultActorMode: ModeValue;
  defaultFactionMode: ModeValue;
}

export interface SyncStateData {
  active_party_uid: string;
  settings: SyncStateSettings;
  tiers: Tier[];
}

export interface SyncFactionExtra {
  members: string[];
  hiddenMembers: string[];
  ranks: FactionRank[];
  memberRanks: Record<string, string>;
}

export interface SyncLocationExtra {
  factions: string[];
  actors: string[];
  hiddenFactions: string[];
  hiddenActors: string[];
}

export interface SyncActorExtra {
  playerOwner: string;
  classes: string;
  sheet_bio_html: string;
}

export interface SyncEntityRecord {
  uid: string;
  kind: SyncEntityKind;
  name: string;
  custom_name: string;
  subtype: string;
  custom_type_name: string;
  parent_uid: string;
  controlled_by_uid: string;
  rep_mode: ModeValue;
  is_tracked: boolean;
  is_pc: boolean;
  foundry_actor_id: string;
  image_ref: string;
  description_html: string;
  gm_notes_html: string;
  hidden: boolean;
  extra: SyncFactionExtra | SyncLocationExtra | SyncActorExtra | Record<string, unknown>;
}

export interface SyncRelationRecord {
  rel_type: HiddenRelationType;
  source_uid: string;
  target_uid: string;
  value: number;
  hidden: boolean;
}

export interface SyncSnapshot {
  version: number;
  world: {
    id: string;
    title: string;
  };
  state: SyncStateData;
  entities: SyncEntityRecord[];
  relations: SyncRelationRecord[];
}

export interface SyncPatchEntityOp {
  op: 'upsert' | 'delete';
  uid: string;
  kind: SyncEntityKind;
  fields?: Partial<SyncEntityRecord>;
}

export interface SyncPatchRelationOp {
  op: 'upsert' | 'delete';
  rel_type: HiddenRelationType;
  source_uid: string;
  target_uid: string;
  value?: number;
  hidden?: boolean;
}

export interface SyncPatch {
  state?: Partial<SyncStateData>;
  entities?: SyncPatchEntityOp[];
  relations?: SyncPatchRelationOp[];
}

export interface SyncPatchResult {
  appliedEntities: number;
  deletedEntities: number;
  appliedRelations: number;
  deletedRelations: number;
  stateUpdated: boolean;
}

function _uniqueStrings(list: unknown): string[] {
  if (!Array.isArray(list)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const v of list) {
    if (typeof v !== 'string' || !v || seen.has(v)) continue;
    seen.add(v);
    out.push(v);
  }
  return out;
}

function _getActorOwnerName(actor: Actor | undefined): string {
  if (!actor?.ownership) return '';
  for (const [uid, level] of Object.entries(actor.ownership)) {
    if (uid === 'default') continue;
    const user = game.users.get(uid);
    if (user && !user.isGM && level === CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER) {
      return user.name || '';
    }
  }
  return '';
}

function _getActorClasses(actor: Actor | undefined): string {
  if (!actor) return '';
  const items = (actor as unknown as { items?: Iterable<{ type?: string; name?: string; system?: { levels?: number } }> }).items;
  if (!items) return '';
  const parts: string[] = [];
  for (const it of items) {
    if (it?.type === 'class' && it.name) {
      const lvl = it.system?.levels;
      parts.push(lvl ? `${it.name} ${lvl}` : it.name);
    }
  }
  return parts.join(' / ');
}

function _getActorSheetBio(actor: Actor | undefined): string {
  if (!actor) return '';
  const sys = actor.system as { details?: { biography?: { public?: string; value?: string } } } | undefined;
  const bio = sys?.details?.biography?.public ?? '';
  return typeof bio === 'string' ? bio : '';
}

function _collectMentionedActorIds(data: ReputationData): string[] {
  const ids = new Set<string>();
  const add = (id: unknown) => {
    if (typeof id === 'string' && id) ids.add(id);
  };

  for (const id of data.trackedActors || []) add(id);
  for (const pc of getPCs()) add(pc.id);
  for (const fac of data.factions || []) {
    for (const m of fac.members || []) add(m);
  }
  for (const loc of data.locations || []) {
    for (const a of loc.actors || []) add(a);
  }
  for (const [fromId, map] of Object.entries(data.individualRelations || {})) {
    add(fromId);
    for (const toId of Object.keys(map || {})) add(toId);
  }
  for (const map of Object.values(data.factionRelations || {})) {
    for (const pcId of Object.keys(map || {})) add(pcId);
  }
  for (const actorId of Object.keys(data.actorFactionRelations || {})) {
    add(actorId);
  }
  for (const actorId of Object.keys(data.actorNames || {})) add(actorId);
  for (const actorId of Object.keys(data.descriptions?.actors || {})) add(actorId);
  for (const actorId of Object.keys(data.entityInfo?.actors || {})) add(actorId);

  return Array.from(ids);
}

/**
 * Export a normalized, sync-ready snapshot of all Fameosity data (including
 * untracked actors referenced by parties, factions, locations or relations).
 */
export function exportSnapshot(): SyncSnapshot {
  const data = Data.getData();
  const settings = Data.getSettings();
  const tiers = Data.getTiers();
  const trackedSet = new Set(data.trackedActors || []);
  const entities: SyncEntityRecord[] = [];

  for (const f of data.factions || []) {
    const members = _uniqueStrings(f.members || []);
    const hiddenMembers = _uniqueStrings(data.hiddenMembers?.[f.id] || []);
    const ranks: FactionRank[] = Array.isArray(f.ranks)
      ? f.ranks.map(r => ({
          id: String(r.id || ''),
          name: String(r.name || ''),
          minReputation: Number.isFinite(r.minReputation) ? r.minReputation : 0,
          color: String(r.color || '#6a6a6a'),
          multiplier: Number.isFinite(r.multiplier) ? r.multiplier : 1
        }))
      : [];
    const memberRanks: Record<string, string> = {};
    if (f.memberRanks && typeof f.memberRanks === 'object') {
      for (const [aid, rid] of Object.entries(f.memberRanks)) {
        if (aid && typeof rid === 'string' && rid) memberRanks[aid] = rid;
      }
    }

    entities.push({
      uid: f.id,
      kind: 'faction',
      name: f.name || '',
      custom_name: '',
      subtype: f.factionType || 'group',
      custom_type_name: f.customTypeName || '',
      parent_uid: f.parentId || '',
      controlled_by_uid: '',
      rep_mode: getMode(f.id, 'faction'),
      is_tracked: true,
      is_pc: false,
      foundry_actor_id: '',
      image_ref: f.image || '',
      description_html: data.descriptions?.factions?.[f.id] || '',
      gm_notes_html: game.user.isGM ? (data.entityInfo?.factions?.[f.id]?.gm || '') : '',
      hidden: isHidden('faction', f.id),
      extra: {
        members,
        hiddenMembers,
        ranks,
        memberRanks
      }
    });
  }

  for (const loc of data.locations || []) {
    entities.push({
      uid: loc.id,
      kind: 'location',
      name: loc.name || '',
      custom_name: '',
      subtype: loc.locationType || 'poi',
      custom_type_name: loc.customTypeName || '',
      parent_uid: loc.parentId || '',
      controlled_by_uid: loc.controlledBy || '',
      rep_mode: 'manual',
      is_tracked: true,
      is_pc: false,
      foundry_actor_id: '',
      image_ref: loc.image || '',
      description_html: data.descriptions?.locations?.[loc.id] || '',
      gm_notes_html: game.user.isGM ? (data.entityInfo?.locations?.[loc.id]?.gm || '') : '',
      hidden: isHidden('location', loc.id),
      extra: {
        factions: _uniqueStrings(loc.factions || []),
        actors: _uniqueStrings(loc.actors || []),
        hiddenFactions: _uniqueStrings(data.hiddenLocationItems?.factions?.[loc.id] || []),
        hiddenActors: _uniqueStrings(data.hiddenLocationItems?.actors?.[loc.id] || [])
      }
    });
  }

  const actorIds = _collectMentionedActorIds(data);
  for (const actorId of actorIds) {
    const actor = game.actors?.get(actorId);
    const isPC = isPlayerCharacter(actorId);
    entities.push({
      uid: actorId,
      kind: 'actor',
      name: actor?.name || data.actorNames?.[actorId] || actorId,
      custom_name: data.actorNames?.[actorId] || '',
      subtype: isPC ? 'pc' : 'npc',
      custom_type_name: '',
      parent_uid: '',
      controlled_by_uid: '',
      rep_mode: getMode(actorId, 'actor'),
      is_tracked: trackedSet.has(actorId),
      is_pc: isPC,
      foundry_actor_id: actor ? actorId : '',
      image_ref: actor?.img || '',
      description_html: data.descriptions?.actors?.[actorId] || '',
      gm_notes_html: game.user.isGM ? (data.entityInfo?.actors?.[actorId]?.gm || '') : '',
      hidden: isHidden('actor', actorId),
      extra: {
        playerOwner: _getActorOwnerName(actor),
        classes: _getActorClasses(actor),
        sheet_bio_html: _getActorSheetBio(actor)
      }
    });
  }

  const relations: SyncRelationRecord[] = [];
  const pushMatrix = (
    relType: HiddenRelationType,
    matrix: Record<string, Record<string, number>> | undefined
  ) => {
    if (!matrix) return;
    for (const [src, targets] of Object.entries(matrix)) {
      if (!targets || typeof targets !== 'object') continue;
      for (const [dst, val] of Object.entries(targets)) {
        if (typeof val !== 'number' || !Number.isFinite(val)) continue;
        relations.push({
          rel_type: relType,
          source_uid: src,
          target_uid: dst,
          value: val,
          hidden: isRelationHidden(relType, src, dst)
        });
      }
    }
  };

  pushMatrix('individual', data.individualRelations);
  pushMatrix('faction', data.factionRelations);
  pushMatrix('actorFaction', data.actorFactionRelations);
  pushMatrix('factionToFaction', data.factionToFactionRelations);

  return {
    version: 3,
    world: {
      id: game.world?.id || '',
      title: game.world?.title || ''
    },
    state: {
      active_party_uid: data.activePartyId || '',
      settings: {
        min: settings.min,
        max: settings.max,
        hybridBalance: settings.hybridBalance,
        displayMode: settings.displayMode,
        defaultActorMode: settings.defaultActorMode,
        defaultFactionMode: settings.defaultFactionMode
      },
      tiers: tiers.map(t => ({ name: t.name, minValue: t.minValue, color: t.color }))
    },
    entities,
    relations
  };
}

function _setHiddenFlag(list: string[], id: string, hidden: boolean): string[] {
  const idx = list.indexOf(id);
  if (hidden && idx === -1) list.push(id);
  else if (!hidden && idx > -1) list.splice(idx, 1);
  return list;
}

function _setModeFlag(
  map: Record<string, 'auto' | 'hybrid'>,
  id: string,
  mode: ModeValue | undefined
): void {
  if (!mode || mode === 'manual') {
    delete map[id];
  } else {
    map[id] = mode;
  }
}

function _setGmNotes(
  data: ReputationData,
  group: 'actors' | 'factions' | 'locations',
  id: string,
  gmHtml: string
): void {
  data.entityInfo ??= {};
  data.entityInfo[group] ??= {};
  const prev = data.entityInfo[group]![id] || { public: '', gm: '', perPlayer: {} };
  data.entityInfo[group]![id] = {
    public: prev.public ?? '',
    gm: gmHtml,
    perPlayer: prev.perPlayer ? { ...prev.perPlayer } : {}
  };
}

function _setDescription(
  data: ReputationData,
  group: 'actors' | 'factions' | 'locations',
  id: string,
  html: string
): void {
  data.descriptions ??= { actors: {}, factions: {}, locations: {} };
  data.descriptions[group] ??= {};
  if (html) {
    data.descriptions[group]![id] = html;
  } else {
    delete data.descriptions[group]![id];
  }
}

/**
 * Atomically apply a remote sync patch in 3 passes (entities -> links/hierarchy -> relations)
 * with `source: 'sync'` to prevent echo loops and notification spam.
 */
export async function applySyncPatch(
  patch: SyncPatch,
  _options?: { silent?: boolean }
): Promise<SyncPatchResult> {
  if (!game.user.isGM) {
    throw new Error(`${MODULE_ID} | applySyncPatch requires GM permissions`);
  }

  const next = foundry.utils.deepClone(Data.getData());
  next.factions ??= [];
  next.locations ??= [];
  next.trackedActors ??= [];
  next.actorNames ??= {};
  next.actors ??= {};
  next.modeFlags ??= { actors: {}, factions: {} };
  next.modeFlags.actors ??= {};
  next.modeFlags.factions ??= {};
  next.hiddenItems ??= { factions: [], actors: [], locations: [] };
  next.hiddenItems.factions ??= [];
  next.hiddenItems.actors ??= [];
  next.hiddenItems.locations ??= [];
  next.hiddenRelations ??= { individual: {}, faction: {}, actorFaction: {}, factionToFaction: {} };
  next.hiddenRelations.individual ??= {};
  next.hiddenRelations.faction ??= {};
  next.hiddenRelations.actorFaction ??= {};
  next.hiddenRelations.factionToFaction ??= {};
  next.hiddenMembers ??= {};
  next.hiddenLocationItems ??= { factions: {}, actors: {} };
  next.hiddenLocationItems.factions ??= {};
  next.hiddenLocationItems.actors ??= {};
  next.descriptions ??= { actors: {}, factions: {}, locations: {} };
  next.descriptions.actors ??= {};
  next.descriptions.factions ??= {};
  next.descriptions.locations ??= {};
  next.entityInfo ??= {};
  next.individualRelations ??= {};
  next.factionRelations ??= {};
  next.actorFactionRelations ??= {};
  next.factionToFactionRelations ??= {};

  const result: SyncPatchResult = {
    appliedEntities: 0,
    deletedEntities: 0,
    appliedRelations: 0,
    deletedRelations: 0,
    stateUpdated: false
  };

  // Apply settings/tiers first so clamp() uses updated limits
  let settingsToUpdate: Partial<ReputationSettings> | null = null;
  let tiersToUpdate: Tier[] | null = null;

  if (patch.state) {
    if (patch.state.settings && typeof patch.state.settings === 'object') {
      const s = patch.state.settings;
      const upd: Partial<ReputationSettings> = {};
      if (typeof s.min === 'number' && Number.isFinite(s.min)) upd.min = s.min;
      if (typeof s.max === 'number' && Number.isFinite(s.max)) upd.max = s.max;
      if (typeof s.hybridBalance === 'number' && Number.isFinite(s.hybridBalance)) upd.hybridBalance = s.hybridBalance;
      if (typeof s.displayMode === 'string' && s.displayMode) upd.displayMode = s.displayMode;
      if (s.defaultActorMode) upd.defaultActorMode = s.defaultActorMode;
      if (s.defaultFactionMode) upd.defaultFactionMode = s.defaultFactionMode;
      if (Object.keys(upd).length > 0) settingsToUpdate = upd;
    }
    if (Array.isArray(patch.state.tiers) && patch.state.tiers.length > 0) {
      tiersToUpdate = patch.state.tiers.map(t => ({
        name: String(t.name || ''),
        minValue: Number(t.minValue) || 0,
        color: String(t.color || '#717171')
      }));
    }
  }

  if (settingsToUpdate) {
    await Data.setSettings(settingsToUpdate, { source: 'sync' });
    result.stateUpdated = true;
  }
  if (tiersToUpdate) {
    await Data.setTiers(tiersToUpdate, { source: 'sync' });
    result.stateUpdated = true;
  }

  const entityOps = patch.entities || [];

  // Pass 1: Entity upserts & deletes (base fields, descriptions, GM notes, hidden, modes)
  for (const op of entityOps) {
    if (!op.uid) continue;

    if (op.op === 'delete') {
      if (op.kind === 'faction') {
        const idx = next.factions.findIndex(f => f.id === op.uid);
        if (idx > -1) next.factions.splice(idx, 1);
        delete next.descriptions.factions[op.uid];
        delete next.entityInfo.factions?.[op.uid];
        delete next.modeFlags.factions[op.uid];
        _setHiddenFlag(next.hiddenItems.factions, op.uid, false);
        delete next.hiddenMembers[op.uid];
        delete next.factionRelations[op.uid];
        delete next.factionToFactionRelations[op.uid];
        for (const k of Object.keys(next.factionToFactionRelations)) {
          delete next.factionToFactionRelations[k]?.[op.uid];
        }
        for (const k of Object.keys(next.actorFactionRelations)) {
          delete next.actorFactionRelations[k]?.[op.uid];
        }
        for (const loc of next.locations) {
          if (loc.factions) loc.factions = loc.factions.filter(id => id !== op.uid);
          if (loc.controlledBy === op.uid) delete loc.controlledBy;
        }
        for (const fac of next.factions) {
          if (fac.parentId === op.uid) fac.parentId = null;
        }
        if (next.activePartyId === op.uid) next.activePartyId = null;
      } else if (op.kind === 'location') {
        const idx = next.locations.findIndex(l => l.id === op.uid);
        if (idx > -1) next.locations.splice(idx, 1);
        delete next.descriptions.locations[op.uid];
        delete next.entityInfo.locations?.[op.uid];
        _setHiddenFlag(next.hiddenItems.locations, op.uid, false);
        delete next.hiddenLocationItems.factions[op.uid];
        delete next.hiddenLocationItems.actors[op.uid];
        for (const loc of next.locations) {
          if (loc.parentId === op.uid) loc.parentId = null;
        }
      } else if (op.kind === 'actor') {
        next.trackedActors = next.trackedActors.filter(id => id !== op.uid);
        delete next.actors[op.uid];
        delete next.actorNames[op.uid];
        delete next.descriptions.actors[op.uid];
        delete next.entityInfo.actors?.[op.uid];
        delete next.modeFlags.actors[op.uid];
        _setHiddenFlag(next.hiddenItems.actors, op.uid, false);
        delete next.individualRelations[op.uid];
        for (const k of Object.keys(next.individualRelations)) {
          delete next.individualRelations[k]?.[op.uid];
        }
        delete next.actorFactionRelations[op.uid];
        for (const k of Object.keys(next.factionRelations)) {
          delete next.factionRelations[k]?.[op.uid];
        }
        for (const fac of next.factions) {
          if (fac.members) fac.members = fac.members.filter(id => id !== op.uid);
          if (fac.memberRanks) delete fac.memberRanks[op.uid];
        }
        for (const loc of next.locations) {
          if (loc.actors) loc.actors = loc.actors.filter(id => id !== op.uid);
        }
      }
      result.deletedEntities++;
      continue;
    }

    const f = op.fields || {};
    if (op.kind === 'faction') {
      let fac = next.factions.find(item => item.id === op.uid);
      if (!fac) {
        fac = {
          id: op.uid,
          name: f.name || op.uid,
          image: f.image_ref || 'icons/svg/mystery-man.svg',
          factionType: f.subtype || 'group',
          customTypeName: f.custom_type_name || '',
          parentId: null,
          reputation: 0,
          members: [],
          ranks: [],
          memberRanks: {}
        };
        next.factions.push(fac);
      } else {
        if (typeof f.name === 'string') fac.name = f.name;
        if (typeof f.image_ref === 'string' && f.image_ref) fac.image = f.image_ref;
        if (typeof f.subtype === 'string' && f.subtype) fac.factionType = f.subtype;
        if (typeof f.custom_type_name === 'string') fac.customTypeName = f.custom_type_name;
      }
      if (f.rep_mode !== undefined) _setModeFlag(next.modeFlags.factions, op.uid, f.rep_mode);
      if (typeof f.hidden === 'boolean') _setHiddenFlag(next.hiddenItems.factions, op.uid, f.hidden);
      if (typeof f.description_html === 'string') _setDescription(next, 'factions', op.uid, f.description_html);
      if (typeof f.gm_notes_html === 'string') _setGmNotes(next, 'factions', op.uid, f.gm_notes_html);
      result.appliedEntities++;
    } else if (op.kind === 'location') {
      let loc = next.locations.find(item => item.id === op.uid);
      if (!loc) {
        loc = {
          id: op.uid,
          name: f.name || op.uid,
          image: f.image_ref || 'icons/svg/village.svg',
          locationType: f.subtype || 'poi',
          customTypeName: f.custom_type_name || '',
          parentId: null,
          factions: [],
          actors: []
        };
        next.locations.push(loc);
      } else {
        if (typeof f.name === 'string') loc.name = f.name;
        if (typeof f.image_ref === 'string' && f.image_ref) loc.image = f.image_ref;
        if (typeof f.subtype === 'string' && f.subtype) loc.locationType = f.subtype;
        if (typeof f.custom_type_name === 'string') loc.customTypeName = f.custom_type_name;
      }
      if (typeof f.hidden === 'boolean') _setHiddenFlag(next.hiddenItems.locations, op.uid, f.hidden);
      if (typeof f.description_html === 'string') _setDescription(next, 'locations', op.uid, f.description_html);
      if (typeof f.gm_notes_html === 'string') _setGmNotes(next, 'locations', op.uid, f.gm_notes_html);
      result.appliedEntities++;
    } else if (op.kind === 'actor') {
      if (typeof f.is_tracked === 'boolean') {
        const idx = next.trackedActors.indexOf(op.uid);
        if (f.is_tracked && idx === -1) next.trackedActors.push(op.uid);
        else if (!f.is_tracked && idx > -1) next.trackedActors.splice(idx, 1);
      }
      if (typeof f.custom_name === 'string') {
        if (f.custom_name) next.actorNames[op.uid] = f.custom_name;
        else delete next.actorNames[op.uid];
      }
      if (f.rep_mode !== undefined) _setModeFlag(next.modeFlags.actors, op.uid, f.rep_mode);
      if (typeof f.hidden === 'boolean') _setHiddenFlag(next.hiddenItems.actors, op.uid, f.hidden);
      if (typeof f.description_html === 'string') _setDescription(next, 'actors', op.uid, f.description_html);
      if (typeof f.gm_notes_html === 'string') _setGmNotes(next, 'actors', op.uid, f.gm_notes_html);
      result.appliedEntities++;
    }
  }

  // Pass 2: Hierarchy, memberships, ranks, location links, activePartyId
  for (const op of entityOps) {
    if (op.op !== 'upsert' || !op.fields) continue;
    const f = op.fields;
    const extra = (f.extra || {}) as Record<string, unknown>;

    if (op.kind === 'faction') {
      const fac = next.factions.find(item => item.id === op.uid);
      if (!fac) continue;
      if (typeof f.parent_uid === 'string') {
        fac.parentId = f.parent_uid && f.parent_uid !== op.uid ? f.parent_uid : null;
      }
      if (Array.isArray(extra.members)) {
        fac.members = _uniqueStrings(extra.members);
      }
      if (Array.isArray(extra.hiddenMembers)) {
        const hm = _uniqueStrings(extra.hiddenMembers);
        if (hm.length > 0) next.hiddenMembers[op.uid] = hm;
        else delete next.hiddenMembers[op.uid];
      }
      if (Array.isArray(extra.ranks)) {
        fac.ranks = (extra.ranks as Partial<FactionRank>[]).map(r => ({
          id: String(r.id || foundry.utils.randomID()),
          name: String(r.name || ''),
          minReputation: Number.isFinite(Number(r.minReputation)) ? Number(r.minReputation) : 0,
          color: String(r.color || '#6a6a6a'),
          multiplier: Number.isFinite(Number(r.multiplier)) ? Number(r.multiplier) : 1
        }));
      }
      if (extra.memberRanks && typeof extra.memberRanks === 'object') {
        const mr: Record<string, string> = {};
        for (const [aid, rid] of Object.entries(extra.memberRanks as Record<string, unknown>)) {
          if (aid && typeof rid === 'string' && rid) mr[aid] = rid;
        }
        fac.memberRanks = mr;
      }
    } else if (op.kind === 'location') {
      const loc = next.locations.find(item => item.id === op.uid);
      if (!loc) continue;
      if (typeof f.parent_uid === 'string') {
        loc.parentId = f.parent_uid && f.parent_uid !== op.uid ? f.parent_uid : null;
      }
      if (typeof f.controlled_by_uid === 'string') {
        if (f.controlled_by_uid) loc.controlledBy = f.controlled_by_uid;
        else delete loc.controlledBy;
      }
      if (Array.isArray(extra.factions)) {
        loc.factions = _uniqueStrings(extra.factions);
      }
      if (Array.isArray(extra.actors)) {
        loc.actors = _uniqueStrings(extra.actors);
      }
      if (Array.isArray(extra.hiddenFactions)) {
        const hf = _uniqueStrings(extra.hiddenFactions);
        if (hf.length > 0) next.hiddenLocationItems.factions[op.uid] = hf;
        else delete next.hiddenLocationItems.factions[op.uid];
      }
      if (Array.isArray(extra.hiddenActors)) {
        const ha = _uniqueStrings(extra.hiddenActors);
        if (ha.length > 0) next.hiddenLocationItems.actors[op.uid] = ha;
        else delete next.hiddenLocationItems.actors[op.uid];
      }
    }
  }

  if (patch.state && typeof patch.state.active_party_uid === 'string') {
    const pid = patch.state.active_party_uid || null;
    if (!pid || next.factions.some(f => f.id === pid && f.factionType === 'group')) {
      next.activePartyId = pid;
      result.stateUpdated = true;
    }
  }

  // Pass 3: 4 relation matrices + hiddenRelations
  const matrixMap: Record<HiddenRelationType, Record<string, Record<string, number>>> = {
    individual: next.individualRelations,
    faction: next.factionRelations,
    actorFaction: next.actorFactionRelations,
    factionToFaction: next.factionToFactionRelations
  };
  const hiddenMap: Record<HiddenRelationType, Record<string, Record<string, boolean>>> = {
    individual: next.hiddenRelations.individual,
    faction: next.hiddenRelations.faction,
    actorFaction: next.hiddenRelations.actorFaction,
    factionToFaction: next.hiddenRelations.factionToFaction
  };

  const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
  const isSafeKey = (k: unknown): k is string => typeof k === 'string' && k.length > 0 && !UNSAFE_KEYS.has(k);

  for (const op of patch.relations || []) {
    const mat = matrixMap[op.rel_type];
    const hmat = hiddenMap[op.rel_type];
    if (!mat || !hmat || !isSafeKey(op.source_uid) || !isSafeKey(op.target_uid)) continue;

    if (op.op === 'delete') {
      if (mat[op.source_uid]) {
        delete mat[op.source_uid]![op.target_uid];
        if (Object.keys(mat[op.source_uid]!).length === 0) delete mat[op.source_uid];
      }
      if (hmat[op.source_uid]) {
        delete hmat[op.source_uid]![op.target_uid];
        if (Object.keys(hmat[op.source_uid]!).length === 0) delete hmat[op.source_uid];
      }
      result.deletedRelations++;
      continue;
    }

    mat[op.source_uid] ??= {};
    mat[op.source_uid]![op.target_uid] = Data.clamp(Number(op.value ?? 0));

    if (op.hidden) {
      hmat[op.source_uid] ??= {};
      hmat[op.source_uid]![op.target_uid] = true;
    } else if (hmat[op.source_uid]) {
      delete hmat[op.source_uid]![op.target_uid];
      if (Object.keys(hmat[op.source_uid]!).length === 0) delete hmat[op.source_uid];
    }
    result.appliedRelations++;
  }

  await Data.setData(next, { source: 'sync', immediate: true });
  return result;
}
