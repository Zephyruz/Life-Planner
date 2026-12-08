"use client";
import { useEffect, useState } from "react";

type Task = { id: string; title: string; status: string; remainingMinutes: number;
  priority?: number; hardDeadline?: string | null; desiredDate?: string | null };
type Data = {
  revision: number;
  state: { profile: { dailyMinutes: number[]; weeklyLimit: number }; goals: { id: string; title: string }[]; tasks: Task[] };
  week: { tasks: Task[]; plan: { allocations: { taskId: string; date: string; minutes: number }[];
    issues: { taskId: string; reason: string }[]; used: number; budget: number } };
  month: { events: { date: string; title: string }[];
    goals: string[]; quadrants: { taskId: string; title: string; quadrant: string }[] };
  paper: string;
};
const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Shanghai" });
const initialWeek = (() => {
  const date = new Date(today + "T00:00:00Z");
  date.setUTCDate(date.getUTCDate() - (date.getUTCDay() + 6) % 7);
  return date.toISOString().slice(0, 10);
})();
const tabs = ["本周", "本月", "目标任务", "四序"];

function TaskEditor({ task, busy, save }: { task: Task; busy: boolean;
  save: (action: string, extra: object) => Promise<void> }) {
  const [minutes, setMinutes] = useState(task.remainingMinutes);
  const [priority, setPriority] = useState(task.priority ?? 2);
  const [hardDeadline, setHardDeadline] = useState(task.hardDeadline ?? "");
  const [desiredDate, setDesiredDate] = useState(task.desiredDate ?? "");
  useEffect(() => {
    setMinutes(task.remainingMinutes);
    setPriority(task.priority ?? 2);
    setHardDeadline(task.hardDeadline ?? "");
    setDesiredDate(task.desiredDate ?? "");
  }, [task.remainingMinutes, task.priority, task.hardDeadline, task.desiredDate]);
  return <details><summary>{task.title} · {task.status === "done" ? "已完成" : "待完成"}</summary>
    <label>剩余分钟 <input type="number" min="0" max="10080" value={minutes}
      onChange={event => setMinutes(Number(event.target.value))} /></label>
    <label>优先级 <select value={priority} onChange={event => setPriority(Number(event.target.value))}>
      <option value={1}>低</option><option value={2}>中</option><option value={3}>高</option></select></label>
    <label>硬截止 <input type="date" value={hardDeadline}
      onChange={event => setHardDeadline(event.target.value)} /></label>
    <label>期望日期 <input type="date" value={desiredDate}
      onChange={event => setDesiredDate(event.target.value)} /></label>
    <button disabled={busy} onClick={() => save("updateTask",
      { taskId: task.id, remainingMinutes: minutes, priority, hardDeadline, desiredDate })}>保存修改</button>
    <button disabled={busy} onClick={() => save("completeTask",
      { taskId: task.id, done: task.status !== "done" })}>
      {task.status === "done" ? "重新打开" : "完成"}</button>
  </details>;
}

