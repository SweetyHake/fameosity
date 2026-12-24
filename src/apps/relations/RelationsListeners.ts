import { MODULE_ID } from '../../constants.js';
import * as Data from '../../data.js';
import * as Core from '../../core/index.js';
import type { RelationsViewerApp } from '../RelationsViewerApp.js';

export function attachInputListeners(html: HTMLElement, app: RelationsViewerApp): void {
  html.querySelectorAll<HTMLInputElement>('.fame-detail-name-input').forEach(input => {
    input.addEventListener('change', async e => {
      const target = e.target as HTMLInputElement;
      const { id, type } = target.dataset;
      if (type === 'faction') {
        const factions = Core.getFactions();
        const f = factions.find(x => x.id === id);
        if (f) { f.name = target.value; await Core.setFactions(factions); }
      } else if (type === 'location') {
        const locations = Core.getLocations();
        const l = locations.find(x => x.id === id);
        if (l) { l.name = target.value; await Core.setLocations(locations); }
      } else {
        await Core.setCustomName(id!, target.value);
      }
    });
  });

  html.querySelectorAll<HTMLSelectElement>('.fame-type-select').forEach(select => {
    if (select.disabled) return;
    select.addEventListener('change', async e => {
      const target = e.target as HTMLSelectElement;
      const { id, entityType } = target.dataset;
      const newType = target.value;
      if (entityType === 'location') {
        const locations = Core.getLocations();
        const loc = locations.find(x => x.id === id);
        if (!loc) return;
        loc.locationType = newType;
        if (loc.parentId) {
          const parent = locations.find(x => x.id === loc.parentId);
          if (parent && !Core.canNestLocation(parent.locationType, newType)) loc.parentId = null;
        }
        const children = locations.filter(x => x.parentId === id);
        for (const child of children) {
          if (!Core.canNestLocation(newType, child.locationType!)) child.parentId = null;
        }
        await Core.setLocations(locations);
      } else if (entityType === 'faction') {
        if (Core.isActiveParty(id!)) { target.value = 'group'; return; }
        const factions = Core.getFactions();
        const fac = factions.find(x => x.id === id);
        if (!fac) return;
        fac.factionType = newType;
        if (fac.parentId) {
          const parent = factions.find(x => x.id === fac.parentId);
          if (parent && !Core.canNestFaction(parent.factionType, newType)) fac.parentId = null;
        }
        const children = factions.filter(x => x.parentId === id);
        for (const child of children) {
          if (!Core.canNestFaction(newType, child.factionType!)) child.parentId = null;
        }
        await Core.setFactions(factions);
      }
    });
  });

  html.querySelectorAll<HTMLInputElement>('.fame-custom-type-label').forEach(input => {
    input.addEventListener('change', async e => {
      const target = e.target as HTMLInputElement;
      const { id, entityType } = target.dataset;
      if (entityType === 'location') {
        const locations = Core.getLocations();
        const l = locations.find(x => x.id === id);
        if (l) { l.customTypeName = target.value; await Core.setLocations(locations); }
      } else if (entityType === 'faction') {
        const factions = Core.getFactions();
        const f = factions.find(x => x.id === id);
        if (f) { f.customTypeName = target.value; await Core.setFactions(factions); }
      }
    });
  });

  html.querySelectorAll<HTMLElement>('.fame-detail-description').forEach(editor => {
    editor.addEventListener('change', async e => {
      const target = e.target as HTMLInputElement;
      const { entityType, id, descScope } = target.dataset;
      const value = target.value ?? '';
      const group = entityType as 'actors' | 'factions' | 'locations';
      if (descScope === 'gm') {
        if (!game.user.isGM) return;
        const info = Data.getEntityInfo(group, id!);
        await Data.setEntityInfo(group, id!, { ...info, gm: value });
      } else {
        await Data.setDescription(group, id!, value);
      }
    });
    editor.addEventListener('save', async e => {
      const target = e.target as HTMLInputElement;
      const { entityType, id, descScope } = target.dataset;
      const value = target.value ?? '';
      const data = Data.getData();
      const group = entityType as 'actors' | 'factions' | 'locations';
      if (descScope === 'gm') {
        if (!game.user.isGM) return;
        data.entityInfo ??= {};
        data.entityInfo[group] ??= {};
        const prev = data.entityInfo[group]![id!] || { public: '', gm: '', perPlayer: {} };
        data.entityInfo[group]![id!] = { ...prev, gm: value };
      } else {
        data.descriptions ??= { actors: {}, factions: {}, locations: {} };
        data.descriptions[group] ??= {};
        data.descriptions[group]![id!] = value;
      }
      await Data.setData(data);
      const key = `${entityType === 'actors' ? 'actor' : entityType === 'factions' ? 'faction' : 'location'}:${id}`;
      app._editingDescriptions?.delete(key);
      requestAnimationFrame(() => app.render());
    });
  });

  html.querySelectorAll<HTMLSelectElement>('.fame-detail-type-select').forEach(select => {
    select.addEventListener('change', async e => {
      const target = e.target as HTMLSelectElement;
      const { id, entityType } = target.dataset;
      if (entityType === 'faction') await Core.updateFaction(id!, { factionType: target.value });
    });
  });

  html.querySelectorAll<HTMLInputElement>('.fame-rank-name').forEach(input => {
    input.addEventListener('change', async e => {
      const target = e.target as HTMLInputElement;
      await Core.updateFactionRank(target.dataset.faction!, target.dataset.rank!, { name: target.value });
    });
  });

  html.querySelectorAll<HTMLInputElement>('.fame-rank-multiplier').forEach(input => {
    input.addEventListener('change', async e => {
      const target = e.target as HTMLInputElement;
      await Core.updateFactionRank(target.dataset.faction!, target.dataset.rank!, { multiplier: parseFloat(target.value) });
    });
  });

  html.querySelectorAll<HTMLInputElement>('.fame-rank-color').forEach(input => {
    input.addEventListener('change', async e => {
      const target = e.target as HTMLInputElement;
      await Core.updateFactionRank(target.dataset.faction!, target.dataset.rank!, { color: target.value });
    });
  });

  html.querySelectorAll<HTMLSelectElement>('.fame-member-rank-select').forEach(sel => {
    sel.addEventListener('change', async e => {
      const target = e.target as HTMLSelectElement;
      await Core.setMemberRank(target.dataset.faction!, target.dataset.actor!, target.value || null);
    });
  });
}

