import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import "./style.css";
import Knowledge from "./Knowledge.jsx";
import Recorder, { AgentGlyph } from "./Recorder.jsx";
const states = {
  running: "Работает",
  idle: "Завершил ход",
  aborted: "Прерван",
  unknown: "Нет данных",
  unconfirmed: "Нет свежего подтверждения",
};
const toolStates = { running: "выполняется", completed: "завершён" },
  agentOrder = (a, b) =>
    a.name.localeCompare(b.name, "ru") || a.id.localeCompare(b.id),
  taskText = (agent) =>
    agent.task ||
    (agent.task_id && `Ход Codex ${agent.task_id.slice(0, 8)}`) ||
    `Ход Codex ${agent.id.slice(0, 8)}`;
const safeName = (name) => (/^[\w.-]+$/.test(name) ? name : "неизвестное имя");
const own = (object, key) =>
  Object.prototype.hasOwnProperty.call(object, key) ? object[key] : undefined;
function parseMcp(name) {
  const match =
    name.match(/^mcp__([\w-]+)__([\w.-]+)$/) ||
    name.match(/^mcp__([\w-]+)\.([\w.-]+)$/) ||
    name.match(/^mcp\.([\w-]+)\.([\w.-]+)$/);
  if (!match) return null;
  const server = safeName(match[1]),
    tool = safeName(match[2]);
  return { key: `mcp.${server}.${tool}`, server, tool };
}
function mcpTools(tools) {
  const unique = new Map();
  for (const tool of tools) {
    const parsed = parseMcp(tool.name);
    if (!parsed) continue;
    const current = unique.get(parsed.key);
    if (
      !current ||
      (current.status === "referenced" && tool.status !== "referenced")
    )
      unique.set(parsed.key, { ...tool, ...parsed });
  }
  return [...unique.values()].sort((a, b) => a.key.localeCompare(b.key));
}
function buildForest(agents) {
  const ordered = [...agents].sort(agentOrder),
    included = new Set(ordered.map((a) => a.id)),
    children = new Map(ordered.map((a) => [a.id, []])),
    roots = [];
  for (const agent of ordered) {
    if (agent.parent !== agent.id && included.has(agent.parent))
      children.get(agent.parent).push(agent);
    else roots.push(agent);
  }
  const seen = new Set();
  function branch(agent) {
    if (seen.has(agent.id)) return null;
    seen.add(agent.id);
    return {
      agent,
      children: children.get(agent.id).map(branch).filter(Boolean),
    };
  }
  const forest = roots.map(branch).filter(Boolean);
  for (const agent of ordered)
    if (!seen.has(agent.id)) forest.push(branch(agent));
  return forest;
}
function CapabilityBadges({ agent }) {
  const skills = [...new Set(agent.skills.map(safeName))].sort().map((name) => {
    const route = null;
    return {
      key: `skill:${name}`,
      kind: "skill",
      name,
      target: route?.target || "цель не задана",
      relation: route ? "настроенный маршрут" : "ссылка",
      route,
    };
  });
  const tools = mcpTools(agent.tools).map((tool) => ({
    key: tool.key,
    kind: "mcp",
    name: tool.tool,
    target: tool.server,
    relation: tool.status === "referenced" ? "ссылка" : "вызов",
    status: tool.status,
    server: tool.server,
  }));
  const items = [...skills, ...tools],
    [preview, setPreview] = useState(null),
    [pinned, setPinned] = useState(null),
    signature = items
      .map((item) => `${item.key}:${item.relation}:${item.status || ""}`)
      .join("|");
  useEffect(() => {
    setPreview(null);
    setPinned(null);
  }, [agent.task_id, agent.status]);
  useEffect(() => {
    if (pinned && !items.some((item) => item.key === pinned)) setPinned(null);
    if (preview && !items.some((item) => item.key === preview))
      setPreview(null);
  }, [signature, pinned, preview]);
  const selected = items.find((item) => item.key === (pinned || preview)),
    panelId = `capability-${agent.id.replace(/[^\w-]/g, "-")}`;
  if (agent.status !== "running" || !items.length) return null;
  function close() {
    setPreview(null);
    setPinned(null);
  }
  function group(kind, label) {
    const grouped = items.filter((item) => item.kind === kind);
    if (!grouped.length) return null;
    return (
      <div className="chip-group">
        <span className="chip-group-label">{label}</span>
        <div className="chip-row">
          {grouped.map((item) => (
            <button
              type="button"
              className={`cap-chip ${kind}-chip ${item.relation === "ссылка" ? "linked" : "called"} ${pinned === item.key ? "pinned" : ""}`}
              key={item.key}
              aria-expanded={pinned === item.key}
              aria-controls={panelId}
              onMouseEnter={() => setPreview(item.key)}
              onMouseLeave={() => setPreview(null)}
              onFocus={() => setPreview(item.key)}
              onBlur={() => setPreview(null)}
              onClick={() =>
                setPinned((current) => {
                  const next = current === item.key ? null : item.key;
                  if (!next) setPreview(null);
                  return next;
                })
              }
            >
              <span>
                <b>{item.name}</b> <span aria-hidden="true">→</span>{" "}
                {item.target}
              </span>
              <small>
                {item.relation}
                {item.relation === "вызов" && item.status
                  ? ` · ${toolStates[item.status] || item.status}`
                  : ""}
              </small>
            </button>
          ))}
        </div>
      </div>
    );
  }
  return (
    <div
      className="capability-groups"
      aria-label="Маршруты навыков и наблюдаемые MCP-инструменты"
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.stopPropagation();
          close();
        }
      }}
    >
      {group("skill", "Навыки")}
      {group("mcp", "MCP")}
      {selected && (
        <div
          className={`capability-preview ${pinned ? "is-pinned" : ""}`}
          id={panelId}
          role="status"
          aria-live="polite"
        >
          <div>
            <strong>
              {selected.name} → {selected.target}
            </strong>
            <span>{pinned ? "Закреплено" : "Предпросмотр"}</span>
          </div>
          {selected.kind === "skill" ? (
            <>
              <p>
                {selected.route?.description ||
                  "Назначение этого навыка не задано в конфигурации."}
              </p>
              {selected.route?.roles && (
                <ul>
                  {selected.route.roles.map((role) => (
                    <li key={role}>{role}</li>
                  ))}
                </ul>
              )}
            </>
          ) : (
            <p>
              {false
                ? `MCP-инструмент office. Наблюдаемый тип: ${selected.relation}.`
                : `MCP-сервер из безопасного имени: ${selected.server}. Назначение инструмента не выводится из имени.`}
            </p>
          )}
          <small>
            Нажмите бейдж, чтобы закрепить или снять панель. Escape закрывает
            её.
          </small>
        </div>
      )}
    </div>
  );
}
function AgentCard({ agent, byId, profile = false }) {
  const parent = byId.get(agent.parent),
    tool =
      agent.tools.find((t) => t.status === "running") || agent.tools.at(-1);
  const task = taskText(agent),
    model = agent.configuration?.model;
  return (
    <article
      id={`agent-${agent.id}`}
      className={`agent-node status-${agent.status}`}
    >
      <div className="agent-heading">
        <AgentGlyph
          index={Math.max(
            0,
            [
              "office_coordinator",
              "office_researcher",
              "office_builder",
              "office_reviewer",
            ].indexOf(agent.role),
          )}
        />
        <span className="status-light" aria-hidden="true" />
        <h3>{agent.name}</h3>
        <span className="status-text">
          {profile ? "Свободен" : states[agent.status] || agent.status}
        </span>
      </div>
      <p className="agent-role">
        {agent.role}
        {model && (
          <span
            className="configured-model"
            title="Конфигурация роли, не наблюдение выполнения"
          >
            Настроено · {model}{" "}
            {agent.configuration?.model_reasoning_effort || ""}
          </span>
        )}
      </p>
      {profile ? (
        <>
          <p>
            {agent.configuration?.description ||
              "Профиль наблюдался в текущей сессии."}
          </p>
          <p className="agent-role">
            Замеченные навыки · {agent.skills.join(", ") || "Нет данных"}
          </p>
          <p className="agent-role">
            Замеченные инструменты ·{" "}
            {[...new Set(agent.tools.map((t) => t.name))].join(", ") ||
              "Нет данных"}
          </p>
        </>
      ) : (
        <>
          <p className="task-label">
            {agent.status === "running" ? "Текущая задача" : "Последняя задача"}
          </p>
          <p className="agent-task">{task}</p>
        </>
      )}
      <CapabilityBadges agent={agent} />
      {!profile && (
        <div className="agent-meta">
          <span>
            {parent ? (
              <>
                <span aria-hidden="true">↑</span>{" "}
                <a href={`#agent-${parent.id}`}>{parent.name}</a>
              </>
            ) : agent.parent ? (
              "Родитель не найден"
            ) : (
              "Корень"
            )}
          </span>
          <span>
            {tool ? `Инструмент · ${tool.name}` : "Инструмент не активен"}
          </span>
        </div>
      )}
      <details>
        <summary>Подробности</summary>
        <p>
          <code>{agent.id}</code>
        </p>
        <ul>
          {agent.tools.map((t) => (
            <li key={`${t.name}-${t.status}`}>
              <code>{t.name}</code> · {t.category} · {t.status}
            </li>
          ))}
        </ul>
        <p>Skills · {agent.skills.join(", ") || "Нет"}</p>
      </details>
    </article>
  );
}
function AgentNode({ node, byId }) {
  return (
    <li className="topology-branch">
      <AgentCard agent={node.agent} byId={byId} />
      {node.children.length > 0 && (
        <ul
          className="topology-level"
          aria-label={`Дочерние агенты ${node.agent.name}`}
        >
          {node.children.map((child) => (
            <AgentNode key={child.agent.id} node={child} byId={byId} />
          ))}
        </ul>
      )}
    </li>
  );
}
function GraphViewport({ children }) {
  const canvas = React.useRef(null),
    content = React.useRef(null),
    drag = React.useRef(null),
    anchor = React.useRef(null);
  const [size, setSize] = useState({ width: 1, height: 1 }),
    [viewport, setViewport] = useState({ width: 1, height: 1 });
  const [manualScale, setManualScale] = useState(1),
    [autoFit, setAutoFit] = useState(true),
    [dragging, setDragging] = useState(false);
  const fit = Math.min(
    1,
    Math.max(
      0.05,
      Math.min(
        (viewport.width - 48) / size.width,
        (viewport.height - 48) / size.height,
      ),
    ),
  );
  const scale = autoFit ? fit : manualScale,
    stageWidth = Math.max(viewport.width, size.width * scale + 48),
    stageHeight = Math.max(viewport.height, size.height * scale + 48);
  const contentLeft = (stageWidth - size.width * scale) / 2;
  React.useLayoutEffect(() => {
    const measure = () => {
      const node = canvas.current,
        tree = content.current;
      setViewport((previous) =>
        previous.width === node.clientWidth &&
        previous.height === node.clientHeight
          ? previous
          : { width: node.clientWidth, height: node.clientHeight },
      );
      setSize((previous) =>
        previous.width === tree.offsetWidth &&
        previous.height === tree.offsetHeight
          ? previous
          : { width: tree.offsetWidth, height: tree.offsetHeight },
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(canvas.current);
    observer.observe(content.current);
    return () => observer.disconnect();
  }, []);
  React.useLayoutEffect(() => {
    const node = canvas.current;
    if (autoFit) {
      node.scrollLeft = (stageWidth - viewport.width) / 2;
      node.scrollTop = 0;
    } else if (anchor.current) {
      const point = anchor.current;
      node.scrollLeft = contentLeft + point.x * scale - viewport.width / 2;
      node.scrollTop = 24 + point.y * scale - viewport.height / 2;
    }
    anchor.current = null;
  }, [
    scale,
    stageWidth,
    stageHeight,
    autoFit,
    viewport.width,
    viewport.height,
  ]);
  function zoom(next) {
    const node = canvas.current;
    anchor.current = {
      x: (node.scrollLeft + viewport.width / 2 - contentLeft) / scale,
      y: (node.scrollTop + viewport.height / 2 - 24) / scale,
    };
    setManualScale(Math.min(2.4, Math.max(0.05, next)));
    setAutoFit(false);
  }
  function fitAll() {
    anchor.current = null;
    setAutoFit(true);
  }
  useEffect(() => {
    const node = canvas.current;
    const wheel = (event) => {
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault();
        zoom(scale * Math.exp(-event.deltaY * 0.002));
      }
    };
    node.addEventListener("wheel", wheel, { passive: false });
    return () => node.removeEventListener("wheel", wheel);
  }, [scale, viewport.width, viewport.height, contentLeft]);
  function pointerDown(event) {
    if (
      event.pointerType !== "mouse" ||
      event.button !== 0 ||
      event.target.closest("article,button,a,summary,details,input")
    )
      return;
    const node = canvas.current;
    drag.current = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      left: node.scrollLeft,
      top: node.scrollTop,
    };
    node.setPointerCapture(event.pointerId);
    setDragging(true);
    event.preventDefault();
  }
  function pointerMove(event) {
    const point = drag.current;
    if (!point || point.id !== event.pointerId) return;
    canvas.current.scrollLeft = point.left + point.x - event.clientX;
    canvas.current.scrollTop = point.top + point.y - event.clientY;
  }
  function pointerEnd() {
    drag.current = null;
    setDragging(false);
  }
  function keyDown(event) {
    if (event.target !== event.currentTarget) return;
    if (event.key === "+" || event.key === "=") {
      event.preventDefault();
      zoom(scale * 1.2);
    }
    if (event.key === "-") {
      event.preventDefault();
      zoom(scale / 1.2);
    }
    if (event.key === "0") {
      event.preventDefault();
      zoom(1);
    }
    if (event.key.toLowerCase() === "f") {
      event.preventDefault();
      fitAll();
    }
  }
  return (
    <div className="graph-viewer">
      <div className="graph-toolbar" role="group" aria-label="Масштаб карты">
        <button
          type="button"
          aria-label="Уменьшить карту"
          onClick={() => zoom(scale / 1.2)}
          disabled={scale <= 0.05}
        >
          −
        </button>
        <output aria-label="Текущий масштаб">{Math.round(scale * 100)}%</output>
        <button
          type="button"
          aria-label="Увеличить карту"
          onClick={() => zoom(scale * 1.2)}
          disabled={scale >= 2.4}
        >
          +
        </button>
        <button type="button" onClick={() => zoom(1)}>
          100%
        </button>
        <button type="button" onClick={fitAll} aria-pressed={autoFit}>
          Вместить
        </button>
        <span id="graph-help">
          Перетаскивайте фон · Ctrl/⌘ + колесо · + / − · 0 · F
        </span>
      </div>
      <div
        className={`graph-canvas${dragging ? " is-dragging" : ""}`}
        ref={canvas}
        tabIndex={0}
        role="region"
        aria-label="Карта агентов"
        aria-describedby="graph-help"
        onKeyDown={keyDown}
        onPointerDown={pointerDown}
        onPointerMove={pointerMove}
        onPointerUp={pointerEnd}
        onPointerCancel={pointerEnd}
        onLostPointerCapture={pointerEnd}
      >
        <div
          className="graph-stage"
          style={{ width: stageWidth, height: stageHeight }}
        >
          <div
            className="graph-content"
            ref={content}
            style={{ left: contentLeft, transform: `scale(${scale})` }}
          >
            {children}
          </div>
        </div>
      </div>
    </div>
  );
}
function AgentGraph({ agents, roster }) {
  const byId = new Map(agents.map((a) => [a.id, a])),
    running = agents.filter((a) => a.status === "running");
  const select = (key) =>
    (roster?.[key] || [])
      .map((id) => byId.get(id))
      .filter(Boolean)
      .sort(agentOrder);
  const main = select("main"),
    free = select("free"),
    uncertain = select("uncertain"),
    forest = buildForest(main),
    rootTasks = forest.map((node) => ({
      id: node.agent.id,
      text: taskText(node.agent),
    }));
  const tree = (
    <ul
      className="agent-tree topology-level"
      aria-label="Иерархия активных агентов"
    >
      {forest.map((node) => (
        <AgentNode key={node.agent.id} node={node} byId={byId} />
      ))}
    </ul>
  );
  return (
    <div
      className="agent-graph"
      role="group"
      aria-label="Сетевая топология агентов и их задач"
    >
      <GraphViewport>
        <div className="request-node">
          <article className="user-node">
            <div className="agent-heading">
              <span
                className={`status-light ${running.length ? "live" : ""}`}
                aria-hidden="true"
              />
              <h3>Вы</h3>
            </div>
            <p className="task-label">
              {running.length ? "Ваш запрос" : "Последний запрос"}
            </p>
            <div className="request-list">
              {rootTasks.map((task) => (
                <p className="agent-task" key={task.id}>
                  {task.text}
                </p>
              ))}
            </div>
          </article>
          {forest.length > 0 && <div className="request-children">{tree}</div>}
        </div>
      </GraphViewport>
      {uncertain.length > 0 && (
        <div className="agent-pool uncertain-pool">
          <h3>Статус требует подтверждения</h3>
          <div className="pool-grid">
            {uncertain.map((a) => (
              <AgentCard key={a.id} agent={a} byId={byId} />
            ))}
          </div>
        </div>
      )}
      <div className="agent-pool">
        <h3>Свободные агенты</h3>
        {free.length ? (
          <div className="pool-grid">
            {free.map((a) => (
              <AgentCard key={a.role} agent={a} byId={byId} profile />
            ))}
          </div>
        ) : (
          <p>Свободных агентов нет.</p>
        )}
      </div>
    </div>
  );
}
function CapabilityMap({ inventory = {} }) {
  const groups = [
    ["agents", "Роли"],
    ["skills", "Навыки"],
    ["mcp", "MCP"],
    ["instructions", "Инструкции"],
    ["resources", "Ресурсы"],
  ];
  return (
    <section className="capability-map">
      <h2>Ресурсы рабочей области</h2>
      <p>Конфигурация на диске. Доступность в клиенте может отличаться.</p>
      {groups.map(([key, title]) => (
        <div key={key}>
          <h3>{title}</h3>
          {inventory[key]?.length ? (
            <ul>
              {inventory[key].map((item, i) => (
                <li key={`${item.path || item.name}-${i}`}>
                  <code>{item.name}</code>
                  {item.model && ` · ${item.model}`}
                  {item.model_reasoning_effort &&
                    ` · ${item.model_reasoning_effort}`}
                  {item.path && ` · ${item.path}`}
                  {item.enabled === false && " · отключён"}
                </li>
              ))}
            </ul>
          ) : (
            <p>Не найдены.</p>
          )}
        </div>
      ))}
      {inventory.errors > 0 && (
        <p role="status">
          Не удалось прочитать файлов конфигурации · {inventory.errors}
        </p>
      )}
    </section>
  );
}
const clientNames = { codex: "Codex", claude: "Claude Code", cursor: "Cursor" };
const adapterStates = {
  observed: "Найдены записи",
  not_found: "Записей нет",
  needs_scope: "Требуется привязка рабочей области",
};
const eventNames = {
  user: "Сообщение пользователя",
  assistant: "Сообщение агента",
  system: "Служебное событие",
  progress: "Прогресс",
  tool_call: "Вызов инструмента",
  tool_result: "Результат инструмента",
  file_updated: "Изменение файла",
  codex_event: "Событие Codex",
};
function SignalMark() {
  return (
    <svg className="signal-mark" viewBox="0 0 40 40" aria-hidden="true">
      <rect x="2" y="2" width="36" height="36" rx="11" fill="currentColor" />
      <path
        d="M10 23h5l4-11 5 17 3-10h4"
        fill="none"
        stroke="var(--signal-ink)"
        strokeWidth="2.5"
        strokeLinejoin="round"
      />
      <circle cx="10" cy="23" r="2" fill="var(--signal-ink)" />
    </svg>
  );
}
function ThemeGlyph({ dark }) {
  return (
    <svg
      width="19"
      height="19"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      aria-hidden="true"
    >
      {dark ? (
        <>
          <circle cx="12" cy="12" r="4" />
          <path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5" />
        </>
      ) : (
        <path d="M20.5 14.5A8.8 8.8 0 0 1 9.5 3.5a8.8 8.8 0 1 0 11 11Z" />
      )}
    </svg>
  );
}
function App() {
  const [theme, setTheme] = useState(() => {
    try {
      const saved = localStorage.getItem("office-theme");
      if (saved === "light" || saved === "dark") return saved;
    } catch {}
    return window.matchMedia?.("(prefers-color-scheme: dark)").matches
      ? "dark"
      : "light";
  });
  const [recording, setRecording] = useState(false);
  const [tab, setTab] = useState("live");
  const [data, setData] = useState(null),
    [error, setError] = useState(""),
    [selected, setSelected] = useState(null),
    [client, setClient] = useState("all");
  const allSessions = data?.activity?.sessions || [],
    sessions = allSessions.filter(
      (session) => client === "all" || session.client === client,
    );
  const view =
    sessions.find((session) => session.id === selected) ||
    (recording ? null : sessions[0]);
  useEffect(() => {
    if (recording) return;
    setSelected((previous) =>
      sessions.some((session) => session.id === previous)
        ? previous
        : sessions[0]?.id || null,
    );
  }, [data, client, recording]);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem("office-theme", theme);
    } catch {}
  }, [theme]);
  useEffect(() => {
    let stopped = false,
      timer,
      controller;
    async function poll() {
      controller = new AbortController();
      let timeout = setTimeout(() => controller.abort(), 8000);
      try {
        let r = await fetch("/api/snapshot", { signal: controller.signal });
        if (!r.ok) throw Error(`HTTP ${r.status}`);
        let d = await r.json();
        if (!stopped) {
          setData(d);
          setError("");
        }
      } catch (e) {
        if (!stopped)
          setError("Нет связи с backend. Данные могут быть устаревшими.");
      } finally {
        clearTimeout(timeout);
        if (!stopped) timer = setTimeout(poll, 1000);
      }
    }
    poll();
    return () => {
      stopped = true;
      clearTimeout(timer);
      controller?.abort();
    };
  }, []);
  return (
    <main>
      <header className="office-header">
        <div className="office-brand">
          <SignalMark />
          <div>
            <span className="eyebrow">Agents Office / рабочая станция</span>
            <h1>{data?.project || "Рабочая область"}</h1>
            <p>Наблюдайте за работой агентов и исследуйте их взаимодействия.</p>
          </div>
        </div>
        <div className="header-utilities">
          <div className="connection-state" role="status">
            {error ||
              `Подключено · ${data?.observed_at ? new Date(data.observed_at).toLocaleTimeString() : "Загрузка"}`}
          </div>
          <button
            className="theme-toggle"
            aria-label={
              theme === "dark"
                ? "Включить светлую тему"
                : "Включить тёмную тему"
            }
            title={theme === "dark" ? "Светлая тема" : "Тёмная тема"}
            onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
          >
            <ThemeGlyph dark={theme === "dark"} />
          </button>
        </div>
      </header>
      <nav className="board-tabs" role="tablist" aria-label="Режим доски">
        {[
          ["live", "Live"],
          ["records", "Записи"],
        ].map(([key, title]) => (
          <button
            key={key}
            id={`tab-${key}`}
            role="tab"
            tabIndex={tab === key ? 0 : -1}
            aria-selected={tab === key}
            aria-controls={`panel-${key}`}
            onClick={() => setTab(key)}
            onKeyDown={(event) => {
              if (
                ["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)
              ) {
                event.preventDefault();
                const next =
                  event.key === "Home"
                    ? "live"
                    : event.key === "End"
                      ? "records"
                      : key === "live"
                        ? "records"
                        : "live";
                setTab(next);
                document.getElementById(`tab-${next}`)?.focus();
              }
            }}
          >
            {title}
            {key === "live" && recording && (
              <span className="recording-indicator"> · запись</span>
            )}
          </button>
        ))}
      </nav>
      {data && (
        <>
          {data.collection_error && (
            <p role="alert" className="notice">
              Сбор данных временно недоступен. Показан последний снимок.
            </p>
          )}
          <div hidden={tab !== "live"} className="session-toolbar">
            <div className="activity-controls">
              <label>
                Клиент Live
                <select
                  disabled={recording}
                  aria-label="Клиент Live"
                  value={client}
                  onChange={(event) => setClient(event.target.value)}
                >
                  <option value="all">Все клиенты</option>
                  {Object.entries(clientNames).map(([key, name]) => (
                    <option key={key} value={key}>
                      {name} ·{" "}
                      {allSessions.filter((s) => s.client === key).length}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Сессия Live
                <select
                  disabled={recording}
                  aria-label="Сессия Live"
                  value={recording ? selected || "" : view?.id || ""}
                  onChange={(event) => setSelected(event.target.value)}
                >
                  {recording &&
                    selected &&
                    !sessions.some((item) => item.id === selected) && (
                      <option value={selected}>
                        Записываемая сессия временно отсутствует
                      </option>
                    )}
                  {!recording && sessions.length === 0 && (
                    <option value="">Нет сессий</option>
                  )}
                  {sessions.map((session) => (
                    <option key={session.id} value={session.id}>
                      {clientNames[session.client]} ·{" "}
                      {session.session_id.slice(-16)} ·{" "}
                      {session.last_seen
                        ? new Date(session.last_seen).toLocaleTimeString(
                            "ru-RU",
                          )
                        : "Нет времени"}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </div>
          <Recorder
            session={view}
            sessions={allSessions}
            onRecordingChange={setRecording}
            tab={tab}
            onShowRecordings={() => setTab("records")}
          />
          <div
            id="panel-live"
            role="tabpanel"
            aria-labelledby="tab-live"
            hidden={tab !== "live"}
          >
            <section className="live-board">
              <div className="section-heading">
                <div>
                  <span className="eyebrow">Сейчас в рабочей области</span>
                  <h2>Карта агентов</h2>
                </div>
                <span className="subtle">
                  {view ? clientNames[view.client] : "Нет выбранной сессии"} ·{" "}
                  {states[view?.runtime_status] || "Нет данных"}
                </span>
              </div>
              {view?.client === "codex" ? (
                <AgentGraph
                  key={view.id}
                  agents={view.agents}
                  roster={view.roster}
                />
              ) : (
                <div className="board-empty">
                  <b>{view ? "Метаданные сессии" : "Выберите сессию"}</b>
                  <p>
                    {view
                      ? "Полная карта связей доступна для Codex. Другие клиенты показывают наблюдаемые вызовы инструментов."
                      : "Сессии появятся после обнаружения журналов текущей рабочей области."}
                  </p>
                  {view && (
                    <p>Инструменты · {view.tools.join(", ") || "Нет данных"}</p>
                  )}
                </div>
              )}
              {view?.caught_up === false && (
                <p role="status">Чтение журнала продолжается.</p>
              )}
            </section>
            <details className="workspace-details">
              <summary>Сессия и источники наблюдений</summary>
              <p>
                <code>{view?.session_id || "Нет сессии"}</code>
              </p>
              <p>
                Последняя запись ·{" "}
                {view?.last_seen
                  ? new Date(view.last_seen).toLocaleString("ru-RU")
                  : "Нет времени"}{" "}
                · {eventNames[view?.last_event] || "Запись журнала"}
              </p>
              {view?.parent && <p>Родитель · {view.parent}</p>}
              <div className="activity-summary">
                {Object.entries(clientNames).map(([key, name]) => (
                  <p key={key}>
                    <b>{name}</b> ·{" "}
                    {allSessions.filter((s) => s.client === key).length} сессий
                    ·{" "}
                    {adapterStates[
                      data.activity?.adapters.find((a) => a.client === key)
                        ?.status
                    ] || "Нет данных"}
                  </p>
                ))}
              </div>
              {data.activity?.adapters.some((a) => a.invalid_binding) && (
                <p role="status">
                  OFFICE_CURSOR_PROJECT должен содержать одно имя каталога без
                  пути.
                </p>
              )}
              <p>
                Наблюдение ·{" "}
                {view?.evidence === "file_metadata"
                  ? "Метаданные файла"
                  : "Записи журнала"}{" "}
                · {view?.recent ? "За последние 2 минуты" : "История"}
              </p>
              <p>Инструменты · {view?.tools.join(", ") || "Нет данных"}</p>
              <p>Метаданные журналов не подтверждают открытый клиент.</p>
            </details>
            <details className="workspace-details">
              <summary>Знания и инструменты</summary>
              <Knowledge data={data.knowledge} />
              <CapabilityMap inventory={data.inventory} />
            </details>
            <details className="workspace-details">
              <summary>Последние события</summary>
              <ol className="events">
                {[...(view?.events || [])]
                  .reverse()
                  .slice(0, 30)
                  .map((e) => (
                    <li key={e.id}>
                      {new Date(e.timestamp).toLocaleTimeString()} ·{" "}
                      {e.agent.slice(0, 8)} · {e.kind} · {e.name}
                    </li>
                  ))}
              </ol>
            </details>
            <details className="workspace-details">
              <summary>Границы наблюдения</summary>
              <ul>
                {data.limitations.map((x) => (
                  <li key={x}>{x}</li>
                ))}
              </ul>
              <p>
                Ошибок адаптеров ·{" "}
                {data.adapter_errors + (data.activity?.errors || 0)}
              </p>
              <code>{data.workspace}</code>
            </details>
          </div>
        </>
      )}
    </main>
  );
}
createRoot(document.getElementById("root")).render(<App />);
