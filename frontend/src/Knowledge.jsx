import React, { useState } from "react";
import "./knowledge.css";
import { withinPeriod } from "./period.mjs";
export default function Knowledge({ data = {} }) {
  const [client, setClient] = useState("all"),
    [agent, setAgent] = useState("all"),
    [source, setSource] = useState("all"),
    [period, setPeriod] = useState("all");
  const now = Date.now();
  const all = data.events || [],
    options = (key) => [...new Set(all.map((e) => e[key]).filter(Boolean))];
  const rows = all.filter(
    (e) =>
      (client === "all" || e.client === client) &&
      (agent === "all" || e.agent_id === agent) &&
      (source === "all" || e.source === source) &&
      withinPeriod(e.timestamp, period, now),
  );
  const measured = rows.filter((e) => e.evidence === "measured"),
    known = measured.filter((e) => Number.isFinite(e.result_count)),
    hits = known.filter((e) => e.result_count > 0).length,
    latency = measured.filter((e) => Number.isFinite(e.latency_ms));
  const rank = (key) => {
    const counts = new Map();
    for (const e of measured)
      for (const id of e[key] || []) counts.set(id, (counts.get(id) || 0) + 1);
    return (
      [...counts]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 10)
        .map(([id, n]) => `${id} (${n})`)
        .join(", ") || "Нет данных"
    );
  };
  const average = latency.length
    ? (
        latency.reduce((sum, e) => sum + e.latency_ms, 0) / latency.length
      ).toFixed(1) + " мс"
    : "Нет данных";
  const buckets = Array.from({ length: 12 }, (_, i) => {
    const end = now - (11 - i) * 300000;
    return {
      time: new Date(end).toLocaleTimeString("ru-RU", {
        hour: "2-digit",
        minute: "2-digit",
      }),
      count: rows.filter(
        (e) =>
          Date.parse(e.timestamp) > end - 300000 &&
          Date.parse(e.timestamp) <= end,
      ).length,
    };
  });
  const maxBucket = Math.max(1, ...buckets.map((b) => b.count));
  const comparisons = new Map();
  for (const e of rows) {
    const key =
      (e.agent_id || e.client) + " / " + (e.source || "Источник неизвестен");
    const item = comparisons.get(key) || {
      id: key,
      calls: 0,
      known: 0,
      hits: 0,
      latency: [],
    };
    item.calls++;
    if (e.evidence === "measured") {
      if (Number.isFinite(e.result_count)) {
        item.known++;
        if (e.result_count > 0) item.hits++;
      }
      if (Number.isFinite(e.latency_ms)) item.latency.push(e.latency_ms);
    }
    comparisons.set(key, item);
  }
  return (
    <section className="knowledge-section">
      <h2>Знания и поиск</h2>
      <p>
        Наблюдаемые вызовы поиска и переданные измерения. Упоминание инструмента
        не подтверждает поиск. Статистика учитывает только известные значения.
      </p>
      <div className="knowledge-metrics">
        {[
          ["Измерения", measured.length],
          ["Вызовы", rows.filter((e) => e.evidence === "observed").length],
          [
            "Контекст найден",
            known.length
              ? `${Math.round((100 * hits) / known.length)}%`
              : "Нет данных",
          ],
          ["Средняя задержка", average],
        ].map(([title, value]) => (
          <article key={title}>
            <span>{title}</span>
            <strong>{value}</strong>
          </article>
        ))}
      </div>
      <div className="activity-controls">
        {[
          ["Клиент", client, setClient, "client"],
          ["Агент", agent, setAgent, "agent_id"],
          ["Источник", source, setSource, "source"],
        ].map(([title, value, set, key]) => (
          <label key={key}>
            {title}{" "}
            <select
              aria-label={`Знания ${title}`}
              value={value}
              onChange={(e) => set(e.target.value)}
            >
              <option value="all">Все</option>
              {options(key).map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
          </label>
        ))}
        <label>
          Период{" "}
          <select
            aria-label="Знания Период"
            value={period}
            onChange={(e) => setPeriod(e.target.value)}
          >
            <option value="all">Вся история</option>
            <option value="60">Час</option>
            <option value="1440">Сутки</option>
          </select>
        </label>
      </div>
      <div className="knowledge-analysis">
        <div className="knowledge-summary">
          <h3>Результаты поиска</h3>
          <dl>
            <div>
              <dt>Вызовы / ссылки</dt>
              <dd>
                {rows.filter((e) => e.evidence === "observed").length} /{" "}
                {rows.filter((e) => e.evidence === "reference").length}
              </dd>
            </div>
            <div>
              <dt>Находки / известные результаты</dt>
              <dd>
                {known.length ? `${hits} / ${known.length}` : "Нет данных"}
              </dd>
            </div>
            <div>
              <dt>Промахи</dt>
              <dd>{known.length ? known.length - hits : "Нет данных"}</dd>
            </div>
          </dl>
          <p>
            Токенов контекста ·{" "}
            {measured.some((e) => Number.isFinite(e.context_tokens))
              ? measured.reduce((sum, e) => sum + (e.context_tokens || 0), 0)
              : "Нет данных"}
          </p>
          <p>Документы · {rank("document_ids")}</p>
          <p>
            Темы без результатов ·{" "}
            {(() => {
              const gaps = measured.filter((e) => e.result_count === 0);
              return (
                [...new Set(gaps.flatMap((e) => e.topic_tags || []))].join(
                  ", ",
                ) || "Нет данных"
              );
            })()}
          </p>
          <p>
            Локальный источник · {data.source?.id || "Не обнаружен"} · Индекс ·{" "}
            {data.index
              ? `${data.index.kind}, ${data.index.bytes} байт, ${new Date(data.index.updated_at).toLocaleString("ru-RU")}`
              : "Нет подтверждённого индекса"}
          </p>
        </div>
        <div className="knowledge-activity">
          <h3>Активность за час</h3>
          {buckets.some((b) => b.count > 0) ? (
            <div
              className="knowledge-histogram"
              role="img"
              aria-label={buckets
                .map((b) => `${b.time} ${b.count} событий`)
                .join(", ")}
            >
              {buckets.map((b, i) => (
                <div key={i} title={`${b.time} · ${b.count}`}>
                  <span style={{ height: `${(100 * b.count) / maxBucket}%` }} />
                  <small>{i % 3 === 0 ? b.time : ""}</small>
                </div>
              ))}
            </div>
          ) : (
            <div className="knowledge-empty">
              <span aria-hidden="true">—</span>
              <p>За последний час событий нет</p>
              <small>Новые измерения появятся здесь после поиска.</small>
            </div>
          )}
        </div>
      </div>
      <h3>Агенты и источники</h3>
      <div className="knowledge-table">
        <table>
          <thead>
            <tr>
              <th>Агент / источник</th>
              <th>События</th>
              <th>Находки / известные</th>
              <th>Средняя задержка</th>
            </tr>
          </thead>
          <tbody>
            {[...comparisons.values()].slice(0, 20).map((item) => (
              <tr key={item.id}>
                <td>{item.id}</td>
                <td>{item.calls}</td>
                <td>
                  {item.known ? `${item.hits} / ${item.known}` : "Нет данных"}
                </td>
                <td>
                  {item.latency.length
                    ? `${(item.latency.reduce((a, b) => a + b, 0) / item.latency.length).toFixed(1)} мс`
                    : "Нет данных"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <h3>История retrieval</h3>
      <ol className="events">
        {rows.slice(0, 50).map((e, i) => (
          <li key={`${e.transport}-${e.id}-${i}`}>
            {new Date(e.timestamp).toLocaleTimeString("ru-RU")} · {e.client} ·{" "}
            {e.agent_id || "Агент неизвестен"} ·{" "}
            {e.source || e.tool || "Источник неизвестен"} ·{" "}
            {e.evidence === "measured"
              ? "Измерение"
              : e.evidence === "reference"
                ? "Ссылка"
                : "Вызов"}{" "}
            · результатов {e.result_count ?? "—"} ·{" "}
            {e.latency_ms !== undefined
              ? `${e.latency_ms.toFixed(1)} мс`
              : "задержка неизвестна"}{" "}
            · scores {e.scores?.join(", ") || "—"}
          </li>
        ))}
      </ol>
      {rows.length === 0 && <p>Событий retrieval пока нет.</p>}
      <p>
        Сохранено до {data.limits?.retained_events || 500} событий. Ошибок
        журнала {data.errors || 0}.
      </p>
    </section>
  );
}
