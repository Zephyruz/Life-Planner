import { initialState, validateState, buildWeek, buildMonth } from "./planner-state.mjs";
import { applyCapacity, effectiveCapacity } from './capacity.mjs';

const object = (properties, required = Object.keys(properties)) =>
  ({ type: "object", properties, required, additionalProperties: false });
const id = { type: "string", pattern: "^[a-zA-Z0-9_-]{1,64}$" };
const update = object({ taskId: id,
  status: { type: "string", enum: ["open", "done"] },
  desiredDate: { anyOf: [{ type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" }, { type: "null" }] },
  hardDeadline: { anyOf: [{ type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" }, { type: "null" }] },
  remainingMinutes: { type: "integer", minimum: 0, maximum: 10080 },
  priority: { type: "integer", enum: [1, 2, 3] },
}, ["taskId"]);
const proposal = object({ requestId: id, week: { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" },
  month: { type: "string", pattern: "^\\d{4}-\\d{2}$" },
  updates: { type: "array", maxItems: 50, items: update },
  summary: { type: "string", maxLength: 2000 },
  replanWeek: { type: "boolean" },
  capacity: object({ scope: { type: 'string', enum: ['template','week','clear_week'],
      description: 'template 修改常用模板；week 仅修改指定周；clear_week 清除该周全部例外并恢复沿用模板。' },
    dailyMinutes: { type: 'array', minItems: 7, maxItems: 7,
      items: { type: 'integer', minimum: 0, maximum: 1440 }, description: '周一至周日可用分钟。由 GPT 将小时换算为分钟；未修改的天沿用读取结果。' },
    weeklyLimit: { type: 'integer', minimum: 0, maximum: 10080 },
    buffer: { type: 'number', minimum: 0, exclusiveMaximum: 1, description: '预留缓冲比例，如 0.2。' },
  }, ['scope']),
}, ['requestId','week','month','updates','summary','replanWeek']);

export const plannerTools = [
  { name: "planner_read", description: "读取当前用户的目标、任务、进度和周月计划，供自然语言讨论。", inputSchema: object({
    week: { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" },
    month: { type: "string", pattern: "^\\d{4}-\\d{2}$" },
  }), annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false } },
  { name: "planner_preview_progress", description: "预览任务进度、月度总结和可用时间调整。先读取规划，再将自然语言时间换算为分钟。capacity 可改常用模板、指定周例外或恢复模板，支持每日时间、每周上限及缓冲。只改容量时 updates=[]、summary=''；replanWeek=true 时同时预览指定周重排，其他周不自动确认。展示容量前后差异与安排变化，等待明确确认；取消不写入。", inputSchema: proposal,
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false } },
  { name: "planner_confirm_progress", description: "仅在用户明确确认已展示的预览后写入。必须原样传回预览返回的 token、requestId 和参数；同一 requestId 重试不会重复写入。", inputSchema: object({
    ...proposal.properties, baseRevision: { type: "integer", minimum: 0 }, token: { type: "string" },
  }, ['requestId','week','month','updates','summary','replanWeek','baseRevision','token']), annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false } },
];

const key = item => `${item.taskId}|${item.date}|${item.minutes}`;
const day = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Shanghai" });
const payload = args => ({ requestId: args.requestId, week: args.week, month: args.month,
  updates: args.updates, summary: args.summary, replanWeek: args.replanWeek,
  ...(args.capacity !== undefined ? {capacity: args.capacity && typeof args.capacity === 'object'
    ? Object.fromEntries(Object.keys(args.capacity).sort().map(key => [key, args.capacity[key]]))
    : args.capacity} : {}) });
async function digest(value) {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, "0")).join("");
}
async function load(db, owner) {
  const row = await db.prepare("SELECT revision, state FROM planner WHERE owner = ?").bind(owner).first();
  return { revision: Number(row?.revision ?? 0), state: row ? JSON.parse(row.state) : structuredClone(initialState) };
}
function proposed(state, args) {
  if (!args || typeof args.requestId !== "string" || !/^[a-zA-Z0-9_-]{1,64}$/.test(args.requestId) ||
      typeof args.week !== "string" || typeof args.month !== "string" ||
      !Array.isArray(args.updates) || args.updates.length > 50 ||
      typeof args.summary !== "string" || args.summary.length > 2000 ||
      typeof args.replanWeek !== "boolean" ||
      (!args.updates.length && !args.summary.trim() && !args.replanWeek && !args.capacity)) throw Error("复盘草稿无效");
  const next = structuredClone(state);
  if (args.capacity !== undefined) applyCapacity(next, args.week, args.capacity);
  const seen = new Set();
  for (const change of args.updates) {
    if (!change || typeof change.taskId !== "string" || seen.has(change.taskId) ||
        !["status", "desiredDate", "hardDeadline", "remainingMinutes", "priority"]
          .some(field => Object.hasOwn(change, field)) ||
        (change.status !== undefined && !["open", "done"].includes(change.status)))
      throw Error("进度变更无效");
    seen.add(change.taskId);
    const task = next.tasks.find(item => item.id === change.taskId);
    if (!task) throw Error("任务不存在，请刷新规划");
    if (task.status === 'archived' || isGoalArchived(next, task.goalId)) throw Error('目标或任务已在回收站，请先在网页恢复');
    if (change.status !== undefined) {
      task.status = change.status;
      task.completedOn = change.status === "done" ? day() : null;
    }
    for (const field of ["desiredDate", "hardDeadline", "remainingMinutes", "priority"])
      if (Object.hasOwn(change, field)) task[field] = change[field];
  }
  if (args.summary.trim()) {
    next.monthReviews ??= {};
    next.monthReviews[args.month] = { ...(next.monthReviews[args.month] ?? {}), summary: args.summary.trim() };
  }
  validateState(next);
  const before = buildWeek(state, args.week).plan.allocations;
  const generated = buildWeek(next, args.week).plan;
  const after = generated.allocations;
  if (args.replanWeek) {
    if (generated.issues.some(item => item.reason.includes("锁定安排冲突")))
      throw Error("锁定安排冲突，请先调整");
    const index = next.plans.findIndex(plan => plan.start === args.week);
    const plan = { start: args.week, status: "confirmed", allocations: after,
      deferred: generated.issues };
    if (index < 0) next.plans.push(plan); else next.plans[index] = plan;
  }
  const oldKeys = new Set(before.map(key));
  const newKeys = new Set(after.map(key));
  const names = new Map(buildWeek(next, args.week).tasks.map(task => [task.id, task.title]));
  return { next, changes: { updatedTasks: args.updates.map(item =>
      ({ ...item, title: names.get(item.taskId) })),
    added: after.filter(item => !oldKeys.has(key(item))).map(item =>
      ({ ...item, title: names.get(item.taskId) })),
    removed: before.filter(item => !newKeys.has(key(item))).map(item =>
      ({ ...item, title: names.get(item.taskId) })),
    capacity: args.capacity ? { scope: args.capacity.scope,
      before: effectiveCapacity(state, args.week), after: effectiveCapacity(next, args.week),
      templateBefore: state.profile, templateAfter: next.profile,
      affectedConfirmedWeeks: state.plans.filter(plan => plan.status === 'confirmed' &&
        (args.capacity.scope === 'template' || plan.start === args.week)).map(plan => plan.start),
      replannedWeek: args.replanWeek ? args.week : null,
      note: '其他已确认周不会自动重写；模板调整会影响之后读取时的候选安排。',
    } : null,
    monthSummary: args.summary.trim(), monthEvents: buildMonth(next, args.month).events } };
}

export async function callPlanner(db, owner, name, args = {}) {
  if (!db || !owner) throw Error("需要登录并连接规划数据库");
  if (name === "planner_read") {
    const { revision, state } = await load(db, owner);
    const week = args.week;
    const month = args.month;
    return { revision, state, week: week ? buildWeek(state, week) : null,
      month: month ? buildMonth(state, month) : null };
  }
  if (!["planner_preview_progress", "planner_confirm_progress"].includes(name)) throw Error("未知操作");
  const { revision, state } = await load(db, owner);
  const input = payload(args);
  const token = await digest({ baseRevision: name === "planner_preview_progress" ? revision : args.baseRevision, input });
  if (name === "planner_confirm_progress" && (typeof args.token !== "string" || args.token !== token))
    throw Error("预览凭证不匹配，请重新预览");
  if (name === "planner_confirm_progress" && state.appliedRequests?.[args.requestId]) {
    if (state.appliedRequests[args.requestId] !== token) throw Error("请求编号已用于另一批更新");
    return { revision, alreadyApplied: true };
  }
  if (name === "planner_confirm_progress" && revision !== args.baseRevision)
    throw Error("规划已更新，请重新预览");
  const { next, changes } = proposed(state, input);
  if (name === "planner_preview_progress") return { baseRevision: revision, token, changes };
  next.appliedRequests ??= {};
  next.appliedRequests[args.requestId] = token;
  const entries = Object.entries(next.appliedRequests);
  if (entries.length > 100) next.appliedRequests = Object.fromEntries(entries.slice(-100));
  const saved = revision
    ? await db.prepare("UPDATE planner SET state=?, revision=revision+1 WHERE owner=? AND revision=?")
      .bind(JSON.stringify(next), owner, revision).run()
    : await db.prepare("INSERT INTO planner(owner,revision,state) VALUES(?,1,?) ON CONFLICT(owner) DO NOTHING")
      .bind(owner, JSON.stringify(next)).run();
  if (saved.meta.changes !== 1) throw Error("规划已更新，请重新预览");
  return { revision: revision + 1, alreadyApplied: false, changes };
}
import { isGoalArchived } from './goal-lifecycle.mjs';
