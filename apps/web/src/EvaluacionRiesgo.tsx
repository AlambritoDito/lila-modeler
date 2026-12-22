/**
 * The assessment of a risk in the catalog panel (#813, RM-03 § 4.5, § 6): the scale, the inherent
 * and residual pairs with their score and band, and the day they were judged. What state a pair is
 * in is the engine's `riskAssessment`, as in the views, and every change goes through `assessRisk`.
 *
 * Stored values are shown as found (§ 6.3): outside the scale, half a pair, a scale that does not
 * exist. «Not assessed» is a state, never a level, and a missing residual is never filled from the
 * inherent pair (§ 6.4). A pair is written whole: a level chosen alone is held here, and said so,
 * until its partner is chosen.
 */
import {
  assessRisk, CatalogError, catalogFieldProblems, DEFAULT_SCALE_LABELS, riskAssessment,
  type AssessRiskRequest, type CatalogObject, type CatalogOperationResult, type ProjectDocument, type RiskBasis,
} from '@lila-modeler/engine/project';
import { useId, useRef, useState } from 'react';
import { useLocale, useStrings, type Locale } from './i18n';
import type { Strings } from './strings.types';

/** What the editor asks of `assessRisk`: the risk and the labels of a new scale are the caller's. */
export type PeticionEvaluacion = Pick<AssessRiskRequest, 'scaleRef' | 'inherent' | 'residual' | 'assessedOn'>;

const PARES: readonly RiskBasis[] = ['inherent', 'residual'];
const EJES = ['likelihood', 'impact'] as const;
type Eje = (typeof EJES)[number];
type Par = { readonly likelihood?: number | undefined; readonly impact?: number | undefined };
/** A pair chosen and not written yet; `null` is «clear it». */
type Borrador = Partial<Record<RiskBasis, Par | null>>;

const campoDe = <E extends Eje>(par: RiskBasis, eje: E): `${RiskBasis}${Capitalize<E>}` =>
  `${par}${eje === 'likelihood' ? 'Likelihood' : 'Impact'}` as `${RiskBasis}${Capitalize<E>}`;
const esMitad = (riesgo: CatalogObject, par: RiskBasis): boolean =>
  (riesgo[campoDe(par, 'likelihood')] === undefined) !== (riesgo[campoDe(par, 'impact')] === undefined);

/** Why `assessRisk` refused, in the panel's language. */
function rechazo(S: Strings, objetos: readonly CatalogObject[], riesgo: CatalogObject, problema: CatalogError['problem'], detalle: string): string {
  const R = S.catalogo.panel.evaluacion.rechazo;
  if (problema.reason === 'revision') return R.revision(riesgo.name);
  if (problema.reason === 'no-object') return R.noExiste;
  if (problema.reason === 'no-reference') return R.sinEscala(problema.id);
  if (problema.reason === 'scale-range') {
    const escala = objetos.find((o) => o.type === 'risk-scale' && o.id === problema.id)?.name ?? problema.id;
    const ejes: Readonly<Record<string, string>> = S.catalogo.panel.evaluacion.ejes;
    return R.fueraDeEscala(ejes[problema.field] ?? problema.field, problema.level, problema.levels, escala);
  }
  const mitad = problema.reason === 'invalid' ? PARES.find((par) => esMitad(riesgo, par)) : undefined;
  return mitad === undefined ? R.otro(detalle) : R.mitad(mitad);
}

/** `assessRisk` on `documento` for the panel: a refusal is thrown worded in the UI language. */
export function evaluarRiesgo(documento: ProjectDocument, riesgo: CatalogObject, peticion: PeticionEvaluacion, S: Strings, idioma: Locale): CatalogOperationResult {
  try {
    return assessRisk(documento, { ...peticion, id: riesgo.id, baseRevision: riesgo.revision, defaultScaleLabels: DEFAULT_SCALE_LABELS[idioma] });
  } catch (e) {
    if (!(e instanceof CatalogError)) throw e;
    throw new Error(rechazo(S, documento.catalog ?? [], riesgo, e.problem, e.message));
  }
}

