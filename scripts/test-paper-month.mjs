import assert from "node:assert/strict";
import { initialState, validateState, buildMonth, buildMonthPaper, buildYear } from "../lib/planner-state.mjs";
import { fourSeasonsText } from "../core/planner.mjs";

const state = structuredClone(initialState);
state.tasks.push({ id: "task1", title: "完成报告", status: "open", remainingMinutes: 30,
  priority: 3, hardDeadline: "2026-12-20", dependencies: [] });
assert.equal(buildMonth(state, "2026-12").quadrants[0].quadrant, "重要且紧急");
state.quadrantOverrides.task1 = "重要不紧急";
assert.equal(buildMonth(state, "2026-12").quadrants[0].quadrant, "重要不紧急");
state.monthReviews["2026-12"] = { summary: "任务量偏多" };
validateState(state);
assert.ok(buildMonthPaper(state, "2026-12").includes("12-20 完成报告"));
assert.ok(buildMonthPaper(state, "2026-12").includes("月度回顾\n任务量偏多"));
assert.equal(buildMonth(state, "2026-12").review.summary, "任务量偏多");
const dependencyState = structuredClone(state);
dependencyState.tasks.push({ id: "task2", title: "校对", status: "open", remainingMinutes: 20,
  dependencies: ["task1"] });
dependencyState.tasks[0].dependencies = ["task2"];
assert.throws(() => validateState(dependencyState), /循环/);
assert.equal(buildYear(state, "2026").months.length, 12);
assert.equal(buildYear(state, "2026").months[11].events[0].title, "完成报告");
assert.throws(() => buildYear(state, "2026-01"), /年份/);
state.monthReviews["2026-12"].summary = 123;
assert.throws(() => validateState(state), /月度复盘/);

const saturday = "2026-12-12";
const tasks = Array.from({ length: 4 }, (_, index) => ({ id: String(index), title: `任务${index}` }));
const paper = fourSeasonsText({ plan: { start: "2026-12-07", allocations: tasks.map(task =>
  ({ taskId: task.id, date: saturday, minutes: 15 })) }, tasks, showMinutes: false });
assert.ok(paper.includes("另有 1 项，请在网站查看"));
assert.equal((paper.match(/□ 任务/g) ?? []).length, 3);
console.log("Monthly planning and paper output checks passed.");
