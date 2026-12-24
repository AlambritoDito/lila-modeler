/** #1098: the wiring of the native menu out of `App.tsx` (step 7 of its split, design 4.8). */
import { useEffect, useRef } from 'react';
import type { MenuAction } from '../../desktop/src/bridge.js';

/** Inside Electron. */
export const DESKTOP = typeof window !== 'undefined' && typeof window.lila !== 'undefined';

/** The native menu: what it runs, and what it enables. The shell that draws calls it. */
export function useMenuNativo(de: {
  readonly ejecutar: (accion: MenuAction) => void;
  readonly catalogoHabilitado: boolean;
  readonly suelto: boolean;
  readonly hayDeshacerCatalogo: boolean;
  readonly bpmnEnLienzo: boolean;
  readonly hayMapas: boolean;
}): void {
  const {
    ejecutar, catalogoHabilitado, suelto, hayDeshacerCatalogo, bpmnEnLienzo, hayMapas,
  } = de;
  const ejecutarRef = useRef(ejecutar);
  ejecutarRef.current = ejecutar;
  useEffect(() => window.lila?.onMenu((a) => ejecutarRef.current(a)), []);
  useEffect(() => {
    window.lila?.setMenuState?.({ catalog: catalogoHabilitado, loose: suelto, undoCatalog: hayDeshacerCatalogo, map: !bpmnEnLienzo, maps: hayMapas });
  }, [catalogoHabilitado, suelto, hayDeshacerCatalogo, bpmnEnLienzo, hayMapas]);
}
