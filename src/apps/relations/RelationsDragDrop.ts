import * as Core from '../../core/index.js';
import * as Data from '../../data.js';
import { MODULE_ID } from '../../constants.js';
import type { RelationsViewerApp } from '../RelationsViewerApp.js';

/** Shapes found in text/plain drag payloads: Foundry document drags and fameosity nav drags. */
interface DragData {
  type?: string;
  uuid?: string;
  id?: string;
  fameEntityType?: string;
  fameEntityId?: string;
}

function _extractDragData(event: DragEvent): DragData | null {
  let data: DragData | null = null;
  try {
    data = JSON.parse(event.dataTransfer!.getData('text/plain'));
  } catch {}

  if (!data?.type) {
    try {
      const types = event.dataTransfer!.types || [];
      for (const t of types) {
        if (t === 'text/plain') continue;
        try {
          data = JSON.parse(event.dataTransfer!.getData(t));
          if (data?.type) break;
        } catch {}
      }
    } catch {}
  }

  if (!data?.type) {
    try {
      data = (foundry.applications.ux?.TextEditor?.implementation ?? TextEditor).getDragEventData?.(event as unknown as DragEvent & { originalEvent?: DragEvent }) as DragData | null;
    } catch {}
  }

  return data?.type ? data : null;
}

export function attachDropListeners(html: HTMLElement): void {
  const dropZone = html.querySelector<HTMLElement>('.fame-global-drop-zone');
  if (dropZone) {
    dropZone.addEventListener('dragover', e => { e.preventDefault(); dropZone.classList.add('drag-over'); });
    dropZone.addEventListener('dragleave', e => { if (!dropZone.contains(e.relatedTarget as Node | null)) dropZone.classList.remove('drag-over'); });
    dropZone.addEventListener('drop', async e => {
      e.preventDefault();
      dropZone.classList.remove('drag-over');
      const data = _extractDragData(e);
      if (!data || data.type !== 'Actor') return;
      let actor: Actor | null | undefined;
      if (data.uuid) actor = await fromUuid(data.uuid) as Actor | null;
      else if (data.id) actor = game.actors!.get(data.id);
      if (!actor) return;
      if (!actor.hasPlayerOwner) await Core.ensureImportant(actor);
      await Core.addTracked(actor.id!);
    });
  }

  html.querySelectorAll<HTMLElement>('.fame-member-drop').forEach(zone => {
    zone.addEventListener('dragover', e => { e.preventDefault(); zone.classList.add('drag-over'); });
    zone.addEventListener('dragleave', () => zone.classList.remove('drag-over'));
    zone.addEventListener('drop', async e => {
      e.preventDefault();
      zone.classList.remove('drag-over');
      const data = _extractDragData(e);
      if (!data || data.type !== 'Actor') return;
      let actor: Actor | null | undefined;
      if (data.uuid) actor = await fromUuid(data.uuid) as Actor | null;
      else if (data.id) actor = game.actors!.get(data.id);
      if (!actor) return;
      if (!actor.hasPlayerOwner) await Core.ensureImportant(actor);
      await Core.addFactionMember(zone.dataset.factionId!, actor.id!);
    });
  });
}

