/**
 * simulator.js — UI wiring, workload generator, and visualization
 */

// ── Latency table (simulated nanoseconds) ─────────────────────────────────
const LATENCY = { L1: 1, L2: 4, L3: 40, RAM: 100, SSD: 100_000 };

// ── Cache Hierarchy State ─────────────────────────────────────────────────
const CONFIG = {
  L1:  { size: 8,   policy: 'LRU' },
  L2:  { size: 32,  policy: 'LRU' },
  L3:  { size: 128, policy: 'LRU' },
};

let caches = {};
let ramStore = new UnboundedCache();   // RAM (no eviction)
let ssdStore = new Map();              // Persistent SSD "database"
let stats = {};
let hitrateHistory = [];

// ── Workload state ─────────────────────────────────────────────────────────
let workloadTimer = null;
let workloadStep  = 0;
const WORKLOAD_KEYS = Array.from({ length: 30 }, (_, i) => `key:${i}`);

// ── Init ──────────────────────────────────────────────────────────────────
function init() {
  // Pre-populate SSD with some data
  for (let i = 0; i < 30; i++) {
    ssdStore.set(`key:${i}`, `val_${i}`);
  }

  resetCaches();
  renderAllSlots();
  updateStats();
  drawHitrateChart();
}

function resetCaches() {
  caches = {
    L1:  makeCache(CONFIG.L1.policy,  CONFIG.L1.size),
    L2:  makeCache(CONFIG.L2.policy,  CONFIG.L2.size),
    L3:  makeCache(CONFIG.L3.policy,  CONFIG.L3.size),
  };
  ramStore = new UnboundedCache();

  stats = {
    L1:  { hits: 0, misses: 0 },
    L2:  { hits: 0, misses: 0 },
    L3:  { hits: 0, misses: 0 },
    RAM: { hits: 0, misses: 0 },
    SSD: { accesses: 0 },
    totalLatencyNs: 0,
    totalRequests: 0,
    totalHits: 0,
  };

  hitrateHistory = [];
  renderAllSlots();
  updateStats();
  drawHitrateChart();
  clearLog();
}

// ── Core Read/Write/Invalidate ─────────────────────────────────────────────
async function readKey(key, animate = true) {
  if (!key) return;
  let latencyNs = 0;
  let hitLayer  = null;
  let value     = null;

  const layers = ['L1', 'L2', 'L3', 'RAM'];

  for (const layer of layers) {
    if (animate) await highlightLayer(layer, 'searching');

    const cache = layer === 'RAM' ? ramStore : caches[layer];
    const entry = cache.get(key);

    if (entry !== null) {
      // HIT
      hitLayer = layer;
      value    = entry.value;
      latencyNs += LATENCY[layer];
      stats[layer].hits++;
      stats.totalHits++;

      if (animate) {
        highlightSlot(layer, key, 'highlight-hit');
        flashLayer(layer, 'active-hit');
      }
      renderLayerSlots(layer);
      break;
    } else {
      // MISS — accumulate latency for this layer
      stats[layer].misses++;
      latencyNs += LATENCY[layer];
      if (animate) flashLayer(layer, 'active-miss');
    }
  }

  if (hitLayer === null) {
    // Go to SSD
    latencyNs += LATENCY.SSD;
    stats.SSD.accesses++;
    if (animate) {
      highlightLayer('SSD', 'searching');
      await sleep(180);
      flashLayer('SSD', 'active-hit');
    }

    if (ssdStore.has(key)) {
      value = ssdStore.get(key);
      hitLayer = 'SSD';
    } else {
      value = `[generated:${key}]`;
      ssdStore.set(key, value);
    }
    renderLayerSlots('SSD');
  }

  // Promote into missed cache layers (write-back / inclusive)
  if (value !== null) {
    const missedLayers = hitLayer === 'SSD'
      ? ['RAM', 'L3', 'L2', 'L1']
      : layers.slice(0, layers.indexOf(hitLayer)).reverse();

    for (const layer of missedLayers) {
      const cache = layer === 'RAM' ? ramStore : caches[layer];
      const entry = new CacheEntry(key, value);
      cache.put(key, entry);
      renderLayerSlots(layer);
      if (animate) highlightSlot(layer, key, 'highlight-write');
    }
  }

  stats.totalLatencyNs += latencyNs;
  stats.totalRequests++;

  const latencyStr = formatLatency(latencyNs);
  const type       = hitLayer === null ? 'miss' : 'hit';
  const msg        = hitLayer
    ? `READ "${key}" → HIT in ${hitLayer} (val: ${value})`
    : `READ "${key}" → MISS — loaded from SSD`;

  addLog(type, msg, latencyStr);
  updateStats();
  recordHitrate();

  if (animate) showOverlay(`${type === 'hit' ? '✓ HIT' : '✗ MISS'} — ${key} served from ${hitLayer ?? 'SSD'} in ${latencyStr}`);

  return { value, hitLayer, latencyNs };
}

