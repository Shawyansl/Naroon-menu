import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { setEnvironmentContext } from "@netlify/blobs";
import { readPhoto, savePhoto } from "../src/server/image-storage";

test("Netlify photo storage persists bytes and isolates preview namespaces", async () => {
  const keys = ["IMAGE_STORAGE", "IMAGE_STORE_NAMESPACE", "DEPLOY_ID"];
  const previous = keys.map((key) => process.env[key]);
  const originalFetch = globalThis.fetch;
  const objects = new Map<string, ArrayBuffer>();
  const id = randomUUID();
  const photo = Buffer.from("sanitized-webp-test-bytes");
  Object.assign(process.env, { IMAGE_STORAGE: "netlify", IMAGE_STORE_NAMESPACE: "production" });
  setEnvironmentContext({
    siteID: "test-site",
    token: "test-token",
    edgeURL: "https://blobs.test",
    uncachedEdgeURL: "https://blobs.test",
  });
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    assert.ok(url.startsWith("https://blobs.test/"));
    if (init?.method?.toLowerCase() === "put") {
      assert.equal(new Headers(init.headers).get("if-none-match"), "*");
      if (objects.has(url)) return new Response(null, { status: 412 });
      objects.set(url, init.body as ArrayBuffer);
      return new Response(null, { status: 200, headers: { etag: '"test-etag"' } });
    }
    const data = objects.get(url);
    return data ? new Response(data) : new Response(null, { status: 404 });
  };
  try {
    await savePhoto(id, photo);
    assert.deepEqual(await readPhoto(id), photo);
    await assert.rejects(savePhoto(id, Buffer.from("replacement")), /already exists/);
    delete process.env.IMAGE_STORE_NAMESPACE;
    process.env.DEPLOY_ID = "test-preview";
    assert.equal(await readPhoto(id), null);
    await savePhoto(id, Buffer.from("preview"));
    process.env.IMAGE_STORE_NAMESPACE = "production";
    assert.deepEqual(await readPhoto(id), photo);
  } finally {
    globalThis.fetch = originalFetch;
    setEnvironmentContext({});
    keys.forEach((key, index) => {
      if (previous[index] === undefined) delete process.env[key];
      else process.env[key] = previous[index];
    });
  }
});

test("Netlify deploy migrations match the verified Docker schema", async () => {
  const pairs = [
    ["001_initial", "20261207000000_initial"],
    ["002_customer_accounts", "20261207000100_customer-accounts"],
    ["003_fulfillment", "20261207000200_fulfillment"],
  ];
  for (const [docker, netlify] of pairs)
    assert.equal(
      await readFile(`db/migrations/${docker}.sql`, "utf8"),
      await readFile(`netlify/database/migrations/${netlify}.sql`, "utf8"),
    );
});
