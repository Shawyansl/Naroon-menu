import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { getStore } from "@netlify/blobs";

export function uploadDirectory() {
  return path.resolve(
    /* turbopackIgnore: true */ process.env.UPLOAD_DIR ||
      path.join(process.cwd(), ".local", "uploads"),
  );
}

function photoStore() {
  // Production uses an explicitly configured stable store. Unconfigured
  // previews get a deploy-scoped namespace and cannot overwrite production photos.
  const namespace =
    process.env.IMAGE_STORE_NAMESPACE || `preview-${process.env.DEPLOY_ID || "local"}`;
  if (!/^[a-zA-Z0-9-]{1,48}$/.test(namespace)) throw new Error("Invalid image store namespace");
  return getStore({ name: `menu-photos-${namespace}`, consistency: "strong" });
}

export async function savePhoto(id: string, data: Buffer) {
  if (process.env.IMAGE_STORAGE === "netlify") {
    const result = await photoStore().set(`${id}.webp`, new Uint8Array(data).buffer, {
      onlyIfNew: true,
    });
    if (!result.modified) throw new Error("Image identifier already exists");
    return;
  }
  const directory = uploadDirectory();
  await mkdir(directory, { recursive: true, mode: 0o750 });
  await writeFile(path.join(directory, `${id}.webp`), data, { flag: "wx", mode: 0o640 });
}

export async function readPhoto(id: string): Promise<Buffer | null> {
  if (process.env.IMAGE_STORAGE === "netlify") {
    const data = await photoStore().get(`${id}.webp`, { type: "arrayBuffer" });
    return data === null ? null : Buffer.from(data);
  }
  try {
    return await readFile(path.join(uploadDirectory(), `${id}.webp`));
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "ENOENT")
      return null;
    throw error;
  }
}
