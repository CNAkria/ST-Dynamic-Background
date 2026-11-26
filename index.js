// Universal Media Background (st-universal-media-background)
// Supports all image, GIF, APNG, WebP, AVIF, BMP, ICO, SVG, TIFF, and video (MP4, WebM, MOV, MKV, OGV, AVI, etc.) backgrounds
// without slow WebP transcoding, using IndexedDB Blob storage + optional SillyTavern /user/files sync + Antigravity bridge.

const MODULE_NAME = 'st_universal_media_background';
const ROOT_ID = 'st-umb-root';
const CHAT_META_KEY = 'st_umb_binding';
const BRIDGE_SYNC_URL = '/user/files/umb_bridge_sync.json';

const VIDEO_EXTS = new Set([
  'mp4', 'm4v', 'webm', 'ogv', 'ogg', 'mov', 'qt', 'mkv', 'avi', '3gp', '3g2', 'ts', 'm2ts', 'mts', 'flv', 'wmv',
]);

const IMAGE_EXTS = new Set([
  'png', 'apng', 'jpg', 'jpeg', 'jfif', 'pjpeg', 'pjp', 'gif', 'webp', 'avif', 'avifs',
  'bmp', 'dib', 'ico', 'cur', 'svg', 'svgz', 'tif', 'tiff', 'heic', 'heif', 'jxl',
]);

const DEFAULT_VISUALS = Object.freeze({
  opacity: 1.0,
  blurPx: 0,
  dimOverlay: 0.18,
  brightness: 100,
  contrast: 100,
  saturate: 100,
  fit: 'cover',
  posX: 50,
  posY: 50,
  playbackRate: 1.0,
  muted: true,
  volume: 0.5,
  pauseOnBlur: true,
  chatGlass: false,
  chatAlpha: 0.55,
});

const DEFAULT_SETTINGS = Object.freeze({
  version: 1,
  enabled: true,
  activeItemId: '',
  uploadToServer: false,
  autoAgySync: true,
  lastAgyBridgeRev: 0,
  visuals: { ...DEFAULT_VISUALS },
  items: [], // [{ id, name, mediaType: 'image'|'video', subType, mimeType, ext, storage: 'idb'|'url'|'server', url, blobKey, addedAt }]
  charBindings: {}, // { [avatarKey]: itemId }
});

const SLIDER_SPECS = [
  { key: 'opacity', label: '媒体不透明度', min: 0.05, max: 1.0, step: 0.01, fmt: (v) => `${Math.round(v * 100)}%` },
  { key: 'blurPx', label: '高斯模糊', min: 0, max: 32, step: 1, fmt: (v) => `${Math.round(v)} px` },
  { key: 'dimOverlay', label: '暗化护眼遮罩', min: 0, max: 0.85, step: 0.01, fmt: (v) => `${Math.round(v * 100)}%` },
  { key: 'chatAlpha', label: '聊天框底色浓度', min: 0.05, max: 0.95, step: 0.01, fmt: (v) => `${Math.round(v * 100)}%` },
  { key: 'brightness', label: '亮度', min: 40, max: 160, step: 1, fmt: (v) => `${Math.round(v)}%` },
  { key: 'contrast', label: '对比度', min: 40, max: 160, step: 1, fmt: (v) => `${Math.round(v)}%` },
  { key: 'saturate', label: '饱和度', min: 0, max: 200, step: 1, fmt: (v) => `${Math.round(v)}%` },
  { key: 'posX', label: '水平焦点 X', min: 0, max: 100, step: 1, fmt: (v) => `${Math.round(v)}%` },
  { key: 'posY', label: '垂直焦点 Y', min: 0, max: 100, step: 1, fmt: (v) => `${Math.round(v)}%` },
  { key: 'playbackRate', label: '视频倍速', min: 0.25, max: 2.0, step: 0.05, fmt: (v) => `${Number(v).toFixed(2)}x` },
  { key: 'volume', label: '视频音量', min: 0, max: 1.0, step: 0.05, fmt: (v) => `${Math.round(v * 100)}%` },
];

let blobStore = null;
let mounted = false;
let slashRegistered = false;
let rootEl = null;
let dimEl = null;
let mediaEl = null;
let mediaTag = '';
let activeObjectUrl = '';
let activeResolvedKey = '';
let winBlurred = false;
let renderToken = 0;

function getCtx() {
  return globalThis.SillyTavern?.getContext?.() || null;
}

function getBlobStore() {
  if (blobStore) return blobStore;
  const lf = globalThis.SillyTavern?.libs?.localforage;
  if (lf && typeof lf.createInstance === 'function') {
    blobStore = lf.createInstance({ name: 'ST_UMB_MediaStore' });
  }
  return blobStore;
}

function clamp(v, min, max, fb) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fb;
}

