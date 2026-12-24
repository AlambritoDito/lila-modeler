/** Los textos de las pantallas de registros de calidad (#919), como `calidad` de `strings.es.ts`; las claves, como en `textos.en.ts`. */
import type { Widen } from '../strings.types';
import type { calidadEn } from './textos.en';

export const calidadEs: Widen<typeof calidadEn> = {
  ventana: {
    titulo: 'Registros de calidad',
  },
  vista: {
    abrir: 'Registros de calidad…',
    interruptor: 'Guardar registros de calidad en este proyecto',
    apagar: 'Ocultar los registros',
    cancelar: 'Cancelar',
    suelto: 'Un archivo .bpmn suelto no guarda registros de calidad. Guárdalo antes como proyecto.',
    leyendo: 'Leyendo el proyecto…',
  },
};
