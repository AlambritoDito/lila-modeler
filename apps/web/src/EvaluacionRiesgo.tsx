/**
 * The assessment of a risk in the catalog panel (#813, RM-03 § 4.5, § 6): the scale, the inherent
 * and residual pairs with their score and band, and the day they were judged. What state a pair is
 * in is the engine's `riskAssessment`, as in the views, and every change goes through `assessRisk`.
 *
 * Stored values are shown as found (§ 6.3): outside the scale, half a pair, a scale that does not
 * exist. «Not assessed» is a state, never a level, and a missing residual is never filled from the
 * inherent pair (§ 6.4). `assessRisk` takes no write that leaves half a pair, a level above its
 * scale or values without a scale, so a choice of a scale or a level that would is held here, and
 * said so, until the whole assessment can be written as one change. A level is held for the scale it
 * was chosen on (#1044), and a date is written alone.
 */
import {
  assessRisk, CatalogError, catalogFieldProblems, DEFAULT_SCALE_LABELS, riskAssessment,
  type AssessRiskRequest, type CatalogObject, type CatalogOperationResult, type ProjectDocument, type RiskBasis,
} from '@lila-modeler/engine/project';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { useSalida, type Salida } from './borradorPanel';
import { useLocale, useStrings, type Locale } from './i18n';
import type { Strings } from './strings.types';

/** What the editor asks of `assessRisk`: the risk and the labels of a new scale are the caller's. */
export type PeticionEvaluacion = Pick<AssessRiskRequest, 'scaleRef' | 'inherent' | 'residual' | 'assessedOn'>;

const PARES: readonly RiskBasis[] = ['inherent', 'residual'];
const EJES = ['likelihood', 'impact'] as const;
type Eje = (typeof EJES)[number];
type Par = { readonly likelihood?: number | undefined; readonly impact?: number | undefined };
/** The pairs chosen and not written yet; `null` is «clear it». */
type Borrador = Partial<Record<RiskBasis, Par | null>>;
/** What is held: the values it was chosen on, the scale chosen and, for each scale, the pairs chosen on it. */
interface Retenido {
  readonly de: string;
  readonly escala?: string | undefined;
  readonly por: ReadonlyMap<string, Borrador>;
}
const NADA: Retenido = { de: '', por: new Map() };
const hayPares = (pares: Borrador): boolean => PARES.some((par) => pares[par] !== undefined);
const hayValores = (valor: Par | null): boolean => valor?.likelihood !== undefined || valor?.impact !== undefined;

const campoDe = <E extends Eje>(par: RiskBasis, eje: E): `${RiskBasis}${Capitalize<E>}` =>
  `${par}${eje === 'likelihood' ? 'Likelihood' : 'Impact'}` as `${RiskBasis}${Capitalize<E>}`;
const esMitad = (riesgo: CatalogObject, par: RiskBasis): boolean =>
  (riesgo[campoDe(par, 'likelihood')] === undefined) !== (riesgo[campoDe(par, 'impact')] === undefined);

/** The level labels of `escala` on one axis, `null` when it has no readable list. */
function nivelesDe(escala: CatalogObject, eje: Eje): readonly string[] | null {
  const campo = eje === 'likelihood' ? 'likelihoodLevels' : 'impactLevels';
  return catalogFieldProblems(escala).some((p) => p.startsWith(`"${campo}" `)) ? null : (escala[campo] as readonly string[]);
}

/** Why `assessRisk` refused, in the panel's language, naming what can be done in the form. */
function rechazo(S: Strings, riesgo: CatalogObject, peticion: PeticionEvaluacion, problema: CatalogError['problem'], detalle: string): string {
  const R = S.catalogo.panel.evaluacion.rechazo;
  if (problema.reason === 'revision') return R.revision(riesgo.name);
  if (problema.reason === 'no-object') return R.noExiste;
  // A date input takes a year of five or six digits, which is no date of the file.
  if (typeof peticion.assessedOn === 'string' && !/^\d{4}-/.test(peticion.assessedOn)) return R.fecha;
  // Levels are written only when the engine takes them: what else is refused is a date on a broken assessment.
  return peticion.assessedOn === undefined ? detalle : R.reparar;
}

