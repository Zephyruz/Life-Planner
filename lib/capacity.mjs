import { addDays } from '../core/planner.mjs';

const fields = ['dailyMinutes', 'weeklyLimit', 'buffer'];
export function validateCapacity(value, partial = false) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).some(key => !fields.includes(key))) throw Error('容量字段无效');
  const minutes = n => Number.isInteger(n) && n >= 0 && n <= 10080;
  if ((!partial || value.dailyMinutes !== undefined) &&
      (!Array.isArray(value.dailyMinutes) || value.dailyMinutes.length !== 7 ||
       !value.dailyMinutes.every(n => minutes(n) && n <= 1440))) throw Error('每天容量须为周一至周日七个分钟数，范围 0 至 1440');
  if ((!partial || value.weeklyLimit !== undefined) && !minutes(value.weeklyLimit)) throw Error('每周上限无效');
  if ((!partial || value.buffer !== undefined) &&
      (!Number.isFinite(value.buffer) || value.buffer < 0 || value.buffer >= 1)) throw Error('缓冲比例须为 0 至 1 之间');
}
export function validateWeek(start) {
  addDays(start, 0);
  if (new Date(start + 'T00:00:00Z').getUTCDay() !== 1) throw Error('容量例外须指定周一日期');
}
export function effectiveCapacity(state, start) {
  return { ...state.profile, ...(state.weekCapacities?.[start] ?? {}) };
}
export function applyCapacity(state, start, change) {
  validateWeek(start);
  if (!change || typeof change !== 'object' || Array.isArray(change) ||
      Object.keys(change).some(key => !['scope', ...fields].includes(key)) ||
      !['template','week','clear_week'].includes(change.scope)) throw Error('容量操作无效');
  const values = Object.fromEntries(fields.filter(key => Object.hasOwn(change, key)).map(key => [key, change[key]]));
  validateCapacity(values, true);
  if (change.scope === 'clear_week') {
    if (Object.keys(values).length) throw Error('恢复模板时不应同时设置容量');
    if (state.weekCapacities) delete state.weekCapacities[start];
  } else {
    if (!Object.keys(values).length) throw Error('请提供要修改的容量');
    if (change.scope === 'template') Object.assign(state.profile, values);
    else {
      state.weekCapacities ??= {};
      state.weekCapacities[start] = { ...(state.weekCapacities[start] ?? {}), ...values };
    }
  }
}
