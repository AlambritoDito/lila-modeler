/**
 * #1091: preferences, themes, density and language, out of `App.tsx` (step 1 of its split, design
 * 4.8). Two hooks and not one so that every effect runs where it ran: `usePreferencias` holds the
 * state and is called where `tema` was declared; `useAplicarPreferencias` holds the effects that
 * read, save and apply it, and is called where the first of them was.
 */
import { useEffect, useRef, useState } from 'react';
import type { Ajustes } from '../../desktop/src/bridge.js';
import { storageKey } from './channel';
import { PREFERENCIAS, setLocale, strings, type Preferencia } from './i18n';
import { DENSIDAD_IDS, type Densidad } from './ids';
import type { Modelador } from './Modeler';
import type { Ranuras } from './settings/Apariencia';
import { setStartupLocale } from './startup';
import { applyTheme, tokenToCssVar, type Theme } from './theme/applyTheme';
import { sistemaOscuro, temaPorDefecto, type TemaId } from './theme/temaPorDefecto';
import { esDelUsuario, saneaTemas, temaDe, type TemaGuardado } from './theme/temas';
import { TOKEN_NAMES } from './theme/tokens';
import { geometriaValida } from './VentanaFlotante';

/** #1099: what `espacio` may weigh, as in the desktop's `sessionState.ts`. */
const MAX_ESPACIO = 64 * 1024;
const cabe = (texto: string): boolean => new TextEncoder().encode(texto).length <= MAX_ESPACIO;

/** What going back to Classic writes (#1099). */
export const VUELTA: Ajustes = { interfaz: 'clasica', estudioArrancando: false };

/**
 * #1099: what a start draws, from what is stored and the address; `escribir` is stored first. With
 * anything but `estudio` stored it is Classic and nothing is written.
 */
export function arranqueDeInterfaz(guardadas: Ajustes, busqueda: string): { readonly estudio: boolean; readonly escribir?: Ajustes; readonly aviso?: boolean } {
  if (guardadas.interfaz !== 'estudio') return { estudio: false };
  // The way in that does not need Studio to work.
  if (new URLSearchParams(busqueda).get('interfaz') === 'clasica') return { estudio: false, escribir: VUELTA };
  // The last start did not get to its second frame.
  if (guardadas.estudioArrancando === true) return { estudio: false, escribir: VUELTA, aviso: true };
  return { estudio: true, escribir: { estudioArrancando: true } };
}

/** Temas integrados, servidos como JSON estáticos (`vite.config.ts`): editar y recargar cambia la UI. */
/** Sus ids son los mismos en todos los idiomas —lo garantiza `Strings`—; su rótulo, no. */
const temaIds = (): TemaId[] => Object.keys(strings().app.temas) as TemaId[];

/**
 * Preferencias de apariencia (LILA-113). Con puente van a `<userData>/estado.json`
 * (`readSettings`/`writeSettings`); sin él, a `localStorage`. Son excluyentes: el puente manda
 * cuando existe.
 *
 * Hasta ahora era `localStorage` en las dos modalidades, con el argumento de que `lila://` es un
 * esquema con origen propio y por tanto tiene su propio almacén. Sigue siendo verdad, pero el
 * almacén está dentro del perfil de Chromium de la app: no se ve desde fuera, no se copia a otra
 * máquina y desaparece si se limpian los datos del sitio. La ventana y los recientes ya viven en
 * `estado.json`; la apariencia es del mismo tipo de dato y estaba en otro sitio sin motivo.
 *
 * Leer es asíncrono porque en escritorio es una llamada IPC. Nunca rechaza: sin preferencias
 * legibles se arranca con las de fábrica, que es peor que recordar y mejor que no arrancar.
 */
