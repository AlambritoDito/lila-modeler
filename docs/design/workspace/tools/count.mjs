// The counting rule of ../06-measurements.md (6.1), apart from the browser so that it can be tested.
/**
 * @param {string} start surface the task starts on
 * @param {{ surface: string, covered: boolean }[]} actions one entry per action, in order (a page
 *   scrolled is an action); `covered`: a modal covers the diagram once the action has taken effect
 */
export function count(start, actions) {
  let at = start, covered = false, crossings = 0, covers = 0;
  for (const action of actions) {
    if (action.surface !== at) crossings += 1;
    if (action.covered && !covered) covers += 1;
    at = action.surface;
    covered = action.covered;
  }
  return { actions: actions.length, crossings, covers };
}
