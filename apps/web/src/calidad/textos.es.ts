/** Los textos de las pantallas de registros de calidad (#919), como `calidad` de `strings.es.ts`; las claves, como en `textos.en.ts`. */
import type { Widen } from '../strings.types';
import type { calidadEn } from './textos.en';

export const calidadEs: Widen<typeof calidadEn> = {
  ventana: {
    titulo: 'Registros de calidad',
  },
  copia: {
    command: 'Guardar una copia sin registros de calidad…',
    title: 'Guardar una copia sin registros de calidad',
    intro: 'La copia es un archivo .lila nuevo sin los registros de calidad. El proyecto abierto no cambia.',
    stays: 'Las mediciones de KPI y las versiones se quedan en la copia.',
    reading: 'Leyendo el proyecto…',
    onlyEvidence: 'Solo evidencia',
    leaveOut: 'Dejar fuera también estos documentos, con los archivos a los que ningún otro documento se refiere',
    evidenceStays: 'Evidencia que se queda',
    why: { used: 'La usa algo más.', unknown: 'Algo no se pudo leer y puede usarla.' },
    unreadable: 'Archivos de registros que no se pudieron leer, así que su evidencia no aparece en la lista',
    unreferenced: 'Archivos adjuntos sin documento',
    more: (shown, total) => `Mostrar más (${shown} de ${total})`,
    save: 'Guardar la copia',
    changed: 'La evidencia cambió mientras esto estaba abierto. Revisa las listas y guarda de nuevo.',
    failed: (why) => `No se guardó la copia. ${why}`,
    fileName: (project) => `${project} (sin registros de calidad).lila`,
  },
  libro: {
    button: 'Exportar',
    label: 'Exportar los registros de calidad a Excel (.xlsx)',
    failed: (why) => `No se exportó el libro. ${why}`,
    fileName: (project) => `${project} registros de calidad.xlsx`,
  },
};
