import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { Row, resolveExisting, safeFile } from "./files.js";
import { Codex } from "./codex.js";
import { FileActivity } from "./activity.js";
import { inventory } from "./workspace.js";
import { KnowledgeMonitor } from "./knowledge.js";
export class Monitor {
  knowledge: KnowledgeMonitor;
  codex: Codex;
  activity: FileActivity;
  data: Row = {};
  timer?: NodeJS.Timeout;
  busy = false;
  constructor(
    public root: string,
    home = os.homedir(),
    env: NodeJS.ProcessEnv = process.env,
  ) {
    this.root = resolveExisting(root);
    this.codex = new Codex(
      this.root,
      path.join(env.CODEX_HOME || path.join(home, ".codex"), "sessions"),
    );
    this.activity = new FileActivity(this.root, home, env);
    this.knowledge = new KnowledgeMonitor(this.root);
  }
  async refresh() {
    if (this.busy) return;
    this.busy = true;
    try {
      const result: Row = this.codex.scan();
      result.project = path.basename(this.root);
      result.workspace = this.root;
      result.inventory = inventory(this.root);
      await this.labels(result);
      const configured = new Map(
        result.inventory.agents.map((a: Row) => [a.name, a]),
      );
      for (const a of result.agents)
        a.configuration = configured.get(a.role) || {};
      result.activity = this.activity.scan(
        result as import("./types.js").Snapshot,
      );
      result.knowledge = this.knowledge.scan(result);
      result.limitations = [
        "Локальные файлы Codex, Claude Code и Cursor читаются без AI. Данные появляются после записи клиентом.",
        "Запись события не подтверждает открытое окно или работающий процесс.",
        "У Claude Code и Cursor статус выполнения неизвестен.",
        "Cursor без cwd/projectPath требует OFFICE_CURSOR_PROJECT с именем каталога проекта.",
        "Конфигурация на диске не подтверждает доступность ресурсов в клиенте.",
        "Промпты, аргументы, результаты и текст переписки скрыты.",
        "Без свежих событий running через 120 секунд становится unconfirmed.",
        "Подписи задач SQLite доступны в Node.js с модулем node:sqlite.",
      ];
      this.data = result;
    } catch {
      this.data.collection_error = true;
    } finally {
      this.busy = false;
    }
  }
  async labels(result: Row) {
    const file = path.join(this.root, ".runtime/labels.sqlite3");
    if (!safeFile(file, this.root)) return;
    let db: any;
    try {
      const moduleName = "node:sqlite";
      const { DatabaseSync } = await import(moduleName);
      db = new DatabaseSync(file, { readOnly: true });
      const stmt = db.prepare(
        "SELECT title FROM labels WHERE session=? AND turn=?",
      );
      for (const a of result.agents) {
        const row = stmt.get(a.id, a.task_id);
        if (row && typeof row.title === "string")
          a.task = row.title.slice(0, 160);
      }
    } catch {
    } finally {
      db?.close();
    }
  }
  async start() {
    await this.refresh();
    this.timer = setInterval(() => void this.refresh(), 1000);
  }
  stop() {
    if (this.timer) clearInterval(this.timer);
  }
}
export async function createServer(
  root: string,
  options: {
    home?: string;
    env?: NodeJS.ProcessEnv;
    assets?: string;
    otlp?: boolean;
  } = {},
) {
  const monitor = new Monitor(root, options.home, options.env);
  await monitor.start();
  const assets =
    options.assets || fileURLToPath(new URL("./web/", import.meta.url));
  const server = http.createServer((req, res) => {
    const hostname = req.headers.host || "";
    if (!/^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/.test(hostname)) {
      res.writeHead(400);
      res.end("Invalid host");
      return;
    }
    const send = (status: number, value: any) => {
      res.writeHead(status, {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      });
      res.end(JSON.stringify(value));
    };
    if (req.url === "/v1/traces" && options.otlp && req.method === "POST") {
      const origin = req.headers.origin;
      if (origin && origin !== `http://${hostname}`) {
        send(403, { error: "Invalid origin" });
        return;
      }
      if (
        !/^application\/json(?:;|$)/i.test(req.headers["content-type"] || "")
      ) {
        send(415, { error: "Use OTLP HTTP JSON" });
        return;
      }
      let size = 0,
        body: Buffer[] = [],
        rejected = false;
      req.setTimeout(3000, () => req.destroy());
      req.on("data", (chunk) => {
        size += chunk.length;
        if (size > 131072) {
          if (!rejected) send(413, { error: "Body exceeds 128 KiB" });
          rejected = true;
        } else body.push(Buffer.from(chunk));
      });
      req.on("end", () => {
        if (rejected) return;
        try {
          monitor.knowledge.ingestOtlp(
            JSON.parse(Buffer.concat(body).toString("utf8")),
          );
          send(200, {});
        } catch {
          send(400, { error: "Invalid OTLP retrieval JSON" });
        }
      });
      return;
    }
    if (req.method !== "GET" && req.method !== "HEAD") {
      send(405, { error: "Read-only API" });
      return;
    }
    let url: URL;
    try {
      url = new URL(req.url || "/", "http://localhost");
    } catch {
      send(400, { error: "Invalid URL" });
      return;
    }
    if (url.pathname === "/api/health") {
      send(200, {
        status: "ok",
        project: path.basename(monitor.root),
        workspace: monitor.root,
      });
      return;
    }
    if (url.pathname === "/api/snapshot") {
      send(200, monitor.data);
      return;
    }
    let name = "";
    try {
      name = decodeURIComponent(url.pathname);
    } catch {
      send(400, { error: "Invalid URL" });
      return;
    }
    const file = path.resolve(assets, name === "/" ? "index.html" : "." + name);
    if (
      (name !== "/" && !name.startsWith("/assets/")) ||
      !safeFile(file, assets)
    ) {
      send(404, { error: "Not found" });
      return;
    }
    const types: Row = {
      ".html": "text/html; charset=utf-8",
      ".js": "text/javascript; charset=utf-8",
      ".css": "text/css; charset=utf-8",
      ".svg": "image/svg+xml",
      ".woff2": "font/woff2",
    };
    res.writeHead(200, {
      "Content-Type": types[path.extname(file)] || "application/octet-stream",
      "X-Content-Type-Options": "nosniff",
    });
    if (req.method === "HEAD") {
      res.end();
      return;
    }
    const stream = fs.createReadStream(file);
    stream.on("error", () => res.destroy());
    stream.pipe(res);
  });
  server.on("close", () => monitor.stop());
  return { server, monitor };
}
