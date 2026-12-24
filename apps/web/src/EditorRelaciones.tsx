/**
 * «Relations» of a data entity (#1254, RM-08 § 3.3): rows of entity and words, added and removed, and
 * below, read only, those other entities have to this one. Entries in, `onCambiar` out, so the panel
 * of a map box can mount it too.
 */
import { catalogFieldProblems } from '@lila-modeler/engine/project';
import { useStrings } from './i18n';
import { ListaEntradas, type Entrada, type PropsEditor } from './ListaEntradas';
import { SelectorCatalogo, type CatalogoPanel } from './SelectorCatalogo';

/** A relation another entity has to this one: its name and its words, `''` without any. */
export interface Entrante { readonly nombre: string; readonly palabras: string }

interface Props extends PropsEditor {
  catalogo: CatalogoPanel;
  entrantes: readonly Entrante[];
}

/** RM-08 § 3.3: the same `ref` and `label` twice. */
const repetida = (lista: readonly Entrada[]): boolean => new Set(lista.map((e) => JSON.stringify([e['ref'], e['label']]))).size < lista.length;

export function EditorRelaciones({ catalogo, entrantes, ...props }: Props): React.JSX.Element {
  const S = useStrings();
  const P = S.catalogo.panel;
  const E = P.entidad;
  const vale = (label: string): boolean => catalogFieldProblems({ type: 'data-entity', id: 'x', name: 'x', revision: 1, relatesTo: [{ ref: 'x', label }] }).length === 0;
  const entidad = (n: number | null): string => E.relacionEntidad(n);
  return <>
    <ListaEntradas
      {...props}
      titulo={P.campos.relatesTo}
      miembros={['ref', 'label']}
      cabeza={{ nombre: entidad, problema: (t) => (t === '' ? E.entidadVacia : null) }}
      resto={{ nombre: E.relacionPalabras, pista: E.palabras, problema: (t) => (t === '' || vale(t) ? null : t.length > 80 ? E.palabrasLargas : E.unaLinea) }}
      elegir={(n, valor, onElegir) => (
        <SelectorCatalogo campo={entidad(n)} tipo="data-entity" valor={valor === '' ? undefined : valor} catalogo={catalogo} onElegir={onElegir} />
      )}
      problemaLista={(lista) => (lista.length > 100 ? E.demasiadasRelaciones : repetida(lista) ? S.tabla.motivo.relacionRepetida : null)}
      descartada={E.descartada}
      textos={{ anadir: P.listaAnadir, anadirA: P.listaAnadirA(P.campos.relatesTo), quitar: E.relacionQuitar }}
    />
    {entrantes.length > 0 && <div className="campo">
      <span>{E.entrantes}</span>
      {entrantes.map((r, i) => <output key={i}>{r.palabras === '' ? r.nombre : `${r.nombre}: ${r.palabras}`}</output>)}
    </div>}
  </>;
}
