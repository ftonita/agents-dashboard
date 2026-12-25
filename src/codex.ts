import fs from "node:fs";
import { createHash } from "node:crypto";
import type { Agent, Snapshot, Roster } from "./types.js";
import path from "node:path";
import {
  Row,
  Tail,
  object,
  label,
  identifier,
  timestamp,
  within,
  safeFile,
  walk,
  fresh,
  changed,
  readLines,
  resolveExisting,
} from "./files.js";
export function roster(agents: Agent[]): Roster {
  const byId = new Map(agents.map((a) => [a.id, a]));
  function root(a: Agent) {
    const seen = new Set();
    while (a.parent !== null && byId.has(a.parent) && !seen.has(a.id)) {
      seen.add(a.id);
      a = byId.get(a.parent)!;
    }
    return a.id;
  }
  const recent = (a: Agent, b: Agent) =>
    (b.last_seen || b.created_at || "").localeCompare(
      a.last_seen || a.created_at || "",
    ) || b.id.localeCompare(a.id);
  const running = agents.filter((a) => a.status === "running"),
    current = [...(running.length ? running : agents)].sort(recent)[0];
  const selected = current ? root(current) : null,
    main = new Set<string>();
  for (let a of running) {
    const seen = new Set();
    main.add(a.id);
    while (a.parent !== null && byId.has(a.parent) && !seen.has(a.id)) {
      seen.add(a.id);
      a = byId.get(a.parent)!;
      main.add(a.id);
    }
  }
  if (!main.size && selected) main.add(selected);
  const occupied = new Set([...main].map((id) => byId.get(id)!.role));
  for (const a of agents)
    if (a.status === "unconfirmed" && root(a) === selected)
      occupied.add(a.role);
  const free: string[] = [],
    uncertain: string[] = [];
  for (const a of [...agents].sort(recent))
    if (!main.has(a.id) && root(a) === selected) {
      if (a.status === "idle" && !occupied.has(a.role) && !a.internal) {
        occupied.add(a.role);
        free.push(a.id);
      } else if (a.status === "unconfirmed") uncertain.push(a.id);
    }
  return { current_session: selected, main: [...main].sort(), free, uncertain };
}
export class Codex {
  files = new Map<string, Tail>();
  events: Row[] = [];
  revision = 0;
  private eventOrdinals = new WeakMap<Row, number>();
  errors = 0;
  constructor(
    public root: string,
    public base: string,
  ) {
    this.root = resolveExisting(root);
  }
  emit(a: Row, kind: string, name: string, ts: string) {
    const ordinal = (this.eventOrdinals.get(a) || 0) + 1;
    this.eventOrdinals.set(a, ordinal);
    const event_id = createHash("sha256")
      .update(JSON.stringify([a.id, ordinal, ts, kind, label(name)]))
      .digest("hex");
    if (this.events.some(event => event.event_id === event_id)) return;
    this.events.push({
      event_id,
      id: ++this.revision,
      agent: a.id,
      kind,
      name: label(name),
      timestamp: ts,
    });
    this.events = this.events.slice(-160);
  }
  consume(s: Tail, row: any, file: string) {
    if (!object(row) || !object(row.payload)) return;
    const p = row.payload;
    if (!s.agent) {
      if (row.type !== "session_meta") {
        s.allowed = false;
        return;
      }
      s.allowed = within(p.cwd, this.root);
      if (!s.allowed) return;
      const spawn =
        object(p.source) && object(p.source.subagent) ? p.source.subagent : {};
      const thread = object(spawn.thread_spawn) ? spawn.thread_spawn : {};
      const internal = !!spawn.other,
        role = identifier(
          p.agent_role,
          identifier(thread.agent_role, internal ? "guardian" : "coordinator"),
        );
      const id = identifier(
        p.id,
        createHash("sha256").update(file).digest("hex").slice(0, 20),
      );
      s.agent = {
        id,
        name: label(p.agent_nickname, label(thread.agent_nickname, role)),
        role,
        parent:
          identifier(p.parent_thread_id, identifier(thread.parent_thread_id)) ||
          null,
        created_at: timestamp(p.timestamp),
        internal,
        status: "unknown",
        task: "No turn observed",
        task_id: "",
        last_seen: "",
        tools: Object.create(null),
        skills: [],
      };
      s.calls = Object.create(null);
      return;
    }
    const a = s.agent;
    if (row.type === "session_meta") {
      if (p.id !== a.id) s.inherited = true;
      if (p.id === a.id && p.cwd !== undefined && !within(p.cwd, this.root))
        s.allowed = false;
      return;
    }
    if (!s.allowed || (p.thread_id && p.thread_id !== a.id)) return;
    if (s.inherited) {
      if (p.thread_id === a.id) s.inherited = false;
      else return;
    }
    const ts = timestamp(row.timestamp);
    if (row.type === "event_msg") {
      if (p.type === "task_started") {
        a.status = "running";
        a.task_id = identifier(p.turn_id, "unknown");
        a.task = "Codex turn " + a.task_id.slice(0, 8);
        a.tools = Object.create(null);
        a.skills = [];
        this.emit(a, "turn", "started", ts);
      } else if (["task_complete", "turn_aborted"].includes(p.type)) {
        a.status = p.type === "task_complete" ? "idle" : "aborted";
        for (const t of Object.values(a.tools) as Row[])
          if (t.status === "running") t.status = "unconfirmed";
        this.emit(a, "turn", p.type, ts);
      } else if (p.type === "item_completed" && object(p.item)) {
        const item = p.item;
        if (item.type === "CommandExecution") {
          a.tools.shell = {
            name: "shell",
            category: "tool",
            status: item.exit_code ? "failed" : "completed",
          };
          this.emit(a, "tool", "shell", ts);
        } else if (item.type === "SubAgentActivity")
          this.emit(
            a,
            "delegation",
            identifier(
              item.agent_nickname,
              identifier(item.agent_role, "subagent"),
            ),
            ts,
          );
        else if (["McpToolCall", "MCPToolCall"].includes(item.type)) {
          const name =
            "mcp." +
            identifier(item.server, "unknown") +
            "." +
            identifier(item.tool, "unknown");
          a.tools[name] = { name, category: "mcp", status: "completed" };
          this.emit(a, "mcp", name, ts);
        }
      } else return;
      a.last_seen = ts;
      return;
    }
    if (row.type !== "response_item") return;
    if (["function_call", "custom_tool_call"].includes(p.type)) {
      const name =
        (identifier(p.namespace) ? identifier(p.namespace) + "." : "") +
        identifier(p.name, "tool");
      const raw =
        typeof p.input === "string"
          ? p.input
          : typeof p.arguments === "string"
            ? p.arguments
            : "";
      const refs = [
        ...new Set(
          [...raw.matchAll(/tools\.([A-Za-z0-9_]+)\s*\(/g)].map((m) => m[1]),
        ),
      ]
        .sort()
        .slice(0, 12);
      const names = [name, ...refs];
      s.calls[identifier(p.call_id, "unknown")] = names;
      for (const n of names)
        a.tools[n] = {
          name: n.slice(0, 120),
          category: n.toLowerCase().includes("mcp") ? "mcp" : "tool",
          status: n === name ? "running" : "referenced",
        };
      for (const m of raw.matchAll(
        /(?:\.agents|\.codex)\/skills\/([\w/-]+)\/SKILL\.md/g,
      )) {
        const skill = m[1].split("/").pop();
        if (!a.skills.includes(skill)) a.skills.push(skill);
      }
      a.skills = a.skills.slice(-30);
      this.emit(a, "tool", name, ts);
      a.last_seen = ts;
    } else if (
      ["function_call_output", "custom_tool_call_output"].includes(p.type)
    ) {
      const key = identifier(p.call_id, "unknown");
      for (const n of s.calls[key] || [])
        if (a.tools[n]?.status === "running") a.tools[n].status = "completed";
      delete s.calls[key];
      a.last_seen = ts;
    }
  }
  scan(): Snapshot {
    const paths = walk(this.base, 8, 50000)
      .filter((p) => p.endsWith(".jsonl"))
      .flatMap((file) => {
        try {
          return [{ file, mtime: fs.statSync(file).mtimeMs }];
        } catch {
          return [];
        }
      })
      .sort((a, b) => b.mtime - a.mtime)
      .slice(0, 1000)
      .map((item) => item.file);
    const live = new Set(paths);
    for (const file of this.files.keys())
      if (!live.has(file)) this.files.delete(file);
    let budget = 16 * 1024 * 1024;
    for (const file of paths)
      try {
        if (!safeFile(file, this.base)) {
          this.files.delete(file);
          continue;
        }
        const stat = fs.statSync(file);
        let s = this.files.get(file);
        if (!s || changed(s, stat)) {
          s = fresh(stat);
          this.files.set(file, s);
        }
        if (s.allowed !== false && budget > 0)
          budget -= readLines(
            file,
            s,
            (row) => this.consume(s!, row, file),
            Math.min(512 * 1024, budget),
          );
      } catch {
        this.errors++;
      }
    const agents: Agent[] = [];
    for (const s of this.files.values())
      if (s.allowed && s.agent) {
        const a = structuredClone(s.agent);
        a.tools = Object.values(a.tools).slice(-30);
        if (
          a.status === "running" &&
          Date.now() - Date.parse(a.last_seen) > 120000
        )
          a.status = "unconfirmed";
        agents.push(a);
      }
    agents.sort((a, b) => b.last_seen.localeCompare(a.last_seen));
    const selection = roster(agents),
      retained = new Set([
        ...agents.slice(0, 100).map((a) => a.id),
        ...selection.main,
        ...selection.free,
        ...selection.uncertain,
      ]);
    const kept = agents.filter((a) => retained.has(a.id)),
      ids = new Set(kept.map((a) => a.id));
    return {
      revision: this.revision,
      agents: kept,
      roster: selection,
      events: this.events
        .filter((e) => ids.has(e.agent))
        .slice(-100)
        .sort((a, b) => {
          const left = Date.parse(a.timestamp), right = Date.parse(b.timestamp);
          const first = Number.isFinite(left) ? left : Infinity;
          const second = Number.isFinite(right) ? right : Infinity;
          return first === second ? a.id - b.id : first - second;
        }) as Snapshot["events"],
      adapter_errors:
        this.errors +
        [...this.files.values()].reduce((n, s) => n + (s.errors || 0), 0),
      source: "local Codex JSONL metadata adapter",
      observed_at: new Date().toISOString(),
    };
  }
}
export function codexGroups(snapshot: Snapshot) {
  const byId = new Map<string, Agent>(snapshot.agents.map((a) => [a.id, a])),
    groups = new Map<string, Agent[]>();
  for (const a of snapshot.agents) {
    let root = a;
    const seen = new Set();
    while (
      root.parent !== null &&
      byId.has(root.parent) &&
      !seen.has(root.id)
    ) {
      seen.add(root.id);
      root = byId.get(root.parent)!;
    }
    groups.set(root.id, [...(groups.get(root.id) || []), a]);
  }
  return [...groups].map(([id, agents]) => {
    const root = byId.get(id)!,
      ids = new Set(agents.map((a) => a.id));
    return {
      id: "codex:" + id,
      session_id: id,
      client: "codex",
      parent: null,
      created_at: root.created_at,
      last_seen:
        agents
          .map((a) => a.last_seen || a.created_at)
          .sort()
          .pop() || "",
      runtime_status: agents.some((a) => a.status === "running")
        ? "running"
        : root.status,
      last_event: "codex_event",
      evidence: "transcript_records",
      tools: [
        ...new Set(agents.flatMap((a) => a.tools.map((t: Row) => t.name))),
      ].sort(),
      agents,
      roster: roster(agents),
      events: snapshot.events.filter((e: Row) => ids.has(e.agent)),
    };
  });
}
