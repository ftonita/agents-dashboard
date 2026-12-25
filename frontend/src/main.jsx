import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import "./style.css";
import Knowledge from "./Knowledge.jsx";
import Recorder, { AgentGlyph } from "./Recorder.jsx";
import { clientNames, sessionLabels } from "./session-labels.mjs";
import SessionSelect from "./SessionSelect.jsx";
import CapabilityPreview from "./CapabilityPreview.jsx";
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
    triggers = React.useRef(new Map()),
    closeTimer = React.useRef(null),
    signature = items
      .map((item) => `${item.key}:${item.relation}:${item.status || ""}`)
      .join("|");
  useEffect(() => {
    setPreview(null);
    setPinned(null);
  }, [agent.id]);
  useEffect(() => {
    if (agent.status !== "running") {
      setPreview(null);
      setPinned(null);
    }
  }, [agent.status]);
  useEffect(() => () => clearTimeout(closeTimer.current), []);
  useEffect(() => {
    if (pinned && !items.some((item) => item.key === pinned)) setPinned(null);
    if (preview && !items.some((item) => item.key === preview))
      setPreview(null);
  }, [signature, pinned, preview]);
  const selected = items.find((item) => item.key === (pinned || preview)),
    panelId = `capability-${agent.id.replace(/[^\w-]/g, "-")}`;
  const close = React.useCallback(() => {
    clearTimeout(closeTimer.current);
    setPreview(null);
    setPinned(null);
  }, []);
  if (agent.status !== "running" || !items.length) return null;
  function keepOpen() {
    clearTimeout(closeTimer.current);
  }
  function leave() {
    clearTimeout(closeTimer.current);
    closeTimer.current = setTimeout(() => setPreview(null), 160);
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
              ref={(node) => {
                if (node) triggers.current.set(item.key, node);
                else triggers.current.delete(item.key);
              }}
              aria-expanded={selected?.key === item.key}
              aria-controls={panelId}
              onMouseEnter={() => { keepOpen(); setPreview(item.key); }}
              onMouseLeave={leave}
              onFocus={() => { keepOpen(); setPreview(item.key); }}
              onBlur={leave}
              onClick={() => {
                keepOpen();
                const next = pinned === item.key ? null : item.key;
                setPinned(next);
                setPreview(next);
              }}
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
        <CapabilityPreview
          trigger={triggers.current.get(selected.key)}
          pinned={Boolean(pinned)}
          id={panelId}
          onDismiss={close}
          onEnter={keepOpen}
          onLeave={leave}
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
        </CapabilityPreview>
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
      <details className="agent-capabilities">
        <summary>Инструменты · {agent.tools.length}</summary>
        <CapabilityBadges agent={agent} />
      </details>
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
          {agent.role} · {model || "Модель не задана"}
        </p>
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
    anchor = React.useRef(null),
    layout = React.useRef(null);
  const [size, setSize] = useState({ width: 1, height: 1 }),
    [viewport, setViewport] = useState({ width: 1, height: 1 });
  const [manualScale, setManualScale] = useState(1),
    [autoFit, setAutoFit] = useState(false),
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
  const contentTop = Math.max(24, (stageHeight - size.height * scale) / 2);
  React.useLayoutEffect(() => {
    const measure = () => {
      const node = canvas.current,
        tree = content.current;
      if (!node.clientWidth || !node.clientHeight || !tree.offsetWidth || !tree.offsetHeight) return;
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
    if (viewport.width <= 1 || size.width <= 1) return;
    if (autoFit) {
      node.scrollLeft = (stageWidth - viewport.width) / 2;
      node.scrollTop = 0;
    } else if (anchor.current) {
      const point = anchor.current;
      node.scrollLeft = contentLeft + point.x * scale - viewport.width / 2;
      node.scrollTop = contentTop + point.y * scale - viewport.height / 2;
    } else if (layout.current) {
      node.scrollLeft += contentLeft - layout.current.left;
      node.scrollTop += contentTop - layout.current.top;
    } else {
      node.scrollLeft = 0;
      node.scrollTop = (stageHeight - viewport.height) / 2;
    }
    layout.current = { left: contentLeft, top: contentTop };
    anchor.current = null;
  }, [
    scale,
    stageWidth,
    stageHeight,
    autoFit,
    viewport.width,
    viewport.height,
    contentLeft,
    contentTop,
    size.width,
  ]);
  function zoom(next) {
    next = Math.min(2.4, Math.max(0.05, next));
    if (!autoFit && next === scale) return;
    const node = canvas.current;
    anchor.current = {
      x: (node.scrollLeft + viewport.width / 2 - contentLeft) / scale,
      y: (node.scrollTop + viewport.height / 2 - contentTop) / scale,
    };
    setManualScale(next);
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
  }, [scale, viewport.width, viewport.height, contentLeft, contentTop, autoFit]);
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
            style={{
              left: contentLeft,
              top: contentTop,
              transform: `scale(${scale})`,
            }}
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
        <details className="agent-pool uncertain-pool">
          <summary>Статус требует подтверждения · {uncertain.length}</summary>

          <div className="pool-grid">
            {uncertain.map((a) => (
              <AgentCard key={a.id} agent={a} byId={byId} />
            ))}
          </div>
        </details>
      )}
      <details className="agent-pool">
        <summary>Свободные агенты · {free.length}</summary>

        {free.length ? (
          <div className="pool-grid">
            {free.map((a) => (
              <AgentCard key={a.role} agent={a} byId={byId} profile />
            ))}
          </div>
        ) : (
          <p>Свободных агентов нет.</p>
        )}
      </details>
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
function SessionOverview({ session, sessions }) {
  const events = session?.events || session?.tool_calls || [],
    agents = session?.agents || [];
  const times = events
      .map((e) => Date.parse(e.timestamp))
      .filter(Number.isFinite),
    lo = Math.min(...times),
    hi = Math.max(...times);
  const bins = Array.from({ length: 24 }, () => 0);
  for (const t of times)
    bins[Math.min(23, Math.floor(((t - lo) / Math.max(1, hi - lo)) * 24))]++;
  const peak = Math.max(1, ...bins),
    points = bins
      .map((n, i) => `${(i / 23) * 380},${76 - (n / peak) * 57}`)
      .join(" ");
  return (
    <div className="overview-band">
      <article className="activity-tile">
        <div>
          <h2>Активность сессии</h2>
          <span>Последние события</span>
        </div>
        <strong>
          {events.length}
          <small> · событий</small>
        </strong>
        {times.length ? (
          <svg
            viewBox="0 0 380 90"
            preserveAspectRatio="none"
            role="img"
            aria-label="Количество событий в 24 интервалах от первого до последнего события"
          >
            <path
              d={`M0,90 L${points} L380,90Z`}
              fill="currentColor"
              opacity=".1"
            />
            <polyline
              points={points}
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
            />
          </svg>
        ) : (
          <p className="activity-empty">Ожидаем события с отметками времени</p>
        )}
        <footer>
          <span>
            {times.length
              ? new Date(lo).toLocaleTimeString("ru-RU")
              : "Нет данных"}
          </span>
          <span>
            {times.length ? new Date(hi).toLocaleTimeString("ru-RU") : ""}
          </span>
        </footer>
      </article>
      {[
        ["Агенты", agents.length, "Участники сессии"],
        ["Инструменты", session?.tools?.length || 0, "Уникальные имена"],
        ["Сессии", sessions.length, "В рабочей области"],
      ].map(([label, n, detail], i) => (
        <article className={`metric-tile metric-${i}`} key={label}>
          <h2>{label}</h2>
          <strong>{n}</strong>
          <span>{detail}</span>
          <div className="metric-symbol">
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.7"
              aria-hidden="true"
            >
              {i === 0 ? (
                <>
                  <circle cx="9" cy="8" r="3" />
                  <path d="M3 21v-3a6 6 0 0 1 12 0v3M16 5a3 3 0 0 1 0 6m2 3a5 5 0 0 1 3 5v2" />
                </>
              ) : i === 1 ? (
                <path d="m14 4 2 4 4 2a7 7 0 0 1-8 7l-6 5-4-4 5-6a7 7 0 0 1 7-8Zm-8 13-1 1" />
              ) : (
                <>
                  <path d="m12 2 10 5-10 5L2 7Zm-10 10 10 5 10-5M2 17l10 5 10-5" />
                </>
              )}
            </svg>
          </div>
        </article>
      ))}
    </div>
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
  const [verticalRail, setVerticalRail] = useState(
    () => window.matchMedia("(min-width:761px)").matches,
  );
  useEffect(() => {
    const media = window.matchMedia("(min-width:761px)");
    const sync = () => setVerticalRail(media.matches);
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, []);
  function openSection(id) {
    setTab("live");
    requestAnimationFrame(() => {
      const section = document.getElementById(id);
      if (section) {
        section.open = true;
        section.querySelector("summary")?.focus();
        section.scrollIntoView({ block: "nearest" });
      }
    });
  }
  const [recording, setRecording] = useState(false);
  const [tab, setTab] = useState("live");
  useEffect(() => {
    const surface = document.querySelector(".workspace-surface");
    if (surface) surface.scrollTop = 0;
  }, [tab]);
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
  const labels = sessionLabels(allSessions, data?.project);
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
    <main className="app-frame">
      <span className="rail-logo" title="Agents Dashboard">
        <SignalMark />
      </span>
      <nav
        className="board-tabs"
        role="tablist"
        aria-orientation={verticalRail ? "vertical" : "horizontal"}
        aria-label="Режим доски"
      >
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
                [
                  "ArrowLeft",
                  "ArrowRight",
                  "ArrowUp",
                  "ArrowDown",
                  "Home",
                  "End",
                ].includes(event.key)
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
            <span className="rail-glyph" aria-hidden="true">
              {key === "live" ? (
                <svg viewBox="0 0 24 24">
                  <rect x="3" y="3" width="7" height="7" rx="1" />
                  <rect x="14" y="3" width="7" height="7" rx="1" />
                  <rect x="3" y="14" width="7" height="7" rx="1" />
                  <rect x="14" y="14" width="7" height="7" rx="1" />
                </svg>
              ) : (
                <svg viewBox="0 0 24 24">
                  <rect x="3" y="5" width="18" height="15" rx="3" />
                  <path d="M8 5V3m8 2V3m-6 7 6 3-6 3Z" />
                </svg>
              )}
            </span>
            {title}
            {key === "live" && recording && (
              <span className="recording-indicator"> · запись</span>
            )}
          </button>
        ))}
      </nav>
      <nav className="rail-shortcuts" aria-label="Разделы сессии">
        <button
          onClick={() => openSection("session-info")}
          title="Открыть сведения о сессии"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="12" cy="12" r="9" />
            <path d="M12 11v6m0-10v1" />
          </svg>
          <span>Сессия</span>
        </button>
        <button
          onClick={() => openSection("knowledge-info")}
          title="Открыть знания и инструменты"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M3 4h7l2 2 2-2h7v15h-7l-2 2-2-2H3Zm9 2v15" />
          </svg>
          <span>Знания</span>
        </button>
      </nav>
      <div className="workspace-surface">
        <header className="office-header">
          <div className="office-brand">
            <span className="brand-symbol">
              <SignalMark />
            </span>
            <div>
              <span className="eyebrow">Agents Dashboard</span>
              <h1>{tab === "live" ? "Обзор сессии" : "Библиотека записей"}</h1>
              <p>
                Наблюдайте за работой агентов и исследуйте их взаимодействия.
              </p>
            </div>
          </div>
          {data && (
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
                  <SessionSelect
                    disabled={recording}
                    aria-label="Сессия Live"
                    text={view ? labels.get(view.id) : recording ? "Записываемая сессия временно отсутствует" : "Нет сессий"}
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
                        {labels.get(session.id)}
                      </option>
                    ))}
                  </SessionSelect>
                </label>
              </div>
            </div>
          )}
          <div className="header-utilities">
            <span className="project-name">{data?.project}</span>
            <div className="connection-state" role="status">
              {error ||
                `Подключено · ${data?.observed_at ? new Date(data.observed_at).toLocaleTimeString("ru-RU") : "Загрузка"}`}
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
        {data && (
          <>
            {data.collection_error && (
              <p role="alert" className="notice">
                Сбор данных временно недоступен. Показан последний снимок.
              </p>
            )}
            {tab === "live" && (
              <SessionOverview session={view} sessions={allSessions} />
            )}
            <div className={`board-composition mode-${tab}`}>
              <Recorder
                session={view}
                sessions={allSessions}
                workspace={data.project}
                onRecordingChange={setRecording}
                tab={tab}
                onShowRecordings={() => setTab("records")}
                onShowLive={() => setTab("live")}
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
                      {view ? clientNames[view.client] : "Нет выбранной сессии"}{" "}
                      · {states[view?.runtime_status] || "Нет данных"}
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
                        <p>
                          Инструменты · {view.tools.join(", ") || "Нет данных"}
                        </p>
                      )}
                    </div>
                  )}
                  {view?.caught_up === false && (
                    <p role="status">Чтение журнала продолжается.</p>
                  )}
                </section>
                <details className="workspace-details" id="session-info">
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
                        {allSessions.filter((s) => s.client === key).length}{" "}
                        сессий ·{" "}
                        {adapterStates[
                          data.activity?.adapters.find((a) => a.client === key)
                            ?.status
                        ] || "Нет данных"}
                      </p>
                    ))}
                  </div>
                  {data.activity?.adapters.some((a) => a.invalid_binding) && (
                    <p role="status">
                      OFFICE_CURSOR_PROJECT должен содержать одно имя каталога
                      без пути.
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
                <details className="workspace-details" id="knowledge-info">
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
                          {new Date(e.timestamp).toLocaleTimeString("ru-RU")} ·{" "}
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
            </div>
          </>
        )}
      </div>
    </main>
  );
}
createRoot(document.getElementById("root")).render(<App />);