function getSettings() {
  const ctx = getCtx();
  if (!ctx) return structuredClone(DEFAULT_SETTINGS);
  const { extensionSettings } = ctx;
  if (!extensionSettings[MODULE_NAME] || typeof extensionSettings[MODULE_NAME] !== 'object') {
    extensionSettings[MODULE_NAME] = structuredClone(DEFAULT_SETTINGS);
  }
  const s = extensionSettings[MODULE_NAME];
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) {
    if (!Object.hasOwn(s, k)) s[k] = structuredClone(v);
  }
  if (!s.visuals || typeof s.visuals !== 'object') {
    s.visuals = { ...DEFAULT_VISUALS };
  } else {
    for (const [vk, vv] of Object.entries(DEFAULT_VISUALS)) {
      if (!Object.hasOwn(s.visuals, vk)) s.visuals[vk] = vv;
    }
  }
  if (!Array.isArray(s.items)) s.items = [];
  if (!s.charBindings || typeof s.charBindings !== 'object') s.charBindings = {};
  return s;
}

function saveSettings() {
  const ctx = getCtx();
  ctx?.saveSettingsDebounced?.();
}

function setStatus(msg) {
  const el = document.getElementById('st_umb_status');
  if (el) el.textContent = msg;
}

function extractExt(nameOrUrl) {
  try {
    const clean = String(nameOrUrl || '').split('?')[0].split('#')[0];
    const dot = clean.lastIndexOf('.');
    if (dot < 0) return '';
    return clean.slice(dot + 1).toLowerCase().trim();
  } catch {
    return '';
  }
}

async function detectFileMediaKind(file, forcedKind = 'auto') {
  const ext = extractExt(file.name);
  const mime = String(file.type || '').toLowerCase();

  if (forcedKind === 'video') {
    return { mediaType: 'video', subType: 'video', mimeType: mime.startsWith('video/') ? mime : 'video/mp4', ext };
  }
  if (forcedKind === 'image') {
    return {
      mediaType: 'image',
      subType: ext === 'gif' ? 'gif' : 'image',
      mimeType: mime.startsWith('image/') ? mime : ext === 'gif' ? 'image/gif' : 'image/png',
      ext,
    };
  }

  if (mime.startsWith('video/') || VIDEO_EXTS.has(ext)) {
    return { mediaType: 'video', subType: 'video', mimeType: mime || `video/${ext === 'mov' ? 'quicktime' : ext === 'mkv' ? 'x-matroska' : ext === 'ogv' ? 'ogg' : ext || 'mp4'}`, ext };
  }
  if (mime.startsWith('image/') || IMAGE_EXTS.has(ext)) {
    return {
      mediaType: 'image',
      subType: ext === 'gif' || mime === 'image/gif' ? 'gif' : ext === 'apng' ? 'apng' : 'image',
      mimeType: mime || (ext === 'svg' ? 'image/svg+xml' : `image/${ext === 'jpg' ? 'jpeg' : ext || 'png'}`),
      ext,
    };
  }

  // Magic-byte sniff for unknown or custom extensions
  try {
    const buf = new Uint8Array(await file.slice(0, 64).arrayBuffer());
    if (buf.length >= 4 && buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) {
      return { mediaType: 'video', subType: 'video', mimeType: 'video/webm', ext: ext || 'webm' };
    }
    if (buf.length >= 12 && buf[4] === 0x66 && buf[5] === 0x74 && buf[6] === 0x79 && buf[7] === 0x70) {
      const brand = String.fromCharCode(buf[8], buf[9], buf[10], buf[11]).trim().toLowerCase();
      if (brand === 'avif' || brand === 'avis') {
        return { mediaType: 'image', subType: 'image', mimeType: 'image/avif', ext: ext || 'avif' };
      }
      return { mediaType: 'video', subType: 'video', mimeType: 'video/mp4', ext: ext || 'mp4' };
    }
    if (buf.length >= 4 && String.fromCharCode(buf[0], buf[1], buf[2], buf[3]) === 'OggS') {
      return { mediaType: 'video', subType: 'video', mimeType: 'video/ogg', ext: ext || 'ogv' };
    }
  } catch {}

  return { mediaType: 'image', subType: 'image', mimeType: mime || 'application/octet-stream', ext };
}

function detectUrlMediaKind(url, forcedKind = 'auto') {
  const ext = extractExt(url);
  if (forcedKind === 'video' || (forcedKind === 'auto' && VIDEO_EXTS.has(ext))) {
    return { mediaType: 'video', subType: 'video', ext };
  }
  if (/^data:video\//i.test(url)) {
    return { mediaType: 'video', subType: 'video', ext: 'mp4' };
  }
  return { mediaType: 'image', subType: ext === 'gif' ? 'gif' : 'image', ext };
}

function getCurrentCharacterKey() {
  const ctx = getCtx();
  if (!ctx) return '';
  if (ctx.groupId) return `group:${ctx.groupId}`;
  if (ctx.characterId !== undefined && ctx.characters?.[ctx.characterId]) {
    const ch = ctx.characters[ctx.characterId];
    return ch.avatar || ch.name || '';
  }
  return '';
}

