import { env } from "cloudflare:workers";
import { initialState, validateState, buildWeek, buildMonth, buildPaper, buildMonthPaper, buildYear } from "../../../lib/planner-state.mjs";
import { changeTaskLifecycle } from '../../../lib/task-lifecycle.mjs';
import { changeGoalLifecycle, updateGoal, isGoalArchived } from '../../../lib/goal-lifecycle.mjs';

export const dynamic = "force-dynamic";

const reply = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });

function database() {
  if (!env.DB) throw Error("规划数据库未配置");
  return env.DB;
}

async function load(owner: string) {
  const row = await database().prepare("SELECT revision, state FROM planner WHERE owner = ?").bind(owner).first();
  return { revision: Number(row?.revision ?? 0),
    state: row ? JSON.parse(String(row.state)) : structuredClone(initialState) };
}

export async function GET(req: Request) {
  const owner = req.headers.get("oai-authenticated-user-id");
  if (!owner) return reply({ error: "请登录站点" }, 401);
  try {
    const { state, revision } = await load(owner);
    const url = new URL(req.url);
    const week = url.searchParams.get("week");
    const month = url.searchParams.get("month");
    const year = url.searchParams.get("year");
    return reply({ revision, state, week: week ? buildWeek(state, week) : null,
      month: month ? buildMonth(state, month) : null,
      year: year ? buildYear(state, year) : null,
      paper: week ? buildPaper(state, week, false) : null,
      paperWithMinutes: week ? buildPaper(state, week, true) : null,
      monthPaper: month ? buildMonthPaper(state, month) : null });
  } catch {
    return reply({ error: "读取规划失败" }, 500);
  }
}