export function attachBarListeners(html: HTMLElement, app: RelationsViewerApp): void {
  html.querySelectorAll<HTMLInputElement>('.fame-bar-slider').forEach(slider => {
    slider.addEventListener('input', e => {
      const target = e.target as HTMLInputElement;
      updateBarVisual(target.closest<HTMLElement>('.fame-bar-container')!, +target.value);
    });
    slider.addEventListener('change', async e => {
      const target = e.target as HTMLInputElement;
      await handleBarChange(target.dataset.id!, target.dataset.type!, +target.value);
    });
  });

  html.querySelectorAll<HTMLInputElement>('.fame-bar-val:not([readonly])').forEach(input => {
    input.addEventListener('change', async e => {
      const target = e.target as HTMLInputElement;
      const { min, max } = Data.getLimits();
      const value = Math.max(min, Math.min(max, +target.value || 0));
      updateBarVisual(target.closest<HTMLElement>('.fame-bar-container')!, value);
      await handleBarChange(target.dataset.id!, target.dataset.type!, value);
    });
  });
}

export function updateBarVisual(container: HTMLElement, value: number): void {
  const { min, max } = Data.getLimits();
  const tier = Data.getTier(value);
  const color = tier.color;
  const pct = ((value - min) / (max - min)) * 100;
  const mid = ((0 - min) / (max - min)) * 100;

  const fill = container.querySelector<HTMLElement>('.fame-bar-fill');
  if (fill) {
    fill.style.left = `${Math.min(mid, pct)}%`;
    fill.style.width = `${Math.abs(pct - mid)}%`;
    fill.style.background = color;
  }

  const thumb = container.querySelector<HTMLElement>('.fame-bar-thumb');
  if (thumb) { thumb.style.left = `${pct}%`; thumb.style.background = color; }

  const valInput = container.querySelector<HTMLInputElement>('.fame-bar-val');
  if (valInput) { valInput.value = String(value); valInput.style.color = color; }

  const slider = container.querySelector<HTMLInputElement>('.fame-bar-slider');
  if (slider) slider.value = String(value);

  const valueSpan = container.querySelector<HTMLElement>('.fame-bar-value');
  if (valueSpan) { valueSpan.textContent = value > 0 ? `+${value}` : `${value}`; valueSpan.style.color = color; }
}

