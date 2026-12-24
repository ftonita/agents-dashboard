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
