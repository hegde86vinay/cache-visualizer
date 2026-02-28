'use strict';

// ════════════════════════════════════════════════════════
// LAYER DEFINITIONS
// Each layer mirrors a real cache tier in a web application
// ════════════════════════════════════════════════════════

const LAYERS = [
  {
    id: 'client',
    name: 'Client Cache',
    badge: 'Browser',
    subtitle: 'Memory Cache · Disk Cache · Service Worker Cache',
    tech: 'Chrome / Firefox / Safari / Edge',
    icon: '🖥️',
    colorVar: '--c-client',
    ttlDefault: 300,
    latencyHit: 0,
    latencyMiss: 1,
    maxItems: 6,
    desc: 'Stores HTTP responses in the browser. Served instantly — zero network roundtrip.',
    bypassReasons: {
      noStore: 'Cache-Control: no-store set — browser cannot cache this response.',
      post:    'POST requests are never cached in the browser.',
    },
    /**
     * Returns null (skip), 'bypass', or the cache key string.
     * DNS layer uses hostname; all others use URL.
     */
    cacheKey: req => req.url,
    canCache: req => req.method === 'GET' && !req.noStore,
  },
  {
    id: 'dns',
    name: 'DNS Cache',
    badge: 'Network',
    subtitle: 'OS Stub Resolver · Browser DNS Cache',
    tech: 'OS Cache · ISP Resolver · Google 8.8.8.8 · Cloudflare 1.1.1.1',
    icon: '🌐',
    colorVar: '--c-dns',
    ttlDefault: 300,
    latencyHit: 0,
    latencyMiss: 80,
    maxItems: 8,
    desc: 'Resolves domain names to IP addresses. A hit avoids a recursive DNS lookup (80ms+).',
    bypassReasons: {},
    cacheKey: req => req.hostname,
    canCache: _req => true, // DNS is always checked regardless of method
    dnsValueFn: hostname => {
      // Simulate a realistic IP for the hostname
      const seed = hostname.split('').reduce((s, c) => s + c.charCodeAt(0), 0);
      return `104.21.${seed % 256}.${(seed * 7) % 256}`;
    },
  },
  {
    id: 'cdn',
    name: 'CDN Cache',
    badge: 'Edge',
    subtitle: 'Edge PoP · Geo-Distributed Cache',
    tech: 'Cloudflare · AWS CloudFront · Fastly · Akamai',
    icon: '⚡',
    colorVar: '--c-cdn',
    ttlDefault: 3600,
    latencyHit: 15,
    latencyMiss: 50,
    maxItems: 6,
    desc: 'Serves content from the edge node nearest the user. Bypassed for private/authenticated content.',
    bypassReasons: {
      auth: 'Authorization header present — CDN skips private content per Cache-Control: private.',
      post: 'POST is not cacheable.',
      noStore: 'Cache-Control: no-store — CDN must not cache.',
    },
    cacheKey: req => req.url,
    canCache: req =>
      req.method === 'GET'
      && !req.noStore
      && !req.auth
      && !req.privateCache,
    edgeLocation: () => {
      const pops = ['SFO', 'LHR', 'SIN', 'FRA', 'IAD', 'NRT'];
      return pops[Math.floor(Math.random() * pops.length)];
    },
  },
  {
    id: 'webserver',
    name: 'Web Server Cache',
    badge: 'Server',
    subtitle: 'Reverse Proxy Cache · Full-Page Cache',
    tech: 'Nginx proxy_cache · Varnish · Apache mod_cache · Traefik',
    icon: '🔷',
    colorVar: '--c-webserver',
    ttlDefault: 120,
    latencyHit: 2,
    latencyMiss: 5,
    maxItems: 5,
    desc: 'Caches entire HTTP responses at the reverse proxy. Avoids app-server execution per request.',
    bypassReasons: {
      auth:   'Authorization header detected — bypassed to prevent leaking private data.',
      post:   'POST is not cacheable at the web server layer.',
      noStore:'Cache-Control: no-store — web server must not cache.',
    },
    cacheKey: req => req.url,
    canCache: req =>
      req.method === 'GET'
      && !req.noStore
      && !req.auth,
  },
  {
    id: 'appserver',
    name: 'App Server Cache',
    badge: 'App',
    subtitle: 'In-Memory KV Store · Cache-Aside / Read-Through',
    tech: 'Redis · Memcached · Caffeine · Guava Cache',
    icon: '⚙️',
    colorVar: '--c-appserver',
    ttlDefault: 60,
    latencyHit: 1,
    latencyMiss: 3,
    maxItems: 6,
    desc: 'Explicit caching managed in application code. Stores serialized objects, computed results, session data.',
    bypassReasons: {
      post: 'Write operations bypass cache and may invalidate existing entries.',
    },
    cacheKey: req => req.appCacheKey || req.url,
    canCache: req => req.method === 'GET',
  },
  {
    id: 'dbcache',
    name: 'Database Cache',
    badge: 'DB',
    subtitle: 'Query Cache · Buffer Pool · Shared Buffers',
    tech: 'InnoDB Buffer Pool · PostgreSQL shared_buffers · MySQL Query Cache',
    icon: '🗄️',
    colorVar: '--c-dbcache',
    ttlDefault: 0,   // no explicit TTL; invalidated on writes
    latencyHit: 2,
    latencyMiss: 50,
    maxItems: 6,
    desc: 'Caches hot data pages and query results in RAM. Invalidated automatically on INSERT/UPDATE/DELETE.',
    bypassReasons: {
      post: 'Write queries invalidate query cache and buffer pool entries.',
    },
    cacheKey: req => req.dbQuery || req.appCacheKey || req.url,
    canCache: req => req.method === 'GET',
  },
];

