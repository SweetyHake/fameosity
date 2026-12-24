import { MODULE_ID, DEFAULT_DATA, DEFAULT_SETTINGS, ReputationData, ReputationSettings, Tier } from '../constants.js';
import { escapeHtml, getSettings, setSettings, getTiers, setTiers, getDefaultTiers, getData, setData, validateDataStructure } from '../data.js';

const _TIER_COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

function _safeTierColor(color: unknown): string {
  return typeof color === 'string' && _TIER_COLOR_RE.test(color.trim()) ? color.trim() : '#717171';
}

function _sanitizeImportedTiers(raw: unknown): Tier[] {
  if (!Array.isArray(raw)) return getTiers();
  const out: Tier[] = [];
  for (const t of raw as Partial<Tier>[]) {
    if (!t || typeof t !== 'object') continue;
    const minValue = Number(t.minValue);
    out.push({
      name: String(t.name ?? '').slice(0, 64),
      minValue: Number.isFinite(minValue) ? minValue : 0,
      color: _safeTierColor(t.color)
    });
  }
  return out.length ? out : getTiers();
}

interface SettingsRenderContext {
  tiers: Tier[];
  currentTab: string;
}

export class ReputationSettingsApp extends foundry.applications.api.ApplicationV2<SettingsRenderContext> {
  static override DEFAULT_OPTIONS = {
    id: "fame-reputation-settings",
    classes: ["fame-reputation-settings", "standard-form"],
    position: { width: 520, height: "auto" as unknown as number },
    window: { icon: "fa-solid fa-star", resizable: false }
  };

  static PARTS = { content: { template: null } };

  declare currentTab: string;

  constructor(options: foundry.applications.api.ApplicationV2.Configuration = {} as foundry.applications.api.ApplicationV2.Configuration) {
    super(options);
    this.currentTab = 'tiers';
  }

  override get title(): string {
    return game.i18n.localize(`${MODULE_ID}.settings.reputationSettings.title`);
  }

  protected override async _prepareContext(): Promise<SettingsRenderContext> {
    return {
      tiers: getTiers(),
      currentTab: this.currentTab
    };
  }

