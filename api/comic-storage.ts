import { randomUUID } from "node:crypto";
import { mkdir, writeFile, readFile } from "node:fs/promises";
import { dirname, resolve, sep } from "node:path";
import { storage as gateway, type UploadFileInput } from "./lib/storage";

// Explicit single-node storage. Never silently bypass the gateway's review.
function assetPath(key: string) {
  const root = resolve(process.env.COMIC_MEDIA_DIR!);
  if (root === process.cwd() || root.startsWith(process.cwd() + sep) ||
      !/^comic\/[\w-]+\/[\w-]+\/[\w-]+\.(jpg|png|webp)$/.test(key))
    throw new Error("请使用站点目录以外的私有媒体卷和合法图片路径");
  return resolve(root, key);
}
export const storage = {
  async uploadFile(input: UploadFileInput) {
    if (!process.env.COMIC_MEDIA_DIR) return gateway.uploadFile(input);
    const key = input.fileName.replace(/\.(\w+)$/, '-' + randomUUID() + '.$1');
    const path = assetPath(key);
    await mkdir(dirname(path), { recursive: true, mode: 0o700 });
    await writeFile(path, input.fileContent, { mode: 0o600, flag: 'wx' });
    return { key, size: Buffer.byteLength(input.fileContent) };
  },
  async readFile(input: {fileKey: string}) {
    if (!process.env.COMIC_MEDIA_DIR) return gateway.readFile(input);
    return readFile(assetPath(input.fileKey));
  },
};
