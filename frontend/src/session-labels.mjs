export const clientNames = { codex: "Codex", claude: "Claude Code", cursor: "Cursor" };

export function workspaceName(value) {
  const name = Array.from(value?.trim() || "Рабочая область");
  return name.length > 28 ? name.slice(0, 27).join("") + "…" : name.join("");
}

export function sessionDate(session) {
  return [session?.created_at, session?.last_seen, session?.started].find(
    (value) => typeof value === "string" && Number.isFinite(Date.parse(value)),
  );
}

export function formatSessionDate(value) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "Дата неизвестна";
  const pad = (number) => String(number).padStart(2, "0");
  return `${pad(date.getDate())}.${pad(date.getMonth() + 1)}.${date.getFullYear()} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

export function sessionLabels(sessions, workspace) {
  const entries = sessions.map((session) => ({
    id: session.id || session.sessionId,
    label: `${workspaceName(session.workspace || workspace)} — ${formatSessionDate(sessionDate(session))} · ${clientNames[session.client] || "Клиент"}`,
  }));
  const groups = new Map();
  for (const { id, label } of entries) {
    if (!groups.has(label)) groups.set(label, []);
    groups.get(label).push(id);
  }
  for (const ids of groups.values()) ids.sort();
  return new Map(entries.map(({ id, label }) => {
    const ids = groups.get(label);
    return [id, ids.length > 1 ? `${label} · ${ids.indexOf(id) + 1}` : label];
  }));
}
