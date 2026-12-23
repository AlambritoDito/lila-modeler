// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Ref } from '../contracts';
import { createSelection } from './store';

const ref: Ref = { kind: 'element', process: 'constructor', id: '__proto__' };
const create = () => createSelection({ open: () => {}, half: () => 0, front: () => '', exists: () => true });
const byId = (id: string): HTMLElement => document.getElementById(id)!;
afterEach(() => { document.body.innerHTML = ''; });

function page() {
  document.body.innerHTML = '<div id="root"><section id="left"><table><tbody><tr data-ref="element:constructor/__proto__" id="row"><td></td></tr></tbody></table></section>'
    + '<aside id="panel"><button id="button">Delete</button></aside></div>';
  const store = create();
  store.go(ref);
  store.onReveal(0, () => byId('left'))(() => true);
  return store;
}

describe('the focus after a change', () => {
  it('stays on the control that had it', () => {
    const store = page();
    byId('button').focus();
    const restore = store.hold();
    restore();
    expect(document.activeElement?.id).toBe('button');
  });

  it('goes back to it when the redraw only dropped the focus', () => {
    const store = page();
    byId('button').focus();
    const restore = store.hold();
    byId('button').blur();
    restore();
    expect(document.activeElement?.id).toBe('button');
  });

  it('goes to what is selected when the control is gone', () => {
    const store = page();
    byId('button').focus();
    const restore = store.hold();
    byId('button').remove();
    restore();
    expect(document.activeElement?.id).toBe('row');
  });

  it('leaves a control that was disabled (Undo with nothing left)', () => {
    const store = page();
    byId('button').focus();
    const restore = store.hold();
    byId('button').setAttribute('disabled', '');
    restore();
    expect(document.activeElement?.id).toBe('row');
  });

  it('leaves it where the person has put it meanwhile', () => {
    const store = page();
    byId('button').focus();
    const restore = store.hold();
    byId('panel').insertAdjacentHTML('beforeend', '<input id="other">');
    byId('button').remove();
    byId('other').focus();
    restore();
    expect(document.activeElement?.id).toBe('other');
  });

  it.each([
    ['the row is hidden', () => { byId('row').setAttribute('hidden', ''); }, 'left'],
    ['the row is disabled or gone', () => { byId('row').remove(); }, 'left'],
    ['the control is left hidden', () => { byId('button').setAttribute('hidden', ''); }, 'row'],
  ])('never leaves it on the body: %s', (_name, change, expected) => {
    const store = page();
    byId('button').focus();
    const restore = store.hold();
    change();
    if (byId('button').closest('[hidden]') === null) byId('button').remove();
    restore();
    expect(document.activeElement?.id).toBe(expected);
  });

  it('a view or a fallback that cannot say where it is does not leave it on the body', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    document.body.innerHTML = '<div id="root"><button id="button">b</button></div>';
    const store = create();
    store.onReveal(0, () => { throw new Error('unmounted'); })(() => false);
    byId('button').focus();
    const restore = store.hold(() => { throw new Error('gone'); });
    byId('button').remove();
    restore();
    expect(document.activeElement?.id).toBe('root');
    error.mockRestore();
  });

  it('a candidate that does not take the focus is left as it was', () => {
    document.body.innerHTML = '<div id="root"><main id="main"></main></div>';
    byId('main').focus = () => {};
    create().hold(() => byId('main'))();
    expect(byId('main').hasAttribute('tabindex')).toBe(false);
    expect(document.activeElement?.id).toBe('root');
  });

  it('passes over what the style hides, `visibility` included', () => {
    document.body.innerHTML = '<div id="root"><main id="main" tabindex="0"></main></div>';
    // jsdom has no `checkVisibility`: this one is an element hidden by `visibility` alone.
    byId('main').checkVisibility = (options) => options?.visibilityProperty !== true;
    create().hold(() => byId('main'))();
    expect(document.activeElement?.id).toBe('root');
  });

  it('with no view and nothing selected it takes the fallback, else the window', () => {
    document.body.innerHTML = '<div id="root"><main id="main"></main></div>';
    create().hold(() => byId('main'))();
    expect(document.activeElement?.id).toBe('main');
    (document.activeElement as HTMLElement).blur();
    create().hold()();
    expect(document.activeElement?.id).toBe('root');
  });
});
