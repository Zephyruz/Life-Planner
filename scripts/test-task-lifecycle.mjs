import test from 'node:test';
import assert from 'node:assert/strict';
import { initialState, validateState, buildWeek, buildMonth } from '../lib/planner-state.mjs';
import { changeTaskLifecycle, dependentTasks } from '../lib/task-lifecycle.mjs';

const week = '2026-12-14';
function fixture() {
  const state = structuredClone(initialState);
  state.tasks = ['a','b','c','other'].map((id,index) => ({ id, title:id, status:'open',
    remainingMinutes:30, priority:2, dependencies: index === 1 ? ['a'] : index === 2 ? ['b'] : [],
    hardDeadline:'2026-12-20' }));
  state.plans = [{ start:week, status:'confirmed', allocations:[{taskId:'a',date:week,minutes:30}] }];
  return state;
}

test('removal blocks transitive dependents, hides dates and preserves confirmed history', () => {
  const state=fixture(); const history=JSON.stringify(state.plans);
  assert.deepEqual(dependentTasks(state,'a').map(t=>t.id),['b','c']);
  changeTaskLifecycle(state,'a'); validateState(state);
  const plan=buildWeek(state,week).plan;
  assert.ok(plan.allocations.some(a=>a.taskId==='other'));
  assert.ok(!plan.allocations.some(a=>['a','b','c'].includes(a.taskId)));
  assert.ok(plan.issues.some(i=>i.taskId==='b'&&i.reason.includes('前置')));
  assert.ok(!buildMonth(state,'2026-12').events.some(e=>e.title==='a'));
  assert.equal(JSON.stringify(state.plans),history);
  changeTaskLifecycle(state,'a',true); validateState(state);
  assert.deepEqual(state.tasks[0],fixture().tasks[0]);
  assert.ok(buildWeek(state,week).plan.allocations.some(a=>a.taskId==='a'));
});

test('repeated removal/restoration retains original completion state and backup data', () => {
  const state=fixture(); state.tasks[0].status='done'; state.tasks[0].completedOn=week;
  changeTaskLifecycle(state,'a'); changeTaskLifecycle(state,'a');
  const backup=JSON.parse(JSON.stringify(state)); validateState(backup);
  changeTaskLifecycle(backup,'a',true); changeTaskLifecycle(backup,'a',true);
  assert.equal(backup.tasks[0].status,'done'); assert.equal(backup.tasks[0].completedOn,week);
  backup.tasks[0].status='archived'; backup.tasks[0].previousStatus='invalid';
  assert.throws(()=>validateState(backup),/任务/);
});

test('skipping one recurrence survives regeneration and leaves other dates available', () => {
  const state=fixture(); state.tasks=[]; state.plans=[];
  state.recurrences=[{id:'english',status:'active',frequency:'daily',count:1,start:week,
    task:{title:'English',remainingMinutes:15,priority:2,dependencies:[]}}];
  const instance=buildWeek(state,week).tasks.find(t=>t.id==='english/'+week+'/0');
  state.tasks.push({...instance}); changeTaskLifecycle(state,instance.id); validateState(state);
  const result=buildWeek(state,week);
  assert.ok(!result.plan.allocations.some(a=>a.taskId===instance.id));
  assert.ok(result.plan.allocations.some(a=>a.taskId!==instance.id));
  assert.equal(result.tasks.filter(t=>t.id===instance.id).length,1);
  const other=result.plan.allocations.find(a=>a.taskId!==instance.id);
  state.plans=[{start:week,status:'confirmed',allocations:[{taskId:instance.id,date:week,minutes:15},other]}];
  assert.equal(buildMonth(state,'2026-12').plannedMinutes,other.minutes);
  changeTaskLifecycle(state,instance.id,true); validateState(state);
  assert.ok(buildWeek(state,week).plan.allocations.some(a=>a.taskId===instance.id));
});
