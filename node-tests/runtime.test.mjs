import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { Codex, roster, codexGroups } from "../dist/codex.js";
import { FileActivity } from "../dist/activity.js";
import { inventory, settings } from "../dist/workspace.js";
import { createServer } from "../dist/server.js";
const fixtures = [];
function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "office-ts-"));
  fixtures.push(dir);
  return dir;
}
function write(file, rows) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, rows.map((r) => JSON.stringify(r) + "\n").join(""));
  return file;
}
const meta = (id, cwd, parent) => ({
  type: "session_meta",
  payload: { id, cwd, parent_thread_id: parent },
});
const event = (type, extra = {}) => ({
  type: "event_msg",
  timestamp: new Date().toISOString(),
  payload: { type, ...extra },
});
const empty = () => ({
  agents: [],
  events: [],
  revision: 0,
  roster: roster([]),
  adapter_errors: 0,
  source: "",
  observed_at: "",
});
function request(port, url = "/", options = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { hostname: "127.0.0.1", port, path: url, ...options },
      (res) => {
        let body = "";
        res.on("data", (data) => (body += data));
        res.on("end", () => resolve({ status: res.statusCode, body }));
      },
    );
    req.on("error", reject);
    req.end();
  });
}
const listen = (server) =>
  new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve(server.address().port));
  });