  protected override async _renderHTML(context: SettingsRenderContext): Promise<HTMLElement> {
    const div = document.createElement("div");
    div.className = "fame-settings-content";

    const tiersHtml = context.tiers.map((tier, index) => `
      <div class="fame-tier-item" data-index="${index}">
        <input type="text" class="fame-tier-name" value="${escapeHtml(tier.name)}">
        <input type="number" class="fame-tier-min" value="${escapeHtml(String(Number.isFinite(Number(tier.minValue)) ? Number(tier.minValue) : 0))}">
        <input type="color" class="fame-tier-color" value="${escapeHtml(_safeTierColor(tier.color))}">
        <button type="button" class="fame-tier-del fame-icon-btn">
          <i class="fa-solid fa-trash"></i>
        </button>
      </div>
    `).join('');

    div.innerHTML = `
      <nav class="fame-settings-tabs">
        <a class="fame-settings-tab ${context.currentTab === 'tiers' ? 'active' : ''}" data-tab="tiers">
          <i class="fa-solid fa-layer-group"></i> ${game.i18n.localize(`${MODULE_ID}.settings.tab-tiers`)}
        </a>
        <a class="fame-settings-tab ${context.currentTab === 'data' ? 'active' : ''}" data-tab="data">
          <i class="fa-solid fa-database"></i> ${game.i18n.localize(`${MODULE_ID}.settings.tab-data`)}
        </a>
      </nav>

      <div class="fame-settings-panel ${context.currentTab === 'tiers' ? 'active' : ''}" data-tab="tiers">
        <div class="fame-form-group fame-tiers-section">
          <label>${game.i18n.localize(`${MODULE_ID}.relations.tiers`)}</label>
          <div class="fame-tiers-list">${tiersHtml}</div>
          <button type="button" class="fame-tier-add fame-add-btn">
            <i class="fa-solid fa-plus"></i> ${game.i18n.localize(`${MODULE_ID}.relations.addTier`)}
          </button>
        </div>
      </div>

      <div class="fame-settings-panel ${context.currentTab === 'data' ? 'active' : ''}" data-tab="data">
        <div class="fame-form-group">
          <label>${game.i18n.localize(`${MODULE_ID}.settings.exportImport.name`)}</label>
          <p class="fame-hint">${game.i18n.localize(`${MODULE_ID}.settings.exportImport.hint`)}</p>
        </div>
        <div class="fame-export-import-section">
          <div class="fame-export-import-row">
            <button type="button" class="fame-export-btn"><i class="fa-solid fa-download"></i> ${game.i18n.localize(`${MODULE_ID}.settings.export`)}</button>
            <button type="button" class="fame-import-btn"><i class="fa-solid fa-upload"></i> ${game.i18n.localize(`${MODULE_ID}.settings.import`)}</button>
          </div>
          <input type="file" class="fame-import-file" accept=".json" style="display:none">
          <div class="fame-form-group fame-import-options">
            <label class="fame-checkbox-label"><input type="checkbox" name="importSettings" checked> ${game.i18n.localize(`${MODULE_ID}.settings.importSettings`)}</label>
            <label class="fame-checkbox-label"><input type="checkbox" name="importTiers" checked> ${game.i18n.localize(`${MODULE_ID}.settings.importTiers`)}</label>
            <label class="fame-checkbox-label"><input type="checkbox" name="importData" checked> ${game.i18n.localize(`${MODULE_ID}.settings.importData`)}</label>
          </div>
        </div>
        <div class="fame-form-group fame-danger-zone">
          <label>${game.i18n.localize(`${MODULE_ID}.settings.dangerZone`)}</label>
          <button type="button" class="fame-reset-all-btn"><i class="fa-solid fa-trash"></i> ${game.i18n.localize(`${MODULE_ID}.settings.resetAll`)}</button>
        </div>
      </div>

      <div class="fame-settings-footer">
        <button type="button" class="fame-save-btn"><i class="fa-solid fa-save"></i> ${game.i18n.localize(`${MODULE_ID}.settings.save`)}</button>
      </div>
    `;

    return div;
  }

  protected override _replaceHTML(result: HTMLElement, content: HTMLElement): void {
    content.replaceChildren(result);
    this._attachListeners(content);
  }

  _attachListeners(html: HTMLElement): void {
    const tiersList = html.querySelector<HTMLElement>('.fame-tiers-list');

    html.querySelectorAll<HTMLElement>('.fame-settings-tab').forEach(tab => {
      tab.addEventListener('click', e => {
        e.preventDefault();
        this.currentTab = (e.currentTarget as HTMLElement).dataset.tab!;
        this.render();
      });
    });

    html.querySelector<HTMLElement>('.fame-tier-add')?.addEventListener('click', () => {
      const tierItem = document.createElement('div');
      tierItem.className = 'fame-tier-item';
      tierItem.innerHTML = `
        <input type="text" class="fame-tier-name" value="${game.i18n.localize(`${MODULE_ID}.relations.newTier`)}">
        <input type="number" class="fame-tier-min" value="0">
        <input type="color" class="fame-tier-color" value="#8a8a8a">
        <button type="button" class="fame-tier-del fame-icon-btn"><i class="fa-solid fa-trash"></i></button>
      `;
      tiersList!.appendChild(tierItem);
      tierItem.querySelector('.fame-tier-del')!.addEventListener('click', () => tierItem.remove());
    });

    html.querySelectorAll<HTMLElement>('.fame-tier-del').forEach(btn => {
      btn.addEventListener('click', () => btn.closest<HTMLElement>('.fame-tier-item')!.remove());
    });

    html.querySelector<HTMLElement>('.fame-export-btn')?.addEventListener('click', () => this._exportData());
    html.querySelector<HTMLElement>('.fame-import-btn')?.addEventListener('click', () => {
      html.querySelector<HTMLElement>('.fame-import-file')?.click();
    });
    html.querySelector<HTMLInputElement>('.fame-import-file')?.addEventListener('change', e => this._importData(e, html));
    html.querySelector<HTMLElement>('.fame-reset-all-btn')?.addEventListener('click', () => this._resetAllData());

    html.querySelector<HTMLElement>('.fame-save-btn')?.addEventListener('click', async () => {
      const tiers = [...html.querySelectorAll<HTMLElement>('.fame-tier-item')]
        .map(item => ({
          name: item.querySelector<HTMLInputElement>('.fame-tier-name')!.value,
          minValue: parseInt(item.querySelector<HTMLInputElement>('.fame-tier-min')!.value) || 0,
          color: item.querySelector<HTMLInputElement>('.fame-tier-color')!.value
        }))
        .sort((a, b) => a.minValue - b.minValue);

      await setTiers(tiers);
      this.close();
    });
  }

