import { MODULE_ID } from '../constants.js';
import * as Data from '../data.js';
import { ReputationEvents } from '../events.js';
import * as Core from '../core/index.js';
import { getMode, setMode } from '../core/reputation.js';
import { PickerApp } from './PickerApp.js';
import { LOCATION_TYPES, FACTION_TYPES, buildActorData, buildFactionData, buildLocationData, buildDetail, canEditActor, ActorViewData, FactionViewData, LocationViewData, EntityDetail } from './relations/RelationsBuilders.js';
import { loadState, saveState, resolvePinnedOwner, ensureTreeExpanded, restoreNavGroups, restoreSections, restoreDescriptions, restoreSubsections, restoreScroll, restoreNavWidth, RelationsViewerState } from './relations/RelationsState.js';
import { openSlotDropdown, closeSlotDropdowns, DropdownItem } from './relations/RelationsDropdown.js';
import { attachInputListeners, attachBarListeners, attachNavSearchListener, attachResizeHandle, attachImagePopout, attachRankDragDrop, updateBarVisual, fitTierBadges } from './relations/RelationsListeners.js';
import { attachDropListeners, attachNestingDragDrop, attachDetailSectionDrop, attachNavTreeSidebarDrop } from './relations/RelationsDragDrop.js';
import { attachContextMenu } from './relations/RelationsContext.js';
import { ensureRelationsTemplates } from '../core/templates.js';
import { TreeNode } from '../core/tree.js';

const MODE_IDS = ['manual', 'auto', 'hybrid'];
const MODE_ICONS: Record<string, string> = {
  manual: 'fa-solid fa-hand',
  auto: 'fa-solid fa-robot',
  hybrid: 'fa-solid fa-shuffle'
};

interface RelationsRenderContext extends foundry.applications.api.ApplicationV2.RenderContext {
  min: number;
  max: number;
  isGM: boolean;
  pcs: Actor[];
  allLocations: TreeNode<LocationViewData>[];
  allFactions: TreeNode<FactionViewData>[];
  playerActors: ActorViewData[];
  npcActors: ActorViewData[];
  selectedType: string | null | undefined;
  selectedId: string | null | undefined;
  detail: EntityDetail | null;
  navSearch: string;
  moduleId: string;
  ownerActor: { id: string; name: string; img: string; isTracked: boolean } | null;
  activePartyId: string | null;
  activePartyName: string | null;
  locationTypes: { id: string; icon: string; name: string }[];
  factionTypes: { id: string; icon: string; name: string }[];
}