function run(args, cwd) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, args, {
      cwd,
      env: { ...process.env, CODEX_HOME: path.join(cwd, "empty") },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "",
      err = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("close", (code) => resolve({ code, out, err }));
  });
}
test.after(() => {
  for (const dir of fixtures) fs.rmSync(dir, { recursive: true, force: true });
});
test("Codex scopes sessions, resolves hierarchy and exports only metadata", () => {
  const root = fixture(),
    logs = path.join(root, "logs");
  write(path.join(logs, "one.jsonl"), [
    meta("one", root),
    event("task_started", { turn_id: "turn" }),
    {
      type: "response_item",
      timestamp: new Date().toISOString(),
      payload: {
        type: "function_call",
        name: "exec",
        call_id: "call",
        arguments:
          "PRIVATE_SENTINEL tools.mcp__office__office_snapshot( .agents/skills/office-workflow/SKILL.md",
      },
    },
    {
      type: "response_item",
      payload: {
        type: "function_call_output",
        call_id: "call",
        output: "PRIVATE_SENTINEL",
      },
    },
  ]);
  write(path.join(logs, "child.jsonl"), [
    meta("child", root, "one"),
    event("task_started"),
  ]);
  write(path.join(logs, "outside.jsonl"), [
    meta("outside", root + "-other"),
    event("task_started"),
  ]);
  const collector = new Codex(root, logs),
    snapshot = collector.scan(),
    group = codexGroups(snapshot)[0];
  assert.deepEqual(
    new Set(snapshot.agents.map((a) => a.id)),
    new Set(["one", "child"]),
  );
  assert.equal(group.agents.length, 2);
  assert.equal(
    snapshot.agents
      .find((a) => a.id === "one")
      .tools.find((t) => t.name === "exec").status,
    "completed",
  );
  assert(!JSON.stringify(snapshot).includes("PRIVATE_SENTINEL"));
  assert(
    snapshot.agents
      .find((a) => a.id === "one")
      .skills.includes("office-workflow"),
  );
  const revision = snapshot.revision;
  assert.equal(collector.scan().revision, revision);
});
test("Codex partial writes, malformed records and atomic replacements revalidate scope", () => {
  const root = fixture(),
    logs = path.join(root, "logs"),
    file = write(path.join(logs, "one.jsonl"), [meta("one", root)]),
    collector = new Codex(root, logs);
  collector.scan();
  const line = JSON.stringify(event("task_started", { turn_id: "partial" }));
  fs.appendFileSync(file, line.slice(0, 20));
  assert.equal(collector.scan().agents[0].status, "unknown");
  fs.appendFileSync(file, line.slice(20) + "\n[]\n{bad}\n");
  assert.equal(collector.scan().agents[0].task_id, "partial");
  const replacement = write(path.join(logs, "new.tmp"), [
    meta("foreign", root + "-foreign"),
    event("task_started", {
      turn_id: "PRIVATE_SENTINEL",
      padding: "x".repeat(1000),
    }),
  ]);
  fs.renameSync(replacement, file);
  assert.equal(collector.scan().agents.length, 0);
  fs.appendFileSync(
    file,
    JSON.stringify(event("task_started", { turn_id: "FOREIGN_APPEND" })) + "\n",
  );
  assert(!JSON.stringify(collector.scan()).includes("FOREIGN_APPEND"));
});
test("Codex excludes symlinks, inherited turns and handles tools named __proto__", () => {
  const root = fixture(),
    logs = path.join(root, "logs");
  const file = write(path.join(logs, "one.jsonl"), [
    meta("one", root),
    meta("parent", root),
    event("task_started", { turn_id: "inherited" }),
    {
      type: "event_msg",
      payload: { type: "thread_settings_applied", thread_id: "one" },
    },
    event("task_started", { turn_id: "own" }),
    {
      type: "response_item",
      payload: {
        type: "function_call",
        name: "__proto__",
        call_id: "__proto__",
      },
    },
  ]);
  const collector = new Codex(root, logs);
  assert.equal(collector.scan().agents[0].task_id, "own");
  const outside = write(path.join(root, "outside"), [meta("foreign", root)]);
  fs.unlinkSync(file);
  try {
    fs.symlinkSync(outside, file);
  } catch (error) {
    if (error.code === "EPERM") return;
    throw error;
  }
  assert.equal(collector.scan().agents.length, 0);
});
test("Claude and Cursor workspace mapping, tool allowlist and explicit binding", () => {
  const root = fixture(),
    home = path.join(root, "home"),
    workspace = path.join(root, "work");
  fs.mkdirSync(workspace);
  const row = {
    cwd: workspace,
    type: "assistant",
    timestamp: new Date().toISOString(),
    message: {
      content: [
        { type: "text", text: "PRIVATE_SENTINEL" },
        { type: "tool_use", name: "Read", input: "PRIVATE_SENTINEL" },
      ],
    },
  };
  write(path.join(home, ".claude/projects/project/session.jsonl"), [row]);
  write(path.join(home, ".claude/projects/other/foreign.jsonl"), [
    { ...row, cwd: workspace + "-other" },
  ]);
  write(
    path.join(
      home,
      ".cursor/projects/project/agent-transcripts/session/session.jsonl",
    ),
    [{ role: "assistant", message: { content: "PRIVATE_SENTINEL" } }],
  );
  const auto = new FileActivity(workspace, home, {}).scan(empty());
  assert.equal(auto.sessions.length, 1);
  assert.deepEqual(auto.sessions[0].tools, ["Read"]);
  assert.equal(auto.adapters[2].status, "needs_scope");
  assert(!JSON.stringify(auto).includes("PRIVATE_SENTINEL"));
  const bound = new FileActivity(workspace, home, {
    OFFICE_CURSOR_PROJECT: "project",
  }).scan(empty());
  assert.equal(bound.sessions.length, 2);
  assert(bound.sessions.every((s) => s.runtime_status === "unknown"));
  assert.equal(
    new FileActivity(workspace, home, {
      OFFICE_CURSOR_PROJECT: "../other",
    }).scan(empty()).adapters[2].invalid_binding,
    true,
  );
});
test("file adapter skips oversized lines and catches appended metadata after partial writes", () => {
  const root = fixture(),
    home = path.join(root, "home"),
    file = write(path.join(home, ".claude/projects/project/one.jsonl"), []);
  fs.writeFileSync(
    file,
    JSON.stringify({ secret: "x".repeat(150000) }) +
      "\n" +
      JSON.stringify({ cwd: root, type: "user" }) +
      "\n",
  );
  const adapter = new FileActivity(root, home, {});
  assert.equal(adapter.scan(empty()).sessions[0].record_count, 1);
  fs.appendFileSync(file, '{"type":"assi');
  adapter.scan(empty());
  fs.appendFileSync(file, 'stant"}\n');
  assert.equal(adapter.scan(empty()).sessions[0].record_count, 2);
  write(file, [{ cwd: root + "-other", type: "assistant" }]);
  assert.equal(adapter.scan(empty()).sessions.length, 0);
});
test("inventory hides execution strings and rejects linked or outside configuration", () => {
  const root = fixture();
  write(path.join(root, ".codex/agents/unused.jsonl"), []);
  fs.writeFileSync(
    path.join(root, ".codex/agents/worker.toml"),
    'model="example"\ndeveloper_instructions="PRIVATE_SENTINEL"\n',
  );
  fs.writeFileSync(
    path.join(root, ".codex/config.toml"),
    '[mcp_servers.office]\ncommand="PRIVATE_SENTINEL"\n[agents.foreign]\nconfig_file="../outside.toml"\n',
  );
  fs.writeFileSync(path.join(root, "office.toml"), "[web]\nport=8123\n");
  const result = inventory(root);
  assert.equal(result.agents.length, 1);
  assert.equal(result.agents[0].model, "example");
  assert(!JSON.stringify(result).includes("PRIVATE_SENTINEL"));
  assert.equal(settings(root), 8123);
  fs.writeFileSync(path.join(root, "office.toml"), "[web]\nport=true");
  assert.throws(() => settings(root));
});
test("server serves build, isolates host and routes, updates without requests", async () => {
  const root = fixture(),
    home = path.join(root, "home"),
    assets = path.join(root, "web");
  fs.mkdirSync(assets);
  fs.writeFileSync(path.join(assets, "index.html"), "<html>dashboard</html>");
  const { server, monitor } = await createServer(root, {
      home,
      env: {},
      assets,
    }),
    port = await listen(server);
  try {
    assert.equal((await request(port)).status, 200);
    assert.equal((await request(port, "/api/health")).status, 200);
    assert.equal(
      (await request(port, "/api/snapshot", { method: "POST" })).status,
      405,
    );
    assert.equal(
      (
        await request(port, "/api/snapshot", {
          headers: { host: "evil.example" },
        })
      ).status,
      400,
    );
    assert.equal(
      (await request(port, "/assets/%2e%2e/%2e%2e/secret")).status,
      404,
    );
    assert.equal((await request(port, "http://[")).status, 400);
    write(path.join(home, ".claude/projects/project/new.jsonl"), [
      { cwd: root, type: "assistant" },
    ]);
    await new Promise((r) => setTimeout(r, 1150));
    assert.equal(monitor.data.activity.sessions.length, 1);
    assert.equal((await request(port, "/api/rag")).status, 404);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
test("CLI help, invalid options and occupied port preserve existing listener", async () => {
  const root = fixture(),
    cli = fileURLToPath(new URL("../dist/cli.js", import.meta.url));
  const help = await run([cli, "--help"], root);
  assert.equal(help.code, 0);
  assert.match(help.out, /^Usage: agents-dashboard /);
  assert.match(help.out, /Codex, Claude Code and Cursor/);
  assert.equal((await run([cli, "--port", "0"], root)).code, 1);
  const server = http.createServer((req, res) => res.end("existing"));
  const port = await listen(server);
  try {
    const result = await run(
      [cli, "--no-browser", "--port", String(port)],
      root,
    );
    assert.equal(result.code, 1);
    assert(result.err.includes("already in use"));
    assert.equal((await request(port)).body, "existing");
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
test("roster preserves simultaneous instances and excludes occupied or internal roles", () => {
  const make = (id, role, status, parent = null, internal = false) => ({
    id,
    name: id,
    role,
    status,
    parent,
    internal,
    created_at: "2026-01-01T00:00:00Z",
    last_seen: "2026-01-01T00:00:00Z",
    task: "",
    task_id: "",
    tools: [],
    skills: [],
  });
  const result = roster([
    make("root", "coordinator", "idle"),
    make("a", "worker", "running", "root"),
    make("b", "worker", "running", "root"),
    make("old", "worker", "idle", "root"),
    make("ready", "reviewer", "idle", "root"),
    make("internal", "guardian", "idle", "root", true),
  ]);
  assert.deepEqual(new Set(result.main), new Set(["root", "a", "b"]));
  assert.deepEqual(result.free, ["ready"]);
});
test('Codex event identity survives restart and unrelated scans, preserving repeated actions',()=>{
 const root=fixture();
 const emit=(monitor,agent)=>{monitor.emit(agent,'tool','shell','2026-01-01T00:00:00Z');return monitor.events.at(-1)};
 const first=new Codex(root,root),second=new Codex(root,root);
 const a={id:'a'},again={id:'a'};
 const one=emit(first,a),two=emit(first,a);
 emit(second,{id:'unrelated'});
 const replay=emit(second,again),repeat=emit(second,again);
 assert.equal(one.event_id,replay.event_id);
 assert.equal(two.event_id,repeat.event_id);
 assert.notEqual(one.event_id,two.event_id);
 assert.notEqual(one.id,replay.id);
});
test('Codex replayed file entries deduplicate and Live events sort by timestamp',()=>{
 const root=fixture(),monitor=new Codex(root,root),a={id:'a'},copy={id:'a'};
 monitor.emit(a,'tool','shell','2026-01-03T00:00:00Z');
 monitor.emit(copy,'tool','shell','2026-01-03T00:00:00Z');
 assert.equal(monitor.events.length,1);
 // Reuse a real transcript fixture so scan retains the actors.
 const file=path.join(root,'session.jsonl');
 write(file,[meta('a',root),{type:'event_msg',timestamp:'2026-01-03T00:00:00Z',payload:{type:'task_started',turn_id:'t'}},{type:'event_msg',timestamp:'2026-01-01T00:00:00Z',payload:{type:'task_complete'}}]);
 monitor.events=[];
 const result=monitor.scan();
 assert.deepEqual(result.events.map(event=>event.timestamp),['2026-01-01T00:00:00.000Z','2026-01-03T00:00:00.000Z']);
 monitor.events = [
   {id: 1, agent:'a', timestamp:'2026-01-03T00:00:00Z'},
   {id: 2, agent:'a', timestamp:''},
   {id: 3, agent:'a', timestamp:'2026-01-01T00:00:00Z'},
   {id: 4, agent:'a', timestamp:'invalid'},
   {id: 5, agent:'a', timestamp:'2026-01-01T00:00:00Z'},
 ];
 assert.deepEqual(monitor.scan().events.map(event=>event.id),[3,5,1,2,4]);
});
