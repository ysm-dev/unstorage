/// <reference types="@cloudflare/workers-types" />
import { defineDriver, joinKeys, normalizeKey } from "./utils/index.ts";

export interface CloudflareCacheOptions {
  /**
   * Named cache to use via `caches.open()`.
   * If not specified, uses `caches.default`.
   */
  cacheName?: string;

  /** Adds prefix to all stored keys */
  base?: string;

  /**
   * Base URL for constructing internal cache keys.
   * @default "https://unstorage.local"
   */
  cacheUrl?: string;

  /**
   * Default TTL in seconds when not specified in setItem options.
   * Cache API requires Cache-Control headers for caching.
   * @default 31536000 (1 year)
   */
  defaultTTL?: number;
}

// https://developers.cloudflare.com/workers/runtime-apis/cache

const DRIVER_NAME = "cloudflare-cache";

export default defineDriver((opts: CloudflareCacheOptions = {}) => {
  const base = normalizeKey(opts.base);
  const cacheUrl = opts.cacheUrl || "https://unstorage.local";
  const defaultTTL = opts.defaultTTL ?? 31536000; // 1 year default

  // Convert storage key to cache Request URL
  const keyToRequest = (key: string): Request => {
    const fullKey = base ? joinKeys(base, key) : normalizeKey(key);
    return new Request(`${cacheUrl}/${fullKey}`);
  };

  // Get the cache instance (default or named)
  // Note: caches.default is a Cloudflare-specific extension
  const getCache = async (): Promise<Cache> => {
    if (opts.cacheName) {
      return await caches.open(opts.cacheName);
    }
    return (caches as CacheStorage & { default: Cache }).default;
  };

  return {
    name: DRIVER_NAME,
    options: opts,
    getInstance: getCache,

    async hasItem(key) {
      const cache = await getCache();
      const response = await cache.match(keyToRequest(key));
      return response !== undefined;
    },

    async getItem(key) {
      const cache = await getCache();
      const response = await cache.match(keyToRequest(key));
      return response ? await response.text() : null;
    },

    async getItemRaw(key) {
      const cache = await getCache();
      const response = await cache.match(keyToRequest(key));
      if (!response) {
        return null;
      }
      return await response.arrayBuffer();
    },

    async setItem(key, value, tOptions) {
      const cache = await getCache();
      const ttl = tOptions?.ttl ?? defaultTTL;
      const response = new Response(value, {
        headers: {
          "Content-Type": "application/octet-stream",
          "Cache-Control": `max-age=${ttl}`,
        },
      });
      await cache.put(keyToRequest(key), response);
    },

    async setItemRaw(key, value, tOptions) {
      const cache = await getCache();
      const ttl = tOptions?.ttl ?? defaultTTL;
      const response = new Response(value, {
        headers: {
          "Content-Type": "application/octet-stream",
          "Cache-Control": `max-age=${ttl}`,
        },
      });
      await cache.put(keyToRequest(key), response);
    },

    async removeItem(key) {
      const cache = await getCache();
      await cache.delete(keyToRequest(key));
    },

    getKeys(_base) {
      // Cache API does not support listing keys
      return [];
    },

    clear(_base, _opts) {
      // Cache API does not support bulk deletion
      // This is a known limitation - individual items must be deleted by key
    },
  };
});
