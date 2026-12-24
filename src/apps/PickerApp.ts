import { MODULE_ID, Tier } from '../constants.js';
import { escapeHtml, getTier, cleanName } from '../data.js';
import { getTracked, getDisplayName, getPCs } from '../core/actors.js';
import { getFactions } from '../core/factions.js';
import { getRep } from '../core/reputation.js';
import { isHidden } from '../core/visibility.js';
import { thumbImgAttrs, hydrateThumbnails } from '../core/thumbnails.js';
import { fitTierBadges } from './relations/RelationsListeners.js';

export interface PickerItem {
  id: string;
  name: string;
  img?: string | null;
  reputation?: number;
  tier?: Tier;
  memberCount?: number;
}

export interface PickerOptions {
  type?: string;
  callback?: ((id: string) => unknown) | null;
  filter?: ((item: PickerItem) => boolean) | null;
  customItems?: PickerItem[] | null;
}

interface PickerRenderContext {
  items: PickerItem[];
  searchQuery: string;
  pickerType: string;
  isActorPicker: boolean;
  isFactionPicker: boolean;
}

export class PickerApp extends foundry.applications.api.ApplicationV2<PickerRenderContext> {
  static override DEFAULT_OPTIONS = {
    id: "fame-picker-app",
    classes: ["fame-picker-app", "standard-form"],
    position: { width: 400, height: 500 },
    window: { resizable: true }
  };

  static PARTS = { content: { template: null } };

  static TYPES = {
    ACTOR: 'actor',
    FACTION: 'faction',
    PC: 'pc'
  };

  declare pickerType: string;
  declare callback: ((id: string) => unknown) | null;
  declare filter: ((item: PickerItem) => boolean) | null;
  declare customItems: PickerItem[] | null;
  declare searchQuery: string;

  constructor(options: Partial<PickerOptions> = {}) {
    super(options as unknown as foundry.applications.api.ApplicationV2.Configuration);
    this.pickerType = options.type || PickerApp.TYPES.ACTOR;
    this.callback = options.callback || null;
    this.filter = options.filter || null;
    this.customItems = options.customItems || null;
    this.searchQuery = "";

    const iconMap: Record<string, string> = {
      [PickerApp.TYPES.ACTOR]: "fa-solid fa-user",
      [PickerApp.TYPES.FACTION]: "fa-solid fa-flag",
      [PickerApp.TYPES.PC]: "fa-solid fa-user"
    };
    this.options.window!.icon = iconMap[this.pickerType] || "fa-solid fa-list";
  }

  override get title(): string {
    const titleMap: Record<string, string> = {
      [PickerApp.TYPES.FACTION]: `${MODULE_ID}.picker.select-faction`,
      [PickerApp.TYPES.ACTOR]: `${MODULE_ID}.picker.select-actor`,
      [PickerApp.TYPES.PC]: `${MODULE_ID}.picker.select-actor`
    };
    return game.i18n.localize(titleMap[this.pickerType]);
  }

  protected override async _prepareContext(): Promise<PickerRenderContext> {
    let items: PickerItem[] = [];

    if (this.customItems) {
      items = [...this.customItems];
    } else if (this.pickerType === PickerApp.TYPES.FACTION) {
      items = this._prepareFactions();
    } else if (this.pickerType === PickerApp.TYPES.PC) {
      items = this._preparePCs();
    } else {
      items = this._prepareActors();
    }

    if (this.filter) {
      items = items.filter(this.filter);
    }

    if (this.searchQuery) {
      const query = this.searchQuery.toLowerCase();
      items = items.filter(item => item.name.toLowerCase().includes(query));
    }

    return {
      items,
      searchQuery: this.searchQuery,
      pickerType: this.pickerType,
      isActorPicker: this.pickerType === PickerApp.TYPES.ACTOR || this.pickerType === PickerApp.TYPES.PC,
      isFactionPicker: this.pickerType === PickerApp.TYPES.FACTION
    };
  }

  _prepareActors(): PickerItem[] {
    const tracked = getTracked();
    return tracked
      .map(id => {
        const actor = game.actors!.get(id);
        if (!actor) return null;
        const item: PickerItem = { id: actor.id!, name: getDisplayName(id), img: actor.img };
        return item;
      })
      .filter((item): item is PickerItem => Boolean(item));
  }

  _preparePCs(): PickerItem[] {
    return getPCs().map(pc => ({ id: pc.id!, name: getDisplayName(pc.id!), img: pc.img }));
  }

