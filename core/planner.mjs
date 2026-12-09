// Dates are local calendar dates (YYYY-MM-DD). The caller supplies the planning
// date in the user's configured timezone. No wall-clock time enters scheduling.
export function addDays(date, count) {
  const value = new Date(date + "T00:00:00Z");
  if (!Number.isFinite(value.getTime()) || value.toISOString().slice(0, 10) !== date)
    throw Error("无效的日期");
  value.setUTCDate(value.getUTCDate() + count);
  return value.toISOString().slice(0, 10);
}

function minutes(value) {
  if (!Number.isInteger(value) || value < 0) throw Error("耗时和容量必须是非负整数分钟");
  return value;
}

const compareText = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const terminal = task => ["done", "paused", "archived"].includes(task.status);

// Materialize a bounded window. IDs stay stable across previews and retries.
// Persisted instances always win, including completed or partly completed ones.
export function expandRecurring(rules, tasks, start, end) {
  const instances = new Map(tasks.map(task => [task.id, task]));
  for (const rule of rules.filter(rule => rule.status === "active")) {
    if (!["daily", "weekly"].includes(rule.frequency)) throw Error("不支持的周期");
    if (!Number.isInteger(rule.count) || rule.count < 1 || rule.count > 7)
      throw Error("每周次数必须为 1 至 7");
    const first = start > rule.start ? start : rule.start;
    for (let date = first; date <= end && (!rule.end || date <= rule.end); date = addDays(date, 1)) {
      const weekday = (new Date(date + "T00:00:00Z").getUTCDay() + 6) % 7;
      const weekStart = addDays(date, -weekday);
      const release = weekStart < rule.start ? rule.start : weekStart;
      if (rule.frequency === "weekly" && date !== release) continue;
      const count = rule.frequency === "daily" ? 1 : rule.count;
      for (let index = 0; index < count; index++) {
        const id = rule.id + "/" + (rule.frequency === "daily" ? date : weekStart) + "/" + index;
        if (instances.has(id)) continue;
        instances.set(id, {
          ...rule.task, id, recurrenceId: rule.id, status: "open",
          start: date, windowEnd: rule.frequency === "daily" ? date : addDays(weekStart, 6),
        });
      }
    }
  }
  return [...instances.values()];
}

