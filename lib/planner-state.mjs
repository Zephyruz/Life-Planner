import { addDays, expandRecurring, planWeek, monthlyView, fourSeasonsText } from "./planner.mjs";
import { validateCapacity, validateWeek, effectiveCapacity } from './capacity.mjs';
import { isGoalArchived, isTaskVisible } from './goal-lifecycle.mjs';

export const initialState = {
  schemaVersion: 1,
  profile: { weeklyLimit: 480, buffer: 0.2, dailyMinutes: [60, 60, 60, 60, 60, 120, 0] },
  goals: [], tasks: [], recurrences: [], milestones: [], plans: [],
  quadrantOverrides: {}, monthReviews: {},
};

const date = value => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && (() => {
  try { addDays(value, 0); return true; } catch { return false; }
})();
const minutes = value => Number.isInteger(value) && value >= 0 && value <= 10080;
const title = value => typeof value === "string" && value.trim().length > 0 && value.length <= 160;
const id = value => typeof value === "string" && /^[a-zA-Z0-9_-]{1,64}$/.test(value) &&
  !["__proto__", "constructor", "prototype"].includes(value);

export function validateState(state) {
  if (!state || state.schemaVersion !== 1 || !Array.isArray(state.goals) ||
      !Array.isArray(state.tasks) || !Array.isArray(state.recurrences) ||
      !Array.isArray(state.milestones) || !Array.isArray(state.plans))
    throw Error("规划数据格式无效");
  validateCapacity({ dailyMinutes: state.profile?.dailyMinutes,
    weeklyLimit: state.profile?.weeklyLimit, buffer: state.profile?.buffer });
  if (state.weekCapacities !== undefined) {
    if (!state.weekCapacities || typeof state.weekCapacities !== 'object' || Array.isArray(state.weekCapacities))
      throw Error('每周容量例外无效');
    for (const [start, capacity] of Object.entries(state.weekCapacities)) {
      validateWeek(start); validateCapacity(capacity, true);
    }
  }
  if (!minutes(state.profile?.weeklyLimit) || !Number.isFinite(state.profile.buffer) ||
      state.profile.buffer < 0 || state.profile.buffer >= 1 ||
      !Array.isArray(state.profile.dailyMinutes) ||
      state.profile.dailyMinutes.length !== 7 ||
      !state.profile.dailyMinutes.every(minutes)) throw Error("容量设置无效");
  const goalIds = new Set();
  for (const goal of state.goals) {
    if (!id(goal.id) || goalIds.has(goal.id) || !title(goal.title) ||
        !["open", "paused", "done", "archived"].includes(goal.status) ||
        (goal.previousStatus !== undefined && (goal.status !== 'archived' || !['open','paused','done'].includes(goal.previousStatus))))
      throw Error("目标数据无效");
    goalIds.add(goal.id);
  }
  const goalMap = new Map(state.goals.map(goal => [goal.id, goal]));
  for (const goal of state.goals) {
    if ((goal.kind && !['goal','subgoal','stage'].includes(goal.kind)) ||
        (goal.kind === 'stage' && !goal.parentId) ||
        (goal.stageStatus && !['current','future'].includes(goal.stageStatus)) ||
        (goal.desiredDate && !date(goal.desiredDate)) ||
        ![1,2,3].includes(goal.priority ?? 2)) throw Error('目标阶段数据无效');
    const path = new Set([goal.id]);
    let parent = goal.parentId;
    while (parent) {
      if (!goalIds.has(parent)) throw Error('父目标不存在');
      if (path.has(parent)) throw Error('目标层级存在循环');
      path.add(parent); parent = goalMap.get(parent).parentId;
    }
  }
  const milestoneIds = new Set();
  for (const milestone of state.milestones) {
    if (!id(milestone.id) || milestoneIds.has(milestone.id) || !title(milestone.title) ||
        !date(milestone.date) || (milestone.goalId && !goalIds.has(milestone.goalId)))
      throw Error('里程碑数据无效');
    milestoneIds.add(milestone.id);
  }
  const taskIds = new Set();
  for (const task of state.tasks) {
    if (!(id(task.id) || (task.recurrenceId && /^[a-zA-Z0-9_-]{1,64}\/\d{4}-\d{2}-\d{2}\/\d$/.test(task.id))) ||
        taskIds.has(task.id) || !title(task.title) ||
        !minutes(task.remainingMinutes) || !["open", "paused", "done", "archived"].includes(task.status) ||
        (task.previousStatus !== undefined && (task.status !== 'archived' || !['open', 'paused', 'done'].includes(task.previousStatus))) ||
        (task.goalId && !goalIds.has(task.goalId)) ||
        (task.hardDeadline && !date(task.hardDeadline)) ||
        (task.desiredDate && !date(task.desiredDate)) ||
        (task.start && !date(task.start)) ||
        (task.splittable !== undefined && typeof task.splittable !== 'boolean') ||
        (task.completedOn && !date(task.completedOn)) ||
        ![1, 2, 3].includes(task.priority ?? 2) ||
        !Array.isArray(task.dependencies)) throw Error("任务数据无效");
    taskIds.add(task.id);
  }
  for (const task of state.tasks)
    if (task.dependencies.some(dep => !taskIds.has(dep) || dep === task.id) ||
        new Set(task.dependencies).size !== task.dependencies.length)
      throw Error("前置任务无效");
  const byTaskId = new Map(state.tasks.map(task => [task.id, task]));
  const visiting = new Set();
  const visited = new Set();
  function visit(taskId) {
    if (visiting.has(taskId)) throw Error("任务依赖存在循环");
    if (visited.has(taskId)) return;
    visiting.add(taskId);
    for (const dependency of byTaskId.get(taskId).dependencies) visit(dependency);
    visiting.delete(taskId);
    visited.add(taskId);
  }
  for (const task of state.tasks) visit(task.id);
  for (const rule of state.recurrences) {
    if (!id(rule.id) || !title(rule.task?.title) || !date(rule.start) ||
        !["daily", "weekly"].includes(rule.frequency) ||
        !Number.isInteger(rule.count) || rule.count < 1 || rule.count > 7 ||
        !minutes(rule.task?.remainingMinutes)) throw Error("周期任务无效");
  }
  const quadrants = ["重要且紧急", "重要不紧急", "紧急不重要", "不紧急不重要"];
  if (state.quadrantOverrides !== undefined &&
      (typeof state.quadrantOverrides !== "object" || !state.quadrantOverrides ||
       Array.isArray(state.quadrantOverrides) ||
       Object.entries(state.quadrantOverrides).some(([taskId, value]) =>
         !taskIds.has(taskId) || !quadrants.includes(value))))
    throw Error("四象限数据无效");
  if (state.monthReviews !== undefined &&
      (typeof state.monthReviews !== "object" || !state.monthReviews ||
       Array.isArray(state.monthReviews) ||
       Object.entries(state.monthReviews).some(([month, answers]) =>
         !/^\d{4}-\d{2}$/.test(month) || !date(month + "-01") ||
         typeof answers !== "object" || !answers || Array.isArray(answers) ||
         Object.entries(answers).some(([key, value]) =>
           !["summary", "unfinished", "expectations", "realistic", "delays", "unplanned"].includes(key) ||
           typeof value !== "string" || value.length > 2000))))
    throw Error("月度复盘数据无效");
  if (state.appliedRequests !== undefined &&
      (typeof state.appliedRequests !== "object" || !state.appliedRequests ||
       Array.isArray(state.appliedRequests) ||
       Object.entries(state.appliedRequests).some(([requestId, token]) =>
         !id(requestId) || typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token))))
    throw Error("已处理请求记录无效");
  return state;
}

