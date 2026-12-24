/**
 * «Data fields» of a data entity (#1254, RM-08 § 3.2): rows of name and description that are added,
 * removed and moved. Entries in, `onCambiar` out, so the panel of a map box can mount it too.
 */
import { catalogFieldProblems } from '@lila-modeler/engine/project';
import { useStrings } from './i18n';
import { ListaEntradas, type PropsEditor } from './ListaEntradas';

/** Whether the engine reads `entrada` as a data field. */
const vale = (entrada: object): boolean => catalogFieldProblems({ type: 'data-entity', id: 'x', name: 'x', revision: 1, dataFields: [entrada] }).length === 0;

export function EditorCampos(props: PropsEditor): React.JSX.Element {
  const S = useStrings();
  const P = S.catalogo.panel;
  const E = P.entidad;
  return (
    <ListaEntradas
      {...props}
      titulo={P.campos.dataFields}
      nota={E.notaCampos}
      miembros={['name', 'description']}
      cabeza={{ nombre: E.campoNombre, pista: P.nombre, problema: (t) => (t === '' ? P.nombreVacio : vale({ name: t }) ? null : t.length > 80 ? E.nombreLargo : E.unaLinea) }}
      resto={{ nombre: E.campoDescripcion, pista: P.descripcion, problema: (t) => (t === '' || vale({ name: 'x', description: t }) ? null : t.length > 240 ? E.descripcionLarga : E.unaLinea) }}
      problemaLista={(lista) => (lista.length > 100 ? E.demasiadosCampos : null)}
      descartada={E.descartada}
      textos={{ anadir: P.listaAnadir, anadirA: P.listaAnadirA(P.campos.dataFields), quitar: E.campoQuitar, subir: E.campoSubir, bajar: E.campoBajar }}
    />
  );
}
