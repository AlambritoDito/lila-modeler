/**
 * The catalog panel (#674, RM-01 § 2.3, § 2.4, § 3.4, § 4): one place to list the roles, units,
 * systems, documents, positions and persons (#789, RM-03 § 4), controls, risk scales (#773),
 * risks (#774), KPIs (#967), products (#1253) and data entities (#1254) of the repository, see where each is used and go there, create and rename.
 * A modal `<dialog>` opened from the File menu and ⌘K (`App.tsx`), mounted only while open, as the
 * command palette: the browser traps the focus and closes on Esc, and closing puts the focus back
 * where it was.
 *
 * What is listed, searched and counted is `catalogo.ts`; this component draws it. Every change goes
 * through the same units as the pickers (#93): `catalogo.crear` asks the version 3 question once,
 * and create and update register with «Undo last catalog change». A field is written when it is
 * left (or on Enter), never while typing. Objects of a type this build does not know are shown and
 * not edited. There is no attachment (RM-01 § 6).
 *
 * Safe delete (#675, RM-01 § 3.4): «Delete» removes an object nothing uses. One in use is refused —
 * the refusal lists the uses the engine found, each one a way to its task — and offers the two ways
 * out, *replace with* another object of the type or *remove references and delete*. There is no
 * forced delete. An unresolved value is adopted after listing the references it resolves; one that
 * cannot be an id gets a generated id and those references are rewritten in every process. Each of
 * these is the last catalog change, so «Undo last catalog change» takes it back whole.
 *
 * #1308 (RM-10 § 5.3): the question also says how many quality records name the object, and an
 * evidence document is deleted only after its text is shown. Such a question takes the focus itself:
 * a held Enter does not answer it.
 */
import { catalogKey, isEditableCatalogObject, isKnownCatalogType, isUnknownTyped, measurementsInOtherUnit, OBJECT_CARD_TYPES, mapIndex, processesOf, roleHolders, type CatalogAttribute, type CatalogFields, type CatalogObject, type CatalogUse, type KnownCatalogType, type MapUse, type ProcessUse, type ProjectDocument } from '@lila-modeler/engine/project';
import { Fragment, useEffect, useLayoutEffect, useId, useMemo, useRef, useState } from 'react';
import { CampoTexto } from './CampoTexto';
import { DataEntityFields } from './DataEntityFields';
import { KpiFields } from './KpiFields';
import { evidenceWarning, qualityNumberLines } from './calidad/DeleteQuality';
import { adoptionPlaces, adoptionRewrites, type DeleteChoice, type DeleteRefusal, type DeleteStatement } from './catalogDelete';
import { externalText, groupCatalog, isProcessUse, repeatsName, unitDescendants, unitRows, usesOf, type CatalogIndexState, isPanelType, PANEL_TYPES, type PanelType } from './catalogo';
import type { Salida } from './borradorPanel';
import { EditorEscala } from './EditorEscala';
import { EnlacesPool } from './EnlacesPool';
import { EvaluacionRiesgo, type PeticionEvaluacion } from './EvaluacionRiesgo';
import { sinDobleClic } from './confirmacion';
import { useLocale, useStrings } from './i18n';
import { useObjectVersions, type ObjectVersionsSource } from './versiones/ObjectVersions';
import { useAnfitrion, useSinInforme } from './ProcessCard';
import { etiquetasDeUsos } from './mapa/MapNodePanel';
import { ListaCatalogo } from './ListaCatalogo';
import { cicloAlReemplazar, ProductFields } from './ProductFields';
import { SystemDependencies } from './SystemDependencies';
import { SelectorCatalogo, type CatalogoPanel } from './SelectorCatalogo';

interface Props {
  /** The catalog and its create/adopt, the same object the properties panel's pickers get. */
  catalogo: CatalogoPanel;
  /** The usage index; `'pending'` until it is built. */
  indice: CatalogIndexState;
  /** The processes of the project, to name each use. */
  procesos: readonly { readonly slug: string; readonly name: string }[];
  /** #792: the processes with their ids and live scenarios, for the pool links of a role. */
  documento?: ProjectDocument | undefined;
  /**
   * Writes `campos` to `objeto`; resolves to the object, or `null` when nothing changed. A scale
   * that risks hold higher levels of is refused (RM-03 § 6.2): `enUso` gets their `risk/<id>` keys
   * instead of `error`.
   */
  actualizar: (objeto: CatalogObject, campos: CatalogFields, enUso?: (riesgos: readonly string[]) => void) => Promise<CatalogObject | null>;
  /** #813: assesses a risk through `assessRisk`; `null` when nothing changed (the reason is `error`). Without it no assessment is shown. */
  evaluar?: (riesgo: CatalogObject, peticion: PeticionEvaluacion) => Promise<CatalogObject | null>;
  /**
   * #675: deletes `objeto`. Without `como`, what the delete takes with it is asked first (uses, a
   * KPI's measurements) and nothing changes. `visto`: the statement `como` answers; it is asked again
   * when the project no longer says that (#1045). `'deleted'` when it went; `null` when it failed
   * (the reason is `error`).
   */
  eliminar: (objeto: CatalogObject, como?: DeleteChoice, visto?: DeleteStatement) => Promise<'deleted' | DeleteRefusal | null>;
  /** #675: an unresolved value to adopt, asked for by a picker: the panel opens on its review. */
  adopcion?: { readonly type: KnownCatalogType; readonly id: string } | null | undefined;
  /** #824: the object (`<type>/<id>`, as `catalogKey`) the panel opens on, asked for by a table row. */
  objeto?: string | null | undefined;
  /** #929: «Open card», for the types that have one. The panel stays mounted under the card. */
  onFicha?: ((objeto: CatalogObject) => void) | undefined;
  /** #1016: the impact report, for every known type but a person or a position. The panel stays mounted under it. */
  onImpacto?: ((objeto: CatalogObject) => void) | undefined;
  /** #969: the values of a KPI. The panel stays mounted under them, with what was typed. */
  onValoresKpi?: ((id: string) => void) | undefined;
  /** «Undo last catalog change» (#93): whether there is one, and the command. */
  puedeDeshacer: boolean;
  onDeshacer: () => void;
  /** #1238: the saved versions, to say which a delete touches. Without it the delete is as before. */
  versiones?: ObjectVersionsSource | undefined;
  /**
   * Opens the process of `uso` and selects its element — nothing when `proceso`: the use is of the
   * process itself (RM-03 § 5.2). The panel has closed by then.
   */
  onIr: (uso: ProcessUse, proceso?: boolean) => void;
  /** RM-07 § 15: opens a map with a node selected; the panel has closed. Without it no «On maps» is shown. */
  onMapa?: ((uso: MapUse) => void) | undefined;
  /** Why the last change was refused, if it was. */
  error?: string | null | undefined;
  onCerrar: () => void;
  /**
   * #1016: asks the panel to leave, by its one rule (#1044), for a row that replaces it: `false` when
   * it stays to say what is pending, and asked again it discards it.
   */
  salir?: { current: (() => Promise<boolean>) | null } | undefined;
}

