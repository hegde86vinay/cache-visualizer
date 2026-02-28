/**
 * cache.js — Core cache data structures with LRU, LFU, and FIFO eviction policies
 */

class CacheEntry {
  constructor(key, value) {
    this.key = key;
    this.value = value;
    this.freq = 1;
    this.insertedAt = Date.now();
    this.lastAccessed = Date.now();
  }
}

// ── Doubly-linked list node (used by LRU) ─────────────────────────────────
class DLNode {
  constructor(key = null, value = null) {
    this.key = key;
    this.value = value;
    this.prev = null;
    this.next = null;
  }
}

// ── LRU Cache ─────────────────────────────────────────────────────────────
class LRUCache {
  constructor(capacity) {
    this.capacity = capacity;
    this.map = new Map(); // key -> DLNode
    // Sentinel head (MRU side) and tail (LRU side)
    this.head = new DLNode();
    this.tail = new DLNode();
    this.head.next = this.tail;
    this.tail.prev = this.head;
  }

  _remove(node) {
    node.prev.next = node.next;
    node.next.prev = node.prev;
  }

  _insertFront(node) {
    node.next = this.head.next;
    node.prev = this.head;
    this.head.next.prev = node;
    this.head.next = node;
  }

  get(key) {
    if (!this.map.has(key)) return null;
    const node = this.map.get(key);
    node.value.lastAccessed = Date.now();
    node.value.freq++;
    this._remove(node);
    this._insertFront(node);
    return node.value;
  }

  put(key, value) {
    let evicted = null;
    if (this.map.has(key)) {
      this._remove(this.map.get(key));
    } else if (this.map.size >= this.capacity) {
      // Evict LRU (tail side)
      const lruNode = this.tail.prev;
      evicted = lruNode.value;
      this._remove(lruNode);
      this.map.delete(lruNode.key);
    }
    const node = new DLNode(key, value);
    this._insertFront(node);
    this.map.set(key, node);
    return evicted;
  }

  delete(key) {
    if (!this.map.has(key)) return false;
    this._remove(this.map.get(key));
    this.map.delete(key);
    return true;
  }

  has(key) { return this.map.has(key); }
  get size() { return this.map.size; }

  entries() {
    const result = [];
    let cur = this.head.next;
    while (cur !== this.tail) {
      result.push({ key: cur.key, entry: cur.value });
      cur = cur.next;
    }
    return result; // MRU -> LRU order
  }
}

// ── LFU Cache ─────────────────────────────────────────────────────────────
class LFUCache {
  constructor(capacity) {
    this.capacity = capacity;
    this.keyMap = new Map();    // key -> CacheEntry
    this.freqMap = new Map();   // freq -> Set of keys (insertion-ordered)
    this.minFreq = 0;
  }

  _incrFreq(key) {
    const entry = this.keyMap.get(key);
    const oldFreq = entry.freq;
    entry.freq++;
    entry.lastAccessed = Date.now();
    this.freqMap.get(oldFreq).delete(key);
    if (this.freqMap.get(oldFreq).size === 0) {
      this.freqMap.delete(oldFreq);
      if (this.minFreq === oldFreq) this.minFreq = oldFreq + 1;
    }
    if (!this.freqMap.has(entry.freq)) this.freqMap.set(entry.freq, new Set());
    this.freqMap.get(entry.freq).add(key);
  }

  get(key) {
    if (!this.keyMap.has(key)) return null;
    this._incrFreq(key);
    return this.keyMap.get(key);
  }

  put(key, value) {
    if (this.capacity === 0) return null;
    let evicted = null;
    if (this.keyMap.has(key)) {
      this.keyMap.get(key).value = value.value;
      this._incrFreq(key);
      return null;
    }
    if (this.keyMap.size >= this.capacity) {
      const minSet = this.freqMap.get(this.minFreq);
      const evictKey = minSet.values().next().value;
      minSet.delete(evictKey);
      if (minSet.size === 0) this.freqMap.delete(this.minFreq);
      evicted = this.keyMap.get(evictKey);
      this.keyMap.delete(evictKey);
    }
    this.keyMap.set(key, value);
    if (!this.freqMap.has(1)) this.freqMap.set(1, new Set());
    this.freqMap.get(1).add(key);
    this.minFreq = 1;
    return evicted;
  }

  delete(key) {
    if (!this.keyMap.has(key)) return false;
    const freq = this.keyMap.get(key).freq;
    this.keyMap.delete(key);
    this.freqMap.get(freq).delete(key);
    if (this.freqMap.get(freq).size === 0) this.freqMap.delete(freq);
    return true;
  }

  has(key) { return this.keyMap.has(key); }
  get size() { return this.keyMap.size; }

  entries() {
    const result = [];
    for (const [key, entry] of this.keyMap) {
      result.push({ key, entry });
    }
    // Sort by freq desc, then by lastAccessed desc
    result.sort((a, b) => b.entry.freq - a.entry.freq || b.entry.lastAccessed - a.entry.lastAccessed);
    return result;
  }
}

// ── FIFO Cache ────────────────────────────────────────────────────────────
class FIFOCache {
  constructor(capacity) {
    this.capacity = capacity;
    this.map = new Map(); // preserves insertion order
  }

  get(key) {
    if (!this.map.has(key)) return null;
    const entry = this.map.get(key);
    entry.lastAccessed = Date.now();
    entry.freq++;
    return entry;
  }

  put(key, value) {
    let evicted = null;
    if (this.map.has(key)) {
      this.map.delete(key); // reinsert to update
    } else if (this.map.size >= this.capacity) {
      // Evict oldest (first inserted)
      const firstKey = this.map.keys().next().value;
      evicted = this.map.get(firstKey);
      this.map.delete(firstKey);
    }
    this.map.set(key, value);
    return evicted;
  }

  delete(key) {
    return this.map.delete(key);
  }

  has(key) { return this.map.has(key); }
  get size() { return this.map.size; }

  entries() {
    const result = [];
    for (const [key, entry] of this.map) {
      result.push({ key, entry });
    }
    return result;
  }
}

// ── Unbounded Map (for RAM layer) ─────────────────────────────────────────
class UnboundedCache {
  constructor() {
    this.map = new Map();
  }

  get(key) {
    if (!this.map.has(key)) return null;
    const entry = this.map.get(key);
    entry.lastAccessed = Date.now();
    entry.freq++;
    return entry;
  }

  put(key, value) {
    this.map.set(key, value);
    return null;
  }

  delete(key) { return this.map.delete(key); }
  has(key) { return this.map.has(key); }
  get size() { return this.map.size; }

  entries() {
    const result = [];
    for (const [key, entry] of this.map) {
      result.push({ key, entry });
    }
    return result;
  }
}

// ── Factory ───────────────────────────────────────────────────────────────
function makeCache(policy, capacity) {
  switch (policy) {
    case 'LRU':  return new LRUCache(capacity);
    case 'LFU':  return new LFUCache(capacity);
    case 'FIFO': return new FIFOCache(capacity);
    default:     return new LRUCache(capacity);
  }
}
