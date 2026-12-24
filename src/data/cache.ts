import { MODULE_ID, DEFAULT_DATA, SOCKET_TYPES, DATA_SEGMENTS, SegmentName, ReputationData, SocketMessage, SocketResponse } from '../constants.js';
import { ReputationEvents } from '../events.js';
import { clamp } from './settings.js';

export type SaveSource = 'local' | 'socket' | 'sync';

let _dataCache: ReputationData | null = null;
let _saveTimeout: ReturnType<typeof setTimeout> | null = null;
let _isSaving = false;
let _activeSavePromise: Promise<void> | null = null;
let _dirtySegments = new Set<string>();
let _lastSavedSnapshots: Record<string, string> = {};
let _pendingSaveSource: SaveSource = 'local';
const SAVE_DELAY = 300;
const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function _isSafeKey(key: unknown): key is string {
  return typeof key === 'string' && key.length > 0 && !UNSAFE_KEYS.has(key);
}

function _isGMUser(senderId: string | undefined): boolean {
  if (!senderId) return false;
  return Boolean(game.users?.get?.(senderId)?.isGM);
}

function _isValidSender(senderId: string | undefined): boolean {
  if (!senderId) return false;
  return Boolean(game.users?.get?.(senderId));
}

// ─── Segment helpers ───────────────────────────────────────────────────────────

function _getSegmentForKey(dataKey: string): string | null {
  for (const [segName, keys] of Object.entries(DATA_SEGMENTS)) {
    if (keys.includes(dataKey)) return segName;
  }
  return null;
}

function _buildDataFromSegments(): ReputationData {
  const data: Record<string, unknown> = {};
  for (const [segName, keys] of Object.entries(DATA_SEGMENTS)) {
    const seg = (game.settings.get(MODULE_ID, segName as SegmentName) as Record<string, unknown> | null) || {};
    for (const key of keys) {
      data[key] = seg[key] ?? foundry.utils.deepClone((DEFAULT_DATA as unknown as Record<string, unknown>)[key]);
    }
  }
  return data as unknown as ReputationData;
}

function _extractSegment(data: ReputationData, segName: string): Record<string, unknown> {
  const keys = DATA_SEGMENTS[segName as SegmentName];
  const seg: Record<string, unknown> = {};
  for (const key of keys) {
    seg[key] = (data as unknown as Record<string, unknown>)[key];
  }
  return seg;
}

function _markAllDirty(): void {
  for (const segName of Object.keys(DATA_SEGMENTS)) {
    _dirtySegments.add(segName);
  }
}

// ─── Migration ─────────────────────────────────────────────────────────────────

export async function migrateToSegments(): Promise<void> {
  if (!game.user.isGM) return;

  const migrated = game.settings.get(MODULE_ID, "repData-migrated");
  if (migrated) return;

  // Read old monolithic data
  const oldData = game.settings.get(MODULE_ID, "reputationData") as (ReputationData & { personalVisibility?: unknown; customPCs?: unknown }) | null;
  if (!oldData || Object.keys(oldData).length === 0) {
    await game.settings.set(MODULE_ID, "repData-migrated", true);
    return;
  }

  // Clean legacy fields
  delete oldData.personalVisibility;
  delete oldData.customPCs;

  // Ensure factionToFaction in hiddenRelations
  if (oldData.hiddenRelations && !oldData.hiddenRelations.factionToFaction) {
    oldData.hiddenRelations.factionToFaction = {};
  }

  // Split into segments
  for (const [segName, keys] of Object.entries(DATA_SEGMENTS)) {
    const seg: Record<string, unknown> = {};
    for (const key of keys) {
      seg[key] = (oldData as unknown as Record<string, unknown>)[key] ?? foundry.utils.deepClone((DEFAULT_DATA as unknown as Record<string, unknown>)[key]);
    }
    await game.settings.set(MODULE_ID, segName as SegmentName, seg);
  }

  await game.settings.set(MODULE_ID, "repData-migrated", true);
  _dataCache = _buildDataFromSegments();
  for (const segName of Object.keys(DATA_SEGMENTS)) {
    _lastSavedSnapshots[segName] = JSON.stringify(_extractSegment(_dataCache, segName));
  }
  _dirtySegments.clear();
  broadcastDataUpdate();
  console.log(`${MODULE_ID} | Migrated monolithic data to incremental segments`);
}

