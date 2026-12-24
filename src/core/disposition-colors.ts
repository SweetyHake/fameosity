import { MODULE_ID } from '../constants.js';
import * as Data from '../data.js';
import * as Core from './index.js';
import { ReputationEvents } from '../events.js';
import { partyAttitude, getMode, getRep, isKnownToModule, resolveAttitude } from './reputation.js';
export { isKnownToModule };

const PATCH_FLAG = '__fameosityDispositionPatch';

function _hexToInt(hex: string | null | undefined): number {
  const n = parseInt(String(hex ?? '').replace('#', ''), 16);
  return Number.isFinite(n) ? n : 0x8a8a8a;
}

function _getReferenceActorId(selfId: string | null | undefined): string | null {
  for (const token of (canvas?.tokens?.controlled || [])) {
    const actorId = token.document?.actorId || token.actor?.id;
    if (actorId && actorId !== selfId) return actorId;
  }
  return null;
}

function _factionOf(actorId: string): string | null {
  const faction = (Data.getData().factions || []).find(f => (f.members || []).includes(actorId));
  return faction?.id ?? null;
}

function _partyLabel(party: { name: string }): string {
  return Data.cleanName(party.name) || party.name.trim() || game.i18n.localize(`${MODULE_ID}.ui.active-party`);
}

function _factionLabel(faction: { name: string }): string {
  return Data.cleanName(faction.name) || faction.name.trim() || game.i18n.localize(`${MODULE_ID}.factions.new-faction`);
}

export function composedAttitude(npcId: string): number | null {
  return resolveAttitude(npcId, _getReferenceActorId(npcId));
}

export function describeAttitudeSource(npcId: string): string {
  const data = Data.getData();
  const refId = _getReferenceActorId(npcId);
  const fmt = (v: number) => (v > 0 ? `+${v}` : `${v}`);
  const party = Core.getActiveParty();

  if (refId) {
    const direct = data.individualRelations?.[npcId]?.[refId];
    if (direct !== undefined && direct !== 0) {
      const tier = Data.getTier(direct)?.name ?? '';
      return game.i18n.format(`${MODULE_ID}.tooltips.source-personal`, {
        name: Core.getDisplayName(refId),
        value: fmt(direct),
        tier
      });
    }

    const inParty = Boolean(party && (party.members || []).includes(refId));
    if (!inParty) {
      const refFaction = _factionOf(refId);
      const npcFactionObj = (data.factions || []).find(f => (f.members || []).includes(npcId));
      if (refFaction && npcFactionObj && refFaction !== npcFactionObj.id) {
        const factionStance = data.factionToFactionRelations?.[npcFactionObj.id]?.[refFaction];
        if (factionStance !== undefined) {
          const tier = Data.getTier(factionStance)?.name ?? '';
          return game.i18n.format(`${MODULE_ID}.tooltips.source-faction`, {
            faction: _factionLabel(npcFactionObj),
            value: fmt(factionStance),
            tier
          });
        }
      }
    }
  }

  if (party) {
    const partyName = _partyLabel(party);
    const mode = getMode(npcId, 'actor');
    if (mode !== 'manual' && (isKnownToModule(npcId) || partyAttitude(npcId, party.id) !== null)) {
      const val = getRep(npcId, 'actor');
      const tier = Data.getTier(val)?.name ?? '';
      const modeLabel = game.i18n.localize(`${MODULE_ID}.mode.${mode}`);
      return game.i18n.format(`${MODULE_ID}.tooltips.source-party-mode`, {
        party: partyName,
        value: fmt(val),
        tier,
        mode: modeLabel
      });
    }

    const personalParty = data.actorFactionRelations?.[npcId]?.[party.id];
    if (personalParty !== undefined && personalParty !== 0) {
      const tier = Data.getTier(personalParty)?.name ?? '';
      return game.i18n.format(`${MODULE_ID}.tooltips.source-party`, {
        party: partyName,
        value: fmt(personalParty),
        tier
      });
    }
    const faction = (data.factions || []).find(f => (f.members || []).includes(npcId));
    if (faction) {
      const inherited = data.factionToFactionRelations?.[faction.id]?.[party.id];
      if (inherited !== undefined) {
        const tier = Data.getTier(inherited)?.name ?? '';
        return game.i18n.format(`${MODULE_ID}.tooltips.source-faction`, {
          faction: _factionLabel(faction),
          value: fmt(inherited),
          tier
        });
      }
    }
    if (personalParty !== undefined) {
      const tier = Data.getTier(personalParty)?.name ?? '';
      return game.i18n.format(`${MODULE_ID}.tooltips.source-party`, {
        party: partyName,
        value: fmt(personalParty),
        tier
      });
    }
  }

  return '';
}

