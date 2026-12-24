import { MODULE_ID } from '../constants.js';
import * as Data from '../data.js';
import * as Core from './index.js';
import { ReputationEvents } from '../events.js';

const PATCH_FLAG = '__fameosityAcquaintedNameplatePatch';

function _getControlledActorId(selfId: string): string | null {
  for (const token of (canvas?.tokens?.controlled || [])) {
    const actorId = token.document?.actorId || token.actor?.id;
    if (actorId && actorId !== selfId) return actorId;
  }
  return null;
}

let _userPcIdsCache: string[] | null = null;

function _invalidateUserPcIdsCache(): void {
  _userPcIdsCache = null;
}

function _getCurrentUserPcIds(): string[] {
  if (_userPcIdsCache !== null) return _userPcIdsCache;
  const ids = new Set<string>();
  const user = game.user;
  if (!user) return [];

  const assignedId = user.character?.id;
  if (assignedId && Core.isPlayerCharacter(assignedId)) {
    ids.add(assignedId);
  }

  for (const actor of (game.actors ?? [])) {
    if (!actor.id) continue;
    if (actor.isOwner && Core.isPlayerCharacter(actor.id)) {
      ids.add(actor.id);
    }
  }

  _userPcIdsCache = [...ids];
  return _userPcIdsCache;
}

/**
 * Whether the current user is considered acquainted with the given NPC actor
 * (personally through one of their PCs or via the active party).
 */
export function isAcquaintedForCurrentUser(actorId: string | null | undefined): boolean {
  if (!actorId) return false;
  if (Core.isPlayerCharacter(actorId)) return false;
  if (Core.isHidden('actor', actorId)) return false;

  if (game.user?.isGM) {
    const refId = _getControlledActorId(actorId);
    if (refId && Core.isAcquainted(actorId, refId)) return true;
    return Core.isAcquaintedWithParty(actorId);
  }

  const userPcIds = _getCurrentUserPcIds();
  if (userPcIds.some(pcId => Core.isAcquainted(actorId, pcId))) {
    return true;
  }

  const activeParty = Core.getActiveParty();
  if (activeParty && Core.isAcquaintedWithParty(actorId)) {
    const partyMembers = new Set(activeParty.members || []);
    if (userPcIds.some(pcId => partyMembers.has(pcId))) {
      return true;
    }
  }

  return false;
}

function _applyCustomNameplate(token: foundry.canvas.placeables.Token): void {
  const settings = Data.getSettings();
  if (!settings.enabled || settings.customNameplate === false) return;
  if (!token.nameplate) return;

  const actorId = token.actor?.id || token.document?.actorId;
  if (!actorId) return;
  if (!game.user?.isGM && Core.isHidden('actor', actorId)) return;

  const rawCustom = Core.getCustomName(actorId);
  const custom = (Data.cleanName(rawCustom) || rawCustom).trim();
  if (!custom) return;

  if (token.nameplate.text !== custom) {
    token.nameplate.text = custom;
  }
}

function _applyAcquaintedNameplate(token: foundry.canvas.placeables.Token): void {
  _applyCustomNameplate(token);

  const settings = Data.getSettings();
  if (!settings.enabled || settings.acquaintedNameplate === false) return;
  if (!token.nameplate || token.nameplate.visible) return;
  if (!token.hover || !token.visible) return;
  if (token.document.disposition === CONST.TOKEN_DISPOSITIONS.SECRET) return;

  const actorId = token.actor?.id || token.document?.actorId;
  if (!actorId) return;

  if (isAcquaintedForCurrentUser(actorId)) {
    token.nameplate.visible = true;
  }
}

let _patched = false;

function _applyPatch(): void {
  if (_patched) return;
  const lw = (globalThis as { libWrapper?: { register: (id: string, target: string, fn: (...args: any[]) => any, type?: string) => void } }).libWrapper;
  if (typeof lw?.register !== 'function') return;
  const TokenClass = foundry.canvas?.placeables?.Token;
  if (!TokenClass?.prototype) return;
  _patched = true;

  const wrap = (methodName: '_refreshState' | '_refreshVisibility' | '_refreshNameplate') => {
    if (typeof (TokenClass.prototype as unknown as Record<string, unknown>)[methodName] !== 'function') return;
    lw.register(
      MODULE_ID,
      `foundry.canvas.placeables.Token.prototype.${methodName}`,
      function (this: foundry.canvas.placeables.Token, wrapped: (...args: unknown[]) => unknown, ...args: unknown[]) {
        const result = wrapped(...args);
        try {
          _applyAcquaintedNameplate(this);
        } catch (err) {
          console.error(`${MODULE_ID} | Acquainted nameplate ${methodName} override failed:`, err);
        }
        return result;
      },
      'WRAPPER'
    );
  };

  wrap('_refreshState');
  wrap('_refreshVisibility');
  wrap('_refreshNameplate');
}

export function refreshAcquaintedNameplates(): void {
  if (!canvas?.ready || !canvas.tokens) return;
  for (const token of canvas.tokens.placeables) {
    try {
      token.renderFlags?.set?.({ refreshState: true, refreshNameplate: true });
    } catch (err) {
      console.error(`${MODULE_ID} | Nameplate refresh failed:`, err);
    }
  }
}

function refreshHoveredAcquaintedNameplates(): void {
  if (!canvas?.ready || !canvas.tokens) return;
  for (const token of canvas.tokens.placeables) {
    if (!token.hover) continue;
    try {
      token.renderFlags?.set?.({ refreshState: true, refreshNameplate: true });
    } catch (err) {
      console.error(`${MODULE_ID} | Nameplate refresh failed:`, err);
    }
  }
}

export function registerAcquaintedNameplate(): void {
  Hooks.on('canvasReady', () => {
    _applyPatch();
    refreshAcquaintedNameplates();
  });

  if (canvas?.ready) {
    _applyPatch();
    refreshAcquaintedNameplates();
  }

  Hooks.on('controlToken', refreshHoveredAcquaintedNameplates);
  Hooks.on('createActor', _invalidateUserPcIdsCache);
  Hooks.on('updateActor', _invalidateUserPcIdsCache);
  Hooks.on('deleteActor', _invalidateUserPcIdsCache);
  Hooks.on('updateUser', _invalidateUserPcIdsCache);

  Hooks.on('updateSetting', setting => {
    if (String(setting?.key ?? '').startsWith(`${MODULE_ID}.`)) {
      refreshAcquaintedNameplates();
    }
  });

  ReputationEvents.on(ReputationEvents.EVENTS.DATA_CHANGED, refreshAcquaintedNameplates);
  ReputationEvents.on(ReputationEvents.EVENTS.DATA_LOADED, refreshAcquaintedNameplates);
  ReputationEvents.on(ReputationEvents.EVENTS.RELATION_CHANGED, refreshAcquaintedNameplates);
  ReputationEvents.on(ReputationEvents.EVENTS.HIDDEN_CHANGED, refreshAcquaintedNameplates);
  // isPlayerCharacter() depends on party membership stored in module data
  for (const ev of [
    ReputationEvents.EVENTS.DATA_CHANGED,
    ReputationEvents.EVENTS.DATA_LOADED,
    ReputationEvents.EVENTS.RELATION_CHANGED,
    ReputationEvents.EVENTS.HIDDEN_CHANGED
  ]) {
    ReputationEvents.on(ev, _invalidateUserPcIdsCache);
  }
}