// ════════════════════════════════════════════════════════
// PRESET SCENARIOS
// ════════════════════════════════════════════════════════

const SCENARIOS = [
  {
    id: 'first-visit',
    label: '🌐 First Page Load',
    desc: 'Cold caches everywhere. Worst-case full roundtrip.',
    req: {
      method:       'GET',
      url:          'shop.example.com/',
      hostname:     'shop.example.com',
      appCacheKey:  'page:home',
      dbQuery:      'SELECT id,title FROM featured_products',
      auth: false, noStore: false, privateCache: false,
    },
    flushAll: true,
  },
  {
    id: 'return-visit',
    label: '🔁 Return Visit (Browser Hit)',
    desc: 'Browser cache serves the page instantly — no network.',
    req: {
      method:       'GET',
      url:          'shop.example.com/',
      hostname:     'shop.example.com',
      appCacheKey:  'page:home',
      dbQuery:      'SELECT id,title FROM featured_products',
      auth: false, noStore: false, privateCache: false,
    },
  },
  {
    id: 'cdn-static',
    label: '⚡ Static Asset (CDN Edge Hit)',
    desc: 'Long-TTL image. CDN serves from nearest PoP in ~15ms.',
    req: {
      method:       'GET',
      url:          'shop.example.com/static/logo.png',
      hostname:     'shop.example.com',
      appCacheKey:  'asset:logo.png',
      dbQuery:      'SELECT url FROM assets WHERE name=logo',
      auth: false, noStore: false, privateCache: false,
    },
    ttlOverrides: { client: 0, dns: 0, cdn: 86400 },
    flushLayers: ['client'],
  },
  {
    id: 'api-redis',
    label: '📦 Product API (Redis Hit)',
    desc: 'Public API. Bypasses CDN on second call → Redis serves it.',
    req: {
      method:       'GET',
      url:          'api.shop.example.com/products',
      hostname:     'api.shop.example.com',
      appCacheKey:  'products:list',
      dbQuery:      'SELECT * FROM products ORDER BY rank LIMIT 20',
      auth: false, noStore: false, privateCache: false,
    },
    flushLayers: ['client', 'cdn', 'webserver'],
  },
  {
    id: 'auth-api',
    label: '🔐 Auth API (Private Route)',
    desc: 'Auth header bypasses CDN & Web Server. App cache still helps.',
    req: {
      method:       'GET',
      url:          'api.shop.example.com/users/me',
      hostname:     'api.shop.example.com',
      appCacheKey:  'user:42:profile',
      dbQuery:      'SELECT * FROM users WHERE id=42',
      auth: true, noStore: false, privateCache: true,
    },
    flushLayers: ['client', 'appserver'],
  },
  {
    id: 'post-order',
    label: '📝 Place Order (POST — no cache)',
    desc: 'POST bypasses all cache layers end-to-end.',
    req: {
      method:       'POST',
      url:          'api.shop.example.com/orders',
      hostname:     'api.shop.example.com',
      appCacheKey:  'order:new',
      dbQuery:      'INSERT INTO orders (...) VALUES (...)',
      auth: true, noStore: true, privateCache: true,
    },
    flushLayers: [],
  },
  {
    id: 'cache-miss-all',
    label: '💥 Full Cache Miss (Worst Case)',
    desc: 'Flush everything — every layer misses. Max latency path.',
    req: {
      method:       'GET',
      url:          'shop.example.com/products/42',
      hostname:     'shop.example.com',
      appCacheKey:  'product:42',
      dbQuery:      'SELECT * FROM products WHERE id=42',
      auth: false, noStore: false, privateCache: false,
    },
    flushAll: true,
  },
];

