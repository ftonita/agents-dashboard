import fs from "node:fs";
import path from "node:path";
export type Row = Record<string, any>;
export const object = (v: any): v is Row =>
  v !== null && typeof v === "object" && !Array.isArray(v);
export const identifier = (v: any, fallback = ""): string =>
  typeof v === "string" &&
  /^[A-Za-z0-9_.-]{1,120}$/.test(v) &&
  ![".", ".."].includes(v)
    ? v
    : fallback;
export const label = (v: any, fallback = ""): string =>
  typeof v === "string"
    ? v.replace(/[\u0000-\u001f]/g, "").slice(0, 120)
    : fallback;
export const timestamp = (v: any): string =>
  typeof v === "string" && v.length <= 80 && Number.isFinite(Date.parse(v))
    ? new Date(v).toISOString()
    : "";
export function within(child: any, root: string): boolean {
  if (typeof child !== "string" || !path.isAbsolute(child)) return false;
  try {
    const rel = path.relative(root, resolveExisting(child));
    return (
      rel === "" ||
      (!rel.startsWith(".." + path.sep) &&
        rel !== ".." &&
        !path.isAbsolute(rel))
    );
  } catch {
    return false;
  }
}
export function resolveExisting(value: string): string {
  try {
    return fs.realpathSync(value);
  } catch {
    const parent = path.dirname(value);
    if (parent === value) return path.resolve(value);
    return path.join(resolveExisting(parent), path.basename(value));
  }
}
export function safeFile(file: string, boundary: string): boolean {
  const relative = path.relative(path.resolve(boundary), path.resolve(file));
  if (
    relative.startsWith(".." + path.sep) ||
    relative === ".." ||
    path.isAbsolute(relative)
  )
    return false;
  try {
    let current = path.resolve(boundary);
    if (fs.lstatSync(current).isSymbolicLink()) return false;
    for (const part of relative.split(path.sep).filter(Boolean)) {
      current = path.join(current, part);
      if (fs.lstatSync(current).isSymbolicLink()) return false;
    }
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}
export function walk(base: string, maxDepth: number, limit = 2000): string[] {
  const result: string[] = [];
  let examined = 0;
  function visit(dir: string, depth: number) {
    if (examined >= limit || depth > maxDepth) return;
    let entries: fs.Dirent[];
    try {
      if (fs.lstatSync(dir).isSymbolicLink()) return;
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (++examined > limit) break;
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) visit(file, depth + 1);
      else if (entry.isFile() && safeFile(file, base)) result.push(file);
    }
  }
  visit(base, 0);
  return result;
}
export interface Tail {
  offset: number;
  pending: Buffer;
  skipping: boolean;
  identity: string;
  size: number;
  mtime: number;
  [key: string]: any;
}
export function fresh(stat: fs.Stats): Tail {
  return {
    offset: 0,
    pending: Buffer.alloc(0),
    skipping: false,
    identity: `${stat.dev}:${stat.ino}`,
    size: stat.size,
    mtime: stat.mtimeMs,
  };
}
export function changed(state: Tail, stat: fs.Stats): boolean {
  return (
    state.identity !== `${stat.dev}:${stat.ino}` ||
    stat.size < state.offset ||
    (stat.size === state.size && stat.mtimeMs !== state.mtime)
  );
}
export function readLines(
  file: string,
  state: Tail,
  consume: (row: any) => void,
  budget = 512 * 1024,
): number {
  let fd: number | undefined;
  try {
    fd = fs.openSync(
      file,
      fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0),
    );
    const stat = fs.fstatSync(fd);
    if (`${stat.dev}:${stat.ino}` !== state.identity) return 0;
    const buffer = Buffer.alloc(
      Math.min(budget, Math.max(0, stat.size - state.offset)),
    );
    const bytes = fs.readSync(fd, buffer, 0, buffer.length, state.offset);
    state.offset += bytes;
    const data = Buffer.concat([state.pending, buffer.subarray(0, bytes)]);
    let start = 0;
    for (let i = 0; i < data.length; i++)
      if (data[i] === 10) {
        if (!state.skipping && i - start <= 128 * 1024) {
          try {
            consume(JSON.parse(data.subarray(start, i).toString("utf8")));
          } catch {
            state.errors = (state.errors || 0) + 1;
          }
        }
        state.skipping = false;
        start = i + 1;
      }
    state.pending =
      start === data.length
        ? Buffer.alloc(0)
        : Buffer.from(data.subarray(start));
    if (state.pending.length > 128 * 1024) {
      state.pending = Buffer.alloc(0);
      state.skipping = true;
    }
    state.size = stat.size;
    state.mtime = stat.mtimeMs;
    return bytes;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}
