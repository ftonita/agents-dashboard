import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { createHash } from "node:crypto";
import {
  Row,
  Tail,
  identifier,
  object,
  timestamp,
  within,
  safeFile,
  walk,
  fresh,
  changed,
  readLines,
  resolveExisting,
} from "./files.js";
import type { Snapshot, ActivitySession } from "./types.js";
import { codexGroups } from "./codex.js";
export class FileActivity {
  files = new Map<string, Tail>();
  errors = 0;
  claude: string;
  cursor: string;
  binding: string;
  invalidBinding: boolean;
  constructor(
    public root: string,
    home = os.homedir(),
    env: NodeJS.ProcessEnv = process.env,
  ) {
    this.root = resolveExisting(root);
    this.claude = path.join(
      env.CLAUDE_CONFIG_DIR || path.join(home, ".claude"),
      "projects",
    );
    this.cursor = path.join(home, ".cursor", "projects");
    this.binding = identifier(env.OFFICE_CURSOR_PROJECT);
    this.invalidBinding = !!env.OFFICE_CURSOR_PROJECT && !this.binding;
  }
  consume(s: Tail, row: any) {
    if (!object(row)) return;
    const cwd = row.cwd ?? row.projectPath;
    if (cwd !== undefined && s.allowed !== false)
      s.allowed = within(cwd, this.root);
    if (s.allowed !== true) return;
    const item = s.item,
      ts = timestamp(row.timestamp);
    if (ts) {
      item.created_at ||= ts;
      item.last_seen = ts;
    }
    const message = object(row.message) ? row.message : row,
      role = row.type || row.role || message.role;
    if (!["user", "assistant", "system", "progress"].includes(role)) return;
    s.count++;
    item.last_event = role;
    for (const block of Array.isArray(message.content) ? message.content : [])
      if (object(block)) {
        if (block.type === "tool_use") {
          item.tool_calls ||= [];
          item.tool_calls.push({
            id: String(s.count) + "-" + item.tool_calls.length,
            name: identifier(block.name),
            timestamp: ts,
          });
          item.tool_calls = item.tool_calls.slice(-50);
          const name = identifier(block.name);
          if (name && !item.tools.includes(name))
            item.tools = [...item.tools, name].slice(-30);
          item.last_event = "tool_call";
        } else if (block.type === "tool_result")
          item.last_event = "tool_result";
      }
  }
  scan(codex: Snapshot): Row {
    const sessions: ActivitySession[] = codexGroups(codex),
      adapters: Row[] = [
        { client: "codex", status: sessions.length ? "observed" : "not_found" },
      ],
      live = new Set<string>();
    let budget = 8 * 1024 * 1024;
    for (const [client, base] of [
      ["claude", this.claude],
      ["cursor", this.cursor],
    ]) {
      const paths = walk(base, 4)
        .filter((file) => {
          const parts = path.relative(base, file).split(path.sep);
          if (client === "claude")
            return (
              file.endsWith(".jsonl") &&
              (parts.length === 2 ||
                (parts.length === 4 && parts[2] === "subagents"))
            );
          return (
            [".jsonl", ".txt"].includes(path.extname(file)) &&
            parts[1] === "agent-transcripts" &&
            (parts.length === 3 || parts.length === 4)
          );
        })
        .flatMap((file) => {
          try {
            return [{ file, mtime: fs.statSync(file).mtimeMs }];
          } catch {
            return [];
          }
        })
        .sort((a, b) => b.mtime - a.mtime)
        .slice(0, 200)
        .map((item) => item.file);
      const accepted: ActivitySession[] = [];
      let unscoped = 0;
      for (const file of paths)
        try {
          live.add(file);
          if (!safeFile(file, base) || !safeFile(file, path.dirname(base)))
            continue;
          const stat = fs.statSync(file);
          let s = this.files.get(file);
          if (!s || changed(s, stat)) {
            s = fresh(stat);
            s.count = 0;
            s.allowed =
              client === "cursor" &&
              this.binding &&
              path.relative(base, file).split(path.sep)[0] === this.binding
                ? true
                : null;
            const id = identifier(
              path.basename(file, path.extname(file)),
              createHash("sha256").update(file).digest("hex").slice(0, 20),
            );
            const parent =
              client === "claude" &&
              path.basename(path.dirname(file)) === "subagents"
                ? identifier(path.basename(path.dirname(path.dirname(file))))
                : "";
            s.item = {
              id: client + ":" + id,
              session_id: id,
              client,
              parent: parent ? "claude:" + parent : null,
              created_at: "",
              last_seen: "",
              runtime_status: "unknown",
              last_event: "file_updated",
              evidence: file.endsWith(".txt")
                ? "file_metadata"
                : "transcript_records",
              tools: [],
            };
            this.files.set(file, s);
          }
          if (file.endsWith(".jsonl") && s.allowed !== false && budget > 0)
            budget -= readLines(
              file,
              s,
              (row) => this.consume(s!, row),
              Math.min(512 * 1024, budget),
            );
          if (s.allowed !== true) {
            if (s.allowed === null) unscoped++;
            continue;
          }
          accepted.push({
            ...structuredClone(s.item),
            last_seen: s.item.last_seen || stat.mtime.toISOString(),
            record_count: s.count,
            bytes: stat.size,
            caught_up:
              file.endsWith(".txt") ||
              (s.offset === stat.size && !s.pending.length),
          });
        } catch {
          this.errors++;
        }
      const unique = new Map<string, ActivitySession>();
      for (const item of accepted)
        if (!unique.has(item.id) || item.evidence === "transcript_records")
          unique.set(item.id, item);
      sessions.push(...unique.values());
      adapters.push({
        client,
        status: accepted.length
          ? "observed"
          : unscoped
            ? "needs_scope"
            : "not_found",
        unscoped_files: unscoped,
        limited: paths.length >= 200,
        invalid_binding: client === "cursor" && this.invalidBinding,
      });
    }
    for (const file of this.files.keys())
      if (!live.has(file)) this.files.delete(file);
    sessions.sort(
      (a, b) => (Date.parse(b.last_seen) || 0) - (Date.parse(a.last_seen) || 0),
    );
    for (const s of sessions)
      s.recent =
        Date.now() - Date.parse(s.last_seen) >= 0 &&
        Date.now() - Date.parse(s.last_seen) <= 120000;
    return {
      sessions: sessions.slice(0, 300),
      adapters,
      errors:
        this.errors +
        [...this.files.values()].reduce((n, s) => n + (s.errors || 0), 0),
      max_files_per_adapter: 200,
      read_bytes_per_file: 512 * 1024,
    };
  }
}
