/** Los textos de las pantallas de registros de calidad (#919), como `calidad` de `strings.es.ts`; las claves, como en `textos.en.ts`. */
import type { Widen } from '../strings.types';
import type { calidadEn } from './textos.en';

export const calidadEs: Widen<typeof calidadEn> = {
  ventana: {
    titulo: 'Registros de calidad',
  },
};