// ════════════════════════════════════════════════════════
// STATE
// ════════════════════════════════════════════════════════

const state = {
  stores: {},   // layerId → Map<key, CacheItem>
  ttls:   {},   // layerId → number (current configured TTL)
  enabled:{},   // layerId → boolean
  stats:  {},   // layerId → { hits, misses }
  running: false,
  totalRequests: 0,
  totalHits: 0,
  totalLatencySaved: 0,
};

function initState() {
  for (const layer of LAYERS) {
    state.stores[layer.id]  = new Map();
    state.ttls[layer.id]    = layer.ttlDefault;
    state.enabled[layer.id] = true;
    state.stats[layer.id]   = { hits: 0, misses: 0 };
  }
}

// ════════════════════════════════════════════════════════
// CACHE LOGIC
// ════════════════════════════════════════════════════════

function cacheGet(layerId, key) {
  const store = state.stores[layerId];
  const item  = store.get(key);
  if (!item) return null;
  // TTL check (0 = forever, used by DB buffer pool)
  if (item.ttl > 0 && Date.now() > item.expiresAt) {
    store.delete(key);
    return null;
  }
  item.hits++;
  item.lastAccessed = Date.now();
  return item;
}

function cacheSet(layerId, key, displayValue, ttl) {
  const store = state.stores[layerId];
  const layer = LAYERS.find(l => l.id === layerId);
  // LRU-style eviction when at capacity
  if (store.size >= layer.maxItems && !store.has(key)) {
    let oldestKey = null, oldestTime = Infinity;
    for (const [k, v] of store) {
      if (v.cachedAt < oldestTime) { oldestTime = v.cachedAt; oldestKey = k; }
    }
    if (oldestKey) store.delete(oldestKey);
  }
  store.set(key, {
    key,
    displayValue,
    ttl,
    hits: 0,
    cachedAt:     Date.now(),
    expiresAt:    ttl > 0 ? Date.now() + ttl * 1000 : Infinity,
    lastAccessed: Date.now(),
  });
}

function cacheDelete(layerId, key) {
  state.stores[layerId].delete(key);
}

function cacheClear(layerId) {
  state.stores[layerId].clear();
}

// ════════════════════════════════════════════════════════
// ANIMATION HELPERS
// ════════════════════════════════════════════════════════

function delay(ms) { return new Promise(r => setTimeout(r, ms)); }

function setLayerState(layerId, stateName) {
  const card = document.querySelector(`.layer-card[data-layer="${layerId}"]`);
  const pill = card?.querySelector('.layer-status-pill');
  if (!card) return;

  // Remove all state classes
  card.classList.remove(
    'state-idle', 'state-checking', 'state-hit',
    'state-miss', 'state-writing', 'state-bypassed'
  );

  const LABELS = {
    idle:     '',
    checking: 'Checking…',
    hit:      'HIT ✓',
    miss:     'MISS ✗',
    writing:  'Caching…',
    bypassed: 'Bypassed',
  };

  card.classList.add(`state-${stateName}`);
  if (pill) {
    pill.className = `layer-status-pill ${stateName}`;
    pill.textContent = LABELS[stateName] || '';
  }
}