function writeKey(key, value, animate = true) {
  if (!key || !value) return;

  const entry = new CacheEntry(key, value);

  // Write-through: write to all layers and SSD
  ssdStore.set(key, value);
  stats.SSD.accesses++;

  for (const layer of ['L1', 'L2', 'L3']) {
    caches[layer].put(key, new CacheEntry(key, value));
    renderLayerSlots(layer);
    if (animate) {
      highlightSlot(layer, key, 'highlight-write');
      flashLayer(layer, 'active-write');
    }
  }

  ramStore.put(key, new CacheEntry(key, value));
  renderLayerSlots('RAM');
  renderLayerSlots('SSD');

  stats.totalRequests++;
  addLog('write', `WRITE "${key}" = "${value}" → all layers (write-through)`, '—');
  updateStats();
  if (animate) showOverlay(`✎ WRITE — "${key}" written to all layers`);
}

function invalidateKey(key, animate = true) {
  if (!key) return;

  let removed = false;
  for (const layer of ['L1', 'L2', 'L3']) {
    if (caches[layer].delete(key)) {
      removed = true;
      renderLayerSlots(layer);
      if (animate) flashLayer(layer, 'active-miss');
    }
  }
  if (ramStore.delete(key)) { removed = true; renderLayerSlots('RAM'); }

  addLog('inv', `INVALIDATE "${key}" — ${removed ? 'removed from caches' : 'not found in caches'}`, '—');
  if (animate) showOverlay(`✕ INVALIDATE — "${key}" evicted from all caches`);
}

// ── Rendering ─────────────────────────────────────────────────────────────
function renderAllSlots() {
  for (const layer of ['L1', 'L2', 'L3', 'RAM', 'SSD']) {
    renderLayerSlots(layer);
  }
}

function renderLayerSlots(layer) {
  const container = document.getElementById(`slots-${layer}`);
  if (!container) return;

  let entries;
  let capacity;

  if (layer === 'SSD') {
    entries = [...ssdStore.entries()].map(([k, v]) => ({
      key: k, entry: new CacheEntry(k, v)
    }));
    capacity = null;
    // Show at most 40 slots for SSD
    entries = entries.slice(0, 40);
  } else if (layer === 'RAM') {
    entries = ramStore.entries().slice(0, 30);
    capacity = null;
  } else {
    const cache = caches[layer];
    entries = cache.entries();
    capacity = CONFIG[layer].size;
  }

  // Build a map of existing slot elements for reuse
  const existing = {};
  for (const el of container.children) {
    existing[el.dataset.key] = el;
  }

  const fragment = document.createDocumentFragment();
  const seen = new Set();

  for (const { key, entry } of entries) {
    seen.add(key);
    let el = existing[key];
    if (!el) {
      el = document.createElement('div');
      el.className = 'slot occupied';
      el.dataset.key = key;
    }

    const dispVal = String(entry.value ?? '').slice(0, 8);
    const dispKey = String(key).slice(0, 8);
    const freq    = entry.freq ?? 1;

    el.title = `Key: ${key}\nVal: ${entry.value}\nFreq: ${freq}`;

    if (CONFIG[layer]?.policy === 'LFU') {
      el.innerHTML = `${dispKey}<span class="slot-freq">${freq}</span>`;
    } else {
      el.textContent = dispKey;
    }

    fragment.appendChild(el);
  }

  // Add empty slots for fixed-capacity layers
  if (capacity !== null) {
    const usedCount = entries.length;
    for (let i = usedCount; i < capacity && i < 64; i++) {
      let el = document.createElement('div');
      el.className = 'slot';
      el.textContent = '—';
      fragment.appendChild(el);
    }
  }

  container.innerHTML = '';
  container.appendChild(fragment);

  // Update SSD access count
  if (layer === 'SSD') {
    const el = document.getElementById('hits-SSD');
    if (el) el.textContent = stats.SSD.accesses;
  }
}

function highlightSlot(layer, key, cls) {
  const container = document.getElementById(`slots-${layer}`);
  if (!container) return;
  for (const el of container.children) {
    if (el.dataset.key === key) {
      el.classList.add(cls);
      setTimeout(() => el.classList.remove(cls), 700);
      break;
    }
  }
}

