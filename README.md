# Cache Visualizer

Interactive simulators that help you understand caching across different layers of a system — from CPU registers to CDN edge nodes.

## Simulators

### 🧠 CPU Cache Hierarchy
Simulates L1 / L2 / L3 CPU caches, RAM, and SSD storage.
- LRU, LFU, and FIFO eviction policies
- Configurable cache sizes per layer
- Workload patterns: random, hotspot (80/20), sequential scan, cache thrashing
- Live hit-rate timeline chart

### 🌐 Application Cache Layers
Traces a real HTTP transaction through all 6 cache layers in the order a production app encounters them:
1. **Client Cache** — Browser memory & disk cache
2. **DNS Cache** — OS stub resolver, avoids recursive DNS lookup
3. **CDN Cache** — Edge PoP (Cloudflare, CloudFront, Fastly)
4. **Web Server Cache** — Nginx proxy_cache / Varnish
5. **App Server Cache** — Redis / Memcached (cache-aside pattern)
6. **Database Cache** — InnoDB Buffer Pool / pg_shared_buffers

Includes 7 pre-built scenarios demonstrating cache hits, bypasses, TTL expiry, and write-back propagation.

## Running Locally

```bash
npm install
npm run dev
# → http://localhost:3000
```

## Deployment

Deployed on [Railway](https://railway.app). The app uses [`serve`](https://github.com/vercel/serve) to serve the static files.

## Tech Stack

- Pure HTML / CSS / JavaScript — no frameworks, no build step
- `serve` for static file hosting
