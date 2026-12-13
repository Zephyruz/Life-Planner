"use client";
import { useEffect, useState } from "react";
type Change = {task:string,action:string};
type Snapshot = {catalog:Record<string,string>,tasks:Record<string,string>,version:number};
const words:Record<string,string> = {create:"创建",finish:"完成",reopen:"重新打开"};
async function invoke<T = Snapshot>(name:string,args:object={}):Promise<T> {
  const request: RequestInit = {credentials:"same-origin", cache:"no-store"};
  if (name !== "list_tasks") {
    request.method = "POST";
    request.headers = {"Content-Type":"application/json"};
    request.body = JSON.stringify({action:name,args});
  }
  const response = await fetch("/api/tasks",request);
  const data = await response.json().catch(() => null) as (Snapshot & {error?:string; requestId?:string; changes?:Change[]}) | null;
  if (!response.ok || data === null)
    throw Error(`任务请求失败（HTTP ${response.status}）${data?.error ?? "，请刷新页面重试。"}`);
  return data as T;
}
export default function Home(){
  const [data,setData]=useState<Snapshot|null>(null);
  const [draft,setDraft]=useState<{requestId:string,changes:Change[]}|null>(null);
  const [message,setMessage]=useState("");
  const [busy,setBusy]=useState(false);
  async function reload(){setData(await invoke("list_tasks"));}
  useEffect(()=>{reload().catch(e=>setMessage(String(e)));},[]);
  async function run(f:()=>Promise<void>){
    setBusy(true);setMessage("");
    try{await f();}catch(e){setMessage(e instanceof Error?e.message:"操作失败，请重试。");}finally{setBusy(false);}
  }
  function preview(changes:Change[]){return run(async()=>{setDraft(await invoke<{requestId:string,changes:Change[]}>("preview_batch",{requestId:crypto.randomUUID(),changes}));});}
  function decide(confirm:boolean){if(!draft)return;return run(async()=>{
    await invoke(confirm?"confirm_batch":"cancel_batch",{requestId:draft.requestId});
    setDraft(null);setMessage(confirm?"已保存":"已取消");await reload();
  });}
  const available=Object.keys(data?.catalog??{}).filter(id=>!data?.tasks[id]);
  return <main><p className="note">Life Planner</p><h1>同步测试</h1><p>在聊天里修改虚构任务，再刷新这里核对。</p>
    <section><h2>已保存任务{data && " · 版本 "+data.version}</h2>
    {data && !Object.keys(data.tasks).length && <p>还没有任务，可以先预览一批样例。</p>}
    <ul>{Object.entries(data?.tasks??{}).map(([id,state])=><li key={id}>{data?.catalog[id]} · {state==="done"?"已完成":"待完成"} <button disabled={busy||!!draft} onClick={()=>preview([{task:id,action:state==="done"?"reopen":"finish"}])}>{state==="done"?"重新打开":"标记完成"}</button></li>)}</ul>
    <button disabled={busy} onClick={()=>run(reload)}>刷新数据</button>
    {!!available.length && <button disabled={busy||!!draft} onClick={()=>preview(available.slice(0,2).map(task=>({task,action:"create"})))}>预览新增样例</button>}</section>
    {draft && <section><h2>待确认的变更</h2><ul>{draft.changes.map(c=><li key={c.task}>{words[c.action]} · {data?.catalog[c.task]}</li>)}</ul>
    <button className="primary" disabled={busy} onClick={()=>decide(true)}>确认保存</button><button disabled={busy} onClick={()=>decide(false)}>取消</button></section>}
    <output aria-live="polite">{message}</output></main>;
}
