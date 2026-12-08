import test from "node:test";
import assert from "node:assert/strict";
import { addDays, expandRecurring, planWeek, monthlyView, fourSeasonsText } from "./planner.mjs";

const start = "2026-12-07";
const task = (id, extra = {}) => ({ id, title: id, remainingMinutes: 60, status: "open", ...extra });
const setup = tasks => ({
  start, today: start, tasks, buffer: 0,
  capacities: Object.fromEntries(Array.from({ length: 7 }, (_, i) => [addDays(start, i), 60])),
});

test("dependencies, hard deadlines, and zero-capacity days", () => {
  const input = setup([task("b", { dependencies: ["a"], hardDeadline: start }), task("a")]);
  const plan = planWeek(input);
  assert.equal(plan.allocations[0].taskId, "a");
  assert.ok(plan.issues.some(issue => issue.taskId === "b"));
  const empty = planWeek({ ...input, capacities: {} });
  assert.equal(empty.allocations.length, 0);
});

test("split work and week budget preserve buffer", () => {
  const plan = planWeek({ ...setup([task("large", { remainingMinutes: 120, splittable: true })]),
    weeklyLimit: 100, buffer: 0.2 });
  assert.equal(plan.used, 80);
  assert.equal(plan.allocations.length, 2);
  assert.equal(plan.issues[0].remainingMinutes, 40);
});

test("paused goals block tasks and their dependents", () => {
  const plan = planWeek({ ...setup([task("a", { goalId: "paused" }), task("b", { dependencies: ["a"] })]),
    goals: [{ id: "paused", status: "paused" }] });
  assert.equal(plan.used, 0);
  assert.equal(plan.issues[0].reason, "前置任务暂时无法推进");
});

test("cycles reject the plan", () => {
  assert.throws(() => planWeek(setup([
    task("a", { dependencies: ["b"] }), task("b", { dependencies: ["a"] }),
  ])), /循环/);
});

test("confirmed dates are stable and input stays immutable", () => {
  const input = { ...setup([task("a")]),
    previous: [{ taskId: "a", date: addDays(start, 3), minutes: 60 }] };
  const before = JSON.stringify(input);
  const plan = planWeek(input);
  assert.equal(plan.allocations[0].date, addDays(start, 3));
  assert.equal(JSON.stringify(input), before);
  assert.deepEqual(planWeek(input), plan);
});

test("conflicting locks and unreviewed past work require review", () => {
  const locked = planWeek({ ...setup([task("a")]), capacities: {},
    previous: [{ taskId: "a", date: start, minutes: 60, locked: true }] });
  assert.equal(locked.used, 0);
  assert.match(locked.issues[0].reason, /锁定/);
  const overdue = planWeek({ ...setup([task("a")]), today: addDays(start, 1),
    previous: [{ taskId: "a", date: start, minutes: 60 }] });
  assert.equal(overdue.used, 0);
  assert.match(overdue.issues[0].reason, /核对/);
});

test("recurrence is bounded and existing progress wins", () => {
  const rule = { id: "english", status: "active", start, frequency: "daily", count: 1,
    task: task("unused", { remainingMinutes: 15 }) };
  const first = expandRecurring([rule], [], start, addDays(start, 6));
  assert.equal(first.length, 7);
  first[0].status = "done";
  assert.deepEqual(expandRecurring([rule], first, start, addDays(start, 6)), first);
  const weekly = expandRecurring([{ ...rule, frequency: "weekly", count: 3 }], [], start, addDays(start, 6));
  assert.equal(weekly.length, 3);
  assert.equal(weekly[0].windowEnd, addDays(start, 6));
  const midweek = expandRecurring([{ ...rule, start: addDays(start, 2), frequency: "weekly", count: 3 }],
    [], addDays(start, 2), addDays(start, 6));
  assert.equal(midweek.length, 3);
  assert.equal(midweek[0].start, addDays(start, 2));
});

test("monthly dates and paper output use shared records", () => {
  const tasks = [task("a", { hardDeadline: start })];
  const plan = planWeek(setup(tasks));
  assert.equal(monthlyView({ month: "2026-12", tasks, allocations: plan.allocations }).events.length, 1);
  const paper = fourSeasonsText({ plan, tasks, outcomes: Array(8).fill("完成一个成果"), showMinutes: false });
  assert.equal(paper.split("完成一个成果").length - 1, 6);
  assert.ok(!paper.includes("分钟"));
});
