/// <reference types="@cloudflare/workers-types" />
import { defineDriver, normalizeKey, joinKeys } from "./utils/index.ts";

export interface CloudflareCacheOptions {
  /**
   * Optional prefix to use for all keys. Can be used for namespacing.
   */
  base?: string;

  /**
   * Base URL to use for cache keys.
   * Cache API requires fully-qualified URLs as keys.
   * @default "https://cache.unstorage.local"
   */
  baseURL?: string;

  /**
   * Optional cache name to use with `caches.open()`.
   * If not provided, `caches.default` is used.
   */
  cacheName?: string;

  /**
   * Default TTL for all items in seconds.
   * Sets `Cache-Control: s-maxage=<ttl>` on cached responses.
   */
  ttl?: number;

  /**
   * Binding to the Cache instance.
   * Useful for testing or when you already have a Cache reference.
   */
  binding?: Cache;
}

const DRIVER_NAME = "cloudflare-cache";

export default defineDriver<CloudflareCacheOptions, Cache>((opts = {}) => {
  const base = normalizeKey(opts.base);
  const baseURL = opts.baseURL || "https://cache.unstorage.local";

  const r = (...keys: string[]) => joinKeys(base, ...keys);

  // Build a cache key URL from a storage key
  const buildCacheKey = (key: string): Request => {
    // Convert key separators to URL path segments
    const path = key.replace(/:/g, "/");
    const url = `${baseURL}/${path}`;
    // Cache API requires GET method for cache.put
    return new Request(url, { method: "GET" });
  };

  let _cache: Cache | undefined;

  const getCache = async (): Promise<Cache> => {
    if (_cache) {
      return _cache;
    }
    if (opts.binding) {
      _cache = opts.binding;
      return _cache;
    }
    if (opts.cacheName) {
      _cache = await caches.open(opts.cacheName);
    } else {
      // Cloudflare Workers provides caches.default as the default cache
      // This is not part of the standard CacheStorage interface
      _cache = (caches as CacheStorage & { default: Cache }).default;
    }
    return _cache!;
  };

  // Track keys for getKeys/clear support (best-effort, local to this instance)
  const trackedKeys = new Set<string>();

  return {
    name: DRIVER_NAME,
    options: opts,
    getInstance: () => _cache!,
    async hasItem(key) {
      const cache = await getCache();
      const cacheKey = buildCacheKey(r(key));
      const response = await cache.match(cacheKey);
      return response !== undefined;
    },
    async getItem(key) {
      const cache = await getCache();
      const cacheKey = buildCacheKey(r(key));
      const response = await cache.match(cacheKey);
      if (!response) {
        return null;
      }
      return response.text();
    },
    async getItemRaw(key) {
      const cache = await getCache();
      const cacheKey = buildCacheKey(r(key));
      const response = await cache.match(cacheKey);
      if (!response) {
        return null;
      }
      return response.arrayBuffer();
    },
    async setItem(key, value, tOptions) {
      const cache = await getCache();
      const fullKey = r(key);
      const cacheKey = buildCacheKey(fullKey);

      const ttl = tOptions?.ttl ?? opts.ttl;
      const headers: HeadersInit = {
        "Content-Type": "application/octet-stream",
      };
      if (ttl) {
        headers["Cache-Control"] = `s-maxage=${ttl}`;
      }

      const response = new Response(value, { headers });
      await cache.put(cacheKey, response);
      trackedKeys.add(fullKey);
    },
    async setItemRaw(key, value, tOptions) {
      const cache = await getCache();
      const fullKey = r(key);
      const cacheKey = buildCacheKey(fullKey);

      const ttl = tOptions?.ttl ?? opts.ttl;
      const headers: HeadersInit = {
        "Content-Type": "application/octet-stream",
      };
      if (ttl) {
        headers["Cache-Control"] = `s-maxage=${ttl}`;
      }

      const response = new Response(value, { headers });
      await cache.put(cacheKey, response);
      trackedKeys.add(fullKey);
    },
    async removeItem(key) {
      const cache = await getCache();
      const fullKey = r(key);
      const cacheKey = buildCacheKey(fullKey);
      await cache.delete(cacheKey);
      trackedKeys.delete(fullKey);
    },
    async getKeys(_base) {
      // Cache API does not support listing keys
      // Return tracked keys filtered by base (best-effort)
      const prefix = _base ? r(_base) : base;
      const keys = [...trackedKeys];
      if (prefix) {
        return keys
          .filter((key) => key.startsWith(prefix))
          .map((key) => (base ? key.slice(base.length + 1) : key));
      }
      return keys.map((key) => (base ? key.slice(base.length + 1) : key));
    },
    async clear(_base) {
      const cache = await getCache();
      const prefix = _base ? r(_base) : base;
      const keysToDelete = prefix
        ? [...trackedKeys].filter((key) => key.startsWith(prefix))
        : [...trackedKeys];

      await Promise.all(
        keysToDelete.map(async (key) => {
          const cacheKey = buildCacheKey(key);
          await cache.delete(cacheKey);
          trackedKeys.delete(key);
        })
      );
    },
    dispose() {
      trackedKeys.clear();
      _cache = undefined;
    },
  };
});
