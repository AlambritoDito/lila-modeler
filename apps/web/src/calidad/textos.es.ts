/** Los textos de las pantallas de registros de calidad (#919), como `calidad` de `strings.es.ts`; las claves, como en `textos.en.ts`. */
import type { Widen } from '../strings.types';
import type { calidadEn } from './textos.en';

export const calidadEs: Widen<typeof calidadEn> = {
  host: {
    loose: 'Un diagrama suelto no tiene registros de calidad. Guárdalo primero como proyecto.',
    projectChanged: 'Ahora hay otro proyecto abierto. No se cambió nada.',
    undoEdited: (names) => `${names} cambió después de ese cambio, así que no se puede deshacer sin perder la edición.`,
  },
  ventana: {
    titulo: 'Registros de calidad',
  },
};
