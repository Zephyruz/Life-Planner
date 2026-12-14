export function isGoalArchived(state, goalId) {
  const seen = new Set();
  while (goalId) {
    if (seen.has(goalId)) return true;
    seen.add(goalId);
    const goal = state.goals.find(item => item.id === goalId);
    if (!goal) return false;
    if (goal.status === 'archived') return true;
    goalId = goal.parentId;
  }
  return false;
}

export const isTaskVisible = (state, task) => task.status !== 'archived' && !isGoalArchived(state, task.goalId);

export function goalSubtree(state, goalId) {
  const ids = new Set([goalId]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const goal of state.goals) {
      if (ids.has(goal.parentId) && !ids.has(goal.id)) { ids.add(goal.id); changed = true; }
    }
  }
  return ids;
}

export function updateGoal(state, input) {
  const goal = state.goals.find(item => item.id === input.goalId);
  if (!goal) throw Error('目标不存在');
  if (isGoalArchived(state, goal.id)) throw Error('请先从回收站恢复目标');
  if (typeof input.title !== 'string' || !['open','paused','done'].includes(input.status)) throw Error('目标信息无效');
  goal.title = input.title.trim();
  goal.status = input.status;
  goal.desiredDate = input.desiredDate || null;
  goal.priority = input.priority;
}

export function changeGoalLifecycle(state, goalId, restore = false) {
  const goal = state.goals.find(item => item.id === goalId);
  if (!goal) throw Error('目标不存在');
  if (restore) {
    if (isGoalArchived(state, goal.parentId)) throw Error('请先恢复上级目标');
    if (goal.status !== 'archived') return;
    goal.status = goal.previousStatus ?? 'open';
    delete goal.previousStatus;
  } else {
    if (goal.status === 'archived') return;
    goal.previousStatus = goal.status;
    goal.status = 'archived';
  }
}