// ─── Data access ───────────────────────────────────────────────────────────────

function _stripGmSecrets(data: ReputationData): ReputationData {
  if (!data?.entityInfo) return data;
  for (const group of ['actors', 'factions', 'locations'] as const) {
    const map = data.entityInfo[group];
    if (!map) continue;
    for (const id of Object.keys(map)) {
      if (map[id]) map[id] = { ...map[id]!, gm: '' };
    }
  }
  return data;
}

function _preserveGmSecrets(incoming: ReputationData, current: ReputationData | null): void {
  if (!current?.entityInfo) return;
  incoming.entityInfo ??= {};
  for (const group of ['actors', 'factions', 'locations'] as const) {
    const curGroup = current.entityInfo[group];
    if (!curGroup) continue;
    incoming.entityInfo[group] ??= {};
    for (const [id, entry] of Object.entries(curGroup)) {
      if (!entry?.gm) continue;
      incoming.entityInfo[group]![id] ??= { public: '', gm: '', perPlayer: {} };
      incoming.entityInfo[group]![id]!.gm = entry.gm;
    }
  }
}

export function getData(): ReputationData {
  if (!_dataCache) {
    const migrated = game.settings.get(MODULE_ID, "repData-migrated");
    if (migrated) {
      _dataCache = _buildDataFromSegments();
    } else {
      // Not yet migrated — use legacy monolithic setting
      _dataCache = foundry.utils.deepClone(game.settings.get(MODULE_ID, "reputationData") as ReputationData | null) || foundry.utils.deepClone(DEFAULT_DATA);
    }
    if (!game.user.isGM) {
      _stripGmSecrets(_dataCache);
    }
    // Snapshot for dirty detection
    for (const segName of Object.keys(DATA_SEGMENTS)) {
      _lastSavedSnapshots[segName] = JSON.stringify(_extractSegment(_dataCache, segName));
    }
  }
  return _dataCache;
}

export async function setData(
  data: ReputationData,
  options?: { source?: SaveSource; immediate?: boolean }
): Promise<void> {
  if (!data || Object.keys(data).length === 0) {
    console.warn(`${MODULE_ID} | Attempted to set empty/invalid data, aborting`, data);
    return;
  }

  const source: SaveSource = options?.source ?? 'local';
  _dataCache = data;

  for (const segName of Object.keys(DATA_SEGMENTS)) {
    const currentJson = JSON.stringify(_extractSegment(data, segName));
    if (currentJson !== _lastSavedSnapshots[segName]) {
      _dirtySegments.add(segName);
    }
  }

  ReputationEvents.emit(ReputationEvents.EVENTS.DATA_CHANGED, { data });

  if (!game.user.isGM) {
    requestGMUpdate(data).catch(err => {
      console.warn(`${MODULE_ID} | GM sync failed:`, err);
    });
    return;
  }

  if (options?.immediate) {
    if (_saveTimeout) {
      clearTimeout(_saveTimeout);
      _saveTimeout = null;
    }
    if (_activeSavePromise) await _activeSavePromise;
    await _executeSaveImmediate(source);
    broadcastDataUpdate();
    ReputationEvents.emit(ReputationEvents.EVENTS.DATA_LOADED, { data: _dataCache });
    return;
  }

  if (source !== 'sync' || _pendingSaveSource === 'sync') {
    _pendingSaveSource = source;
  }
  if (_saveTimeout) clearTimeout(_saveTimeout);
  _saveTimeout = setTimeout(() => _executeSave(), SAVE_DELAY);
}

let _saveChain: Promise<unknown> = Promise.resolve();

