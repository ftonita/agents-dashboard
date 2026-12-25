export interface Tool {
  name: string;
  category: string;
  status: string;
}
export interface Agent {
  id: string;
  name: string;
  role: string;
  parent: string | null;
  created_at: string;
  internal: boolean;
  status: string;
  task: string;
  task_id: string;
  last_seen: string;
  tools: Tool[];
  skills: string[];
  configuration?: Record<string, unknown>;
}
export interface Roster {
  current_session: string | null;
  main: string[];
  free: string[];
  uncertain: string[];
}
export interface Event {
  event_id?: string;
  id: number;
  agent: string;
  kind: string;
  name: string;
  timestamp: string;
}
export interface Snapshot {
  revision: number;
  agents: Agent[];
  roster: Roster;
  events: Event[];
  adapter_errors: number;
  source: string;
  observed_at: string;
}
export interface ActivitySession {
  id: string;
  session_id: string;
  client: string;
  parent: string | null;
  created_at: string;
  last_seen: string;
  runtime_status: string;
  last_event: string;
  evidence: string;
  tools: string[];
  agents?: Agent[];
  roster?: Roster;
  events?: Event[];
  recent?: boolean;
  record_count?: number;
  bytes?: number;
  caught_up?: boolean;
}