  _exportData(): void {
    const exportObj = {
      version: 2,
      timestamp: Date.now(),
      settings: getSettings(),
      tiers: getTiers(),
      data: getData()
    };
    const jsonStr = JSON.stringify(exportObj, null, 2);
    const filename = `fameosity-backup-${new Date().toISOString().slice(0, 10)}.json`;

    try {
      const blob = new Blob([jsonStr], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      ui.notifications.info(game.i18n.localize(`${MODULE_ID}.settings.exportSuccess`));
    } catch (err) {
      console.error(MODULE_ID, 'Export failed:', err);
      ui.notifications.error(game.i18n.localize(`${MODULE_ID}.settings.exportError`));
    }
  }

  async _importData(source: Event | File, html: HTMLElement): Promise<void> {
    let file: File | undefined | null;
    if (source instanceof Event) {
      file = (source.target as HTMLInputElement).files?.[0];
    } else if (source instanceof File) {
      file = source;
    }

    if (!file) return;
    try {
      const text = await file.text();
      const importObj = JSON.parse(text) as {
        version?: number;
        settings?: Partial<ReputationSettings>;
        tiers?: Tier[];
        data?: ReputationData;
      };
      if (!importObj.version) {
        ui.notifications.error(game.i18n.localize(`${MODULE_ID}.settings.importInvalid`));
        return;
      }
      const importSettings = html.querySelector<HTMLInputElement>('[name="importSettings"]')?.checked ?? true;
      const importTiers = html.querySelector<HTMLInputElement>('[name="importTiers"]')?.checked ?? true;
      const importData = html.querySelector<HTMLInputElement>('[name="importData"]')?.checked ?? true;
      if (importData && importObj.data && !validateDataStructure(importObj.data)) {
        ui.notifications.error(game.i18n.localize(`${MODULE_ID}.settings.importInvalid`));
        return;
      }
      if (importSettings && importObj.settings) await setSettings(importObj.settings);
      if (importTiers && importObj.tiers) await setTiers(_sanitizeImportedTiers(importObj.tiers));
      if (importData && importObj.data) await setData(importObj.data);
      ui.notifications.info(game.i18n.localize(`${MODULE_ID}.settings.importSuccess`));
      this.render();
    } catch (e) {
      console.error(`${MODULE_ID} | Import error:`, e);
      ui.notifications.error(game.i18n.localize(`${MODULE_ID}.settings.importError`));
    }

    const fileInput = html.querySelector<HTMLInputElement>('.fame-import-file');
    if (fileInput) fileInput.value = '';
  }

  async _resetAllData(): Promise<void> {
    const confirmed = await foundry.applications.api.DialogV2.confirm({
      window: { title: game.i18n.localize(`${MODULE_ID}.settings.resetConfirmTitle`) },
      content: `<p>${game.i18n.localize(`${MODULE_ID}.settings.resetConfirmContent`)}</p>`,
      yes: { default: false },
      no: { default: true }
    });
    if (!confirmed) return;
    await setSettings({ ...DEFAULT_SETTINGS });
    await setTiers(getDefaultTiers());
    await setData(foundry.utils.deepClone(DEFAULT_DATA));
    ui.notifications.info(game.i18n.localize(`${MODULE_ID}.settings.resetSuccess`));
    this.render();
  }
}
