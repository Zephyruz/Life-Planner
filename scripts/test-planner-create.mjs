import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { callCreation, prepareCreation, creationTools } from '../lib/planner-create.mjs';
import { callPlanner } from '../lib/planner-chat.mjs';
import { initialState } from '../lib/planner-state.mjs';
const sql=new DatabaseSync(':memory:');
sql.exec('CREATE TABLE planner(owner TEXT PRIMARY KEY, revision INTEGER NOT NULL, state TEXT NOT NULL)');
const db={prepare(query){const st=sql.prepare(query);return {bind(...args){return {
  first:()=>st.get(...args),run:()=>({meta:st.run(...args)}),
};}};}};
const args={requestId:'route1',week:'2026-12-07',month:'2026-12',
  goals:[{id:'portfolio',title:'制作作品集'},{id:'case',title:'完成案例',parentId:'portfolio',kind:'subgoal'},
    {id:'research',title:'调研阶段',parentId:'case',kind:'stage',stageStatus:'current'}],
  tasks:[{id:'notes',title:'整理调研',goalId:'research'},
    {id:'outline',title:'完成提纲',goalId:'research',dependencies:['notes'],hardDeadline:'2026-12-12'}],
  milestones:[{id:'review',title:'调研评审',goalId:'case',date:'2026-12-14'}]};
const call=(name,body=args,owner='alice')=>callCreation(db,owner,name,body);
const read=owner=>callPlanner(db,owner,'planner_read',{week:args.week,month:args.month});
assert.equal(creationTools.length,2);
await assert.rejects(call('planner_preview_create',args,''),/登录/);
const p=await call('planner_preview_create');
assert.equal(p.created.goals.length,3);
assert.equal(p.created.tasks[0].remainingMinutes,30);
assert.equal((await read('alice')).revision,0);
assert.equal(sql.prepare('SELECT count(*) AS n FROM planner').get().n,0); // cancellation = no write
const confirmed={...args,baseRevision:p.baseRevision,token:p.token};
await assert.rejects(call('planner_confirm_create',{...confirmed,tasks:[{...args.tasks[0],title:'篡改'}]}),/改变/);
await assert.rejects(call('planner_confirm_create',confirmed,'bob'),/改变/);
const saved=await call('planner_confirm_create',confirmed);
assert.equal(saved.revision,1);
assert.equal((await call('planner_confirm_create',confirmed)).alreadyApplied,true);
const result=await read('alice');
assert.equal(result.state.goals[2].parentId,'case');
assert.equal(result.state.tasks.length,2);
assert.equal(result.month.events.some(e=>e.title==='调研评审'),true);
assert.equal((await read('bob')).state.tasks.length,0);
const next={...args,requestId:'route2',goals:[],milestones:[],tasks:[{id:'newtask',title:'下一步'}]};
const draft=await call('planner_preview_create',next);
sql.prepare('UPDATE planner SET revision=revision+1 WHERE owner=?').run('alice');
await assert.rejects(call('planner_confirm_create',{...next,baseRevision:draft.baseRevision,token:draft.token}),/已更新/);
assert.equal((await read('alice')).state.tasks.length,2);
const bad={...args,tasks:[{id:'t',title:'无效依赖',dependencies:['missing']}]};
assert.throws(()=>prepareCreation(structuredClone(initialState),bad),/前置/);
assert.throws(()=>prepareCreation(structuredClone(initialState),{...args,goals:[{id:'g',title:'循环',parentId:'g'}],tasks:[],milestones:[]}),/循环/);
assert.throws(()=>prepareCreation(structuredClone(initialState),{...args,milestones:[{id:'m',title:'日期错误',date:'2026-02-30'}]}),/里程碑/);
assert.equal((await read('alice')).state.tasks.length,2);
console.log('Creation checks passed: route hierarchy, atomic batch, no-write preview/cancel, tampering, isolation, retry, conflict, invalid dependencies and dates.');
