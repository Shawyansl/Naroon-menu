import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import type { NextRequest } from "next/server";
import type { ImageUploadResponse } from "../lib/contracts";
import { rateLimit, requireStaff } from "./auth";
import { ApiError, invalid } from "./errors";
import { endpoint, json, requireOrigin } from "./http";

export const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
export const MAX_IMAGE_PIXELS = 24_000_000;
const MAX_MULTIPART_BYTES = MAX_IMAGE_BYTES + 64 * 1024;
const IMAGE_ID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const allowedFormats = new Set(["jpeg", "png", "webp", "gif", "heif"]);
let processing = 0;

export function uploadDirectory() {
  // Images live on a runtime volume; tracing must not package local files or secrets.
  return path.resolve(
    /* turbopackIgnore: true */ process.env.UPLOAD_DIR ||
      path.join(process.cwd(), ".local", "uploads"),
  );
}

/** Decode actual pixels, reject active formats, strip metadata and normalize orientation. */
export async function sanitizeImage(input: Buffer) {
  if (!input.length || input.length > MAX_IMAGE_BYTES) {
    throw invalid("حجم عکس باید بیشتر از صفر و حداکثر ۸ مگابایت باشد.");
  }
  if (processing >= 2) {
    throw new ApiError(
      429,
      "RATE_LIMITED",
      "پردازش عکس‌ها در حال انجام است؛ کمی بعد تلاش کنید.",
      2,
    );
  }
  processing++;
  try {
    const signature = input.subarray(0, 16);
    const raster =
      (signature[0] === 0xff && signature[1] === 0xd8 && signature[2] === 0xff) ||
      signature.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) ||
      (signature.toString("ascii", 0, 4) === "RIFF" &&
        signature.toString("ascii", 8, 12) === "WEBP") ||
      /^GIF8[79]a/.test(signature.toString("ascii", 0, 6)) ||
      (signature.toString("ascii", 4, 8) === "ftyp" &&
        /^(avif|avis|heic|heix|mif1)$/.test(signature.toString("ascii", 8, 12)));
    if (!raster) throw invalid("این فایل عکس پشتیبانی‌شده نیست؛ فایل تصویر واقعی انتخاب کنید.");
    const image = sharp(input, {
      limitInputPixels: MAX_IMAGE_PIXELS,
      animated: false,
      failOn: "error",
    });
    const metadata = await image.metadata();
    if (
      !metadata.format ||
      !allowedFormats.has(metadata.format) ||
      !metadata.width ||
      !metadata.height
    ) {
      throw invalid("این فایل عکس پشتیبانی‌شده نیست. عکس JPG، PNG، WebP، AVIF یا GIF انتخاب کنید.");
    }
    if (metadata.width * metadata.height > MAX_IMAGE_PIXELS) {
      throw invalid("ابعاد عکس بیش از حد بزرگ است؛ عکس کوچک‌تری انتخاب کنید.");
    }
    const { data, info } = await image
      .rotate()
      .resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true })
      .webp({ quality: 84 })
      .timeout({ seconds: 15 })
      .toBuffer({ resolveWithObject: true });
    return { data, width: info.width, height: info.height };
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw invalid("عکس خوانده نشد یا ابعادش بیش از حد مجاز است. عکس سالم و کوچک‌تری انتخاب کنید.");
  } finally {
    processing--;
  }
}

/** Enforce the limit on the stream too, including requests without Content-Length. */
export async function readUpload(request: NextRequest): Promise<Buffer> {
  requireOrigin(request);
  const contentType = request.headers.get("content-type") || "";
  if (!/^multipart\/form-data\s*;/i.test(contentType)) {
    throw invalid("برای بارگذاری، فایل عکس را انتخاب کنید.");
  }
  const declared = request.headers.get("content-length");
  if (declared && (!/^\d+$/.test(declared) || Number(declared) > MAX_MULTIPART_BYTES)) {
    throw invalid("حجم عکس بیش از ۸ مگابایت است.");
  }
  if (!request.body) throw invalid("فایل عکس دریافت نشد.");
  const chunks: Uint8Array[] = [];
  let length = 0;
  const reader = request.body.getReader();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > MAX_MULTIPART_BYTES) {
        await reader.cancel();
        throw invalid("حجم عکس بیش از ۸ مگابایت است.");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  let form: FormData;
  try {
    form = await new Request("http://multipart.invalid", {
      method: "POST",
      headers: { "content-type": contentType },
      body: Buffer.concat(chunks),
    }).formData();
  } catch {
    throw invalid("فایل عکس به‌درستی دریافت نشد؛ دوباره انتخاب کنید.");
  }
  const files = form.getAll("file");
  if (
    files.length !== 1 ||
    [...form.keys()].some((key) => key !== "file") ||
    !(files[0] instanceof File)
  ) {
    throw invalid("هر بار فقط یک عکس انتخاب کنید.");
  }
  if (!files[0].size || files[0].size > MAX_IMAGE_BYTES) {
    throw invalid("حجم عکس باید بیشتر از صفر و حداکثر ۸ مگابایت باشد.");
  }
  return Buffer.from(await files[0].arrayBuffer());
}

export const postUpload = endpoint(async (request) => {
  const owner = await requireStaff(request, true);
  requireOrigin(request);
  await rateLimit(`image-upload:${owner.id}`, 20, 60);
  const input = await readUpload(request);
  const image = await sanitizeImage(input);
  const id = randomUUID();
  const directory = uploadDirectory();
  await mkdir(directory, { recursive: true, mode: 0o750 });
  await writeFile(path.join(directory, `${id}.webp`), image.data, { flag: "wx", mode: 0o640 });
  const result: ImageUploadResponse = {
    imageUrl: `/api/images/${id}`,
    width: image.width,
    height: image.height,
  };
  return json(result, 201);
});

export async function uploadedImage(id: string): Promise<Buffer | null> {
  if (!IMAGE_ID.test(id)) return null;
  try {
    return await readFile(path.join(uploadDirectory(), `${id}.webp`));
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "ENOENT")
      return null;
    throw error;
  }
}
