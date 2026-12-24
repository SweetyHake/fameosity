import { MODULE_ID } from '../constants.js';

export const THUMB_SIZE = 160;
const THUMB_QUALITY = 0.82;
const THUMB_MIME = 'image/webp';
const THUMB_MAX_CONCURRENCY = 4;
export const THUMB_SETTING_KEY = 'thumbnailMap';
const THUMB_DIR_NAME = 'fameosity-thumbs';
const DEFAULT_FALLBACK = 'icons/svg/mystery-man.svg';
const DB_NAME = `${MODULE_ID}-thumbs`;
const DB_VERSION = 1;
const STORE_NAME = 'thumbs';
const SERVER_MAP_SAVE_DEBOUNCE_MS = 1500;

export const TRANSPARENT_PIXEL =
  'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

// In-memory resolved URLs for the current client session (origin -> blob:/serverPath/origin)
const ramCache = new Map<string, string>();
const inFlight = new Map<string, Promise<string>>();

// Concurrency queue for decoding/resizing
type QueueTask = () => void;
const taskQueue: QueueTask[] = [];
let activeTasks = 0;

// Server thumbnail map (persisted as hidden world setting so all players share generated thumbnails)
let serverMapCache: Record<string, string> | null = null;
let serverUploadDisabled = false;
let dirEnsurePromise: Promise<string | null> | null = null;
const existingServerFiles = new Set<string>();
const uploadingOrigins = new Set<string>();
const pendingServerUpdates = new Map<string, string>();
const pendingServerDeletes = new Set<string>();
let saveMapTimer: ReturnType<typeof setTimeout> | null = null;

// DOM observers & error-handler tracking
const containerObservers = new WeakMap<HTMLElement, IntersectionObserver>();
const errorBoundRoots = new WeakSet<HTMLElement>();

// IndexedDB client-side cache
let idbPromise: Promise<IDBDatabase | null> | null = null;

