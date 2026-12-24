/**
 * The fields of a product in the catalog panel (#1253, RM-08 § 2): its owner and its components,
 * data in and `onCambiar` out. What a loop of components is stays the engine's
 * (`componentCycles`); here the choice that would close one is refused in the words of § 7, and a
 * loop already in the file is warned about and left editable.
 */
import { componentCycles, type CatalogFields, type CatalogObject } from '@lila-modeler/engine/project';
import { messages } from '@lila-modeler/engine/messages';
import { useState } from 'react';
import { getLocale, useStrings } from './i18n';
import { ListaCatalogo } from './ListaCatalogo';
import { SelectorCatalogo, type CatalogoPanel } from './SelectorCatalogo';

/** The stored component ids: none for a value that is not a list. */
const componentes = (o: CatalogObject): readonly unknown[] => (Array.isArray(o['componentRefs']) ? o['componentRefs'] : []);

/**
 * Whether adding `componente` to the product `producto` closes a loop: with that one component only,
 * the product is in a loop exactly when the component is the product or contains it.
 */
function cierraCiclo(catalogo: readonly CatalogObject[], producto: string, componente: string): boolean {
  return componentCycles(catalogo.map((o) => (o.type === 'product' && o.id === producto ? { ...o, componentRefs: [componente] } : o))).has(producto);
}

/**
 * *Replace with* (RM-08 § 6): the product that holds `borrado` and would close a loop with `por` in
 * its place, as the engine refuses it; `null` when there is none.
 */
export function cicloAlReemplazar(catalogo: readonly CatalogObject[], borrado: string, por: string): string | null {
  const resto = catalogo.filter((o) => !(o.type === 'product' && o.id === borrado));
  return resto.find((o) => o.type === 'product' && o.id !== por && componentes(o).includes(borrado) && !componentes(o).includes(por) && cierraCiclo(resto, o.id, por))?.id ?? null;
}

interface Props {
  producto: CatalogObject;
  editable: boolean;
  catalogo: CatalogoPanel;
  onCambiar: (campos: CatalogFields) => void;
}

export function ProductFields({ producto, editable, catalogo, onCambiar }: Props): React.JSX.Element {
  const S = useStrings();
  const P = S.catalogo.panel;
  const { objetos } = catalogo;
  /** The component last refused, said until the catalog changes. */
  const [rechazo, setRechazo] = useState<{ readonly componente: string; readonly en: readonly CatalogObject[] } | null>(null);
  // Once the catalog changes the refusal is forgotten, so an undo does not bring it back.
  if (rechazo !== null && rechazo.en !== objetos) setRechazo(null);
  const dueno = typeof producto['ownerRef'] === 'string' ? producto['ownerRef'] : undefined;
  const aviso = componentCycles(objetos).has(producto.id)
    && <p className="catalogo-aviso" role="status">{messages(getLocale()).codes['W-PRODUCTO-CICLO'](`product/${producto.id}`)}</p>;

  // RM-03 § 2.6: a product with a field this build cannot read shows what the file holds.
  if (!editable) {
    const nombre = (tipo: string, id: unknown): string => (typeof id === 'string'
      ? objetos.find((o) => o.type === tipo && o.id === id)?.name ?? S.catalogo.noEnCatalogo(id)
      : JSON.stringify(id));
    const refs = producto['componentRefs'];
    return <>
      {producto['ownerRef'] !== undefined && <div className="campo"><span>{P.campos.ownerRef}</span><output>{nombre('role', producto['ownerRef'])}</output></div>}
      {refs !== undefined && <div className="campo"><span>{P.campos.componentRefs}</span><output>{Array.isArray(refs) ? refs.map((id) => nombre('product', id)).join(', ') : JSON.stringify(refs)}</output></div>}
      {aviso}
    </>;
  }

  const ids = componentes(producto) as readonly string[];
  const cambiarComponentes = (lista: readonly string[] | null): void => {
    // Only what is added is checked: removing is always allowed, and a loop in the file stops nothing.
    const cierra = lista?.find((id) => !ids.includes(id) && cierraCiclo(objetos, producto.id, id));
    setRechazo(cierra === undefined ? null : { componente: cierra, en: objetos });
    if (cierra === undefined) onCambiar({ componentRefs: lista });
  };
  return <>
    <label className="campo">
      <span>{P.campos.ownerRef}</span>
      <SelectorCatalogo campo={P.campos.ownerRef} tipo="role" valor={dueno} catalogo={catalogo} onElegir={(id) => onCambiar({ ownerRef: id === '' ? null : id })} />
    </label>
    <ListaCatalogo campo={P.campos.componentRefs} tipo="product" ids={ids} catalogo={catalogo} onCambiar={cambiarComponentes} />
    {rechazo !== null && <p className="catalogo-aviso" role="alert">{P.cicloComponente(`product/${rechazo.componente}`, `product/${producto.id}`)}</p>}
    {aviso}
  </>;
}
