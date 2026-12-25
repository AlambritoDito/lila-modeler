/**
 * A map of the repository on the canvas, read-only (#791, RM-02 § 11): the SVG of the engine's
 * `renderMapSvg` in the theme's look — the `canvas` scheme picks the palette's stroke, and the
 * diagram tokens are read resolved, as `coloresDelDiagrama` reads them for bpmn-js — under the map's
 * name, scrollable, with zoom in / out / fit as a CSS transform. The editor (#794) replaces the
 * drawing; the shell's plumbing around it stays.
 */
import { useMemo, useRef, useState } from 'react';
import { renderMapSvg, type MapDocument, type ProjectDocument } from '@lila-modeler/engine/project';
import { useLocale, useStrings } from './i18n';
import { AvisosRelaciones } from './mapa/AvisosRelaciones';
import type { RelacionesDelMapa } from './mapa/useIndiceDeUsos';

/** `a` against `b` by Unicode code point (RM-02 § 1.1), not by UTF-16 unit as `<` compares. */
function porPuntoDeCodigo(a: string, b: string): number {
  const x = Array.from(a, (c) => c.codePointAt(0)!);
  const y = Array.from(b, (c) => c.codePointAt(0)!);
  for (let i = 0; i < x.length && i < y.length; i++) if (x[i] !== y[i]) return x[i]! - y[i]!;
  return x.length - y.length;
}

/** The maps as the app lists them (RM-02 § 1.1): by `name`, then by `id`, in code point order. */
export function mapasEnOrden(maps: readonly MapDocument[] | undefined): MapDocument[] {
  return [...(maps ?? [])].sort((a, b) => porPuntoDeCodigo(a.name, b.name) || porPuntoDeCodigo(a.id, b.id));
}

/** A design token resolved to a colour right now (`--diagram-fill`…); `''` when it is not set. */
function token(nombre: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(nombre).trim();
}

const ZOOM_MIN = 0.2;
const ZOOM_MAX = 4;

export function MapView({ documento, mapa, canvas, tema, relaciones }: {
  /** The repository as the canvas shows it: its maps, and its processes with their current names. */
  documento: ProjectDocument;
  mapa: MapDocument;
  /** The theme's scheme (RM-02 § 2.6). */
  canvas: 'light' | 'dark';
  /** Changes with the theme (the token values included): the map is drawn again. */
  tema: unknown;
  /** #1167: the relations and numbers of this map; without them none is drawn. */
  relaciones?: RelacionesDelMapa | undefined;
}): React.JSX.Element {
  const S = useStrings();
  const locale = useLocale();
  const [zoom, setZoom] = useState(1);
  const vista = useRef<HTMLDivElement>(null);
  const listas = relaciones?.estado === 'listas' ? relaciones.relaciones : undefined;
  const dibujo = useMemo(() => {
    const fill = token('--diagram-fill');
    const stroke = token('--diagram-stroke');
    const label = token('--diagram-label');
    try {
      // Without the three tokens (no theme applied yet) the theme look falls back to paper colours.
      const svg = renderMapSvg(documento, mapa.id, { look: 'theme', canvas, locale, ...(listas ? { relations: listas } : {}), ...(fill && stroke && label ? { colors: { fill, stroke, label } } : {}) });
      const ancho = Number(/^<svg[^>]* width="([^"]+)"/.exec(svg)?.[1] ?? 0);
      const alto = Number(/^<svg[^>]* height="([^"]+)"/.exec(svg)?.[1] ?? 0);
      return { svg, ancho, alto, error: null };
    } catch (e) {
      return { svg: '', ancho: 0, alto: 0, error: e instanceof Error ? e.message : String(e) };
    }
    // `tema` is only the repaint trigger: the tokens are read from the document.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [documento, mapa, canvas, tema, locale, listas]);
  const acotar = (z: number): number => Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z));
  function ajustar(): void {
    const caja = vista.current;
    if (caja === null || dibujo.ancho <= 0 || dibujo.alto <= 0 || caja.clientWidth <= 0 || caja.clientHeight <= 0) { setZoom(1); return; }
    setZoom(acotar(Math.min(caja.clientWidth / dibujo.ancho, caja.clientHeight / dibujo.alto)));
  }

  return (
    <section className="mapa" aria-labelledby="mapa-titulo">
      <h2 id="mapa-titulo" className="mapa-titulo">{mapa.name}</h2>
      {relaciones !== undefined && <div className="mapa-relaciones"><AvisosRelaciones de={relaciones} anunciar /></div>}
      {dibujo.error !== null ? <p role="alert" className="error mapa-error">{S.mapas.error(dibujo.error)}</p> : (
        <div ref={vista} className="mapa-vista">
          {/* The scroll area has the zoomed size; the drawing inside is scaled from its corner. */}
          <div className="mapa-hoja" style={{ width: dibujo.ancho * zoom, height: dibujo.alto * zoom }}>
            {/* Engine output whose text `renderMapSvg` escapes: the only markup inserted as such. */}
            <div className="mapa-dibujo" role="img" aria-label={S.mapas.dibujo(mapa.name)}
              style={{ transform: `scale(${zoom})` }} dangerouslySetInnerHTML={{ __html: dibujo.svg }} />
          </div>
        </div>
      )}
      <div className="zoom">
        <button type="button" className="boton icono" aria-label={S.app.acercar} title={S.app.acercar} onClick={() => setZoom((z) => acotar(z * 1.2))}>+</button>
        <button type="button" className="boton icono" aria-label={S.app.alejar} title={S.app.alejar} onClick={() => setZoom((z) => acotar(z / 1.2))}>−</button>
        <button type="button" className="boton icono" aria-label={S.app.ajustarPantalla} title={S.app.ajustarPantalla} onClick={ajustar}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" /></svg>
        </button>
      </div>
    </section>
  );
}
