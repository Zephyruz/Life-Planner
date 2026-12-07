export const titles = {
  map: '核对月球地图', stars: '整理星图卡片', beacon: '校对灯塔编号', atlas: '装订云海图册'
};
export const actions = ['create', 'finish', 'reopen'];
const object = (properties, required = Object.keys(properties)) => ({
  type: 'object', properties, required, additionalProperties: false
});
const change = object({ task: { type: 'string', enum: Object.keys(titles) },
  action: { type: 'string', enum: actions } });
const id = { type: 'string', pattern: '^[a-zA-Z0-9_-]{1,64}$' };
export const tools = [
  ['list_tasks', '读取已保存的虚构任务、数据版本和可选题库。', object({}), true],
  ['preview_batch', '准备草稿。用同一 requestId 重试。向用户展示变更后等待确认或取消。', object({
    requestId: id, changes: {type:'array',minItems:1,maxItems:4,items:change}
  }), false],
  ['confirm_batch', '只有用户明确确认已展示的草稿后才应用，重试使用原 requestId。', object({requestId:id}), false],
  ['cancel_batch', '取消指定草稿。取消后不能再确认。', object({requestId:id}), false]
].map(([name,description,inputSchema,readOnlyHint]) => ({
  name,description,inputSchema,annotations:{readOnlyHint, destructiveHint:false,openWorldHint:false}
}));

function validate(tasks, changes) {
  const next = {...tasks};
  const seen = new Set();
  if (!Array.isArray(changes) || !changes.length || changes.length > 4) throw Error('请选择 1 至 4 项。');
  for (const c of changes) {
    if (!c || !Object.hasOwn(titles,c.task) || !actions.includes(c.action) || seen.has(c.task)) throw Error('任务或操作无效。');
    seen.add(c.task);
    const exists = Object.hasOwn(next,c.task);
    if (c.action === 'create' ? exists : !exists) throw Error('任务状态已改变，请刷新。');
    next[c.task] = c.action === 'finish' ? 'done' : 'open';
  }
  return next;
}

export async function call(db, owner, name, args = {}) {
  if (!owner) throw Error('需要登录。');
  if (!tools.some(t => t.name === name)) throw Error('未知操作。');
  const row = await db.prepare('SELECT revision,state FROM lab WHERE owner=?').bind(owner).first();
  const state = row ? JSON.parse(row.state) : {version:0,tasks:{},drafts:{}};
  if (name === 'list_tasks') return {version:state.version,tasks:state.tasks,catalog:titles};
  const key = args.requestId;
  if (typeof key !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(key) || key in Object.prototype) throw Error('无效的草稿编号。');
  let draft = state.drafts[key];
  if (name === 'preview_batch') {
    if (!Array.isArray(args.changes)) throw Error('缺少变更清单。');
    const changes = args.changes.map(c => ({task:c?.task,action:c?.action}));
    if (draft) {
      if (JSON.stringify(changes) !== JSON.stringify(draft.changes)) throw Error('编号已被另一批操作使用。');
      return draft;
    }
    validate(state.tasks,changes);
    draft = state.drafts[key] = {requestId:key,base:state.version,status:'pending',changes};
  } else {
    if (!draft) throw Error('找不到该草稿。');
    const target = name === 'confirm_batch' ? 'confirmed' : 'cancelled';
    if (draft.status === target) return draft;
    if (draft.status !== 'pending') throw Error('该草稿已结束。');
    if (target === 'confirmed') {
      if (draft.base !== state.version) throw Error('数据已更新，请重新预览。');
      state.tasks = validate(state.tasks,draft.changes);
      state.version++;
    }
    draft.status = target;
  }
  const json = JSON.stringify(state);
  const result = row
    ? await db.prepare('UPDATE lab SET state=?, revision=revision+1 WHERE owner=? AND revision=?').bind(json,owner,row.revision).run()
    : await db.prepare('INSERT INTO lab(owner,revision,state) VALUES(?,1,?) ON CONFLICT(owner) DO NOTHING').bind(owner,json).run();
  if (result.meta.changes !== 1) throw Error('有另一项操作刚完成，请用原编号重试。');
  return draft;
}