/** Serialize all segment persistence so concurrent callers (socket handlers, debounced save, immediate) never overlap. */
function _persistSegments(source: SaveSource = _pendingSaveSource): Promise<string[]> {
  const run = _saveChain.then(() => _persistSegmentsImpl(source));
  _saveChain = run.catch(() => undefined);
  return run;
}

async function _persistSegmentsImpl(source: SaveSource): Promise<string[]> {
  const migrated = game.settings.get(MODULE_ID, "repData-migrated");
  if (!migrated) {
    await game.settings.set(MODULE_ID, "reputationData", foundry.utils.deepClone(_dataCache!));
    _dirtySegments.clear();
    (Hooks.callAll as (hook: string, ...args: unknown[]) => boolean)(`${MODULE_ID}.dataSaved`, { segments: ['reputationData'], source });
    return ['reputationData'];
  }

  const segNames: string[] = [];
  for (const segName of _dirtySegments) segNames.push(segName);
  _dirtySegments.clear();
  if (segNames.length === 0) return [];

  const failures: string[] = [];
  const saved: string[] = [];
  await Promise.all(segNames.map(async segName => {
    const seg = _extractSegment(_dataCache!, segName);
    try {
      await game.settings.set(MODULE_ID, segName as SegmentName, foundry.utils.deepClone(seg));
      _lastSavedSnapshots[segName] = JSON.stringify(seg);
      saved.push(segName);
    } catch (e) {
      console.error(`${MODULE_ID} | Failed to save segment ${segName}:`, e);
      _dirtySegments.add(segName);
      failures.push(segName);
    }
  }));

  if (saved.length > 0) {
    (Hooks.callAll as (hook: string, ...args: unknown[]) => boolean)(`${MODULE_ID}.dataSaved`, { segments: saved, source });
  }

  if (failures.length > 0) {
    throw new Error(`${MODULE_ID} | Failed to save segments: ${failures.join(', ')}`);
  }
  return saved;
}

function _scheduleRetry(): void {
  if (_saveTimeout || _dirtySegments.size === 0) return;
  _saveTimeout = setTimeout(() => _executeSave(), SAVE_DELAY * 2);
}

async function _executeSave(): Promise<void> {
  if (_isSaving) {
    if (_saveTimeout) clearTimeout(_saveTimeout);
    _saveTimeout = setTimeout(() => _executeSave(), SAVE_DELAY);
    return;
  }

  _isSaving = true;
  _saveTimeout = null;
  const source = _pendingSaveSource;
  _pendingSaveSource = 'local';

  const run = (async () => {
    try {
      await _persistSegments(source);
      broadcastDataUpdate();
      ReputationEvents.emit(ReputationEvents.EVENTS.DATA_LOADED, { data: _dataCache });
    } catch (e) {
      console.error(`${MODULE_ID} | Save error:`, e);
      ui.notifications.error(game.i18n.localize(`${MODULE_ID}.errors.saveFailed`));
      _scheduleRetry();
    } finally {
      _isSaving = false;
      _activeSavePromise = null;
      if (_dirtySegments.size > 0 && !_saveTimeout) {
        _saveTimeout = setTimeout(() => _executeSave(), SAVE_DELAY);
      }
    }
  })();
  _activeSavePromise = run;
  await run;
}

function broadcastDataUpdate(): void {
  if (!_dataCache) return;
  const payload = _stripGmSecrets(foundry.utils.deepClone(_dataCache));
  game.socket!.emit(`module.${MODULE_ID}`, {
    type: SOCKET_TYPES.UPDATE_DATA,
    data: payload
  });
}

async function requestGMUpdate(data: ReputationData): Promise<void> {
  return new Promise((resolve, reject) => {
    const requestId = foundry.utils.randomID();
    const timeout = setTimeout(() => {
      game.socket!.off(`module.${MODULE_ID}`, handler);
      reject(new Error('GM update request timed out'));
    }, 10000);

    const handler = (response: SocketResponse, senderId?: string) => {
      if (!response || typeof response !== 'object') return;
      if (!_isGMUser(senderId)) return;
      if (response.requestId === requestId) {
        clearTimeout(timeout);
        game.socket!.off(`module.${MODULE_ID}`, handler);
        response.success ? resolve() : reject(new Error(response.error || 'Update failed'));
      }
    };

    game.socket!.on(`module.${MODULE_ID}`, handler);
    game.socket!.emit(`module.${MODULE_ID}`, {
      type: SOCKET_TYPES.REQUEST_DATA_UPDATE,
      data: foundry.utils.deepClone(data),
      requestId,
      userId: game.user.id
    });
  });
}

