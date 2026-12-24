const copy = value => JSON.parse(JSON.stringify(value));
function events(session) {
  return (session.events || session.tool_calls || []).map(event => ({
    id: String(event.id), agent: event.agent || session.session_id,
    kind: event.kind || 'tool', name: event.name, timestamp: event.timestamp,
    actors: actorChain(session, event.agent || session.session_id),
  }));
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
    seen: baseline.map(event => event.id), previous: baseline.map(event => event.id),
    signature: signature(session), warning: '', unavailable: false};
}
export function appendRecording(state, session) {
  if (!state?.recording) return state;
  if (!session) return {...state, unavailable: true};
  if (state.sessionId !== session.id) return state;
  const current = events(session), seen = new Set(state.seen);
  const fresh = current.filter(event => !seen.has(event.id));
  let warning = state.warning;
  if (fresh.length && state.previous.length && !current.some(event => state.previous.includes(event.id)))
    warning = 'В журнале сменилось окно событий. Между опросами могли быть пропуски.';
  if (state.unavailable) warning = 'Сессия временно отсутствовала. Возможны пропуски.';
  const nextSignature = signature(session);
  if (session.client !== 'codex' && !fresh.length && nextSignature !== state.signature) fresh.push({
    id: `observation-${state.steps.length}`, agent: session.session_id,
    kind: 'observation', name: session.last_event || 'Изменение метаданных', timestamp: session.last_seen,
  });
  if (!fresh.length && nextSignature === state.signature && !state.unavailable) return state;
  return {...state, unavailable: false,
    steps: fresh.length ? [...state.steps, ...copy(fresh)] : state.steps,
    seen: [...new Set([...state.seen, ...current.map(event => event.id)])],
    previous: current.map(event => event.id), signature: nextSignature,
    warning};
}
