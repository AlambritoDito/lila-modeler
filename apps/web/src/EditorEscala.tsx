/**
 * The levels and bands of a risk scale in the catalog panel (#773, RM-03 § 4.4, § 6.2). Levels are
 * renamed in place, added at the end and removed from the end only. Stored numbers count levels by
 * position, so removing one of a scale that risks use asks first; the engine refuses a count below
 * a value a risk holds, and the refusal lists those risks. Each change writes one field, whole, and
 * only the one the user changed. The score range of a band is derived, never stored.
 */
import { catalogKey, type CatalogFields, type CatalogObject } from '@lila-modeler/engine/project';
import { useId, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useSalida, type Salida } from './borradorPanel';
import { CampoTexto } from './CampoTexto';
import { useStrings } from './i18n';

type Eje = 'likelihoodLevels' | 'impactLevels';
/** A band as stored, with any member this build does not know. */
type Banda = Readonly<Record<string, unknown>> & { readonly name: string; readonly from: number };

interface Props {
  escala: CatalogObject;
  /** `false` for a scale loaded read-only (RM-03 § 2.6): everything as text, whatever it holds. */
  editable: boolean;
  /** The risks whose `scaleRef` is this scale. */
  riesgos: readonly CatalogObject[];
  descartar: { readonly current: boolean };
  salida: Salida;
  /** Writes `campos`; `null` when nothing was written, `enUso` told which risks refuse it. */
  onCambiar: (campos: CatalogFields, enUso?: (riesgos: readonly string[]) => void) => Promise<CatalogObject | null>;
  /** Shows the risk `risk/<id>` in the panel. */
  onElegirRiesgo: (clave: string) => void;
}

const MINIMO = 2;
const MAXIMO = 10;
const ENTERO = /^\s*0*[1-9]\d*\s*$/;