/** `assessRisk` on `documento` for the panel: a refusal is thrown worded in the UI language. */
export function evaluarRiesgo(documento: ProjectDocument, riesgo: CatalogObject, peticion: PeticionEvaluacion, S: Strings, idioma: Locale): CatalogOperationResult {
  try {
    return assessRisk(documento, { ...peticion, id: riesgo.id, baseRevision: riesgo.revision, defaultScaleLabels: DEFAULT_SCALE_LABELS[idioma] });
  } catch (e) {
    if (!(e instanceof CatalogError)) throw e;
    throw new Error(rechazo(S, riesgo, peticion, e.problem, e.message));
  }
}

interface Props {
  riesgo: CatalogObject;
  objetos: readonly CatalogObject[];
  /** `false` for a risk loaded read-only (RM-03 § 2.6): everything as text, whatever it holds. */
  editable: boolean;
  descartar: { readonly current: boolean };
  salida: Salida;
  /** Writes through `assessRisk`; `null` when nothing was written, the reason shown by the panel. */
  onEvaluar: (peticion: PeticionEvaluacion) => Promise<CatalogObject | null>;
}

export function EvaluacionRiesgo({ riesgo, objetos, editable, descartar, salida, onEvaluar }: Props): React.JSX.Element {
  const S = useStrings();
  const E = S.catalogo.panel.evaluacion;
  const idioma = useLocale();
  const base = useId();
  const [borrador, setBorrador] = useState<Retenido>(NADA);
  const [fecha, setFecha] = useState<string | null>(null);
  /**
   * The part of `fecha` that leaving would drop, as of now and not of the last render (a write has just
   * ended when «Close» asks): `null` while it is on its way to the file, and back if it is refused.
   */
  const tecleada = useRef<string | null>(null);
  const campoFecha = useRef<HTMLInputElement>(null);
  /** The date was left, or warned about, without being saved: said under the field for as long as it differs from the file. */
  const [fechaRetenida, setFechaRetenida] = useState<'entera' | 'aMedias' | null>(null);
  /** A held choice is on its way to the file: not dropped. */
  const escribiendo = useRef(false);
  /** The scale select stays once shown: re-pointing the only scale must not take it, and the focus, away. */
  const conSelector = useRef(false);

  const escalas = objetos.filter((o) => o.type === 'risk-scale');
  const referencia = riesgo['scaleRef'];
  const propia = escalas.find((o) => o.id === referencia);
  const sinResolver = referencia !== undefined && propia === undefined;
  const guardado = (par: RiskBasis): Par => ({
    likelihood: riesgo[campoDe(par, 'likelihood')] as number | undefined,
    impact: riesgo[campoDe(par, 'impact')] as number | undefined,
  });
  // Values with no `scaleRef` are offered the scale even when there is only one: choosing it is the repair.
  conSelector.current ||= sinResolver || escalas.length > 1 || (referencia === undefined && PARES.some((par) => hayValores(guardado(par))));
  // A held choice is of the values it was made on: any other change of them drops it.
  const de = JSON.stringify([referencia, PARES.map(guardado)]);
  const retenido = borrador.de === de ? borrador : NADA;
  const existe = (id: string): boolean => escalas.some((o) => o.id === id);
  const elegida = retenido.escala !== undefined && existe(retenido.escala) ? retenido.escala : undefined;

  /** The scale a write would be on: the one held, else the risk's own, else the only one (the one `assessRisk` takes). */
  const escalaCon = (elegida: string | undefined): CatalogObject | undefined =>
    escalas.find((o) => o.id === elegida) ?? (referencia !== undefined ? propia : escalas.length === 1 ? escalas[0] : undefined);
  const escala = escalaCon(elegida);
  const claveDe = (id: string | undefined): string => escalaCon(id)?.id ?? '';
  const pares: Borrador = retenido.por.get(claveDe(elegida)) ?? {};
  /** With no scale at all the first assessment creates the default one. */
  const porCrear = referencia === undefined && escalas.length === 0;
  const falta = escala === undefined && referencia === undefined && escalas.length > 1;

  const etiquetas = (sobre: CatalogObject | undefined, eje: Eje): readonly string[] | null => {
    if (porCrear) return DEFAULT_SCALE_LABELS[idioma][eje === 'likelihood' ? 'likelihoodLevels' : 'impactLevels'];
    return sobre === undefined ? null : nivelesDe(sobre, eje);
  };
  const niveles = { likelihood: etiquetas(escala, 'likelihood'), impact: etiquetas(escala, 'impact') };
  const hayRejilla = niveles.likelihood !== null && niveles.impact !== null;

  /** Whether `assessRisk` takes `valor` as a pair on `sobre`: empty, or whole and within its levels. */
  const cabe = (valor: Par | null, sobre: CatalogObject | undefined): boolean => !hayValores(valor) || EJES.every((eje) => {
    const n = valor![eje];
    // A scale without a grid gives the engine no range to check.
    return n !== undefined && (sobre !== undefined || porCrear) && n <= (etiquetas(sobre, eje)?.length ?? Infinity);
  });

  /** The write of the whole assessment with the chosen scale and pairs over what is stored, or `null` while it cannot be taken. */
  function completa(escogida: string | undefined, escogidos: Borrador): PeticionEvaluacion | null {
    const sobre = escalaCon(escogida);
    const final = (par: RiskBasis): Par | null => {
      const valor = escogidos[par] !== undefined ? escogidos[par] : guardado(par);
      return hayValores(valor) ? valor : null;
    };
    if (!PARES.every((par) => cabe(final(par), sobre))) return null;
    // The scale goes with values, or when it was chosen: never onto a risk that is only being cleared.
    const conEscala = sobre !== undefined && (escogida !== undefined || PARES.some((par) => final(par) !== null));
    return { ...(conEscala ? { scaleRef: sobre.id } : {}), inherent: final('inherent'), residual: final('residual') } as PeticionEvaluacion;
  }

  function intentar(pedida: string | undefined, nuevos?: Borrador): void {
    // Going back to the stored scale is no choice to write.
    const escogida = pedida === referencia ? undefined : pedida;
    const clave = claveDe(escogida);
    const escogidos = nuevos ?? retenido.por.get(clave) ?? {};
    const por = new Map(retenido.por);
    if (hayPares(escogidos)) por.set(clave, escogidos);
    else por.delete(clave);
    const peticion = escogida === undefined && !hayPares(escogidos) ? null : completa(escogida, escogidos);
    setBorrador({ de, escala: escogida, por });
    if (peticion === null) return;
    // Kept until the write is done: dropped before it, the selects a held scale brought would go, and the focus with them.
    escribiendo.current = true;
    void onEvaluar(peticion).then((escrito) => {
      escribiendo.current = false;
      // Refused: still held.
      if (escrito === null) return;
      // What was held on another scale goes with this write, and is said.
      const otras = campos({ por: new Map([...por].filter(([id]) => id !== clave)) });
      if (otras.length > 0) salida.descartado(otras.join(', '));
      setBorrador(NADA);
    });
  }

  function elegirNivel(par: RiskBasis, eje: Eje, texto: string): void {
    const antes = guardado(par);
    // A pair cleared and not written yet starts empty: its stored levels were not chosen again.
    const actual = pares[par] !== undefined ? pares[par] : antes;
    const valor: Par | null = texto === '' ? null : { ...actual, [eje]: Number(texto) };
    // Nothing stored to clear: only the held choice goes.
    intentar(elegida, { ...pares, [par]: valor === null && !hayValores(antes) ? undefined : valor });
  }

  /** The names of the fields `held` holds a choice of, with the scale when it is not the risk's own. */
  function campos(held: { readonly escala?: string | undefined; readonly por: Retenido['por'] }): string[] {
    return [
      ...(held.escala !== undefined ? [S.catalogo.panel.campos.scaleRef] : []),
      ...[...held.por].flatMap(([id, elegidos]) => {
        const otra = id !== referencia && escalas.length > 1 ? escalas.find((o) => o.id === id)?.name : undefined;
        return PARES.filter((par) => elegidos[par] !== undefined).map((par) => (otra === undefined ? E.pares[par] : `${E.pares[par]} (${otra})`));
      }),
    ];
  }

  const fechaGuardada = typeof riesgo['assessedOn'] === 'string' ? riesgo['assessedOn'] : '';
  const aMedias = (): boolean => campoFecha.current?.validity.badInput === true;
  useSalida(salida, () => {
    const escrita = tecleada.current !== null && tecleada.current !== fechaGuardada;
    const lista = [...(escribiendo.current ? [] : campos(borrador)), ...(escrita || aMedias() ? [E.fecha] : [])];
    return lista.length > 0 ? lista.join(', ') : null;
  });

  // Held over values changed from outside (or by undo), or on a scale that is gone: dropped, and said so.
  useEffect(() => {
    if (escribiendo.current || borrador === NADA) return;
    const vale = (id: string): boolean => (id === '' ? escalas.length === 0 : existe(id));
    const cambiados = borrador.de !== de;
    const caida = borrador.escala !== undefined && !existe(borrador.escala);
    const muertas = [...borrador.por].filter(([id]) => cambiados || !vale(id));
    if (!cambiados && !caida && muertas.length === 0) return;
    const lista = campos({ escala: cambiados || caida ? borrador.escala : undefined, por: new Map(muertas) });
    if (lista.length > 0) salida.descartado(lista.join(', '));
    setBorrador(cambiados ? NADA : { de, escala: caida ? undefined : borrador.escala, por: new Map([...borrador.por].filter(([id]) => vale(id))) });
  });

  const nivel = (eje: Eje, n: number): string => {
    const etiqueta = niveles[eje]?.[n - 1];
    return etiqueta === undefined ? `${n} · ${E.fuera}` : `${n} · ${etiqueta}`;
  };

  /** What is said under a pair: its score and band, or why it has none, or why it is not saved. */
  function estado(par: RiskBasis): { readonly texto: string; readonly aviso: boolean } {
    const elegido = pares[par];
    if (elegido !== undefined || elegida !== undefined) {
      const otro: RiskBasis = par === 'inherent' ? 'residual' : 'inherent';
      return { texto: cabe(elegido !== undefined ? elegido : guardado(par), escala) ? E.juntos[otro] : E.pendiente, aviso: true };
    }
    const a = riskAssessment(objetos, riesgo.id, par);
    if (a.state === 'placed') return { texto: a.band === null || a.band === undefined ? String(a.score) : `${a.score} · ${a.band}`, aviso: false };
    if (esMitad(riesgo, par)) return { texto: E.incompleta, aviso: true };
    if (!hayValores(guardado(par))) return { texto: E.parSinEvaluar[par], aviso: false };
    if (a.state === 'scale-not-in-catalog') return { texto: E.sinUbicar, aviso: true };
    // Without a `scaleRef` the engine does not say «outside»: the levels offered do.
    if (a.reason === 'outside' || (a.reason === 'no-scale' && hayRejilla && !cabe(guardado(par), escala))) return { texto: E.fuera, aviso: true };
    if (a.reason === 'no-scale') return { texto: E.sinElegir, aviso: true };
    return { texto: E.sinRejilla, aviso: true };
  }

  const escrito = (valor: unknown): string => (valor === undefined ? '—' : JSON.stringify(valor));

  function grupoDe(par: RiskBasis): React.JSX.Element {
    const antes = guardado(par);
    const { texto, aviso } = estado(par);
    // Text where no level can be chosen; the disabled selects of «choose a scale» keep what is stored beside them.
    const selectores = editable && (falta || hayRejilla);
    return (
      <div className="campo" role="group" aria-labelledby={`${base}-${par}`} key={par}>
        <span id={`${base}-${par}`}>{E.pares[par]}</span>
        {selectores && <div className="catalogo-par">
          {EJES.map((eje) => {
            const nombre = E.ejes[campoDe(par, eje)];
            const propuesto = pares[par];
            const valor = falta || propuesto === null ? undefined : (propuesto ?? antes)[eje];
            const lista = niveles[eje] ?? [];
            return (
              <label className="campo" key={eje}>
                <span>{nombre}</span>
                <select aria-label={nombre} value={valor ?? ''} disabled={falta} onChange={(e) => elegirNivel(par, eje, e.target.value)}>
                  <option value="">{falta ? E.elegirEscala : E.sinEvaluar}</option>
                  {!falta && lista.map((_, i) => <option key={i} value={i + 1}>{nivel(eje, i + 1)}</option>)}
                  {valor !== undefined && valor > lista.length && <option value={valor} disabled>{nivel(eje, valor)}</option>}
                </select>
              </label>
            );
          })}
        </div>}
        {(!selectores || falta) && hayValores(antes) && <output>{`${escrito(antes.likelihood)}, ${escrito(antes.impact)}`}</output>}
        <output className={aviso ? 'catalogo-aviso' : 'catalogo-nota'}>{texto}</output>
      </div>
    );
  }

  const revisarFecha = (dejada: boolean): void => {
    const ahora = aMedias() ? 'aMedias' : fecha !== null && fecha !== fechaGuardada ? 'entera' : null;
    setFechaRetenida((antes) => (dejada || antes !== null ? ahora : null));
  };
  useLayoutEffect(() => revisarFecha(salida.avisada));
  const confirmarFecha = (): void => {
    // Esc and «Close» take the focus away too: not a confirmation.
    if (descartar.current) return;
    // A date half typed is not a cleared one.
    if (aMedias()) { revisarFecha(true); return; }
    const escrita = tecleada.current;
    if (escrita === null) return;
    tecleada.current = null;
    if (escrita === fechaGuardada) { setFecha(null); return; }
    // The date alone: no level or scale the person did not choose. Refused, it stays in the field, not saved.
    void onEvaluar({ assessedOn: escrita === '' ? null : escrita }).then((escrito) => {
      // Typed again meanwhile: that one is still to be confirmed.
      if (tecleada.current !== null) return;
      if (escrito !== null) { setFecha(null); return; }
      tecleada.current = escrita;
      setFechaRetenida('entera');
    });
  };

  const nombreEscala = propia?.name ?? (sinResolver ? S.catalogo.noEnCatalogo(String(referencia)) : escalas.length === 1 ? escalas[0]!.name : falta ? E.elegirEscala : E.seCrea);
  const campoEscala = S.catalogo.panel.campos.scaleRef;

  return (
    <>
      {editable && conSelector.current && escalas.length > 0
        ? <label className="campo">
          <span>{campoEscala}</span>
          <select aria-label={campoEscala} value={String(elegida ?? referencia ?? '')} onChange={(e) => intentar(e.target.value)}>
            {referencia === undefined && <option value="" disabled>{E.elegirEscala}</option>}
            {sinResolver && <option value={String(referencia)} disabled>{nombreEscala}</option>}
            {escalas.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
          </select>
        </label>
        : <div className="campo"><span>{campoEscala}</span><output>{nombreEscala}</output></div>}
      {PARES.map(grupoDe)}
      <label className="campo">
        <span>{E.fecha}</span>
        {editable
          ? <input
            ref={campoFecha}
            type="date"
            aria-label={E.fecha}
            value={fecha ?? fechaGuardada}
            onChange={(e) => { tecleada.current = e.target.value; setFecha(e.target.value); }}
            aria-describedby={fechaRetenida !== null ? `${base}-fecha` : undefined}
            // Warned that closing discards it, only Enter saves it: leaving the field, on the way to «Close», does not.
            onBlur={() => { if (!salida.avisada) confirmarFecha(); }}
            // A segment emptied fires no change.
            onKeyUp={() => revisarFecha(false)}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); confirmarFecha(); } }}
          />
          : <output>{riesgo['assessedOn'] === undefined ? E.sinFecha : String(riesgo['assessedOn'])}</output>}
        {editable && fechaRetenida !== null && <output className="catalogo-aviso" id={`${base}-fecha`}>{E.fechaRetenida[fechaRetenida]}</output>}
        {editable && fechaRetenida === null && fechaGuardada === '' && (fecha ?? '') === '' && <output className="catalogo-nota">{E.sinFecha}</output>}
      </label>
    </>
  );
}
