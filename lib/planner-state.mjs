import { addDays, expandRecurring, planWeek, monthlyView, fourSeasonsText } from "./planner.mjs";

export const initialState = {
  schemaVersion: 1,
  profile: { weeklyLimit: 480, buffer: 0.2, dailyMinutes: [60, 60, 60, 60, 60, 120, 0] },
  goals: [], tasks: [], recurrences: [], milestones: [], plans: [],
};

const date = value => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && (() => {
  try { addDays(value, 0); return true; } catch { return false; }
})();
const minutes = value => Number.isInteger(value) && value >= 0 && value <= 10080;
const title = value => typeof value === "string" && value.trim().length > 0 && value.length <= 160;
const id = value => typeof value === "string" && /^[a-zA-Z0-9_-]{1,64}$/.test(value);

export function validateState(state) {
  if (!state || state.schemaVersion !== 1 || !Array.isArray(state.goals) ||
      !Array.isArray(state.tasks) || !Array.isArray(state.recurrences) ||
      !Array.isArray(state.milestones) || !Array.isArray(state.plans))
    throw Error("规划数据格式无效");
  if (!minutes(state.profile?.weeklyLimit) || !Number.isFinite(state.profile.buffer) ||
      state.profile.buffer < 0 || state.profile.buffer >= 1 ||
      !Array.isArray(state.profile.dailyMinutes) ||
      state.profile.dailyMinutes.length !== 7 ||
      !state.profile.dailyMinutes.every(minutes)) throw Error("容量设置无效");
  const goalIds = new Set();
  for (const goal of state.goals) {
    if (!id(goal.id) || goalIds.has(goal.id) || !title(goal.title) ||
        !["open", "paused", "done", "archived"].includes(goal.status))
      throw Error("目标数据无效");
    goalIds.add(goal.id);
  }
  const taskIds = new Set();
  for (const task of state.tasks) {
    if (!(id(task.id) || (task.recurrenceId && /^[a-zA-Z0-9_-]{1,64}\/\d{4}-\d{2}-\d{2}\/\d$/.test(task.id))) ||
        taskIds.has(task.id) || !title(task.title) ||
        !minutes(task.remainingMinutes) || !["open", "paused", "done"].includes(task.status) ||
        (task.goalId && !goalIds.has(task.goalId)) ||
        (task.hardDeadline && !date(task.hardDeadline)) ||
        (task.desiredDate && !date(task.desiredDate)) ||
        ![1, 2, 3].includes(task.priority ?? 2) ||
        !Array.isArray(task.dependencies)) throw Error("任务数据无效");
    taskIds.add(task.id);
  }
  for (const task of state.tasks)
    if (task.dependencies.some(dep => !taskIds.has(dep) || dep === task.id))
      throw Error("前置任务无效");
  for (const rule of state.recurrences) {
    if (!id(rule.id) || !title(rule.task?.title) || !date(rule.start) ||
        !["daily", "weekly"].includes(rule.frequency) ||
        !Number.isInteger(rule.count) || rule.count < 1 || rule.count > 7 ||
        !minutes(rule.task?.remainingMinutes)) throw Error("周期任务无效");
  }
  return state;
}

export function buildWeek(state, start, today = start) {
  if (!date(start) || !date(today)) throw Error("日期无效");
  const end = addDays(start, 6);
  const tasks = expandRecurring(state.recurrences, state.tasks, start, end);
  const capacities = Object.fromEntries(state.profile.dailyMinutes.map((value, index) =>
    [addDays(start, index), value]));
  const previous = state.plans.find(plan => plan.start === start && plan.status === "confirmed")?.allocations ?? [];
  return { tasks, plan: planWeek({ start, today, tasks, goals: state.goals, capacities,
    weeklyLimit: state.profile.weeklyLimit, buffer: state.profile.buffer, previous }) };
}

export function buildPaper(state, start, showMinutes = true) {
  const { tasks, plan } = buildWeek(state, start);
  const outcomes = state.goals.filter(goal => goal.status === "open").slice(0, 6).map(goal => goal.title);
  return fourSeasonsText({ plan, tasks, outcomes, showMinutes });
}

export function buildMonth(state, month) {
  if (!/^\d{4}-\d{2}$/.test(month) || !date(month + "-01")) throw Error("月份无效");
  const view = monthlyView({ month, tasks: state.tasks, milestones: state.milestones,
    allocations: state.plans.filter(plan => plan.status === "confirmed").flatMap(plan => plan.allocations) });
  const quadrants = state.tasks.filter(task => task.status === "open").map(task => {
    const importance = (task.priority ?? 2) >= 3;
    const urgent = !!task.hardDeadline && task.hardDeadline <= month + "-31";
    return { taskId: task.id, title: task.title,
      quadrant: importance ? (urgent ? "重要且紧急" : "重要不紧急") :
        (urgent ? "紧急不重要" : "不紧急不重要") };
  });
  const goals = state.goals.filter(goal => goal.status === "open")
    .sort((a, b) => (b.priority ?? 2) - (a.priority ?? 2))
    .slice(0, 3).map(goal => goal.title);
  return { ...view, goals, quadrants };
}