interface Props {
  riesgo: CatalogObject;
  objetos: readonly CatalogObject[];
  /** `false` for a risk loaded read-only (RM-03 § 2.6): everything as text, whatever it holds. */
  editable: boolean;
  descartar: { readonly current: boolean };
  /** Writes through `assessRisk`; `null` when nothing was written, the reason shown by the panel. */
  onEvaluar: (peticion: PeticionEvaluacion) => Promise<CatalogObject | null>;
}

export function EvaluacionRiesgo({ riesgo, objetos, editable, descartar, onEvaluar }: Props): React.JSX.Element {
  const S = useStrings();
  const E = S.catalogo.panel.evaluacion;
  const idioma = useLocale();
  const base = useId();
  const [borrador, setBorrador] = useState<{ readonly de: string; readonly pares: Borrador }>({ de: '', pares: {} });
  const [fecha, setFecha] = useState<string | null>(null);
  /** The scale select stays once shown: re-pointing the only scale must not take it, and the focus, away. */
  const conSelector = useRef(false);

  const escalas = objetos.filter((o) => o.type === 'risk-scale');
  const referencia = riesgo['scaleRef'];
  const propia = escalas.find((o) => o.id === referencia);
  const sinResolver = referencia !== undefined && propia === undefined;
  /** The scale the selects offer: the risk's own, else the only one there is (the one `assessRisk` takes). */
  const escala = referencia !== undefined ? propia : escalas.length === 1 ? escalas[0] : undefined;
  const falta = referencia === undefined && escalas.length > 1;
  conSelector.current ||= sinResolver || escalas.length > 1;

  /** The level labels, or `null` when there is no grid to choose on. */
  const etiquetas = (eje: Eje): readonly string[] | null => {
    const campo = eje === 'likelihood' ? 'likelihoodLevels' : 'impactLevels';
    if (escalas.length === 0 && referencia === undefined) return DEFAULT_SCALE_LABELS[idioma][campo];
    if (escala === undefined || catalogFieldProblems(escala).some((p) => p.startsWith(`"${campo}" `))) return null;
    return escala[campo] as readonly string[];
  };
  const niveles = { likelihood: etiquetas('likelihood'), impact: etiquetas('impact') };
  const hayRejilla = niveles.likelihood !== null && niveles.impact !== null;

  const guardado = (par: RiskBasis): Par => ({
    likelihood: riesgo[campoDe(par, 'likelihood')] as number | undefined,
    impact: riesgo[campoDe(par, 'impact')] as number | undefined,
  });
  // A held choice is of the values it was made on: any other change of them drops it.
  const de = JSON.stringify([referencia, PARES.map(guardado), escala?.revision]);
  const retenido: Borrador = borrador.de === de ? borrador.pares : {};
  const completo = (valor: Par | null): boolean =>
    valor === null || EJES.every((eje) => valor[eje] !== undefined && valor[eje]! <= (niveles[eje]?.length ?? 0));
  /** Half a pair or a level above the scale: `assessRisk` takes no write that leaves one. */
  const roto = (par: RiskBasis): boolean => esMitad(riesgo, par) || riskAssessment(objetos, riesgo.id, par).reason === 'outside';

  function escribir(peticion: PeticionEvaluacion): void {
    setBorrador({ de: '', pares: {} });
    void onEvaluar(peticion);
  }

  function elegirNivel(par: RiskBasis, eje: Eje, texto: string): void {
    const antes = guardado(par);
    const valor: Par | null = texto === '' ? null : { ...(retenido[par] ?? antes), [eje]: Number(texto) };
    // Nothing stored to clear: only the held choice goes.
    if (valor === null && antes.likelihood === undefined && antes.impact === undefined) {
      setBorrador({ de, pares: { ...retenido, [par]: undefined } });
      return;
    }
    const otro: RiskBasis = par === 'inherent' ? 'residual' : 'inherent';
    const delOtro = retenido[otro];
    const conOtro = roto(otro) && delOtro !== undefined && completo(delOtro);
    // With both pairs broken neither can be written alone: the first repair waits for the second.
    if (!completo(valor) || (roto(otro) && roto(par) && !conOtro)) {
      setBorrador({ de, pares: { ...retenido, [par]: valor } });
      return;
    }
    escribir({ [par]: valor, ...(conOtro ? { [otro]: delOtro } : {}) } as PeticionEvaluacion);
  }

  const nivel = (eje: Eje, n: number): string => {
    const etiqueta = niveles[eje]?.[n - 1];
    return etiqueta === undefined ? `${n} · ${E.fuera}` : `${n} · ${etiqueta}`;
  };

  /** What is said under a pair: its score and band, or why it has none. */
  function estado(par: RiskBasis): { readonly texto: string; readonly aviso: boolean } {
    const valor = retenido[par];
    if (valor !== undefined) return { texto: completo(valor) ? E.juntos : E.pendiente, aviso: true };
    const a = riskAssessment(objetos, riesgo.id, par);
    if (a.state === 'placed') return { texto: a.band === null || a.band === undefined ? String(a.score) : `${a.score} · ${a.band}`, aviso: false };
    if (esMitad(riesgo, par)) return { texto: E.incompleta, aviso: true };
    if (a.state === 'not-assessed' || (a.likelihood === undefined && a.impact === undefined)) return { texto: E.parSinEvaluar[par], aviso: false };
    if (a.state === 'scale-not-in-catalog') return { texto: E.sinUbicar, aviso: true };
    if (a.reason === 'outside') return { texto: E.fuera, aviso: true };
    if (a.reason === 'no-scale') return { texto: E.sinElegir, aviso: true };
    return { texto: E.sinRejilla, aviso: true };
  }

  const escrito = (valor: unknown): string => (valor === undefined ? '—' : JSON.stringify(valor));

  function grupoDe(par: RiskBasis): React.JSX.Element {
    const antes = guardado(par);
    const { texto, aviso } = estado(par);
    const hayValores = antes.likelihood !== undefined || antes.impact !== undefined;
    // Text where no level can be chosen; the disabled selects of «choose a scale» keep what is stored beside them.
    const selectores = editable && !sinResolver && (falta || hayRejilla);
    return (
      <div className="campo" role="group" aria-labelledby={`${base}-${par}`} key={par}>
        <span id={`${base}-${par}`}>{E.pares[par]}</span>
        {selectores && <div className="catalogo-par">
          {EJES.map((eje) => {
            const nombre = E.ejes[campoDe(par, eje)];
            const propuesto = retenido[par];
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
        {(!selectores || falta) && hayValores && <output>{`${escrito(antes.likelihood)}, ${escrito(antes.impact)}`}</output>}
        <output className={aviso ? 'catalogo-aviso' : 'catalogo-nota'}>{texto}</output>
      </div>
    );
  }

  const fechaGuardada = typeof riesgo['assessedOn'] === 'string' ? riesgo['assessedOn'] : '';
  const confirmarFecha = (input: HTMLInputElement): void => {
    // Esc and «Close» take the focus away too: not a confirmation. A date half typed is not a cleared one.
    if (fecha === null || descartar.current || input.validity.badInput) return;
    if (fecha !== fechaGuardada) void onEvaluar({ assessedOn: fecha === '' ? null : fecha });
    setFecha(null);
  };

  const nombreEscala = propia?.name ?? (sinResolver ? S.catalogo.noEnCatalogo(String(referencia)) : escalas.length === 1 ? escalas[0]!.name : falta ? E.elegirEscala : E.seCrea);
  const campoEscala = S.catalogo.panel.campos.scaleRef;

  return (
    <>
      {editable && conSelector.current && escalas.length > 0
        ? <label className="campo">
          <span>{campoEscala}</span>
          <select aria-label={campoEscala} value={String(referencia ?? '')} onChange={(e) => escribir({ scaleRef: e.target.value })}>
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
            type="date"
            aria-label={E.fecha}
            value={fecha ?? fechaGuardada}
            onChange={(e) => setFecha(e.target.value)}
            onBlur={(e) => confirmarFecha(e.currentTarget)}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); confirmarFecha(e.currentTarget); } }}
          />
          : <output>{riesgo['assessedOn'] === undefined ? E.sinFecha : String(riesgo['assessedOn'])}</output>}
        {editable && (fecha ?? fechaGuardada) === '' && <output className="catalogo-nota">{E.sinFecha}</output>}
      </label>
    </>
  );
}