function setAllLayersIdle() {
  for (const layer of LAYERS) setLayerState(layer.id, 'idle');
  // Reset connector pipes
  document.querySelectorAll('.layer-connector').forEach(c => {
    c.classList.remove('flowing-down', 'flowing-up');
  });
}

async function animateFlowDown(layerId) {
  const wrapper = document.getElementById(`wrapper-${layerId}`);
  const conn = wrapper?.querySelector('.layer-connector');
  if (conn) {
    conn.classList.remove('flowing-down', 'flowing-up');
    void conn.offsetWidth; // force reflow
    conn.classList.add('flowing-down');
    await delay(200);
    conn.classList.remove('flowing-down');
  }
}

async function animateFlowUp(layerId) {
  const wrapper = document.getElementById(`wrapper-${layerId}`);
  const conn = wrapper?.querySelector('.layer-connector');
  if (conn) {
    conn.classList.remove('flowing-down', 'flowing-up');
    void conn.offsetWidth;
    conn.classList.add('flowing-up');
    await delay(200);
    conn.classList.remove('flowing-up');
  }
}

// ════════════════════════════════════════════════════════
// RENDER LAYER CACHE ENTRIES
// ════════════════════════════════════════════════════════

function renderLayerEntries(layerId, highlightKey, highlightType) {
  const container = document.querySelector(`#entries-${layerId}`);
  if (!container) return;

  const store = state.stores[layerId];
  const layer = LAYERS.find(l => l.id === layerId);

  container.innerHTML = '';

  for (const [key, item] of store) {
    const chip = document.createElement('div');
    chip.className = 'cache-chip';
    if (key === highlightKey) {
      chip.classList.add(highlightType === 'hit' ? 'hit-entry' : 'new-entry');
    }

    const ttlRemaining =
      item.ttl === 0 ? '∞' :
      item.ttl > 0 && item.expiresAt < Infinity
        ? `${Math.max(0, Math.ceil((item.expiresAt - Date.now()) / 1000))}s`
        : '—';

    const dispKey = String(key).length > 18 ? String(key).slice(0, 17) + '…' : String(key);
    const dispVal = String(item.displayValue || '').length > 12
      ? String(item.displayValue).slice(0, 11) + '…'
      : String(item.displayValue || '');

    chip.innerHTML =
      `<span class="chip-key" title="${key}">${dispKey}</span>` +
      (dispVal ? `<span style="color:var(--muted)">→</span><span style="max-width:80px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#cdd9e5">${dispVal}</span>` : '') +
      `<span class="chip-ttl">TTL:${ttlRemaining}</span>`;

    chip.title = `Key: ${key}\nValue: ${item.displayValue || '—'}\nTTL: ${item.ttl > 0 ? item.ttl + 's' : 'no expiry'}\nHits: ${item.hits}`;
    container.appendChild(chip);
  }
}

function renderLayerStats(layerId) {
  const card = document.querySelector(`.layer-card[data-layer="${layerId}"]`);
  if (!card) return;
  const s = state.stats[layerId];
  const total = s.hits + s.misses;
  const rate  = total > 0 ? Math.round((s.hits / total) * 100) + '%' : '—';
  card.querySelector('.stat-hits-val').textContent   = s.hits;
  card.querySelector('.stat-misses-val').textContent = s.misses;
  card.querySelector('.stat-rate-val').textContent   = rate;
}

// ════════════════════════════════════════════════════════
// REQUEST PROCESSING
// ════════════════════════════════════════════════════════