function openThumbDB(): Promise<IDBDatabase | null> {
  if (idbPromise) return idbPromise;
  if (typeof indexedDB === 'undefined') {
    idbPromise = Promise.resolve(null);
    return idbPromise;
  }
  idbPromise = new Promise<IDBDatabase | null>(resolve => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => {
          db.close();
          idbPromise = null;
        };
        db.onclose = () => {
          idbPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return idbPromise;
}

async function idbGet(key: string): Promise<Blob | null> {
  const db = await openThumbDB();
  if (!db) return null;
  return new Promise<Blob | null>(resolve => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(key);
      req.onsuccess = () => resolve(req.result instanceof Blob ? req.result : null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbSet(key: string, blob: Blob): Promise<void> {
  const db = await openThumbDB();
  if (!db) return;
  await new Promise<void>(resolve => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(blob, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

function escapeAttr(value: string): string {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

function hash64(input: string): string {
  // Two independent 32-bit FNV-1a passes with distinct seeds for a compact 16-char hex filename
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b1;
  for (let i = 0; i < input.length; i++) {
    const c = input.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0');
}

function thumbFileName(origin: string): string {
  return `t_${hash64(origin)}_${THUMB_SIZE}.webp`;
}

function idbKey(origin: string): string {
  return `${THUMB_SIZE}|${origin}`;
}

export function isPassthroughSrc(src: string): boolean {
  if (!src) return true;
  if (src.startsWith('data:') || src.startsWith('blob:')) return true;
  if (/\.svg(?:[?#]|$)/i.test(src)) return true;
  if (src.includes(`/${THUMB_DIR_NAME}/t_`)) return true;
  return false;
}

function normalizeOrigin(src: string | null | undefined, fallback = DEFAULT_FALLBACK): string {
  const trimmed = typeof src === 'string' ? src.trim() : '';
  return trimmed || fallback;
}

function getServerMap(): Record<string, string> {
  if (serverMapCache) return serverMapCache;
  try {
    const raw = game.settings?.get(MODULE_ID, THUMB_SETTING_KEY as never) as Record<string, string> | undefined;
    serverMapCache = raw && typeof raw === 'object' ? { ...raw } : {};
  } catch {
    return {};
  }
  return serverMapCache;
}

export function invalidateThumbnailMapCache(): void {
  serverMapCache = null;
}

interface ThumbSyncResult {
  src: string;
  origin: string;
  ready: boolean;
  passthrough: boolean;
}

/**
 * Synchronously resolves a cached thumbnail (RAM or world server map) without
 * triggering network requests for full-resolution originals.
 */
export function getCachedThumbSync(src: string | null | undefined, fallback = DEFAULT_FALLBACK): ThumbSyncResult {
  const origin = normalizeOrigin(src, fallback);
  if (isPassthroughSrc(origin)) {
    return { src: origin, origin, ready: true, passthrough: true };
  }

  const cached = ramCache.get(origin);
  if (cached) {
    return { src: cached, origin, ready: true, passthrough: cached === origin };
  }

  const serverPath = getServerMap()[origin];
  if (serverPath && !pendingServerDeletes.has(origin)) {
    return { src: serverPath, origin, ready: true, passthrough: false };
  }

  return { src: TRANSPARENT_PIXEL, origin, ready: false, passthrough: false };
}

/**
 * Produces HTML attributes for an `<img>` tag so full-resolution icons are never
 * bound directly as `src` while awaiting thumbnail generation.
 */
export function thumbImgAttrs(src: string | null | undefined, fallback = DEFAULT_FALLBACK): string {
  const resolved = getCachedThumbSync(src, fallback);
  if (resolved.ready) {
    if (resolved.passthrough) {
      return `src="${escapeAttr(resolved.origin)}" loading="lazy" decoding="async"`;
    }
    return `src="${escapeAttr(resolved.src)}" data-thumb-origin="${escapeAttr(resolved.origin)}" loading="lazy" decoding="async"`;
  }
  return `src="${TRANSPARENT_PIXEL}" data-thumb-src="${escapeAttr(resolved.origin)}" decoding="async"`;
}

function runQueued<T>(fn: () => Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const run = () => {
      activeTasks++;
      fn().then(resolve, reject).finally(() => {
        activeTasks--;
        const next = taskQueue.shift();
        if (next) next();
      });
    };
    if (activeTasks < THUMB_MAX_CONCURRENCY) {
      run();
    } else {
      taskQueue.push(run);
    }
  });
}

function drawCroppedToCanvas(source: CanvasImageSource, width: number, height: number): Promise<Blob | null> {
  const crop = Math.min(width, height);
  const outSize = Math.min(THUMB_SIZE, crop);
  const sx = Math.floor((width - crop) / 2);
  // Match CSS `object-fit: cover; object-position: top center` used across all Fameosity avatars
  const sy = 0;

  if (typeof OffscreenCanvas !== 'undefined') {
    const canvas = new OffscreenCanvas(outSize, outSize);
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.clearRect(0, 0, outSize, outSize);
      ctx.drawImage(source, sx, sy, crop, crop, 0, 0, outSize, outSize);
      return canvas.convertToBlob({ type: THUMB_MIME, quality: THUMB_QUALITY });
    }
  }

  if (typeof document !== 'undefined') {
    const canvas = document.createElement('canvas');
    canvas.width = outSize;
    canvas.height = outSize;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.clearRect(0, 0, outSize, outSize);
      ctx.drawImage(source, sx, sy, crop, crop, 0, 0, outSize, outSize);
      return new Promise<Blob | null>(resolve => {
        canvas.toBlob(blob => {
          canvas.width = 1;
          canvas.height = 1;
          resolve(blob);
        }, THUMB_MIME, THUMB_QUALITY);
      });
    }
  }

  return Promise.resolve(null);
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Failed to load image: ${src}`));
    img.src = src;
  });
}

async function generateThumbnailBlob(origin: string): Promise<Blob | 'passthrough'> {
  // Primary path: fetch + createImageBitmap keeps decoding off the main thread
  if (typeof fetch === 'function' && typeof createImageBitmap === 'function') {
    try {
      const response = await fetch(origin, { credentials: 'same-origin' });
      if (response.ok) {
        const sourceBlob = await response.blob();
        if (sourceBlob.type) {
          if (sourceBlob.type.includes('svg') || !sourceBlob.type.startsWith('image/')) {
            return 'passthrough';
          }
        }
        const bitmap = await createImageBitmap(sourceBlob);
        try {
          if (bitmap.width <= THUMB_SIZE && bitmap.height <= THUMB_SIZE) {
            return 'passthrough';
          }
          const thumbBlob = await drawCroppedToCanvas(bitmap, bitmap.width, bitmap.height);
          if (thumbBlob) return thumbBlob;
        } finally {
          bitmap.close();
        }
      }
    } catch {
      // Fall through to HTMLImageElement path (e.g. CORS-enabled CDN or non-fetchable URL)
    }
  }

  // Fallback path: HTMLImageElement with anonymous CORS
  if (typeof Image !== 'undefined') {
    try {
      const img = await loadImageElement(origin);
      const w = img.naturalWidth;
      const h = img.naturalHeight;
      if (!w || !h) return 'passthrough';
      if (w <= THUMB_SIZE && h <= THUMB_SIZE) return 'passthrough';
      const thumbBlob = await drawCroppedToCanvas(img, w, h);
      if (thumbBlob) return thumbBlob;
    } catch {
      return 'passthrough';
    }
  }

  return 'passthrough';
}

interface FilePickerStatic {
  browse(source: string, target: string, options?: Record<string, unknown>): Promise<{ files?: string[] }>;
  createDirectory(source: string, target: string, options?: Record<string, unknown>): Promise<unknown>;
  upload(source: string, path: string, file: File, body?: Record<string, unknown>, options?: { notify?: boolean }): Promise<{ path?: string } | false | null | undefined>;
}

function getFilePickerImpl(): FilePickerStatic | null {
  const apps = foundry?.applications?.apps as { FilePicker?: { implementation?: FilePickerStatic } & FilePickerStatic } | undefined;
  const fp = apps?.FilePicker?.implementation ?? apps?.FilePicker;
  if (fp && typeof fp.upload === 'function' && typeof fp.browse === 'function') return fp;
  return null;
}

function canUploadToServer(): boolean {
  if (serverUploadDisabled) return false;
  if (!game?.user?.isGM) return false;
  if (typeof game.user.can === 'function' && !game.user.can('FILES_UPLOAD')) return false;
  if (!game?.world?.id) return false;
  return Boolean(getFilePickerImpl());
}

function getThumbsDir(): string {
  return `worlds/${game.world.id}/${THUMB_DIR_NAME}`;
}

async function ensureServerDir(): Promise<string | null> {
  if (!canUploadToServer()) return null;
  if (dirEnsurePromise) return dirEnsurePromise;

  const dir = getThumbsDir();
  const fp = getFilePickerImpl()!;

  dirEnsurePromise = (async () => {
    try {
      const listing = await fp.browse('data', dir);
      for (const f of listing?.files || []) {
        existingServerFiles.add(f);
      }
      return dir;
    } catch {
      try {
        await fp.createDirectory('data', dir);
        return dir;
      } catch (err) {
        serverUploadDisabled = true;
        console.warn(`${MODULE_ID} | Could not create thumbnail directory "${dir}", using local cache only:`, err);
        return null;
      }
    }
  })();

  return dirEnsurePromise;
}

function scheduleServerMapFlush(): void {
  if (!game?.user?.isGM) return;
  if (saveMapTimer) clearTimeout(saveMapTimer);
  saveMapTimer = setTimeout(() => {
    saveMapTimer = null;
    void flushServerMapUpdates();
  }, SERVER_MAP_SAVE_DEBOUNCE_MS);
}

async function flushServerMapUpdates(): Promise<void> {
  if (!game?.user?.isGM) return;
  if (pendingServerUpdates.size === 0 && pendingServerDeletes.size === 0) return;

  const current = { ...getServerMap() };
  let changed = false;

  for (const key of pendingServerDeletes) {
    if (key in current) {
      delete current[key];
      changed = true;
    }
  }
  pendingServerDeletes.clear();

  for (const [origin, path] of pendingServerUpdates) {
    if (current[origin] !== path) {
      current[origin] = path;
      changed = true;
    }
  }
  pendingServerUpdates.clear();

  if (!changed) return;

  serverMapCache = current;
  try {
    await game.settings.set(MODULE_ID, THUMB_SETTING_KEY as never, current as never);
  } catch (err) {
    console.warn(`${MODULE_ID} | Failed to persist thumbnail map:`, err);
  }
}

function scheduleServerUpload(origin: string, blob: Blob): void {
  if (!canUploadToServer()) return;
  if (uploadingOrigins.has(origin)) return;
  if (getServerMap()[origin] && !pendingServerDeletes.has(origin)) return;

  uploadingOrigins.add(origin);
  void (async () => {
    try {
      const dir = await ensureServerDir();
      if (!dir || serverUploadDisabled) return;

      const fileName = thumbFileName(origin);
      const expectedPath = `${dir}/${fileName}`;

      if (existingServerFiles.has(expectedPath)) {
        pendingServerDeletes.delete(origin);
        pendingServerUpdates.set(origin, expectedPath);
        scheduleServerMapFlush();
        return;
      }

      const fp = getFilePickerImpl();
      if (!fp) return;
      const file = new File([blob], fileName, { type: THUMB_MIME });
      const res = await fp.upload('data', dir, file, {}, { notify: false });
      const uploadedPath = (res && typeof res === 'object' && res.path) ? res.path : expectedPath;

      existingServerFiles.add(uploadedPath);
      pendingServerDeletes.delete(origin);
      pendingServerUpdates.set(origin, uploadedPath);
      scheduleServerMapFlush();
    } catch (err) {
      serverUploadDisabled = true;
      console.warn(`${MODULE_ID} | Server thumbnail upload disabled for this session:`, err);
    } finally {
      uploadingOrigins.delete(origin);
    }
  })();
}

/**
 * Resolves a thumbnail URL for `src` using RAM -> server map -> IndexedDB -> on-the-fly resize.
 */
export function resolveThumbnail(
  src: string | null | undefined,
  options: { fallback?: string; skipServer?: boolean } = {}
): Promise<string> {
  const origin = normalizeOrigin(src, options.fallback ?? DEFAULT_FALLBACK);
  if (isPassthroughSrc(origin)) return Promise.resolve(origin);

  if (!options.skipServer) {
    const cached = ramCache.get(origin);
    if (cached) return Promise.resolve(cached);

    const serverPath = getServerMap()[origin];
    if (serverPath && !pendingServerDeletes.has(origin)) {
      return Promise.resolve(serverPath);
    }
  }

  const inflightKey = options.skipServer ? `rebuild:${origin}` : origin;
  const existing = inFlight.get(inflightKey);
  if (existing) return existing;

  const promise = runQueued(async () => {
    try {
      const key = idbKey(origin);
      const stored = await idbGet(key);
      if (stored) {
        const blobUrl = URL.createObjectURL(stored);
        ramCache.set(origin, blobUrl);
        if (!options.skipServer || canUploadToServer()) {
          scheduleServerUpload(origin, stored);
        }
        return blobUrl;
      }

      const generated = await generateThumbnailBlob(origin);
      if (generated === 'passthrough') {
        ramCache.set(origin, origin);
        return origin;
      }

      void idbSet(key, generated);
      const blobUrl = URL.createObjectURL(generated);
      ramCache.set(origin, blobUrl);
      scheduleServerUpload(origin, generated);
      return blobUrl;
    } catch {
      ramCache.set(origin, origin);
      return origin;
    }
  }).finally(() => {
    inFlight.delete(inflightKey);
  });

  inFlight.set(inflightKey, promise);
  return promise;
}

function bindErrorFallback(root: HTMLElement): void {
  if (errorBoundRoots.has(root)) return;
  errorBoundRoots.add(root);

  root.addEventListener('error', event => {
    const target = event.target;
    if (!(target instanceof HTMLImageElement)) return;
    const origin = target.dataset.thumbOrigin;
    if (!origin || target.dataset.thumbFallback === '1') return;

    target.dataset.thumbFallback = '1';
    const prevCached = ramCache.get(origin);
    if (prevCached?.startsWith('blob:')) {
      try { URL.revokeObjectURL(prevCached); } catch {}
    }
    ramCache.delete(origin);

    const serverPath = getServerMap()[origin];
    if (serverPath && target.getAttribute('src') === serverPath) {
      existingServerFiles.delete(serverPath);
      if (game?.user?.isGM) {
        pendingServerDeletes.add(origin);
        scheduleServerMapFlush();
      }
      void resolveThumbnail(origin, { skipServer: true }).then(url => {
        if (!target.isConnected) return;
        target.src = url;
      });
      return;
    }

    target.src = origin;
  }, true);
}

export function disconnectThumbnails(root: HTMLElement | null | undefined): void {
  if (!root) return;
  const prevObserver = containerObservers.get(root);
  if (prevObserver) {
    prevObserver.disconnect();
    containerObservers.delete(root);
  }
}

/**
 * Hydrates pending `img[data-thumb-src]` elements inside `root` lazily via
 * IntersectionObserver (or immediately when `eager: true`) and wires error
 * recovery if a server-hosted thumbnail file goes missing.
 */
export function hydrateThumbnails(root: HTMLElement | null | undefined, options: { eager?: boolean } = {}): void {
  if (!root) return;
  bindErrorFallback(root);
  disconnectThumbnails(root);

  const pending = Array.from(root.querySelectorAll<HTMLImageElement>('img[data-thumb-src]'));
  if (!pending.length) return;

  const hydrateImg = (img: HTMLImageElement) => {
    const origin = img.dataset.thumbSrc;
    if (!origin) return;
    delete img.dataset.thumbSrc;
    img.dataset.thumbOrigin = origin;

    // Fast path: another element in this render already resolved it
    const sync = getCachedThumbSync(origin);
    if (sync.ready) {
      img.src = sync.src;
      return;
    }

    img.classList.add('fame-thumb-loading');
    void resolveThumbnail(origin).then(url => {
      if (!img.isConnected) return;
      img.src = url;
      img.classList.remove('fame-thumb-loading');
    });
  };

  if (options.eager || typeof IntersectionObserver === 'undefined') {
    for (const img of pending) hydrateImg(img);
    return;
  }

  let remaining = pending.length;
  const observer = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      const img = entry.target as HTMLImageElement;
      observer.unobserve(img);
      remaining--;
      hydrateImg(img);
    }
    if (remaining <= 0) {
      observer.disconnect();
      containerObservers.delete(root);
    }
  }, { rootMargin: '200px' });

  containerObservers.set(root, observer);
  for (const img of pending) observer.observe(img);
}
