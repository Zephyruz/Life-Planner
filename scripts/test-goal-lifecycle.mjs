import test from 'node:test';
import assert from 'node:assert/strict';
import { initialState, validateState, buildWeek, buildMonth, buildYear } from '../lib/planner-state.mjs';
import { changeGoalLifecycle, updateGoal, isGoalArchived, isTaskVisible, goalSubtree } from '../lib/goal-lifecycle.mjs';
import { changeTaskLifecycle } from '../lib/task-lifecycle.mjs';

const start='2026-12-14';
function fixture() {
  const state=structuredClone(initialState);
  state.goals=[{id:'root',title:'原目标',status:'open',priority:2},
    {id:'stage',title:'阶段',parentId:'root',kind:'stage',status:'open'},
    {id:'old',title:'原来已删除',parentId:'root',status:'archived',previousStatus:'paused'}];
  state.tasks=[{id:'a',title:'阶段行动',goalId:'stage',status:'open',remainingMinutes:30,priority:2,dependencies:[],hardDeadline:'2026-12-20'},
    {id:'b',title:'另一个方向',status:'open',remainingMinutes:30,priority:2,dependencies:['a']},
    {id:'trash',title:'原来已删除任务',goalId:'stage',status:'archived',previousStatus:'done',remainingMinutes:30,priority:2,dependencies:[]}];
  state.milestones=[{id:'m',goalId:'stage',title:'阶段验收',date:'2026-12-20'}];
  state.recurrences=[{id:'r',status:'active',frequency:'daily',count:1,start,task:{title:'每日练习',goalId:'stage',remainingMinutes:10,dependencies:[]}}];
  return state;
}

test('editing preserves hierarchy and related records',()=>{
  const state=fixture(); const tasks=JSON.stringify(state.tasks);
  updateGoal(state,{goalId:'stage',title:' 修正阶段 ',status:'paused',priority:3,desiredDate:'2027-01-01'});
  validateState(state);
  assert.equal(state.goals[1].title,'修正阶段'); assert.equal(state.goals[1].parentId,'root');
  assert.equal(state.goals[1].kind,'stage'); assert.equal(JSON.stringify(state.tasks),tasks);
  assert.throws(()=>updateGoal(state,{goalId:'stage',title:'x',status:'archived'}),/无效/);
});

test('archive root hides descendants, tasks, recurring instances and milestones; restoration preserves individual trash',()=>{
  const state=fixture(); const tasks=JSON.stringify(state.tasks);
  assert.deepEqual([...goalSubtree(state,'root')],['root','stage','old']);
  changeGoalLifecycle(state,'root'); validateState(state);
  assert.equal(isGoalArchived(state,'stage'),true); assert.equal(isTaskVisible(state,state.tasks[0]),false);
  assert.equal(buildWeek(state,start).plan.allocations.length,0);
  assert.ok(buildWeek(state,start).plan.issues.some(i=>i.taskId==='b'&&i.reason.includes('前置')));
  assert.equal(buildMonth(state,'2026-12').events.length,0);
  assert.equal(buildYear(state,'2026').months[11].events.length,0);
  assert.throws(()=>changeTaskLifecycle(state,'trash',true),/所属目标/);
  assert.throws(()=>changeGoalLifecycle(state,'old',true),/上级目标/);
  assert.throws(()=>updateGoal(state,{goalId:'stage',title:'x',status:'open'}),/恢复目标/);
  const backup=JSON.parse(JSON.stringify(state)); validateState(backup);
  changeGoalLifecycle(backup,'root',true); validateState(backup);
  assert.equal(JSON.stringify(backup.tasks),tasks);
  assert.equal(backup.goals[2].status,'archived'); assert.equal(backup.tasks[2].status,'archived');
  assert.ok(buildWeek(backup,start).plan.allocations.some(a=>a.taskId==='a'));
});

test('repeat archive and restore keep paused state, validate saved restoration status',()=>{
  const state=fixture(); state.goals[0].status='paused';
  changeGoalLifecycle(state,'root'); changeGoalLifecycle(state,'root');
  changeGoalLifecycle(state,'root',true); changeGoalLifecycle(state,'root',true);
  assert.equal(state.goals[0].status,'paused'); validateState(state);
  state.goals[0].previousStatus='invalid'; assert.throws(()=>validateState(state),/目标/);
});