function resolveEffectiveItemId() {
  const s = getSettings();
  const ctx = getCtx();
  const chatBound = ctx?.chatMetadata?.[CHAT_META_KEY];
  if (chatBound && s.items.some((x) => x.id === chatBound)) {
    return { itemId: chatBound, scope: 'chat' };
  }
  const charKey = getCurrentCharacterKey();
  const charBound = charKey ? s.charBindings?.[charKey] : '';
  if (charBound && s.items.some((x) => x.id === charBound)) {
    return { itemId: charBound, scope: 'character', charKey };
  }
  return { itemId: s.activeItemId || '', scope: 'global' };
}

function revokeActiveUrl() {
  if (!activeObjectUrl) return;
  const old = activeObjectUrl;
  activeObjectUrl = '';
  try { URL.revokeObjectURL(old); } catch {}
}

function releaseVideo(el) {
  if (!el) return;
  try { el.pause(); } catch {}
  try { el.removeAttribute('src'); } catch {}
  try { el.src = ''; } catch {}
  try { el.load(); } catch {}
}

function unmountMedia() {
  if (mediaEl) {
    if (mediaTag === 'VIDEO') releaseVideo(mediaEl);
    try { mediaEl.remove(); } catch {}
  }
  mediaEl = null;
  mediaTag = '';
  activeResolvedKey = '';
  revokeActiveUrl();
}

function unmountRoot() {
  unmountMedia();
  if (rootEl) {
    try { rootEl.remove(); } catch {}
  }
  rootEl = null;
  dimEl = null;
  document.body?.removeAttribute('data-st-umb-active');
  document.body?.removeAttribute('data-st-umb-glass');
}

function ensureRoot() {
  if (!document.body) return null;
  if (rootEl && rootEl.parentElement === document.body) return rootEl;
  document.getElementById(ROOT_ID)?.remove();
  const el = document.createElement('div');
  el.id = ROOT_ID;
  el.setAttribute('aria-hidden', 'true');
  const dim = document.createElement('div');
  dim.className = 'st-umb-dim';
  el.appendChild(dim);
  const bg1 = document.getElementById('bg1');
  if (bg1 && bg1.parentElement === document.body) {
    bg1.insertAdjacentElement('afterend', el);
  } else if (document.body.firstChild) {
    document.body.insertBefore(el, document.body.firstChild);
  } else {
    document.body.appendChild(el);
  }
  rootEl = el;
  dimEl = dim;
  return rootEl;
}

function applyVisualCssVars() {
  const s = getSettings();
  const v = s.visuals || DEFAULT_VISUALS;
  const html = document.documentElement;
  if (!html) return;

  const opacity = clamp(v.opacity, 0.05, 1.0, 1.0);
  const blurPx = clamp(v.blurPx, 0, 32, 0);
  const dim = clamp(v.dimOverlay, 0, 0.85, 0.18);
  const br = clamp(v.brightness, 40, 160, 100);
  const ct = clamp(v.contrast, 40, 160, 100);
  const sat = clamp(v.saturate, 0, 200, 100);
  const fit = ['cover', 'contain', 'fill', 'none'].includes(v.fit) ? v.fit : 'cover';
  const posX = clamp(v.posX, 0, 100, 50);
  const posY = clamp(v.posY, 0, 100, 50);
  const chatAlpha = clamp(v.chatAlpha, 0.05, 0.95, 0.55);
  const pad = blurPx > 0 ? Math.min(72, Math.ceil(blurPx * 2)) : 0;

  const filters = [];
  if (blurPx > 0) filters.push(`blur(${blurPx}px)`);
  if (br !== 100) filters.push(`brightness(${br}%)`);
  if (ct !== 100) filters.push(`contrast(${ct}%)`);
  if (sat !== 100) filters.push(`saturate(${sat}%)`);

  html.style.setProperty('--st-umb-opacity', String(opacity));
  html.style.setProperty('--st-umb-blur-pad', `${pad}px`);
  html.style.setProperty('--st-umb-dim', String(dim));
  html.style.setProperty('--st-umb-filter', filters.length ? filters.join(' ') : 'none');
  html.style.setProperty('--st-umb-fit', fit);
  html.style.setProperty('--st-umb-pos', `${posX}% ${posY}%`);
  html.style.setProperty('--st-umb-chat-alpha', String(chatAlpha));

  if (document.body) {
    if (s.enabled && v.chatGlass) document.body.setAttribute('data-st-umb-glass', '1');
    else document.body.removeAttribute('data-st-umb-glass');
  }

  if (mediaEl && mediaTag === 'VIDEO') {
    try {
      mediaEl.playbackRate = clamp(v.playbackRate, 0.25, 2.0, 1.0);
      mediaEl.muted = Boolean(v.muted);
      mediaEl.volume = clamp(v.volume, 0, 1.0, 0.5);
    } catch {}
  }
}

function syncVideoPlayback() {
  if (!mediaEl || mediaTag !== 'VIDEO') return;
  const s = getSettings();
  const shouldPause =
    !s.enabled ||
    document.hidden === true ||
    (s.visuals?.pauseOnBlur !== false && winBlurred);
  if (shouldPause) {
    try { mediaEl.pause(); } catch {}
  } else {
    try {
      const p = mediaEl.play();
      if (p && typeof p.catch === 'function') p.catch(() => {});
    } catch {}
  }
}