export async function preferencias(): Promise<Ajustes> {
  const puente = window.lila;
  // `try`, no `.catch`: cubre también el puente que no trae `readSettings` —un preload viejo junto
  // a un renderer nuevo—. Si esto rechazara, el `then` del efecto que lo llama no lo recoge y
  // `tema` se quedaría en `undefined` para siempre, o sea sin lienzo (QA de #275).
  if (puente !== undefined) { try { return await puente.readSettings(); } catch { return {}; } }
  try {
    // #1099: only known values; `espacio` has its own `try`, like the other JSON below.
    const interfaz = localStorage.getItem(storageKey('interfaz'));
    const estudioArrancando = localStorage.getItem(storageKey('estudioArrancando')) === '1';
    let espacio: unknown = null;
    try {
      const texto = localStorage.getItem(storageKey('espacio'));
      if (texto !== null && cabe(texto)) espacio = JSON.parse(texto);
    } catch { /* only this one is lost */ }
    const tema = localStorage.getItem(storageKey('tema'));
    const densidad = localStorage.getItem(storageKey('densidad'));
    const idioma = localStorage.getItem(storageKey('idioma'));
    // Empty or blank is "never saved" (320 by default), not 0 clamped up to 300 (QA of #390).
    const panelAncho = Number(localStorage.getItem(storageKey('panelAncho'))?.trim() || NaN);
    // Left column widths (#406), same "blank is never saved" rule.
    const paletaAncho = Number(localStorage.getItem(storageKey('paletaAncho'))?.trim() || NaN);
    const railAncho = Number(localStorage.getItem(storageKey('railAncho'))?.trim() || NaN);
    // Height of the Simulate dock (#394), same rule.
    const dockAlto = Number(localStorage.getItem(storageKey('dockAlto'))?.trim() || NaN);
    // «Advanced» (#447): '1' or absent, like `lila.paleta`; anything else reads as off.
    const avanzado = localStorage.getItem(storageKey('avanzado')) === '1';
    // Los temas del usuario (LILA-114) van en su propia clave, y en escritorio en `ajustes.temas`:
    // es una lista, no un texto, así que aquí se guarda serializada. `saneaTemas` valida lo que
    // salga de cualquiera de los dos sitios, que son igual de ajenos.
    //
    // Su `try` es aparte del de las otras dos preferencias (QA de #277): `lila.temas` es lo único
    // que pasa por `JSON.parse`, y un valor corrupto ahí se llevaba por delante el tema elegido y
    // la densidad, que son texto y no pueden romperse.
    let temas: unknown = null;
    try { temas = JSON.parse(localStorage.getItem(storageKey('temas')) ?? 'null'); } catch { /* lista ilegible: se pierde solo ella */ }
    // Following the system scheme (#472): two flags stored as '1'/'0' and the two theme slots.
    const seguirSistema = localStorage.getItem(storageKey('seguirSistema'));
    const ranuraClara = localStorage.getItem(storageKey('temaClaro'));
    const ranuraOscura = localStorage.getItem(storageKey('temaOscuro'));
    const avisoSeguirSistema = localStorage.getItem(storageKey('avisoSeguirSistema'));
    // Geometry of the detached scenario window (design 2c): same reasoning, its own `try`.
    let ventana: unknown = null;
    try { ventana = JSON.parse(localStorage.getItem(storageKey('ventanaEscenario')) ?? 'null'); } catch { /* se pierde solo ella */ }
    // And of the detached Results window (#395).
    let ventanaResultados: unknown = null;
    try { ventanaResultados = JSON.parse(localStorage.getItem(storageKey('ventanaResultados')) ?? 'null'); } catch { /* only this one is lost */ }
    // Per-mode panel visibility (#412): its own `try` too; `sanearPaneles` checks the shape.
    let paneles: unknown = null;
    try { paneles = JSON.parse(localStorage.getItem(storageKey('paneles')) ?? 'null'); } catch { /* only this one is lost */ }
    return {
      ...(interfaz === 'clasica' || interfaz === 'estudio' ? { interfaz } : {}),
      ...(estudioArrancando ? { estudioArrancando } : {}),
      ...(espacio !== null && typeof espacio === 'object' && !Array.isArray(espacio) ? { espacio: espacio as NonNullable<Ajustes['espacio']> } : {}),
      ...(tema === null ? {} : { tema }),
      ...(densidad === null ? {} : { densidad }),
      ...(idioma === null ? {} : { idioma }),
      ...(Number.isFinite(panelAncho) ? { panelAncho } : {}),
      ...(Number.isFinite(paletaAncho) ? { paletaAncho } : {}),
      ...(Number.isFinite(railAncho) ? { railAncho } : {}),
      ...(Number.isFinite(dockAlto) ? { dockAlto } : {}),
      ...(avanzado ? { avanzado } : {}),
      ...(paneles === null ? {} : { paneles: paneles as NonNullable<Ajustes['paneles']> }),
      ...(temas === null ? {} : { temas: temas as readonly TemaGuardado[] }),
      ...(seguirSistema === null ? {} : { seguirSistema: seguirSistema !== '0' }),
      ...(ranuraClara === null ? {} : { temaClaro: ranuraClara }),
      ...(ranuraOscura === null ? {} : { temaOscuro: ranuraOscura }),
      ...(avisoSeguirSistema === null ? {} : { avisoSeguirSistema: avisoSeguirSistema === '1' }),
      ...(geometriaValida(ventana) ? { ventanaEscenario: ventana } : {}),
      ...(geometriaValida(ventanaResultados) ? { ventanaResultados } : {}),
    };
  } catch { return {}; }
}
/** Guarda solo lo que cambia; el puente fusiona con lo que ya hubiera (ver `bridge.ts`). */
export function recordar(ajustes: Ajustes): void | Promise<void> {
  const puente = window.lila;
  if (puente !== undefined) {
    // Que no se pueda escribir la preferencia no puede tumbar la app ni ensuciar la consola del
    // smoke: como mucho, la próxima vez arranca con el tema anterior. El `try` cubre el puente que
    // no trae `writeSettings` —si lanzara, lo haría dentro de un efecto y se llevaría el árbol—.
    // #1099: who has to know that it is on disk waits for what comes back.
    try { return puente.writeSettings(ajustes).catch(() => {}); } catch { /* puente sin el método */ }
    return;
  }
  try {
    if (ajustes.interfaz !== undefined) localStorage.setItem(storageKey('interfaz'), ajustes.interfaz);
    if (ajustes.estudioArrancando === true) localStorage.setItem(storageKey('estudioArrancando'), '1');
    else if (ajustes.estudioArrancando === false) localStorage.removeItem(storageKey('estudioArrancando'));
    if (ajustes.espacio !== undefined) {
      const texto = JSON.stringify(ajustes.espacio);
      if (cabe(texto)) localStorage.setItem(storageKey('espacio'), texto);
    }
    if (ajustes.tema !== undefined) localStorage.setItem(storageKey('tema'), ajustes.tema);
    if (ajustes.densidad !== undefined) localStorage.setItem(storageKey('densidad'), ajustes.densidad);
    if (ajustes.idioma !== undefined) localStorage.setItem(storageKey('idioma'), ajustes.idioma);
    if (ajustes.temas !== undefined) localStorage.setItem(storageKey('temas'), JSON.stringify(ajustes.temas));
    if (ajustes.seguirSistema !== undefined) localStorage.setItem(storageKey('seguirSistema'), ajustes.seguirSistema ? '1' : '0');
    if (ajustes.temaClaro !== undefined) localStorage.setItem(storageKey('temaClaro'), ajustes.temaClaro);
    if (ajustes.temaOscuro !== undefined) localStorage.setItem(storageKey('temaOscuro'), ajustes.temaOscuro);
    if (ajustes.avisoSeguirSistema !== undefined) localStorage.setItem(storageKey('avisoSeguirSistema'), ajustes.avisoSeguirSistema ? '1' : '0');
    if (ajustes.panelAncho !== undefined) localStorage.setItem(storageKey('panelAncho'), String(ajustes.panelAncho));
    if (ajustes.paletaAncho !== undefined) localStorage.setItem(storageKey('paletaAncho'), String(ajustes.paletaAncho));
    if (ajustes.railAncho !== undefined) localStorage.setItem(storageKey('railAncho'), String(ajustes.railAncho));
    if (ajustes.dockAlto !== undefined) localStorage.setItem(storageKey('dockAlto'), String(ajustes.dockAlto));
    if (ajustes.paneles !== undefined) localStorage.setItem(storageKey('paneles'), JSON.stringify(ajustes.paneles));
    if (ajustes.ventanaEscenario !== undefined) localStorage.setItem(storageKey('ventanaEscenario'), JSON.stringify(ajustes.ventanaEscenario));
    if (ajustes.ventanaResultados !== undefined) localStorage.setItem(storageKey('ventanaResultados'), JSON.stringify(ajustes.ventanaResultados));
    if (ajustes.avanzado === true) localStorage.setItem(storageKey('avanzado'), '1');
    else if (ajustes.avanzado === false) localStorage.removeItem(storageKey('avanzado'));
  } catch { /* sin almacenamiento (modo privado): no persiste, no rompe */ }
}
/** Each system scheme's Lila theme: the slots' defaults (#472). */
const RANURAS_DEFECTO: Ranuras = { claro: 'lila-light', oscuro: 'lila-dark' };
/**
 * The theme slots saved before (#472), or, when none was ever saved, the one-time migration of the
 * old single `tema`: nothing or a Lila theme gives the Lila defaults, any other theme goes into
 * both slots, so whoever had picked Akira sees no change until they pick a second theme. Both
 * slots are always written together (`guardarRanuras`), so this runs until the first write only.
 */