export function attachNestingDragDrop(html: HTMLElement, app: RelationsViewerApp): void {
  html.querySelectorAll<HTMLElement>('.fame-nav-item[data-entity-type]').forEach(item => {
    // Драг включён ТОЛЬКО для актёров. Локации и фракции перетаскивать
    // нельзя (отключено всегда): ни вложенность в дереве, ни дроп в зоны —
    // обработчики ниже стали недостижимы и оставлены лишь для истории.
    if (item.dataset.entityType !== 'actor') return;

    item.setAttribute('draggable', 'true');

    // Актёры помечаются data-actor-id: модуль Showstopper (панель портретов)
    // распознаёт по нему драг на canvas и показывает live-превью токена
    // (кольцо/арт), прячет ОС-призрак и синхронизирует wildcard-изображение
    // с превью. Без атрибута Fameosity-драги не опознаются и ставятся без
    // превью, как обычный браузерный drag.
    if (item.dataset.entityId) {
      item.dataset.actorId = item.dataset.entityId;
    }

    item.addEventListener('dragstart', e => {
      e.stopPropagation();

      const actor = game.actors!.get(item.dataset.entityId!);
      if (!actor) return;

      e.dataTransfer!.setData('text/plain', JSON.stringify({ type: 'Actor', uuid: actor.uuid }));
      e.dataTransfer!.effectAllowed = 'copyMove';
      item.classList.add('dragging');

      // Портрет у курсора показываем только БЕЗ Showstopper: при активном
      // Showstopper превью рисуется на холсте, а его capture-обработчик уже
      // поставил невидимый setDragImage — наш перебил бы его последним.
      if (game.modules.get('showstopper')?.active === true) return;

      const img = item.querySelector<HTMLElement>('.fame-nav-item-img');
      if (img) {
        const dragImage = img.cloneNode(true) as HTMLElement;
        dragImage.style.width = '48px';
        dragImage.style.height = '48px';
        dragImage.style.position = 'absolute';
        dragImage.style.top = '-1000px';
        document.body.appendChild(dragImage);
        e.dataTransfer!.setDragImage(dragImage, 24, 24);
        setTimeout(() => dragImage.remove(), 0);
      }
    });

    item.addEventListener('dragend', () => {
      item.classList.remove('dragging');
      html.querySelectorAll('.fame-drop-highlight').forEach(el => el.classList.remove('fame-drop-highlight'));
    });
  });
}

export function attachDetailSectionDrop(html: HTMLElement): void {
  html.querySelectorAll<HTMLElement>('.fame-relation-drop-zone').forEach(zone => {
    zone.addEventListener('dragover', e => {
      e.preventDefault();
      e.dataTransfer!.dropEffect = 'copy';
      zone.classList.add('fame-drop-highlight');
    });

    zone.addEventListener('dragleave', e => {
      if (!zone.contains(e.relatedTarget as Node | null)) {
        zone.classList.remove('fame-drop-highlight');
      }
    });

    zone.addEventListener('drop', async e => {
      e.preventDefault();
      e.stopPropagation();
      zone.classList.remove('fame-drop-highlight');

      const entityId = zone.dataset.entityId!;
      const relType = zone.dataset.relType!;

      let data: DragData;
      try {
        data = JSON.parse(e.dataTransfer!.getData('text/plain'));
      } catch {
        return;
      }

      if (data.type === 'Actor') {
        const actor = await fromUuid(data.uuid!) as Actor | null;
        if (!actor || actor.id === entityId) return;

        if (relType === 'individual') {
          await Core.setIndRel(entityId, actor.id!, 0);
        } else if (relType === 'faction') {
          await Core.setFactionRel(entityId, actor.id!, 0);
        }
      } else if (data.fameEntityType === 'actor') {
        const targetId = data.fameEntityId!;
        if (targetId === entityId) return;

        if (relType === 'individual') {
          await Core.setIndRel(entityId, targetId, 0);
        } else if (relType === 'faction') {
          await Core.setFactionRel(entityId, targetId, 0);
        }
      } else if (data.fameEntityType === 'faction') {
        const targetId = data.fameEntityId!;
        if (targetId === entityId) return;

        if (relType === 'actorFaction') {
          await Core.setActorFactionRel(entityId, targetId, 0);
        } else if (relType === 'factionToFaction') {
          await Core.setFactionToFactionRel(entityId, targetId, 0);
        }
      }
    });
  });

  html.querySelectorAll<HTMLElement>('.fame-member-drop-zone').forEach(zone => {
    zone.addEventListener('dragover', e => {
      e.preventDefault();
      e.dataTransfer!.dropEffect = 'copy';
      zone.classList.add('fame-drop-highlight');
    });

    zone.addEventListener('dragleave', e => {
      if (!zone.contains(e.relatedTarget as Node | null)) {
        zone.classList.remove('fame-drop-highlight');
      }
    });

    zone.addEventListener('drop', async e => {
      e.preventDefault();
      e.stopPropagation();
      zone.classList.remove('fame-drop-highlight');

      const factionId = zone.dataset.factionId!;

      let data: DragData;
      try {
        data = JSON.parse(e.dataTransfer!.getData('text/plain'));
      } catch {
        return;
      }

      let actorId: string | null = null;

      if (data.type === 'Actor') {
        const actor = await fromUuid(data.uuid!) as Actor | null;
        if (!actor) return;
        actorId = actor.id!;
      } else if (data.fameEntityType === 'actor') {
        actorId = data.fameEntityId!;
      }

      if (!actorId) return;

      const actor = game.actors!.get(actorId);
      if (actor && !actor.hasPlayerOwner) {
        await Core.ensureImportant(actor);
      }
      await Core.addFactionMember(factionId, actorId);
    });
  });
}


