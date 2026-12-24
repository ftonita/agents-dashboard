import React, {useEffect, useRef, useState} from 'react';
import {appendRecording, beginRecording} from './recording.mjs';
import './recorder.css';

export default function Recorder({session, sessions, onRecordingChange}) {
 const [record,setRecord]=useState(null),[position,setPosition]=useState(-1),[playing,setPlaying]=useState(false),[speed,setSpeed]=useState(1);
 const current=useRef(null),graph=useRef(null);
 useEffect(()=>{const active=graph.current?.querySelector('.active');if(active)graph.current.scrollTop=active.offsetTop-graph.current.offsetTop-80;},[position]);
 const update=next=>{current.current=next;setRecord(next);onRecordingChange(Boolean(next?.recording));};
 useEffect(()=>{
  if(current.current?.recording) update(appendRecording(current.current,sessions.find(item=>item.id===current.current.sessionId)));
 },[sessions]);
 useEffect(()=>{
  if(!playing)return;
  if(position>=((record?.steps.length||0)-1)){setPlaying(false);return;}
  const timer=setTimeout(()=>setPosition(value=>value+1),1000/speed);
  return()=>clearTimeout(timer);
 },[playing,position,speed,record?.steps.length]);
 const steps=record?.steps||[],active=steps[position];
 const start=()=>{setPlaying(false);setPosition(-1);update(beginRecording(session));};
 const seek=value=>{setPlaying(false);setPosition(value);};
 return <section className="recorder" aria-label="Запись сессии"><div className="recorder-heading"><h2>Запись сессии</h2><span role="status">{record?.recording?'● Запись идёт':'Запись выключена'}</span></div>
 <p>Запись хранится в памяти этой вкладки и исчезает при обновлении страницы. Новая запись заменяет предыдущую.</p>
 <div className="recorder-controls">{record?.recording?<button onClick={()=>update({...current.current,recording:false})}>Остановить запись</button>:<button disabled={!session} onClick={start}>{record?'Начать новую запись':'Начать запись'}</button>}
 {record&&!record.recording&&<button onClick={()=>{seek(-1);update(null);}}>Удалить запись</button>}</div>
 {record&&<><p>Сессия записи · <code>{record.name}</code> · шагов {steps.length}</p><p>Сохраняются только новые наблюдаемые действия после нажатия кнопки. Порядок соответствует поступлению данных. Один шаг воспроизведения длится секунду при скорости 1×.</p>
 <p>Опрос выполняется примерно раз в секунду. Полнота зависит от журналов. Для Claude Code и Cursor доступны вызовы инструментов или изменения метаданных, без полной иерархии действий.</p>
 {record.unavailable&&<p role="status">Сессия временно отсутствует, запись ожидает данные.</p>}{record.warning&&<p role="status">{record.warning}</p>}
 <fieldset disabled={record.recording||!steps.length}><legend>Воспроизведение записи</legend><div className="recorder-controls">
 <button onClick={()=>seek(-1)}>В начало</button><button disabled={position<0} onClick={()=>seek(position-1)}>Назад</button>
 <button onClick={()=>{if(!playing&&position===steps.length-1)setPosition(-1);setPlaying(!playing);}}>{playing?'Пауза':'Воспроизвести'}</button>
 <button disabled={position>=steps.length-1} onClick={()=>seek(position+1)}>Вперёд</button>
 <label>Скорость <select aria-label="Скорость воспроизведения" value={speed} onChange={event=>setSpeed(Number(event.target.value))}>{[0.25,0.5,1,2,4].map(value=><option key={value} value={value}>{value}×</option>)}</select></label></div>
 <label>Шаг {position+1} из {steps.length}<input aria-label="Шаг записи" type="range" min="-1" max={Math.max(-1,steps.length-1)} value={position} onChange={event=>seek(Number(event.target.value))}/></label></fieldset>
 <div className="recorded-action" aria-live="polite">{active?<><strong>Шаг {position+1} · {active.kind}</strong><p>{active.name}</p><small>Агенты · {active.actors?.map(actor=>actor.name).join(' → ')||active.agent} · {active.timestamp||'Время не указано'}</small></>:<p>{record.recording?'Ожидание новых действий':'Начало записи'}</p>}</div>
 <ol ref={graph} className="recording-graph" aria-label="Граф записанных действий"><li className="recording-node">Начало записи</li>{steps.slice(0,position+1).map((step,index)=><li className={`recording-node ${index===position?'active':''}`} key={index}><button aria-current={index===position?'step':undefined} onClick={()=>seek(index)}><b>{index+1} · {step.kind}</b><span>{step.name}</span><small>{step.actors?.map(actor=>actor.name).join(' → ')||step.agent}</small></button></li>)}</ol>
 </>}
 </section>;
}