async function resolveItemPlaybackUrl(item) {
  if (!item) return null;
  if (item.blobKey) {
    const store = getBlobStore();
    if (store) {
      const blob = await store.getItem(item.blobKey);
      if (blob instanceof Blob) {
        return { src: URL.createObjectURL(blob), isObjectUrl: true };
      }
    }
  }
  if (item.url) {
    return { src: item.url, isObjectUrl: false };
  }
  return null;
}

async function renderActiveBackground() {
  const myToken = ++renderToken;
  const s = getSettings();
  const { itemId, scope } = resolveEffectiveItemId();
  updateScopeInfoUi(scope);

  if (!mounted || !s.enabled || !itemId) {
    unmountRoot();
    highlightGallerySelection(itemId);
    return;
  }

  const item = s.items.find((x) => x.id === itemId);
  if (!item) {
    unmountRoot();
    highlightGallerySelection('');
    return;
  }

  const key = `${item.id}:${item.mediaType}:${item.url || ''}:${item.blobKey || ''}`;
  if (mediaEl && activeResolvedKey === key) {
    document.body?.setAttribute('data-st-umb-active', '1');
    applyVisualCssVars();
    syncVideoPlayback();
    highlightGallerySelection(item.id);
    return;
  }

  const resolved = await resolveItemPlaybackUrl(item);
  if (myToken !== renderToken) {
    if (resolved?.isObjectUrl) URL.revokeObjectURL(resolved.src);
    return;
  }
  if (!resolved || !resolved.src) {
    unmountRoot();
    setStatus(`媒体资源不可读: ${item.name}`);
    return;
  }

  const layer = ensureRoot();
  if (!layer) return;

  unmountMedia();
  if (resolved.isObjectUrl) activeObjectUrl = resolved.src;

  const wantTag = item.mediaType === 'video' ? 'VIDEO' : 'IMG';
  const el = document.createElement(wantTag.toLowerCase());
  el.className = 'st-umb-media';
  el.setAttribute('aria-hidden', 'true');
  el.setAttribute('draggable', 'false');

  if (wantTag === 'VIDEO') {
    el.loop = true;
    el.playsInline = true;
    el.muted = Boolean(s.visuals.muted);
    el.volume = clamp(s.visuals.volume, 0, 1.0, 0.5);
    el.playbackRate = clamp(s.visuals.playbackRate, 0.25, 2.0, 1.0);
    el.setAttribute('playsinline', '');
    el.setAttribute('loop', '');
    if (s.visuals.muted) el.setAttribute('muted', '');
    el.setAttribute('preload', 'auto');
    el.src = resolved.src;
  } else {
    el.setAttribute('alt', '');
    el.setAttribute('decoding', 'async');
    // Automatic fallback: if an unknown URL turns out to be a video stream, retry as <video>
    el.addEventListener('error', () => {
      if (el !== mediaEl || item.autoRetriedVideo) return;
      item.autoRetriedVideo = true;
      item.mediaType = 'video';
      saveSettings();
      activeResolvedKey = '';
      void renderActiveBackground();
    });
    el.src = resolved.src;
  }

  if (dimEl) layer.insertBefore(el, dimEl);
  else layer.appendChild(el);
  mediaEl = el;
  mediaTag = wantTag;
  activeResolvedKey = key;

  document.body?.setAttribute('data-st-umb-active', '1');
  applyVisualCssVars();
  syncVideoPlayback();
  highlightGallerySelection(item.id);
  renderGallery();
}

async function getStRequestHeaders() {
  const ctx = getCtx();
  if (typeof ctx?.getRequestHeaders === 'function') {
    return ctx.getRequestHeaders();
  }
  try {
    const r = await fetch('/csrf-token');
    if (r.ok) {
      const { token } = await r.json();
      return { 'Content-Type': 'application/json', 'X-CSRF-Token': token };
    }
  } catch {}
  return { 'Content-Type': 'application/json' };
}

async function tryUploadSmallFileToServer(file, safeExt) {
  if (file.size > 45 * 1024 * 1024) return '';
  try {
    const buf = await file.arrayBuffer();
    const bytes = new Uint8Array(buf);
    let binary = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
    }
    const base64 = btoa(binary);
    const safeName = `umb_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.${safeExt || 'bin'}`;
    const headers = await getStRequestHeaders();
    const res = await fetch('/api/files/upload', {
      method: 'POST',
      headers,
      body: JSON.stringify({ name: safeName, data: base64 }),
    });
    if (res.ok) {
      const data = await res.json();
      if (data?.path) return data.path.startsWith('/') ? data.path : `/${data.path}`;
    }
  } catch {}
  return '';
}