function _overrideColor(token: foundry.canvas.placeables.Token): number | null {
  if (Data.getSettings().dynamicDispositionColors === false) return null;

  const D = CONST.TOKEN_DISPOSITIONS;
  if (token.document.disposition === D.SECRET) return null;

  const actor = token.actor;
  if (!actor) return null;
  const npcId = actor.id!;
  if (!isKnownToModule(npcId)) return null;

  const refId = _getReferenceActorId(npcId);
  const refIsNpc = !!refId && !Core.isPlayerCharacter(refId!);

  if (Core.isPlayerCharacter(npcId)) {
    if (!refIsNpc) return null;
    const data = Data.getData();
    const value = data.individualRelations?.[refId!]?.[npcId!]
      ?? data.individualRelations?.[npcId!]?.[refId!]
      ?? 0;
    const color = Data.getTier(value)?.color;
    return color ? _hexToInt(color) : null;
  }

  const value = composedAttitude(npcId);
  if (value === null || value === undefined) return null;

  const color = Data.getTier(value)?.color;
  return color ? _hexToInt(color) : null;
}

let _patched = false;
const _lastBorderOverride = new WeakMap<foundry.canvas.placeables.Token, number | null>();

function _applyPatch(): void {
  if (_patched) return;
  const lw = (globalThis as { libWrapper?: { register: (id: string, target: string, fn: (...args: any[]) => any, type?: string) => void } }).libWrapper;
  if (typeof lw?.register !== 'function') return;
  const TokenClass = foundry.canvas?.placeables?.Token;
  if (!TokenClass?.prototype?.getDispositionColor) return;
  _patched = true;
  lw.register(
    MODULE_ID,
    'foundry.canvas.placeables.Token.prototype.getDispositionColor',
    function (this: foundry.canvas.placeables.Token, wrapped: (...args: unknown[]) => number, ...args: unknown[]) {
      const baseColor = wrapped(...args);
      try {
        const override = _overrideColor(this);
        _lastBorderOverride.set(this, override ?? null);
        if (override !== null && override !== undefined) return override;
      } catch (err) {
        console.error(`${MODULE_ID} | Disposition color override failed:`, err);
      }
      return baseColor;
    },
    'WRAPPER'
  );
}

function _refreshTokenBorder(token: foundry.canvas.placeables.Token | null | undefined): void {
  if (!token || token.destroyed) return;
  try {
    token.renderFlags?.set?.({ refreshBorder: true });
  } catch (err) {
    console.error(`${MODULE_ID} | Border refresh failed:`, err);
  }
}

export function refreshDispositionBorders(onlyKnown = false): void {
  if (!canvas?.ready || !canvas.tokens) return;
  for (const token of canvas.tokens.placeables) {
    if (onlyKnown) {
      const actorId = token.document?.actorId || token.actor?.id;
      if (!actorId || !isKnownToModule(actorId)) continue;
      if (!token.controlled) {
        const nextOverride = _overrideColor(token);
        if (_lastBorderOverride.has(token) && _lastBorderOverride.get(token) === (nextOverride ?? null)) {
          continue;
        }
        _lastBorderOverride.set(token, nextOverride ?? null);
      }
    }
    _refreshTokenBorder(token);
  }
}

export function registerDispositionColors(): void {
  Hooks.on('canvasReady', () => {
    _applyPatch();
    refreshDispositionBorders();
  });

  if (canvas?.ready) {
    _applyPatch();
    refreshDispositionBorders();
  }

  let controlPending = false;
  const scheduleKnownRefresh = () => {
    if (controlPending) return;
    controlPending = true;
    queueMicrotask(() => {
      controlPending = false;
      if (Data.getSettings().dynamicDispositionColors === false) return;
      refreshDispositionBorders(true);
    });
  };

  Hooks.on('controlToken', () => {
    if (Data.getSettings().dynamicDispositionColors === false) return;
    scheduleKnownRefresh();
  });

  const debouncedKnownRefresh = foundry.utils.debounce(() => {
    if (Data.getSettings().dynamicDispositionColors === false) return;
    refreshDispositionBorders(true);
  }, 100);

  Hooks.on('updateToken', (doc: any, changed: Record<string, unknown> | undefined) => {
    if (Data.getSettings().dynamicDispositionColors === false) return;
    if (
      changed
      && !('disposition' in changed)
      && !('actorId' in changed)
      && !('actorLink' in changed)
    ) {
      return;
    }
    const token = doc?.object ?? canvas?.tokens?.get?.(doc?.id);
    if (changed && ('actorId' in changed || 'actorLink' in changed) && token?.controlled) {
      debouncedKnownRefresh();
      return;
    }
    if (token) {
      _refreshTokenBorder(token);
    } else {
      debouncedKnownRefresh();
    }
  });

  Hooks.on('updateSetting', setting => {
    if (String(setting?.key ?? '').startsWith(`${MODULE_ID}.`)) {
      refreshDispositionBorders();
    }
  });

  ReputationEvents.on(ReputationEvents.EVENTS.DATA_CHANGED, () => refreshDispositionBorders());
  ReputationEvents.on(ReputationEvents.EVENTS.DATA_LOADED, () => refreshDispositionBorders());
}
