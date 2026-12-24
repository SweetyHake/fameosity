import { MODULE_ID } from '../constants.js';
import * as Data from '../data.js';
import * as Core from './index.js';
import { ReputationEvents } from '../events.js';
import { composedAttitude, describeAttitudeSource, isKnownToModule } from './disposition-colors.js';
import { getDisplayName } from './actors.js';
import { getMode, partyAttitude } from './reputation.js';

type TokenHudClass = typeof foundry.applications.hud.TokenHUD;
type TokenHudRenderContext = Parameters<foundry.applications.hud.TokenHUD["_renderHTML"]>[0];
type TokenHudRenderOptions = Parameters<foundry.applications.hud.TokenHUD["_renderHTML"]>[1];
type TokenHudCloseOptions = Parameters<foundry.applications.hud.TokenHUD["_onClose"]>[0];

const UTILITY_ACTOR_TYPES = new Set([
  'loot', 'vehicle', 'hazard', 'group', 'party', 'ship', 'cargo', 'community', 'settlement'
]);

interface CandidatePc {
  id: string;
  name: string;
  img: string;
}

function _escapeAttr(text: unknown): string {
  return String(text ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function _tip(key: string, args: Record<string, unknown> = {}): string {
  return _escapeAttr(game.i18n.format(`${MODULE_ID}.tooltips.${key}`, args));
}

function _stepMultiplier(event: PointerEvent | MouseEvent): number {
  if (event.shiftKey) return 10;
  if (event.ctrlKey || event.metaKey) return 5;
  return 1;
}

function _barMetrics(value: number): { pct: number; zero: number; left: number; width: number; color: string } {
  const { min, max } = Data.getLimits();
  const range = (max - min) || 1;
  const pct = Math.max(0, Math.min(1, (value - min) / range)) * 100;
  const zero = Math.max(0, Math.min(1, (0 - min) / range)) * 100;
  const left = Math.min(zero, pct);
  const width = Math.abs(pct - zero);
  const color = Data.getTier(value)?.color || '#8a8a8a';
  return { pct, zero, left, width, color };
}

function _barHtml(value: number, tooltip: string = ''): string {
  const { zero, left, width, color } = _barMetrics(value);
  const tipAttr = tooltip ? ` data-tooltip-text="${_escapeAttr(tooltip)}"` : '';
  return `<div class="fame-token-hud-bar" role="button" tabindex="0" data-action="fameOpenRelations"${tipAttr}><span class="zero" style="left:${zero}%" inert></span><span class="fill" style="left:${left}%;width:${width}%;background:${color}" inert></span></div>`;
}

function _sliderHtml(pcId: string, value: number): string {
  const { min, max } = Data.getLimits();
  const { pct, zero, left, width, color } = _barMetrics(value);
  return `<div class="fame-hud-slider">`
    + `<div class="fame-hud-slider-track">`
    + `<span class="fame-hud-slider-zero" style="left:${zero}%"></span>`
    + `<span class="fame-hud-slider-fill" style="left:${left}%;width:${width}%;background:${color}"></span>`
    + `<span class="fame-hud-slider-thumb" style="left:${pct}%;background:${color}"></span>`
    + `</div>`
    + `<input type="range" data-hud-pc="${_escapeAttr(pcId)}" min="${min}" max="${max}" value="${value}">`
    + `</div>`;
}

let _measureCtx: CanvasRenderingContext2D | null = null;

function _fitBadge(badge: HTMLElement): void {
  const text = badge.textContent?.trim();
  if (!text) return;
  _measureCtx ??= document.createElement('canvas').getContext('2d');
  if (!_measureCtx) return;
  const style = getComputedStyle(badge);
  const family = style.fontFamily || 'sans-serif';
  const weight = style.fontWeight || '600';
  const upper = text.toUpperCase();
  const maxW = 50;
  let size = 7.25;
  while (size > 5) {
    _measureCtx.font = `${weight} ${size}px ${family}`;
    if (_measureCtx.measureText(upper).width + upper.length * 0.3 <= maxW) break;
    size -= 0.5;
  }
  badge.style.fontSize = `${size}px`;
}

function _fitAllBadges(root: HTMLElement): void {
  for (const badge of root.querySelectorAll<HTMLElement>('.fame-hud-tier')) {
    _fitBadge(badge);
  }
}

function _personalTargetId(npcId: string | null | undefined): string | null {
  for (const token of (canvas?.tokens?.controlled || [])) {
    const actorId = token.document?.actorId || token.actor?.id;
    if (actorId && actorId !== npcId && token.actor) return actorId;
  }
  return null;
}

function _collectCandidatePCs(npcId: string): CandidatePc[] {
  const seen = new Set<string>();
  const result: CandidatePc[] = [];
  const pushActor = (actorId: string | null | undefined) => {
    if (!actorId || actorId === npcId || seen.has(actorId)) return;
    const actor = game.actors?.get(actorId);
    if (!actor) return;
    seen.add(actorId);
    result.push({
      id: actorId,
      name: getDisplayName(actorId),
      img: actor.img || 'icons/svg/mystery-man.svg'
    });
  };

  const party = Core.getActiveParty();
  const partyMembers = party?.members || [];
  const controlled = _personalTargetId(npcId);
  if (controlled && !partyMembers.includes(controlled)) {
    pushActor(controlled);
  }
  if (partyMembers.length) {
    for (const memberId of partyMembers) pushActor(memberId);
  } else {
    for (const pc of Core.getPCs()) pushActor(pc.id);
  }
  return result;
}

// does the element itself paint anything (background/border/shadow/text/glyph)?
// layout containers like the HUD columns must not count as obstacles
function _paints(el: Element): boolean {
  const style = getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return false;
  const tag = el.tagName.toUpperCase();
  if (['IMG', 'INPUT', 'SELECT', 'TEXTAREA', 'BUTTON', 'SVG'].includes(tag)) return true;
  if (!el.firstElementChild) {
    if (el.textContent!.trim()) return true;
    if (getComputedStyle(el, '::before').content !== 'none') return true;
    if (getComputedStyle(el, '::after').content !== 'none') return true;
  }
  const bg = style.backgroundColor;
  if (bg && bg !== 'transparent' && !/rgba\(\s*0\s*,\s*0\s*,\s*0\s*,\s*0\s*\)/.test(bg)) return true;
  if (style.boxShadow !== 'none') return true;
  const sides = ['Top', 'Right', 'Bottom', 'Left'] as const;
  const borderWidth = sides.reduce((sum, side) => sum + (parseFloat(style[`border${side}Width`]) || 0), 0);
  const bordered = sides.some(side => style[`border${side}Style`] !== 'none');
  return borderWidth > 0 && bordered;
}

const FameTokenHudMixin = (BaseHUD: TokenHudClass) => class FameTokenHud extends BaseHUD {
  #mutationObserver: MutationObserver | null = null;
  #resizeObserver: ResizeObserver | null = null;
  #observedForm: HTMLElement | null = null;
  #repositionQueued = false;
  #expanded = false;
  #boundTokenId: string | null = null;
  #eventUnsubs: (() => void)[] = [];
  #interacting = false;

  static override DEFAULT_OPTIONS = foundry.utils.mergeObject(super.DEFAULT_OPTIONS, {
    actions: {
      fameToggleExpand: function (this: InstanceType<typeof FameTokenHud>) {
        this.#expanded = !this.#expanded;
        this.#refreshPanel();
      },
      fameOpenRelations: function (this: InstanceType<typeof FameTokenHud>) {
        void this.#openRelations();
      },
      famePartyRep: function (this: InstanceType<typeof FameTokenHud>, event: PointerEvent, target: HTMLElement) {
        const base = +target.dataset.delta! || 0;
        void this.#applyPartyRep(base * _stepMultiplier(event));
      },
      famePersonalRel: function (this: InstanceType<typeof FameTokenHud>, event: PointerEvent, target: HTMLElement) {
        const pcId = target.dataset.actorId || _personalTargetId(this.object?.actor?.id);
        const base = +target.dataset.delta! || 0;
        if (pcId) void this.#applyPersonalRel(pcId, base * _stepMultiplier(event));
      },
      fameToggleAcquaint: function (this: InstanceType<typeof FameTokenHud>) {
        void this.#togglePartyAcquaintance();
      },
      fameTogglePersonalAcquaint: function (this: InstanceType<typeof FameTokenHud>, _event: PointerEvent, target: HTMLElement) {
        const pcId = target.dataset.actorId;
        if (pcId) void this.#togglePersonalAcquaintance(pcId);
      }
    }
  }, { inplace: false });

  override async _renderHTML(context: TokenHudRenderContext, options: TokenHudRenderOptions): Promise<Record<string, HTMLElement>> {
    const tokenId = this.object?.id ?? null;
    if (tokenId !== this.#boundTokenId) {
      this.#boundTokenId = tokenId;
      this.#expanded = false;
    }
    const result = await super._renderHTML(context, options) as Record<string, HTMLElement>;
    try {
      const root = (result as { hud?: HTMLElement } | null)?.hud ?? this.element ?? null;
      if (root) this.#inject(root);
    } catch (err) {
      console.error(`${MODULE_ID} | TokenHUD injection failed:`, err);
    }
    return result;
  }

  protected override async _onClose(options: TokenHudCloseOptions): Promise<void> {
    this.#expanded = false;
    this.#boundTokenId = null;
    this.#interacting = false;
    this.#stopWatching();
    this.#unsubscribeEvents();
    await super._onClose(options);
  }

  #shouldDisplay(): Actor | null {
    if (!game.user.isGM) return null;
    const settings = Data.getSettings();
    if (!settings.enabled || !settings.tokenHud) return null;

    const actor = this.object?.actor ?? null;
    if (!actor?.id) return null;

    if (UTILITY_ACTOR_TYPES.has(actor.type) && !isKnownToModule(actor.id)) return null;

    const activeParty = Core.getActiveParty();
    if (activeParty && (activeParty.members || []).includes(actor.id)) return null;

    return actor;
  }

  #inject(hud: HTMLElement): void {
    hud.querySelector('.fame-token-hud')?.remove();

    const actor = this.#shouldDisplay();
    if (!actor) {
      this.#unsubscribeEvents();
      return;
    }

    const el = document.createElement('div');
    this.#attachPanelListeners(el);
    hud.appendChild(el);
    this.#populatePanel(el, actor);
    this.#subscribeEvents();
    this.#scheduleReposition();
  }

  #refreshPanel(): void {
    const hud = this.element;
    if (!hud) return;
    const actor = this.#shouldDisplay();
    const existing = hud.querySelector<HTMLElement>('.fame-token-hud');
    if (!actor) {
      existing?.remove();
      this.#unsubscribeEvents();
      return;
    }
    const el = existing ?? document.createElement('div');
    if (!existing) {
      this.#attachPanelListeners(el);
      hud.appendChild(el);
    }
    this.#populatePanel(el, actor);
    this.#scheduleReposition();
  }

  #populatePanel(el: HTMLElement, actor: Actor): void {
    const actorId = actor.id!;
    const isCompact = (this.object?.document?.width ?? 1) < 1;

    el.className = 'fame-token-hud' + (isCompact ? ' is-compact' : '');

    let value = 0;
    try {
      value = composedAttitude(actorId) ?? 0;
    } catch (err) {
      console.error(`${MODULE_ID} | Attitude cascade failed:`, err);
    }

    const party = Core.getActiveParty();
    const partyDisplayName = party
      ? (Data.cleanName(party.name) || party.name.trim() || game.i18n.localize(`${MODULE_ID}.ui.active-party`))
      : '';
    const candidates = _collectCandidatePCs(actorId);

    const barTooltip = describeAttitudeSource(actorId) || game.i18n.localize(`${MODULE_ID}.tooltips.hud-open-relations`);

    const mode = isKnownToModule(actorId)
      ? getMode(actorId, 'actor')
      : (Data.getSettings().defaultActorMode || 'manual');

    let html = '';

    // Expand / collapse tab centered above the base panel
    if (candidates.length > 0) {
      const chevron = this.#expanded ? 'fa-chevron-down' : 'fa-chevron-up';
      html += `<button type="button" class="fame-hud-toggle" data-action="fameToggleExpand"><i class="fa-solid ${chevron}" inert></i></button>`;
    }

    // Anchored attitude bar (click opens RelationsViewerApp)
    html += _barHtml(value, barTooltip);

    // Quick party reputation − / acquaint / + buttons right below the bar
    if (party) {
      const disableStep = mode === 'hybrid' ? ' disabled' : '';
      const acquainted = Core.isAcquaintedWithParty(actorId);
      const acqCls = acquainted ? ' active' : '';
      const acqTip = acquainted ? _tip('hud-acquaint-remove') : _tip('hud-acquaint-add');
      html += `<div class="fame-hud-row">`
        + `<button type="button" class="control-icon" data-action="famePartyRep" data-delta="-1"${disableStep} data-tooltip-text="${_tip('hud-rep-dec')}"><i class="fa-solid fa-minus" inert></i></button>`
        + `<button type="button" class="control-icon fame-hud-acquaint${acqCls}" data-action="fameToggleAcquaint" data-tooltip-text="${acqTip}"><i class="fa-solid fa-handshake" inert></i></button>`
        + `<button type="button" class="control-icon" data-action="famePartyRep" data-delta="1"${disableStep} data-tooltip-text="${_tip('hud-rep-inc')}"><i class="fa-solid fa-plus" inert></i></button>`
        + `</div>`;
    }

    // Expanded popover: personal relations only, laid out like RelationsViewerApp rows
    if (this.#expanded && candidates.length > 0) {
      const { min, max } = Data.getLimits();
      const controlledId = _personalTargetId(actorId);
      const headIcon = party ? 'fa-star' : 'fa-user';
      const headTitle = party
        ? partyDisplayName
        : game.i18n.localize(`${MODULE_ID}.relations.relations-to-actors`);

      html += `<div class="fame-hud-popover">`;
      html += `<div class="fame-hud-pop-head">`
        + `<i class="fa-solid ${headIcon} fame-hud-pop-icon" inert></i>`
        + `<span class="fame-hud-pop-title">${_escapeAttr(headTitle)}</span>`
        + `<span class="fame-hud-pop-count">${candidates.length}</span>`
        + `</div>`;

      html += `<div class="fame-hud-rel-list">`;
      for (const pc of candidates) {
        const isAcq = Core.isAcquainted(actorId, pc.id);
        const relVal = Core.getIndRel(actorId, pc.id);
        const tier = Data.getTier(relVal);
        const tierColor = tier?.color || '#8a8a8a';
        const tierName = _escapeAttr(tier?.name || '');
        const ctrlCls = pc.id === controlledId ? ' is-controlled' : '';
        const acqRowCls = isAcq ? '' : ' is-unacquainted';
        const acqBtnCls = isAcq ? ' active' : '';
        const acqBtnTip = isAcq ? _tip('unintroduce-actor') : _tip('introduce-actor');

        html += `<div class="fame-hud-rel-row${ctrlCls}${acqRowCls}" data-pc-id="${_escapeAttr(pc.id)}">`
          + `<img class="fame-hud-rel-img" ${Core.thumbImgAttrs(pc.img)} alt="" inert>`
          + `<span class="fame-hud-rel-name" data-tooltip-text="${_escapeAttr(pc.name)}">${_escapeAttr(pc.name)}</span>`
          + `<span class="fame-hud-tier" style="color:${tierColor};border-color:${tierColor}">${tierName}</span>`
          + `<span class="fame-hud-lim">${min}</span>`
          + _sliderHtml(pc.id, relVal)
          + `<span class="fame-hud-lim is-max">${max}</span>`
          + `<div class="fame-hud-rel-ctrls">`
          + `<button type="button" class="fame-hud-step" data-action="famePersonalRel" data-actor-id="${_escapeAttr(pc.id)}" data-delta="-1" data-tooltip-text="${_tip('hud-personal-dec')}"><i class="fa-solid fa-minus" inert></i></button>`
          + `<input type="number" class="fame-hud-num" data-hud-pc-num="${_escapeAttr(pc.id)}" min="${min}" max="${max}" value="${relVal}" style="color:${tierColor}">`
          + `<button type="button" class="fame-hud-step" data-action="famePersonalRel" data-actor-id="${_escapeAttr(pc.id)}" data-delta="1" data-tooltip-text="${_tip('hud-personal-inc')}"><i class="fa-solid fa-plus" inert></i></button>`
          + `<button type="button" class="fame-hud-step fame-hud-acquaint-btn${acqBtnCls}" data-action="fameTogglePersonalAcquaint" data-actor-id="${_escapeAttr(pc.id)}" data-tooltip-text="${acqBtnTip}"><i class="fa-solid fa-handshake" inert></i></button>`
          + `</div>`
          + `</div>`;
      }
      html += `</div>`;
      html += `</div>`;
    }

    el.innerHTML = html;
    if (this.#expanded) {
      _fitAllBadges(el);
      Core.hydrateThumbnails(el, { eager: true });
    }
    (Hooks.callAll as (hook: string, ...args: unknown[]) => boolean)(`${MODULE_ID}.renderTokenHud`, this.object, el, { actor, value, expanded: this.#expanded });
  }

  // Isolate range/number inputs from #token-hud's <form> submit/change handlers
  // and canvas pointer drag while providing smooth 60fps visual feedback
  #attachPanelListeners(panel: HTMLElement): void {
    const stopCanvasDrag = (e: Event) => {
      const target = e.target as HTMLElement | null;
      if (target?.matches('input[type="range"], input[type="number"]')) {
        e.stopPropagation();
      }
    };
    panel.addEventListener('pointerdown', stopCanvasDrag);
    panel.addEventListener('mousedown', stopCanvasDrag);

    panel.addEventListener('focusin', e => {
      const target = e.target as HTMLElement | null;
      if (target?.matches('input[type="number"]')) this.#interacting = true;
    });
    panel.addEventListener('focusout', e => {
      const target = e.target as HTMLElement | null;
      if (target?.matches('input[type="number"]')) this.#interacting = false;
    });

    panel.addEventListener('wheel', e => {
      const list = (e.target as HTMLElement | null)?.closest?.('.fame-hud-rel-list') as HTMLElement | null;
      const input = (e.target as HTMLElement | null)?.closest?.('input[type="range"], input[type="number"]') as HTMLElement | null;
      if (input) {
        e.preventDefault();
        e.stopPropagation();
        if (document.activeElement === input) input.blur();
        return;
      }
      if (list && list.scrollHeight > list.clientHeight) {
        e.stopPropagation();
      }
    }, { capture: true, passive: false });

    panel.addEventListener('keydown', e => {
      const target = e.target as HTMLInputElement | null;
      if (!target?.matches('input[type="number"], input[type="range"]')) return;
      e.stopPropagation();
      if (e.key === 'Enter') {
        e.preventDefault();
        target.blur();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        this.#interacting = false;
        this.#refreshPanel();
      }
    });

    panel.addEventListener('input', e => {
      const target = e.target as HTMLInputElement | null;
      if (!target) return;
      if (target.dataset.hudPc) {
        e.stopPropagation();
        this.#interacting = true;
        const val = Data.clamp(+target.value || 0);
        this.#previewPcRow(panel, target.dataset.hudPc, val);
      } else if (target.dataset.hudPcNum) {
        e.stopPropagation();
      }
    });

    panel.addEventListener('change', e => {
      const target = e.target as HTMLInputElement | null;
      if (!target) return;
      const pcId = target.dataset.hudPc || target.dataset.hudPcNum;
      if (!pcId) return;
      e.stopPropagation();
      this.#interacting = false;
      const val = Data.clamp(+target.value || 0);
      void this.#commitPersonalValue(pcId, val);
    });
  }

  #previewPcRow(panel: HTMLElement, pcId: string, value: number): void {
    const row = panel.querySelector<HTMLElement>(`.fame-hud-rel-row[data-pc-id="${CSS.escape(pcId)}"]`);
    if (!row) return;
    const { pct, left, width, color } = _barMetrics(value);

    const fill = row.querySelector<HTMLElement>('.fame-hud-slider-fill');
    if (fill) {
      fill.style.left = `${left}%`;
      fill.style.width = `${width}%`;
      fill.style.background = color;
    }
    const thumb = row.querySelector<HTMLElement>('.fame-hud-slider-thumb');
    if (thumb) {
      thumb.style.left = `${pct}%`;
      thumb.style.background = color;
    }
    const num = row.querySelector<HTMLInputElement>('.fame-hud-num');
    if (num) {
      num.value = String(value);
      num.style.color = color;
    }
    const tier = Data.getTier(value);
    const tierEl = row.querySelector<HTMLElement>('.fame-hud-tier');
    if (tierEl && tier) {
      tierEl.textContent = tier.name;
      tierEl.style.color = color;
      tierEl.style.borderColor = color;
      _fitBadge(tierEl);
    }

    // Mirror onto the anchored bar when this PC is the active controlled target
    if (_personalTargetId(this.object?.actor?.id) === pcId && value !== 0) {
      const mainFill = panel.querySelector<HTMLElement>('.fame-token-hud-bar .fill');
      if (mainFill) {
        mainFill.style.left = `${left}%`;
        mainFill.style.width = `${width}%`;
        mainFill.style.background = color;
      }
    }
  }

  #subscribeEvents(): void {
    if (this.#eventUnsubs.length > 0) return;
    const onExternalUpdate = () => {
      if (!this.rendered || this.#interacting) return;
      this.#refreshPanel();
    };
    const { EVENTS } = ReputationEvents;
    this.#eventUnsubs.push(
      ReputationEvents.on(EVENTS.DATA_CHANGED, onExternalUpdate),
      ReputationEvents.on(EVENTS.RELATION_CHANGED, onExternalUpdate),
      ReputationEvents.on(EVENTS.HIDDEN_CHANGED, onExternalUpdate),
      ReputationEvents.on(EVENTS.AUTO_CHANGED, onExternalUpdate),
      ReputationEvents.on(EVENTS.FACTION_CHANGED, onExternalUpdate),
      ReputationEvents.on(EVENTS.MEMBER_CHANGED, onExternalUpdate)
    );
  }

  #unsubscribeEvents(): void {
    for (const unsub of this.#eventUnsubs) unsub();
    this.#eventUnsubs = [];
  }

  // foreign panels land in the HUD after our _renderHTML (renderTokenHUD hooks), so
  // position passes must run post-mount and re-run whenever the HUD content changes
  #scheduleReposition(): void {
    if (this.#repositionQueued) return;
    this.#repositionQueued = true;
    requestAnimationFrame(() => {
      this.#repositionQueued = false;
      this.#reposition();
    });
  }

  #ensureWatching(form: HTMLElement): void {
    this.#mutationObserver ??= new MutationObserver(records => {
      const panel = this.element?.querySelector('.fame-token-hud');
      // ignore mutations of our own panel so shifting never feeds back into itself
      if (panel && records.every(record => panel === record.target || panel.contains(record.target))) return;
      this.#scheduleReposition();
    });
    this.#resizeObserver ??= new ResizeObserver(() => this.#scheduleReposition());
    if (this.#observedForm !== form) {
      this.#mutationObserver.disconnect();
      this.#resizeObserver.disconnect();
      this.#mutationObserver.observe(form, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style'] });
      this.#resizeObserver.observe(form);
      this.#observedForm = form;
    }
  }

  #stopWatching(): void {
    this.#mutationObserver?.disconnect();
    this.#resizeObserver?.disconnect();
    this.#observedForm = null;
  }

  // Position the anchored base panel above any foreign elements in the center HUD strip
  // (such as attribute bar 2) so expanding/collapsing the popover never shifts the base panel
  #reposition(): void {
    const form = this.element;
    const panel = form?.querySelector<HTMLElement>('.fame-token-hud');
    if (!form || !panel) return;
    if (!form.isConnected) {
      this.#stopWatching();
      return;
    }
    this.#ensureWatching(form);

    // Phase 1 (DOM reads only — prevents forced synchronous reflow interleaving)
    const formRect = form.getBoundingClientRect();
    if (!formRect.width || !formRect.height) return;
    const formOffsetW = form.offsetWidth;
    const scale = formRect.width / formOffsetW || 1;
    const isCompact = formOffsetW < 70;
    // Apply .is-compact before measuring panel/toggle height only when state actually changes
    // (steady-state reposition calls incur zero write-before-read reflow).
    if (panel.classList.contains('is-compact') !== isCompact) {
      panel.classList.toggle('is-compact', isCompact);
    }

    let foreignTop = Infinity;
    const allEls = form.querySelectorAll('*');
    for (let i = 0; i < allEls.length; i++) {
      const el = allEls[i];
      if (panel === el || panel.contains(el)) continue;
      const rect = el.getBoundingClientRect();
      if (!rect.width || !rect.height) continue;
      // side columns hang left/right of the token strip and never block the base panel
      if (rect.right <= formRect.left + 0.5 || rect.left >= formRect.right - 0.5) continue;
      if (rect.top >= formRect.top) continue;
      if (!_paints(el)) continue;
      foreignTop = Math.min(foreignTop, rect.top);
    }

    const panelRect = panel.getBoundingClientRect();
    const toggleBtn = panel.querySelector<HTMLElement>('.fame-hud-toggle');
    const extraToggle = toggleBtn ? toggleBtn.getBoundingClientRect().height + 2 * scale : 0;
    const barHeight = panelRect.height + extraToggle;

    const popover = panel.querySelector<HTMLElement>('.fame-hud-popover');
    let popoverDx = 0;
    if (popover) {
      const prevShiftPx = parseFloat(popover.style.getPropertyValue('--fame-popover-x')) || 0;
      const popRect = popover.getBoundingClientRect();
      const unshiftedLeft = popRect.left - prevShiftPx * scale;
      const unshiftedRight = popRect.right - prevShiftPx * scale;
      if (unshiftedLeft < 6) popoverDx = 6 - unshiftedLeft;
      else if (unshiftedRight > window.innerWidth - 6) popoverDx = (window.innerWidth - 6) - unshiftedRight;
    }

    // Phase 2 (DOM writes only)
    let bottom = Math.min(formRect.top - 8 * scale, foreignTop - 4 * scale);
    bottom = Math.max(bottom, barHeight + 4);

    const shift = (bottom - formRect.top) / scale + 8;
    const nextShiftVal = `${Math.abs(shift) < 0.5 ? 0 : shift.toFixed(2)}px`;
    if (panel.style.getPropertyValue('--fame-hud-shift') !== nextShiftVal) {
      panel.style.setProperty('--fame-hud-shift', nextShiftVal);
    }

    if (popover) {
      const nextPopVal = Math.abs(popoverDx) >= 0.5 ? `${(popoverDx / scale).toFixed(2)}px` : '0px';
      if (popover.style.getPropertyValue('--fame-popover-x') !== nextPopVal) {
        popover.style.setProperty('--fame-popover-x', nextPopVal);
      }
    }
  }

  async #ensureTracked(actorId: string): Promise<void> {
    const actor = game.actors?.get(actorId);
    if (actor && !Core.getTracked().includes(actorId)) {
      if (!actor.hasPlayerOwner) void Core.ensureImportant(actor);
      await Core.addTracked(actorId);
    }
  }

  async #commitPersonalValue(pcId: string, value: number): Promise<void> {
    const npcId = this.object?.actor?.id;
    if (!npcId || !pcId) return;
    await this.#ensureTracked(npcId);
    await Core.setRep(npcId, pcId, value);
    this.#refreshPanel();
  }

  async #applyPartyRep(delta: number): Promise<void> {
    const npcId = this.object?.actor?.id;
    const party = Core.getActiveParty();
    if (!npcId || !party) {
      ui.notifications.warn(game.i18n.localize(`${MODULE_ID}.remember.warn-no-party`));
      return;
    }
    await this.#ensureTracked(npcId);

    const mode = getMode(npcId, 'actor');
    if (mode === 'hybrid') return;

    if (mode === 'auto') {
      const members = (party.members || []).filter(m => m !== npcId);
      if (members.length > 0) {
        await Core.addRep(npcId, members, delta);
      }
    } else {
      const base = partyAttitude(npcId, party.id) ?? 0;
      await Core.setRep(npcId, { type: 'faction', id: party.id }, Data.clamp(base + delta));
    }
    this.#refreshPanel();
  }

  async #applyPersonalRel(pcId: string, delta: number): Promise<void> {
    const npcId = this.object?.actor?.id;
    if (!npcId || !pcId) return;
    await this.#ensureTracked(npcId);
    await Core.addRep(npcId, pcId, delta);
    this.#refreshPanel();
  }

  async #togglePartyAcquaintance(): Promise<void> {
    const npcId = this.object?.actor?.id;
    if (!npcId) return;
    await Core.togglePartyAcquaintance(npcId);
    this.#refreshPanel();
  }

  async #togglePersonalAcquaintance(pcId: string): Promise<void> {
    const npcId = this.object?.actor?.id;
    if (!npcId || !pcId) return;
    await Core.toggleAcquaintance(npcId, pcId);
    this.#refreshPanel();
  }

  async #openRelations(): Promise<void> {
    const actorId = this.object?.actor?.id;
    if (!actorId) return;
    await this.#ensureTracked(actorId);
    const { RelationsViewerApp } = await import('../apps/RelationsViewerApp.js');
    const app = new RelationsViewerApp();
    app.selectedType = 'actor';
    app.selectedId = actorId;
    void app.render(true);
  }
};


export function registerTokenHudIntegration(): void {
  CONFIG.Token.hudClass = FameTokenHudMixin(CONFIG.Token.hudClass) as unknown as typeof foundry.applications.hud.TokenHUD;
  console.log(`${MODULE_ID} | TokenHUD integration registered on`, CONFIG.Token.hudClass.name);
}
