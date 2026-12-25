/**
 * A click of a screen of quality records often puts another button where it was: a panel, the next
 * confirmation, the list under a form. The second click of a double click must not take it, so it
 * is taken by nothing. `detail` counts the clicks in a row; a key press says 0.
 */
export function ignoreSecondClick(event: React.MouseEvent): void {
  if (event.detail < 2 || !(event.target as Element).closest('button, label, summary, input[type="radio"], input[type="checkbox"], [role="option"]')) return;
  event.preventDefault();
  event.stopPropagation();
}

/**
 * A key held down does not take the next button either: a confirmation can leave the focus on what it
 * offers next. In a text area a held Enter still writes its lines.
 */
export function ignoreHeldEnter(event: React.KeyboardEvent): void {
  if (event.repeat && event.key === 'Enter' && !(event.target instanceof HTMLTextAreaElement)) event.preventDefault();
}