/** As the engine checks a `url` (RM-01 § 2.2): absolute `http`/`https`. The engine has the last word. */
const ES_URL = /^https?:\/\/\S+$/i;

export function CatalogPanel({ catalogo: catalogoBase, indice, procesos, documento, actualizar, evaluar, eliminar, adopcion: adopcionPedida, objeto, onFicha, onImpacto, onValoresKpi, puedeDeshacer, onDeshacer, onIr, onMapa, error, onCerrar, salir, versiones }: Props): React.JSX.Element {
  const S = useStrings();
  const P = S.catalogo.panel;
  const locale = useLocale();
  const sinInforme = useSinInforme();
  // A risk scale is invalid without its levels (RM-03 § 4.4): a new one is the default 5 × 5.
  const catalogo: CatalogoPanel = { ...catalogoBase, crear: (tipo, nombre) => catalogoBase.crear(tipo, nombre, tipo === 'risk-scale' ? S.catalogo.escalaPorDefecto : undefined) };
  const dialogo = useRef<HTMLDialogElement>(null);
  const buscador = useRef<HTMLInputElement>(null);
  const atributoNuevo = useRef<HTMLInputElement>(null);
  /** #1044: what the editor of the details would drop, and what is said about it. */
  const borrador = useRef<(() => string | null) | null>(null);
  const [aviso, setAviso] = useState<{ readonly texto: string; readonly clave: string; readonly espera: boolean } | null>(null);
  const soltarEspera = (): void => setAviso((a) => (a?.espera === true ? null : a));
  const salida = (objeto: CatalogObject): Salida => ({
    leer: borrador,
    avisada: aviso?.espera === true,
    descartado: (campos) => setAviso({ texto: S.tabla.descartada(campos, objeto.name), clave: catalogKey(objeto), espera: false }),
    limpio: soltarEspera,
  });
  /** The last write of an editor of the details: leaving waits for it, since a blur starts it just before. */
  const enCurso = useRef<Promise<unknown> | null>(null);
  /** A write that went through takes what was said about its object. */
  const escritura = (objeto: CatalogObject, pedida: Promise<CatalogObject | null>): Promise<CatalogObject | null> => {
    const escrita = pedida.then((escrito) => {
      if (escrito !== null) setAviso((a) => (a?.clave === catalogKey(objeto) ? null : a));
      return escrito;
    });
    enCurso.current = escrita;
    return escrita;
  };
  /** Set when the panel starts closing: the fields discard their drafts instead of writing them as they lose the focus. */
  const cerrando = useRef(false);
  // Captured on the first render, before `showModal` moves the focus into the dialog.
  const previo = useRef(document.activeElement as HTMLElement | null);
  // #1304: over the quality records it takes their place, as a card does.
  const restaurar = useAnfitrion();
  const base = useId();
  const [consulta, setConsulta] = useState('');
  const [seleccion, setSeleccion] = useState<string | null>(objeto ?? null);
  const [nuevoTipo, setNuevoTipo] = useState<PanelType>('role');
  const [nuevoNombre, setNuevoNombre] = useState('');
  const [atributoNombre, setAtributoNombre] = useState('');
  const [atributoValor, setAtributoValor] = useState('');
  /** #675, #967, #1045: the delete waiting for an answer: all it states, and whether that is news to who had just answered. */
  const [pedido, setPedido] = useState<{ readonly dice: DeleteStatement; readonly cambio: boolean } | null>(null);
  /** The delete under way takes its object away itself. */
  const borrando = useRef(false);
  /** #675: the unresolved value under review to be adopted; it takes the place of the details. */
  const [adopcion, setAdopcion] = useState<{ readonly type: KnownCatalogType; readonly id: string } | null>(adopcionPedida ?? null);
  const rechazo = useRef<HTMLDivElement>(null);
  const revision = useRef<HTMLElement>(null);
  // A refusal or a review that just appeared takes the focus: its first control, or itself. (`uses`
  // is new with each refusal, and the same when only the replacement is chosen.)
  useEffect(() => {
    if (pedido === null) return;
    const { evidence, quality } = pedido.dice;
    const leer = pedido.cambio || evidence !== null || quality.qualityUses > 0 || quality.unreadableRecords > 0;
    ((leer ? null : rechazo.current?.querySelector<HTMLElement>('input, .acciones button')) ?? rechazo.current)?.focus();
  }, [pedido?.dice.uses]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (adopcion !== null) revision.current?.querySelector<HTMLElement>('.acciones button:not(:disabled)')?.focus();
  }, [adopcion?.type, adopcion?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!dialogo.current?.open) dialogo.current?.showModal();
    // Opened on an adoption to review (#675), the focus goes to its buttons instead.
    (revision.current?.querySelector<HTMLElement>('.acciones button:not(:disabled)') ?? buscador.current)?.focus();
  }, []);

  // #929: asked for another object while open (the object card over the panel closes onto it).
  const objetoVisto = useRef(objeto);
  useEffect(() => {
    if (objetoVisto.current === objeto) return;
    objetoVisto.current = objeto;
    if (objeto === null || objeto === undefined) return;
    elegir(objeto);
    buscador.current?.focus();
  }, [objeto]); // eslint-disable-line react-hooks/exhaustive-deps

  /**
   * Closes and puts the focus back where it was. Opened from the File menu, that was an entry the
   * menu has hidden by now: the focus goes to the menu's own button instead.
   */
  async function cerrar(confirmar = false): Promise<boolean> {
    // #1044: one rule. What is pending is asked when leaving, after the commit; a first close is held and
    // says it, and asked again it is discarded, with no commit.
    const pendiente = (): string | null => {
      const campos = borrador.current?.() ?? null;
      return campos === null || elegido === undefined ? null : P.sinGuardar(campos, elegido.name);
    };
    if (!(aviso?.espera === true && aviso.texto === pendiente())) {
      // #813: «Close» writes the date in the field. Esc does not.
      const enFoco = document.activeElement;
      if (confirmar && enFoco instanceof HTMLInputElement && enFoco.type === 'date') enFoco.blur();
      await enCurso.current;
      const texto = pendiente();
      if (texto !== null && elegido !== undefined) {
        setAviso({ texto, clave: catalogKey(elegido), espera: true });
        if (confirmar && enFoco instanceof HTMLElement) enFoco.focus();
        return false;
      }
    }
    cerrando.current = true;
    dialogo.current?.close();
    restaurar();
    const menu = previo.current?.closest('details:not([open])');
    (menu?.querySelector<HTMLElement>(':scope > summary') ?? previo.current)?.focus?.();
    onCerrar();
    return true;
  }
  useLayoutEffect(() => {
    if (salir === undefined) return;
    salir.current = () => {
      // A card that was over the panel may have gone without giving it back: what is pending is said on screen.
      if (dialogo.current?.open === false) dialogo.current.showModal();
      return cerrar();
    };
    return () => { salir.current = null; };
  });

  const objetos = catalogo.objetos;
  const grupos = groupCatalog(objetos, consulta);
  const elegido = objetos.find((o) => catalogKey(o) === seleccion);
  const nombreTipo = (tipo: string): string => (isKnownCatalogType(tipo) ? P.tipo[tipo] : tipo);
  const indiceDeMapas = useMemo(() => (documento?.maps === undefined ? undefined : mapIndex(documento).objects), [documento]);
  /** `<map name> › <node name>`; by id while there is no document to name them. */
  const nombresDeNodos = (usos: readonly MapUse[]): string[] => (documento === undefined ? usos.map((u) => P.usoMapa(u.map, u.node)) : etiquetasDeUsos(documento, usos));
  /** A node of a map: the panel closes and the map opens on it. */
  const nodo = (uso: MapUse, texto: string): React.JSX.Element => (onMapa === undefined ? <>{texto}</> : (
    <button type="button" className="catalogo-uso" title={P.irAUso(texto)} onClick={() => { void cerrar().then((cerrado) => { if (cerrado) onMapa(uso); }); }}>{texto}</button>
  ));
  const nombreProceso = (slug: string): string => procesos.find((p) => p.slug === slug)?.name ?? slug;
  const nombreObjeto = (clave: string): string => objetos.find((o) => catalogKey(o) === clave)?.name ?? clave;
  const relacion = (r: string): string => (Object.hasOwn(P.relaciones, r) ? P.relaciones[r as keyof typeof P.relaciones] : r);
  const campoDe = (c: string): string => (Object.hasOwn(P.campos, c) ? P.campos[c as keyof typeof P.campos] : c);
  /** RM-03 § 5.2: a use whose element is a BPMN process of its model is a use by the process. */
  const delProceso = (uso: ProcessUse): boolean => typeof indice !== 'string' && indice.procesos.get(uso.slug)?.has(uso.element) === true;
  /** How a use reads: the process, element and relation, or the object and field that refer. */
  const textoUso = (uso: CatalogUse): string => (isProcessUse(uso)
    ? P.usoProceso(nombreProceso(uso.slug), delProceso(uso) ? P.elProceso : uso.element, relacion(uso.relation))
    : P.usoObjeto(
      // #967: a KPI is named with its type: its name alone reads like anything a role may own.
      uso.object.startsWith('kpi/') ? `${P.tipo.kpi} ${nombreObjeto(uso.object)}` : nombreObjeto(uso.object), campoDe(uso.field)));
  /** A use in a process opens it on the canvas (the panel closes); one in an object shows that object. */
  const irA = (uso: CatalogUse): void => {
    if (!isProcessUse(uso)) { elegir(uso.object); return; }
    void cerrar().then((cerrado) => {
      if (!cerrado) return;
      if (delProceso(uso)) onIr(uso, true);
      else onIr(uso);
    });
  };
  /** RM-03 § 4.6: the translated token, or the text the file holds. */
  const etiquetaDe = (campo: 'kind' | 'method' | 'frequency', token: string): string => {
    const etiquetas: Readonly<Record<string, string>> = P.opciones[campo];
    return Object.hasOwn(etiquetas, token) ? etiquetas[token]! : token;
  };
  // One map for every risk row, not a scan per row.
  const roles = new Map(objetos.filter((o) => o.type === 'role').map((o) => [o.id, o.name]));
  /** What a row says of a control (kind, frequency), a scale (its size) or a risk or a KPI (its owner); `''` for the rest. */
  const resumen = (objeto: CatalogObject): string => {
    if (objeto.type === 'control') {
      return (['kind', 'frequency'] as const).flatMap((campo) => { const v = objeto[campo]; return typeof v === 'string' ? [etiquetaDe(campo, v)] : []; }).join(' · ');
    }
    if (objeto.type === 'risk' || objeto.type === 'kpi') return typeof objeto['ownerRef'] === 'string' ? roles.get(objeto['ownerRef']) ?? '' : '';
    const { likelihoodLevels: probabilidad, impactLevels: impacto } = objeto;
    return objeto.type === 'risk-scale' && Array.isArray(probabilidad) && Array.isArray(impacto) ? `${probabilidad.length} × ${impacto.length}` : '';
  };
  const conteo = (objeto: CatalogObject): string => {
    const usos = usesOf(indice, objeto);
    return usos === 'pending' ? P.pendiente : usos === 'unavailable' ? P.noDisponible : P.usos(usos.length);
  };

  function crear(e: React.FormEvent): void {
    e.preventDefault();
    const nombre = nuevoNombre.trim();
    if (nombre === '') return;
    void catalogo.crear(nuevoTipo, nombre).then((objeto) => {
      if (objeto === null) return;
      setNuevoNombre('');
      elegir(catalogKey(objeto));
    });
  }

  /** Shows `clave` in the details, leaving a refusal or an adoption review that was there. */
  function elegir(clave: string | null): void {
    setSeleccion(clave);
    setAviso(null);
    setPedido(null);
    setAdopcion(null);
  }

  /** #1045: the object of the delete being asked about is not in the project any more. */
  function perdido(nombre: string): void {
    elegir(null);
    setAviso({ texto: S.app.confirmarPerdido(nombre), clave: '', espera: false });
    buscador.current?.focus();
  }
  useEffect(() => {
    if (pedido !== null && elegido === undefined && !borrando.current) perdido(pedido.dice.name);
  }, [pedido, elegido]); // eslint-disable-line react-hooks/exhaustive-deps

  /** #675: deletes `objeto`; what the delete takes with it is asked first. `como` answers what is on screen. */
  function borrar(objeto: CatalogObject, como?: DeleteChoice, dicho?: string | null): void {
    // #1238: the versions are read first, and it is called again with what to say of them.
    if (dicho === undefined && enVersiones.holds(objeto, como)) return;
    const dice = como === undefined ? undefined : pedido?.dice;
    borrando.current = true;
    void eliminar(objeto, dice !== undefined && dice.measurements > 0 ? { ...como, deleteMeasurements: true } : como, dice).then((hecho) => {
      borrando.current = false;
      if (hecho === null) return;
      if (hecho === 'deleted') {
        elegir(null);
        if (dicho) setAviso({ texto: dicho, clave: '', espera: false });
        buscador.current?.focus();
      } else if (hecho.state === 'gone') perdido(dice?.name ?? objeto.name);
      else setPedido({ dice: hecho.says, cambio: hecho.changed });
    });
  }

  const enVersiones = useObjectVersions({ source: versiones, selected: seleccion, question: pedido, objects: catalogo.objetos, run: borrar });

  /** #675: the adoption under review: what it will do, the references it resolves, confirm or cancel. */
  function revisionDeAdopcion(pedida: { readonly type: KnownCatalogType; readonly id: string }): React.JSX.Element {
    const lugares = adoptionPlaces(indice, pedida.type, pedida.id);
    const titulo = P.adoptarTitulo(pedida.id, nombreTipo(pedida.type));
    const confirmar = (): void => {
      void catalogo.adoptar(pedida.type, pedida.id).then((objeto) => { if (objeto !== null) elegir(catalogKey(objeto)); });
    };
    return (
      <section ref={revision} className="catalogo-detalle campos catalogo-adopcion" aria-label={titulo}>
        <h3>{titulo}</h3>
        <p className="catalogo-nota">{adoptionRewrites(objetos, pedida.id) ? P.adoptarReescribe(pedida.id) : P.adoptarConserva(pedida.id)}</p>
        <div className="campo">
          <span id={`${base}-lugares`}>{P.adoptarLugares}</span>
          {lugares === 'pending' && <output role="status">{P.pendiente}</output>}
          {lugares === 'unavailable' && <output role="status">{P.noDisponibleTexto}</output>}
          {typeof lugares !== 'string' && (lugares.length === 0
            ? <output>{P.adoptarSinLugares}</output>
            : <ul className="catalogo-usos" aria-labelledby={`${base}-lugares`}>
              {lugares.map((uso, i) => (
                <li key={i}><button type="button" className="catalogo-uso" title={P.irAUso(textoUso(uso))} onClick={() => irA(uso)}>{textoUso(uso)}</button></li>
              ))}
            </ul>)}
        </div>
        <div className="acciones">
          {/* Not before the references are read: what is confirmed is the list above. */}
          <button type="button" className="boton primario" disabled={typeof lugares === 'string'} onClick={confirmar}>{P.adoptarConfirmar}</button>
          <button type="button" className="boton" onClick={() => { setAdopcion(null); buscador.current?.focus(); }}>{S.app.cancelar}</button>
        </div>
      </section>
    );
  }

  function detalle(objeto: CatalogObject): React.JSX.Element {
    const editable = isPanelType(objeto.type) && isEditableCatalogObject(objeto);
    const cambiar = (campos: CatalogFields): void => { if (!cerrando.current) void actualizar(objeto, campos); };
    const fijarAtributos = (lista: readonly CatalogAttribute[]): void => cambiar({ attributes: lista.length > 0 ? lista : null });
    const sinNombre = (t: string): string | null => (t.trim() === '' ? P.nombreVacio : null);
    const urlInvalida = (t: string): string | null => (t.trim() === '' || ES_URL.test(t.trim()) ? null : P.urlInvalida);
    // A unit is not its own parent, nor the child of a unit under it: no cycles (RM-01 § 2.2).
    const debajo = objeto.type === 'unit' ? unitDescendants(objetos, objeto.id) : new Set<string>();
    /** The row that held the focus is gone, or its button disabled: the focus goes to the new-attribute field. */
    const fijarAtributosYEnfocar = (lista: readonly CatalogAttribute[]): void => { fijarAtributos(lista); atributoNuevo.current?.focus(); };
    const atributos: readonly CatalogAttribute[] = objeto.attributes ?? [];
    const texto = (campo: string): string | undefined => {
      const valor = objeto[campo];
      return typeof valor === 'string' ? valor : undefined;
    };
    // #675: a value that cannot be an id is reviewed here: the panel is already open.
    const catalogoDetalle: CatalogoPanel = { ...catalogo, completo: objetos, revisarAdopcion: (type, id) => { elegir(null); setAdopcion({ type, id }); } };
    /** The ids a list field stores; a read-only object may hold anything, and shows no picker. */
    const ids = (campo: 'roleRefs' | 'positionRefs' | 'evidenceRefs' | 'controlRefs'): readonly string[] => (objeto[campo] ?? []) as readonly string[];
    const lista = (campo: 'roleRefs' | 'positionRefs' | 'evidenceRefs' | 'controlRefs', tipo: KnownCatalogType): React.JSX.Element => (
      // A control stored twice is one control of the risk (RM-03 § 8.2): shown once, and kept as stored until the list changes.
      <ListaCatalogo campo={P.campos[campo]} tipo={tipo} ids={campo === 'controlRefs' ? [...new Set(ids(campo))] : ids(campo)} catalogo={catalogoDetalle} onCambiar={(valor) => cambiar({ [campo]: valor })} />
    );
    const responsables = objeto.type === 'role' ? roleHolders(objetos, objeto.id) : null;
    const quienes = responsables === null ? [] : [...responsables.positions, ...responsables.persons];
    const referencia = (campo: 'unitRef' | 'parentRef' | 'ownerRef', tipo: KnownCatalogType): React.JSX.Element => (
      <label className="campo">
        <span>{P.campos[campo]}</span>
        <SelectorCatalogo
          campo={P.campos[campo]}
          tipo={tipo}
          valor={texto(campo)}
          catalogo={{ ...catalogoDetalle, // The current value stays, so a cycle already in the file shows its parent by name.
          objetos: objetos.filter((o) => o !== objeto && (o.id === texto(campo) || !(campo === 'parentRef' && o.type === 'unit' && debajo.has(o.id)))) }}
          onElegir={(id) => cambiar({ [campo]: id === '' ? null : id })}
        />
      </label>
    );
    /** RM-03 § 4.6: a fixed token shown translated; «—» removes the field. */
    const opciones = (campo: 'kind' | 'method' | 'frequency'): React.JSX.Element => (
      <label className="campo">
        <span>{P.campos[campo]}</span>
        <select value={texto(campo) ?? ''} onChange={(e) => cambiar({ [campo]: e.target.value === '' ? null : e.target.value })}>
          <option value="">—</option>
          {Object.entries(P.opciones[campo]).map(([token, etiqueta]) => <option key={token} value={token}>{etiqueta}</option>)}
        </select>
      </label>
    );
    /** A read-only control or risk (RM-03 § 2.6): what the file holds, as text. */
    const soloTexto = (campo: 'ownerRef' | 'kind' | 'method' | 'frequency' | 'key' | 'evidenceRefs' | 'controlRefs'): React.JSX.Element | null => {
      const valor = objeto[campo];
      if (valor === undefined) return null;
      // One map for the whole list, not a scan per id.
      const nombres = new Map(objetos.map((o) => [catalogKey(o), o.name]));
      const nombre = (tipo: string, id: unknown): string => (typeof id === 'string' ? nombres.get(catalogKey({ type: tipo, id })) ?? S.catalogo.noEnCatalogo(id) : JSON.stringify(id));
      const escrito = campo === 'ownerRef' ? nombre('role', valor)
        : campo === 'evidenceRefs' && Array.isArray(valor) ? valor.map((id) => nombre('document', id)).join(', ')
          : campo === 'controlRefs' && Array.isArray(valor) ? [...new Set(valor)].map((id) => nombre('control', id)).join(', ')
            : campo === 'key' && typeof valor === 'boolean' ? (valor ? P.si : P.no)
              : (campo === 'kind' || campo === 'method' || campo === 'frequency') && typeof valor === 'string' ? etiquetaDe(campo, valor)
              : JSON.stringify(valor);
      return <div className="campo"><span>{P.campos[campo]}</span><output>{escrito}</output></div>;
    };
    /** #1014 (RM-06 § 3): the box writes `true` or removes the key; what it cannot show, it says. */
    const casillaExterna = (unidad: CatalogObject): React.JSX.Element => {
      const valor = unidad['external'];
      const heredada = valor === true ? undefined : marca(unidad);
      const invalida = valor !== undefined && typeof valor !== 'boolean';
      return (
        <div className="campo">
          <label className="catalogo-casilla">
            <input
              type="checkbox"
              checked={valor === true}
              aria-describedby={[heredada === undefined ? '' : `${base}-heredada`, invalida ? `${base}-invalida` : ''].join(' ').trim() || undefined}
              onChange={(e) => cambiar({ external: e.target.checked })}
            />
            <span>{S.externas.casilla}</span>
          </label>
          {heredada !== undefined && <small className="marca-externa" id={`${base}-heredada`}>{heredada}</small>}
          {invalida && <small className="catalogo-aviso" id={`${base}-invalida`}>{S.externas.invalida}</small>}
        </div>
      );
    };
    const url = texto('url') ?? '';
    const usos = usesOf(indice, objeto);
    /** #967: the scenarios of the processes that link the KPI, by entry name. */
    const escenarios = (): string[] => {
      if (typeof usos === 'string' || documento === undefined) return [];
      const enlazados = new Set(usos.filter(isProcessUse).map((uso) => uso.slug));
      return [...new Set(processesOf(documento).filter((p) => enlazados.has(p.slug)).flatMap((p) => Object.keys(p.scenarios)))].sort();
    };
    /** #967: its measurements, which go with it when it is deleted. */
    const dice = pedido !== null && catalogKey(pedido.dice) === catalogKey(objeto) ? pedido.dice : null;
    const enMapas = onMapa === undefined ? [] : indiceDeMapas?.get(catalogKey(objeto)) ?? [];
    const nodosEnUso = dice === null ? [] : nombresDeNodos(dice.uses.filter((u): u is MapUse => 'map' in u));
    /** One made from the picker is not in `objetos` yet when it is chosen. */
    let creado: CatalogObject | null = null;
    const ciclo = objeto.type === 'product' && dice?.replacement != null ? cicloAlReemplazar(objetos, objeto.id, dice.replacement.id) : null;
    // RM-10 § 5.3: for evidence its text, which says how many records name it; else the two numbers.
    const calidad = dice === null ? null : (dice.evidence === null ? qualityNumberLines(dice.quality, locale) : [evidenceWarning(dice.evidence, locale)])
      .map((linea) => <p key={linea} className="catalogo-aviso" role="alert">{linea}</p>);
    /** A double click on «Delete» must not land on what answers a question it did not read. */
    const sinPrisa = pedido?.cambio === true || (calidad?.length ?? 0) > 0 ? sinDobleClic : undefined;
    const reemplazar = (id: string): void => {
      const con = objetos.find((o) => o.type === objeto.type && o.id === id) ?? creado;
      setPedido((p) => p && { ...p, dice: { ...p.dice, replacement: id === '' || con === null ? null : { id, name: con.name } } });
    };
    return (
      <section
        className="catalogo-detalle campos"
        aria-label={P.detalle(objeto.name)}
        key={catalogKey(objeto)}
        // #1044: an edit after the warning is warned about again, and a draft cleared by hand (a date
        // segment emptied fires no change) takes the warning with it.
        onChange={soltarEspera}
        onKeyUp={() => { if ((borrador.current?.() ?? null) === null) soltarEspera(); }}
        onBlur={() => { if ((borrador.current?.() ?? null) === null) soltarEspera(); }}
      >
        {!editable && <p className="catalogo-nota">{!isKnownCatalogType(objeto.type) ? P.soloLectura(objeto.type) : isEditableCatalogObject(objeto) ? P.sinFormulario : P.soloLecturaCampo(objeto.type, objeto.id)}</p>}
        <label className="campo">
          <span>{P.nombre}</span>
          {editable
            ? <CampoTexto
              etiqueta={P.nombre}
              valor={objeto.name}
              invalido={sinNombre}
              aviso={(t) => (repeatsName(objetos, objeto.type, t, objeto.id) ? P.nombreRepetido(nombreTipo(objeto.type)) : null)}
              descartar={cerrando}
              onConfirmar={(t) => cambiar({ name: t })}
            />
            : <output>{objeto.name}</output>}
        </label>
        {(() => {
          const ficha = onFicha !== undefined && OBJECT_CARD_TYPES.has(objeto.type) ? onFicha : null;
          const impacto = onImpacto !== undefined && sinInforme && isKnownCatalogType(objeto.type) && objeto.type !== 'person' && objeto.type !== 'position' ? onImpacto : null;
          return (ficha !== null || impacto !== null) && <div className="acciones">
            {ficha !== null && <button type="button" className="boton" onClick={() => ficha(objeto)}>{S.fichaObjeto.abrir}</button>}
            {impacto !== null && <button type="button" className="boton" onClick={() => impacto(objeto)}>{S.impacto.abrir}</button>}
          </div>;
        })()}
        {onValoresKpi !== undefined && objeto.type === 'kpi' && (
          <div className="acciones"><button type="button" className="boton" onClick={() => onValoresKpi(objeto.id)}>{S.detalleKpi.abrir}</button></div>
        )}
        {objeto.type === 'person' && <p className="catalogo-nota">{P.datosPersonales}</p>}
        <div className="campo"><span>{P.id}</span><output className="mono">{objeto.id}</output></div>
        <div className="campo"><span>{P.tipoCampo}</span><output>{nombreTipo(objeto.type)}</output></div>
        <label className="campo">
          <span>{P.descripcion}</span>
          {editable
            ? <CampoTexto etiqueta={P.descripcion} valor={objeto.description ?? ''} multilinea descartar={cerrando} onConfirmar={(t) => cambiar({ description: t === '' ? null : t })} />
            : <output>{objeto.description ?? ''}</output>}
        </label>
        {objeto.type === 'role' && referencia('unitRef', 'unit')}
        {objeto.type === 'unit' && referencia('parentRef', 'unit')}
        {objeto.type === 'unit' && editable && casillaExterna(objeto)}
        {editable && objeto.type === 'position' && <>
          {referencia('unitRef', 'unit')}
          {lista('roleRefs', 'role')}
          <label className="campo catalogo-casilla">
            <input type="checkbox" checked={objeto['head'] === true} onChange={(e) => cambiar({ head: e.target.checked ? true : null })} />
            <span>{P.campos.head}</span>
          </label>
        </>}
        {editable && objeto.type === 'person' && lista('positionRefs', 'position')}
        {objeto.type === 'control' && (editable ? <>
          {referencia('ownerRef', 'role')}
          {opciones('kind')}
          {opciones('method')}
          {opciones('frequency')}
          <label className="campo catalogo-casilla">
            <input type="checkbox" checked={objeto['key'] === true} onChange={(e) => cambiar({ key: e.target.checked ? true : null })} />
            <span>{P.campos.key}</span>
          </label>
          {lista('evidenceRefs', 'document')}
        </> : <>
          {(['ownerRef', 'kind', 'method', 'frequency', 'key', 'evidenceRefs'] as const).map((campo) => <Fragment key={campo}>{soloTexto(campo)}</Fragment>)}
        </>)}
        {objeto.type === 'risk' && <>
          {editable
            ? <>{referencia('ownerRef', 'role')}{lista('controlRefs', 'control')}</>
            : <>{soloTexto('ownerRef')}{soloTexto('controlRefs')}</>}
          <p className="catalogo-nota">{P.controlesNota}</p>
          {evaluar !== undefined && <EvaluacionRiesgo
            riesgo={objeto}
            objetos={objetos}
            editable={editable}
            descartar={cerrando}
            salida={salida(objeto)}
            onEvaluar={(peticion) => (cerrando.current ? Promise.resolve(null) : escritura(objeto, evaluar(objeto, peticion)))}
          />}
        </>}
        {objeto.type === 'kpi' && <KpiFields
          kpi={objeto}
          editable={editable}
          catalogo={catalogoDetalle}
          escenarios={escenarios()}
          otraUnidad={documento === undefined ? 0 : measurementsInOtherUnit(documento, objeto.id)}
          descartar={cerrando}
          onCambiar={cambiar}
        />}
        {objeto.type === 'product' && <ProductFields producto={objeto} editable={editable} catalogo={catalogoDetalle} onCambiar={cambiar} />}
        {objeto.type === 'data-entity' && <DataEntityFields entidad={objeto} editable={editable} catalogo={catalogoDetalle} descartar={cerrando} salida={salida(objeto)} onCambiar={cambiar} />}
        {objeto.type === 'risk-scale' && (
          <EditorEscala
            escala={objeto}
            editable={editable}
            riesgos={objetos.filter((o) => o.type === 'risk' && o.scaleRef === objeto.id)}
            descartar={cerrando}
            salida={salida(objeto)}
            onCambiar={(campos, enUsoPor) => (cerrando.current ? Promise.resolve(null) : escritura(objeto, actualizar(objeto, campos, enUsoPor)))}
            onElegirRiesgo={(clave) => { elegir(clave); buscador.current?.focus(); }}
          />
        )}
        {(objeto.type === 'system' || objeto.type === 'document') && <>
          {referencia('ownerRef', 'role')}
          <label className="campo">
            <span>{P.campos.url}</span>
            <CampoTexto
              etiqueta={P.campos.url}
              valor={url}
              invalido={urlInvalida}
              descartar={cerrando}
              onConfirmar={(t) => cambiar({ url: t.trim() === '' ? null : t.trim() })}
            />
          </label>
          {/* Shown as a link and never fetched (RM-01 § 2.2); the desktop app opens it in the browser. */}
          {ES_URL.test(url) && <a className="catalogo-enlace" href={url} target="_blank" rel="noopener noreferrer">{P.abrirEnlace}</a>}
        </>}
        {objeto.type === 'system' && <SystemDependencies sistema={objeto} catalogo={catalogoDetalle} onCambiar={(ids) => cambiar({ dependsOnRefs: ids })} />}
        {editable && objeto.type === 'role' && catalogo.conCatalogo && documento !== undefined && (
          <EnlacesPool documento={documento} role={objeto} onCambiar={(poolLinks) => (cerrando.current ? Promise.resolve(null) : actualizar(objeto, { poolLinks }))} />
        )}
        <div className="campo">
          <span>{P.atributos}</span>
          {atributos.length === 0 && <output className="catalogo-vacio">{P.sinAtributos}</output>}
          {atributos.map((atributo, i) => (editable
            // Free text pairs, in order (RM-01 § 2.1): the position is the only identity a pair has.
            ? <div className="catalogo-atributo" key={i}>
              <CampoTexto etiqueta={P.atributoNombre(i + 1)} valor={atributo.name} invalido={sinNombre} descartar={cerrando} onConfirmar={(t) => fijarAtributos(atributos.map((a, j) => (j === i ? { ...a, name: t.trim() } : a)))} />
              <CampoTexto etiqueta={P.atributoValor(i + 1)} valor={atributo.value} descartar={cerrando} onConfirmar={(t) => fijarAtributos(atributos.map((a, j) => (j === i ? { ...a, value: t } : a)))} />
              <button type="button" className="boton" aria-label={P.atributoQuitar(i + 1)} title={P.atributoQuitar(i + 1)} onClick={() => fijarAtributosYEnfocar(atributos.filter((_, j) => j !== i))}>
                <span aria-hidden="true">×</span>
              </button>
            </div>
            : <output className="catalogo-atributo" key={i}><span>{atributo.name}</span><span>{atributo.value}</span></output>))}
          {editable && <div className="catalogo-atributo">
            <input ref={atributoNuevo} type="text" aria-label={P.atributoNuevoNombre} placeholder={P.atributoNuevoNombre} value={atributoNombre} onChange={(e) => setAtributoNombre(e.target.value)} />
            <input type="text" aria-label={P.atributoNuevoValor} placeholder={P.atributoNuevoValor} value={atributoValor} onChange={(e) => setAtributoValor(e.target.value)} />
            <button
              type="button"
              className="boton"
              disabled={atributoNombre.trim() === ''}
              onClick={() => {
                // The button disables itself with the name emptied: the focus moves on to the next pair.
                fijarAtributosYEnfocar([...atributos, { name: atributoNombre.trim(), value: atributoValor }]);
                setAtributoNombre(''); setAtributoValor('');
              }}
            >
              {P.atributoAnadir}
            </button>
          </div>}
        </div>
        <div className="campo">
          <span id={`${base}-usos`}>{P.dondeSeUsa}</span>
          {usos === 'pending' && <output role="status">{P.pendiente}</output>}
          {usos === 'unavailable' && <output role="status">{P.noDisponibleTexto}</output>}
          {typeof usos !== 'string' && <>
            <output>{usos.length === 0 ? P.sinUsos : P.usos(usos.length)}</output>
            {usos.length > 0 && <ul className="catalogo-usos" aria-labelledby={`${base}-usos`}>
              {usos.map((uso, i) => (
                <li key={i}><button type="button" className="catalogo-uso" title={P.irAUso(textoUso(uso))} onClick={() => irA(uso)}>{textoUso(uso)}</button></li>
              ))}
            </ul>}
          </>}
        </div>
        {enMapas.length > 0 && <div className="campo">
          <span id={`${base}-mapas`}>{S.arbolProcesos.enMapas}</span>
          <ul className="catalogo-usos" aria-labelledby={`${base}-mapas`}>
            {nombresDeNodos(enMapas).map((texto, i) => <li key={i}>{nodo(enMapas[i]!, texto)}</li>)}
          </ul>
        </div>}
        {responsables !== null && <div className="campo">
          <span id={`${base}-responsables`}>{P.responsables}</span>
          {quienes.length === 0
            ? <output>{P.sinResponsables}</output>
            : <ul className="catalogo-usos" aria-labelledby={`${base}-responsables`}>
              {quienes.map((quien) => (
                <li key={catalogKey(quien)}><button type="button" className="catalogo-uso" onClick={() => { elegir(catalogKey(quien)); setAtributoNombre(''); setAtributoValor(''); buscador.current?.focus(); }}>{quien.name}</button></li>
              ))}
            </ul>}
        </div>}
        {editable && <div className="acciones">
          <button type="button" className="boton" aria-label={P.borrarDe(objeto.name)} onClick={() => borrar(objeto)}>{P.borrar}</button>
        </div>}
        {editable && enVersiones.view(objeto, dice !== null)}
        {editable && isPanelType(objeto.type) && dice !== null && dice.uses.length > 0 && dice.unreadable === null && (
          // The refusal (RM-01 § 3.4): why, where it is used, and the two ways out. No forced delete.
          <div ref={rechazo} className="campo catalogo-en-uso" role="group" aria-label={P.enUsoGrupo(dice.name)} tabIndex={-1} onClickCapture={sinPrisa}>
            {pedido?.cambio === true && <p className="catalogo-aviso" role="alert">{S.app.confirmarCambio}</p>}
            <p className="catalogo-aviso" role="alert">{P.enUso(dice.name, dice.uses.length)}</p>
            {objeto.type === 'risk-scale' && <p className="catalogo-aviso">{P.escala.quitarBorraEvaluaciones}</p>}
            {dice.measurements > 0 && <p className="catalogo-aviso">{S.kpi.seBorranConElla(dice.measurements)}</p>}
            {calidad}
            <ul className="catalogo-usos" aria-label={P.enUsoLista}>
              {dice.uses.map((uso, i) => ('map' in uso
                // The map uses come after the others (RM-07 § 10.3).
                ? <li key={i}>{nodo(uso, nodosEnUso[i - (dice.uses.length - nodosEnUso.length)]!)}</li>
                : <li key={i}><button type="button" className="catalogo-uso" title={P.irAUso(textoUso(uso))} onClick={() => irA(uso)}>{textoUso(uso)}</button></li>
              ))}
            </ul>
            <label className="campo">
              <span>{P.reemplazarPor}</span>
              <SelectorCatalogo
                campo={P.reemplazarPor}
                tipo={objeto.type}
                valor={dice.replacement?.id}
                catalogo={{ ...catalogo, completo: objetos, crear: async (tipo, nombre) => (creado = await catalogo.crear(tipo, nombre)), objetos: objetos.filter((o) => o !== objeto && !debajo.has(o.id)) }}
                onElegir={reemplazar}
              />
            </label>
            {ciclo !== null && <p className="catalogo-aviso" role="alert">{P.cicloComponente(`product/${dice.replacement!.id}`, `product/${ciclo}`)}</p>}
            <div className="acciones">
              <button type="button" className="boton" disabled={dice.replacement === null || ciclo !== null} onClick={() => borrar(objeto, { replaceWith: dice.replacement!.id })}>{P.reemplazarYBorrar}</button>
              <button type="button" className="boton" onClick={() => borrar(objeto, { removeReferences: true })}>{P.quitarYBorrar}</button>
              <button type="button" className="boton" onClick={() => setPedido(null)}>{S.app.cancelar}</button>
            </div>
          </div>
        )}
        {editable && dice !== null && (dice.uses.length === 0 || dice.unreadable !== null) && (
          // RM-05 § 10.4: the measurements go with the KPI only after their number is said. With none, it
          // is here because something else changed (#1045).
          <div ref={rechazo} className="campo catalogo-en-uso" role="group" aria-label={P.borrarDe(dice.name)} tabIndex={-1} onClickCapture={sinPrisa}>
            {pedido?.cambio === true && <p className="catalogo-aviso" role="alert">{S.app.confirmarCambio}</p>}
            {(dice.unreadable !== null || dice.measurements > 0) && <p className="catalogo-aviso" role="alert">{dice.unreadable === null ? S.kpi.confirmarBorrado(dice.name, dice.measurements) : (dice.repaired ? S.kpi.sinCargar : S.kpi.ilegible)(dice.name, dice.unreadable)}</p>}
            {calidad}
            <div className="acciones">
              {dice.unreadable === null && <button type="button" className="boton" onClick={() => borrar(objeto, {})}>{dice.measurements > 0 ? S.kpi.borrarConMediciones : <span className="nombre-recortado">{P.borrarDe(dice.name)}</span>}</button>}
              <button type="button" className="boton" onClick={() => { setPedido(null); buscador.current?.focus(); }}>{S.app.cancelar}</button>
            </div>
          </div>
        )}
      </section>
    );
  }

  /** #1014: the mark of a unit or a role outside the organization. */
  const marca = (objeto: CatalogObject): string | undefined => externalText(S.externas, objetos, objeto.type, objeto.id);

  /** An object of the list: selecting it shows its details. */
  const botonObjeto = (objeto: CatalogObject, extra?: React.ReactNode, nota?: string): React.JSX.Element => (
    <button
      type="button"
      className="catalogo-objeto"
      aria-describedby={nota}
      aria-current={catalogKey(objeto) === seleccion ? 'true' : undefined}
      onClick={() => { elegir(catalogKey(objeto)); setAtributoNombre(''); setAtributoValor(''); }}
    >
      {marca(objeto) === undefined ? <span className="nombre">{objeto.name}</span> : (
        <span className="con-marca"><span className="nombre">{objeto.name}</span>{' '}<span className="marca-externa">{marca(objeto)}</span></span>
      )}
      {extra}
      {resumen(objeto) !== '' && <span className="resumen">{resumen(objeto)}</span>}
      <span className="conteo">{conteo(objeto)}</span>
    </button>
  );

  const sinResolver = typeof indice === 'string' ? indice : indice.unresolved;
  return (
    <dialog
      ref={dialogo}
      className="catalogo"
      aria-labelledby={`${base}-titulo`}
      // The browser's own Esc. A picker with its list open keeps Esc for itself (`SelectorCatalogo`).
      onCancel={(e) => { e.preventDefault(); void cerrar(); }}
      // A held key is one press, not «close again», and so is a double click.
      onKeyDown={(e) => {
        if (e.key === 'Escape') { e.preventDefault(); if (!e.repeat) void cerrar(); }
        else if (e.key === 'Enter' && e.repeat && e.target instanceof HTMLButtonElement) e.preventDefault();
      }}
      onClickCapture={(e) => { if (e.detail > 1 && aviso?.espera === true) e.stopPropagation(); }}
    >
      <header className="catalogo-encabezado">
        <h2 id={`${base}-titulo`}>{P.titulo}</h2>
        <input
          ref={buscador}
          type="search"
          aria-label={P.buscar}
          placeholder={P.pistaBuscar}
          value={consulta}
          onChange={(e) => setConsulta(e.target.value)}
        />
        {/* One level: the button disables itself, so the focus goes to the search field instead of nowhere. */}
        <button type="button" className="boton" disabled={!puedeDeshacer} onClick={() => { onDeshacer(); buscador.current?.focus(); }}>{S.catalogo.deshacer}</button>
        {/* A press here must not take the focus from a field first: that would write its draft before the panel closes. */}
        <button type="button" className="boton" onMouseDown={(e) => e.preventDefault()} onClick={() => void cerrar(true)}>{P.cerrar}</button>
      </header>
      {typeof error === 'string' && error !== '' && <p className="catalogo-error" role="alert">{error}</p>}
      {/* Always in the page, so that a message set later is announced. */}
      <p className="catalogo-borrador" role="status">{aviso?.texto}</p>
      <div className="catalogo-cuerpo">
        <nav className="catalogo-lista" aria-label={P.objetos}>
          <form className="catalogo-nuevo" aria-label={P.nuevo} onSubmit={crear}>
            <select aria-label={P.nuevoTipo} value={nuevoTipo} onChange={(e) => setNuevoTipo(e.target.value as PanelType)}>
              {PANEL_TYPES.map((tipo) => <option key={tipo} value={tipo}>{P.tipo[tipo]}</option>)}
            </select>
            <input
              type="text"
              aria-label={P.nuevoNombre}
              aria-describedby={[nuevoTipo === 'person' ? `${base}-personales` : '', repeatsName(objetos, nuevoTipo, nuevoNombre) ? `${base}-repetido` : ''].join(' ').trim() || undefined}
              placeholder={P.nuevoNombre}
              value={nuevoNombre}
              onChange={(e) => setNuevoNombre(e.target.value)}
            />
            <button type="submit" className="boton" disabled={nuevoNombre.trim() === ''}>{P.crear}</button>
            {repeatsName(objetos, nuevoTipo, nuevoNombre) && <small className="catalogo-aviso" id={`${base}-repetido`} role="status">{P.nombreRepetido(P.tipo[nuevoTipo])}</small>}
            {nuevoTipo === 'person' && <small className="catalogo-nota" id={`${base}-personales`}>{P.datosPersonales}</small>}
          </form>
          {grupos.length === 0 && <p className="catalogo-vacio">{P.sinResultados}</p>}
          {grupos.map((grupo) => (
            <section key={grupo.type} aria-labelledby={`${base}-g-${grupo.type}`}>
              <h3 id={`${base}-g-${grupo.type}`}>{isKnownCatalogType(grupo.type) ? P.tipos[grupo.type] : grupo.type}</h3>
              {grupo.objects.length === 0
                ? <p className="catalogo-vacio">{P.vacio}</p>
                : grupo.type === 'unit' && consulta.trim() === ''
                  // #736: the units as a tree; a search falls back to the flat list.
                  ? <ul className="catalogo-arbol">
                    {unitRows(objetos).map(({ unit, level, roles, cycleWith }, i) => (
                      <li key={unit.id} aria-level={level} style={{ '--nivel': level - 1 } as React.CSSProperties}>
                        {botonObjeto(unit, <>
                          <span className="roles">{P.roles(roles)}</span>
                          {cycleWith !== undefined && <span className="ciclo">{P.ciclo}</span>}
                        </>, cycleWith !== undefined ? `${base}-ciclo-${i}` : undefined)}
                        {cycleWith !== undefined && <small className="catalogo-aviso" id={`${base}-ciclo-${i}`}>{P.cicloNota(unit.name, cycleWith.name)}</small>}
                      </li>
                    ))}
                  </ul>
                  : <ul>
                    {grupo.objects.map((objeto) => <li key={objeto.id}>{botonObjeto(objeto)}</li>)}
                  </ul>}
            </section>
          ))}
          {/* Only a repository with a catalog has anything to resolve against (RM-01 § 3.4). */}
          {catalogo.conCatalogo && <section aria-labelledby={`${base}-sin-resolver`}>
            <h3 id={`${base}-sin-resolver`}>{P.sinResolver}</h3>
            {sinResolver === 'pending' && <p className="catalogo-vacio" role="status">{P.pendiente}</p>}
            {sinResolver === 'unavailable' && <p className="catalogo-vacio" role="status">{P.noDisponibleTexto}</p>}
            {typeof sinResolver !== 'string' && (sinResolver.length === 0
              ? <p className="catalogo-vacio">{P.sinResolverNinguna}</p>
              : <ul className="catalogo-usos">
                {sinResolver.map((r, i) => {
                  const texto = P.sinResolverFila(r.id, nombreTipo(r.type), textoUso(r));
                  const tipo = r.type;
                  // #675: one «Adopt» per value, on its first reference; the review lists them all. None
                  // for one that says an unknown type (RM-06 § 5.4, RM-08 § 6).
                  const adoptable = (otra: typeof r): boolean => !('element' in otra && isUnknownTyped(otra.relation));
                  const primera = adoptable(r) && sinResolver.findIndex((otra) => adoptable(otra) && otra.type === tipo && otra.id === r.id) === i;
                  return <li key={i}>
                    <button type="button" className="catalogo-uso" title={P.irAUso(textoUso(r))} onClick={() => irA(r)}>{texto}</button>
                    {/* An adopted object has a name only, which a scale cannot be (RM-03 § 4.4). */}
                    {primera && isPanelType(tipo) && tipo !== 'risk-scale' && r.id.trim() !== '' && <button
                      type="button"
                      className="boton adoptar"
                      aria-label={P.adoptarFila(r.id, P.tipo[tipo])}
                      title={P.adoptarFila(r.id, P.tipo[tipo])}
                      onClick={() => { elegir(null); setAdopcion({ type: tipo, id: r.id }); }}
                    >
                      {S.catalogo.adoptar}
                    </button>}
                  </li>;
                })}
              </ul>)}
          </section>}
        </nav>
        {adopcion !== null ? revisionDeAdopcion(adopcion) : elegido !== undefined ? detalle(elegido) : <p className="catalogo-detalle catalogo-vacio">{P.elige}</p>}
      </div>
    </dialog>
  );
}
