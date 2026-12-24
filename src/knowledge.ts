import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import {
  Row,
  Tail,
  object,
  identifier,
  timestamp,
  resolveExisting,
  safeFile,
  fresh,
  changed,
  readLines,
} from "./files.js";
export interface RetrievalMetadata {
  id: string;
  timestamp: string;
  client: "codex" | "claude" | "cursor" | "other";
  agent_id?: string;
  source?: string;
  result_count?: number;
  latency_ms?: number;
  context_tokens?: number;
  scores?: number[];
  document_ids?: string[];
  topic_tags?: string[];
}
export interface RetrievalEvent extends RetrievalMetadata {
  evidence: "measured" | "observed" | "reference";
  transport: "file" | "otlp" | "transcript";
  tool?: string;
}
const numeric = (v: unknown, max: number) =>
  typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= max
    ? v
    : undefined;
const ids = (v: unknown) =>
  Array.isArray(v)
    ? v
        .slice(0, 20)
        .map((x) => identifier(x))
        .filter(Boolean)
    : undefined;
export function sanitize(row: unknown): RetrievalMetadata | null {
  if (
    !object(row) ||
    !identifier(row.id) ||
    !timestamp(row.timestamp) ||
    !["codex", "claude", "cursor", "other"].includes(row.client)
  )
    return null;
  const out: RetrievalMetadata = {
    id: row.id,
    timestamp: timestamp(row.timestamp),
    client: row.client,
  };
  for (const key of ["agent_id", "source"] as const)
    if (identifier(row[key])) out[key] = row[key];
  out.result_count = Number.isInteger(row.result_count)
    ? numeric(row.result_count, 1e6)
    : undefined;
  out.latency_ms = numeric(row.latency_ms, 86400000);
  out.context_tokens = Number.isInteger(row.context_tokens)
    ? numeric(row.context_tokens, 1e8)
    : undefined;
  out.document_ids = ids(row.document_ids);
  out.topic_tags = ids(row.topic_tags);
  if (Array.isArray(row.scores))
    out.scores = row.scores
      .slice(0, 20)
      .filter(
        (n: unknown) =>
          typeof n === "number" && Number.isFinite(n) && Math.abs(n) <= 1e9,
      );
  return out;
}
/** Append metadata only. The caller supplies IDs and metrics, never a query or passage. */
export function trackRetrieval(
  workspace: string,
  event: Omit<RetrievalMetadata, "id" | "timestamp" | "client"> &
    Partial<Pick<RetrievalMetadata, "id" | "timestamp" | "client">>,
): void {
  const root = resolveExisting(workspace),
    safe = sanitize({
      id: randomUUID(),
      timestamp: new Date().toISOString(),
      client: "other",
      ...event,
    });
  if (!safe) throw Error("Invalid retrieval metadata");
  const dir = path.join(root, ".runtime");
  if (!fs.existsSync(dir)) fs.mkdirSync(dir);
  if (fs.lstatSync(dir).isSymbolicLink() || !fs.lstatSync(dir).isDirectory())
    throw Error("Invalid runtime directory");
  const file = path.join(dir, "retrieval.jsonl");
  if (fs.existsSync(file) && !safeFile(file, root))
    throw Error("Invalid retrieval journal");
  const fd = fs.openSync(
    file,
    fs.constants.O_APPEND |
      fs.constants.O_CREAT |
      fs.constants.O_WRONLY |
      fs.constants.O_NONBLOCK |
      (fs.constants.O_NOFOLLOW || 0),
    0o600,
  );
  try {
    if (!fs.fstatSync(fd).isFile()) throw Error("Invalid retrieval journal");
    fs.writeSync(
      fd,
      JSON.stringify({ version: 1, workspace: root, ...safe }) + "\n",
    );
  } finally {
    fs.closeSync(fd);
  }
}
export const retrievalTool = (name: string) =>
  /(?:^|[._])graphify[._]+(?:query|query_graph|search|search_graph|explain|path)$/.test(
    name,
  ) ||
  /(?:^|[._])(?:office_retrieve|query_knowledge|search_knowledge|retrieve_knowledge|query_documents|search_documents|retrieve_documents|search_nodes)$/.test(
    name,
  );