export function ranurasGuardadas(ajustes: Ajustes): Ranuras {
  const { tema } = ajustes;
  if (ajustes.temaClaro !== undefined || ajustes.temaOscuro !== undefined) {
    return { claro: ajustes.temaClaro ?? RANURAS_DEFECTO.claro, oscuro: ajustes.temaOscuro ?? RANURAS_DEFECTO.oscuro };
  }
  if (tema === undefined || tema === '' || tema === 'lila-light' || tema === 'lila-dark') return RANURAS_DEFECTO;
  return { claro: tema, oscuro: tema };
}
/** El valor guardado, si sigue siendo uno de los válidos; si no, el de fábrica. */
function valido<T extends string>(valor: string | undefined, validas: readonly T[], porDefecto: T): T {
  return validas.includes(valor as T) ? (valor as T) : porDefecto;
}
/**
 * Aplica el tema y borra las variables en línea que el anterior dejó puestas y este no trae. Sin
 * eso, `docs/THEMES.md` mentía: un tema parcial (legal, y lo que sale de «Importar») heredaba en
 * silencio los tokens del que estuviera puesto, así que el mismo archivo se veía distinto según lo
 * que hubiera antes. Se borra **después** de escribir, no antes, para no perder la otra garantía
 * de `applyTheme`: un tema malo lanza sin tocar nada y deja el anterior intacto.
 */