async function handleBarChange(id: string, type: string, value: number): Promise<void> {
  if (type === 'faction') {
    await Core.setRep({ type: 'faction', id }, [], value, { setBaseRep: true });
  } else if (type === 'faction-rel') {
    const [factionId, pcId] = id.split(':');
    await Core.setRep({ type: 'faction', id: factionId }, pcId, value);
  } else if (type === 'faction-to-faction') {
    const [fId1, fId2] = id.split(':');
    await Core.setRep({ type: 'faction', id: fId1 }, { type: 'faction', id: fId2 }, value, { notification: 'none' });
  } else if (type === 'actor-faction') {
    const [actorId, factionId] = id.split(':');
    await Core.setRep(actorId, { type: 'faction', id: factionId }, value);
  } else if (type === 'individual') {
    const [npcId, pcId] = id.split(':');
    await Core.setRep(npcId, pcId, value);
  } else if (type === 'actor') {
    await Core.setRep(id, [], value, { setBaseRep: true });
  }
}

export function attachNavSearchListener(html: HTMLElement, app: RelationsViewerApp): void {
  const input = html.querySelector<HTMLInputElement>('.fame-nav-search-input');
  if (!input) return;
  input.addEventListener('input', e => {
    const target = e.target as HTMLInputElement;
    app.navSearch = target.value;
    app._navSearchFocus = { start: target.selectionStart, end: target.selectionEnd };
    app.render();
  });
  if (app._navSearchFocus) {
    input.focus();
    input.setSelectionRange(app._navSearchFocus.start, app._navSearchFocus.end);
  }
}

export function attachResizeHandle(html: HTMLElement, app: RelationsViewerApp): void {
  const handle = html.querySelector<HTMLElement>('.fame-nav-resize-handle');
  const nav = html.querySelector<HTMLElement>('.fame-navigator');
  if (!handle || !nav) return;

  let startX: number, startW: number;
  const onMove = (e: MouseEvent) => {
    nav.style.width = `${Math.max(150, Math.min(400, startW + e.clientX - startX))}px`;
  };
  const onUp = () => {
    handle.classList.remove('dragging');
    app.navWidth = nav.offsetWidth;
    app._saveState();
    document.removeEventListener('mousemove', onMove);
    document.removeEventListener('mouseup', onUp);
  };
  handle.addEventListener('mousedown', e => {
    e.preventDefault();
    startX = e.clientX;
    startW = nav.offsetWidth;
    handle.classList.add('dragging');
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  });
}

export function attachImagePopout(html: HTMLElement): void {
  html.querySelectorAll<HTMLImageElement>('.fame-detail-img').forEach(img => {
    if (img.classList.contains('editable') && game.user.isGM) return;

    img.setAttribute('draggable', 'false');

    img.style.cursor = 'var(--cursor-pointer, pointer)';
    img.addEventListener('click', e => {
      e.stopPropagation();
      const fullSrc = img.dataset.fullSrc || img.dataset.thumbOrigin || img.dataset.thumbSrc || img.src;
      new ImagePopout(fullSrc, { title: '' }).render(true);
    });

    img.addEventListener('dragstart', e => {
      e.preventDefault();
      e.stopPropagation();
    });
  });
}