export async function POST(req: Request) {
  const owner = req.headers.get("oai-authenticated-user-id");
  if (!owner) return reply({ error: "请登录站点" }, 401);
  if (req.headers.get("origin") !== new URL(req.url).origin)
    return reply({ error: "请求来源无效" }, 403);
  if (req.headers.get("content-type")?.split(";")[0] !== "application/json")
    return reply({ error: "需要 JSON 请求" }, 415);
  // The transport body is untrusted; validateState checks the resulting record before writing.
  const input = await req.json().catch(() => null) as Record<string, any> | null;
  if (!input || !Number.isInteger(input.revision)) return reply({ error: "版本无效" }, 400);
  try {
    const { revision, state } = await load(owner);
    if (revision !== input.revision) return reply({ error: "规划已在另一设备更新，请刷新" }, 409);
    if (input.action === "addGoal")
      state.goals.push({ id: crypto.randomUUID(), title: input.title?.trim(), status: "open", priority: 2 });
    else if (input.action === 'updateGoal') updateGoal(state, input);
    else if (input.action === 'archiveGoal' || input.action === 'restoreGoal')
      changeGoalLifecycle(state, input.goalId, input.action === 'restoreGoal');
    else if (input.action === "addTask")
      state.tasks.push({ id: crypto.randomUUID(), title: input.title?.trim(), goalId: input.goalId || null,
        status: "open", remainingMinutes: input.remainingMinutes ?? 30,
        priority: 2, dependencies: [], splittable: false });
    else if (input.action === 'archiveTask' || input.action === 'restoreTask') {
      if (input.action === 'archiveTask' && !state.tasks.some((task: { id: string }) => task.id === input.taskId) && typeof input.week === 'string') {
        const instance = buildWeek(state, input.week).tasks.find((task: { id: string; recurrenceId?: string }) => task.id === input.taskId && task.recurrenceId);
        if (instance) state.tasks.push({ ...instance });
      }
      changeTaskLifecycle(state, input.taskId, input.action === 'restoreTask');
    }
    else if (input.action === "updateTask") {
      const task = state.tasks.find((item: { id: string }) => item.id === input.taskId);
      if (!task) return reply({ error: "任务不存在" }, 404);
      if (task.status === 'archived' || isGoalArchived(state, task.goalId)) return reply({ error: '请先从回收站恢复目标或任务' }, 400);
      if (input.title !== undefined) task.title = input.title?.trim();
      if (input.goalId !== undefined) task.goalId = input.goalId || null;
      task.remainingMinutes = input.remainingMinutes;
      task.priority = input.priority;
      task.hardDeadline = input.hardDeadline || null;
      task.desiredDate = input.desiredDate || null;
      if (input.dependencies !== undefined) task.dependencies = input.dependencies;
      if (input.splittable !== undefined) task.splittable = input.splittable;
    }
    else if (input.action === "completeTask") {
      let task = state.tasks.find((item: { id: string }) => item.id === input.taskId);
      if (!task && typeof input.week === "string") {
        const recurring = buildWeek(state, input.week).tasks.find((item: { id: string; recurrenceId?: string }) =>
          item.id === input.taskId && item.recurrenceId);
        if (recurring) {
          task = { ...recurring };
          state.tasks.push(task);
        }
      }
      if (!task) return reply({ error: "任务不存在" }, 404);
      if (task.status === 'archived' || isGoalArchived(state, task.goalId)) return reply({ error: '请先从回收站恢复目标或任务' }, 400);
      task.status = input.done ? "done" : "open";
      task.completedOn = input.done ? new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Shanghai" }) : null;
    } else if (input.action === "setQuadrant") {
      if (typeof input.taskId !== "string" || !state.tasks.some((task: { id: string }) => task.id === input.taskId))
        return reply({ error: "任务不存在" }, 404);
      state.quadrantOverrides ??= {};
      if (input.quadrant === "auto") delete state.quadrantOverrides[input.taskId];
      else state.quadrantOverrides[input.taskId] = input.quadrant;
    } else if (input.action === "saveMonthReview") {
      if (typeof input.month !== "string" || !/^\d{4}-\d{2}$/.test(input.month))
        return reply({ error: "月份无效" }, 400);
      state.monthReviews ??= {};
      state.monthReviews[input.month] = input.answers;
    } else if (input.action === "setCapacity") {
      state.profile.dailyMinutes = input.dailyMinutes;
      state.profile.weeklyLimit = input.weeklyLimit;
    } else if (input.action === "addRecurrence")
      state.recurrences.push({ id: crypto.randomUUID(), status: "active",
        frequency: input.frequency, count: input.count, start: input.start,
        task: { title: input.title?.trim(), remainingMinutes: input.remainingMinutes ?? 15,
          priority: 2, dependencies: [], splittable: false } });
    else if (input.action === "confirmWeek") {
      const generated = buildWeek(state, input.start);
      if (generated.plan.issues.some((issue: { reason: string }) => issue.reason.includes("锁定安排冲突")))
        return reply({ error: "锁定安排冲突，需要先调整" }, 409);
      const existing = state.plans.findIndex((plan: { start: string }) => plan.start === input.start);
      const next = { start: input.start, status: "confirmed", allocations: generated.plan.allocations,
        deferred: generated.plan.issues };
      if (existing < 0) state.plans.push(next);
      else state.plans[existing] = next;
    } else if (input.action === "restore") {
      validateState(input.state);
      Object.assign(state, structuredClone(input.state));
    } else return reply({ error: "不支持的操作" }, 400);
    validateState(state);
    const result = revision
      ? await database().prepare("UPDATE planner SET state = ?, revision = revision + 1 WHERE owner = ? AND revision = ?")
        .bind(JSON.stringify(state), owner, revision).run()
      : await database().prepare("INSERT INTO planner(owner, revision, state) VALUES(?, 1, ?) ON CONFLICT(owner) DO NOTHING")
        .bind(owner, JSON.stringify(state)).run();
    if (result.meta.changes !== 1) return reply({ error: "规划已更新，请刷新后重试" }, 409);
    return reply({ revision: revision + 1, state });
  } catch (error) {
    return reply({ error: error instanceof Error ? error.message : "保存失败" }, 400);
  }
}
