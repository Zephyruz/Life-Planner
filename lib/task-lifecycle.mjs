// Reversible removal preserves dependency references and confirmed plan history.
export function changeTaskLifecycle(state, taskId, restore = false) {
  const task = state.tasks.find(item => item.id === taskId);
  if (!task) throw Error('任务不存在');
  if (restore) {
    if (isGoalArchived(state, task.goalId)) throw Error('请先恢复所属目标');
    if (task.status !== 'archived') return;
    task.status = task.previousStatus ?? 'open';
    delete task.previousStatus;
  } else {
    if (task.status === 'archived') return;
    task.previousStatus = task.status;
    task.status = 'archived';
  }
}

export function dependentTasks(state, taskId) {
  const affected = new Set([taskId]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const task of state.tasks) {
      if (['done', 'archived'].includes(task.status) || affected.has(task.id)) continue;
      if (task.dependencies.some(id => affected.has(id))) {
        affected.add(task.id); changed = true;
      }
    }
  }
  return state.tasks.filter(task => task.id !== taskId && affected.has(task.id));
}
import { isGoalArchived } from './goal-lifecycle.mjs';