export class KnowledgeMonitor {
  events: RetrievalEvent[] = [];
  seen = new Set<string>();
  state?: Tail;
  errors = 0;
  constructor(public root: string) {
    this.root = resolveExisting(root);
  }
  add(event: RetrievalEvent) {
    const key = event.id;
    if (this.seen.has(key)) return;
    this.seen.add(key);
    this.events.push(event);
    this.events = this.events.slice(-500);
    if (this.seen.size > 2000)
      this.seen = new Set(this.events.map((e) => e.id));
  }
  scan(snapshot: Row) {
    const file = path.join(this.root, ".runtime/retrieval.jsonl");
    if (safeFile(file, this.root))
      try {
        const stat = fs.statSync(file);
        if (!this.state || changed(this.state, stat)) this.state = fresh(stat);
        readLines(
          file,
          this.state,
          (row) => {
            if (
              !object(row) ||
              row.version !== 1 ||
              row.workspace !== this.root
            )
              return;
            const item = sanitize(row);
            if (item)
              this.add({ ...item, evidence: "measured", transport: "file" });
          },
          512 * 1024,
        );
      } catch {
        this.errors++;
      }
    for (const event of snapshot.events || [])
      if (["tool", "mcp"].includes(event.kind) && retrievalTool(event.name))
        this.add({
          id: "codex-" + event.id,
          client: "codex",
          agent_id: identifier(event.agent),
          timestamp: event.timestamp,
          evidence: "observed",
          transport: "transcript",
          tool: event.name,
        });
    for (const session of snapshot.activity?.sessions || []) {
      if (session.client === "codex")
        for (const agent of session.agents || [])
          for (const tool of agent.tools || [])
            if (tool.status === "referenced" && retrievalTool(tool.name))
              this.add({
                id: `ref-${agent.id}-${tool.name}-${agent.task_id}`,
                timestamp: agent.last_seen,
                client: "codex",
                agent_id: agent.id,
                evidence: "reference",
                transport: "transcript",
                tool: tool.name,
              });

      if (session.client !== "codex")
        for (const call of session.tool_calls || [])
          if (retrievalTool(call.name))
            this.add({
              id: `${session.id}-${call.id}`,
              timestamp: call.timestamp || session.last_seen,
              client: session.client,
              agent_id: session.session_id,
              evidence: "observed",
              transport: "transcript",
              tool: call.name,
            });
    }
    const knowledge = path.join(this.root, "knowledge"),
      index = path.join(this.root, ".runtime/knowledge.sqlite3");
    return {
      events: [...this.events].sort((a, b) =>
        b.timestamp.localeCompare(a.timestamp),
      ),
      errors: this.errors + (this.state?.errors || 0),
      index: safeFile(index, this.root)
        ? {
            kind: "SQLite FTS5",
            bytes: fs.statSync(index).size,
            updated_at: fs.statSync(index).mtime.toISOString(),
          }
        : null,
      source:
        fs.existsSync(knowledge) && fs.statSync(knowledge).isDirectory() && !fs.lstatSync(knowledge).isSymbolicLink()
          ? { id: "knowledge", kind: "workspace_directory" }
          : null,
      limits: { retained_events: 500, read_bytes: 524288 },
    };
  }
  ingestOtlp(payload: unknown): number {
    if (!object(payload) || !Array.isArray(payload.resourceSpans))
      throw Error("Expected OTLP JSON resourceSpans");
    let accepted = 0,
      visited = 0;
    for (const resource of payload.resourceSpans.filter(object))
      for (const scope of (Array.isArray(resource.scopeSpans)
        ? resource.scopeSpans
        : []
      ).filter(object))
        for (const span of (Array.isArray(scope.spans)
          ? scope.spans
          : []
        ).filter(object)) {
          if (++visited > 200) return accepted;
          const attrs: Row = Object.create(null);
          for (const attribute of [
            ...(Array.isArray(resource.resource?.attributes)
              ? resource.resource.attributes
              : []),
            ...(Array.isArray(span.attributes) ? span.attributes : []),
          ].slice(0, 100))
            if (
              object(attribute) &&
              typeof attribute.key === "string" &&
              object(attribute.value)
            ) {
              const v = attribute.value;
              attrs[attribute.key] =
                v.stringValue ?? v.intValue ?? v.doubleValue;
            }
          if (
            attrs["office.workspace"] !== this.root ||
            attrs["gen_ai.operation.name"] !== "retrieval"
          )
            continue;
          const item: Row = {
            id: identifier(span.traceId) + "-" + identifier(span.spanId),
            timestamp:
              timestamp(attrs["office.retrieval.timestamp"]) ||
              new Date().toISOString(),
            client: attrs["office.client"] || "other",
            agent_id: attrs["office.agent_id"],
            source:
              attrs["office.retrieval.source"] ||
              attrs["gen_ai.data_source.id"],
          };
          if (
            !/^[a-fA-F0-9]{32}$/.test(span.traceId) ||
            !/^[a-fA-F0-9]{16}$/.test(span.spanId)
          )
            continue;
          for (const key of ["result_count", "latency_ms", "context_tokens"]) {
            const value = attrs["office.retrieval." + key];
            if (
              value !== undefined &&
              value !== "" &&
              (typeof value === "number" ||
                (typeof value === "string" && /^\d+(?:\.\d+)?$/.test(value))) &&
              Number.isFinite(Number(value))
            )
              item[key] = Number(value);
          }
          try {
            if (/^\d{1,25}$/.test(span.startTimeUnixNano)) {
              const start = BigInt(span.startTimeUnixNano);
              const ms = Number(start / 1000000n);
              if (Number.isFinite(ms) && ms > 0 && ms < 8640000000000000)
                item.timestamp = new Date(ms).toISOString();
              if (/^\d{1,25}$/.test(span.endTimeUnixNano)) {
                const end = BigInt(span.endTimeUnixNano);
                if (end >= start) item.latency_ms = Number(end - start) / 1e6;
              }
            }
          } catch {}
          const safe = sanitize(item);
          if (safe) {
            const duplicate = this.seen.has(safe.id);
            this.add({ ...safe, evidence: "measured", transport: "otlp" });
            if (!duplicate) accepted++;
          }
        }
    return accepted;
  }
}