export function planWeek({
  start, today, tasks, goals = [], capacities, weeklyLimit,
  buffer = 0.2, focus = [], previous = [],
}) {
  if (!Number.isFinite(buffer) || buffer < 0 || buffer >= 1) throw Error("无效的缓冲比例");
  addDays(today, 0);
  const dates = Array.from({ length: 7 }, (_, index) => addDays(start, index));
  const capacity = Object.fromEntries(dates.map(date => [date, minutes(capacities[date] ?? 0)]));
  const total = Object.values(capacity).reduce((sum, value) => sum + value, 0);
  const budget = Math.floor(Math.min(total, minutes(weeklyLimit ?? total)) * (1 - buffer));
  const byId = new Map(tasks.map(task => [task.id, task]));
  if (byId.size !== tasks.length) throw Error("任务 ID 重复");
  const goalById = new Map(goals.map(goal => [goal.id, goal]));
  const active = task => !terminal(task) && !terminal(goalById.get(task.goalId) ?? {});
  const remaining = new Map(tasks.map(task => [task.id, minutes(task.remainingMinutes)]));
  const blocked = new Map();
  const visiting = new Set();
  const visited = new Set();
  function visit(id) {
    if (visiting.has(id)) throw Error("任务依赖存在循环");
    if (visited.has(id)) return;
    visiting.add(id);
    for (const dependency of byId.get(id).dependencies ?? []) {
      if (!byId.has(dependency)) { blocked.set(id, "前置任务缺失"); continue; }
      visit(dependency);
      const parent = byId.get(dependency);
      if (parent.status !== "done" && (!active(parent) || blocked.has(dependency)))
        blocked.set(id, "前置任务暂时无法推进");
    }
    visiting.delete(id);
    visited.add(id);
  }
  tasks.forEach(task => visit(task.id));
  const allocations = [];
  const issues = [];
  const completedOn = new Map(tasks.filter(task => task.status === "done").map(task => [task.id, today]));
  let used = 0;
  function place(task, date, amount, locked = false) {
    allocations.push({ taskId: task.id, date, minutes: amount, locked });
    capacity[date] -= amount;
    used += amount;
    remaining.set(task.id, remaining.get(task.id) - amount);
    if (remaining.get(task.id) === 0) completedOn.set(task.id, date);
  }
  const earliest = task => {
    let date = task.start && task.start > today ? task.start : today;
    for (const dependency of task.dependencies ?? []) {
      if (!completedOn.has(dependency)) return null;
      if (completedOn.get(dependency) > date) date = completedOn.get(dependency);
    }
    return date;
  };
  const latest = task => [dates[6], task.hardDeadline, task.windowEnd].filter(Boolean).sort()[0];
  // Reserve confirmed work first. Past unreviewed allocations are retained as
  // history and their tasks require review before entering a new plan.
  const needsReview = new Set(previous.filter(item => item.date < today && byId.get(item.taskId)?.status !== "done")
    .map(item => item.taskId));
  for (const id of needsReview) blocked.set(id, "过去的安排尚待核对完成情况");
  const preserved = previous.map(item => ({ ...item })).filter(item => dates.includes(item.date) && item.date >= today)
    .sort((a, b) => Number(b.locked) - Number(a.locked) || compareText(a.date, b.date));
  // Multiple passes allow dependency predecessors to be reserved first.
  for (let pass = 0; pass < tasks.length; pass++) {
    let changed = false;
    for (const item of preserved) {
      if (item.reserved) continue;
      const task = byId.get(item.taskId);
      if (!task || !active(task) || blocked.has(task.id)) continue;
      const first = earliest(task);
      if (!first || item.date < first || item.date > latest(task)) continue;
      const amount = minutes(item.minutes);
      if (!amount || amount > remaining.get(task.id)) continue;
      if (capacity[item.date] < amount || used + amount > budget) continue;
      place(task, item.date, amount, !!item.locked);
      item.reserved = true;
      changed = true;
    }
    if (!changed) break;
  }
  for (const item of preserved.filter(item => item.locked && !item.reserved)) {
    blocked.set(item.taskId, "锁定安排冲突，需要确认调整");
  }
  // Propagate a downstream hard deadline to all predecessors.
  const deadlines = new Map(tasks.map(task => [task.id, task.hardDeadline ?? "9999-12-31"]));
  for (let pass = 0; pass < tasks.length; pass++)
    for (const task of tasks)
      for (const dependency of task.dependencies ?? [])
        if (deadlines.get(task.id) < deadlines.get(dependency)) deadlines.set(dependency, deadlines.get(task.id));
  const ranked = tasks.filter(active).sort((a, b) =>
    compareText(deadlines.get(a.id), deadlines.get(b.id)) ||
    Number(focus.includes(b.goalId)) - Number(focus.includes(a.goalId)) ||
    (b.priority ?? 2) - (a.priority ?? 2) || compareText(a.id, b.id));
  for (let pass = 0; pass < tasks.length; pass++) {
    let changed = false;
    for (const task of ranked) {
      if (blocked.has(task.id) || !remaining.get(task.id)) continue;
      const first = earliest(task);
      if (!first) continue;
      for (const date of dates.filter(date => date >= first && date <= latest(task))) {
        const rest = remaining.get(task.id);
        const available = Math.max(0, Math.min(capacity[date], budget - used));
        const amount = task.splittable ? Math.min(rest, available) : rest;
        const minimum = minutes(task.minimumChunk ?? 15);
        if (!amount || amount > available || (amount < minimum && amount < rest)) continue;
        place(task, date, amount);
        changed = true;
        if (!remaining.get(task.id)) break;
      }
    }
    if (!changed) break;
  }
  for (const task of ranked.filter(task => remaining.get(task.id) > 0)) {
    const dependency = (task.dependencies ?? []).some(id => !completedOn.has(id));
    issues.push({ taskId: task.id, remainingMinutes: remaining.get(task.id),
      reason: blocked.get(task.id) ?? (dependency ? "等待前置任务" : "剩余容量或截止日期限制") });
  }
  allocations.sort((a, b) => compareText(a.date, b.date) || compareText(a.taskId, b.taskId));
  return { start, budget, used, allocations, issues };
}

// Presentation adapters consume the same task and allocation records.
export function monthlyView({ month, tasks, milestones = [], allocations = [] }) {
  const events = [
    ...tasks.filter(task => task.hardDeadline?.startsWith(month))
      .map(task => ({ date: task.hardDeadline, title: task.title, kind: "deadline" })),
    ...milestones.filter(item => item.date?.startsWith(month)).map(item => ({ ...item, kind: "milestone" })),
  ].sort((a, b) => compareText(a.date, b.date) || compareText(a.title, b.title));
  return { month, events, plannedMinutes: allocations.filter(item => item.date.startsWith(month))
    .reduce((sum, item) => sum + item.minutes, 0) };
}

export function fourSeasonsText({ plan, tasks, outcomes = [], showMinutes = true }) {
  const byId = new Map(tasks.map(task => [task.id, task]));
  const lines = ["本周重点", ...outcomes.slice(0, 6).map(title => "□ " + title)];
  for (let index = 0; index < 7; index++) {
    const date = addDays(plan.start, index);
    lines.push("", date + " " + ["周一", "周二", "周三", "周四", "周五", "周六", "周日"][index]);
    const dayItems = plan.allocations.filter(item => item.date === date);
    for (const item of (index >= 5 ? dayItems.slice(0, 3) : dayItems)) {
      const title = byId.get(item.taskId)?.shortTitle ?? byId.get(item.taskId)?.title ?? item.taskId;
      lines.push("□ " + title + (showMinutes ? "（" + item.minutes + "分钟）" : ""));
    }
    if (index >= 5 && dayItems.length > 3) lines.push(`另有 ${dayItems.length - 3} 项，请在网站查看`);
  }
  return lines.join("\n");
}
