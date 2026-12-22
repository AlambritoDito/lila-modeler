/**
 * The fields of a KPI in the catalog panel (#967, RM-05 § 3): data in, `onCambiar` out, so another
 * interface can mount them. What may be written is the engine's (`parseCatalogEdit`,
 * `catalogFieldProblems`); this only words why it was not.
 */
import { catalogFieldProblems, KPI_TOKENS, parseCatalogEdit, type CatalogFields, type CatalogObject } from '@lila-modeler/engine/project';
import { CampoTexto } from './CampoTexto';
import { useStrings } from './i18n';
import { SelectorCatalogo, type CatalogoPanel } from './SelectorCatalogo';

const CAMPOS = ['ownerRef', 'unit', 'target', 'tolerance', 'direction', 'frequency', 'source', 'metric', 'scenario'] as const;
type Opcion = 'direction' | 'frequency' | 'source' | 'metric';

interface Props {
  kpi: CatalogObject;
  editable: boolean;
  catalogo: CatalogoPanel;
  /** The scenario entry names of the processes that link the KPI. */
  escenarios: readonly string[];
  /** How many measurements are in another unit than the KPI's (RM-05 § 4.4). */
  otraUnidad: number;
  /** `true` once the panel is closing: what was typed and not confirmed is discarded. */
  descartar: { readonly current: boolean };
  onCambiar: (campos: CatalogFields) => void;
}

export function KpiFields({ kpi, editable, catalogo, escenarios, otraUnidad, descartar, onCambiar }: Props): React.JSX.Element {
  const S = useStrings();
  const P = S.catalogo.panel;
  const valor = (campo: string): unknown => (Object.hasOwn(kpi, campo) ? kpi[campo] : undefined);
  const texto = (campo: string): string => (valor(campo) === undefined ? '' : String(valor(campo)));
  const unidad = texto('unit').trim();
  const nota = otraUnidad > 0 && <p className="catalogo-aviso" role="status">{S.kpi.otraUnidad(otraUnidad, unidad === '' ? null : unidad)}</p>;
  const etiqueta = (campo: Opcion, token: string): string => {
    const etiquetas: Readonly<Record<string, string>> = P.opciones[campo];
    return Object.hasOwn(etiquetas, token) ? etiquetas[token]! : token;
  };

  // RM-03 § 2.6: a KPI with a field this build cannot read shows what the file holds.
  if (!editable) {
    const escrito = (campo: (typeof CAMPOS)[number]): string => {
      const v = valor(campo);
      if (typeof v !== 'string') return JSON.stringify(v);
      if (campo === 'ownerRef') return catalogo.objetos.find((o) => o.type === 'role' && o.id === v)?.name ?? S.catalogo.noEnCatalogo(v);
      return campo === 'direction' || campo === 'frequency' || campo === 'source' || campo === 'metric' ? etiqueta(campo, v) : v;
    };
    return <>
      {CAMPOS.filter((campo) => valor(campo) !== undefined).map((campo) => (
        <div className="campo" key={campo}><span>{P.campos[campo]}</span><output>{escrito(campo)}</output></div>
      ))}
      {nota}
    </>;
  }

  /** The value a typed text is written as (`null`: the field goes), or `undefined` when the engine refuses it. */
  const leer = (campo: 'unit' | 'target' | 'tolerance', t: string): unknown => {
    if (t.trim() === '') return null;
    const leido = parseCatalogEdit(kpi, campo, t.trim());
    if (!('value' in leido)) return undefined;
    return catalogFieldProblems({ ...kpi, [campo]: leido.value }).length > 0 ? undefined : leido.value;
  };
  const escribible = (campo: 'unit' | 'target' | 'tolerance'): React.JSX.Element => (
    <label className="campo">
      <span>{P.campos[campo]}</span>
      <CampoTexto
        etiqueta={P.campos[campo]}
        valor={texto(campo)}
        invalido={(t) => (leer(campo, t) === undefined ? S.kpi.invalido[campo] : null)}
        descartar={descartar}
        onConfirmar={(t) => onCambiar({ [campo]: leer(campo, t) })}
      />
    </label>
  );
  /** «—» removes the field; `actual` stays offered even when the list no longer has it. */
  const lista = (campo: Opcion | 'scenario', opciones: readonly (readonly [string, string])[]): React.JSX.Element => (
    <label className="campo">
      <span>{P.campos[campo]}</span>
      <select value={texto(campo)} onChange={(e) => onCambiar({ [campo]: e.target.value === '' ? null : e.target.value })}>
        <option value="">—</option>
        {opciones.map(([token, nombre]) => <option key={token} value={token}>{nombre}</option>)}
      </select>
    </label>
  );
  const fijas = (campo: Opcion): React.JSX.Element => lista(campo, KPI_TOKENS[campo].map((t) => [t, etiqueta(campo, t)] as const));
  const actual = texto('scenario');
  return <>
    <label className="campo">
      <span>{P.campos.ownerRef}</span>
      <SelectorCatalogo
        campo={P.campos.ownerRef}
        tipo="role"
        valor={typeof valor('ownerRef') === 'string' ? texto('ownerRef') : undefined}
        catalogo={catalogo}
        onElegir={(id) => onCambiar({ ownerRef: id === '' ? null : id })}
      />
    </label>
    {escribible('unit')}
    {nota}
    {escribible('target')}
    {escribible('tolerance')}
    {fijas('direction')}
    {fijas('frequency')}
    {fijas('source')}
    {/* Kept and ignored while the source is not `simulated` (RM-05 § 3). */}
    {valor('source') === 'simulated' && <>
      {fijas('metric')}
      {lista('scenario', [...escenarios, ...(actual === '' || escenarios.includes(actual) ? [] : [actual])].map((n) => [n, n] as const))}
    </>}
  </>;
}