export function requestOperation(type: string, payload: Record<string, unknown>): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const requestId = foundry.utils.randomID();
    const timeout = setTimeout(() => {
      game.socket!.off(`module.${MODULE_ID}`, handler);
      reject(new Error('Operation request timed out'));
    }, 10000);

    const handler = (response: SocketResponse, senderId?: string) => {
      if (!response || typeof response !== 'object') return;
      if (!_isGMUser(senderId)) return;
      if (response.requestId === requestId) {
        clearTimeout(timeout);
        game.socket!.off(`module.${MODULE_ID}`, handler);
        response.success ? resolve(response.result) : reject(new Error(response.error || 'Operation failed'));
      }
    };

    game.socket!.on(`module.${MODULE_ID}`, handler);
    game.socket!.emit(`module.${MODULE_ID}`, { type, ...payload, requestId, userId: game.user.id });
  });
}

export function validateDataStructure(data: ReputationData | null | undefined): boolean {
  if (!data || typeof data !== 'object') return false;
  if (!Array.isArray(data.factions)) return false;
  if (!Array.isArray(data.trackedActors)) return false;
  return true;
}

export function handleSocketMessage(message: SocketMessage, senderId?: string): void {
  if (!message || typeof message !== 'object') return;
  switch (message.type) {
    case SOCKET_TYPES.REQUEST_DATA_UPDATE:
      if (game.user.isGM && _isValidSender(senderId)) handleGMDataUpdate(message);
      break;
    case SOCKET_TYPES.UPDATE_DATA:
      if (!game.user.isGM && _isGMUser(senderId)) {
        if (validateDataStructure(message.data)) {
          _dataCache = _stripGmSecrets(message.data);
          // Update snapshots
          for (const segName of Object.keys(DATA_SEGMENTS)) {
            _lastSavedSnapshots[segName] = JSON.stringify(_extractSegment(_dataCache!, segName));
          }
          ReputationEvents.emit(ReputationEvents.EVENTS.DATA_LOADED, { data: _dataCache });
        }
      }
      break;
    case SOCKET_TYPES.SHOW_NOTIFICATION:
      if (!_isValidSender(senderId)) break;
      import('../core/notifications.js').then(m => m.showNotification(message.message, message.delta));
      break;
    case SOCKET_TYPES.SET_IND_REL:
      if (game.user.isGM && _isValidSender(senderId)) handleSetIndRel(message);
      break;
    case SOCKET_TYPES.SET_FACTION_REL:
      if (game.user.isGM && _isValidSender(senderId)) handleSetFactionRel(message);
      break;
    case SOCKET_TYPES.SET_ACTOR_FACTION_REL:
      if (game.user.isGM && _isValidSender(senderId)) handleSetActorFactionRel(message);
      break;
    case SOCKET_TYPES.SET_CUSTOM_NAME:
      if (game.user.isGM && _isValidSender(senderId)) handleSetCustomName(message);
      break;
    case SOCKET_TYPES.SET_FACTION_TO_FACTION_REL:
      if (game.user.isGM && _isValidSender(senderId)) handleSetFactionToFactionRel(message);
      break;
  }
}