export default function Planner() {
  const [week, setWeek] = useState(initialWeek);
  const [tab, setTab] = useState(0);
  const [data, setData] = useState<Data | null>(null);
  const [title, setTitle] = useState("");
  const [goalId, setGoalId] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [capacity, setCapacity] = useState<number[] | null>(null);
  const [weeklyLimit, setWeeklyLimit] = useState<number | null>(null);
  async function refresh() {
    const response = await fetch(`/api/planner?week=${week}&month=${week.slice(0, 7)}`, { cache: "no-store" });
    const result = await response.json();
    if (!response.ok) throw Error(result.error);
    setData(result);
  }
  useEffect(() => { refresh().catch(error => setMessage(error.message)); }, [week]);
  async function save(action: string, extra: object) {
    if (!data) return;
    setBusy(true); setMessage("");
    try {
      const response = await fetch("/api/planner", { method: "POST", credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, revision: data.revision, ...extra }) });
      const result = await response.json();
      if (!response.ok) throw Error(result.error);
      await refresh(); setTitle("");
    } catch (error) { setMessage(error instanceof Error ? error.message : "保存失败"); }
    finally { setBusy(false); }
  }
  function exportData() {
    if (!data) return;
    const blob = new Blob([JSON.stringify(data.state, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url; link.download = "life-planner-backup.json"; link.click();
    URL.revokeObjectURL(url);
  }
  async function importData(file: File | undefined) {
    if (!file) return;
    try {
      const state = JSON.parse(await file.text());
      if (!window.confirm("将备份内容恢复到当前规划？建议先下载一份当前备份。")) return;
      await save("restore", { state });
    } catch (error) { setMessage(error instanceof Error ? error.message : "备份文件无法读取"); }
  }
  const taskNames = new Map(data?.week?.tasks.map(task => [task.id, task.title]) ?? []);
  return <main className="planner">
    <h1>Life Planner</h1>
    <nav aria-label="规划视图">{tabs.map((name, index) =>
      <button key={name} aria-current={tab === index ? "page" : undefined}
        onClick={() => setTab(index)}>{name}</button>)}</nav>
    {tab === 0 && <section>
      <label>本周周一 <input type="date" value={week} onChange={event => setWeek(event.target.value)} /></label>
      <details><summary>每周容量模板</summary>
        <p>填写每天大致可用的分钟数，保存后重新生成安排。</p>
        {data?.state.profile.dailyMinutes.map((value, index) =>
          <label key={index}>{["周一","周二","周三","周四","周五","周六","周日"][index]}
            <input type="number" min="0" max="10080" value={(capacity ?? data.state.profile.dailyMinutes)[index]}
              onChange={event => {
                const next = [...(capacity ?? data.state.profile.dailyMinutes)];
                next[index] = Number(event.target.value); setCapacity(next);
              }} /></label>)}
        <label>每周上限 <input type="number" min="0" max="10080"
          value={weeklyLimit ?? data?.state.profile.weeklyLimit ?? 0}
          onChange={event => setWeeklyLimit(Number(event.target.value))} /></label>
        <button disabled={busy || !data} onClick={() => data && save("setCapacity",
          { dailyMinutes: capacity ?? data.state.profile.dailyMinutes,
            weeklyLimit: weeklyLimit ?? data.state.profile.weeklyLimit })}>保存容量</button>
      </details>
      <p>已安排 {data?.week.plan.used ?? 0} / {data?.week.plan.budget ?? 0} 分钟</p>
      {Array.from({ length: 7 }, (_, index) => {
        const day = new Date(week + "T00:00:00Z");
        day.setUTCDate(day.getUTCDate() + index);
        const date = day.toISOString().slice(0, 10);
        return <div className="day" key={date}><h2>{["周一","周二","周三","周四","周五","周六","周日"][index]} {date.slice(5)}</h2>
          {data?.week.plan.allocations.filter(item => item.date === date).map(item =>
            <p key={item.taskId}>{taskNames.get(item.taskId)} · {item.minutes} 分钟
              <button disabled={busy} onClick={() => save("completeTask",
                { taskId: item.taskId, week, done: true })}>完成</button></p>)}</div>;
      })}
      {!!data?.week.plan.issues.length && <details><summary>未排入 {data.week.plan.issues.length} 项</summary>
        {data.week.plan.issues.map(item => <p key={item.taskId}>{taskNames.get(item.taskId)} · {item.reason}</p>)}</details>}
      <button disabled={busy || !data}
        onClick={() => save("confirmWeek", { start: week })}>确认本周安排</button>
    </section>}
    {tab === 1 && <section><h2>{week.slice(0, 7)} 月度规划</h2>
      <h3>本月重点目标</h3>
      {data?.month.goals.length ? data.month.goals.map(goal => <p key={goal}>{goal}</p>) : <p>还没有进行中的目标。</p>}
      <h3>重要日期</h3>
      {data?.month.events.length ? data.month.events.map((event, index) =>
        <p key={index}>{event.date.slice(5)} · {event.title}</p>) : <p>本月暂无截止日期或里程碑。</p>}
      <h3>四象限建议</h3>
      {data?.month.quadrants.map(item => <p key={item.taskId}>{item.quadrant} · {item.title}</p>)}
    </section>}
    {tab === 2 && <section><h2>目标与任务</h2>
      <label>名称 <input value={title} onChange={event => setTitle(event.target.value)} placeholder="目标或任务" /></label>
      <button disabled={busy || !title.trim()} onClick={() => save("addGoal", { title })}>添加目标</button>
      <select aria-label="任务所属目标" value={goalId} onChange={event => setGoalId(event.target.value)}>
        <option value="">独立任务</option>{data?.state.goals.map(goal =>
          <option key={goal.id} value={goal.id}>{goal.title}</option>)}</select>
      <button disabled={busy || !title.trim()} onClick={() => save("addTask",
        { title, goalId, remainingMinutes: 30 })}>添加任务</button>
      {data?.state.goals.map(goal => <p key={goal.id}>目标 · {goal.title}</p>)}
      {data?.state.tasks.map(task => <TaskEditor key={task.id} task={task} busy={busy} save={save} />)}
      <details><summary>周期任务</summary><p>使用上方名称，每次默认 15 分钟。</p>
        <button disabled={busy || !title.trim()} onClick={() => save("addRecurrence",
          { title, frequency: "daily", count: 1, start: today })}>每天</button>
        <button disabled={busy || !title.trim()} onClick={() => save("addRecurrence",
          { title, frequency: "weekly", count: 3, start: today })}>每周三次</button></details>
      <details><summary>数据备份与恢复</summary>
        <button disabled={!data} onClick={exportData}>下载 JSON 备份</button>
        <label>恢复备份 <input type="file" accept="application/json,.json"
          onChange={event => importData(event.target.files?.[0])} /></label></details>
    </section>}
    {tab === 3 && <section><h2>四序 · 本周抄写</h2><pre>{data?.paper}</pre>
      <button onClick={() => data?.paper && navigator.clipboard.writeText(data.paper).then(() =>
        setMessage("已复制"))}>复制纯文本</button></section>}
    <output aria-live="polite">{message}</output>
  </main>;
}