export class RelationsViewerApp extends foundry.applications.api.HandlebarsApplicationMixin(
  foundry.applications.api.ApplicationV2
) {

  static override PARTS = {
    content: { template: `modules/${MODULE_ID}/templates/relations/main.hbs` }
  };

  // state fields pinned by loadState/saveState (see RelationsState.ts)
  declare closedNavGroups: RelationsViewerState['closedNavGroups'];
  declare openSections: RelationsViewerState['openSections'];
  declare collapsedDescriptions: RelationsViewerState['collapsedDescriptions'];
  declare collapsedSubsections: RelationsViewerState['collapsedSubsections'];
  declare treeExpandedLocations: RelationsViewerState['treeExpandedLocations'];
  declare treeExpandedFactions: RelationsViewerState['treeExpandedFactions'];
  declare navWidth: RelationsViewerState['navWidth'];
  declare selectedType: RelationsViewerState['selectedType'];
  declare selectedId: RelationsViewerState['selectedId'];
  declare pinnedOwnerActorId: RelationsViewerState['pinnedOwnerActorId'];
  declare navSearch: string;
  declare scrollPos: number;
  declare navScrollPos: number;

  declare ownerActorId: string | null;
  declare _unsubscribers: (() => void)[];
  declare _busy: boolean;
  declare _editingDescriptions: Set<string>;
  declare _descriptionTabs: Map<string, 'public' | 'gm'>;
  declare _navSearchFocus: { start: number | null; end: number | null } | null | undefined;

  constructor(options: foundry.applications.api.ApplicationV2.Configuration = {} as foundry.applications.api.ApplicationV2.Configuration) {
    super(options);
    loadState(this);
    this.scrollPos = 0;
    this._unsubscribers = [];
    this._busy = false;
    this._editingDescriptions = new Set();
    this._descriptionTabs = new Map();
    this.ownerActorId = resolvePinnedOwner(this);
    if (!this.selectedType && this.ownerActorId) {
      this.selectedType = 'actor';
      this.selectedId = this.ownerActorId;
    }
  }

  override get title(): string {
    return game.i18n.localize(`${MODULE_ID}.relations.viewer-title`);
  }

  _saveState(): void { saveState(this); }
  _ensureTreeExpanded(type: string, id: string): void { ensureTreeExpanded(this, type, id); }
  _updateBarVisual(container: HTMLElement, value: number): void { updateBarVisual(container, value); }

  protected override async _onFirstRender(): Promise<void> {
    this._subscribeToEvents();
    if (game.user.isGM) void Core.ensureActiveParty();
    this._blockWheelSpin();
  }

  /* #15: range/number inputs stay focused after a click and keep spinning on the
   * mouse wheel, so scrolling a faction page silently nudged attitude values.
   * The wheel never changes values now — drag, arrow keys and the counters only;
   * blurring a focused input lets the page keep scrolling with the next tick. */
  _blockWheelSpin(): void {
    this.element.addEventListener('wheel', event => {
      const input = (event.target as HTMLElement | null)?.closest?.<HTMLElement>('input[type="range"], input[type="number"]');
      if (!input) return;
      event.preventDefault();
      if (document.activeElement === input) input.blur();
    }, { capture: true, passive: false });
  }

  _subscribeToEvents(): void {
    this._unsubscribers.forEach(unsub => typeof unsub === 'function' && unsub());
    this._unsubscribers = [];

    const scheduleRender = foundry.utils.debounce(() => {
      if (this._busy || !this.rendered) return;
      this.render();
    }, 120);
    this._unsubscribers = Object.values(ReputationEvents.EVENTS).map(event =>
      ReputationEvents.on(event, scheduleRender)
    );
  }

  override async close(options: foundry.applications.api.ApplicationV2.ClosingOptions = {}): Promise<this | void> {
    this._saveState();
    closeSlotDropdowns();
    Core.disconnectThumbnails(this.element);
    this._unsubscribers.forEach(unsub => typeof unsub === 'function' && unsub());
    this._unsubscribers = [];
    return super.close(options);
  }

  protected override async _prepareContext(options: unknown): Promise<RelationsRenderContext> {
    await ensureRelationsTemplates();
    const { min, max } = Data.getLimits();
    const isGM = game.user.isGM;
    const pcs = Core.getPCs();
    const rawFactions = Core.getFactions();

    let allActorsFlat = (await Promise.all(
      Core.getTracked().map(id => buildActorData(id, min, max, pcs, rawFactions, isGM))
    )).filter((a): a is ActorViewData => Boolean(a));

    // sidebar must list every active-party member, even if not added to tracking
    const earlyParty = Core.getActiveParty();
    const trackedSet = new Set(Core.getTracked());
    const untrackedPartyMembers = (earlyParty?.members || []).filter(id => !trackedSet.has(id));
    if (untrackedPartyMembers.length) {
      const extras = (await Promise.all(
        untrackedPartyMembers.map(id => buildActorData(id, min, max, pcs, rawFactions, isGM))
      )).filter((a): a is ActorViewData => Boolean(a));
      allActorsFlat.push(...extras);
    }

    let allFactionsFlat = await Promise.all(
      rawFactions.map(f => buildFactionData(f, pcs, min, max, isGM))
    );

    let allLocationsFlat = await Promise.all(
      Core.getLocations().map(l => buildLocationData(l, allFactionsFlat, allActorsFlat, isGM))
    );

    if (!isGM) {
      allActorsFlat = allActorsFlat.filter(a => !a.hidden).map(a => ({
        ...a,
        relations: a.relations.filter(r => !r.hidden && !r.targetHidden && (a.isActivePartyMember || r.acquainted)),
        playerRelations: a.playerRelations.filter(r => !r.hidden && !r.targetHidden && (a.isActivePartyMember || r.acquainted)),
        npcRelations: a.npcRelations.filter(r => !r.hidden && !r.targetHidden),
        factionRelations: a.factionRelations.filter(r => !r.hidden && !r.factionHidden)
      }));
      allFactionsFlat = allFactionsFlat.filter(f => !f.hidden).map(f => ({
        ...f,
        members: f.members.filter(m => !m.hidden && !m.actorHidden),
        factionRels: f.factionRels.filter(r => !r.hidden),
        factionPcRels: f.factionPcRels.filter(r => !r.hidden),
        factionNpcRels: f.factionNpcRels.filter(r => !r.hidden),
        factionToFactionRels: f.factionToFactionRels.filter(r => !r.hidden && !r.targetHidden)
      }));
      allLocationsFlat = allLocationsFlat.filter(l => !l.hidden).map(l => ({
        ...l,
        factionsList: l.factionsList.filter(f => !f.locItemHidden && !f.hidden),
        actorsList: l.actorsList.filter(a => !a.locItemHidden && !a.hidden)
      }));
    }

    allLocationsFlat.sort((a, b) => a.name.localeCompare(b.name));
    allFactionsFlat.sort((a, b) => a.name.localeCompare(b.name));

    let allLocations = Core.buildTree(allLocationsFlat, this.treeExpandedLocations);
    let allFactions = Core.buildTree(allFactionsFlat, this.treeExpandedFactions);

    if (this.navSearch) {
      const q = this.navSearch.toLowerCase();
      allLocations = allLocations.filter(l => l.name.toLowerCase().includes(q));
      allFactions = allFactions.filter(f => f.name.toLowerCase().includes(q));
      allActorsFlat = allActorsFlat.filter(a => a.name.toLowerCase().includes(q));
    }

    const activeParty = Core.getActiveParty();
    const activePartyMembers = activeParty ? new Set(activeParty.members || []) : null;
    const { pcs: playerActorsRaw, npcs: npcActorsRaw } = Core.separatePlayerAndNPC(allActorsFlat);

    let playerActors: ActorViewData[];
    let npcActors: ActorViewData[];
    if (activePartyMembers) {
      // party members form the first group; every other tracked actor must stay visible in the second one
      playerActors = allActorsFlat.filter(a => activePartyMembers.has(a.id));
      npcActors = allActorsFlat.filter(a => !activePartyMembers.has(a.id));
    } else {
      playerActors = playerActorsRaw;
      npcActors = npcActorsRaw;
    }

    playerActors.sort((a, b) => a.name.localeCompare(b.name));
    npcActors.sort((a, b) => a.name.localeCompare(b.name));

    let detail: EntityDetail | null = null;
    if (this.selectedType && this.selectedId) {
      detail = buildDetail(this, this.selectedType, this.selectedId, allLocations, allFactions, allActorsFlat);
      if (detail) {
        const key = `${this.selectedType}:${this.selectedId}`;
        detail.descTab = isGM ? (this._descriptionTabs.get(key) || 'public') : 'public';
        if (isGM || ('canEdit' in detail && detail.canEdit)) {
          detail.isEditingDescription = this._editingDescriptions.has(key);
        }
      }
    }

    let ownerActor: RelationsRenderContext['ownerActor'] = null;
    if (this.ownerActorId) {
      const actor = game.actors!.get(this.ownerActorId);
      if (actor) {
        ownerActor = {
          id: actor.id!,
          name: Core.getDisplayName(actor.id!),
          img: actor.img || 'icons/svg/mystery-man.svg',
          isTracked: Core.getTracked().includes(actor.id!)
        };
      }
    }

    return {
      min, max, isGM, pcs, allLocations, allFactions, playerActors, npcActors,
      selectedType: this.selectedType, selectedId: this.selectedId,
      detail, navSearch: this.navSearch, moduleId: MODULE_ID, ownerActor,
      activePartyId: Core.getActivePartyId(),
      activePartyName: activeParty ? (Data.cleanName(activeParty.name) || activeParty.name.trim() || null) : null,
      locationTypes: LOCATION_TYPES.map(t => ({ ...t, name: game.i18n.localize(`${MODULE_ID}.types.location.${t.id}`) })),
      factionTypes: FACTION_TYPES.map(t => ({ ...t, name: game.i18n.localize(`${MODULE_ID}.types.faction.${t.id}`) }))
    };
  }

  protected override async _onRender(context: unknown, options: unknown): Promise<void> {
    closeSlotDropdowns();
    const html = this.element;
    const content = html.querySelector<HTMLElement>('.fame-relations-content');
    if (content) {
      content.classList.add('no-transitions');
      requestAnimationFrame(() => requestAnimationFrame(() => content.classList.remove('no-transitions')));
    }
    attachInputListeners(html, this);
    attachBarListeners(html, this);
    attachNavSearchListener(html, this);
    attachResizeHandle(html, this);
    attachContextMenu(html, this);
    attachImagePopout(html);
    Core.hydrateThumbnails(html);
    if (game.user.isGM) {
      attachDropListeners(html);
      attachNestingDragDrop(html, this);
      attachRankDragDrop(html);
      attachDetailSectionDrop(html);
      attachNavTreeSidebarDrop(html, this);
    }
    restoreNavGroups(html, this);
    restoreSections(html, this);
    restoreDescriptions(html, this);
    restoreSubsections(html, this);
    restoreScroll(html, this);
    restoreNavWidth(html, this);
    fitTierBadges(html);
    const panel = html.querySelector<HTMLElement>('.fame-detail-panel');
    if (panel) panel.addEventListener('scroll', () => { this.scrollPos = panel.scrollTop; }, { passive: true });
    const navTree = html.querySelector<HTMLElement>('.fame-nav-tree');
    if (navTree) navTree.addEventListener('scroll', () => { this.navScrollPos = navTree.scrollTop; }, { passive: true });
    (Hooks.callAll as (hook: string, ...args: unknown[]) => boolean)(`${MODULE_ID}.renderRelationsViewer`, this, html);
  }

  static #onSelectEntity(this: RelationsViewerApp, event: PointerEvent, target: HTMLElement) {
    event.stopPropagation();
    this.selectedType = target.dataset.entityType;
    this.selectedId = target.dataset.entityId;
    this.scrollPos = 0;
    this._ensureTreeExpanded(this.selectedType!, this.selectedId!);
    this._saveState();
    this.render();
  }

  static #onGoToOwner(this: RelationsViewerApp, event: PointerEvent, target: HTMLElement) {
    event.stopPropagation();
    if (!this.ownerActorId) return;
    RelationsViewerApp.#trackAndSelectActor(this, this.ownerActorId);
  }

  static #trackAndSelectActor(app: RelationsViewerApp, actorId: string) {
    const actor = game.actors!.get(actorId);
    const tracked = Core.getTracked();
    if (actor && !tracked.includes(actorId)) {
      if (!actor.hasPlayerOwner) void Core.ensureImportant(actor);
      void Core.addTracked(actorId);
    }
    app.selectedType = 'actor';
    app.selectedId = actorId;
    app.scrollPos = 0;
    app._saveState();
    app.render();
  }

  static #onOpenOwnerPicker(this: RelationsViewerApp, event: PointerEvent, target: HTMLElement) {
    event.stopPropagation();
    const pcs = Core.getPCs().filter(a =>
      game.user.isGM || a.testUserPermission(game.user, CONST.DOCUMENT_OWNERSHIP_LEVELS.OBSERVER));
    if (!pcs.length) return;

    const items: DropdownItem[] = [{ header: true, label: game.i18n.localize(`${MODULE_ID}.ui.pick-character`) }];
    for (const pc of pcs) {
      items.push({
        img: pc.img ?? undefined,
        label: Core.getDisplayName(pc.id!),
        checked: pc.id === this.ownerActorId,
        action: async () => {
          this.pinnedOwnerActorId = pc.id!;
          this.ownerActorId = pc.id!;
          try {
            await game.user.setFlag(MODULE_ID as "core", 'ownerActorId' as "sheetLock", pc.id! as unknown as boolean);
          } catch (err) {
            console.warn(`${MODULE_ID} | Could not persist pinned owner on user:`, err);
          }
          RelationsViewerApp.#trackAndSelectActor(this, pc.id!);
        }
      });
    }

    openSlotDropdown(target.closest<HTMLElement>('.fame-context-slot') ?? target, items);
  }

  static #onOpenPartyPicker(this: RelationsViewerApp, event: PointerEvent, target: HTMLElement) {
    event.stopPropagation();
    if (!game.user.isGM) return;

    const items: DropdownItem[] = [{ header: true, label: game.i18n.localize(`${MODULE_ID}.ui.pick-party`) }];
    for (const group of Core.getFactions().filter(f => f.factionType === 'group')) {
      items.push({
        img: group.image,
        label: group.name,
        checked: Core.isActiveParty(group.id),
        action: async () => {
          await Core.setActiveParty(group.id);
          this.render();
        }
      });
    }

    items.push({ separator: true });
    items.push({
      icon: 'fa-solid fa-plus',
      label: game.i18n.localize(`${MODULE_ID}.ui.create-group`),
      action: () => { void import('./EntityCreatorApp.js').then(m => m.EntityCreatorApp.openFactionCreator()); }
    });

    openSlotDropdown(target.closest<HTMLElement>('.fame-context-slot') ?? target, items);
  }

  static async #onCreateActiveParty(this: RelationsViewerApp, event: PointerEvent, target: HTMLElement) {
    event.stopPropagation();
    if (!game.user.isGM) return;
    const before = Core.getActivePartyId();
    await Core.ensureActiveParty();
    if (Core.getActivePartyId() !== before) {
      this.render();
    } else if (!Core.getActivePartyId()) {
      ui.notifications.warn(game.i18n.localize(`${MODULE_ID}.ui.no-active-party-gm`));
    }
  }

  static #onOpenActorSheet(this: RelationsViewerApp, event: PointerEvent, target: HTMLElement) {
    event.stopPropagation();
    const actor = game.actors!.get(target.dataset.actorId!);
    if (actor?.isOwner) actor.sheet?.render(true);
  }

  static #onToggleNavGroup(this: RelationsViewerApp, event: PointerEvent, target: HTMLElement) {
    event.stopPropagation();
    const group = target.dataset.group!;
    const el = target.closest<HTMLElement>('.fame-nav-group');
    if (!el) return;
    el.classList.toggle('open');
    if (el.classList.contains('open')) this.closedNavGroups.delete(group);
    else this.closedNavGroups.add(group);
    this._saveState();
  }

  static #onToggleTreeExpand(this: RelationsViewerApp, event: PointerEvent, target: HTMLElement) {
    event.stopPropagation();
    const { id, type } = target.dataset;
    const set = type === 'faction' ? this.treeExpandedFactions : this.treeExpandedLocations;
    set.has(id!) ? set.delete(id!) : set.add(id!);
    this._saveState();
    this.render();
  }

  static #onToggleDetailSection(this: RelationsViewerApp, event: PointerEvent, target: HTMLElement) {
    event.stopPropagation();
    const section = target.dataset.section!;
    const el = target.closest<HTMLElement>('.fame-detail-section');
    if (!el) return;
    el.classList.toggle('open');
    if (el.classList.contains('open')) this.openSections.add(section);
    else this.openSections.delete(section);
    this._saveState();
  }

  static async #onToggleHidden(this: RelationsViewerApp, event: PointerEvent, target: HTMLElement) {
    event.stopPropagation();
    if (!game.user.isGM) return;
    target.classList.toggle('active');
    this.element?.querySelector(`.fame-nav-item[data-entity-id="${target.dataset.id}"]`)?.classList.toggle('is-hidden');
    await Core.toggleHidden(target.dataset.type!, target.dataset.id!);
  }

  static async #onTogglePartyAcquaintance(this: RelationsViewerApp, event: PointerEvent, target: HTMLElement) {
    event.stopPropagation();
    if (!game.user.isGM) return;
    const id = target.dataset.id;
    if (!id) return;
    await Core.togglePartyAcquaintance(id);
  }

  static async #onToggleAcquaintance(this: RelationsViewerApp, event: PointerEvent, target: HTMLElement) {
    event.stopPropagation();
    if (!game.user.isGM) return;
    const { entityId, targetId } = target.dataset;
    if (!entityId || !targetId) return;
    await Core.toggleAcquaintance(entityId, targetId);
  }

  static async #onToggleRelationHidden(this: RelationsViewerApp, event: PointerEvent, target: HTMLElement) {
    event.stopPropagation();
    if (!game.user.isGM) return;
    target.classList.toggle('active');
    target.closest('.fame-detail-rel-row')?.classList.toggle('is-hidden');
    await Core.toggleRelationHidden(target.dataset.relType as 'individual' | 'faction' | 'actorFaction' | 'factionToFaction', target.dataset.entityId!, target.dataset.targetId!);
  }

  static async #onSetLocationControl(this: RelationsViewerApp, event: PointerEvent, target: HTMLElement) {
    event.stopPropagation();
    if (!game.user.isGM) return;
    const { PickerApp: PickerAppAsync } = await import('./PickerApp.js');
    PickerAppAsync.openFactionPicker({
      callback: async factionId => {
        const locations = Core.getLocations();
        const loc = locations.find(l => l.id === target.dataset.location);
        if (loc) {
          loc.controlledBy = factionId;
          await Core.setLocations(locations);
        }
      }
    });
  }

  static async #onClearLocationControl(this: RelationsViewerApp, event: PointerEvent, target: HTMLElement) {
    event.stopPropagation();
    if (!game.user.isGM) return;
    const locations = Core.getLocations();
    const loc = locations.find(l => l.id === target.dataset.location);
    if (loc) {
      delete loc.controlledBy;
      await Core.setLocations(locations);
    }
  }

  static async #onToggleMemberHidden(this: RelationsViewerApp, event: PointerEvent, target: HTMLElement) {
    event.stopPropagation();
    if (!game.user.isGM) return;
    target.classList.toggle('active');
    target.closest('.fame-detail-member-row')?.classList.toggle('is-hidden');
    await Core.toggleMemberHidden(target.dataset.faction!, target.dataset.actor!);
  }

  static async #onToggleLocationItemHidden(this: RelationsViewerApp, event: PointerEvent, target: HTMLElement) {
    event.stopPropagation();
    if (!game.user.isGM) return;
    target.classList.toggle('active');
    target.closest('.fame-detail-rel-row')?.classList.toggle('is-hidden');
    await Core.toggleLocationItemHidden(target.dataset.location!, target.dataset.itemType!, target.dataset.itemId!);
  }

  static #onOpenActorModePicker(this: RelationsViewerApp, event: PointerEvent, target: HTMLElement) {
    RelationsViewerApp.#openModeDropdown(event, target, 'actor');
  }

  static #onOpenFactionModePicker(this: RelationsViewerApp, event: PointerEvent, target: HTMLElement) {
    RelationsViewerApp.#openModeDropdown(event, target, 'faction');
  }

  static #openModeDropdown(event: PointerEvent, target: HTMLElement, type: 'actor' | 'faction') {
    event.stopPropagation();
    if (!game.user.isGM) return;
    const id = target.dataset.id!;
    const current = getMode(id, type);
    openSlotDropdown(target, MODE_IDS.map(mode => ({
      icon: MODE_ICONS[mode]!,
      label: game.i18n.localize(`${MODULE_ID}.mode.${mode}`),
      tooltip: game.i18n.localize(`${MODULE_ID}.tooltips.mode-${mode}`),
      checked: mode === current,
      action: () => { void setMode(id, type, mode as 'manual' | 'auto' | 'hybrid'); }
    })), { align: 'center' });
  }

  static async #onDelete(this: RelationsViewerApp, event: PointerEvent, target: HTMLElement) {
    event.stopPropagation();
    if (!game.user.isGM) return;
    const { id, type } = target.dataset;
    if (!await Core.confirmDelete(game.i18n.localize(`${MODULE_ID}.confirm.delete-title`), game.i18n.localize(`${MODULE_ID}.confirm.delete-${type}`))) return;
    if (type === 'faction') await Core.deleteFaction(id!);
    else if (type === 'location') await Core.deleteLocation(id!);
    else await Core.removeFromTrackedOrParty(id!);
    if (this.selectedId === id) { this.selectedType = null; this.selectedId = null; this._saveState(); }
  }

  static async #onUnnest(this: RelationsViewerApp, event: PointerEvent, target: HTMLElement) {
    event.stopPropagation();
    if (!game.user.isGM) return;
    if (target.dataset.type === 'location') await Core.setLocationParent(target.dataset.id!, null);
    else if (target.dataset.type === 'faction') await Core.setFactionParent(target.dataset.id!, null);
  }

  static async #onAddChildLocation(this: RelationsViewerApp, event: PointerEvent, target: HTMLElement) {
    event.stopPropagation();
    if (!game.user.isGM) return;
    const loc = Core.getLocation(target.dataset.parent!);
    if (!loc || Core.getValidChildLocationTypes(loc.locationType).length === 0) {
      ui.notifications.warn(game.i18n.localize(`${MODULE_ID}.errors.cannotNest`));
      return;
    }
    void import('./EntityCreatorApp.js').then(m => m.EntityCreatorApp.openLocationCreator(target.dataset.parent));
  }

  static async #onAddChildFaction(this: RelationsViewerApp, event: PointerEvent, target: HTMLElement) {
    event.stopPropagation();
    if (!game.user.isGM) return;
    const fac = Core.getFaction(target.dataset.parent!);
    if (!fac || Core.getValidChildFactionTypes(fac.factionType).length === 0) {
      ui.notifications.warn(game.i18n.localize(`${MODULE_ID}.errors.cannotNest`));
      return;
    }
    void import('./EntityCreatorApp.js').then(m => m.EntityCreatorApp.openFactionCreator(target.dataset.parent));
  }

  static #onOpenLocationCreator(this: RelationsViewerApp) { void import('./EntityCreatorApp.js').then(m => m.EntityCreatorApp.openLocationCreator()); }
  static #onOpenFactionCreator(this: RelationsViewerApp) { void import('./EntityCreatorApp.js').then(m => m.EntityCreatorApp.openFactionCreator()); }
  static #onOpenActorCreator(this: RelationsViewerApp) { void import('./EntityCreatorApp.js').then(m => m.EntityCreatorApp.openActorCreator()); }
  static #onOpenReputationSettings(this: RelationsViewerApp) { void game.modules.get(MODULE_ID)?.api?.openReputationSettings?.(); }

  static async #onTogglePartyActive(this: RelationsViewerApp, event: PointerEvent, target: HTMLElement) {
    event.stopPropagation();
    if (game.user.isGM) await Core.activateParty(target.dataset.factionId!);
  }

  static async #onAddMember(this: RelationsViewerApp, event: PointerEvent, target: HTMLElement) {
    event.stopPropagation();
    if (!game.user.isGM) return;
    const fac = Core.getFaction(target.dataset.faction!);
    PickerApp.openActorPicker({
      filter: a => !(fac?.members || []).includes(a.id),
      callback: async aId => {
        const actor = game.actors!.get(aId);
        if (actor && !actor.hasPlayerOwner) await Core.ensureImportant(actor);
        await Core.addFactionMember(target.dataset.faction!, aId);
      }
    });
  }

  static async #onRemoveMember(this: RelationsViewerApp, event: PointerEvent, target: HTMLElement) {
    event.stopPropagation();
    if (!game.user.isGM) return;
    if (!await Core.confirmDelete(game.i18n.localize(`${MODULE_ID}.confirm.delete-title`), game.i18n.localize(`${MODULE_ID}.confirm.delete-member`))) return;
    await Core.removeFactionMember(target.dataset.faction!, target.dataset.actor!);
  }

  static async #onAddRank(this: RelationsViewerApp, event: PointerEvent, target: HTMLElement) {
    event.stopPropagation();
    if (!game.user.isGM) return;
    await Core.addFactionRank(target.dataset.faction!, { name: game.i18n.localize(`${MODULE_ID}.ranks.new-rank`), color: "#6a6a6a", multiplier: 1 });
  }

  static async #onDeleteRank(this: RelationsViewerApp, event: PointerEvent, target: HTMLElement) {
    event.stopPropagation();
    if (!game.user.isGM) return;
    if (!await Core.confirmDelete(game.i18n.localize(`${MODULE_ID}.confirm.delete-title`), game.i18n.localize(`${MODULE_ID}.confirm.delete-rank`))) return;
    await Core.removeFactionRank(target.dataset.faction!, target.dataset.rank!);
  }

  static async #onAddFactionToLoc(this: RelationsViewerApp, event: PointerEvent, target: HTMLElement) {
    event.stopPropagation();
    if (!game.user.isGM) return;
    const loc = Core.getLocation(target.dataset.location!);
    PickerApp.openFactionPicker({ filter: f => !(loc?.factions || []).includes(f.id), callback: async fId => await Core.addFactionToLocation(target.dataset.location!, fId) });
  }

  static async #onRemoveFactionFromLoc(this: RelationsViewerApp, event: PointerEvent, target: HTMLElement) {
    event.stopPropagation();
    if (!game.user.isGM) return;
    if (!await Core.confirmDelete(game.i18n.localize(`${MODULE_ID}.confirm.delete-title`), game.i18n.localize(`${MODULE_ID}.confirm.remove-from-location`))) return;
    await Core.removeFactionFromLocation(target.dataset.location!, target.dataset.faction!);
  }

  static async #onAddActorToLoc(this: RelationsViewerApp, event: PointerEvent, target: HTMLElement) {
    event.stopPropagation();
    if (!game.user.isGM) return;
    const loc = Core.getLocation(target.dataset.location!);
    PickerApp.openActorPicker({ filter: a => !(loc?.actors || []).includes(a.id), callback: async aId => await Core.addActorToLocation(target.dataset.location!, aId) });
  }

  static async #onRemoveActorFromLoc(this: RelationsViewerApp, event: PointerEvent, target: HTMLElement) {
    event.stopPropagation();
    if (!game.user.isGM) return;
    if (!await Core.confirmDelete(game.i18n.localize(`${MODULE_ID}.confirm.delete-title`), game.i18n.localize(`${MODULE_ID}.confirm.remove-from-location`))) return;
    await Core.removeActorFromLocation(target.dataset.location!, target.dataset.actor!);
  }

  static async #onChangeImage(this: RelationsViewerApp, event: PointerEvent, target: HTMLElement) {
    event.stopPropagation();
    if (!game.user.isGM) return;
    new FilePicker({
      type: "image",
      callback: async path => {
        if (target.dataset.type === 'faction') {
          const factions = Core.getFactions();
          const f = factions.find(x => x.id === target.dataset.id);
          if (f) { f.image = path; await Core.setFactions(factions); }
        } else if (target.dataset.type === 'location') {
          const locations = Core.getLocations();
          const l = locations.find(x => x.id === target.dataset.id);
          if (l) { l.image = path; await Core.setLocations(locations); }
        }
      }
    }).render(true);
  }

  static async #onAddActorRelation(this: RelationsViewerApp, event: PointerEvent, target: HTMLElement) {
    event.stopPropagation();
    const entityId = target.dataset.entityId!;
    if (!game.user.isGM && !canEditActor(entityId)) return;
    const relType = target.dataset.relType!;

    PickerApp.openActorPicker({
      filter: a => a.id !== entityId,
      callback: async targetId => {
        if (relType === 'individual') {
          if (Data.getData().individualRelations?.[entityId]?.[targetId] !== undefined) return;
          await Core.setIndRel(entityId, targetId, 0);
        } else if (relType === 'faction') {
          if (Data.getData().factionRelations?.[entityId]?.[targetId] !== undefined) return;
          await Core.setFactionRel(entityId, targetId, 0);
        }
      }
    });
  }

  static async #onAddFactionRelation(this: RelationsViewerApp, event: PointerEvent, target: HTMLElement) {
    event.stopPropagation();
    const entityId = target.dataset.entityId!;
    if (!game.user.isGM && !canEditActor(entityId)) return;

    PickerApp.openFactionPicker({
      callback: async factionId => {
        if (Data.getData().actorFactionRelations?.[entityId]?.[factionId] !== undefined) return;
        await Core.setActorFactionRel(entityId, factionId, 0);
      }
    });
  }

  static async #onAddFactionToFactionRelation(this: RelationsViewerApp, event: PointerEvent, target: HTMLElement) {
    event.stopPropagation();
    if (!game.user.isGM) return;
    const entityId = target.dataset.entityId!;

    PickerApp.openFactionPicker({
      filter: f => f.id !== entityId,
      callback: async targetFactionId => {
        if (Data.getData().factionToFactionRelations?.[entityId]?.[targetFactionId] !== undefined) return;
        await Core.setFactionToFactionRel(entityId, targetFactionId, 0);
      }
    });
  }

  static async #onRemoveRelation(this: RelationsViewerApp, event: PointerEvent, target: HTMLElement) {
    event.stopPropagation();

    const { relType, entityId, targetId } = target.dataset;
    if (!game.user.isGM && !canEditActor(entityId!)) return;

    if (relType === 'individual') {
      await Core.removeIndRel(entityId!, targetId!);
    } else if (relType === 'faction') {
      await Core.removeFactionRel(entityId!, targetId!);
    } else if (relType === 'actorFaction') {
      await Core.removeActorFactionRel(entityId!, targetId!);
    } else if (relType === 'factionToFaction') {
      await Core.removeFactionToFactionRel(entityId!, targetId!);
    }
  }

  static async #onAdjustRep(this: RelationsViewerApp, event: PointerEvent, target: HTMLElement) {
    event.stopPropagation();
    const { id, type, mode, direction } = target.dataset;
    const mult = event.shiftKey ? 10 : (event.ctrlKey || event.metaKey ? 5 : 1);
    const delta = (direction === 'plus' ? 1 : -1) * mult;

    if ((mode === 'auto' || mode === 'hybrid') && (type === 'actor' || type === 'faction' || type === 'faction-to-faction')) {
      if (mode === 'auto') {
        if (type === 'actor') {
          const party = Core.getActiveParty();
          if (party) {
            const members = (party.members || []).filter(m => m !== id);
            if (members.length) await Core.addRep(id!, members.map(m => m), delta);
          }
        } else if (type === 'faction' || type === 'faction-to-faction') {
          return;
        }
      } else {
        return;
      }

      const container = target.closest<HTMLElement>('.fame-bar-container');
      if (container) {
        const { getRep: getRepFn } = await import('../core/reputation.js');
        const entityId = (type as string) === 'faction-to-faction' ? id!.split(':')[0] : id!;
        const entityType = ((type as string) === 'faction' || (type as string) === 'faction-to-faction') ? 'faction' : 'actor';
        const newVal = getRepFn(entityId, entityType);
        this._updateBarVisual(container, newVal);
      }
      return;
    }

    const container = target.closest<HTMLElement>('.fame-bar-container');
    if (container) {
      const { min, max } = Data.getLimits();
      const valInput = container.querySelector<HTMLInputElement>('.fame-bar-val');
      const currentVal = valInput ? +valInput.value : 0;
      this._updateBarVisual(container, Math.max(min, Math.min(max, currentVal + delta)));
    }

    if (type === 'actor') {
      await Core.addRep(id!, [], delta, { addBaseRep: true });
    } else if (type === 'faction') {
      await Core.addRep({ type: 'faction', id: id! }, [], delta, { addBaseRep: true });
    } else if (type === 'faction-rel') {
      const [factionId, pcId] = id!.split(':');
      await Core.addRep({ type: 'faction', id: factionId }, pcId, delta);
    } else if (type === 'faction-to-faction') {
      const [fId1, fId2] = id!.split(':');
      await Core.addRep({ type: 'faction', id: fId1 }, { type: 'faction', id: fId2 }, delta, { notification: 'none' });
    } else if (type === 'actor-faction') {
      const [actorId, factionId] = id!.split(':');
      await Core.addRep(actorId, { type: 'faction', id: factionId }, delta);
    } else if (type === 'individual') {
      const [entityId, pcId] = id!.split(':');
      await Core.addRep(entityId, pcId, delta);
    }
  }

  static #onToggleDescriptionEdit(this: RelationsViewerApp, event: PointerEvent, target: HTMLElement) {
    event.stopPropagation();
    const entityId = target.dataset.entityId!;
    const entityType = target.dataset.entityType!;
    if (!game.user.isGM && !(entityType === 'actor' && canEditActor(entityId))) return;
    const key = `${target.dataset.entityType}:${target.dataset.entityId}`;
    if (this._editingDescriptions.has(key)) {
      this._editingDescriptions.delete(key);
    } else {
      this._editingDescriptions.add(key);
    }
    this.render();
  }

  static #onToggleDescription(this: RelationsViewerApp, event: PointerEvent, target: HTMLElement) {
    event.stopPropagation();
    const key = target.dataset.descKey;
    const el = target.closest<HTMLElement>('.fame-description-block');
    if (!key || !el) return;
    el.classList.toggle('collapsed');
    if (el.classList.contains('collapsed')) this.collapsedDescriptions.add(key);
    else this.collapsedDescriptions.delete(key);
    this._saveState();
  }

  static #onSelectDescriptionTab(this: RelationsViewerApp, event: PointerEvent, target: HTMLElement) {
    event.stopPropagation();
    if (!game.user.isGM) return;
    const entityType = target.dataset.entityType!;
    const entityId = target.dataset.entityId!;
    const tab = (target.dataset.tab === 'gm' ? 'gm' : 'public') as 'public' | 'gm';
    const key = `${entityType}:${entityId}`;
    this._descriptionTabs.set(key, tab);
    const el = target.closest<HTMLElement>('.fame-description-block');
    if (el?.classList.contains('collapsed')) {
      el.classList.remove('collapsed');
      this.collapsedDescriptions.delete(key);
      this._saveState();
    }
    this.render();
  }

  static #onToggleDetailSubsection(this: RelationsViewerApp, event: PointerEvent, target: HTMLElement) {
    event.stopPropagation();
    const id = target.dataset.subsection;
    const el = target.closest<HTMLElement>('.fame-detail-subsection');
    if (!el || !id) return;
    el.classList.toggle('collapsed');
    if (el.classList.contains('collapsed')) this.collapsedSubsections.add(id);
    else this.collapsedSubsections.delete(id);
    this._saveState();
  }

  static override DEFAULT_OPTIONS = {
    id: "fame-relations-viewer",
    classes: ["fame-relations-viewer", "standard-form"],
    position: { width: 1024, height: 768 },
    window: { icon: "fa-solid fa-users", resizable: true },
    actions: {
      selectEntity: RelationsViewerApp.#onSelectEntity,
      toggleNavGroup: RelationsViewerApp.#onToggleNavGroup,
      toggleTreeExpand: RelationsViewerApp.#onToggleTreeExpand,
      toggleDetailSection: RelationsViewerApp.#onToggleDetailSection,
      toggleDetailSubsection: RelationsViewerApp.#onToggleDetailSubsection,
      openActorModePicker: RelationsViewerApp.#onOpenActorModePicker,
      openFactionModePicker: RelationsViewerApp.#onOpenFactionModePicker,
      delete: RelationsViewerApp.#onDelete,
      addMember: RelationsViewerApp.#onAddMember,
      removeMember: RelationsViewerApp.#onRemoveMember,
      addRank: RelationsViewerApp.#onAddRank,
      deleteRank: RelationsViewerApp.#onDeleteRank,
      addFactionToLoc: RelationsViewerApp.#onAddFactionToLoc,
      removeFactionFromLoc: RelationsViewerApp.#onRemoveFactionFromLoc,
      addActorToLoc: RelationsViewerApp.#onAddActorToLoc,
      removeActorFromLoc: RelationsViewerApp.#onRemoveActorFromLoc,
      changeImage: RelationsViewerApp.#onChangeImage,
      adjustRep: RelationsViewerApp.#onAdjustRep,
      toggleHidden: RelationsViewerApp.#onToggleHidden,
      togglePartyAcquaintance: RelationsViewerApp.#onTogglePartyAcquaintance,
      toggleAcquaintance: RelationsViewerApp.#onToggleAcquaintance,
      toggleRelationHidden: RelationsViewerApp.#onToggleRelationHidden,
      toggleMemberHidden: RelationsViewerApp.#onToggleMemberHidden,
      toggleLocationItemHidden: RelationsViewerApp.#onToggleLocationItemHidden,
      openLocationCreator: RelationsViewerApp.#onOpenLocationCreator,
      openFactionCreator: RelationsViewerApp.#onOpenFactionCreator,
      openActorCreator: RelationsViewerApp.#onOpenActorCreator,
      openReputationSettings: RelationsViewerApp.#onOpenReputationSettings,
      unnest: RelationsViewerApp.#onUnnest,
      addChildLocation: RelationsViewerApp.#onAddChildLocation,
      addChildFaction: RelationsViewerApp.#onAddChildFaction,
      goToOwner: RelationsViewerApp.#onGoToOwner,
      openOwnerPicker: RelationsViewerApp.#onOpenOwnerPicker,
      openPartyPicker: RelationsViewerApp.#onOpenPartyPicker,
      createActiveParty: RelationsViewerApp.#onCreateActiveParty,
      openActorSheet: RelationsViewerApp.#onOpenActorSheet,
      togglePartyActive: RelationsViewerApp.#onTogglePartyActive,
      setLocationControl: RelationsViewerApp.#onSetLocationControl,
      clearLocationControl: RelationsViewerApp.#onClearLocationControl,
      addActorRelation: RelationsViewerApp.#onAddActorRelation,
      addFactionRelation: RelationsViewerApp.#onAddFactionRelation,
      addFactionToFactionRelation: RelationsViewerApp.#onAddFactionToFactionRelation,
      removeRelation: RelationsViewerApp.#onRemoveRelation,
      toggleDescriptionEdit: RelationsViewerApp.#onToggleDescriptionEdit,
      toggleDescription: RelationsViewerApp.#onToggleDescription,
      selectDescriptionTab: RelationsViewerApp.#onSelectDescriptionTab,
    }
  };
}