async function handleGMDataUpdate(message: Extract<SocketMessage, { type: typeof SOCKET_TYPES.REQUEST_DATA_UPDATE }>): Promise<void> {
  try {
    if (!validateDataStructure(message.data)) {
      game.socket!.emit(`module.${MODULE_ID}`, { requestId: message.requestId, success: false, error: 'Invalid data structure' });
      return;
    }
    _preserveGmSecrets(message.data, _dataCache ?? getData());
    _dataCache = message.data;
    _markAllDirty();
    await _executeSaveImmediate('socket');
    broadcastDataUpdate();
    game.socket!.emit(`module.${MODULE_ID}`, { requestId: message.requestId, success: true });
    ReputationEvents.emit(ReputationEvents.EVENTS.DATA_LOADED, { data: _dataCache });
  } catch (e) {
    console.error(`${MODULE_ID} | GM update error:`, e);
    game.socket!.emit(`module.${MODULE_ID}`, { requestId: message.requestId, success: false, error: (e as Error).message });
  }
}

async function _executeSaveImmediate(source: SaveSource = 'local'): Promise<void> {
  await _persistSegments(source);
}

async function handleSetIndRel(message: Extract<SocketMessage, { type: typeof SOCKET_TYPES.SET_IND_REL }>): Promise<void> {
  try {
    const { fromId, toId, value, requestId } = message;
    if (!_isSafeKey(fromId) || !_isSafeKey(toId) || !Number.isFinite(Number(value))) {
      game.socket!.emit(`module.${MODULE_ID}`, { requestId, success: false, error: 'Invalid relation parameters' });
      return;
    }
    const data = getData();
    data.individualRelations ??= {};
    data.individualRelations[fromId] ??= {};
    data.individualRelations[fromId]![toId] = clamp(Number(value));
    _dataCache = data;
    _dirtySegments.add('repData-relations');
    await _executeSaveImmediate('socket');
    broadcastDataUpdate();
    game.socket!.emit(`module.${MODULE_ID}`, { requestId, success: true });
    ReputationEvents.emit(ReputationEvents.EVENTS.RELATION_CHANGED, { npcId: fromId, pcId: toId, newValue: data.individualRelations[fromId]![toId] });
  } catch (e) {
    console.error(`${MODULE_ID} | handleSetIndRel error:`, e);
    game.socket!.emit(`module.${MODULE_ID}`, { requestId: message.requestId, success: false, error: (e as Error).message });
  }
}

async function handleSetFactionRel(message: Extract<SocketMessage, { type: typeof SOCKET_TYPES.SET_FACTION_REL }>): Promise<void> {
  try {
    const { factionId, pcId, value, requestId } = message;
    if (!_isSafeKey(factionId) || !_isSafeKey(pcId) || !Number.isFinite(Number(value))) {
      game.socket!.emit(`module.${MODULE_ID}`, { requestId, success: false, error: 'Invalid relation parameters' });
      return;
    }
    const data = getData();
    data.factionRelations ??= {};
    data.factionRelations[factionId] ??= {};
    data.factionRelations[factionId]![pcId] = clamp(Number(value));
    _dataCache = data;
    _dirtySegments.add('repData-relations');
    await _executeSaveImmediate('socket');
    broadcastDataUpdate();
    game.socket!.emit(`module.${MODULE_ID}`, { requestId, success: true });
    ReputationEvents.emit(ReputationEvents.EVENTS.RELATION_CHANGED, { factionId, pcId, newValue: data.factionRelations[factionId]![pcId], type: 'faction' });
  } catch (e) {
    console.error(`${MODULE_ID} | handleSetFactionRel error:`, e);
    game.socket!.emit(`module.${MODULE_ID}`, { requestId: message.requestId, success: false, error: (e as Error).message });
  }
}