function flashLayer(layer, cls) {
  const el = document.getElementById(`layer-${layer}`);
  if (!el) return;
  el.classList.add(cls);
  setTimeout(() => el.classList.remove(cls), 600);
}

async function highlightLayer(layer, _mode) {
  await sleep(60);
}

// ── Stats ──────────────────────────────────────────────────────────────────
function updateStats() {
  for (const layer of ['L1', 'L2', 'L3', 'RAM']) {
    const s = stats[layer];
    const total = s.hits + s.misses;
    const rate  = total > 0 ? ((s.hits / total) * 100).toFixed(0) + '%' : '0%';
    document.getElementById(`hits-${layer}`).textContent   = s.hits;
    document.getElementById(`misses-${layer}`).textContent = s.misses;
    document.getElementById(`rate-${layer}`).textContent   = rate;

    const layerMeta = document.querySelector(`#layer-${layer} .layer-meta`);
    if (layerMeta) {
      const cap = layer === 'L1' ? CONFIG.L1.size
                : layer === 'L2' ? CONFIG.L2.size
                : layer === 'L3' ? CONFIG.L3.size : '∞';
      const pol = layer === 'RAM' ? 'No eviction' : CONFIG[layer].policy;
      layerMeta.textContent = `${formatLatency(LATENCY[layer])} · ${cap} slots · ${pol}`;
    }
  }

  // Global
  const totalReqs = stats.totalRequests;
  const hitRate   = totalReqs > 0 ? ((stats.totalHits / totalReqs) * 100).toFixed(1) + '%' : '0%';
  const avgLat    = totalReqs > 0 ? formatLatency(Math.round(stats.totalLatencyNs / totalReqs)) : '0ns';

  document.getElementById('stat-total').textContent   = totalReqs;
  document.getElementById('stat-hitrate').textContent = hitRate;
  document.getElementById('stat-latency').textContent = avgLat;
}

function recordHitrate() {
  const totalReqs = stats.totalRequests;
  const rate = totalReqs > 0 ? (stats.totalHits / totalReqs) : 0;
  hitrateHistory.push(rate);
  if (hitrateHistory.length > 80) hitrateHistory.shift();
  drawHitrateChart();
}

function drawHitrateChart() {
  const canvas = document.getElementById('hitrate-canvas');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const W = canvas.width, H = canvas.height;
  ctx.clearRect(0, 0, W, H);

  // Background grid
  ctx.strokeStyle = '#30363d';
  ctx.lineWidth = 0.5;
  for (let y = 0; y <= 4; y++) {
    const yy = H - (y / 4) * H;
    ctx.beginPath(); ctx.moveTo(0, yy); ctx.lineTo(W, yy); ctx.stroke();
  }

  if (hitrateHistory.length < 2) return;

  // Line chart
  ctx.beginPath();
  ctx.strokeStyle = '#58a6ff';
  ctx.lineWidth = 1.5;
  ctx.lineJoin = 'round';

  const step = W / (hitrateHistory.length - 1);
  hitrateHistory.forEach((v, i) => {
    const x = i * step;
    const y = H - v * H;
    i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
  });
  ctx.stroke();

  // Fill under curve
  ctx.lineTo(W, H); ctx.lineTo(0, H); ctx.closePath();
  ctx.fillStyle = 'rgba(88,166,255,0.08)';
  ctx.fill();

  // Labels
  ctx.fillStyle = '#8b949e';
  ctx.font = '9px monospace';
  ctx.fillText('100%', 2, 10);
  ctx.fillText('50%', 2, H / 2 + 4);
  ctx.fillText('0%', 2, H - 2);
}

// ── Log ────────────────────────────────────────────────────────────────────
function addLog(type, msg, latency) {
  const log = document.getElementById('op-log');
  const now = new Date().toLocaleTimeString('en', { hour12: false });

  const entry = document.createElement('div');
  entry.className = `log-entry ${type}`;

  const icon = type === 'hit'   ? '✓'
             : type === 'miss'  ? '✗'
             : type === 'write' ? '✎'
             : '⊘';

  entry.innerHTML = `
    <span class="log-ts">${now}</span>
    <span class="log-icon">${icon}</span>
    <span class="log-msg">${msg}</span>
    <span class="log-latency">${latency}</span>
  `;

  log.insertBefore(entry, log.firstChild);

  // Keep log manageable
  while (log.children.length > 200) log.removeChild(log.lastChild);
}

function clearLog() {
  const log = document.getElementById('op-log');
  log.innerHTML = '';
}