  _prepareFactions(): PickerItem[] {
    return getFactions()
      .filter(f => !isHidden('faction', f.id))
      .map(faction => {
        const rep = getRep(faction.id, 'faction');
        const tier = getTier(rep);
        return {
          id: faction.id, name: cleanName(faction.name) || faction.name, img: faction.image,
          reputation: rep, tier, memberCount: (faction.members || []).length
        };
      });
  }

  protected override async _renderHTML(context: PickerRenderContext): Promise<HTMLElement> {
    const div = document.createElement("div");
    div.className = "fame-picker-content";

    const itemsHtml = context.items.length
      ? context.items.map(item => this._renderItem(item, context)).join('')
      : `<div class="fame-no-items center">${this._getEmptyMessage()}</div>`;

    div.innerHTML = `
      <div class="fame-picker-search">
        <input type="text" class="fame-picker-search-input"
               placeholder="${game.i18n.localize(`${MODULE_ID}.picker.search`)}"
               value="${escapeHtml(this.searchQuery)}">
        <i class="fa-solid fa-search"></i>
      </div>
      <div class="fame-picker-list">${itemsHtml}</div>
    `;

    return div;
  }

  _renderItem(item: PickerItem, context: PickerRenderContext): string {
    if (context.isFactionPicker) {
      return `
        <div class="fame-picker-item" data-id="${escapeHtml(item.id)}">
          <img class="fame-picker-img" ${thumbImgAttrs(item.img)}>
          <div class="fame-picker-info">
            <span class="fame-picker-name">${escapeHtml(item.name)}</span>
            <span class="fame-picker-meta">
              <span class="fame-tier-badge small" style="color:${item.tier!.color};border-color:${item.tier!.color}">${escapeHtml(item.tier!.name)}</span>
              <span class="fame-picker-stat"><i class="fa-solid fa-users"></i> ${item.memberCount}</span>
            </span>
          </div>
        </div>
      `;
    }
    return `
      <div class="fame-picker-item" data-id="${escapeHtml(item.id)}">
        <img class="fame-picker-img" ${thumbImgAttrs(item.img)}>
        <span class="fame-picker-name">${escapeHtml(item.name)}</span>
      </div>
    `;
  }

  _getEmptyMessage(): string {
    const messageMap: Record<string, string> = {
      [PickerApp.TYPES.FACTION]: `${MODULE_ID}.picker.no-factions`,
      [PickerApp.TYPES.ACTOR]: `${MODULE_ID}.picker.no-actors`,
      [PickerApp.TYPES.PC]: `${MODULE_ID}.picker.no-actors`
    };
    return game.i18n.localize(messageMap[this.pickerType]);
  }

  protected override _replaceHTML(result: HTMLElement, content: HTMLElement): void {
    const oldInput = content.querySelector<HTMLInputElement>('.fame-picker-search-input');
    const selStart = oldInput?.selectionStart;
    const selEnd = oldInput?.selectionEnd;
    const hadFocus = oldInput === document.activeElement;

    content.replaceChildren(result);
    this._attachListeners(content);
    fitTierBadges(content);
    hydrateThumbnails(content);

    if (hadFocus) {
      const newInput = content.querySelector<HTMLInputElement>('.fame-picker-search-input');
      if (newInput) {
        newInput.focus();
        if (selStart !== undefined) newInput.setSelectionRange(selStart, selEnd ?? null);
      }
    }
  }

  _attachListeners(html: HTMLElement): void {
    html.querySelector<HTMLInputElement>('.fame-picker-search-input')?.addEventListener('input', e => {
      this.searchQuery = (e.target as HTMLInputElement).value;
      this.render();
    });
    html.querySelectorAll<HTMLElement>('.fame-picker-item').forEach(item => {
      item.addEventListener('click', async () => {
        const id = item.dataset.id!;
        if (this.callback) await this.callback(id);
        this.close();
      });
    });
  }

  static openActorPicker(options: PickerOptions = {}): PickerApp {
    const app = new PickerApp({ ...options, type: PickerApp.TYPES.ACTOR });
    app.render(true);
    return app;
  }

  static openFactionPicker(options: PickerOptions = {}): PickerApp {
    const app = new PickerApp({ ...options, type: PickerApp.TYPES.FACTION });
    app.render(true);
    return app;
  }

  static openPCPicker(options: PickerOptions = {}): PickerApp {
    const app = new PickerApp({ ...options, type: PickerApp.TYPES.PC });
    app.render(true);
    return app;
  }
}