async function processRequest(req, ttlOverrides = {}) {
  if (state.running) return;
  state.running = true;

  state.totalRequests++;
  updateHeaderStats();
  clearWaterfall();

  // Show URL in pipeline header
  const urlPill = document.getElementById('req-display-url');
  const statusPill = document.getElementById('req-status-pill');
  if (urlPill) urlPill.textContent = `${req.method} ${req.url}`;
  if (statusPill) {
    statusPill.textContent = 'In Flight…';
    statusPill.style.cssText = 'background:rgba(56,139,253,.15);color:#58a6ff;border:1px solid rgba(56,139,253,.3)';
  }

  const dbPill = document.getElementById('db-status');
  if (dbPill) { dbPill.textContent = ''; dbPill.style.cssText = ''; }

  setAllLayersIdle();

  const timeline = [];  // { layerId, state, latency, key, bypassReason }
  let   totalMs  = 0;
  let   hitLayer = null;
  const ANIM_CHECKING = 380;
  const ANIM_HIT      = 500;
  const ANIM_MISS     = 380;

  // ── Phase 1: Walk down through layers ──────────────
  for (const layer of LAYERS) {
    if (!state.enabled[layer.id]) continue;

    const key    = layer.cacheKey(req);
    const ttl    = ttlOverrides[layer.id] !== undefined
                   ? ttlOverrides[layer.id]
                   : state.ttls[layer.id];

    // Check if this layer participates
    if (!layer.canCache(req)) {
      // Determine bypass reason
      let reason = 'Not cacheable for this request.';
      if (req.method !== 'GET' && req.method !== 'SELECT') reason = layer.bypassReasons.post || reason;
      else if (req.noStore)   reason = layer.bypassReasons.noStore || reason;
      else if (req.auth)      reason = layer.bypassReasons.auth    || reason;

      timeline.push({ layerId: layer.id, state: 'bypassed', latency: 0, key, reason });
      setLayerState(layer.id, 'bypassed');
      addLog('bypassed', `${layer.name} — Bypassed (${reason})`, '');
      renderLayerStats(layer.id);
      await delay(120);
      continue;
    }

    // Animate checking
    await animateFlowDown(layer.id);
    setLayerState(layer.id, 'checking');
    await delay(ANIM_CHECKING);

    const entry = cacheGet(layer.id, key);

    if (entry) {
      // ─ CACHE HIT ──────────────────────────────────
      state.stats[layer.id].hits++;
      state.totalHits++;
      hitLayer = layer;
      totalMs += layer.latencyHit;

      timeline.push({ layerId: layer.id, state: 'hit', latency: layer.latencyHit, key });

      setLayerState(layer.id, 'hit');
      renderLayerEntries(layer.id, key, 'hit');
      renderLayerStats(layer.id);

      addLog('hit',
        `${layer.name} HIT — key: "${key}"  (served in ${layer.latencyHit}ms)`,
        `+${layer.latencyHit}ms`
      );

      await delay(ANIM_HIT);
      break;

    } else {
      // ─ CACHE MISS ─────────────────────────────────
      state.stats[layer.id].misses++;
      totalMs += layer.latencyMiss;

      timeline.push({ layerId: layer.id, state: 'miss', latency: layer.latencyMiss, key, ttl });

      setLayerState(layer.id, 'miss');
      renderLayerEntries(layer.id, null, null);
      renderLayerStats(layer.id);

      // DNS miss gets a special message showing recursive lookup
      if (layer.id === 'dns') {
        addLog('miss',
          `DNS MISS for "${key}" — recursive lookup: OS → ISP → Root → Auth NS (${layer.latencyMiss}ms)`,
          `+${layer.latencyMiss}ms`
        );
      } else {
        addLog('miss',
          `${layer.name} MISS — key: "${key}" (${layer.latencyMiss}ms overhead)`,
          `+${layer.latencyMiss}ms`
        );
      }

      await delay(ANIM_MISS);
    }
  }

  // ── Origin DB if all missed ────────────────────────
  let originLatency = 0;
  if (!hitLayer) {
    originLatency = 100;
    totalMs += originLatency;
    timeline.push({ layerId: 'origin', state: 'origin', latency: originLatency, key: req.dbQuery });

    if (dbPill) {
      dbPill.textContent = 'Query Executed';
      dbPill.style.cssText = 'background:rgba(218,54,51,.15);color:#f85149;border:1px solid rgba(218,54,51,.3)';
    }

    addLog('origin',
      `Origin DB — query: "${req.dbQuery}" (disk I/O ~${originLatency}ms)`,
      `+${originLatency}ms`
    );
    await delay(450);
  } else {
    if (dbPill) { dbPill.textContent = 'Not Reached'; dbPill.style.cssText = 'background:rgba(46,160,67,.08);color:#56d364;border:1px solid rgba(46,160,67,.2)'; }
  }

  // ── Phase 2: Response flows back up — populate missed caches ──
  if (req.method === 'GET') {
    const missedLayers = [...timeline]
      .filter(t => t.state === 'miss')
      .map(t => LAYERS.find(l => l.id === t.layerId))
      .filter(Boolean)
      .reverse(); // bottom-up: write DB cache first, then app, then web, etc.

    if (missedLayers.length > 0) {
      addLog('write', '↑ Response returning — writing to missed cache layers', '');
    }

    for (const layer of missedLayers) {
      const key = layer.cacheKey(req);
      const ttl = ttlOverrides[layer.id] !== undefined
                  ? ttlOverrides[layer.id]
                  : state.ttls[layer.id];

      // Special display values per layer type
      let displayVal = '';
      if (layer.id === 'dns')       displayVal = layer.dnsValueFn(req.hostname);
      else if (layer.id === 'cdn')  displayVal = `${layer.edgeLocation()}-Edge`;
      else if (layer.id === 'dbcache') displayVal = 'rows cached';
      else                          displayVal = '200 OK';

      cacheSet(layer.id, key, displayVal, ttl);
      await animateFlowUp(layer.id);
      setLayerState(layer.id, 'writing');
      renderLayerEntries(layer.id, key, 'write');
      renderLayerStats(layer.id);

      const ttlStr = ttl > 0 ? `${ttl}s` : '∞';
      addLog('write',
        `${layer.name} ← cached "${key}" (TTL: ${ttlStr})`,
        ''
      );
      await delay(280);
    }
  }

  // ── Finish ─────────────────────────────────────────
  await delay(200);
  setAllLayersIdle();

  // Calculate latency saved vs worst-case (all-miss = ~345ms)
  const WORST_CASE_MS = 345;
  const saved = Math.max(0, WORST_CASE_MS - totalMs);
  if (saved > 0) state.totalLatencySaved += saved;

  updateHeaderStats();
  renderWaterfall(timeline, totalMs, saved);

  const servingLayer = hitLayer ? hitLayer.name : 'Origin DB';
  if (statusPill) {
    const isHit = !!hitLayer;
    statusPill.textContent = isHit ? `${totalMs}ms — ${hitLayer.name} Hit` : `${totalMs}ms — Full Stack`;
    statusPill.style.cssText = isHit
      ? 'background:rgba(46,160,67,.15);color:#56d364;border:1px solid rgba(46,160,67,.3)'
      : 'background:rgba(218,54,51,.12);color:#f85149;border:1px solid rgba(218,54,51,.25)';
  }

  addLog('done',
    `✔ Done — ${totalMs}ms total, served by ${servingLayer}${saved > 0 ? ` (${saved}ms saved vs worst case)` : ''}`,
    `${totalMs}ms`
  );

  state.running = false;
}