export function attachNavTreeSidebarDrop(html: HTMLElement, app: RelationsViewerApp): void {
  const handleSidebarDrop = async (e: DragEvent) => {
    let rawData: DragData | null | undefined;
    try {
      rawData = JSON.parse(e.dataTransfer!.getData('text/plain'));
    } catch {
      try {
        const types = e.dataTransfer!.types || [];
        for (const t of types) {
          if (t === 'text/plain' || t === 'application/json') continue;
          try {
            rawData = JSON.parse(e.dataTransfer!.getData(t));
            if (rawData?.type) break;
          } catch {}
        }
      } catch {}
    }

    if (!rawData) {
      try {
        rawData = (foundry.applications.ux?.TextEditor?.implementation ?? TextEditor).getDragEventData?.(e as unknown as DragEvent & { originalEvent?: DragEvent }) as DragData | null;
      } catch {}
    }

    if (!rawData?.type) return;

    if (rawData.type === 'Actor') {
      let actor: Actor | null | undefined;
      if (rawData.uuid) actor = await fromUuid(rawData.uuid) as Actor | null;
      else if (rawData.id) actor = game.actors!.get(rawData.id);
      if (actor) await handleActorSidebarDrop(actor);
    } else if (rawData.type === 'Folder') {
      let folder: Folder | null | undefined;
      if (rawData.uuid) folder = await fromUuid(rawData.uuid) as Folder | null;
      else if (rawData.id) folder = game.folders!.get(rawData.id);
      if (folder?.type === 'Actor') await handleFolderSidebarDrop(folder);
    }
  };

  const setupDropTarget = (el: HTMLElement | null) => {
    if (!el) return;
    el.addEventListener('dragover', e => {
      e.preventDefault();
      el.classList.add('fame-drop-highlight');
      e.dataTransfer!.dropEffect = 'copy';
    });
    el.addEventListener('dragleave', e => {
      if (!el.contains(e.relatedTarget as Node | null)) el.classList.remove('fame-drop-highlight');
    });
    el.addEventListener('drop', async e => {
      const navItem = (e.target as HTMLElement | null)?.closest?.('.fame-nav-item[data-entity-type]');
      if (navItem && el.classList.contains('fame-nav-tree')) return;
      e.preventDefault();
      e.stopPropagation();
      el.classList.remove('fame-drop-highlight');
      await handleSidebarDrop(e);
    });
  };

  setupDropTarget(html.querySelector<HTMLElement>('.fame-nav-tree'));
  setupDropTarget(html.querySelector<HTMLElement>('.fame-nav-actions'));
}

async function handleActorSidebarDrop(actor: Actor): Promise<void> {
  if ((actor.type as string) === 'group') {
    await handleGroupActorDrop(actor);
    return;
  }
  if (!['npc', 'character'].includes(actor.type as string)) return;
  if (!actor.hasPlayerOwner) await Core.ensureImportant(actor);
  await Core.addTracked(actor.id!);
}

