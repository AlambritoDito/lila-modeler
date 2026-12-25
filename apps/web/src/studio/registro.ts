/**
 * #1099, design 4.8 "Mounting": the views of Studio, each a download of its own. A new view is one
 * line here and one in Classic's dialogs, with the same `Body` in both (#916 to #919). Empty until
 * the first of them: the frame has nowhere to put one yet.
 */
import type { ComponentType } from 'react';
import type { Address, PanelId } from './contracts';

export const REGISTRO: Partial<Record<PanelId | Address['doc'], () => Promise<{ default: ComponentType }>>> = {};