async function handleFilesSelected(fileList) {
  const files = Array.from(fileList || []).filter((f) => f && f.size > 0);
  if (!files.length) return;
  const s = getSettings();
  const forcedKind = document.getElementById('st_umb_kind_select')?.value || 'auto';
  const store = getBlobStore();
  let lastAdded = null;

  for (const file of files) {
    setStatus(`正在导入: ${file.name} (${(file.size / 1048576).toFixed(2)} MB)...`);
    const kind = await detectFileMediaKind(file, forcedKind);
    const id = `umb_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const blobKey = `blob_${id}`;

    if (store) {
      const typedBlob = new Blob([file], { type: kind.mimeType || file.type || 'application/octet-stream' });
      await store.setItem(blobKey, typedBlob);
    }

    let serverUrl = '';
    if (s.uploadToServer) {
      serverUrl = await tryUploadSmallFileToServer(file, kind.ext || 'bin');
    }

    const item = {
      id,
      name: file.name,
      mediaType: kind.mediaType,
      subType: kind.subType,
      mimeType: kind.mimeType,
      ext: kind.ext || '',
      storage: serverUrl ? 'server+idb' : 'idb',
      url: serverUrl,
      blobKey: store ? blobKey : '',
      addedAt: new Date().toISOString(),
    };
    s.items.unshift(item);
    lastAdded = item;
  }

  if (lastAdded) {
    s.enabled = true;
    s.activeItemId = lastAdded.id;
    saveSettings();
    renderGallery();
    syncControlsFromSettings();
    await renderActiveBackground();
    setStatus(`已导入并启用: ${lastAdded.name}`);
  }
}

async function addUrlBackground(rawUrl, forcedKind = 'auto') {
  const url = String(rawUrl || '').trim();
  if (!url) {
    setStatus('请输入有效的图片、GIF 或视频 URL / 路径。');
    return;
  }
  const s = getSettings();
  const existing = s.items.find((x) => x.url === url && !x.blobKey);
  if (existing) {
    if (forcedKind !== 'auto') existing.mediaType = forcedKind === 'video' ? 'video' : 'image';
    s.enabled = true;
    s.activeItemId = existing.id;
    saveSettings();
    renderGallery();
    syncControlsFromSettings();
    await renderActiveBackground();
    setStatus(`已切换至已有链接: ${existing.name}`);
    return;
  }

  const kind = detectUrlMediaKind(url, forcedKind);
  const rawName = decodeURIComponent(url.split('/').pop()?.split('?')[0] || '外部媒体链接');
  const item = {
    id: `umb_url_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    name: rawName,
    mediaType: kind.mediaType,
    subType: kind.subType,
    mimeType: '',
    ext: kind.ext || '',
    storage: 'url',
    url,
    blobKey: '',
    addedAt: new Date().toISOString(),
  };
  s.items.unshift(item);
  s.enabled = true;
  s.activeItemId = item.id;
  saveSettings();
  renderGallery();
  syncControlsFromSettings();
  await renderActiveBackground();
  setStatus(`已添加并应用: ${item.name}`);
}

