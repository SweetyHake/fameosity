import { MODULE_ID, Faction } from '../constants.js';
import * as Data from '../data.js';
import { ReputationEvents } from '../events.js';
import * as Factions from './factions.js';
import * as Actors from './actors.js';

export function getActivePartyId(): string | null {
  return Data.getData().activePartyId || null;
}

export function getActiveParty(): Faction | null {
  const partyId = getActivePartyId();
  if (!partyId) return null;
  const factions = Factions.getFactions();
  return factions.find(f => f.id === partyId && f.factionType === 'group') || null;
}

export async function setActiveParty(factionId: string | null): Promise<boolean> {
  const data = Data.getData();

  if (factionId) {
    const faction = Factions.getFactions().find(f => f.id === factionId);
    if (!faction || faction.factionType !== 'group') {
      console.warn(`${MODULE_ID} | Cannot set non-group faction as active party`);
      return false;
    }
  }

  data.activePartyId = factionId || null;
  await Data.setData(data);
  ReputationEvents.emit(ReputationEvents.EVENTS.FACTION_CHANGED, { activePartyId: factionId });
  return true;
}

export function isActiveParty(factionId: string): boolean {
  return getActivePartyId() === factionId;
}

export async function activateParty(factionId: string): Promise<void> {
  await setActiveParty(factionId);
}

export async function ensureActiveParty(): Promise<Faction | null | undefined> {
  const activeParty = getActiveParty();
  if (activeParty) return activeParty;

  const factions = Factions.getFactions();
  const existingGroup = factions.find(f => f.factionType === 'group' && (f.members || []).length > 0);

  if (existingGroup) {
    await setActiveParty(existingGroup.id);
    return existingGroup;
  }

  const pcs = Actors.getPCs();
  if (pcs.length === 0) return null;

  const newParty = await Factions.addFaction({
    name: game.i18n.localize(`${MODULE_ID}.party.default-name`),
    factionType: 'group',
    image: 'icons/svg/combat.svg'
  });

  for (const pc of pcs) {
    await Factions.addFactionMember(newParty.id, pc.id!);
  }

  await setActiveParty(newParty.id);

  return Factions.getFactions().find(f => f.id === newParty.id);
}
