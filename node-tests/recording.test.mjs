import {test} from 'node:test';
import assert from 'node:assert/strict';
import {appendRecording,beginRecording} from '../frontend/src/recording.mjs';
const event=id=>({id,agent:'child',kind:'tool',name:`tool-${id}`,timestamp:'2026-01-01'});
const session=events=>({id:'s',session_id:'root',events,agents:[{id:'root',name:'Root'},{id:'child',name:'Child',parent:'root'}]});
test('baseline excluded, ordered steps immutable, repeated polls deduplicated',()=>{
 let state=beginRecording(session([event(1)]));
 const update=session([event(1),event(2),event(3)]);
 state=appendRecording(state,update);
 update.events[1].name='changed';
 assert.deepEqual(state.steps.map(e=>e.id),['2','3']);
 assert.equal(state.steps[0].name,'tool-2');
 assert.deepEqual(state.steps[0].actors.map(a=>a.name),['Root','Child']);
 assert.equal(appendRecording(state,update).steps.length,2);
});
test('bound session and stopped recordings reject updates',()=>{
 const state=beginRecording(session([]));
 assert.equal(appendRecording(state,{...session([event(1)]),id:'other'}),state);
 const stopped={...state,recording:false};
 assert.equal(appendRecording(stopped,session([event(1)])),stopped);
 assert.equal(beginRecording(session([])).recording,true);
});
test('window loss and disappearance are visible',()=>{
 let state=beginRecording(session([event(1)]));
 state=appendRecording(state,session([event(7)]));
 assert.match(state.warning,/пропуски/);
 state=appendRecording(state,undefined);
 assert.equal(state.unavailable,true);
 assert.match(appendRecording(state,session([event(7)])).warning,/отсутствовала/);
});
test('non-Codex tool calls and metadata changes are separate observations',()=>{
 const base={id:'c',session_id:'claude',last_event:'user',last_seen:'1'};
 let state=beginRecording(base);
 state=appendRecording(state,{...base,last_seen:'2'});
 assert.equal(state.steps[0].kind,'observation');
 const call={...base,tool_calls:[{id:'a',name:'read',timestamp:'3'}]};
 state=appendRecording(state,call);
 assert.equal(state.steps[1].name,'read');
 assert.equal(appendRecording(state,call).steps.length,2);
});
test('metadata changes after tool calls remain visible without repeated idle frames',()=>{
 const base={id:'c',session_id:'claude',client:'claude',last_seen:'1',tool_calls:[{id:'a',name:'read'}]};
 const state=beginRecording(base);
 assert.equal(appendRecording(state,base),state);
 const next=appendRecording(state,{...base,last_seen:'2',last_event:'tool_result'});
 assert.equal(next.steps[0].kind,'observation');
 assert.equal(next.recording,true);
 assert.equal(appendRecording(next,{...base,last_seen:'2',last_event:'tool_result'}),next);
});
test('restart collisions capture new events and stable identity skips replayed history',()=>{
 const old={...event(1),event_id:'stable-old'};
 let state=beginRecording(session([old]));
 const newer={...event(1),event_id:'stable-new',timestamp:'2026-01-02'};
 state=appendRecording(state,session([{...old,id:90},newer]));
 assert.deepEqual(state.steps.map(e=>e.key),['stable-new']);
 assert.equal(appendRecording(state,session([{...old,id:91},newer])).steps.length,1);
 const legacy=appendRecording(beginRecording(session([event(1)])),session([{...event(1),timestamp:'2026-01-02'}]));
 assert.equal(legacy.steps.length,1);
});
test('parallel actions merge by timestamp across polls with stable ties and invalid dates last',()=>{
 let state=beginRecording(session([]));
 const e=(id,timestamp)=>({...event(id),timestamp});
 state=appendRecording(state,session([e(1,'2026-01-03'),e(2,'2026-01-01'),e(3,'bad')]));
 state=appendRecording(state,session([e(4,'2026-01-02'),e(5,'2026-01-02'),e(6,'bad')]));
 assert.deepEqual(state.steps.map(e=>e.id),['2','4','5','1','3','6']);
});
import {withinPeriod} from '../frontend/src/period.mjs';
test('bounded metrics exclude future, invalid and expired times at one clock',()=>{
 const now=Date.parse('2026-01-01T12:00:00Z');
 assert.equal(withinPeriod('2026-01-01T12:01:00Z','60',now),false);
 assert.equal(withinPeriod('invalid','60',now),false);
 assert.equal(withinPeriod('2026-01-01T10:59:59Z','60',now),false);
 assert.equal(withinPeriod('2026-01-01T11:00:00Z','60',now),true);
 assert.equal(withinPeriod('2026-01-01T12:00:00Z','60',now),true);
 assert.equal(withinPeriod('2026-01-01T12:01:00Z','all',now),true);
});
test('one poll does not duplicate reread events with stable identity',()=>{
 const action={...event(2),event_id:'one-action'};
 const state=appendRecording(beginRecording(session([])),session([action,{...action,id:9}]));
 assert.equal(state.steps.length,1);
});
test('click boundary excludes restart backlog across polls and retains undated actions',()=>{
 let state={...beginRecording({...session([]),client:'codex'}),started:'2026-01-01T03:19:54Z'};
 const action=(id,timestamp)=>({...event(id),event_id:`stable-${id}`,timestamp});
 const old=action(1,'2026-01-01T03:13:17Z');
 state=appendRecording(state,{...session([old]),client:'codex'});
 assert.equal(state.steps.length,0);
 assert.deepEqual(state.seen,['stable-1']);
 const later=action(2,'2026-01-01T03:20:00Z');
 const equal=action(3,'2026-01-01T03:19:54Z');
 const absent=action(4,'');
 const next={...session([old,later,equal,absent]),client:'codex'};
 state=appendRecording(state,next);
 assert.deepEqual(state.steps.map(e=>e.id),['3','2','4']);
 assert.equal(appendRecording(state,next),state);
});
test('filtered non-Codex backlog does not synthesize metadata actions',()=>{
 const base={id:'c',session_id:'claude',client:'claude',last_seen:'2026-01-01T03:13:17Z'};
 let state={...beginRecording(base),started:'2026-01-01T03:19:54Z'};
 const backlog={...base,tool_calls:[{id:'old',name:'read',timestamp:base.last_seen}],record_count:2};
 state=appendRecording(state,backlog);
 assert.equal(state.steps.length,0);
 assert.equal(state.seen.length,1);
 state=appendRecording(state,{...backlog,record_count:3});
 assert.equal(state.steps.length,0);
 state=appendRecording(state,{...backlog,record_count:4,last_seen:'2026-01-01T03:20:00Z'});
 assert.equal(state.steps[0].kind,'observation');
});


