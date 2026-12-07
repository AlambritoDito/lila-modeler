/**
 * Lane → role (#734): the block of a selected lane's Documentation tab that makes a catalog role
 * Responsible (R) for the lane's activities (`carrilRol.ts`). The role is picked here, with the
 * catalog picker (create-and-adopt and the version 3 confirmation included), and is not stored on
 * the lane. It starts on the role named like the lane (accents and case ignored) when exactly one
 * is; nothing is written until the button is pressed. Before that the block says what will happen:
 * how many activities get the role, and which already have a Responsible and are left alone.
 */
import type { CatalogObject } from '@lila-modeler/engine/project';
import { useState } from 'react';
import { planCarrilRol, type LilaCarrilRol } from './carrilRol';
import { resolveReference } from './catalogPicker';
import { useStrings } from './i18n';
import type { ElementoLienzo } from './PropertiesPanel';
import { SelectorCatalogo, type CatalogoPanel } from './SelectorCatalogo';

/** Accents and case ignored, as the catalog picker compares names. */
const plegar = (texto: string): string => texto.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().trim();

/** The id of the one catalog role named like the lane, or `''` when none or several are. */
export function rolDelCarril(objetos: readonly CatalogObject[], nombre: string | undefined): string {
  const buscado = plegar(nombre ?? '');
  if (buscado === '') return '';
  const iguales = objetos.filter((o) => o.type === 'role' && plegar(o.name) === buscado);
  return iguales.length === 1 ? iguales[0]!.id : '';
}

interface Props {
  carril: ElementoLienzo;
  catalogo: CatalogoPanel;
  carrilRol: Pick<LilaCarrilRol, 'asignar'>;
}

export function LaneRole({ carril, catalogo, carrilRol }: Props): React.JSX.Element {
  const S = useStrings();
  const C = S.carrilRol;
  const [rol, setRol] = useState(() => rolDelCarril(catalogo.objetos, carril.businessObject.name));
  const [resultado, setResultado] = useState<string | null>(null);

  // Read on every render: the panel re-renders on each model change, ⌘Z included.
  const plan = planCarrilRol(carril.businessObject);
  const nombreDe = (id: string): string => {
    const r = resolveReference(catalogo.objetos, 'role', id);
    return r.state === 'object' ? r.label : r.state === 'unresolved' ? r.id : C.sinRol;
  };

  return (
    <section className="grupo carril-rol" aria-label={C.titulo}>
      <h3>{C.titulo}</h3>
      <SelectorCatalogo
        campo={C.campo}
        tipo="role"
        valor={rol}
        catalogo={catalogo}
        onElegir={(id) => {
          setRol(id);
          setResultado(null);
        }}
      />
      {rol === '' ? (
        <p>{C.elegir}</p>
      ) : (
        <>
          <p>{C.anuncio(plan.asignar.length, nombreDe(rol))}</p>
          {plan.omitidas.length > 0 && (
            <>
              <p>{C.omitidasTitulo}</p>
              <ul>
                {plan.omitidas.map(({ actividad, roles }, i) => (
                  <li key={actividad.id ?? i}>{C.omitida(actividad.name?.trim() || (actividad.id ?? ''), roles.map(nombreDe).join(', '))}</li>
                ))}
              </ul>
            </>
          )}
        </>
      )}
      <button
        type="button"
        className="boton"
        disabled={rol === ''}
        onClick={() => {
          const { asignadas, omitidas } = carrilRol.asignar(carril, rol);
          setResultado(C.resultado(asignadas, omitidas));
        }}
      >
        {C.boton}
      </button>
      <p role="status">{resultado}</p>
    </section>
  );
}
