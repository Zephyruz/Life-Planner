import assert from "node:assert/strict";
import { initialState } from "../lib/planner-state.mjs";

const origin = "http://127.0.0.1:49157";
const sign = await fetch(origin + "/signin-with-chatgpt?return_to=/planner", { redirect: "manual" });
const cookie = sign.headers.getSetCookie().map(value => value.split(";")[0]).join("; ");
assert.ok(cookie);

async function read() {
  const response = await fetch(origin + "/api/planner?week=2026-12-07&month=2026-12&year=2026", { headers: { cookie } });
  assert.equal(response.status, 200);
  return response.json();
}

async function save(action, extra = {}) {
  const state = await read();
  const response = await fetch(origin + "/api/planner", { method: "POST",
    headers: { cookie, origin, "content-type": "application/json" },
    body: JSON.stringify({ revision: state.revision, action, ...extra }) });
  const result = await response.json();
  assert.equal(response.status, 200, JSON.stringify(result));
  return result;
}

assert.equal((await fetch(origin + "/planner")).status, 200);
assert.equal((await fetch(origin + "/api/planner")).status, 401);
await save("restore", { state: structuredClone(initialState) });
const baseline = await read();
assert.equal(baseline.state.schemaVersion, 1);
await save("addGoal", { title: "整理星图" });
const afterGoal = await read();
const goalId = afterGoal.state.goals.at(-1).id;
await save("addTask", { title: "核对星图顺序", goalId, remainingMinutes: 30 });
const afterTask = await read();
assert.equal(afterTask.state.tasks.at(-1).goalId, goalId);
await save("updateTask", { taskId: afterTask.state.tasks.at(-1).id,
  title: "核对星图顺序", goalId, dependencies: [], splittable: true,
  remainingMinutes: 45, priority: 3, hardDeadline: "2026-12-11", desiredDate: "2026-12-10" });
const edited = await read();
assert.equal(edited.state.tasks.at(-1).remainingMinutes, 45);
assert.equal(edited.state.tasks.at(-1).splittable, true);
assert.equal(edited.month.events.at(-1).date, "2026-12-11");
assert.equal(edited.month.quadrants.at(-1).quadrant, "重要且紧急");
assert.equal(edited.year.months[11].events.at(-1).title, "核对星图顺序");
assert.ok(edited.monthPaper.includes("核对星图顺序"));
await save("setQuadrant", { taskId: afterTask.state.tasks.at(-1).id, quadrant: "重要不紧急" });
assert.equal((await read()).month.quadrants.at(-1).quadrant, "重要不紧急");
await save("saveMonthReview", { month: "2026-12", answers: { realistic: "本周安排偏多" } });
assert.equal((await read()).month.review.realistic, "本周安排偏多");
await save("setQuadrant", { taskId: afterTask.state.tasks.at(-1).id, quadrant: "auto" });
assert.equal((await read()).month.quadrants.at(-1).quadrant, "重要且紧急");
assert.ok(afterTask.week.plan.allocations.some(item => item.taskId === afterTask.state.tasks.at(-1).id));
assert.ok(afterTask.paper.includes("核对星图顺序"));
await save("confirmWeek", { start: "2026-12-07" });
assert.equal((await read()).state.plans.at(-1).status, "confirmed");
await save("setCapacity", { dailyMinutes: [60, 30, 0, 60, 60, 90, 0], weeklyLimit: 240 });
assert.equal((await read()).state.profile.dailyMinutes[2], 0);
await save("addRecurrence", { title: "朗读英文", frequency: "daily", count: 1,
  start: "2026-12-07", remainingMinutes: 15 });
const recurring = (await read()).week.tasks.find(task => task.recurrenceId);
assert.ok(recurring);
await save("completeTask", { taskId: recurring.id, week: "2026-12-07", done: true });
assert.equal((await read()).state.tasks.find(task => task.id === recurring.id).status, "done");
async function tool(name, args) {
  const response = await fetch(origin + "/mcp", { method: "POST",
    headers: { cookie, "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call",
      params: { name, arguments: args } }) });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.ok(!body.result.isError, body.result.content[0].text);
  return JSON.parse(body.result.content[0].text);
}
const chatRead = await tool("planner_read", { week: "2026-12-07", month: "2026-12" });
assert.equal(chatRead.revision, (await read()).revision);
const proposal = { requestId: crypto.randomUUID().replaceAll("-", ""),
  week: "2026-12-07", month: "2026-12", replanWeek: true,
  updates: [{ taskId: afterTask.state.tasks.at(-1).id, status: "done", desiredDate: "2027-01-10" }],
  summary: "本月先完成星图，明周减量。" };
const preview = await tool("planner_preview_progress", proposal);
assert.equal(preview.changes.updatedTasks[0].title, "核对星图顺序");
assert.equal((await read()).revision, chatRead.revision);
const rejected = await fetch(origin + "/mcp", { method: "POST",
  headers: { cookie, "content-type": "application/json" },
  body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/call", params: {
    name: "planner_confirm_progress", arguments: { ...proposal,
      baseRevision: preview.baseRevision, token: "wrong" } } }) });
assert.equal((await rejected.json()).result.isError, true);
assert.equal((await read()).revision, chatRead.revision);
const confirmed = await tool("planner_confirm_progress",
  { ...proposal, baseRevision: preview.baseRevision, token: preview.token });
assert.equal(confirmed.revision, chatRead.revision + 1);
assert.equal((await tool("planner_confirm_progress",
  { ...proposal, baseRevision: preview.baseRevision, token: preview.token })).alreadyApplied, true);
assert.equal((await read()).month.review.summary, proposal.summary);
assert.equal((await read()).state.tasks.find(task => task.id === proposal.updates[0].taskId).status, "done");
assert.equal((await read()).state.tasks.find(task => task.id === proposal.updates[0].taskId).desiredDate, "2027-01-10");
console.log("Planner HTTP flow passed: private API, goal, task, weekly allocation, paper view and confirmation.");