// ════════════════════════════════════════════════════════
// WATERFALL CHART
// ════════════════════════════════════════════════════════

function clearWaterfall() {
  const wf = document.getElementById('waterfall');
  wf.innerHTML = '';
  document.getElementById('total-time').textContent = '—';
}

function renderWaterfall(timeline, totalMs, savedMs) {
  const wf = document.getElementById('waterfall');
  wf.innerHTML = '';

  // Find max latency for bar scaling
  const maxLatency = Math.max(...timeline.map(t => t.latency), 1);

  for (const item of timeline) {
    const row = document.createElement('div');
    row.className = 'wf-row';

    const layerName = item.layerId === 'origin'
      ? 'Origin DB'
      : LAYERS.find(l => l.id === item.layerId)?.name || item.layerId;

    const shortName = layerName.replace(' Cache', '').replace(' Server', 'Srv');
    const barPct    = item.state === 'bypassed' ? 4
                    : Math.max(4, Math.round((item.latency / maxLatency) * 96));

    const badgeLabel = item.state === 'hit'      ? 'HIT'
                     : item.state === 'miss'     ? 'MISS'
                     : item.state === 'bypassed' ? 'SKIP'
                     : item.state === 'origin'   ? 'DB CALL'
                     : item.state;

    const latLabel = item.latency > 0
      ? (item.latency >= 1000 ? `${(item.latency/1000).toFixed(1)}s` : `${item.latency}ms`)
      : '0ms';

    row.innerHTML = `
      <span class="wf-layer-name" title="${layerName}">${shortName}</span>
      <div class="wf-bar-track">
        <div class="wf-bar ${item.state}" style="width:${barPct}%"></div>
      </div>
      <span class="wf-badge ${item.state}">${badgeLabel}</span>
      <span class="wf-latency">${latLabel}</span>
    `;

    wf.appendChild(row);
  }

  // Total row
  const totalRow = document.createElement('div');
  totalRow.style.cssText = 'border-top:1px solid var(--border);margin-top:4px;padding-top:4px;display:flex;justify-content:space-between;font-size:11px;color:var(--muted)';
  totalRow.innerHTML = `<span>Total request time</span><strong style="color:var(--text)">${totalMs}ms</strong>`;
  wf.appendChild(totalRow);

  document.getElementById('total-time').textContent = `${totalMs}ms`;
}

