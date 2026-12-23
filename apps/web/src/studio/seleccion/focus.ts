// The focus after a change that may take the focused control with it (design 4.6): it stays where it
// was, else it goes to what is selected. Never to the body of the page.

/**
 * A browser blurs what is disabled or stops being shown only when it next paints, and until then it
 * is still the focused element (an Undo button with nothing left to undo). `checkVisibility` is not in jsdom.
 */
const seen = (el: Element): boolean =>
  !el.matches(':disabled') && el.closest('[hidden],[inert]') === null && (el.checkVisibility?.({ visibilityProperty: true }) ?? true);

/** Focus on `el`, and whether it took it. What has no `tabindex` gets one if that is what it lacks. */
function focusOn(el: HTMLElement): boolean {
  if (!el.isConnected || !seen(el)) return false;
  el.focus();
  if (el.ownerDocument.activeElement === el) return true;
  if (el.hasAttribute('tabindex')) return false;
  el.setAttribute('tabindex', '-1');
  el.focus();
  if (el.ownerDocument.activeElement === el) return true;
  el.removeAttribute('tabindex');
  return false;
}

/** Call before the change; call the result once the change is on screen. */
export function restoreFocus(candidates: () => readonly (HTMLElement | null)[]): () => void {
  if (typeof document === 'undefined') return () => {};
  const before = document.activeElement as HTMLElement | null;
  return () => {
    const { activeElement: now, body, documentElement } = document;
    // On something that is there to be seen: the person's, or already right.
    if (now !== null && now !== body && now !== documentElement && seen(now)) return;
    if (before !== null && before !== body && before !== documentElement && focusOn(before)) return;
    // The last one is for a window with no view registered and no fallback.
    for (const el of [...candidates(), body.firstElementChild as HTMLElement | null]) {
      if (el !== null && el !== body && focusOn(el)) return;
    }
  };
}