async function syncFromAntigravityBridge(silent = false) {
  try {
    const res = await fetch(`${BRIDGE_SYNC_URL}?t=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) {
      if (!silent) setStatus('尚未检测到反重力推送记录（可在反重力工作台点击「同步反重力 + 酒馆」）。');
      return false;
    }
    const data = await res.json();
    if (!data || data.schema !== 'st-umb-bridge-v1') return false;

    const s = getSettings();
    if (silent && Number(data.rev || 0) <= Number(s.lastAgyBridgeRev || 0)) {
      return false;
    }
    s.lastAgyBridgeRev = Number(data.rev || Date.now());

    if (!data.enabled || !data.mediaUrl) {
      s.enabled = false;
      saveSettings();
      syncControlsFromSettings();
      await renderActiveBackground();
      if (!silent) setStatus('已同步反重力清除指令，恢复默认背景。');
      return true;
    }

    if (data.visuals && typeof data.visuals === 'object') {
      for (const [k, v] of Object.entries(data.visuals)) {
        if (Object.hasOwn(DEFAULT_VISUALS, k) && v !== undefined) {
          s.visuals[k] = v;
        }
      }
    }

    let item = s.items.find((x) => x.url === data.mediaUrl);
    if (!item) {
      item = {
        id: `umb_agy_${Date.now()}`,
        name: `[反重力] ${data.originalName || data.mediaUrl.split('/').pop()}`,
        mediaType: data.mediaType === 'video' ? 'video' : 'image',
        subType: data.subType || '',
        mimeType: data.mimeType || '',
        ext: extractExt(data.mediaUrl),
        storage: 'server',
        url: data.mediaUrl,
        blobKey: '',
        addedAt: new Date().toISOString(),
      };
      s.items.unshift(item);
    } else {
      item.mediaType = data.mediaType === 'video' ? 'video' : 'image';
    }

    s.enabled = true;
    s.activeItemId = item.id;
    saveSettings();
    syncControlsFromSettings();
    renderGallery();
    await renderActiveBackground();
    setStatus(`已同步反重力背景: ${item.name}`);
    return true;
  } catch {
    if (!silent) setStatus('读取反重力同步文件失败。');
    return false;
  }
}

function updateScopeInfoUi(scope) {
  const info = document.getElementById('st_umb_scope_info');
  if (!info) return;
  if (scope === 'chat') info.textContent = '当前生效层级：当前聊天专属绑定（优先于角色与全局）';
  else if (scope === 'character') info.textContent = '当前生效层级：当前角色专属绑定（优先于全局）';
  else info.textContent = '当前生效层级：全局默认背景';
}

function highlightGallerySelection(activeId) {
  document.querySelectorAll('#st_umb_gallery .st-umb-item').forEach((node) => {
    node.classList.toggle('is-active', node.getAttribute('data-item-id') === activeId);
  });
}

function renderGallery() {
  const wrap = document.getElementById('st_umb_gallery');
  if (!wrap) return;
  const s = getSettings();
  const { itemId: currentId } = resolveEffectiveItemId();
  wrap.replaceChildren();

  if (!s.items.length) {
    const empty = document.createElement('div');
    empty.style.opacity = '0.72';
    empty.style.fontSize = '0.82rem';
    empty.textContent = '暂无已添加背景。可点击上方虚线框导入本地任意图片/GIF/视频，或粘贴 URL。';
    wrap.appendChild(empty);
    return;
  }

  for (const item of s.items) {
    const card = document.createElement('div');
    card.className = `st-umb-item${item.id === currentId ? ' is-active' : ''}`;
    card.setAttribute('data-item-id', item.id);

    const head = document.createElement('div');
    head.className = 'st-umb-item-head';
    const tag = document.createElement('span');
    tag.className = `st-umb-tag${item.mediaType === 'video' ? ' is-video' : ''}`;
    tag.textContent = item.ext ? `${item.mediaType === 'video' ? 'VID' : 'IMG'} · ${item.ext}` : item.mediaType;

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'menu_button st-umb-mini-btn';
    delBtn.title = '删除此项';
    delBtn.innerHTML = '<i class="fa-solid fa-trash-can"></i>';
    delBtn.addEventListener('click', async (ev) => {
      ev.stopPropagation();
      if (item.blobKey) {
        try { await getBlobStore()?.removeItem(item.blobKey); } catch {}
      }
      s.items = s.items.filter((x) => x.id !== item.id);
      if (s.activeItemId === item.id) s.activeItemId = s.items[0]?.id || '';
      for (const [ck, cid] of Object.entries(s.charBindings)) {
        if (cid === item.id) delete s.charBindings[ck];
      }
      saveSettings();
      renderGallery();
      await renderActiveBackground();
      setStatus(`已删除: ${item.name}`);
    });

    head.appendChild(tag);
    head.appendChild(delBtn);

    const name = document.createElement('div');
    name.className = 'st-umb-item-name';
    name.textContent = item.name;
    name.title = item.name;

    card.appendChild(head);
    card.appendChild(name);
    card.addEventListener('click', async () => {
      s.enabled = true;
      s.activeItemId = item.id;
      saveSettings();
      syncControlsFromSettings();
      await renderActiveBackground();
      setStatus(`已切换背景: ${item.name}`);
    });
    wrap.appendChild(card);
  }
}

function syncControlsFromSettings() {
  const s = getSettings();
  const v = s.visuals || DEFAULT_VISUALS;

  const setChk = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.checked = Boolean(val);
  };
  setChk('st_umb_enabled', s.enabled);
  setChk('st_umb_upload_server', s.uploadToServer);
  setChk('st_umb_auto_agy_sync', s.autoAgySync);
  setChk('st_umb_muted', v.muted);
  setChk('st_umb_pause_blur', v.pauseOnBlur !== false);
  setChk('st_umb_chat_glass', v.chatGlass);

  const fitSel = document.getElementById('st_umb_fit_select');
  if (fitSel) fitSel.value = v.fit || 'cover';

  for (const spec of SLIDER_SPECS) {
    const inp = document.getElementById(`st_umb_sl_${spec.key}`);
    const lbl = document.getElementById(`st_umb_val_${spec.key}`);
    const cur = v[spec.key] ?? DEFAULT_VISUALS[spec.key];
    if (inp) inp.value = String(cur);
    if (lbl) lbl.textContent = spec.fmt(cur);
  }
}

async function mountSettingsUi() {
  if (document.querySelector('.st-umb-extension-drawer')) return;
  const templateUrl = new URL('./settings.html', import.meta.url).href;
  const res = await fetch(templateUrl, { cache: 'no-cache' });
  if (!res.ok) return;
  const html = await res.text();

  const host = document.getElementById('extensions_settings2') || document.getElementById('extensions_settings');
  if (!host) return;
  host.insertAdjacentHTML('beforeend', html);

  const grid = document.getElementById('st_umb_sliders_grid');
  if (grid) {
    for (const spec of SLIDER_SPECS) {
      const wrap = document.createElement('div');
      wrap.className = 'st-umb-slider-item';
      const hd = document.createElement('div');
      hd.className = 'st-umb-slider-hd';
      const title = document.createElement('span');
      title.textContent = spec.label;
      const val = document.createElement('span');
      val.id = `st_umb_val_${spec.key}`;
      val.className = 'st-umb-slider-val';
      hd.appendChild(title);
      hd.appendChild(val);

      const inp = document.createElement('input');
      inp.type = 'range';
      inp.id = `st_umb_sl_${spec.key}`;
      inp.min = String(spec.min);
      inp.max = String(spec.max);
      inp.step = String(spec.step);
      inp.addEventListener('input', () => {
        const s = getSettings();
        const num = Number(inp.value);
        s.visuals[spec.key] = num;
        val.textContent = spec.fmt(num);
        applyVisualCssVars();
      });
      inp.addEventListener('change', () => saveSettings());
      wrap.appendChild(hd);
      wrap.appendChild(inp);
      grid.appendChild(wrap);
    }
  }

  document.getElementById('st_umb_enabled')?.addEventListener('change', async (e) => {
    const s = getSettings();
    s.enabled = e.target.checked;
    saveSettings();
    await renderActiveBackground();
  });

  document.getElementById('st_umb_upload_server')?.addEventListener('change', (e) => {
    getSettings().uploadToServer = e.target.checked;
    saveSettings();
  });

  document.getElementById('st_umb_auto_agy_sync')?.addEventListener('change', (e) => {
    getSettings().autoAgySync = e.target.checked;
    saveSettings();
  });

  document.getElementById('st_umb_fit_select')?.addEventListener('change', (e) => {
    getSettings().visuals.fit = e.target.value;
    applyVisualCssVars();
    saveSettings();
  });

  document.getElementById('st_umb_muted')?.addEventListener('change', (e) => {
    getSettings().visuals.muted = e.target.checked;
    applyVisualCssVars();
    saveSettings();
  });

  document.getElementById('st_umb_pause_blur')?.addEventListener('change', (e) => {
    getSettings().visuals.pauseOnBlur = e.target.checked;
    syncVideoPlayback();
    saveSettings();
  });

  document.getElementById('st_umb_chat_glass')?.addEventListener('change', (e) => {
    getSettings().visuals.chatGlass = e.target.checked;
    applyVisualCssVars();
    saveSettings();
  });

  const dropzone = document.getElementById('st_umb_dropzone');
  const fileInput = document.getElementById('st_umb_file_input');
  dropzone?.addEventListener('click', () => fileInput?.click());
  dropzone?.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropzone.classList.add('dragover');
  });
  dropzone?.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
  dropzone?.addEventListener('drop', (e) => {
    e.preventDefault();
    dropzone.classList.remove('dragover');
    if (e.dataTransfer?.files?.length) void handleFilesSelected(e.dataTransfer.files);
  });
  fileInput?.addEventListener('change', () => {
    if (fileInput.files?.length) void handleFilesSelected(fileInput.files);
    fileInput.value = '';
  });

  document.getElementById('st_umb_add_url_btn')?.addEventListener('click', () => {
    const urlInp = document.getElementById('st_umb_url_input');
    const kindSel = document.getElementById('st_umb_kind_select');
    void addUrlBackground(urlInp?.value || '', kindSel?.value || 'auto');
    if (urlInp) urlInp.value = '';
  });

  document.getElementById('st_umb_sync_agy')?.addEventListener('click', () => {
    void syncFromAntigravityBridge(false);
  });

  document.getElementById('st_umb_clear_active')?.addEventListener('click', async () => {
    const s = getSettings();
    s.enabled = false;
    saveSettings();
    syncControlsFromSettings();
    await renderActiveBackground();
    setStatus('已关闭自定义媒体背景并恢复酒馆原背景。');
  });

  document.getElementById('st_umb_reset_visuals')?.addEventListener('click', () => {
    const s = getSettings();
    s.visuals = { ...DEFAULT_VISUALS };
    saveSettings();
    syncControlsFromSettings();
    applyVisualCssVars();
    setStatus('已重置画面与播放参数。');
  });

  document.getElementById('st_umb_bind_char')?.addEventListener('click', () => {
    const charKey = getCurrentCharacterKey();
    const s = getSettings();
    if (!charKey) { setStatus('请先打开一个角色或群组聊天。'); return; }
    if (!s.activeItemId) { setStatus('请先选择一个媒体背景。'); return; }
    s.charBindings[charKey] = s.activeItemId;
    saveSettings();
    void renderActiveBackground();
    setStatus(`已将当前背景绑定给角色: ${charKey}`);
  });

  document.getElementById('st_umb_unbind_char')?.addEventListener('click', () => {
    const charKey = getCurrentCharacterKey();
    const s = getSettings();
    if (charKey && s.charBindings[charKey]) {
      delete s.charBindings[charKey];
      saveSettings();
      void renderActiveBackground();
      setStatus(`已解除角色背景绑定: ${charKey}`);
    }
  });

  document.getElementById('st_umb_bind_chat')?.addEventListener('click', async () => {
    const ctx = getCtx();
    const s = getSettings();
    if (!ctx?.chatId) { setStatus('请先打开一个具体聊天记录。'); return; }
    if (!s.activeItemId) { setStatus('请先选择一个媒体背景。'); return; }
    ctx.chatMetadata[CHAT_META_KEY] = s.activeItemId;
    await ctx.saveMetadata?.();
    await renderActiveBackground();
    setStatus('已将当前背景锁定到此聊天记录。');
  });

  document.getElementById('st_umb_unbind_chat')?.addEventListener('click', async () => {
    const ctx = getCtx();
    if (ctx?.chatMetadata && CHAT_META_KEY in ctx.chatMetadata) {
      delete ctx.chatMetadata[CHAT_META_KEY];
      await ctx.saveMetadata?.();
      await renderActiveBackground();
      setStatus('已解除当前聊天的专属背景绑定。');
    }
  });

  syncControlsFromSettings();
  renderGallery();
}

function registerSlashCommandsOnce() {
  if (slashRegistered) return;
  const ctx = getCtx();
  const Parser = ctx?.SlashCommandParser;
  const Cmd = ctx?.SlashCommand;
  const Arg = ctx?.SlashCommandArgument;
  const AT = ctx?.ARGUMENT_TYPE;
  if (!Parser?.addCommandObject || !Cmd?.fromProps) return;

  slashRegistered = true;
  try {
    Parser.addCommandObject(
      Cmd.fromProps({
        name: 'umb-url',
        callback: async (_named, unnamed) => {
          const url = String(unnamed || '').trim();
          if (url) await addUrlBackground(url, 'auto');
          return '';
        },
        unnamedArgumentList: Arg && AT
          ? [Arg.fromProps({ description: 'Image, GIF, or video URL', typeList: [AT.STRING], isRequired: true })]
          : [],
        helpString: 'Sets a custom image, GIF, or video URL as the SillyTavern background.',
      })
    );
    Parser.addCommandObject(
      Cmd.fromProps({
        name: 'umb-clear',
        callback: async () => {
          const s = getSettings();
          s.enabled = false;
          saveSettings();
          syncControlsFromSettings();
          await renderActiveBackground();
          return '';
        },
        helpString: 'Disables Universal Media Background and restores native SillyTavern background.',
      })
    );
    Parser.addCommandObject(
      Cmd.fromProps({
        name: 'umb-sync',
        callback: async () => {
          await syncFromAntigravityBridge(false);
          return '';
        },
        helpString: 'Syncs background pushed from the Antigravity Media Background plugin.',
      })
    );
  } catch {}
}

function onChatChanged() {
  if (!mounted) return;
  if (getSettings().autoAgySync) {
    void syncFromAntigravityBridge(true);
  }
  void renderActiveBackground();
}

function onVisibilityChange() {
  syncVideoPlayback();
}

function onWindowBlur() {
  winBlurred = true;
  syncVideoPlayback();
}

function onWindowFocus() {
  winBlurred = false;
  syncVideoPlayback();
  if (mounted && getSettings().autoAgySync) {
    void syncFromAntigravityBridge(true);
  }
}

async function startRuntime() {
  if (mounted) return;
  const ctx = getCtx();
  if (!ctx) return;
  mounted = true;

  await mountSettingsUi();
  registerSlashCommandsOnce();

  ctx.eventSource?.on?.(ctx.event_types?.CHAT_CHANGED, onChatChanged);
  document.addEventListener('visibilitychange', onVisibilityChange);
  window.addEventListener('blur', onWindowBlur);
  window.addEventListener('focus', onWindowFocus);

  if (getSettings().autoAgySync) {
    await syncFromAntigravityBridge(true);
  }
  await renderActiveBackground();
}

function stopRuntime() {
  if (!mounted) return;
  mounted = false;
  const ctx = getCtx();
  ctx?.eventSource?.removeListener?.(ctx.event_types?.CHAT_CHANGED, onChatChanged);
  document.removeEventListener('visibilitychange', onVisibilityChange);
  window.removeEventListener('blur', onWindowBlur);
  window.removeEventListener('focus', onWindowFocus);
  unmountRoot();
  document.querySelector('.st-umb-extension-drawer')?.remove();
}

export async function onInstall() {
  getSettings();
  saveSettings();
}

export function onActivate() {
  const ctx = getCtx();
  if (!ctx) return;
  // Defer async DOM/template mount to APP_READY (or run microtask if APP_READY already fired)
  if (document.getElementById('extensions_settings2') || document.getElementById('extensions_settings')) {
    void startRuntime();
  } else {
    ctx.eventSource?.once?.(ctx.event_types?.APP_READY, () => {
      void startRuntime();
    });
  }
}

export async function onEnable() {
  await startRuntime();
}

export async function onDisable() {
  stopRuntime();
}

export async function onUpdate() {
  getSettings();
  saveSettings();
}

export async function onDelete() {
  stopRuntime();
}

export async function onClean() {
  stopRuntime();
  try {
    await getBlobStore()?.clear();
  } catch {}
  const ctx = getCtx();
  if (ctx?.extensionSettings?.[MODULE_NAME]) {
    ctx.extensionSettings[MODULE_NAME] = structuredClone(DEFAULT_SETTINGS);
    saveSettings();
  }
}

// Backward-compatible bootstrap for SillyTavern versions prior to v1.17 lifecycle hooks
if (globalThis.jQuery) {
  globalThis.jQuery(() => {
    setTimeout(() => {
      if (!mounted) void startRuntime();
    }, 150);
  });
}