// ════════════════════════════════════════════════════════
// EVENT LOG
// ════════════════════════════════════════════════════════

function addLog(type, msg, latency) {
  const log = document.getElementById('event-log');
  const icons = {
    hit:      '✓',
    miss:     '✗',
    write:    '↑',
    bypassed: '⊘',
    origin:   '⚡',
    done:     '✔',
    info:     'ℹ',
    scenario: '▶',
  };

  const entry = document.createElement('div');
  entry.className = `log-entry ${type}`;
  entry.innerHTML =
    `<span class="log-icon">${icons[type] || '•'}</span>` +
    `<span class="log-msg">${msg}</span>` +
    (latency ? `<span class="log-latency">${latency}</span>` : '');

  log.insertBefore(entry, log.firstChild);
  while (log.children.length > 300) log.removeChild(log.lastChild);
}

function clearLog() {
  document.getElementById('event-log').innerHTML = '';
}

// ════════════════════════════════════════════════════════
// HEADER STATS
// ════════════════════════════════════════════════════════

function updateHeaderStats() {
  document.getElementById('h-total').textContent   = state.totalRequests;
  const saved = state.totalLatencySaved;
  document.getElementById('h-saved').textContent   =
    saved >= 1000 ? `${(saved / 1000).toFixed(1)}s` : `${saved}ms`;
  const hitRate = state.totalRequests > 0
    ? Math.round((state.totalHits / state.totalRequests) * 100) + '%'
    : '—';
  document.getElementById('h-hitrate').textContent = hitRate;
}

// ════════════════════════════════════════════════════════
// UI BUILDING
// ════════════════════════════════════════════════════════

function buildLayerCards() {
  const container = document.getElementById('layers-container');
  const tpl       = document.getElementById('layer-card-tpl');

  for (const layer of LAYERS) {
    const clone = tpl.content.cloneNode(true);
    const wrapper = clone.querySelector('.layer-wrapper');
    const card    = clone.querySelector('.layer-card');

    wrapper.id = `wrapper-${layer.id}`;
    card.dataset.layer = layer.id;

    // Populate static text
    clone.querySelector('.layer-icon').textContent    = layer.icon;
    clone.querySelector('.layer-name').textContent    = layer.name;
    clone.querySelector('.layer-badge').textContent   = layer.badge;
    clone.querySelector('.layer-subtitle').textContent= layer.subtitle;
    clone.querySelector('.layer-tech').textContent    = layer.tech;

    // TTL input
    const ttlInput = clone.querySelector('.ttl-input');
    ttlInput.value = state.ttls[layer.id];
    ttlInput.addEventListener('change', e => {
      state.ttls[layer.id] = parseInt(e.target.value, 10) || 0;
    });

    // Enabled toggle
    const enabledToggle = clone.querySelector('.layer-enabled');
    enabledToggle.addEventListener('change', e => {
      state.enabled[layer.id] = e.target.checked;
    });

    // Clear button
    const clearBtn = clone.querySelector('.btn-clear-layer');
    clearBtn.addEventListener('click', () => {
      cacheClear(layer.id);
      renderLayerEntries(layer.id, null, null);
      addLog('info', `${layer.name} cache cleared.`, '');
    });

    // Wire up entries container id
    const entriesDiv = clone.querySelector('.cache-entries');
    entriesDiv.id = `entries-${layer.id}`;

    // Status pill initial state
    clone.querySelector('.layer-status-pill').className = 'layer-status-pill idle';

    container.appendChild(clone);
  }
}

