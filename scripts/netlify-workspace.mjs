import { cp, mkdir, mkdtemp, readFile, realpath, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = await realpath(fileURLToPath(new URL("../", import.meta.url)));
const temporaryBase = resolve(process.argv[2] || tmpdir());
await mkdir(temporaryBase, { recursive: true });
const workspace = await mkdtemp(join(temporaryBase, "narvan-netlify-"));
// Build outside the repository: nested Git/workspace detection can otherwise
// make CLI deployment look for functions in the parent project.
for (const name of [
  "package.json",
  "package-lock.json",
  "next.config.ts",
  "tsconfig.json",
  "netlify.toml",
  "src",
  "public",
  "netlify",
]) {
  await cp(resolve(root, name), join(workspace, name), { recursive: true });
}
const state = JSON.parse(await readFile(join(root, ".netlify", "state.json"), "utf8"));
if (typeof state.siteId !== "string") throw new Error("Link this project to Netlify first");
await mkdir(join(workspace, ".netlify"));
await writeFile(
  join(workspace, ".netlify", "state.json"),
  JSON.stringify({ siteId: state.siteId }),
);
// No dotenv files, databases, SMS outboxes, upload files or agent config copied.
console.log(workspace);
