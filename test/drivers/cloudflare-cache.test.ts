/// <reference types="@cloudflare/workers-types" />
import { describe, it, expect } from "vitest";
import CloudflareCacheDriver from "../../src/drivers/cloudflare-cache.ts";
import { testDriver } from "./utils.ts";

// Mock Cache implementation for testing
// The Cache API in wrangler's getPlatformProxy doesn't persist data in test environments
class MockCache implements Cache {
  private store = new Map<string, Response>();

  async match(
    request: RequestInfo | URL,
    _options?: CacheQueryOptions
  ): Promise<Response | undefined> {
    const url = this.getUrl(request);
    const cached = this.store.get(url);
    if (cached) {
      // Clone the response to simulate real cache behavior
      return cached.clone();
    }
    return undefined;
  }

  async put(request: RequestInfo | URL, response: Response): Promise<void> {
    const url = this.getUrl(request);
    // Clone the response to store it
    this.store.set(url, response.clone());
  }

  async delete(
    request: RequestInfo | URL,
    _options?: CacheQueryOptions
  ): Promise<boolean> {
    const url = this.getUrl(request);
    return this.store.delete(url);
  }

  // Not used but required by interface
  async add(_request: RequestInfo | URL): Promise<void> {
    throw new Error("Not implemented");
  }

  async addAll(_requests: RequestInfo[]): Promise<void> {
    throw new Error("Not implemented");
  }

  async keys(
    _request?: RequestInfo | URL,
    _options?: CacheQueryOptions
  ): Promise<readonly Request[]> {
    return [];
  }

  async matchAll(
    _request?: RequestInfo | URL,
    _options?: CacheQueryOptions
  ): Promise<readonly Response[]> {
    return [];
  }

  private getUrl(request: RequestInfo | URL): string {
    if (typeof request === "string") {
      return request;
    }
    if (request instanceof URL) {
      return request.toString();
    }
    return request.url;
  }
}

// Mock CacheStorage for testing
class MockCacheStorage {
  private caches = new Map<string, MockCache>();
  public default = new MockCache();

  async open(cacheName: string): Promise<Cache> {
    if (!this.caches.has(cacheName)) {
      this.caches.set(cacheName, new MockCache());
    }
    return this.caches.get(cacheName)!;
  }

  async has(cacheName: string): Promise<boolean> {
    return this.caches.has(cacheName);
  }

  async delete(cacheName: string): Promise<boolean> {
    return this.caches.delete(cacheName);
  }

  async keys(): Promise<string[]> {
    return [...this.caches.keys()];
  }

  async match(
    _request: RequestInfo | URL,
    _options?: MultiCacheQueryOptions
  ): Promise<Response | undefined> {
    return undefined;
  }
}

describe("drivers: cloudflare-cache", async () => {
  // Set up mock caches globally
  const mockCaches = new MockCacheStorage();
  (globalThis as any).caches = mockCaches;

  testDriver({
    driver: CloudflareCacheDriver({
      base: Math.round(Math.random() * 1_000_000).toString(16),
    }),
    additionalTests(ctx) {
      it("set/get/has/remove", async () => {
        expect(await ctx.storage.hasItem("k1")).toBe(false);
        await ctx.storage.setItem("k1", "v1");
        expect(await ctx.storage.hasItem("k1")).toBe(true);
        expect(await ctx.storage.getItem("k1")).toBe("v1");
        await ctx.storage.removeItem("k1");
        expect(await ctx.storage.hasItem("k1")).toBe(false);
        expect(await ctx.storage.getItem("k1")).toBe(null);
      });

      it("setItem with ttl option", async () => {
        await ctx.storage.setItem("ttl-key", "ttl-value", { ttl: 60 });
        expect(await ctx.storage.getItem("ttl-key")).toBe("ttl-value");
        await ctx.storage.removeItem("ttl-key");
      });

      it("raw value support", async () => {
        const value = new Uint8Array([1, 2, 3]);
        await ctx.storage.setItemRaw("raw-key", value);
        const result = await ctx.storage.getItemRaw("raw-key");
        expect(result).toBeInstanceOf(ArrayBuffer);
        expect(new Uint8Array(result as ArrayBuffer)).toEqual(value);
        await ctx.storage.removeItem("raw-key");
      });

      it("tracked keys for getKeys", async () => {
        await ctx.storage.setItem("tracked:a", "1");
        await ctx.storage.setItem("tracked:b", "2");
        const keys = await ctx.storage.getKeys("tracked");
        expect(keys.sort()).toEqual(["tracked:a", "tracked:b"].sort());
        await ctx.storage.clear("tracked");
      });

      it("clear removes all tracked keys", async () => {
        await ctx.storage.setItem("cleartest:1", "v");
        await ctx.storage.setItem("cleartest:2", "v");
        expect(await ctx.storage.getItem("cleartest:1")).toBe("v");
        // Clear all keys (no prefix - clears root mount)
        await ctx.storage.clear();
        expect(await ctx.storage.getItem("cleartest:1")).toBe(null);
        expect(await ctx.storage.getItem("cleartest:2")).toBe(null);
      });

      it("custom cache name via cacheName option", async () => {
        const customDriver = CloudflareCacheDriver({
          base: "custom",
          cacheName: "my-custom-cache",
        });
        await customDriver.setItem!("test", "value", {});
        expect(await customDriver.getItem("test")).toBe("value");
        await customDriver.removeItem!("test", {});
        await customDriver.dispose?.();
      });

      it("binding option uses provided cache", async () => {
        const customCache = new MockCache();
        const driver = CloudflareCacheDriver({
          base: "bound",
          binding: customCache as unknown as Cache,
        });
        await driver.setItem!("bound-key", "bound-value", {});
        expect(await driver.getItem("bound-key")).toBe("bound-value");
        await driver.removeItem!("bound-key", {});
        await driver.dispose?.();
      });
    },
  });
});
