const copy = value => JSON.parse(JSON.stringify(value));
function events(session) {
  const unique = new Set();
  return (session.events || session.tool_calls || []).map(event => ({
    key: event.event_id || JSON.stringify([session.id, event.agent || session.session_id, event.id, event.timestamp]),
    id: String(event.id), agent: event.agent || session.session_id,
    kind: event.kind || 'tool', name: event.name, timestamp: event.timestamp,
    actors: actorChain(session, event.agent || session.session_id),
  })).filter(event => {
    if (unique.has(event.key)) return false;
    unique.add(event.key);
    return true;
  });
}
function actorChain(session, id) {
  const agents = new Map((session.agents || []).map(agent => [agent.id, agent]));
  const chain = [], visited = new Set();
  while (id && !visited.has(id)) {
    visited.add(id);
    const agent = agents.get(id);
    chain.unshift({id, name: agent?.name || id});
    id = agent?.parent;
  }
  return chain;
}
function signature(session) {
  return JSON.stringify([session.last_seen, session.record_count, session.bytes, session.last_event, session.runtime_status]);
}
export function beginRecording(session) {
  const baseline = events(session);
  return {sessionId: session.id, name: session.session_id, recording: true, steps: [],
    seen: baseline.map(event => event.key), previous: baseline.map(event => event.key),
    signature: signature(session), warning: '', unavailable: false};
}
export function appendRecording(state, session) {
  if (!state?.recording) return state;
  if (!session) return {...state, unavailable: true};
  if (state.sessionId !== session.id) return state;
  const current = events(session), seen = new Set(state.seen);
  const started = Date.parse(state.started);
  const afterStart = timestamp => {
    const time = Date.parse(timestamp);
    return !Number.isFinite(started) || !Number.isFinite(time) || time >= started;
  };
  const unseen = current.filter(event => !seen.has(event.key));
  const fresh = unseen.filter(event => afterStart(event.timestamp));
  let warning = state.warning;
  if (unseen.length && state.previous.length && !current.some(event => state.previous.includes(event.key)))
    warning = 'В журнале сменилось окно событий. Между опросами могли быть пропуски.';
  if (state.unavailable) warning = 'Сессия временно отсутствовала. Возможны пропуски.';
  const nextSignature = signature(session);
  if (session.client !== 'codex' && !unseen.length && nextSignature !== state.signature && afterStart(session.last_seen)) fresh.push({
    key: `observation-${state.steps.length}`, id: `observation-${state.steps.length}`, agent: session.session_id,
    kind: 'observation', name: session.last_event || 'Изменение метаданных', timestamp: session.last_seen,
  });
  if (!unseen.length && !fresh.length && nextSignature === state.signature && !state.unavailable) return state;
  return {...state, unavailable: false,
    steps: fresh.length ? [...state.steps, ...copy(fresh)].sort(chronological) : state.steps,
    seen: [...new Set([...state.seen, ...current.map(event => event.key)])],
    previous: current.map(event => event.key), signature: nextSignature,
    warning};
}

// Stable sort preserves arrival order for equal or unavailable timestamps.
export function chronological(a, b) {
  const left = Date.parse(a.timestamp), right = Date.parse(b.timestamp);
  const first = Number.isFinite(left) ? left : Infinity;
  const second = Number.isFinite(right) ? right : Infinity;
  return first === second ? 0 : first - second;
}
