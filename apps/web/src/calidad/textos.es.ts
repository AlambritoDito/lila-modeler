/** Los textos de las pantallas de registros de calidad (#919), como `calidad` de `strings.es.ts`; las claves, como en `textos.en.ts`. */
import type { Widen } from '../strings.types';
import type { calidadEn } from './textos.en';

export const calidadEs: Widen<typeof calidadEn> = {
  host: {
    loose: 'Un diagrama suelto no tiene registros de calidad. Guárdalo primero como proyecto.',
    projectChanged: 'Ahora hay otro proyecto abierto. No se cambió nada.',
    undoEdited: (names) => `${names.join(', ')} ${names.length === 1 ? 'cambió' : 'cambiaron'} después de ese cambio, así que no se puede deshacer sin perder lo editado.`,
    upgradeTitle: '¿Actualizar este proyecto para los registros de calidad?',
    upgradeText: (version) =>
      `Activar los registros de calidad guarda este proyecto como repositorio de versión 3. Las versiones de Lila Modeler anteriores a ${version} ya no podrán abrirlo. Solo se pregunta una vez por proyecto.`,
  },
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
