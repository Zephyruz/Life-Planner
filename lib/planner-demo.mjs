import { initialState, buildWeek, buildMonth, buildYear, buildPaper, buildMonthPaper } from './planner-state.mjs';
export function demoState() {
  const state = structuredClone(initialState);
  state.profile.dailyMinutes = [90,90,60,90,60,90,30];
  state.goals = [
    {id:'portfolio',title:'完成一份能讲清思路的作品集',status:'open',priority:3},
    {id:'english',title:'让英语成为日常表达工具',status:'open',priority:2},
    {id:'health',title:'建立可持续的运动节奏',status:'open',priority:2},
  ];
  state.tasks = [
    {id:'research',goalId:'portfolio',title:'整理三个案例的调研笔记',status:'open',remainingMinutes:60,priority:3,hardDeadline:'2026-12-10',dependencies:[]},
    {id:'outline',goalId:'portfolio',title:'完成第一个案例的叙事提纲',status:'open',remainingMinutes:60,priority:3,hardDeadline:'2026-12-12',dependencies:['research']},
    {id:'sketch',goalId:'portfolio',title:'画出核心流程的草图',status:'open',remainingMinutes:90,priority:2,desiredDate:'2026-12-16',dependencies:['outline'],splittable:true},
    {id:'read',goalId:'english',title:'精读一篇设计访谈并整理表达',status:'open',remainingMinutes:30,priority:2,desiredDate:'2026-12-11',dependencies:[]},
    {id:'walk',goalId:'health',title:'去公园走一段路',status:'open',remainingMinutes:30,priority:1,dependencies:[]},
    {id:'collect',goalId:'portfolio',title:'收集作品集参考案例',status:'done',remainingMinutes:30,priority:2,completedOn:'2026-12-06',dependencies:[]},
  ];
  state.recurrences = [{id:'speaking',status:'active',frequency:'daily',count:1,start:'2026-12-07',task:{title:'英语跟读 15 分钟',remainingMinutes:15,priority:2,dependencies:[]}}];
  state.milestones = [{id:'m1',date:'2026-12-20',title:'第一版案例可供反馈'},{id:'m2',date:'2027-01-18',title:'作品集整理成稿'}];
  state.plans = [{start:'2026-12-07',status:'confirmed',allocations:buildWeek(state,'2026-12-07').plan.allocations}];
  return state;
}
export function demoData(state, week, month, year) {
  return {revision:0,state,week:buildWeek(state,week),month:buildMonth(state,month),year:buildYear(state,year),
    paper:buildPaper(state,week,false),paperWithMinutes:buildPaper(state,week,true),monthPaper:buildMonthPaper(state,month)};
}
