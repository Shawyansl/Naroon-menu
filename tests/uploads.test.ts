import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { NextRequest } from "next/server";
import { MAX_IMAGE_BYTES, readUpload, sanitizeImage, uploadedImage } from "../src/server/uploads";
import { ApiError } from "../src/server/errors";

test("uploaded photos are resized, auto-oriented, stripped of metadata and actually converted to WebP", async () => {
  const jpeg = await sharp({ create: { width: 1800, height: 900, channels: 3, background: "red" } })
    .withMetadata({ orientation: 6 })
    .jpeg()
    .toBuffer();
  const photo = await sanitizeImage(jpeg);
  const info = await sharp(photo.data).metadata();
  assert.equal(info.format, "webp");
  assert.equal(photo.width, 800);
  assert.equal(photo.height, 1600);
  assert.equal(info.exif, undefined);
  assert.equal(info.orientation, undefined);
});

test("upload rejects scripts disguised as photos, SVG, oversized bytes and pixel bombs", async () => {
  for (const data of [
    Buffer.from("<script>alert(1)</script>"),
    Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10" /></svg>',
    ),
    Buffer.alloc(MAX_IMAGE_BYTES + 1),
  ]) {
    await assert.rejects(
      sanitizeImage(data),
      (error: unknown) => error instanceof ApiError && error.status === 400,
    );
  }
  const huge = await sharp({
    create: { width: 5000, height: 5000, channels: 3, background: "white" },
  })
    .png()
    .toBuffer();
  await assert.rejects(
    sanitizeImage(huge),
    (error: unknown) => error instanceof ApiError && error.status === 400,
  );
});

test("multipart upload parses actual file bytes and validates origin and extra fields", async () => {
  const previous = process.env.APP_ORIGIN;
  process.env.APP_ORIGIN = "http://127.0.0.1:3000";
  try {
    const png = await sharp({ create: { width: 12, height: 12, channels: 3, background: "green" } })
      .png()
      .toBuffer();
    const form = new FormData();
    form.set("file", new File([new Uint8Array(png)], "pizza.png", { type: "image/png" }));
    const request = new NextRequest("http://127.0.0.1:3000/api/admin/uploads", {
      method: "POST",
      headers: { origin: "http://127.0.0.1:3000" },
      body: form,
    });
    assert.deepEqual(await readUpload(request), png);
    const hostile = new NextRequest("http://127.0.0.1:3000/api/admin/uploads", {
      method: "POST",
      headers: { origin: "https://evil.invalid" },
      body: form,
    });
    await assert.rejects(
      readUpload(hostile),
      (error: unknown) => error instanceof ApiError && error.status === 403,
    );
    form.set("another", "ignored fields must not pass");
    await assert.rejects(
      readUpload(
        new NextRequest("http://127.0.0.1:3000/api/admin/uploads", {
          method: "POST",
          headers: { origin: "http://127.0.0.1:3000" },
          body: form,
        }),
      ),
      (error: unknown) => error instanceof ApiError && error.status === 400,
    );
  } finally {
    if (previous === undefined) delete process.env.APP_ORIGIN;
    else process.env.APP_ORIGIN = previous;
  }
});

test("image serving uses only generated identifiers and cannot traverse paths", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "narvan-upload-test-"));
  const previous = process.env.UPLOAD_DIR;
  process.env.UPLOAD_DIR = directory;
  try {
    assert.equal(await uploadedImage("../outside"), null);
    assert.equal(await uploadedImage("%2e%2e%2fsecret"), null);
    const id = randomUUID();
    const photo = await sharp({
      create: { width: 12, height: 12, channels: 3, background: "blue" },
    })
      .webp()
      .toBuffer();
    await writeFile(path.join(directory, `${id}.webp`), photo);
    assert.deepEqual(await uploadedImage(id), photo);
    assert.equal(await uploadedImage(randomUUID()), null);
  } finally {
    if (previous === undefined) delete process.env.UPLOAD_DIR;
    else process.env.UPLOAD_DIR = previous;
    await rm(directory, { recursive: true, force: true });
  }
});
