import { readFile, realpath, stat } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { TextDecoder } from "node:util";
import type { SourceFile } from "@system-atlas/core";

export function createModelLoader() {
  const cached = new Map<string, SourceFile>();
  const physicalFiles = new Map<string, SourceFile>();
  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

  async function load(path: string): Promise<SourceFile> {
    const file = await realpath(path);
    const existing = cached.get(file);
    if (existing) return existing;
    if (!file.endsWith(".sysmodel")) throw new Error("目标文件必须以 .sysmodel 结尾");

    const info = await stat(file, { bigint: true });
    if (!info.isFile()) throw new Error("目标必须是普通文件");
    const key = String(info.dev) + ":" + String(info.ino);
    const physicalFile = info.ino === 0n ? undefined : physicalFiles.get(key);
    const source = physicalFile ?? { file, text: decoder.decode(await readFile(file)) };
    if (info.ino !== 0n) physicalFiles.set(key, source);
    cached.set(file, source);
    return source;
  }

  return {
    loadEntry: (path: string) => load(resolve(path)),
    loadImport: (fromFile: string, path: string) => load(resolve(dirname(fromFile), path)),
  };
}