// ── Overlay ────────────────────────────────────────────────────────────────
let overlayTimer = null;
function showOverlay(text) {
  const overlay = document.getElementById('op-overlay');
  document.getElementById('op-overlay-text').textContent = text;
  overlay.classList.remove('hidden');
  if (overlayTimer) clearTimeout(overlayTimer);
  overlayTimer = setTimeout(() => overlay.classList.add('hidden'), 1800);
}

// ── Workload Generator ─────────────────────────────────────────────────────
function startWorkload() {
  if (workloadTimer) return;
  workloadStep = 0;

  const pattern = document.getElementById('workload-type').value;
  const speed   = parseInt(document.getElementById('workload-speed').value, 10);

  document.getElementById('btn-run').disabled  = true;
  document.getElementById('btn-stop').disabled = false;

  workloadTimer = setInterval(async () => {
    const key = pickKey(pattern, workloadStep++);
    await readKey(key, true);
  }, speed);
}

function stopWorkload() {
  clearInterval(workloadTimer);
  workloadTimer = null;
  document.getElementById('btn-run').disabled  = false;
  document.getElementById('btn-stop').disabled = true;
}

function pickKey(pattern, step) {
  switch (pattern) {
    case 'hotspot': {
      // 80% requests go to 20% of keys
      const r = Math.random();
      if (r < 0.8) {
        return WORKLOAD_KEYS[Math.floor(Math.random() * 6)];
      }
      return WORKLOAD_KEYS[Math.floor(Math.random() * WORKLOAD_KEYS.length)];
    }
    case 'sequential':
      return WORKLOAD_KEYS[step % WORKLOAD_KEYS.length];
    case 'thrashing': {
      // Access keys that exceed L1 capacity to force thrashing
      const thrashKeys = WORKLOAD_KEYS.slice(0, CONFIG.L1.size + 2);
      return thrashKeys[step % thrashKeys.length];
    }
    default: // random
      return WORKLOAD_KEYS[Math.floor(Math.random() * WORKLOAD_KEYS.length)];
  }
}

// ── Helpers ────────────────────────────────────────────────────────────────
function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

function formatLatency(ns) {
  if (ns >= 1_000_000) return `${(ns / 1_000_000).toFixed(1)}ms`;
  if (ns >= 1_000)     return `${(ns / 1_000).toFixed(1)}µs`;
  return `${ns}ns`;
}

// ── Event Bindings ─────────────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', () => {
  init();

  const keyInput = document.getElementById('key-input');
  const valInput = document.getElementById('value-input');

  document.getElementById('btn-read').addEventListener('click', () => {
    readKey(keyInput.value.trim() || randomKey());
  });

  document.getElementById('btn-write').addEventListener('click', () => {
    const k = keyInput.value.trim() || randomKey();
    const v = valInput.value.trim() || `val_${Date.now() % 1000}`;
    writeKey(k, v);
  });

  document.getElementById('btn-invalidate').addEventListener('click', () => {
    invalidateKey(keyInput.value.trim() || randomKey());
  });

  document.getElementById('btn-run').addEventListener('click', startWorkload);
  document.getElementById('btn-stop').addEventListener('click', stopWorkload);

  document.getElementById('btn-clear-log').addEventListener('click', clearLog);

  document.getElementById('btn-clear-stats').addEventListener('click', () => {
    for (const layer of ['L1', 'L2', 'L3', 'RAM']) {
      stats[layer] = { hits: 0, misses: 0 };
    }
    stats.SSD = { accesses: 0 };
    stats.totalLatencyNs = 0;
    stats.totalRequests = 0;
    stats.totalHits = 0;
    hitrateHistory = [];
    updateStats();
    drawHitrateChart();
    renderAllSlots();
  });

  document.getElementById('btn-reset-config').addEventListener('click', () => {
    // Read config from selects
    for (const sizeEl of document.querySelectorAll('.size-select')) {
      CONFIG[sizeEl.dataset.layer].size = parseInt(sizeEl.value, 10);
    }
    for (const policyEl of document.querySelectorAll('.policy-select')) {
      CONFIG[policyEl.dataset.layer].policy = policyEl.value;
    }
    stopWorkload();
    resetCaches();
    addLog('inv', 'Configuration applied — caches reset', '—');
  });

  document.getElementById('workload-speed').addEventListener('input', (e) => {
    document.getElementById('speed-label').textContent = `${e.target.value}ms`;
  });

  // Enter key in inputs triggers read
  keyInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') readKey(keyInput.value.trim() || randomKey());
  });

  addLog('hit', 'Simulator ready — 30 keys pre-loaded in SSD', '—');
});

function randomKey() {
  return WORKLOAD_KEYS[Math.floor(Math.random() * WORKLOAD_KEYS.length)];
}
