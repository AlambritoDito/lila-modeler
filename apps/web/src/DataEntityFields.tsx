/**
 * The fields of a data entity in the catalog panel (#1254, RM-08 § 3): its owner, its data fields and
 * its relations, data in and `onCambiar` out. A field the engine cannot read makes the object read
 * only, and then it shows what the file holds.
 */
import { formatEntryLines, type CatalogFields, type CatalogObject } from '@lila-modeler/engine/project';
import { useRef } from 'react';
import { useSalida, type Salida } from './borradorPanel';
import { EditorCampos } from './EditorCampos';
import { EditorRelaciones, type Entrante } from './EditorRelaciones';
import { useStrings } from './i18n';
import type { Entrada } from './ListaEntradas';
import { SelectorCatalogo, type CatalogoPanel } from './SelectorCatalogo';

const lista = (o: CatalogObject, campo: string): readonly Entrada[] => (Array.isArray(o[campo]) ? (o[campo] as readonly Entrada[]) : []);

/** The relations of the other entities to `id`, each entity and words once (RM-08 § 7). */
function entrantesDe(objetos: readonly CatalogObject[], id: string): Entrante[] {
  const vistas = new Map<string, Entrante>();
  for (const o of objetos) {
    if (o.type !== 'data-entity' || o.id === id) continue;
    for (const e of lista(o, 'relatesTo')) {
      if (e?.['ref'] !== id) continue;
      const palabras = typeof e['label'] === 'string' ? e['label'] : '';
      vistas.set(JSON.stringify([o.id, palabras]), { nombre: o.name, palabras });
    }
  }
  return [...vistas.values()];
}

interface Props {
  entidad: CatalogObject;
  editable: boolean;
  catalogo: CatalogoPanel;
  descartar: { readonly current: boolean };
  /** #1044: how the panel asks about what is typed and not written. */
  salida: Salida;
  onCambiar: (campos: CatalogFields) => void;
}

export function DataEntityFields({ entidad, editable, catalogo, descartar, salida, onCambiar }: Props): React.JSX.Element {
  const S = useStrings();
  const P = S.catalogo.panel;
  const campos = useRef<(() => string | null) | null>(null);
  const relaciones = useRef<(() => string | null) | null>(null);
  useSalida(salida, () => [campos.current?.(), relaciones.current?.()].filter(Boolean).join(', ') || null);
  const { objetos } = catalogo;
  const dueno = typeof entidad['ownerRef'] === 'string' ? entidad['ownerRef'] : undefined;
  const nombre = (tipo: string, id: unknown): string => (typeof id === 'string'
    ? objetos.find((o) => o.type === tipo && o.id === id)?.name ?? S.catalogo.noEnCatalogo(id)
    : JSON.stringify(id));
  const entrantes = entrantesDe(objetos, entidad.id);

  if (!editable) {
    const { ownerRef, dataFields, relatesTo } = entidad;
    const escrito = (campo: 'ownerRef' | 'dataFields' | 'relatesTo', texto: string): React.JSX.Element => (
      <div className="campo"><span>{P.campos[campo]}</span><output className="entradas-texto">{texto}</output></div>
    );
    const conNombres = Array.isArray(relatesTo)
      ? relatesTo.map((e: unknown) => (typeof e === 'object' && e !== null && 'ref' in e ? { ...e, ref: nombre('data-entity', e.ref) } : e))
      : relatesTo;
    return <>
      {ownerRef !== undefined && escrito('ownerRef', nombre('role', ownerRef))}
      {dataFields !== undefined && escrito('dataFields', formatEntryLines(dataFields, 'name', 'description'))}
      {relatesTo !== undefined && escrito('relatesTo', formatEntryLines(conNombres, 'ref', 'label'))}
      {entrantes.length > 0 && <div className="campo">
        <span>{P.entidad.entrantes}</span>
        {entrantes.map((r, i) => <output key={i}>{r.palabras === '' ? r.nombre : `${r.nombre}: ${r.palabras}`}</output>)}
      </div>}
    </>;
  }

  return <>
    <label className="campo">
      <span>{P.campos.ownerRef}</span>
      <SelectorCatalogo campo={P.campos.ownerRef} tipo="role" valor={dueno} catalogo={catalogo} onElegir={(id) => onCambiar({ ownerRef: id === '' ? null : id })} />
    </label>
    <EditorCampos entradas={lista(entidad, 'dataFields')} descartar={descartar} borrador={campos} onCambiar={(dataFields) => onCambiar({ dataFields } as CatalogFields)} />
    <EditorRelaciones entradas={lista(entidad, 'relatesTo')} catalogo={catalogo} entrantes={entrantes} descartar={descartar} borrador={relaciones} onCambiar={(relatesTo) => onCambiar({ relatesTo } as CatalogFields)} />
  </>;
}