export function attachRankDragDrop(html: HTMLElement): void {
  html.querySelectorAll<HTMLElement>('.fame-detail-rank-row[data-rank-id]').forEach(row => {
    const handle = row.querySelector<HTMLElement>('.fame-rank-drag-handle');
    if (!handle) return;

    handle.addEventListener('mousedown', () => row.setAttribute('draggable', 'true'));

    row.addEventListener('dragend', () => {
      row.removeAttribute('draggable');
      row.classList.remove('dragging');
      html.querySelectorAll('.fame-detail-rank-row.drag-over').forEach(el => el.classList.remove('drag-over'));
    });

    row.addEventListener('dragstart', e => {
      e.stopPropagation();
      e.dataTransfer!.setData('text/plain', JSON.stringify({ type: 'rank', rankId: row.dataset.rankId, factionId: row.dataset.factionId }));
      e.dataTransfer!.effectAllowed = 'move';
      row.classList.add('dragging');
    });

    row.addEventListener('dragover', e => {
      e.preventDefault();
      e.stopPropagation();
      const dragging = html.querySelector<HTMLElement>('.fame-detail-rank-row.dragging');
      if (!dragging || dragging === row || dragging.dataset.factionId !== row.dataset.factionId) return;
      row.classList.add('drag-over');
      e.dataTransfer!.dropEffect = 'move';
    });

    row.addEventListener('dragleave', e => {
      if (!row.contains(e.relatedTarget as Node | null)) row.classList.remove('drag-over');
    });

    row.addEventListener('drop', async e => {
      e.preventDefault();
      e.stopPropagation();
      row.classList.remove('drag-over');
      let data: { type?: string; rankId?: string; factionId?: string };
      try { data = JSON.parse(e.dataTransfer!.getData('text/plain')); } catch { return; }
      if (data.type !== 'rank' || data.factionId !== row.dataset.factionId) return;
      const container = row.closest('.fame-detail-section-body');
      if (!container) return;
      const rows = [...container.querySelectorAll<HTMLElement>('.fame-detail-rank-row[data-rank-id]')];
      const rankIds = rows.map(r => r.dataset.rankId!);
      const fromIdx = rankIds.indexOf(data.rankId!);
      const toIdx = rankIds.indexOf(row.dataset.rankId!);
      if (fromIdx === -1 || toIdx === -1 || fromIdx === toIdx) return;
      const draggedRow = rows[fromIdx]!;
      if (fromIdx < toIdx) row.after(draggedRow);
      else row.before(draggedRow);
      rankIds.splice(fromIdx, 1);
      rankIds.splice(toIdx, 0, data.rankId!);
      await Core.reorderFactionRanks(data.factionId!, rankIds);
    });
  });
}

export function fitTierBadges(html: HTMLElement): void {
  const badges = html.querySelectorAll<HTMLElement>('.fame-tier-badge');
  if (!badges.length) return;

  const canvasEl = document.createElement('canvas');
  const ctx = canvasEl.getContext('2d')!;

  for (const badge of badges) {
    const text = badge.textContent!.trim();
    if (!text) continue;

    const isSmall = badge.classList.contains('small');
    const maxWidth = isSmall ? 58 : 80;
    const maxFontSize = isSmall ? 0.6 : 0.7;
    const minFontSize = isSmall ? 0.35 : 0.4;

    const style = getComputedStyle(badge);
    const fontFamily = style.fontFamily || 'sans-serif';
    const fontWeight = style.fontWeight || '600';
    const letterSpacing = parseFloat(style.letterSpacing) || 0;

    let fontSize = maxFontSize;

    while (fontSize > minFontSize) {
      const px = fontSize * 16;
      ctx.font = `${fontWeight} ${px}px ${fontFamily}`;
      const measured = ctx.measureText(text.toUpperCase()).width + (text.length * letterSpacing);
      if (measured <= maxWidth) break;
      fontSize -= 0.02;
    }

    badge.style.fontSize = `${Math.max(minFontSize, fontSize).toFixed(3)}rem`;
  }
}
