import { MODULE_ID } from '../constants.js';
import * as Data from '../data.js';
import * as Core from './index.js';

const SHOWSTOPPER_ID = 'showstopper';

export interface ShowstopperIntroContext {
  effectId?: string;
  actor?: Actor | null;
  token?: foundry.canvas.placeables.Token | null;
  tokenDoc?: TokenDocument | null;
  localOnly?: boolean;
  payload?: unknown;
}

let _registered = false;

function _isActiveGM(): boolean {
  const users = game.users as unknown as { activeGM?: User | null } | undefined;
  if (users && 'activeGM' in users) {
    return Boolean(users.activeGM?.isSelf);
  }
  return Boolean(game.user?.isGM);
}

export function isShowstopperActive(): boolean {
  return Boolean(game.modules.get(SHOWSTOPPER_ID)?.active);
}

async function _handleIntroductionPlayed(ctx: ShowstopperIntroContext | null | undefined): Promise<void> {
  if (!_isActiveGM()) return;
  if (!ctx || ctx.localOnly) return;

  const settings = Data.getSettings();
  if (!settings.enabled || settings.showstopperIntroAcquaint === false) return;

  const actorId = ctx.tokenDoc?.actorId || ctx.actor?.id || ctx.token?.document?.actorId || ctx.token?.actor?.id;
  if (!actorId) return;

  const baseActor = game.actors?.get(actorId);
  if (!baseActor) return;
  if (Core.isPlayerCharacter(actorId)) return;

  const party = Core.getActiveParty();
  if (!party) return;
  if ((party.members || []).includes(actorId)) return;
  if (Core.isAcquaintedWithParty(actorId)) return;

  try {
    await Core.introduceToParty(actorId);
  } catch (err) {
    console.error(`${MODULE_ID} | Failed to introduce actor from Showstopper:`, err);
  }
}

export function registerShowstopperIntegration(): void {
  if (_registered) return;
  if (!isShowstopperActive()) return;
  _registered = true;

  Hooks.on('showstopper.introductionPlayed' as Parameters<typeof Hooks.on>[0], ((ctx: ShowstopperIntroContext) => {
    void _handleIntroductionPlayed(ctx);
  }) as unknown as Parameters<typeof Hooks.on>[1]);
}