export function buildWeek(state, start, today = start) {
  if (!date(start) || !date(today)) throw Error("日期无效");
  const end = addDays(start, 6);
  const tasks = expandRecurring(state.recurrences, state.tasks, start, end);
  const capacity = effectiveCapacity(state, start);
  const capacities = Object.fromEntries(capacity.dailyMinutes.map((value, index) =>
    [addDays(start, index), value]));
  const previous = state.plans.find(plan => plan.start === start && plan.status === "confirmed")?.allocations ?? [];
  return { tasks, capacity, capacitySource: state.weekCapacities?.[start] ? 'week_override' : 'template',
    plan: planWeek({ start, today, tasks, goals: state.goals.map(goal => isGoalArchived(state, goal.id) ? { ...goal, status: 'archived' } : goal), capacities,
    weeklyLimit: capacity.weeklyLimit, buffer: capacity.buffer, previous }) };
}

export function buildPaper(state, start, showMinutes = true) {
  const { tasks, plan } = buildWeek(state, start);
  const outcomes = state.goals.filter(goal => goal.status === "open" && !isGoalArchived(state, goal.id)).slice(0, 6).map(goal => goal.title);
  return fourSeasonsText({ plan, tasks, outcomes, showMinutes });
}

export function buildMonth(state, month) {
  if (!/^\d{4}-\d{2}$/.test(month) || !date(month + "-01")) throw Error("月份无效");
  const visibleTasks = state.tasks.filter(task => isTaskVisible(state, task));
  const archivedIds = new Set(state.tasks.filter(task => !isTaskVisible(state, task)).map(task => task.id));
  const view = monthlyView({ month, tasks: visibleTasks, milestones: state.milestones.filter(item => !isGoalArchived(state, item.goalId)),
    allocations: state.plans.filter(plan => plan.status === "confirmed").flatMap(plan => plan.allocations).filter(item => !archivedIds.has(item.taskId)) });
  const monthTaskIds = new Set(state.plans.filter(plan => plan.status === "confirmed")
    .flatMap(plan => plan.allocations.filter(item => item.date.startsWith(month)).map(item => item.taskId)));
  const quadrants = visibleTasks.filter(task => task.status === "open" &&
    (task.hardDeadline?.startsWith(month) || task.desiredDate?.startsWith(month) ||
     monthTaskIds.has(task.id))).map(task => {
    const importance = (task.priority ?? 2) >= 3;
    const urgent = !!task.hardDeadline && task.hardDeadline <= month + "-31";
    return { taskId: task.id, title: task.title,
      quadrant: state.quadrantOverrides?.[task.id] ??
        (importance ? (urgent ? "重要且紧急" : "重要不紧急") :
        (urgent ? "紧急不重要" : "不紧急不重要")) };
  });
  const goals = state.goals.filter(goal => goal.status === "open" && !isGoalArchived(state, goal.id))
    .sort((a, b) => (b.priority ?? 2) - (a.priority ?? 2))
    .slice(0, 3).map(goal => goal.title);
  const completed = visibleTasks.filter(task => task.completedOn?.startsWith(month)).length;
  const unfinished = visibleTasks.filter(task => task.status === "open" &&
    task.hardDeadline?.startsWith(month)).length;
  const weeklyNotes = state.plans.filter(plan => plan.status === "confirmed" &&
    plan.start.slice(0, 7) === month).map(plan => ({ week: plan.start,
      text: `${plan.allocations.length} 项安排，${plan.allocations.reduce((sum, item) => sum + item.minutes, 0)} 分钟` }));
  return { ...view, goals, quadrants, weeklyNotes, completed, unfinished,
    review: state.monthReviews?.[month] ?? {} };
}

export function buildMonthPaper(state, month) {
  const view = buildMonth(state, month);
  return [month + " 月度抄写", "重点目标", ...view.goals.map(item => "□ " + item),
    "", "月历重要日期", ...view.events.map(item => item.date.slice(5) + " " + item.title),
    "", "Weekly Notes", ...view.weeklyNotes.map(item => item.week.slice(5) + " 周 · " + item.text),
    "", "四象限", ...view.quadrants.map(item => item.quadrant + " · " + item.title),
    ...(view.review.summary ? ["", "月度回顾", view.review.summary] : [])]
    .join("\n");
}

export function buildYear(state, year) {
  if (!/^\d{4}$/.test(year) || Number(year) < 1900 || Number(year) > 9999)
    throw Error("年份无效");
  return { year, months: Array.from({ length: 12 }, (_, index) => {
    const month = year + "-" + String(index + 1).padStart(2, "0");
    const view = buildMonth(state, month);
    return { month, events: view.events, completed: view.completed,
      unfinished: view.unfinished, plannedMinutes: view.plannedMinutes };
  }) };
}