async function handleSetActorFactionRel(message: Extract<SocketMessage, { type: typeof SOCKET_TYPES.SET_ACTOR_FACTION_REL }>): Promise<void> {
  try {
    const { actorId, factionId, value, requestId } = message;
    if (!_isSafeKey(actorId) || !_isSafeKey(factionId) || !Number.isFinite(Number(value))) {
      game.socket!.emit(`module.${MODULE_ID}`, { requestId, success: false, error: 'Invalid relation parameters' });
      return;
    }
    const data = getData();
    data.actorFactionRelations ??= {};
    data.actorFactionRelations[actorId] ??= {};
    data.actorFactionRelations[actorId]![factionId] = clamp(Number(value));
    _dataCache = data;
    _dirtySegments.add('repData-relations');
    await _executeSaveImmediate('socket');
    broadcastDataUpdate();
    game.socket!.emit(`module.${MODULE_ID}`, { requestId, success: true });
    ReputationEvents.emit(ReputationEvents.EVENTS.RELATION_CHANGED, { actorId, factionId, newValue: data.actorFactionRelations[actorId]![factionId], type: 'actor-faction' });
  } catch (e) {
    console.error(`${MODULE_ID} | handleSetActorFactionRel error:`, e);
    game.socket!.emit(`module.${MODULE_ID}`, { requestId: message.requestId, success: false, error: (e as Error).message });
  }
}

async function handleSetFactionToFactionRel(message: Extract<SocketMessage, { type: typeof SOCKET_TYPES.SET_FACTION_TO_FACTION_REL }>): Promise<void> {
  try {
    const { factionId1, factionId2, value, requestId } = message;
    if (!_isSafeKey(factionId1) || !_isSafeKey(factionId2) || !Number.isFinite(Number(value))) {
      game.socket!.emit(`module.${MODULE_ID}`, { requestId, success: false, error: 'Invalid relation parameters' });
      return;
    }
    const data = getData();
    data.factionToFactionRelations ??= {};
    data.factionToFactionRelations[factionId1] ??= {};
    data.factionToFactionRelations[factionId1]![factionId2] = clamp(Number(value));
    _dataCache = data;
    _dirtySegments.add('repData-relations');
    await _executeSaveImmediate('socket');
    broadcastDataUpdate();
    game.socket!.emit(`module.${MODULE_ID}`, { requestId, success: true });
    ReputationEvents.emit(ReputationEvents.EVENTS.RELATION_CHANGED, { factionId1, factionId2, newValue: data.factionToFactionRelations[factionId1]![factionId2], type: 'faction-to-faction' });
  } catch (e) {
    console.error(`${MODULE_ID} | handleSetFactionToFactionRel error:`, e);
    game.socket!.emit(`module.${MODULE_ID}`, { requestId: message.requestId, success: false, error: (e as Error).message });
  }
}

async function handleSetCustomName(message: Extract<SocketMessage, { type: typeof SOCKET_TYPES.SET_CUSTOM_NAME }>): Promise<void> {
  try {
    const { actorId, name, requestId } = message;
    if (!_isSafeKey(actorId) || typeof name !== 'string') {
      game.socket!.emit(`module.${MODULE_ID}`, { requestId, success: false, error: 'Invalid custom name parameters' });
      return;
    }
    const data = getData();
    data.actorNames ??= {};
    data.actorNames[actorId] = name;
    _dataCache = data;
    _dirtySegments.add('repData-entities');
    await _executeSaveImmediate('socket');
    broadcastDataUpdate();
    game.socket!.emit(`module.${MODULE_ID}`, { requestId, success: true });
  } catch (e) {
    console.error(`${MODULE_ID} | handleSetCustomName error:`, e);
    game.socket!.emit(`module.${MODULE_ID}`, { requestId: message.requestId, success: false, error: (e as Error).message });
  }
}

export async function flushData(): Promise<void> {
  if (!_dataCache) return;
  if (_saveTimeout) {
    clearTimeout(_saveTimeout);
    _saveTimeout = null;
  }
  try {
    if (game.user.isGM) {
      if (!_isSaving && _dirtySegments.size > 0) {
        const source = _pendingSaveSource;
        _pendingSaveSource = 'local';
        await _executeSaveImmediate(source);
      }
    } else if (_dirtySegments.size > 0) {
      await requestGMUpdate(_dataCache);
      _dirtySegments.clear();
    }
  } catch (e) {
    console.error(`${MODULE_ID} | Flush error:`, e);
  }
}

export function clearDataCache(): void {
  _dataCache = null;
  _lastSavedSnapshots = {};
  _dirtySegments.clear();
}
