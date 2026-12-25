import React, { useEffect, useRef, useState } from "react";
import { appendRecording, beginRecording } from "./recording.mjs";
import "./recorder.css";
import SessionSelect from "./SessionSelect.jsx";
import { sessionDate, sessionLabels } from "./session-labels.mjs";

const clock = (value) =>
  value ? new Date(value).toLocaleTimeString("ru-RU") : "Время неизвестно";

export function AgentGlyph({ index = 0 }) {
  const forms = [
    <circle key="a" cx="12" cy="12" r="7" />,
    <path key="b" d="m12 3 9 9-9 9-9-9Z" />,
    <rect key="c" x="5" y="5" width="14" height="14" rx="2" />,
    <path key="d" d="m12 4 9 16H3Z" />,
  ];
  return (
    <svg
      className="agent-glyph"
      width="22"
      height="22"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      aria-hidden="true"
    >
      {forms[index % forms.length]}
      <circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none" />
    </svg>
  );
}
function ActionGlyph({ kind }) {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      aria-hidden="true"
    >
      {kind === "tool" ? (
        <path d="m5 7 5 5-5 5m8 0h6" />
      ) : kind === "turn" ? (
        <path d="m10 5 9 7-9 7Z" />
      ) : (
        <>
          <circle cx="6" cy="6" r="2" />
          <circle cx="18" cy="18" r="2" />
          <path d="M6 8v10h10M8 6h10v10" />
        </>
      )}
    </svg>
  );
}
function InteractionBoard({ steps, position, seek }) {
  const active = steps[position],
    graph = useRef(null),
    actorViewport = useRef(null);
  const [picked, setPicked] = useState(null);
  const [mapWidth, setMapWidth] = useState(320);
  useEffect(() => {
    const viewport = actorViewport.current;
    if (!viewport) return;
    const measure = () => {
      if (viewport.clientWidth) setMapWidth(viewport.clientWidth);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(viewport);
    return () => observer.disconnect();
  }, []);
  const actors = new Map(),
    links = new Map();
  for (const step of steps.slice(0, position + 1)) {
    const chain = step.actors?.length
      ? step.actors
      : [{ id: step.agent, name: step.agent }];
    chain.forEach((actor, index) => {
      actors.set(actor.id, actor);
      if (index)
        links.set(`${chain[index - 1].id}/${actor.id}`, [
          chain[index - 1].id,
          actor.id,
        ]);
    });
  }
  const nodes = [...actors.values()],
    activeIds = new Set(
      active?.actors?.map((actor) => actor.id) || [active?.agent],
    );
  const selected = nodes.find((actor) => actor.id === picked);
  useEffect(() => {
    setPicked(null);
  }, [position]);
  const depths = new Map();
  function depth(id, seen = new Set()) {
    if (depths.has(id)) return depths.get(id);
    if (seen.has(id)) return 0;
    seen.add(id);
    const parent = [...links.values()].find(([, child]) => child === id)?.[0];
    const value = parent ? depth(parent, seen) + 1 : 0;
    depths.set(id, value);
    return value;
  }
  const counts = new Map(),
    locations = new Map();
  nodes.forEach((actor) => {
    const column = depth(actor.id);
    counts.set(column, (counts.get(column) || 0) + 1);
  });
  const maxRows = Math.max(1, ...counts.values()),
    maxDepth = Math.max(0, ...depths.values());
  const compact = mapWidth < 620,
    nodeWidth = compact ? 128 : 156,
    nodeHeight = 72,
    stride = compact ? 148 : 210,
    rowPitch = 86;
  const contentWidth = 32 + maxDepth * stride + nodeWidth;
  const startX = 16 + (Math.max(mapWidth, contentWidth) - contentWidth) / 2;
  const columnRows = new Map();
  nodes.forEach((actor) => {
    const column = depth(actor.id),
      row = columnRows.get(column) || 0;
    columnRows.set(column, row + 1);
    locations.set(actor.id, {
      x: startX + column * stride,
      y:
        16 +
        ((maxRows - (counts.get(column) || 1)) * rowPitch) / 2 +
        row * rowPitch,
    });
  });
  const width = Math.max(mapWidth, 32 + maxDepth * stride + nodeWidth),
    height = Math.max(190, maxRows * rowPitch + 16);
  useEffect(() => {
    const target = graph.current?.querySelector('[aria-current="step"]');
    if (target)
      graph.current.scrollLeft =
        target.offsetLeft -
        graph.current.offsetLeft -
        graph.current.clientWidth / 2 +
        target.clientWidth / 2;
  }, [position]);
  useEffect(() => {
    const viewport = actorViewport.current;
    if (!viewport || !active) return;
    const followActive = () => {
      const target = viewport.querySelector('[data-current="true"]');
      if (!target || !viewport.clientWidth || !viewport.clientHeight) return;
      const actorBounds = target.getBoundingClientRect();
      const bounds = viewport.getBoundingClientRect();
      if (viewport.scrollWidth > viewport.clientWidth + 1)
        viewport.scrollLeft +=
          actorBounds.left -
          bounds.left +
          actorBounds.width / 2 -
          viewport.clientWidth / 2;
      else viewport.scrollLeft = 0;
      if (viewport.scrollHeight > viewport.clientHeight + 1)
        viewport.scrollTop +=
          actorBounds.top -
          bounds.top +
          actorBounds.height / 2 -
          viewport.clientHeight / 2;
      else viewport.scrollTop = 0;
    };
    followActive();
    const observer = new ResizeObserver(followActive);
    observer.observe(viewport);
    return () => observer.disconnect();
  }, [position, active?.agent, nodes.length, mapWidth]);
  return (
    <div className="playback-layout">
      <div className="interaction-canvas" aria-label="Взаимодействия агентов">
        <div className="canvas-heading">
          <span className="eyebrow">Карта взаимодействий</span>
          <span>Агентов · {nodes.length}</span>
        </div>
        {!active ? (
          <div className="board-empty">
            <b>Начало записи</b>
            <p>Нажмите «Вперёд» или выберите действие на шкале.</p>
          </div>
        ) : (
          <>
            <div
              className="actor-map"
              ref={actorViewport}
              role="group"
              aria-label="Связанные участники записи"
            >
              <div
                className="actor-map-stage"
                style={{ width, height, "--tile-width": `${nodeWidth}px` }}
              >
                <svg width={width} height={height} aria-hidden="true">
                  {[...links.values()].map(([from, to]) => {
                    const a = locations.get(from),
                      b = locations.get(to);
                    return (
                      <path
                        key={`${from}/${to}`}
                        className={
                          activeIds.has(from) && activeIds.has(to)
                            ? "active-edge"
                            : ""
                        }
                        d={`M${a.x + nodeWidth},${a.y + nodeHeight / 2} C${a.x + nodeWidth + 24},${a.y + nodeHeight / 2} ${b.x - 24},${b.y + nodeHeight / 2} ${b.x},${b.y + nodeHeight / 2}`}
                      />
                    );
                  })}
                </svg>
                {nodes.map((actor, index) => {
                  const point = locations.get(actor.id);
                  return (
                    <button
                      key={actor.id}
                      data-current={
                        actor.id === active.agent ? "true" : undefined
                      }
                      style={{ left: point.x, top: point.y }}
                      className={`actor-tile ${activeIds.has(actor.id) ? "on-path" : ""}`}
                      aria-pressed={picked === actor.id}
                      onClick={() => setPicked(actor.id)}
                    >
                      <AgentGlyph index={index} />
                      <b>{actor.name}</b>
                      <small>
                        {actor.id === active.agent
                          ? "Выполняет действие"
                          : activeIds.has(actor.id)
                            ? "В цепочке вызова"
                            : "Участник записи"}
                      </small>
                    </button>
                  );
                })}
              </div>
            </div>
            <div
              className="interaction-path"
              aria-label="Цепочка текущего действия"
            >
              {(active.actors?.length
                ? active.actors
                : [{ id: active.agent, name: active.agent }]
              ).map((actor) => (
                <React.Fragment key={actor.id}>
                  <button onClick={() => setPicked(actor.id)}>
                    {actor.name}
                  </button>
                  <span aria-hidden="true">→</span>
                </React.Fragment>
              ))}
              <div className="action-tile">
                <ActionGlyph kind={active.kind} />
                <small>{active.kind}</small>
                <b>{active.name}</b>
                <span>Текущее действие</span>
              </div>
            </div>
          </>
        )}
      </div>
      <aside className="step-inspector" aria-live="polite">
        <span className="eyebrow">
          {selected ? "Выбранный агент" : "Текущий шаг"}
        </span>
        <h3>{selected?.name || active?.name || "Готово к просмотру"}</h3>
        {selected ? (
          <>
            <p>
              Действий до этого шага ·{" "}
              {
                steps
                  .slice(0, position + 1)
                  .filter((step) => step.agent === selected.id).length
              }
            </p>
            <code>{selected.id}</code>
            <div className="actor-actions">
              <button
                disabled={
                  !steps.some(
                    (step, index) =>
                      index < position && step.agent === selected.id,
                  )
                }
                onClick={() =>
                  seek(
                    steps.findLastIndex(
                      (step, index) =>
                        index < position && step.agent === selected.id,
                    ),
                  )
                }
              >
                Предыдущее действие
              </button>
              <button
                disabled={
                  !steps.some(
                    (step, index) =>
                      index > position && step.agent === selected.id,
                  )
                }
                onClick={() =>
                  seek(
                    steps.findIndex(
                      (step, index) =>
                        index > position && step.agent === selected.id,
                    ),
                  )
                }
              >
                Следующее действие
              </button>
            </div>
          </>
        ) : active ? (
          <>
            <p>
              {active.kind} · {clock(active.timestamp)}
            </p>
            <p>
              {active.actors?.map((actor) => actor.name).join(" → ") ||
                active.agent}
            </p>
            <p>
              Шаг {position + 1} из {steps.length}
            </p>
          </>
        ) : (
          <p>
            Шкала ниже содержит все записанные действия. Выберите любое из них.
          </p>
        )}
      </aside>
      <div className="timeline-section">
        <div className="canvas-heading">
          <b>Шкала действий</b>
          <span>Нажмите на узел для перехода</span>
        </div>
        <div
          className="action-timeline"
          ref={graph}
          aria-label="Все записанные действия"
        >
          {steps.map((step, index) => (
            <button
              key={index}
              aria-label={`Шаг ${index + 1}: ${step.name}`}
              aria-current={index === position ? "step" : undefined}
              className={index <= position ? "visited" : ""}
              onClick={() => seek(index)}
            >
              <span className="timeline-index">
                {String(index + 1).padStart(2, "0")}
              </span>
              <span className="timeline-dot">
                <ActionGlyph kind={step.kind} />
              </span>
              <span>{step.name}</span>
              <small>{clock(step.timestamp)}</small>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

export default function Recorder({
  session,
  sessions,
  workspace,
  onRecordingChange,
  tab,
  onShowRecordings,
  onShowLive,
}) {
  const [records, setRecords] = useState([]),
    [activeId, setActiveId] = useState(null),
    [sessionId, setSessionId] = useState(""),
    [position, setPosition] = useState(-1),
    [playing, setPlaying] = useState(false),
    [speed, setSpeed] = useState(1);
  const capture = useRef(null),
    counter = useRef(0);
  const sync = (record) => {
    capture.current = record?.recording ? record : null;
    setRecords((previous) =>
      previous.map((item) => (item.key === record.key ? record : item)),
    );
    onRecordingChange(Boolean(record.recording));
  };
  useEffect(() => {
    const record = capture.current;
    if (record)
      sync(
        appendRecording(
          record,
          sessions.find((item) => item.id === record.sessionId),
        ),
      );
  }, [sessions]);
  useEffect(() => {
    if (!records.some((item) => item.sessionId === sessionId)) {
      setSessionId(records.at(-1)?.sessionId || "");
      setActiveId(null);
    }
  }, [records, sessionId]);
  const options = [
    ...new Map(records.map((record) => [record.sessionId, record])).values(),
  ];
  const labels = sessionLabels(options, workspace);
  const filtered = records.filter((record) => record.sessionId === sessionId),
    record = filtered.find((item) => item.key === activeId) || filtered.at(-1);
  const steps = record?.steps || [];
  const displayPosition = Math.max(-1, Math.min(position, steps.length - 1));
  const removeRecord = () => {
    const remaining = records.filter((item) => item.key !== record.key);
    const next =
      remaining.filter((item) => item.sessionId === sessionId).at(-1) ||
      remaining.at(-1);
    setPlaying(false);
    setRecords(remaining);
    setSessionId(next?.sessionId || "");
    setActiveId(next?.key || null);
    setPosition(next?.steps.length ? 0 : -1);
  };
  useEffect(() => {
    setPlaying(false);
    setPosition(steps.length ? 0 : -1);
  }, [record?.key]);
  useEffect(() => {
    setPlaying(false);
  }, [tab]);
  useEffect(() => {
    if (!playing || tab !== "records") return;
    if (position >= steps.length - 1) {
      setPlaying(false);
      return;
    }
    const timer = setTimeout(
      () => setPosition((value) => value + 1),
      1000 / speed,
    );
    return () => clearTimeout(timer);
  }, [playing, position, speed, steps.length, tab]);
  const start = () => {
    if (!session) return;
    const next = {
      ...beginRecording(session),
      key: ++counter.current,
      started: new Date().toISOString(),
      client: session.client,
      workspace,
      created_at: sessionDate(session),
    };
    capture.current = next;
    setRecords((previous) => [...previous, next]);
    setSessionId(next.sessionId);
    setActiveId(next.key);
    setPosition(-1);
    setPlaying(false);
    onRecordingChange(true);
  };
  const stop = () => {
    const next = { ...capture.current, recording: false };
    sync(next);
    setSessionId(next.sessionId);
    setActiveId(next.key);
    setPosition(next.steps.length ? 0 : -1);
    setPlaying(false);
    onShowRecordings();
  };
  const seek = (value) => {
    setPlaying(false);
    setPosition(Math.max(-1, Math.min(value, steps.length - 1)));
  };
  return (
    <>
      {tab === "live" && (
        <aside className="capture-column">
          <div
            className="capture-bar"
            role="group"
            aria-label="Запись выбранной сессии"
          >
            <div>
              <b>
                {capture.current ? "Запись идёт" : "Запишите взаимодействия"}
              </b>
              <span>
                {capture.current ? (
                  <>Действий · <span className="capture-count">{capture.current.steps.length}</span> · можно переключиться во вкладку «Записи»</>
                ) : "Выберите сессию и начните запись. Всё останется в памяти вкладки."}
              </span>
            </div>
            {capture.current ? (
              <button
                className="primary-button recording-button"
                onClick={stop}
              >
                Остановить запись
              </button>
            ) : (
              <button
                className="primary-button"
                disabled={!session}
                onClick={start}
              >
                Начать запись
              </button>
            )}
          </div>
          <div className="recent-activity">
            <h3>Последние действия</h3>
            {[...(session?.events || session?.tool_calls || [])]
              .slice(-4)
              .reverse()
              .map((event, index) => (
                <div key={event.event_id || `${event.id}-${index}`}>
                  <span className="event-mark">↗</span>
                  <div>
                    <b>{event.name}</b>
                    <small>{clock(event.timestamp)}</small>
                  </div>
                </div>
              ))}
            {!(session?.events || session?.tool_calls || []).length && (
              <p>Новые действия появятся здесь</p>
            )}
          </div>
        </aside>
      )}
      <div
        id="panel-records"
        role="tabpanel"
        aria-labelledby="tab-records"
        hidden={tab !== "records"}
      >
        <section className="recordings-panel">
          <div className="section-heading">
            <div>
              <span className="eyebrow">Просмотр взаимодействий</span>
              <h2 className="sr-only">Записи сессий</h2>
            </div>
            <span className="subtle">
              Записей · {records.length} · в памяти вкладки
            </span>
          </div>
          <div className="recording-selectors">
            <label>
              Сессия записи
              <SessionSelect
                aria-label="Сессия записи"
                text={labels.get(sessionId) || "Нет записанных сессий"}
                value={sessionId}
                onChange={(event) => {
                  setSessionId(event.target.value);
                  setActiveId(null);
                }}
              >
                {!options.length && (
                  <option value="">Нет записанных сессий</option>
                )}
                {options.map((item) => (
                  <option key={item.sessionId} value={item.sessionId}>
                    {labels.get(item.sessionId)}
                  </option>
                ))}
              </SessionSelect>
            </label>
            <label>
              Запись
              <select
                aria-label="Запись"
                value={record?.key || ""}
                onChange={(event) => setActiveId(Number(event.target.value))}
              >
                {!filtered.length && <option value="">Нет записей</option>}
                {filtered.map((item, index) => (
                  <option key={item.key} value={item.key}>
                    {index + 1} · {clock(item.started)} · действий{" "}
                    {item.steps.length}
                    {item.recording ? " · запись идёт" : ""}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {!record ? (
            <div className="board-empty recording-empty">
              <svg
                className="recording-empty-art"
                viewBox="0 0 360 160"
                role="img"
                aria-label="Связанные участники и воспроизведение"
              >
                <path
                  d="M72 80H148m64 0h76M180 48V26"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.5"
                />
                <rect
                  x="22"
                  y="50"
                  width="62"
                  height="62"
                  rx="17"
                  fill="#e2f1fd"
                />
                <rect
                  x="275"
                  y="50"
                  width="62"
                  height="62"
                  rx="17"
                  fill="#dcefdc"
                />
                <rect
                  x="148"
                  y="48"
                  width="64"
                  height="64"
                  rx="19"
                  fill="#e7e0f3"
                />
                <circle
                  cx="53"
                  cy="80"
                  r="10"
                  fill="none"
                  stroke="#344e65"
                  strokeWidth="2"
                />
                <path d="m172 67 22 13-22 13Z" fill="#4c426a" />
                <rect
                  x="296"
                  y="71"
                  width="20"
                  height="20"
                  rx="4"
                  fill="none"
                  stroke="#355740"
                  strokeWidth="2"
                />
                <circle cx="180" cy="23" r="6" fill="#c9b986" />
              </svg>
              <b>Здесь появятся записи</b>
              <p>
                Выберите сессию в Live и начните запись, чтобы исследовать
                действия агентов.
              </p>
              <button className="primary-button" onClick={onShowLive}>
                Перейти в Live
              </button>
            </div>
          ) : (
            <>
              {record.unavailable && (
                <p role="status" className="notice">
                  Сессия временно недоступна. Запись ожидает данные.
                </p>
              )}
              {record.warning && (
                <p role="status" className="notice">
                  {record.warning}
                </p>
              )}
              {record.recording ? (
                <div className="capture-bar">
                  <p role="status">Запись идёт · действий {steps.length}</p>
                  <button className="primary-button" onClick={stop}>
                    Остановить запись
                  </button>
                </div>
              ) : (
                <div className="playback-toolbar">
                  <div
                    className="transport"
                    role="group"
                    aria-label="Воспроизведение"
                  >
                    <button onClick={() => seek(-1)} disabled={!steps.length}>
                      В начало
                    </button>
                    <button
                      onClick={() => seek(position - 1)}
                      disabled={position < 0}
                    >
                      Назад
                    </button>
                    <button
                      className="primary-button"
                      disabled={!steps.length}
                      onClick={() => {
                        if (!playing && position === steps.length - 1)
                          setPosition(-1);
                        setPlaying(!playing);
                      }}
                    >
                      {playing ? "Пауза" : "Воспроизвести"}
                    </button>
                    <button
                      disabled={position >= steps.length - 1}
                      onClick={() => seek(position + 1)}
                    >
                      Вперёд
                    </button>
                  </div>
                  <label>
                    Скорость
                    <select
                      aria-label="Скорость воспроизведения"
                      value={speed}
                      onChange={(event) => setSpeed(Number(event.target.value))}
                    >
                      {[0.25, 0.5, 1, 2, 4].map((value) => (
                        <option key={value} value={value}>
                          {value}×
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="playback-seek">
                    Шаг {displayPosition + 1} из {steps.length}
                    <input
                      aria-label="Шаг записи"
                      type="range"
                      min="-1"
                      max={Math.max(-1, steps.length - 1)}
                      value={displayPosition}
                      disabled={record.recording || !steps.length}
                      onChange={(event) => seek(Number(event.target.value))}
                    />
                  </label>
                  <button className="delete-recording" onClick={removeRecord}>
                    Удалить запись
                  </button>
                </div>
              )}

              {record.recording ? (
                <div className="board-empty">
                  <b>Фиксируем новые действия</b>
                  <p>Остановите запись для интерактивного просмотра.</p>
                </div>
              ) : (
                <InteractionBoard
                  key={record.key}
                  steps={steps}
                  position={displayPosition}
                  seek={seek}
                />
              )}
            </>
          )}
          <p className="recording-footnote">
            После обновления страницы записи исчезнут. Опрос журналов
            выполняется примерно раз в секунду, поэтому возможны пропуски.
            Доступны только наблюдаемые действия и связи агентов.
          </p>
        </section>
      </div>
    </>
  );
}