export function EditorEscala({ escala, editable, riesgos, descartar, salida, onCambiar, onElegirRiesgo }: Props): React.JSX.Element {
  const S = useStrings();
  const E = S.catalogo.panel.escala;
  const base = useId();
  /** The axis whose last level is about to go, waiting for the confirmation. */
  const [quitando, setQuitando] = useState<Eje | null>(null);
  /** The refused removal; it goes once the scale is written again. */
  const [rechazo, setRechazo] = useState<{ readonly revision: number; readonly riesgos: readonly string[] } | null>(null);
  const [nivelNuevo, setNivelNuevo] = useState<Readonly<Record<Eje, string>>>({ likelihoodLevels: '', impactLevels: '' });
  const [bandaNombre, setBandaNombre] = useState('');
  const [bandaDesde, setBandaDesde] = useState('');
  const raiz = useRef<HTMLDivElement>(null);
  useSalida(salida, () => {
    const lista = [
      ...(nivelNuevo.likelihoodLevels.trim() !== '' ? [E.probabilidad] : []),
      ...(nivelNuevo.impactLevels.trim() !== '' ? [E.impacto] : []),
      ...(bandaNombre.trim() !== '' || bandaDesde.trim() !== '' ? [E.bandas] : []),
    ];
    return lista.length > 0 ? lista.join(', ') : null;
  });

  /** A read-only scale may hold anything: what is not a list shows as one entry, as the file has it. */
  const lista = (valor: unknown): readonly unknown[] => (Array.isArray(valor) ? valor : valor === undefined ? [] : [valor]);
  const niveles = (eje: Eje): readonly string[] => lista(escala[eje]) as readonly string[];
  const bandas = lista(escala['bands']) as readonly Banda[];
  const puntuacionMaxima = niveles('likelihoodLevels').length * niveles('impactLevels').length;
  const rango = (i: number): string => `${bandas[i]!.from}–${i + 1 < bandas.length ? bandas[i + 1]!.from - 1 : puntuacionMaxima}`;
  const rehusan = new Set(rechazo?.riesgos);
  const texto = (valor: unknown): string => (typeof valor === 'string' ? valor : JSON.stringify(valor));

  const enfocar = (selector: string): void => { raiz.current?.querySelector<HTMLElement>(selector)?.focus(); };

  /** Removes the last level of `eje`; the focus goes back to its button, or to the field beside it. */
  async function quitarNivel(eje: Eje): Promise<void> {
    flushSync(() => { setQuitando(null); setRechazo(null); });
    let rechazado = false;
    const escrito = await onCambiar({ [eje]: niveles(eje).slice(0, -1) }, (claves) => {
      rechazado = true;
      flushSync(() => setRechazo({ revision: escala.revision, riesgos: claves }));
    });
    // Counted here: the button may not be redrawn as disabled yet.
    const quedan = niveles(eje).length - (escrito === null ? 0 : 1);
    if (rechazado) enfocar('.catalogo-en-uso');
    else enfocar(quedan > MINIMO ? `[data-quitar="${eje}"]` : `[data-nuevo="${eje}"]`);
  }

  async function anadirNivel(eje: Eje): Promise<void> {
    const nombre = nivelNuevo[eje].trim();
    if (nombre === '' || niveles(eje).length >= MAXIMO) return;
    // Kept in the field when it is refused: nothing typed is lost.
    if (await onCambiar({ [eje]: [...niveles(eje), nombre] }) !== null) setNivelNuevo((n) => ({ ...n, [eje]: '' }));
    enfocar(`[data-nuevo="${eje}"]`);
  }

  const bandaValida = bandaNombre.trim() !== '' && ENTERO.test(bandaDesde);
  async function anadirBanda(): Promise<void> {
    if (!bandaValida) return;
    // In its place by score: the engine wants `from` ascending.
    const todas = [...bandas, { name: bandaNombre.trim(), from: Number(bandaDesde) }].sort((a, b) => a.from - b.from);
    if (await onCambiar({ bands: todas }) !== null) { setBandaNombre(''); setBandaDesde(''); }
    enfocar('[data-banda-nueva]');
  }

  const alPulsarEnter = (accion: () => Promise<void>) => (e: React.KeyboardEvent): void => {
    if (e.key === 'Enter') { e.preventDefault(); void accion(); }
  };

  const nivelesDe = (eje: Eje): React.JSX.Element => {
    const probabilidad = eje === 'likelihoodLevels';
    const titulo = probabilidad ? E.probabilidad : E.impacto;
    const etiquetas = niveles(eje);
    const ultimo = etiquetas[etiquetas.length - 1] ?? '';
    const quitar = probabilidad ? E.quitarProbabilidad(texto(ultimo)) : E.quitarImpacto(texto(ultimo));
    return (
      <div className="campo">
        <span id={`${base}-${eje}`}>{titulo}</span>
        <ol className="catalogo-niveles" aria-labelledby={`${base}-${eje}`}>
          {etiquetas.map((nivel, i) => (
            <li key={i}>{editable
              ? <CampoTexto
                etiqueta={probabilidad ? E.nivelProbabilidad(i + 1) : E.nivelImpacto(i + 1)}
                valor={nivel}
                invalido={(t) => (t.trim() === '' ? E.nivelVacio : null)}
                descartar={descartar}
                onConfirmar={(t) => void onCambiar({ [eje]: etiquetas.map((otro, j) => (j === i ? t.trim() : otro)) })}
              />
              : <output>{`${i + 1}. ${texto(nivel)}`}</output>}
            </li>
          ))}
        </ol>
        {editable && <>
          <div className="catalogo-atributo">
            <input
              type="text"
              data-nuevo={eje}
              aria-label={probabilidad ? E.nuevoProbabilidad : E.nuevoImpacto}
              placeholder={probabilidad ? E.nuevoProbabilidad : E.nuevoImpacto}
              value={nivelNuevo[eje]}
              onChange={(e) => setNivelNuevo((n) => ({ ...n, [eje]: e.target.value }))}
              onKeyDown={alPulsarEnter(() => anadirNivel(eje))}
            />
            <button type="button" className="boton" disabled={nivelNuevo[eje].trim() === '' || etiquetas.length >= MAXIMO} onClick={() => void anadirNivel(eje)}>
              {probabilidad ? E.anadirProbabilidad : E.anadirImpacto}
            </button>
          </div>
          <button
            type="button"
            className="boton catalogo-anadir"
            data-quitar={eje}
            disabled={etiquetas.length <= MINIMO}
            onClick={() => {
              if (riesgos.length === 0) { void quitarNivel(eje); return; }
              flushSync(() => { setQuitando(eje); setRechazo(null); });
              enfocar('[data-cancelar]');
            }}
          >
            {quitar}
          </button>
          {(etiquetas.length <= MINIMO || etiquetas.length >= MAXIMO) && <small className="catalogo-nota">{E.limites}</small>}
          {quitando === eje && (
            <div className="campo catalogo-en-uso" role="group" aria-label={E.confirmarGrupo}>
              <p className="catalogo-aviso" role="alert">{E.confirmar(riesgos.length)}</p>
              <div className="acciones">
                <button type="button" className="boton" onClick={() => void quitarNivel(eje)}>{E.confirmarQuitar}</button>
                <button type="button" className="boton" data-cancelar="" onClick={() => { flushSync(() => setQuitando(null)); enfocar(`[data-quitar="${eje}"]`); }}>{S.app.cancelar}</button>
              </div>
            </div>
          )}
        </>}
      </div>
    );
  };

  return (
    <div ref={raiz} className="catalogo-escala">
      {nivelesDe('likelihoodLevels')}
      {nivelesDe('impactLevels')}
      {rechazo !== null && rechazo.revision === escala.revision && (
        <div className="campo catalogo-en-uso" role="group" aria-label={E.riesgos} tabIndex={-1}>
          <p className="catalogo-aviso" role="alert">{E.enUso}</p>
          <ul className="catalogo-usos">
            {riesgos.filter((r) => rehusan.has(catalogKey(r))).map((r) => (
              <li key={r.id}><button type="button" className="catalogo-uso" onClick={() => onElegirRiesgo(catalogKey(r))}>{r.name}</button></li>
            ))}
          </ul>
        </div>
      )}
      <div className="campo">
        <span id={`${base}-bandas`}>{E.bandas}</span>
        {bandas.length === 0 && <output className="catalogo-vacio">{E.sinBandas}</output>}
        <ul className="catalogo-niveles" aria-labelledby={`${base}-bandas`}>
          {bandas.map((banda, i) => (
            <li key={i}>{editable ? <>
              <CampoTexto
                etiqueta={E.bandaNombre(i + 1)}
                valor={banda.name}
                invalido={(t) => (t.trim() === '' ? E.bandaVacia : null)}
                descartar={descartar}
                onConfirmar={(t) => void onCambiar({ bands: bandas.map((b, j) => (j === i ? { ...b, name: t.trim() } : b)) })}
              />
              <span className="catalogo-banda-desde">
                <CampoTexto
                  etiqueta={E.bandaDesde(i + 1)}
                  valor={String(banda.from)}
                  invalido={(t) => (ENTERO.test(t) ? null : E.desdeInvalido)}
                  descartar={descartar}
                  onConfirmar={(t) => void onCambiar({ bands: bandas.map((b, j) => (j === i ? { ...b, from: Number(t) } : b)) })}
                />
              </span>
              <output className="catalogo-rango">{rango(i)}</output>
              <button
                type="button"
                className="boton"
                aria-label={E.bandaQuitar(i + 1)}
                title={E.bandaQuitar(i + 1)}
                onClick={() => void onCambiar({ bands: bandas.filter((_, j) => j !== i) }).then(() => enfocar('[data-banda-nueva]'))}
              >
                <span aria-hidden="true">×</span>
              </button>
            </> : <output>{typeof banda?.name === 'string' ? `${banda.name}: ${texto(banda.from)}` : texto(banda)}</output>}
            </li>
          ))}
        </ul>
        {editable && <div className="catalogo-atributo">
          <input type="text" data-banda-nueva="" aria-label={E.bandaNuevaNombre} placeholder={E.bandaNuevaNombre} value={bandaNombre} onChange={(e) => setBandaNombre(e.target.value)} onKeyDown={alPulsarEnter(anadirBanda)} />
          <input type="text" inputMode="numeric" aria-label={E.bandaNuevaDesde} placeholder={E.bandaNuevaDesde} value={bandaDesde} onChange={(e) => setBandaDesde(e.target.value)} onKeyDown={alPulsarEnter(anadirBanda)} />
          <button type="button" className="boton" disabled={!bandaValida} onClick={() => void anadirBanda()}>{E.bandaAnadir}</button>
        </div>}
      </div>
    </div>
  );
}
