import { MODULE_ID, CONFIG_REMEMBER } from '../constants.js';
import * as Data from '../data.js';
import * as Actors from './actors.js';

interface FameNotificationElement extends HTMLDivElement {
  _removalTimeout?: ReturnType<typeof setTimeout>;
  _cleanupTimeout?: ReturnType<typeof setTimeout>;
}

interface PendingDelta {
  delta: number;
  message: string;
  timer: ReturnType<typeof setTimeout>;
}

const activeNotifications = new Map<string, FameNotificationElement>();
const pendingDeltas = new Map<string, PendingDelta>();
const ACCUMULATE_DELAY = 800;

function playNotificationSound(): void {
  if (!CONFIG_REMEMBER.sound) return;
  foundry.audio.AudioHelper.play({
    src: CONFIG_REMEMBER.sound,
    volume: CONFIG_REMEMBER.soundVolume ?? 0.5,
    autoplay: true,
    loop: false
  } as unknown as foundry.audio.AudioHelper.PlayData, false);
}

function getOrCreateContainer(): FameNotificationElement {
  let container = document.getElementById("fame-notification-container") as FameNotificationElement | null;
  if (!container) {
    container = document.createElement("div") as FameNotificationElement;
    container.id = "fame-notification-container";
    container.style.cssText = `top:${CONFIG_REMEMBER.positionTop};left:${CONFIG_REMEMBER.positionLeft}`;
    document.body.appendChild(container);
  }
  return container;
}

function createNotificationElement(message: string, delta: number): FameNotificationElement {
  const isNeutral = delta === 0;
  const isPositive = delta >= 0;
  const iconClass = isNeutral ? 'handshake' : (isPositive ? 'arrow-up' : 'arrow-down');
  const notification = document.createElement("div") as FameNotificationElement;
  notification.className = `fame-notification ${isPositive ? 'positive' : 'negative'}`;
  notification.innerHTML = `
    <div class="fame-notification-icon">
      <i class="fa-solid fa-${iconClass}"></i>
    </div>
    <div class="fame-notification-content">
      <span class="fame-notification-message">${Data.escapeHtml(message)}</span>
    </div>
    ${isNeutral ? '' : `<span class="fame-notification-delta">${isPositive ? '+' : ''}${delta}</span>`}
  `;
  return notification;
}

function updateNotificationElement(notification: FameNotificationElement, delta: number): void {
  const isPositive = delta > 0;
  notification.className = `fame-notification ${isPositive ? 'positive' : 'negative'}`;
  const icon = notification.querySelector('.fame-notification-icon i');
  if (icon) icon.className = `fa-solid fa-${isPositive ? 'arrow-up' : 'arrow-down'}`;
  const deltaEl = notification.querySelector('.fame-notification-delta');
  if (deltaEl) deltaEl.textContent = `${isPositive ? '+' : ''}${delta}`;
}

function scheduleRemoval(notification: FameNotificationElement, key: string, container: FameNotificationElement | null): void {
  const cleanup = () => {
    if (notification._cleanupTimeout) {
      clearTimeout(notification._cleanupTimeout);
      notification._cleanupTimeout = undefined;
    }
    if (notification.parentNode) notification.remove();
    if (activeNotifications.get(key) === notification) {
      activeNotifications.delete(key);
    }
    if (container && !container.children.length) container.remove();
  };
  if (notification._removalTimeout) clearTimeout(notification._removalTimeout);
  if (notification._cleanupTimeout) clearTimeout(notification._cleanupTimeout);
  notification._removalTimeout = setTimeout(() => {
    notification.classList.add('out');
    notification.addEventListener('animationend', cleanup, { once: true });
    notification._cleanupTimeout = setTimeout(cleanup, CONFIG_REMEMBER.fadeOutDuration + 100);
  }, CONFIG_REMEMBER.displayDuration);
}

function flushPending(key: string): void {
  const pending = pendingDeltas.get(key);
  if (!pending) return;
  clearTimeout(pending.timer);
  pendingDeltas.delete(key);
  const totalDelta = pending.delta;
  if (totalDelta === 0) return;
  const container = getOrCreateContainer();
  const existing = activeNotifications.get(key);
  if (existing && existing.parentNode) {
    updateNotificationElement(existing, totalDelta);
    scheduleRemoval(existing, key, container);
  } else {
    const notification = createNotificationElement(pending.message, totalDelta);
    container.appendChild(notification);
    activeNotifications.set(key, notification);
    playNotificationSound();
    scheduleRemoval(notification, key, container);
  }
}


export function showNotification(message: string, delta: number, ownerIds: string[] | null = null): void {
  const key = message;
  if (delta === 0) {
    const container = getOrCreateContainer();
    const existing = activeNotifications.get(key);
    if (existing && existing.parentNode) {
      scheduleRemoval(existing, key, container);
    } else {
      const notification = createNotificationElement(message, 0);
      container.appendChild(notification);
      activeNotifications.set(key, notification);
      playNotificationSound();
      scheduleRemoval(notification, key, container);
    }
    return;
  }

  const pending = pendingDeltas.get(key);
  if (pending) {
    pending.delta += delta;
    clearTimeout(pending.timer);
    pending.timer = setTimeout(() => flushPending(key), ACCUMULATE_DELAY);
    const existing = activeNotifications.get(key);
    if (existing && existing.parentNode && pending.delta !== 0) {
      updateNotificationElement(existing, pending.delta);
      scheduleRemoval(existing, key, getOrCreateContainer());
    }
  } else {
    pendingDeltas.set(key, {
      delta, message,
      timer: setTimeout(() => flushPending(key), ACCUMULATE_DELAY)
    });
  }
}

export function showRelationChangeNotification(sourceName: string, targetName: string, delta: number, targetPcId: string | null = null, options: Record<string, unknown> = {}): void {
  const settings = Data.getSettings();
  if (!settings.enabled || delta === 0) return;

  const locKey = delta > 0 ? `${MODULE_ID}.remember.relation-improved` : `${MODULE_ID}.remember.relation-worsened`;
  const message = game.i18n.format(locKey, { source: sourceName, target: targetName });

  game.socket!.emit(`module.${MODULE_ID}`, {
    type: "showNotification", message, delta
  });

  showNotification(message, delta);
}

export function showAcquaintanceNotification(sourceName: string, targetName: string): void {
  const settings = Data.getSettings();
  if (!settings.enabled) return;

  const message = game.i18n.format(`${MODULE_ID}.remember.introduced`, { source: sourceName, target: targetName });

  game.socket!.emit(`module.${MODULE_ID}`, {
    type: "showNotification", message, delta: 0
  });

  showNotification(message, 0);
}

export async function changeReputation(delta: number, actorId: string | null = null): Promise<void> {
  const { addRep } = await import('./api.js');
  const { getActiveParty } = await import('./party.js');
  const settings = Data.getSettings();
  if (!settings.enabled) return;

  let actor: Actor | null | undefined;
  if (actorId) {
    actor = game.actors!.get(actorId);
  } else {
    const token = canvas.tokens.controlled[0];
    if (token) actor = token.actor;
    else actor = game.user.character;
  }

  if (!actor) {
    ui.notifications.warn(game.i18n.localize(`${MODULE_ID}.remember.warn-no-token`));
    return;
  }

  const party = getActiveParty();
  if (!party) {
    ui.notifications.warn(game.i18n.localize(`${MODULE_ID}.remember.warn-no-party`));
    return;
  }

  await addRep(actor.id!, { type: 'faction', id: party.id }, delta);
}