function buildScenarioButtons() {
  const list = document.getElementById('scenarios-list');
  for (const sc of SCENARIOS) {
    const btn = document.createElement('button');
    btn.className = 'scenario-btn';
    btn.innerHTML =
      `<span class="scenario-label">${sc.label}</span>` +
      `<span class="scenario-desc">${sc.desc}</span>`;
    btn.addEventListener('click', () => runScenario(sc));
    list.appendChild(btn);
  }
}

// ════════════════════════════════════════════════════════
// SCENARIO RUNNER
// ════════════════════════════════════════════════════════

async function runScenario(sc) {
  if (state.running) return;

  // Flush specified layers
  if (sc.flushAll) {
    for (const layer of LAYERS) {
      cacheClear(layer.id);
      renderLayerEntries(layer.id, null, null);
    }
  } else if (sc.flushLayers) {
    for (const layerId of sc.flushLayers) {
      cacheClear(layerId);
      renderLayerEntries(layerId, null, null);
    }
  }

  // Sync UI fields to scenario request
  const r = sc.req;
  document.getElementById('req-method').value    = r.method;
  document.getElementById('req-url').value       = r.url;
  document.getElementById('req-cachekey').value  = r.appCacheKey || '';
  document.getElementById('req-query').value     = r.dbQuery     || '';
  document.getElementById('req-auth').checked    = !!r.auth;
  document.getElementById('req-nocache').checked = !!r.noStore;

  addLog('scenario', `▶ Scenario: "${sc.label}" — ${sc.desc}`, '');

  await processRequest({ ...r }, sc.ttlOverrides || {});
}

// ════════════════════════════════════════════════════════
// EVENT HANDLERS
// ════════════════════════════════════════════════════════

function collectRequest() {
  return {
    method:      document.getElementById('req-method').value,
    url:         document.getElementById('req-url').value.trim()      || 'example.com/',
    hostname:    (document.getElementById('req-url').value.trim()     || 'example.com').split('/')[0],
    appCacheKey: document.getElementById('req-cachekey').value.trim() || 'default-key',
    dbQuery:     document.getElementById('req-query').value.trim()    || 'SELECT data',
    auth:        document.getElementById('req-auth').checked,
    noStore:     document.getElementById('req-nocache').checked,
    privateCache:document.getElementById('req-auth').checked,
  };
}

function bindEvents() {
  document.getElementById('btn-send').addEventListener('click', () => {
    processRequest(collectRequest());
  });

  document.getElementById('btn-flush-all').addEventListener('click', () => {
    for (const layer of LAYERS) {
      cacheClear(layer.id);
      renderLayerEntries(layer.id, null, null);
      renderLayerStats(layer.id);
    }
    addLog('info', 'All caches flushed — cold start.', '');
  });

  document.getElementById('btn-clear-log').addEventListener('click', clearLog);
}

// ════════════════════════════════════════════════════════
// INIT
// ════════════════════════════════════════════════════════

document.addEventListener('DOMContentLoaded', () => {
  initState();
  buildLayerCards();
  buildScenarioButtons();
  bindEvents();
  updateHeaderStats();

  // Seed DNS with a resolved entry so "return visit" feels realistic
  const dnsLayer = LAYERS.find(l => l.id === 'dns');
  cacheSet('dns', 'shop.example.com', dnsLayer.dnsValueFn('shop.example.com'), 300);
  cacheSet('dns', 'api.shop.example.com', dnsLayer.dnsValueFn('api.shop.example.com'), 300);
  for (const layer of LAYERS) renderLayerEntries(layer.id, null, null);

  addLog('info', 'Simulator ready — DNS pre-seeded. Click a scenario or build your own request.', '');
});
