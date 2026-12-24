export * from './actors.js';
export * from './relations.js';
export * from './visibility.js';
export * from './factions.js';
export * from './locations.js';
export * from './notifications.js';
export * from './tree.js';
export * from './api.js';
export * from './search.js';
export * from './party.js';
export * from './reputation.js';
export * from './item-piles.js';
export * from './thumbnails.js';

export async function confirmDelete(title: string, content: string): Promise<boolean | null | undefined> {
  return foundry.applications.api.DialogV2.confirm({
    window: { title },
    content: `<p>${content}</p>`,
    yes: { default: true },
    no: { default: false }
  });
}
