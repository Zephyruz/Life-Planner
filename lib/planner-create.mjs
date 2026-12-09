import { initialState, validateState, buildWeek, buildMonth } from './planner-state.mjs';

const object = (properties, required = Object.keys(properties)) =>
  ({ type: 'object', properties, required, additionalProperties: false });
const identifier = { type: 'string', pattern: '^[a-zA-Z0-9_-]{1,64}$' };
const text = { type: 'string', minLength: 1, maxLength: 160 };
const date = { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' };
const list = items => ({ type: 'array', maxItems: 100, items });
const goal = object({ id: identifier, title: text, parentId: identifier,
  kind: { type: 'string', enum: ['goal', 'subgoal', 'stage'] },
  stageStatus: { type: 'string', enum: ['current', 'future'] },
  desiredDate: date, priority: { type: 'integer', enum: [1,2,3] } }, ['id','title']);
const task = object({ id: identifier, title: text, goalId: identifier,
  remainingMinutes: { type: 'integer', minimum: 1, maximum: 10080 },
  priority: { type: 'integer', enum: [1,2,3] }, dependencies: list(identifier),
  start: date, hardDeadline: date, desiredDate: date, splittable: { type: 'boolean' } }, ['id','title']);
const milestone = object({ id: identifier, title: text, goalId: identifier, date }, ['id','title','date']);
const properties = { requestId: identifier, week: date, month: { type:'string', pattern:'^\\d{4}-\\d{2}$' },
  goals: list(goal), tasks: list(task), milestones: list(milestone) };
export const creationTools = [
  { name:'planner_preview_create', description:'将已讨论的路线批量创建为真实目标、子目标、阶段、里程碑和近期任务的预览。为每项提供稳定的新 ID，可引用同批或已有 ID；先 planner_read，避免重复。只预览，不写入。向用户展示标题、层级、日期、依赖和估时，获得明确确认后调用 confirm。取消无需写入；改变内容必须重新预览。',
    inputSchema:object(properties), annotations:{readOnlyHint:true,destructiveHint:false,openWorldHint:false} },
  { name:'planner_confirm_create', description:'用户明确确认已展示的创建预览后，原样传回参数、baseRevision 和 token，原子写入整个批次。同一 requestId 重试幂等。冲突时重新读取和预览，不能更换编号强行重试。',
    inputSchema:object({...properties,baseRevision:{type:'integer',minimum:0},token:{type:'string'}}),
    annotations:{readOnlyHint:false,destructiveHint:false,openWorldHint:false} },
];
const validId = value => typeof value==='string' && /^[a-zA-Z0-9_-]{1,64}$/.test(value) &&
  !['__proto__','constructor','prototype'].includes(value);
function only(record, fields) {
  if(!record || typeof record!=='object' || Array.isArray(record) ||
    Object.keys(record).some(key=>!fields.includes(key))) throw Error('批量创建字段无效');
}
function canonical(value) {
  if(Array.isArray(value)) return value.map(canonical);
  if(value && typeof value==='object') return Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])]));
  return value;
}
async function hash(value) {
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(canonical(value))));
  return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
}
export function prepareCreation(state, args) {
  if(!validId(args.requestId)) throw Error('请求编号无效');
  for(const key of ['goals','tasks','milestones'])
    if(!Array.isArray(args[key]) || args[key].length>100) throw Error('每类最多创建 100 项');
  if(!args.goals.length&&!args.tasks.length&&!args.milestones.length) throw Error('批次不能为空');
  const next=structuredClone(state);
  const known=new Set([...next.goals,...next.tasks,...next.milestones].map(item=>item.id));
  function newId(item) {
    if(!validId(item.id)||known.has(item.id)) throw Error('ID 无效或已存在：'+item.id);
    known.add(item.id);
  }
  const created={goals:[],tasks:[],milestones:[]};
  for(const item of args.goals) {
    only(item,Object.keys(goal.properties));newId(item);
    const value={...item,title:item.title?.trim(),kind:item.kind??(item.parentId?'subgoal':'goal'),status:'open',priority:item.priority??2};
    next.goals.push(value);created.goals.push(value);
  }
  for(const item of args.tasks) {
    only(item,Object.keys(task.properties));newId(item);
    const value={...item,title:item.title?.trim(),status:'open',remainingMinutes:item.remainingMinutes??30,
      priority:item.priority??2,dependencies:item.dependencies??[],splittable:item.splittable??false};
    next.tasks.push(value);created.tasks.push(value);
  }
  for(const item of args.milestones) {
    only(item,Object.keys(milestone.properties));newId(item);
    const value={...item,title:item.title?.trim()};next.milestones.push(value);created.milestones.push(value);
  }
  validateState(next);
  return {next,preview:{created,defaults:{remainingMinutes:30,priority:2},
    week:buildWeek(next,args.week),month:buildMonth(next,args.month)}};
}
export async function callCreation(db,owner,name,args={}) {
  if(!db||!owner) throw Error('需要登录并连接规划数据库');
  if(!creationTools.some(tool=>tool.name===name)) throw Error('未知创建操作');
  const row=await db.prepare('SELECT revision, state FROM planner WHERE owner = ?').bind(owner).first();
  const revision=Number(row?.revision??0);
  const state=row?JSON.parse(row.state):structuredClone(initialState);
  const input=Object.fromEntries(Object.keys(properties).map(key=>[key,args[key]]));
  const confirm=name==='planner_confirm_create';
  if(confirm&&(!Number.isInteger(args.baseRevision)||args.baseRevision<0)) throw Error('预览版本无效');
  const token=await hash({kind:'create',owner,baseRevision:confirm?args.baseRevision:revision,input});
  if(confirm) {
    if(args.token!==token) throw Error('预览内容已改变，请重新预览');
    const applied=state.appliedRequests?.[input.requestId];
    if(applied) {
      if(applied!==token) throw Error('请求编号已用于另一批更新');
      return {revision,alreadyApplied:true};
    }
    if(revision!==args.baseRevision) throw Error('规划已更新，请重新预览');
  }
  const {next,preview}=prepareCreation(state,input);
  if(!confirm)return {baseRevision:revision,token,...preview};
  next.appliedRequests??={};next.appliedRequests[input.requestId]=token;
  validateState(next);
  const result=revision
    ? await db.prepare('UPDATE planner SET state=?, revision=revision+1 WHERE owner=? AND revision=?').bind(JSON.stringify(next),owner,revision).run()
    : await db.prepare('INSERT INTO planner(owner,revision,state) VALUES(?,1,?) ON CONFLICT(owner) DO NOTHING').bind(owner,JSON.stringify(next)).run();
  if(result.meta.changes!==1) throw Error('规划已更新，请重新预览');
  return {revision:revision+1,alreadyApplied:false,created:preview.created};
}