import {formatSessionDate, sessionDate, sessionLabels, workspaceName} from '../frontend/src/session-labels.mjs';
test('session names retain Unicode workspace and local creation date without exposing IDs',()=>{
 const created = new Date(2026, 11, 25, 12, 34, 56).toISOString();
 const entry={id:'private-session-id',client:'codex',created_at:created,last_seen:'2027-01-01'};
 const labels=sessionLabels([entry],'agents-playground');
 assert.equal(labels.get(entry.id),'agents-playground — 25.12.2026 12:34:56 · Codex');
 assert.equal(Array.from(workspaceName('😀'.repeat(35))).length,28);
 assert.equal(workspaceName('😀'.repeat(35)),'😀'.repeat(27)+'…');
 assert.equal(workspaceName('data'),'data');
 assert.equal(workspaceName('  '),'Рабочая область');
});
test('session dates handle invalid fields and captured recording metadata',()=>{
 const created='2026-12-25T10:00:00Z';
 assert.equal(sessionDate({created_at:'broken',last_seen:created}),created);
 assert.equal(sessionDate({last_seen:'',started:created}),created);
 assert.equal(formatSessionDate(undefined),'Дата неизвестна');
 assert.match(sessionLabels([{sessionId:'private',workspace:'saved-workspace',started:created,client:'cursor'}],'current').get('private'),/^saved-workspace — .+ · Cursor$/);
 assert.match(sessionLabels([{id:'hidden'}],null).get('hidden'),/^Рабочая область — Дата неизвестна · Клиент$/);
});
test('colliding session names remain distinct across polling order and retain identity',()=>{
 const a={id:'a-private',client:'codex',created_at:'2026-12-25T10:00:00Z'};
 const b={...a,id:'b-private'};
 const labels=sessionLabels([b,a],'workspace');
 assert.deepEqual(labels,sessionLabels([a,b],'workspace'));
 assert.match(labels.get(a.id),/ · 1$/);
 assert.match(labels.get(b.id),/ · 2$/);
 assert.ok([...labels.values()].every(name=>!name.includes('private')));
});