function aplicarTema(t: Theme): void {
  applyTheme(t);
  const raiz = document.documentElement;
  for (const token of TOKEN_NAMES) if (t.tokens[token] === undefined) raiz.style.removeProperty(tokenToCssVar(token));
}

async function cargarTema(id: TemaId): Promise<Theme> {
  const S = strings();
  const r = await fetch(`./${id}.json`);
  if (!r.ok) throw new Error(S.app.errorTemaHttp(r.status));
  return r.json() as Promise<Theme>;
}

/** The preference state; its one effect opens the prompt of the first automatic theme switch. */
export function usePreferencias() {
  // El lienzo no se monta hasta que el tema está resuelto: bpmn-js lee los colores de las
  // figuras de los tokens al montar (ver Modeler.tsx). `tema === undefined` es "todavía no se
  // sabe"; `null`, "no se pudo cargar, seguimos con los valores por defecto de tokens.css".
  // A partir de ahí ya no se remonta nunca: cambiar de tema es `modelador.repintar()`.
  const [tema, setTema] = useState<Theme | null | undefined>(undefined);
  const [avisoTema, setAvisoTema] = useState<string | null>(null);
  // Estos dos arrancan de fábrica y los pisa el primer efecto con lo que devuelva `preferencias()`:
  // en escritorio están en `userData` y leerlos es IPC, o sea asíncrono. Es el mismo instante en el
  // que `tema` deja de ser `undefined`, así que el lienzo nunca llega a ver el valor provisional.
  const [decoratedTheme, setDecoratedTheme] = useState<string | undefined>();
  const [temaId, setTemaId] = useState<string>(temaPorDefecto);
  /** Temas creados por el usuario en Ajustes → Apariencia (LILA-114). */
  const [temas, setTemas] = useState<readonly TemaGuardado[]>([]);
  /**
   * Follow the system's light/dark scheme (#472), on by default: the applied theme is the slot of
   * the current scheme, and `temaId` is only frozen as an explicit choice when this is off.
   * `ranurasRef` mirrors `ranuras` because deleting a user theme rewrites the slots and then selects
   * in the same tick, before React re-renders (same trick as `panelesRef`).
   */
  const [seguir, setSeguir] = useState(true);
  const [ranuras, setRanuras] = useState<Ranuras>(RANURAS_DEFECTO);
  const ranurasRef = useRef<Ranuras>(RANURAS_DEFECTO);
  /** The one-time prompt of the first automatic switch (#472): `anterior` is what «Turn off» restores. */
  const avisoVisto = useRef(false);
  const [avisoSistema, setAvisoSistema] = useState<{ anterior: string; oscuro: boolean } | null>(null);
  const avisoDialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (avisoSistema !== null && !avisoDialog.current?.open) avisoDialog.current?.showModal();
  }, [avisoSistema]);
  const [densidad, setDensidad] = useState<Densidad>('normal');
  /** Settings → General → «Advanced» (#447): show BPMN ids next to names. Off by default. */
  const [avanzado, setAvanzado] = useState(false);
  /**
   * Preferencia de idioma (LILA-210): `auto` sigue al sistema. Se guarda la preferencia y no el
   * idioma resuelto, y el idioma vivo lo lleva `i18n.ts` —de ahí `useLocale()`, que es lo que
   * pone al día lo que se pinta fuera de React y lo que va en la `key` de `TokenSim`—.
   */
  const [idioma, setIdioma] = useState<Preferencia>('auto');
  return {
    tema, setTema, avisoTema, setAvisoTema, decoratedTheme, setDecoratedTheme, temaId, setTemaId, temas, setTemas,
    seguir, setSeguir, ranuras, setRanuras, ranurasRef, avisoVisto, avisoSistema, setAvisoSistema, avisoDialog,
    densidad, setDensidad, avanzado, setAvanzado, idioma, setIdioma,
  };
}

