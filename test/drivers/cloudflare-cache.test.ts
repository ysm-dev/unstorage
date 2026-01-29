/// <reference types="@cloudflare/workers-types" />
import { describe, it, expect, afterAll } from "vitest";
import { createStorage } from "../../src/index.ts";
import CloudflareCache from "../../src/drivers/cloudflare-cache.ts";
import { getPlatformProxy } from "wrangler";

/**
 * Note: The Cloudflare Cache API is not fully simulated in wrangler's getPlatformProxy().
 * cache.put() completes without error but cache.match() always returns undefined.
 * This is a known limitation of local development testing.
 *
 * These tests verify:
 * 1. The driver initializes correctly
 * 2. Methods don't throw errors
 * 3. The API contract is correct
 *
 * Full integration testing requires deployment to a real Cloudflare Worker.
 */
describe("drivers: cloudflare-cache", async () => {
  const cfProxy = await getPlatformProxy();
  (globalThis as any).__env__ = cfProxy.env;
  // Set up the caches global for Cache API
  (globalThis as any).caches = cfProxy.caches;

  afterAll(async () => {
    (globalThis as any).__env__ = undefined;
    (globalThis as any).caches = undefined;
    await cfProxy.dispose();
  });

  const storage = createStorage({
    driver: CloudflareCache({
      base: "test",
      cacheName: "unstorage-test",
    }),
  });

  it("initializes without error", () => {
    expect(storage).toBeDefined();
  });

  it("setItem completes without error", async () => {
    // In local dev, this completes but doesn't persist
    await expect(storage.setItem("key1", "value1")).resolves.not.toThrow();
  });

  it("getItem returns null (cache not persisted in local dev)", async () => {
    await storage.setItem("key2", "value2");
    // Due to wrangler limitation, cache.match() returns undefined
    const result = await storage.getItem("key2");
    expect(result).toBe(null);
  });

  it("hasItem returns false (cache not persisted in local dev)", async () => {
    await storage.setItem("key3", "value3");
    const result = await storage.hasItem("key3");
    expect(result).toBe(false);
  });

  it("removeItem completes without error", async () => {
    await expect(storage.removeItem("key4")).resolves.not.toThrow();
  });

  it("getKeys returns empty array (API limitation)", async () => {
    const keys = await storage.getKeys();
    expect(keys).toEqual([]);
  });

  it("clear completes without error (no-op)", async () => {
    await expect(storage.clear()).resolves.not.toThrow();
  });

  it("supports TTL option", async () => {
    // Verify TTL option doesn't cause errors
    await expect(
      storage.setItem("ttl-key", "value", { ttl: 60 })
    ).resolves.not.toThrow();
  });

  it("works with default cache (caches.default)", async () => {
    const defaultStorage = createStorage({
      driver: CloudflareCache({ base: "default-test" }),
    });
    await expect(
      defaultStorage.setItem("default:key", "value")
    ).resolves.not.toThrow();
  });

  it("getInstance returns cache object", async () => {
    const driver = CloudflareCache({ cacheName: "test-cache" });
    const instance = await driver.getInstance?.();
    expect(instance).toBeDefined();
    expect(typeof instance?.match).toBe("function");
    expect(typeof instance?.put).toBe("function");
    expect(typeof instance?.delete).toBe("function");
  });
});
