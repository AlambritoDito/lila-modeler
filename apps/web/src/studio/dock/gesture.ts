// One pointer gesture (#1102), of a tab or of a separator. Esc, a cancelled or lost capture, the
// window losing focus or changing size all end it the same way: nothing is done.
export interface Gesture {
  readonly move: (x: number, y: number) => void;
  readonly up: (x: number, y: number) => void;
  readonly cancel: () => void;
}

/** Captures the pointer on `el`. Returns what cancels the gesture from outside. */
export function gesture(el: Element, pointerId: number, on: Gesture): () => void {
  const view = el.ownerDocument.defaultView!;
  let done = false;
  const end = (then: () => void): void => {
    if (done) return;
    done = true;
    for (const [type, listener] of listeners) view.removeEventListener(type, listener, true);
    try { el.releasePointerCapture?.(pointerId); } catch { /* already released */ }
    then();
  };
  const cancel = (): void => end(on.cancel);
  const mine = (e: Event): boolean => (e as PointerEvent).pointerId === pointerId;
  const listeners: [string, (e: Event) => void][] = [
    ['pointermove', (e) => {
      if (!mine(e)) return;
      const p = e as PointerEvent;
      if (p.buttons & 1) on.move(p.clientX, p.clientY);
      // The left button let go while another one is held: there is no `pointerup` for it.
      else if (p.button === 0) end(() => on.up(p.clientX, p.clientY));
      // Released where no event reached the page.
      else cancel();
    }],
    ['pointerup', (e) => {
      const p = e as PointerEvent;
      if (mine(e)) end(() => on.up(p.clientX, p.clientY));
    }],
    ['pointercancel', (e) => { if (mine(e)) cancel(); }],
    ['lostpointercapture', (e) => { if (mine(e)) cancel(); }],
    ['keydown', (e) => {
      if ((e as KeyboardEvent).key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      cancel();
    }],
    ['resize', cancel],
    // `blur` of an element is also seen by a capturing listener: only the window's counts.
    ['blur', (e) => { if (e.target === view) cancel(); }],
  ];
  for (const [type, listener] of listeners) view.addEventListener(type, listener, true);
  try { el.setPointerCapture?.(pointerId); } catch { /* the pointer is gone: the next event ends it */ }
  return cancel;
}
