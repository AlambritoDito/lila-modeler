/**
 * The «Depends on» list of a system's form (#1163, RM-07 § 5): a list reference field like any other
 * (`ListaCatalogo`), never offering the system itself. What the file holds and the form cannot write
 * (a value that is not a list of ids, the system's own id) is said in the words of the engine's
 * `W-SISTEMA-DEPENDENCIA` and kept until the list is edited.
 */
import { objectWarnings, type CatalogObject } from '@lila-modeler/engine/project';
import { getLocale, useStrings } from './i18n';
import { ListaCatalogo } from './ListaCatalogo';
import type { CatalogoPanel } from './SelectorCatalogo';

interface Props {
  sistema: CatalogObject;
  catalogo: CatalogoPanel;
  onCambiar: (ids: readonly string[] | null) => void;
}

export function SystemDependencies({ sistema, catalogo, onCambiar }: Props): React.JSX.Element {
  const S = useStrings();
  const campo = S.catalogo.panel.campos.dependsOnRefs;
  const valor = sistema['dependsOnRefs'];
  // Only the text entries are references (RM-07 § 5); an edit replaces the stored value whole.
  const ids = Array.isArray(valor) ? valor.filter((x): x is string => typeof x === 'string') : [];
  const avisos = objectWarnings([sistema], { locale: getLocale() }).filter((w) => w.code === 'W-SISTEMA-DEPENDENCIA');
  const malformado = valor !== undefined && (!Array.isArray(valor) || ids.length !== valor.length);
  return (
    <>
      <ListaCatalogo campo={campo} tipo="system" ids={ids} propio={sistema.id} catalogo={catalogo} onCambiar={onCambiar} />
      {avisos.map((w) => <p key={w.message} className="catalogo-aviso" role="status">{w.message}</p>)}
      {malformado && <p className="catalogo-nota mono">{JSON.stringify(valor)}</p>}
    </>
  );
}