/**
 * Reads the saved preferences at start, applies them and saves what the person changes. `alLeer`
 * gets what was read, for the layout that `App` keeps: it runs inside the start effect.
 */
export function useAplicarPreferencias(preferenciasDeInterfaz: ReturnType<typeof usePreferencias>, modelador: Modelador | null, alLeer: (guardadas: Ajustes) => void) {
  const {
    tema, setTema, setAvisoTema, setDecoratedTheme, temaId, setTemaId, temas, setTemas, seguir, setSeguir,
    setRanuras, ranurasRef, avisoVisto, setAvisoSistema, densidad, setDensidad, setAvanzado, setIdioma,
  } = preferenciasDeInterfaz;

  useEffect(() => {
    void preferencias().then(async (raw) => {
      const guardadas = raw && typeof raw === 'object' ? raw : {};
      const mios = saneaTemas(guardadas.temas);
      setTemas(mios);
      // Un tema del usuario que sigue en la lista vale como elección; si no, se cae al integrado
      // (o al Lila del esquema del sistema, sin guardarlo), igual que con un id de tema borrado.
      // #472: a slot that names a deleted or unknown theme falls back to that scheme's Lila theme.
      const r = ranurasGuardadas(guardadas);
      const enRanura = (v: string, defecto: TemaId): string => temaDe(v, mios)?.id ?? valido(v, temaIds(), defecto);
      ranurasRef.current = { claro: enRanura(r.claro, 'lila-light'), oscuro: enRanura(r.oscuro, 'lila-dark') };
      setRanuras(ranurasRef.current);
      const sigue = guardadas.seguirSistema !== false;
      setSeguir(sigue);
      avisoVisto.current = guardadas.avisoSeguirSistema === true;
      const id = sigue
        ? ranurasRef.current[sistemaOscuro() ? 'oscuro' : 'claro']
        : temaDe(guardadas.tema ?? '', mios)?.id ?? valido(guardadas.tema, temaIds(), temaPorDefecto());
      setTemaId(id);
      setDensidad(valido(guardadas.densidad, DENSIDAD_IDS, 'normal'));
      setAvanzado(guardadas.avanzado === true);
      alLeer(guardadas);
      // Un valor guardado que ya no vale —de una versión anterior, o de un `estado.json` tocado a
      // mano— cae en `auto`, que es arrancar en el idioma del sistema.
      const preferido = valido(guardadas.idioma, PREFERENCIAS, 'auto');
      setIdioma(preferido);
      setLocale(preferido);
      setStartupLocale(document.documentElement.lang);
      try {
        const t = temaDe(id, mios)?.tema ?? (await cargarTema(id as TemaId));
        aplicarTema(t);
        setDecoratedTheme(id === 'montana' ? id : undefined);
        setTema(t);
      } catch (e: unknown) {
        // Un tema roto no puede dejar la app en blanco: se avisa y se sigue con Eva-01, que
        // es lo que `tokens.css` trae por defecto.
        setAvisoTema(e instanceof Error ? e.message : String(e));
        setTema(null);
      }
    }).catch(() => {
      // Malformed preferences must not leave the initial canvas permanently unmounted.
      setTema(null);
    });
    // Solo al arrancar; los cambios posteriores pasan por `cambiarTema` y por el selector de densidad.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // `density` es un token del tema (`applyTheme` lo reescribe), así que la preferencia se
  // vuelve a aplicar encima cada vez que cambia el tema.
  useEffect(() => {
    document.documentElement.style.setProperty('--density', densidad);
    // `tema === undefined` es "las preferencias todavía no se han leído": guardar aquí antes de
    // eso escribiría el valor de fábrica encima del que hay en disco.
    if (tema !== undefined) recordar({ densidad });
  }, [densidad, tema]);

  /**
   * Único punto donde se aplica un tema: el integrado se pide por `fetch` y el del usuario sale de
   * `lista` (LILA-114), que se pasa a mano porque quien acaba de editarla todavía no la ve en el
   * estado de React. Applies without persisting anything — the system-scheme listener (#472) goes
   * through here too, and an automatic switch is not a choice. `alAplicar` runs only once applied,
   * and synchronously for a user theme (no `fetch`), which is what callers persist in.
   */
  async function aplicarTemaId(id: string, lista: readonly TemaGuardado[] = temas, alAplicar?: () => void): Promise<void> {
    const idAplicado = id === '' ? temaPorDefecto() : id;
    try {
      const t = esDelUsuario(idAplicado) ? temaDe(idAplicado, lista)?.tema : await cargarTema(idAplicado as TemaId);
      if (t === undefined) return;
      aplicarTema(t);
      setDecoratedTheme(idAplicado === 'montana' ? idAplicado : undefined);
      // El lienzo NO se remonta (LILA-113): `repintar` relee los tokens en el renderer vivo de
      // bpmn-js y redibuja las figuras, así que la pila de deshacer y la selección siguen ahí.
      modelador?.repintar();
      setTema(t);
      setAvisoTema(null);
      setTemaId(idAplicado);
      alAplicar?.();
    } catch (e: unknown) {
      setAvisoTema(e instanceof Error ? e.message : String(e));
    }
  }

  /** Saves both slots together (see `ranurasGuardadas`), only when one changed. */
  function guardarRanuras(nuevas: Ranuras): void {
    if (nuevas.claro === ranurasRef.current.claro && nuevas.oscuro === ranurasRef.current.oscuro) return;
    ranurasRef.current = nuevas;
    setRanuras(nuevas);
    recordar({ temaClaro: nuevas.claro, temaOscuro: nuevas.oscuro });
  }

  /** Settings → Appearance's «Light theme»/«Dark theme» (#472): applied at once if it is the current scheme's. */
  function cambiarRanura(esquema: keyof Ranuras, id: string): void {
    guardarRanuras({ ...ranurasRef.current, [esquema]: id === '' ? RANURAS_DEFECTO[esquema] : id });
    if (seguir && esquema === (sistemaOscuro() ? 'oscuro' : 'claro')) void aplicarTemaId(ranurasRef.current[esquema]);
  }

  /**
   * The user picks a theme. `tema` keeps being saved as the explicit choice (it rules when the
   * system is not followed); while following, the pick also lands in the current scheme's slot, so
   * it shows at once and survives the next switch.
   */
  async function seleccionarTema(id: string, lista: readonly TemaGuardado[] = temas): Promise<void> {
    // '' means "no explicit choice, follow the system" (Appearance's delete button, #422 QA S1):
    // resolve it to a concrete Lila id to actually apply and show in the selector, but persist the
    // ORIGINAL `id` — so '' — instead of the resolved one. Persisting the resolved id would freeze
    // the app on today's OS scheme, since `preferencias()` would read that concrete id back as an
    // explicit choice on every future launch, even after the OS scheme changes.
    const idAplicado = id === '' ? temaPorDefecto() : id;
    const cambia = idAplicado !== temaId;
    await aplicarTemaId(id, lista, () => {
      if (cambia) recordar({ tema: id });
      if (seguir) guardarRanuras({ ...ranurasRef.current, [sistemaOscuro() ? 'oscuro' : 'claro']: idAplicado });
    });
  }

  /**
   * The «Follow the system theme» toggle (#472). Off freezes `restaurar` (by default the theme on
   * screen) as the explicit choice; on applies the current scheme's slot.
   */
  function cambiarSeguir(on: boolean, restaurar: string = temaId): void {
    setSeguir(on);
    if (on) {
      recordar({ seguirSistema: true });
      void aplicarTemaId(ranurasRef.current[sistemaOscuro() ? 'oscuro' : 'claro']);
    } else {
      recordar({ seguirSistema: false, tema: restaurar });
      if (restaurar !== temaId) void aplicarTemaId(restaurar);
    }
  }

  // #472: while following, a switch of the OS scheme applies the other slot. The first automatic
  // switch ever asks once whether to keep it (`avisoSeguirSistema`); the flag is saved as soon as
  // the prompt shows, so reloading without answering does not ask again. In Electron the renderer
  // sees the OS scheme through `nativeTheme` (its `themeSource` stays 'system').
  const temaListo = tema !== undefined;
  useEffect(() => {
    if (!seguir || !temaListo || typeof window.matchMedia !== 'function') return undefined;
    const consulta = window.matchMedia('(prefers-color-scheme: dark)');
    const alCambiar = (e: MediaQueryListEvent): void => {
      const id = ranurasRef.current[e.matches ? 'oscuro' : 'claro'];
      if (id === temaId) return;
      const anterior = temaId;
      void aplicarTemaId(id, temas, () => {
        // Another switch while the prompt is still open only updates what it says.
        if (avisoVisto.current) { setAvisoSistema((a) => (a === null ? a : { ...a, oscuro: e.matches })); return; }
        avisoVisto.current = true;
        recordar({ avisoSeguirSistema: true });
        setAvisoSistema({ anterior, oscuro: e.matches });
      });
    };
    consulta.addEventListener('change', alCambiar);
    return () => consulta.removeEventListener('change', alCambiar);
    // `aplicarTemaId` reads `temas` and `modelador`: re-subscribing with them keeps it current.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seguir, temaListo, temaId, temas, modelador]);

  /**
   * Cambiar de idioma no recarga nada: `setLocale` avisa a todos los componentes suscritos con
   * `useStrings()` y el árbol se repinta con el catálogo nuevo. El lienzo no se remonta (la pila
   * de deshacer y la selección siguen ahí); lo imperativo —el `title` del minimapa, la animación
   * de tokens, el overlay de cuellos— lo rehacen sus efectos con el idioma en las dependencias.
   */
  function cambiarAvanzado(valor: boolean): void {
    setAvanzado(valor);
    recordar({ avanzado: valor });
  }

  function cambiarIdioma(preferido: Preferencia): void {
    setIdioma(preferido);
    setLocale(preferido);
    recordar({ idioma: preferido });
  }

  /**
   * Lo que Apariencia devuelve: la lista nueva de temas del usuario y cuál queda activo. Guardar y
   * aplicar en la misma llamada es lo que hace que editar un token sea la vista previa —la app
   * entera se repinta— sin que el editor tenga que conocer `applyTheme`.
   */
  function guardarTemas(lista: readonly TemaGuardado[], seleccion: string = temaId): void {
    setTemas(lista);
    recordar({ temas: lista });
    // #472: a slot that pointed at a deleted user theme falls back to its Lila default.
    const vigente = (id: string, defecto: string): string => (esDelUsuario(id) && temaDe(id, lista) === undefined ? defecto : id);
    guardarRanuras({ claro: vigente(ranurasRef.current.claro, RANURAS_DEFECTO.claro), oscuro: vigente(ranurasRef.current.oscuro, RANURAS_DEFECTO.oscuro) });
    void seleccionarTema(seleccion, lista);
  }

  return { cambiarRanura, seleccionarTema, cambiarSeguir, cambiarAvanzado, cambiarIdioma, guardarTemas };
}
