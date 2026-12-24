/**
 * Smoke test: loads the compiled dist/index.js import graph under Node with
 * stub Foundry globals. Proves every relative import path resolves and no
 * module throws at top level.
 *
 * Usage: node scripts-dev/smoke-imports.mjs
 */
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

const noop = () => {};
const collect = () => {
  const out = new Map();
  return out;
};

// --- minimal foundry stubs -------------------------------------------------
class ApplicationV2Base {
  constructor(_options = {}) {}
  get element() { return document.createElement('div'); }
  get rendered() { return false; }
  render() { return Promise.resolve(); }
  close() { return Promise.resolve(); }
  static DEFAULT_OPTIONS = {};
}
class ApplicationV2 extends ApplicationV2Base {}
const HandlebarsApplicationMixin = (Base) => class extends Base {
  static PARTS = {};
};

class DialogV2 {
  static confirm() { return Promise.resolve(false); }
}

const loadTemplates = async () => {};

const foundry = {
  applications: {
    api: { ApplicationV2, DialogV2, HandlebarsApplicationMixin },
    handlebars: { loadTemplates },
    hud: { TokenHUD: ApplicationV2Base },
    ux: {
      TextEditor: { implementation: { enrichHTML: async (s) => s, getDragEventData: () => null } }
    }
  },
  canvas: { placeables: { Token: class {} } },
  audio: { AudioHelper: { play: noop } },
  utils: {
    deepClone: (x) => structuredClone(x),
    randomID: () => Math.random().toString(36).slice(2),
    mergeObject: (a, b) => ({ ...a, ...b }),
    debounce: (fn) => fn,
    getProperty: () => undefined
  }
};

const settingsStore = new Map();
const game = {
  user: { isGM: true, id: 'smoke', character: null, getFlag: () => undefined, setFlag: async () => {} },
  actors: { get: () => undefined, filter: () => [] },
  users: { get: () => undefined },
  folders: { get: () => undefined },
  modules: { get: () => ({ active: true, api: undefined }) },
  system: { id: 'dnd5e' },
  socket: {
    on: noop,
    off: noop,
    emit: noop
  },
  settings: {
    register: noop,
    get: (_ns, key) => settingsStore.get(key),
    set: async (_ns, key, value) => { settingsStore.set(key, value); }
  },
  keybindings: { register: noop },
  i18n: { localize: (k) => k, format: (k) => k },
  tooltip: { deactivate: noop }
};

const hooks = [];
globalThis.Hooks = {
  on: (name, fn) => { hooks.push([name, fn]); },
  once: (name, fn) => { hooks.push([name, fn]); },
  off: noop,
  callAll: noop,
  call: () => true
};
globalThis.foundry = foundry;
globalThis.game = game;
globalThis.ui = {
  notifications: { warn: noop, error: noop, info: noop },
  pick: async () => null,
  create: noop
};
globalThis.canvas = { ready: false, tokens: { controlled: [], placeables: [], hud: null } };
globalThis.CONST = {
  DOCUMENT_OWNERSHIP_LEVELS: { OWNER: 3, OBSERVER: 2 },
  TOKEN_DISPOSITIONS: { SECRET: -2, HOSTILE: -1, NEUTRAL: 0, FRIENDLY: 1 },
  KEYBINDING_PRECEDENCE: { NORMAL: 0 }
};
globalThis.CONFIG = { Token: { hudClass: ApplicationV2Base } };
globalThis.Handlebars = {
  registerHelper: noop,
  SafeString: class { constructor(s) { this.string = s; } },
  Utils: { escapeExpression: (s) => String(s) },
  partials: {}
};
globalThis.TextEditor = foundry.applications.ux.TextEditor.implementation;
globalThis.fromUuid = async () => null;
globalThis.ImagePopout = class { render() { return this; } };
globalThis.FilePicker = class { render() { return this; } };

// --- load the entrypoint ----------------------------------------------------
const entry = pathToFileURL(path.join(root, 'dist', 'index.js')).href;

try {
  await import(entry);
  const registered = hooks.map(([name]) => name);
  const hasInit = registered.includes('init');
  const hasReady = registered.includes('ready');
  console.log(`smoke: dist/index.js loaded; top-level hooks: ${[...new Set(registered)].join(', ') || '(none)'}`);
  if (!hasInit || !hasReady) {
    console.error('smoke: FAIL - init/ready hooks not registered');
    process.exit(1);
  }
  console.log('smoke: PASS');
} catch (err) {
  console.error('smoke: FAIL -', err);
  process.exit(1);
}