async function handleFolderSidebarDrop(folder: Folder): Promise<void> {
  const validTypes = ['npc', 'character', 'group'];
  const processActors = async (actors: unknown[]) => {
    for (const actorEntry of actors) {
      const actor = actorEntry as Actor;
      if (!validTypes.includes(actor.type as string)) continue;
      if ((actor.type as string) === 'group') { await handleGroupActorDrop(actor); continue; }
      if (!actor.hasPlayerOwner) await Core.ensureImportant(actor);
      await Core.addTracked(actor.id!);
    }
  };

  await processActors((folder.contents || []) as unknown[]);
  for (const subfolder of (folder.getSubfolders?.(true) || [])) {
    if (subfolder) await processActors((subfolder.contents || []) as unknown[]);
  }
}

async function handleGroupActorDrop(actor: Actor): Promise<void> {
  const newFaction = await Core.addFaction({
    name: actor.name,
    image: actor.img || 'icons/svg/mystery-man.svg',
    factionType: 'group'
  });

  const bioSystem = actor.system as { details?: { biography?: unknown }; description?: { value?: string } } | undefined;
  const bio = (bioSystem?.details?.biography as { value?: string } | undefined)?.value
    || bioSystem?.details?.biography
    || bioSystem?.description?.value
    || '';
  if (bio) await Data.setDescription('factions', newFaction.id, bio as string);

  const groupId = actor.id!;
  const groupUuid = actor.uuid;

  const memberActors = game.actors!.filter(a => {
    if (a.id === groupId || (a.type as string) === 'group' || !['npc', 'character'].includes(a.type as string)) return false;
    const system = (a.system ?? {}) as {
      details?: { group?: string | { id?: string; uuid?: string; _id?: string } };
      group?: string | { id?: string };
    };
    const group = system.details?.group as string | { id?: string; uuid?: string; _id?: string } | undefined;
    if (group) {
      if ((typeof group === 'string' && (group === groupId || group === groupUuid)) ||
          (typeof group !== 'string' && (group?.id === groupId || group?.uuid === groupUuid || group?._id === groupId))) return true;
    }
    if (system.group) {
      const sysGroup = system.group as string | { id?: string };
      if ((typeof sysGroup === 'string' && (sysGroup === groupId || sysGroup === groupUuid)) ||
          (typeof sysGroup !== 'string' && sysGroup?.id === groupId)) return true;
    }
    const members = (actor.system as { members?: unknown[] } | undefined)?.members;
    if (members && Array.isArray(members)) {
      return members.some(m => {
        if (typeof m === 'string') return m === a.id || m === a.uuid;
        const member = m as { id?: string; uuid?: string; actor?: string | { id?: string } };
        return member?.id === a.id || member?.uuid === a.uuid || (member?.actor as { id?: string } | undefined)?.id === a.id;
      });
    }
    return false;
  });

  const addMember = async (memberActor: Actor | null | undefined) => {
    if (!memberActor || !['npc', 'character'].includes(memberActor.type as string)) return;
    if (!memberActor.hasPlayerOwner) await Core.ensureImportant(memberActor);
    await Core.addTracked(memberActor.id!);
    await Core.addFactionMember(newFaction.id, memberActor.id!);
  };

  if (memberActors.length === 0) {
    const groupMembers = (actor.system as { members?: unknown[] } | undefined)?.members;
    if (Array.isArray(groupMembers)) {
      for (const memberRef of groupMembers) {
        let memberActor: Actor | null | undefined = null;
        if (typeof memberRef === 'string') {
          memberActor = game.actors!.get(memberRef) || await fromUuid(memberRef).catch(() => null) as Actor | null;
        } else if ((memberRef as { actor?: unknown })?.actor) {
          const ref = memberRef as { actor: string | Actor };
          memberActor = typeof ref.actor === 'string'
            ? (game.actors!.get(ref.actor) || await fromUuid(ref.actor).catch(() => null) as Actor | null)
            : ref.actor;
        } else if ((memberRef as { id?: string })?.id) {
          memberActor = game.actors!.get((memberRef as { id: string }).id);
        } else if ((memberRef as { uuid?: string })?.uuid) {
          memberActor = await fromUuid((memberRef as { uuid: string }).uuid).catch(() => null) as Actor | null;
        }
        await addMember(memberActor);
      }
    }
  } else {
    for (const member of memberActors) await addMember(member);
  }
}
