import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { KnowledgeMonitor, trackRetrieval } from "../dist/knowledge.js";
import { createServer } from "../dist/server.js";
const dirs = [];
const fixture = () => {
  const p = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "retrieval-")),
  );
  dirs.push(p);
  return p;
};
test.after(() =>
  dirs.forEach((p) => fs.rmSync(p, { recursive: true, force: true })),
);
const empty = () => ({ events: [], activity: { sessions: [] } });
const event = (root, id = "test") => ({
  version: 1,
  workspace: root,
  id,
  client: "other",
  timestamp: new Date().toISOString(),
  result_count: 0,
  query: "PRIVATE_SENTINEL",
  text: "PRIVATE_SENTINEL",
});
test("metadata SDK excludes secrets and reader is incremental, scoped and deduplicated", () => {
  const root = fixture(),
    monitor = new KnowledgeMonitor(root);
  trackRetrieval(root, event(root));
  let data = monitor.scan(empty());
  assert.equal(data.events.length, 1);
  assert.equal(data.events[0].result_count, 0);
  assert(!JSON.stringify(data).includes("PRIVATE_SENTINEL"));
  assert.equal(monitor.scan(empty()).events.length, 1);
  fs.appendFileSync(
    path.join(root, ".runtime/retrieval.jsonl"),
    JSON.stringify(event(root + "-foreign", "foreign")) + "\n",
  );
  assert.equal(monitor.scan(empty()).events.length, 1);
  const file = path.join(root, ".runtime/retrieval.jsonl"),
    row = JSON.stringify(event(root, "partial"));
  fs.appendFileSync(file, row.slice(0, 30));
  monitor.scan(empty());
  fs.appendFileSync(file, row.slice(30) + "\n");
  assert.equal(monitor.scan(empty()).events.length, 2);
  fs.writeFileSync(file, JSON.stringify(event(root, "replace")) + "\n");
  assert(monitor.scan(empty()).events.some((e) => e.id === "replace"));
});
test("passive calls and nested references never invent metrics", () => {
  const monitor = new KnowledgeMonitor(fixture());
  const data = monitor.scan({
    events: [
      {
        id: 1,
        name: "mcp__office__office_retrieve",
        kind: "tool",
        agent: "agent",
        timestamp: new Date().toISOString(),
      },
    ],
    activity: {
      sessions: [
        {
          client: "codex",
          agents: [
            {
              id: "agent",
              task_id: "turn",
              last_seen: new Date().toISOString(),
              tools: [
                {
                  name: "mcp__graphify__query_knowledge",
                  status: "referenced",
                },
              ],
            },
          ],
        },
      ],
    },
  });
  assert.equal(data.events.length, 2);
  assert.deepEqual(
    new Set(data.events.map((e) => e.evidence)),
    new Set(["observed", "reference"]),
  );
  assert(
    data.events.every(
      (e) => e.result_count === undefined && e.latency_ms === undefined,
    ),
  );
});
const otlp = (root) => ({
  resourceSpans: [
    {
      resource: {
        attributes: [{ key: "office.workspace", value: { stringValue: root } }],
      },
      scopeSpans: [
        {
          spans: [
            {
              traceId: "a".repeat(32),
              spanId: "b".repeat(16),
              startTimeUnixNano: "1700000000000000000",
              endTimeUnixNano: "1700000000005000000",
              attributes: [
                {
                  key: "gen_ai.operation.name",
                  value: { stringValue: "retrieval" },
                },
                {
                  key: "office.retrieval.result_count",
                  value: { intValue: "2" },
                },
                { key: "query", value: { stringValue: "PRIVATE_SENTINEL" } },
              ],
            },
          ],
        },
      ],
    },
  ],
});
test("OTLP scopes, validates spans, derives nanosecond timings, ignores secrets and duplicates", () => {
  const root = fixture(),
    monitor = new KnowledgeMonitor(root);
  assert.equal(monitor.ingestOtlp(otlp(root + "-other")), 0);
  assert.equal(monitor.ingestOtlp(otlp(root)), 1);
  assert.equal(monitor.ingestOtlp(otlp(root)), 0);
  const e = monitor.events[0];
  assert.equal(e.latency_ms, 5);
  assert.equal(e.result_count, 2);
  assert.equal(e.timestamp, "2023-11-14T22:13:20.000Z");
  assert(!JSON.stringify(e).includes("PRIVATE_SENTINEL"));
  assert.equal(
    monitor.ingestOtlp({
      resourceSpans: [null, { scopeSpans: { bad: true } }],
    }),
    0,
  );
});
function post(port, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port,
        path: "/v1/traces",
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
      },
      (res) => {
        res.resume();
        res.on("end", () => resolve(res.statusCode));
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}
test("OTLP receiver is opt-in and enforces host, origin and size", async () => {
  const root = fixture();
  for (const enabled of [false, true]) {
    const { server } = await createServer(root, {
      home: path.join(root, "home"),
      env: {},
      otlp: enabled,
    });
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    const port = server.address().port;
    try {
      assert.equal(
        await post(port, JSON.stringify(otlp(root))),
        enabled ? 200 : 405,
      );
      if (enabled) {
        assert.equal(
          await post(port, "{}", { Origin: "https://evil.example" }),
          403,
        );
        assert.equal(await post(port, "{}", { Host: "evil.example" }), 400);
        assert.equal(await post(port, "x".repeat(131073)), 413);
        assert.equal(await post(port, "{broken"), 400);
      }
    } finally {
      await new Promise((r) => server.close(r));
    }
  }
});

test("unknown counts stay unknown and fractional counts are rejected", () => {
  const root = fixture();
  trackRetrieval(root, {
    id: "invalid-metrics",
    result_count: 0.5,
    context_tokens: 1.5,
    latency_ms: 4,
  });
  const monitor = new KnowledgeMonitor(root);
  const event = monitor.scan(empty()).events[0];
  assert.equal(event.result_count, undefined);
  assert.equal(event.context_tokens, undefined);
  assert.equal(event.latency_ms, 4);
  const payload = otlp(root);
  payload.resourceSpans[0].scopeSpans[0].spans[0].attributes.find(
    (a) => a.key === "office.retrieval.result_count",
  ).value = { intValue: false };
  monitor.ingestOtlp(payload);
  assert.equal(monitor.events[1].result_count, undefined);
});
