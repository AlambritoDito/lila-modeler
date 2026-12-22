// The texts of the documents of Studio (#1103), both languages together.
import type { Notice } from './docs';

export interface Textos {
  readonly gone: (name: string) => string;
  readonly unknown: string;
}

export const textos: Readonly<Record<'en' | 'es', Textos>> = {
  en: { gone: (name) => `${name} is no longer in this project`, unknown: 'There is nothing at this address' },
  es: { gone: (name) => `${name} ya no está en este proyecto`, unknown: 'En esta dirección no hay nada' },
};

export function noticeText(notice: Notice, t: Textos): string {
  return notice.why === 'gone' ? t.gone(notice.name) : t.unknown;
}
