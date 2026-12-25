# Architecture Decision Log

> Leer en: [English](../DECISIONS.md)

Registro de decisiones de arquitectura de Lila Modeler. Son reversibles mientras el proyecto esté en etapa temprana — cada una indica, cuando aplica, cuándo revisarla.

Fuentes:

- **ADR-001 a ADR-008**: corpus previo del proyecto (entonces llamado *Open Process Platform*), `docs/DECISIONS-corpus-previo.md`. Se copian aquí verbatim.
- **ADR-009 a ADR-023**: `LILA_MODELER_ESTRUCTURA.md`, sección 4 ("Decisiones (ADR)"). Se copian aquí verbatim; ese documento es la fuente de verdad — ante cualquier discrepancia entre este archivo y `LILA_MODELER_ESTRUCTURA.md`, gana el documento de estructura y este archivo se corrige para reflejarlo.
- **ADR-024 en adelante**: decisiones surgidas durante la implementación, con su ticket de prueba.

Varias ADR del corpus previo quedan cerradas o reinterpretadas por decisiones posteriores; cada una lo indica en una nota al final de su entrada, con el ADR que la cierra o reinterpreta.

---

## ADR-001 — BPMN as interchange standard

**Status:** Accepted

Usaremos archivos `.bpmn` estándar para importación y exportación.

El XML BPMN no será necesariamente nuestra única base de datos interna.

### Reason

- Interoperabilidad.
- Evitar lock-in.
- Compatibilidad con herramientas existentes.
- Permitir que el archivo sobreviva al producto.

---

## ADR-002 — Web-first platform

**Status:** Accepted

La aplicación principal será web.

Debe poder ejecutarse:

- Local.
- Self-hosted.
- Servidor.
- Cloud.

Desktop wrapper será opcional.

> **Nota:** ADR-023 concreta esto: la SPA de `apps/web` es la única UI, empaquetada como app de escritorio (Electron, `apps/desktop`) y servida sin cambios por el servidor self-hosted (`packages/server`, M6). "Desktop wrapper opcional" de este ADR es exactamente lo que ADR-023 diseña.

---

## ADR-003 — API-first and agent-first

**Status:** Accepted

Las operaciones de dominio deberán exponerse mediante servicios reutilizables.

UI y MCP utilizarán esos servicios.

> **Nota:** ADR-019 concreta esto: la API son las funciones exportadas de `@lila-modeler/engine` (`parseBpmn`, `validate`, `resolveScenario`, `simulate`, `compare`) y la CLI; MCP llega en M4 sobre las mismas funciones, antes que REST.

---

## ADR-004 — Simulation before full BPM suite

**Status:** Accepted

El primer producto funcional será el motor de simulación.

RACI, repository, interviews y process mining vendrán después.

> **Nota:** Confirmado por el orden de hitos de `LILA_MODELER_ESTRUCTURA.md` sección 7: M0–M3 son el motor y la CLI con paridad Bizagi; RACI (`packages/catalog`), `packages/interview` y `mining/` son módulos futuros explícitamente pospuestos (sección 5, "Módulos futuros").

---

## ADR-005 — Evaluate before fork

**Status:** Accepted

No reescribir ni forkear por reflejo.

Proceso:

```text
Discover
↓
Evaluate
↓
PoC
↓
Decide:
Use / Wrap / Fork / Replace
```

> **Nota:** Cerrado por ADR-010: resultado *Replace* para motores DES existentes (Prosimos, Scylla, BIMP/QBP, Apromore, bpmn-engine, Camunda 8, SpiffWorkflow — motor propio) y *Use* para bpmn-js/bpmn-moddle (ADR-011). Prosimos y Scylla se conservan como oráculos numéricos en desarrollo, no como núcleo.

---

## ADR-006 — Own the abstraction layer

**Status:** Accepted (reinterpretado, ver nota)

Incluso si utilizamos un motor externo, la plataforma hablará con una interfaz propia.

Esto permite reemplazar componentes en el futuro.

> **Nota — reinterpretación (`LILA_MODELER_ESTRUCTURA.md` sección 4):** "Own the abstraction layer" no significa una interfaz `SimulationScheduler` con adaptadores a SimPy/Rust (abstracción especulativa que ningún proposal defendió): significa poseer los **tres contratos JSON** (IR, escenario, resultado + event log) y la firma `simulate()`. Es lo que permite reemplazar el kernel sin tocar CLI, UI ni MCP.

---

## ADR-007 — Scenario separated from diagram

**Status:** Accepted

Los parámetros de simulación deberán poder existir como escenarios independientes del BPMN.

Esto permite múltiples escenarios sobre un mismo proceso.

> **Nota:** Concretado por ADR-013 (dónde vive cada dato) y ADR-015 (formato de escenario v1): parámetros de simulación en `*.scenario.json`, fuera del `.bpmn`; el `.bpmn` solo lleva diagrama, documentación estándar y la extensión `lila:` (ver `docs/BPMN_EXTENSION.md`).

---

## ADR-008 — No final product name yet

**Status:** Closed (ver nota)

Usar `Open Process Platform` como working title hasta definir:

- Posicionamiento.
- Marca.
- Dominio.
- Licencia.
- Público objetivo.

> **Nota:** Cerrado por ADR-020 ("Cierra ADR-008: el proyecto se llama Lila Modeler."), decidido por Brito el 2026-09-03. Licencia cerrada en el mismo ADR-020 (Apache-2.0).

---

## ADR-009 — Lenguaje y kernel del motor: TypeScript, bucle de eventos propio, cero dependencias en `core/`

**Status:** Accepted

Porqué: un solo runtime cubre navegador (Worker), CLI, tests y MCP; benchmark medido hoy (100k casos: JS 143 ms, SimPy 1 273 ms, SimPy/Pyodide 2 798 ms más ~12 MB de runtime); ninguna librería DES en TS tiene adopción (0–35 estrellas, un autor cada una); los crates Rust no traen recursos/colas y el toolchain wasm se acaba de reorganizar. Descarta: Python/SimPy (segundo runtime, parser BPMN sin opción permisiva mantenida: SpiffWorkflow es LGPL), Rust/WASM (sin necesidad demostrada), cualquier librería DES. Revisar: solo si un spike muestra que TS no alcanza un objetivo real de rendimiento; entonces `core/` se reimplementa detrás de la misma `simulate()`.

---

## ADR-010 — Motor existente: ninguno. Se escribe propio. Prosimos y Scylla solo como oráculos numéricos en desarrollo

**Status:** Accepted

Porqué: Prosimos no tiene archivo LICENSE en ninguna rama (todos los derechos reservados), embebe jars propietarios de QBP, exige Python < 3.12 y su `main` está parado desde 2025-01-30; Scylla es MIT pero Java + Swing + DESMO-J 2017; BIMP/QBP es cerrado; Apromore archivado 2025-08-29; bpmn-engine, Camunda 8 y SpiffWorkflow son motores de ejecución con semántica y licencias equivocadas. Cierra ADR-005 (evaluate before fork) con resultado *Replace* para motores y *Use* para bpmn-js/bpmn-moddle. Revisar: si Prosimos publica una licencia permisiva, reevaluar como oráculo en CI (no como núcleo).

---

## ADR-011 — Editor: bpmn-js tal cual, con la marca de agua bpmn.io visible; panel de propiedades propio en React

**Status:** Accepted

Porqué: bpmn-js 18.27.1 (publicado 2026-09-03, 27 releases en 2026) es la única librería del sector viva, con tipos y ejemplos oficiales de moddle extensions, properties providers y renderers; "nueva tarea → nombre editable sin `Task 1`" viene de serie. La licencia es MIT más una cláusula: la marca de agua no se puede quitar, ocultar ni tapar, **tampoco en un fork** (Camunda Desktop Modeler, Fluxnova y Miragon la llevan); reemplazarla por diagram-js son ~28 000 líneas. Los paquetes oficiales del panel de propiedades no publican tipos y arrastran dependencias Camunda. Descarta: fork, KIE bpmn-editor (una sola release, React ≤ 18, semántica jBPM; revisitar en 12 meses), LogicFlow, Camunda Web Modeler (propietario). Consecuencia de diseño: reservar la esquina inferior derecha del canvas.

---

## ADR-012 — Identidad de elemento y de proceso

**Status:** Accepted

Elemento = atributo `id` BPMN, NCName, generado con prefijo por tipo y sufijo aleatorio (`Task_7f3k2q1`), nunca regenerado al importar/exportar/renombrar, nuevo al copiar; ids ajenos no-NCName (Bizagi puede emitirlos) se sanitizan con un mapa reversible. Proceso = `bpmn:process@id` como clave lógica (slug ASCII) + `lila:versionTag`; `exporter="Lila Modeler"` y `exporterVersion` en `definitions`. Porqué: es la única clave que comparten todas las herramientas (Signavio `sid-uuid`, bpmn-js `Activity_x`, jBPM `_uuid`) y de la que cuelgan BPSim, qbp, Prosimos y Scylla; usar nombres como clave es la decisión que fuerza reescrituras. Patrón Flowable (definition key + version) / Bonita / Camunda (process id + versionTag).

> Implementación operativa completa en `docs/BPMN_EXTENSION.md`.

---

## ADR-013 — Dónde vive cada dato

**Status:** Accepted

Diagrama y documentación por elemento **dentro** del `.bpmn` (`bpmn:documentation` estándar + `lila:` en `extensionElements`); parámetros de simulación **fuera**, en `*.scenario.json`; catálogo (roles, sistemas, documentos, riesgos, controles, KPIs) en `catalog.json` con ids estables; resultados en JSON + CSV. Los elementos **referencian** el catálogo (`lila:roleRef`), nunca contienen texto libre: es lo que hacen ADONIS, Signavio (dictionary) y ARIS (definición/ocurrencia), y es la otra decisión que forzaría reescritura si se toma mal. Confirma ADR-001 y ADR-007.

---

## ADR-014 — Un solo namespace de extensión, definido una sola vez

**Status:** Accepted

`xmlns:lila="https://lila-modeler.org/schema/bpmn/1"` (el IRI no necesita resolver; debe ser estable y decidirse antes de M4). Descriptor moddle JSON en `packages/engine/src/bpmn/lila.moddle.json`, compartido por editor, CLI y servidor. Elementos (no atributos) para permitir listas. Crece de forma aditiva. bpmn-moddle preserva namespaces desconocidos en round-trip (verificado hoy con archivos BPSim, qbp y Bizagi reales); la preservación por Camunda/Signavio/ADONIS se prueba en M4 y el plan B es `annotations.json` sidecar keyed por id con el mismo descriptor.

> Implementación operativa completa en `docs/BPMN_EXTENSION.md`. Enmendada por ADR-039: los tipos de
> elemento nuevos van en un namespace hermano, porque una versión publicada descarta un tipo que su
> descriptor de `lila:` no tiene.

---

## ADR-015 — Formato de escenario v1: JSON propio, separado del .bpmn, keyed por id, vocabulario BPSim 2.0, parámetros nombrados, segundos, `extends`

**Status:** Accepted

Porqué: cumple los cuatro criterios a la vez (N escenarios por diagrama; diffs de git sin ruido de coordenadas DI; parcheable por agentes como `elements["Task_1"].processingTime.mean = 400`; migra 1:1 a `jsonb`). BPSim está congelado desde 2016 sin tooling open source y, embebido, mezcla layout con parámetros; qbp admite un solo escenario y un recurso por tarea; Prosimos usa parámetros posicionales de scipy y no tiene licencia; Bizagi no exporta parámetros. Descarta: BPSim o qbp como formato canónico. Adaptadores en los bordes cuando aparezca un consumidor: import qbp (~150 líneas, 182 archivos en GitHub, fixtures de Prosimos/Simod), export/import BPSim 2.0 como archivo `.bpsim` cuando haya usuario de Sparx EA, export Prosimos solo para oráculos.

---

## ADR-016 — Semántica de calendarios (Bizagi no documenta la suya)

**Status:** Accepted

Patrón semanal relativo a `run.start`; sin DST ni festivos en v1 (campos reservados). Una tarea solo arranca dentro del calendario de su recurso y su `processingTime` consume solo tiempo de calendario (se pausa al cerrar el turno y reanuda al abrir). El tiempo cerrado se reporta como `offHoursWait`, separado de `resourceWait`. Utilización = tiempo ocupado / `Σᵢ (capacidadᵢ × tiempo abiertoᵢ)`, sumando los tramos de capacidad del pool sobre la ventana de medida `[warmup, t_stop]` — **no** la duración declarada del escenario, que es lo que usa Bizagi en su nivel 4 (conversión exacta en `docs/BIZAGI_PARITY.md` § D7). Es la única definición que hace comparables niveles 3 y 4. Documentado en `docs/SEMANTICS.md`; ajustable si alguien aporta el comportamiento real de L-Sim/Bizagi.

**LILA-164 (R-CAL-11):** un mismo pool puede tener capacidad distinta por calendario — `capacity: [{ calendar, capacity }]`, el «Resources → Calendars → quantity» de Bizagi — en vez de partirse en un pool por turno. El pool está abierto por **unión** de sus calendarios (tres turnos que cubren las 24 h son un 24×7, sin `offHoursWait`), su capacidad en `t` es la **suma** de los tramos abiertos (dos calendarios que se solapan suman), cerrar un tramo **no** interrumpe lo que está en curso, y durante el cierre del pool entero vale la capacidad del primer instante abierto posterior, que es lo que conserva R-CAL-6 y deja la forma numérica bit a bit igual a M3 (R-DEG-2). Sin esto el nivel 4 de Bizagi no se puede replicar.

**#82 (R-CAL-12 … R-CAL-15):** `holidays` deja de ser reservado, y un intervalo puede repetirse cada mes (`monthDays`, `monthWeekdays`) o cada año (`dates`) además de cada semana. Todo se sigue leyendo en el offset fijo de `run.start`, como aritmética de días civiles en `core/` sin `Date`, `Intl` ni datos de zonas horarias; un calendario solo con `days` y sin festivos conserva el camino de código semanal bit a bit (R-DEG-2). `timezone` (zona propia con DST) sigue reservado: hacerlo bien exige la base IANA dentro de `core/`, y el límite queda escrito como R-CAL-15 en vez de aproximarse.

> Fórmulas y definiciones operativas completas en `docs/RESULTS_FORMAT.md`.

---

## ADR-017 — Determinismo

**Status:** Accepted

Heap ordenado por `(t, seq)` con `seq` monótono; PRNG propio sembrado (mulberry32/xoshiro) con un stream por elemento derivado de `hash(seed, replicación, elementId)`: cinco líneas que dan *common random numbers*, es decir, añadir un cajero no cambia los números de las tareas no tocadas y los what-if se leen limpios. Nunca `Math.random` ni `Date`. Garantía: bytes idénticos dentro de un mismo runtime (test en Node 22 y 24); entre navegadores solo estadísticamente idénticos (`Math.log/exp` pueden diferir en el último bit).

---

## ADR-018 — Persistencia de la modalidad instalable: archivos del usuario; nada de servidor

**Status:** Accepted

Un proyecto es una carpeta (`model.bpmn` + `*.scenario.json`). En la app de escritorio: abrir y guardar con los diálogos nativos del sistema (`dialog.showOpenDialog` / `showSaveDialog` y `fs` en el proceso principal de Electron, expuestos al renderer por `preload` + IPC con una API mínima: `openFile`, `saveFile`, `readProject`, `recentFiles`); recientes y estado de ventana en `app.getPath('userData')`. Sin SQLite, sin IndexedDB, sin cuentas, sin servidor. La demo online (GitHub Pages) usa `<input type=file>` y descarga: sirve para probar sin instalar, no es una modalidad. Porqué: un estudiante o analista trabaja con archivos; git da versionado AS-IS/TO-BE y diff gratis para quien lo use; los bytes son los mismos que guardará la modalidad servidor. Revisar: nunca por sí sola; la modalidad servidor (ADR-023) es la respuesta al trabajo compartido, no una evolución de esta.

---

## ADR-019 — MCP antes que REST; ambos sobre las mismas funciones

**Status:** Accepted

La API del MVP son las funciones exportadas de `@lila-modeler/engine` (`parseBpmn`, `validate`, `resolveScenario`, `simulate`, `compare`) y la CLI. `packages/mcp` (stdio, `@modelcontextprotocol/server` 2.0.0, spec 2026-07-28) llega en M4, justo después de la paridad en CLI y antes de la UI, con 5 tools: cuesta ~100 líneas, no depende de la UI y Brito trabaja con agentes; desde ahí un agente valida, simula, parchea escenarios y compara en su computadora. REST (hono/fastify, una pantalla) llega con el servidor y el repositorio. Ninguna lógica vive en el borde. Cumple ADR-003 (UI y agentes hacen lo mismo) sin construir un servidor que hoy no sirve a nadie.

---

## ADR-020 — Licencias

**Status:** Accepted

Núcleo, CLI, MCP y web bajo **Apache-2.0** (decidido por Brito el 2026-09-03: cláusula de patentes explícita y adopción empresarial; compatible con la licencia bpmn.io, MIT de bpmn-moddle y Apache-2.0 de Simod). Prohibido AGPL/LGPL/Camunda License en `packages/*` (pm4py es AGPL-3.0 desde 2.7.12; SpiffWorkflow LGPL; Camunda 8 licencia propia). Prosimos y el jar de QBP jamás entran al repositorio ni a CI pública. La marca de agua de bpmn.io se acepta y se anuncia en el README. Cierra ADR-008: el proyecto se llama Lila Modeler.

---

## ADR-021 — Alcance BPMN y política de "no soportado"

**Status:** Accepted

Soportado en v1: la lista de la sección 3 de `LILA_MODELER_ESTRUCTURA.md` (ver `docs/BIZAGI_PARITY.md`). Todo lo demás produce **error de validación explícito** con el mismo texto que Bizagi ("no soportado por el simulador"), nunca un fallo silencioso. Cada elemento extra se añade cuando lo pida un usuario real.

---

## ADR-022 — Estructura del repositorio: un paquete que se publica, una app, y nada especulativo

**Status:** Accepted

`packages/engine` (con `core/` puro como subcarpeta), `apps/web`, `packages/mcp` en M4. npm workspaces (viene con Node; sin pnpm/turbo/nx). Sin paquetes `shared`, `types` ni `utils`. Porqué: un paquete por cosa que se publica; el aislamiento de `core/` se garantiza con un test que comprueba que el bundle del Worker no incluye `bpmn-moddle`, React ni `node:*`, no con un paquete aparte. Se divide en más paquetes cuando publicar por separado importe.

---

## ADR-023 — Dos modalidades de despliegue, una sola SPA, un solo motor

**Status:** Accepted

(1) **App de escritorio**: la SPA de `apps/web` empaquetada con **Electron** en `apps/desktop` (proceso principal + `preload`), construida con electron-builder para macOS (dmg), Windows (nsis) y Linux (AppImage y deb) desde una matriz de CI; `fileAssociations` para abrir `.bpmn` con doble clic; auto-update opcional cuando haya releases frecuentes. El motor corre en el Web Worker del renderer; la persistencia es ADR-018. Precedente directo: Camunda Desktop Modeler (MIT) es Electron + bpmn-js + electron-builder con asociación de `.bpmn`; su `electron-builder.json` es la plantilla.

(2) **Servidor self-hosted**: `packages/server` (M6) en Node sirve **la misma SPA compilada**, expone REST y MCP por HTTP sobre las funciones de `@lila-modeler/engine`, autentica usuarios, guarda procesos/versiones/escenarios/runs en SQLite o PostgreSQL, y se distribuye como imagen Docker con `docker-compose.yml`. La simulación interactiva sigue corriendo en el Worker del navegador de cada usuario; el servidor solo simula cuando lo piden agentes, la CLI remota o corridas programadas.

**La costura entre ambas** es una interfaz `ProjectStore` en la SPA (listar/leer/escribir procesos, escenarios y runs) con implementaciones `DesktopStore` (IPC → `fs`), `RemoteStore` (REST, M6) y un `BrowserStore` mínimo (input/descarga) para la demo online. Se define en M5; la remota llega en M6 sin tocar vistas ni motor.

**Porqué Electron y no Tauri**: Tauri 2 produce instaladores de ~10 MB frente a ~150 MB y usa menos memoria, pero depende del webview del sistema, y en Linux (WebKitGTK) hay problemas de rendimiento y estabilidad documentados (reportes de 40 fps frente a 240 fps en Chromium para la misma app; hilo "WebKit is totally unstable" en las discusiones de Tauri); bpmn-js es un canvas SVG intensivo donde la consistencia de Chromium en los tres sistemas vale más que el tamaño; y Tauri exige toolchain Rust. Electron 43, electron-builder 26 y electron-forge (ESM, Node ≥ 22.12) están activos en 2026. Descarta: PWA como modalidad principal (sin diálogos nativos en Safari/Firefox, sin asociación de archivos). Reversible: si el tamaño del instalador se vuelve problema real, Tauri envuelve la misma SPA y solo cambia `DesktopStore`.

**Porqué TypeScript sale reforzado**: el mismo bundle corre en el Worker de la app de escritorio y en el Node del servidor; un motor Python habría exigido empaquetar un runtime Python dentro del instalador o cargar Pyodide (~12 MB).

> **Nota:** enmendada por ADR-031 (2026-10-05). En Windows el canal principal pasa a ser la app web instalada como PWA desde Chrome o Edge; la objeción de arriba a «PWA como modalidad principal» es sobre Safari y Firefox, y ahí sigue en pie.

---

## ADR-024 — Agregado top-level de varias replicaciones

**Status:** Accepted

`simulate()` publica en los campos numéricos top-level la media aritmética del mismo campo ya
agregado en cada replicación. `replications.kpis` conserva, para esos mismos paths, media,
desviación muestral e IC95. Esto deja un resultado directamente consumible por CLI/UI sin obligar
a navegar el mapa de KPI y mantiene una observación estadística por replicación.

Se descarta usar la primera replicación: sería determinista pero no representativa y podría
contradecir el `mean` publicado al lado. Se descarta agrupar todos los casos de todas las
replicaciones: daría más peso a las corridas con más observaciones y rompería la unidad estadística
con la que se calcula el IC. En cancelación, el top-level incluye el trabajo de la réplica parcial
para no ocultarlo; el IC usa solo replicaciones completas y se omite con menos de dos.

Revisar solo si un consumidor necesita explícitamente resultados por réplica; en ese caso se añade
un campo separado, sin cambiar el significado del top-level. *(prueba: LILA-029)*

### Adenda (2026-09-22): replicaciones sin observaciones *(#356)*

**Decidido por:** el dueño del proyecto.

Una replicación en la que una tarea nunca se completó tiene `processing = {min: 0, max: 0,
mean: 0, total: 0}`: el 0 es la identidad del conjunto vacío, no una duración. Promediarlo como
observación hacía que el top-level y `replications.kpis` publicaran un tiempo que ninguna
instancia tardó (una tarea constante de 360 s alcanzada en 18 de 30 replicaciones publicaba
216 s, con un IC que excluía 360 s) y daba una dispersión que medía si la tarea ocurrió, no
cuánto tardó.

El estimando pasa a ser **condicional**: para un KPI que solo existe cuando algo ocurrió —las
duraciones de una tarea o de un timer que no es de borde, el tiempo de ciclo y de espera, el costo
por caso y el nivel de servicio del proceso y de cada desenlace— la media se toma sobre los valores
por replicación de las replicaciones que lo observaron, siempre una observación por replicación,
nunca un pool de los casos. `KpiSummary` lleva `n`, el número de replicaciones que aportan;
`sd` y `ci95` solo aparecen con `n ≥ 2`, `n = 1` publica `{mean, n}` y `n = 0` publica
`{mean: 0, n: 0}` para que el conjunto de claves siga estable. La misma regla vale para una `sd`
dentro de la replicación calculada con una sola observación, que vale 0 por convención. Los KPI
incondicionales (conteos, totales, costos, flujos, recursos, integrales de cola) conservan
`n = count`. El top-level usa la misma selección mediante un único recorrido de paths, así que
R-ARR-9 se cumple por construcción. Una corrida en la que algunas replicaciones observaron un
sujeto y otras no lleva `W-REPLICACIONES-SIN-OBSERVACIONES`.

Precedente: `meanBottlenecks` ya promediaba `bottlenecks[].utilization` solo sobre las
replicaciones donde el elemento aparecía, por la misma razón (RESULTS_FORMAT.md § 6); esa regla y
`saturationWarnings` no cambian.

Se descarta ponderar por el número de casos (el estimando agrupado que ADR-024 ya rechaza) y
mantener los ceros añadiendo solo un aviso (el número publicado seguiría mal). Consecuencia: es un
cambio revisado del contrato público —la forma de `KpiSummary` y un código de aviso nuevo—. Los
nombres de columna, los ids BPMN, las unidades y la frontera de `core/` no cambian; los resultados
guardados antes de 1.0.0-beta.1 no traen `n`, se calcularon con la definición anterior y se siguen
aceptando. *(prueba: #356)*

---

## ADR-025 — Event log plano por asignación, agrupado por instancia de actividad

**Status:** Accepted

Cada asignación de pool produce una fila plana y todas las filas de una ocurrencia comparten
`activityInstanceId` y su posición original en `allocationIndex`. Una actividad sin recurso, o
una que se cierra todavía en cola, produce una fila sentinel (`resourceId = null`,
`resourceQuantity = null`, `allocationIndex = null`). El lifecycle parcial distingue `terminated` de `inFlight`, conserva timestamps anulables y
`observedUntil`. Los costos se descomponen en `elementCost` y `resourceCost`; el fijo del elemento
aparece una sola vez en la fila emitida de menor `allocationIndex` y `cost` es su suma exacta.

Se descarta una fila por actividad con `resources[]`: duplica estructura dentro del CSV, dificulta
streaming/XES y contradice el formato plano comprometido. Se descartan acumuladores internos sin
reconstrucción desde el log: violan R-COST-3 y no permiten auditar utilización/costos sin volver a
simular. La alternativa elegida conserva CSV plano, representa `quantity` y AND/OR, evita duplicar
el costo fijo y mantiene observables las tareas en cola o en curso al cortar.

Revisar solo con una nueva versión del formato de resultados; consumidores v1 dependen de estas
columnas. *(prueba: LILA-033, LILA-036, LILA-037)*

---

## ADR-026 — Scheduler AND por firmas y heap de cabezas elegibles

**Status:** Accepted

Las solicitudes AND con la misma firma ordenada de `(pool, quantity)` comparten una cola FIFO. Cada
pool indexa solo las firmas que lo usan; al cambiar su capacidad se reevalúan esas cabezas. Un heap
separado, comparado explícitamente por el `(enabledAt, seq)` original, elige el primer candidato
satisfacible y reserva todos sus pools en una sola mutación. Las solicitudes single-pool comparten
una única clase por pool, incluso con cantidades distintas, para conservar FIFO estricto.

Se descarta recorrer y reinsertar toda la cola global en cada llegada: bajo saturación produce
O(n² log n). También se descarta crear una clase single-pool por cantidad, porque permitiría que una
solicitud pequeña adelantase a la cabeza del mismo pool. Versiones/tombstones invalidan cabezas sin
búsquedas lineales y release/cancel reúnen todos los pools afectados antes de planificar.

LILA-035 usa esa estructura sin añadir nada nuevo: una selección OR se encola como **una entrada
por alternativa**, cada una en la clase single-pool de su pool y todas con el mismo `seq`, así que
comparten posición FIFO y compiten en igualdad con las solicitudes de un solo pool. Conceder una
alternativa deja a las demás como lápidas — el mismo mecanismo que ya invalida cabezas — y marca sus
clases para reevaluar en el acto, que es lo que impide que la cabeza siguiente de un pool retirado
espere a un evento que ya no va a llegar. El desempate entre alternativas libres a la vez es el
índice declarado en el escenario (R-REC-6): `(enabledAt, seq, altIndex)` sigue siendo un orden total
y no altera el de AND/single, donde `altIndex` siempre vale 0. Se descarta elegir el pool más libre o
el de menor utilización: obligaría a un criterio global y a reordenar colas, y no hay paridad Bizagi
que lo pida. `ResourceManager` sigue sin ser API pública. *(prueba: LILA-034, LILA-035)*

---

## ADR-027 — `.lila`: la carpeta de proyecto, zipeada

**Estado:** Aceptada

Un archivo `.lila` es la **carpeta** de proyecto de ADR-018 **comprimida en ZIP**, con la misma
disposición y los mismos nombres de archivo (`lila-project.json`, `model.bpmn`,
`<nombre>.scenario.json`, `runs/<id>.result.json`). Un `zip -r` de una carpeta de proyecto ya
existente es un `.lila` válido, y un `unzip` de un `.lila` es una carpeta de proyecto válida; no
hay conversión ni migración. El manifiesto gana un único campo opcional, `engine`, que nombra la
versión del motor que escribió las corridas. MIME `application/vnd.lila-modeler+zip`; ver
`docs/PROJECT_FORMAT.md`.

Por qué un contenedor: la carpeta es lo correcto para git y lo equivocado para entregarle el
trabajo a alguien — la demo en línea solo podía descargar un `.lila.json` que ninguna instalación
de escritorio sabía abrir, y «mándame tu modelo» significaba un zip hecho a mano sin garantía de
qué llevaba dentro. Por qué la carpeta zipeada y no un formato nuevo: la carpeta ya es el contrato
que escriben todas las modalidades, así que el contenedor cuesta un lector y un escritor en vez de
una segunda definición de qué es un proyecto, y cualquiera puede inspeccionar o reparar un `.lila`
con la herramienta de descompresión que ya trae su sistema.

`fflate` es la única dependencia nueva (MIT, ~30 KB, sin dependencias transitivas, funciona igual
en Node y en el worker del navegador) — un DEFLATE hecho a mano no es algo que este proyecto deba
mantener, y las alternativas o asumen Node (`node:zlib`, inservible en la SPA) o arrastran un árbol
de paquetes. Los tipos de documento compartidos se mudaron a `@lila-modeler/engine/project`, con lo que
termina la copia a mano que `apps/desktop/src/projectTypes.ts` mantenía de la de `apps/web`.

Las entradas desconocidas dentro de un `.lila` (`notes.md`, `attachments/…`) se reportan en
`problems` y se descartan, no se conservan: guardarlas metería bytes opacos dentro de
`ProjectDocument`, que cruza `structuredClone` por IPC y `JSON.stringify` hacia el espejo en
`localStorage` del navegador. La forma de carpeta sí las deja en paz. Se revisará si alguien quiere
adjuntos de verdad — eso es una decisión de formato (un área `attachments/` declarada, con su
entrada en el manifiesto), no un truco de serialización. *(pruebas:
`packages/engine/test/project/lila.test.ts`, `apps/desktop/src/lilaFile.test.ts`)*

---

## ADR-028 — Ruteo condicionado al desenlace previo del caso (`conditions`)

**Estado:** Aceptada

Un sequence flow que sale de un XOR **divergente** puede declarar
`conditions: [{ flowTaken, probability }]`. Cuando un token llega a la compuerta, la probabilidad
declarada de cada salida es la `probability` de la primera entrada cuyo `flowTaken` el caso ya
recorrió, y la `probability` a secas si no coincide ninguna; de ahí en adelante R-XOR-1…5 se
aplican sin cambios a ese vector por caso, y la compuerta sigue sacando **un** uniforme de su
propio stream (`SEMANTICS.md` § 6.1, R-COND-1…5). En cualquier elemento que no sea ese flujo,
`conditions` sigue siendo el campo reservado de § 15, con el mismo texto `E-RESERVADO` de antes.

Contexto: v1 rutea solo por probabilidad, así que un modelo que fusiona dos ramas no puede volver a
distinguirlas aguas abajo. El ejemplo de la solicitud de servicio (`packages/engine/test/fixtures/service-request`) duplica
la ruta de rechazo entera —negar e informar, dos veces— sin más motivo que mantener contables las
dos causas de rechazo. Esa duplicación es lo primero con lo que se topa cualquier usuario de Bizagi
y es el hueco más barato de cerrar de la épica #335.

Por qué no variables de caso: un lenguaje de expresiones sobre datos del caso implica un modelo de
datos, un evaluador, un sistema de tipos y un depurador para él, y dejaría sin cota el estado del
motor por caso. Los flujos que un caso recorrió son estado que el motor ya tiene, se nombran con
ids que el escenario ya usa y cubren la duplicación que motivó el ticket. Bizagi mismo solo ofrece
esto en su nivel 4 mediante condiciones de compuerta sobre atributos; esto es el 10 % de aquello
que quita el 90 % de la duplicación.

Techos, todos deliberados:

- **Un conjunto, no un historial.** `flowsTaken` tiene semántica de conjunto: un bucle no lo
  reinicia y la segunda pasada por un flujo es indistinguible de la primera (R-COND-3). Rutear por
  *cuántas veces* pasó algo no se puede expresar.
- **El lint no puede anticipar del todo la corrida.** La sustitución de probabilidades ocurre por
  caso, así que la comprobación estática de R10 no puede predecir `W-XOR-NORMALIZADA` ni
  `E-XOR-SUMA-CERO` para un vector sustituido. El motor emite el aviso de normalización en tiempo
  de corrida, una vez por firma, y un vector sustituido que sume 0 cae en el descarte de R-XOR-7
  (el último flujo con `p > 0`, o el último flujo) en vez de abortar.
- **`W-COND-INALCANZABLE` es alcanzabilidad, no concurrencia.** Recorre el IR hacia atrás desde la
  compuerta por `incoming`. Un flujo de una rama **paralela** de un AND fork no es alcanzable hacia
  atrás y avisa, aunque un token sí pudiera haberlo recorrido. Es un aviso justamente porque el
  análisis es el barato; la corrida se comporta bien en cualquier caso.
- **`extends` reemplaza el array entero.** `deepMerge` reemplaza arrays, así que un delta que
  declara `conditions` sustituye la lista heredada; no hay mezcla entrada por entrada.
- **Sin UI para elegir el id del flujo.** El panel de escenario dibuja `flowTaken` como una entrada
  de texto, no como un select de los flujos del modelo: un id equivocado sale como
  `E-REF-DESCONOCIDA` bajo su propia ruta.

*(pruebas: `packages/engine/test/conditions.test.ts`, fixture
`packages/engine/test/fixtures/service-shared-denial.bpmn`)*

---

## ADR-029 — El repositorio: un `.lila` puede contener una organización entera

**Estado:** Aceptada (dirección, decidida por Brito el 2026-09-26). **Mínimo implementado** (#498, #461):
un proyecto con más de un proceso es un repositorio versión 2 con cada proceso en
`processes/<slug>/`, las pestañas del lienzo son sus procesos y una actividad de llamada abre el
proceso al que llama. El primer ticket fijó dos puntos del layout de abajo: el manifiesto conserva su
nombre, `lila-project.json`, con `"version": 2` (un `lila-repository.json` aparte lo leería una
versión 1 como «sin manifiesto» en vez de como una versión más nueva), y la versión 2 solo se escribe
cuando el proyecto tiene un segundo proceso: un proyecto de un proceso sigue en la versión 1, byte a
byte, salvo que su proceso tenga nombre propio (#1175). `process.json`, los mapas, los análisis, el catálogo, los tableros, los registros y el
`ProjectStore` por objeto todavía no existen. La descripción operativa está en
`docs/es/PROJECT_FORMAT.md` § Versión 2.

Lila Modeler crece de alternativa a Bizagi a plataforma de modelado, análisis, diseño, simulación
y calidad al estilo de ADONIS: mapas de procesos desde los macroprocesos, RACI, riesgos y
controles, Ishikawa y otros análisis, dashboards, gestión de calidad. La automatización queda
fuera: motores como n8n consumen el BPMN estándar y la API/MCP. La única suposición de ADR-018 y
ADR-027 que no sobrevive es **un proyecto es un modelo**. La sustituye el **repositorio**: una
carpeta (en zip, un `.lila`) que puede contener un proceso o una organización entera.

```
mi-empresa/                          carpeta (git) · zip = mi-empresa.lila
  lila-repository.json               manifiesto, version 2
  maps/<slug>.map.json               mapas de procesos; cada nodo apunta a un modelo por id
  processes/<slug>/                  exactamente el layout de proyecto de la versión 1:
    model.bpmn                         un proceso por .bpmn (pools solo para colaboraciones)
    <nombre>.scenario.json
    runs/<id>.result.json
    process.json                       dueño, estado Borrador/Liberado, vigencia, padre
  analysis/<slug>.<tipo>.json        Ishikawa y otros análisis
  catalog/<tipo>/<id>.json           roles, unidades, sistemas, documentos, riesgos, controles, KPIs, requisitos
  dashboards/<slug>.dashboard.json   solo la definición; las cifras se calculan
  records/<tipo>/<id>.json           mediciones de KPI (ADR-037); registros de calidad opcionales (ver abajo)
```

Reglas:

- **Un proyecto de la versión 1 es un repositorio con un proceso.** `processes/<slug>/` es el
  layout de ADR-027 byte a byte, así que un `.lila` o carpeta de la versión 1 se abre como
  repositorio de un proceso y nada se migra. El lector de la versión 2 acepta la 1; el de la
  versión 1 rechaza la 2, como ya exige `docs/PROJECT_FORMAT.md` § Versioning.
- **Un proceso, un `.bpmn`.** Cada proceso tiene su dueño, versión y liberación, así que es su
  propio archivo. Varios `bpmn:process` en un archivo solo en diagramas de colaboración. Las
  pestañas del lienzo son los modelos abiertos del repositorio; `+` crea un modelo en el mismo
  repositorio.
- **Referencias por id, nunca por ruta.** Las carpetas se pueden renombrar o mover sin romper
  enlaces. El índice id → archivo se deriva al abrir y nunca se guarda.
- **Un archivo por objeto del catálogo.** Mantiene separados los merges de git y las ediciones
  concurrentes, y corresponde uno a uno con una fila del servidor. Completa el `catalog.json` de
  ADR-013.
- **BPMN es el único formato estándar.** Mapas, análisis, organigramas y dashboards no tienen un
  estándar de intercambio útil, así que son JSON propio con esquema versionado (ADR-001: BPMN para
  intercambiar, no necesariamente el único almacenamiento).
- **La carpeta es la exportación sin pérdida del servidor.** La modalidad servidor (ADR-023)
  guarda los mismos objetos como filas; ir de carpeta a servidor y de vuelta no pierde nada. La
  colaboración en tiempo real llega con el servidor (un CRDT sobre estos objetos) y no cambia el
  formato.
- **Las corridas son opcionales en un `.lila` compartido.** Son lo único pesado; el modelo es
  texto y se comprime bien.

**Registros de calidad** — auditorías, hallazgos, no conformidades, acciones correctivas (CAPA) —
son datos operativos: cambian a diario, los tocan muchas personas y necesitan asignación, fechas
límite, avisos e historial. Su lugar es la modalidad servidor. Quien no tenga servidor (un
consultor que trabaja solo, por ejemplo) puede guardarlos en el repositorio bajo `records/`, por
elección propia y sin recomendarlo: la interfaz lo advierte, y los archivos no protegen contra dos
personas editando dos copias. Los registros apuntan a objetos del diseño por id (NC-034 → control,
proceso), que es lo que permite a un dashboard contar no conformidades por control.

*(Enmendado el 2026-12-22 por ADR-037: `records/` guarda también las mediciones de KPI, que no son
registros de calidad ni están detrás de esta elección. La advertencia sobre dos personas editando dos
copias vale también para ellas. Por ADR-042 guarda además las versiones de un proceso, en los mismos
términos, y el estado de liberación vive en ellas, no en `process.json`. ADR-043 define los registros de calidad.)*

**Consecuencia para la app:** el `ProjectDocument` completo deja de cruzar el IPC y el espejo de
`localStorage` de una vez. `ProjectStore` pasa a listar/leer/escribir por objeto con carga
perezosa; la demo en línea puede mantener un repositorio pequeño en memoria.

No se decide aquí, y no se construye hasta que se pida uno por uno: los esquemas de mapas,
análisis, dashboards y registros, el flujo de liberación, el CRDT del servidor.

### Adenda (2026-09-26, actualizada 2026-10-14): orden de entrega y límites de contratos

El [roadmap organizacional](ROADMAP.md) amplía esta dirección: repositorio y catálogo locales,
seguidos de tablas/RACI/Insights, mapas, riesgos, análisis y modelos complementarios; después
servidor/gobierno compartido. Sustituye la dependencia histórica del servidor para catálogo y
repositorio local. De todo ello solo está entregado el repositorio de varios procesos descrito
arriba; el resto está planeado. Su código empieza cuando el Lote R cierre la épica de agentes #527,
y antes se fija el contrato por objeto (RM-01) en su propia ADR.

Las referencias entre modelos necesitan contexto de modelo/versión e ID BPMN. Abrir v1 no lo
reescribe; el contenido que requiere funciones de repositorio más allá de varios procesos
(catálogo, adjuntos) se guarda como versión 3 (ADR-032); las versiones que leen la 1 y la 2 lo
rechazan. Los adjuntos soportados requieren reglas explícitas de
almacenamiento y conservación; el contenedor actual, versión 1 o 2, descarta lo que queda fuera de
su layout. Las consultas documentales cubren todo BPMN, incluidos elementos fuera del perfil
simulable. Un rol RACI no aporta implícitamente capacidad, coste ni calendario. Insights distingue
evaluación manual, simulación y observación; sin dato no es cero, y asociar un control no prueba
reducción de riesgo.

El roadmap incluye modelado de decisiones futuro. DMN requiere una ADR de formato estándar antes
de implementar; no modifica implícitamente la decisión de intercambio limitado a BPMN. La ejecución
de workflows sigue externa, con adaptadores/API/MCP verificados. Propietario/estado local no es
aprobación autenticada. RM-01 fija identidad de objetos, revisiones, representación de adjuntos,
almacenamiento diferido y recuperación como repositorio versión 3 (ADR-032). Los contratos de modelos,
riesgos, indicadores, liberación y colaboración se especifican en sus fases correspondientes.

---

## ADR-030 — El servidor MCP es su propio paquete de npm, `@lila-modeler/mcp`

**Estado:** Aceptada (decidida por Brito el 2026-10-05).

El servidor MCP se publica como un paquete público aparte, `@lila-modeler/mcp`, con el bin
`lila-mcp`, en lugar de meterlo en `@lila-modeler/engine`. Los agentes lo instalan como se instala
cualquier servidor MCP: `npx -y @lila-modeler/mcp`. Antes, `packages/mcp` era `private`, así que el
motor publicado traía el subcomando `lila mcp` pero no el servidor que carga, y
`npx -y @lila-modeler/engine mcp` se detenía con «falta el paquete @lila-modeler/mcp».

- **El motor sigue ligero.** Solo depende de `bpmn-moddle`, `bpmn-auto-layout`, `fflate` y `zod`, y
  también lo consumen la app web y la de escritorio. Meter el servidor obligaría a todos ellos a
  instalar `@modelcontextprotocol/server`.
- **El paquete ya existía.** `packages/mcp` tenía el bin, `files`, un script de build y la
  dependencia fijada al motor; publicarlo es quitar `private` y añadir los metadatos de npm.
- **Ritmo propio para el SDK del protocolo.** El SDK de MCP (v2) cambia a su propio ritmo; subirlo no
  toca el árbol de dependencias del motor.
- **Misma versión, misma release.** Los dos paquetes llevan la versión del lote (los seis lugares que
  revisa `release.yml`), y `@lila-modeler/mcp` fija la versión exacta del motor. `release.yml`
  publica primero el motor y después el servidor, con la misma dist-tag (`beta` para una
  prerelease, `latest` si no), `--provenance` y la misma guarda `publish_npm`. El paquete contiene
  solo `dist`, `bin`, `README.md`, `package.json`, y `LICENSE` y `NOTICE` como el motor.
- **`lila mcp` se queda.** Sigue cargando `@lila-modeler/mcp` con un `import()` dinámico (sin ciclo
  entre paquetes), así que funciona donde estén instalados los dos, como en un clon del repo.

La primera publicación la hace el dueño a mano, y después se configura el publicador de confianza
de npm (OIDC) para el paquete nuevo, como se hizo con el motor. *(prueba: #569)*

---

## ADR-031 — En Windows el canal principal es la PWA en Chrome y Edge

**Estado:** Aceptada (decidida por Brito el 2026-10-05). Enmienda ADR-023.

Quien usa Windows corre la app web desde GitHub Pages (`https://alambritodito.github.io/lila-modeler/app/`)
en Chrome o Edge y la instala como aplicación web progresiva (PWA). El `.exe` NSIS sin firmar
queda como canal secundario; la firma (SignPath, #501) está en pausa. macOS conserva la app de
Electron como canal principal y Linux el AppImage y el `.deb`.

- **Por qué la objeción de ADR-023 ya no aplica en Windows.** ADR-023 descartó la PWA como
  modalidad principal porque Safari y Firefox no tienen diálogos de archivo nativos ni asociación
  de archivos. Chromium, que es lo que ya tienen los usuarios de Windows (Edge viene con el
  sistema), tiene las dos cosas: la File System Access API (`showOpenFilePicker` /
  `showSaveFilePicker`, un identificador de archivo sobre el que Guardar reescribe) y los
  `file_handlers` del manifiesto con `window.launchQueue`, que hacen de la PWA instalada la app que
  abre un `.lila` con doble clic.
- **Por qué no el `.exe` firmado.** Un instalador sin firmar se topa con el «Windows protegió su
  PC» de SmartScreen y algunos equipos administrados lo rechazan sin más; un certificado de firma
  exige un historial de organización que el proyecto aún no tiene (#501). Instalar una PWA no pide
  permisos de administrador ni firma, y cada despliegue de Pages la actualiza.
- **Qué es.** `apps/web` gana `manifest.webmanifest` (nombre, `start_url` y `scope` relativos para
  que el mismo archivo sirva en `/` y en `/lila-modeler/app/`, `display: standalone`, iconos de
  marca 192, 512 y maskable, `file_handlers` para `.lila` con `launch_handler` `focus-existing`, para
  que un doble clic vaya a la ventana ya abierta y a su aviso de cambios sin guardar), un service worker que guarda el
  esqueleto de la app en una caché con el nombre de la versión y un hash del build para que la app instalada abra sin
  conexión, y mejora progresiva en `BrowserStore`: con la File System Access API, Abrir conserva el
  identificador del archivo y Guardar escribe sobre él; sin ella (Safari, Firefox, un Chromium
  antiguo) Abrir es el selector de archivos y Guardar descarga, exactamente como antes.
  `DesktopStore` y Electron no cambian.
- **Qué no hace.** No hay manejador de archivos para `.bpmn` (en el navegador un diagrama suelto se
  importa, no se abre como proyecto); no hay proyectos carpeta (ADR-018) en el navegador, solo el
  contenedor `.lila` (ADR-027); no hay actualización automática con la app abierta: una versión
  nueva entra la siguiente vez que se hayan cerrado todas las ventanas de la app.

Revisar: si la firma de Windows llega a estar disponible y los probadores reportan que el manejo de
archivos de la PWA no basta, el `.exe` puede volver a ser el principal sin cambiar código; la SPA es
la misma. *(prueba: #576 — `Page.getInstallabilityErrors` vacío sobre el build de Pages; guía del
probador #575)*

---

## ADR-032 — RM-01: el contrato del repositorio (objetos de catálogo, identidad, almacenamiento por objeto)

**Estado:** Aceptada (2026-10-14; las decisiones del dueño están en § 10 del contrato). Precisa
ADR-012 y ADR-029; sustituye el `catalog.json` de ADR-013; sustituye la regla de ADR-027 de
descartar las entradas desconocidas (§ 1.4 del contrato).

ADR-029 fijó la dirección (un `.lila` puede contener una organización, un archivo por objeto de
catálogo, referencias por id, `ProjectStore` por objeto con carga perezosa) y dejó abiertos los
detalles. El lote A1 (catálogo, almacén por objeto, selectores, explorador) no puede empezar sin
ellos, y equivocarse en la identidad o en el versionado obliga a reescribir después.
`docs/es/REPOSITORY_CONTRACT.md` los fija:

- **La versión 3** es la versión 2 más `catalog/<tipo>/<id>.json` y adjuntos direccionados por
  contenido `attachments/<sha256>[.<ext>]`, y un `id` estable por proceso en el manifiesto. Se
  escribe solo cuando existe un objeto de catálogo, un adjunto, un miembro `limits` o una entrada
  bajo un nombre reservado, y una vez leída como versión 3 se queda en la 3. Las versiones de la app que leen la 1 y la 2 ya la rechazan con
  `LILA-MANIFEST`/`E-MANIFEST`.
- **Las entradas desconocidas se conservan** en vez de descartarse, en todas las versiones, porque
  sus bytes ya no cruzan el IPC ni el espejo de `localStorage`. Las fases posteriores pueden añadir
  `maps/` o `process.json` sin una versión nueva.
- **Identidad:** ids de catálogo `<tipo>-<12 al azar de [0-9a-z]>` (gramática de slug, únicos en
  todo el catálogo, adoptables los escritos a mano); ids de proceso en el manifiesto, distintos del
  slug (una ruta) y de `bpmn:process@id` (la clave lógica de ADR-012, que comparten las versiones de
  un proceso); las referencias entre modelos son `{ process, element }`. Las referencias sin resolver
  se conservan y se muestran, nunca se inventan; borrar un objeto en uso se rechaza salvo que se
  sustituya o se quiten sus referencias.
- **Índice de usos derivado**, nunca persistido. **Almacenamiento:** `RepositoryStore` con lecturas
  perezosas y commits de conjuntos de cambios con `baseRevision`; los adaptadores de carpeta,
  archivo, IPC e IndexedDB mantienen las escrituras atómicas de hoy (`commitWithRollback`, temporal +
  renombrado bajo `.lila.lock`) y sus comprobaciones de conflicto. A1 puede mantener el IPC de
  documento completo y el autoguardado del repositorio entero sin los bytes de los adjuntos; el IPC
  por objeto y la recuperación por conjunto de cambios se adoptan solo si fallan los presupuestos.
- **Decisiones del dueño (2026-10-14):** adjuntos solo de una lista permitida de formatos de
  documento e imagen; 20 MB por adjunto y 200 MB por repositorio por defecto, configurables por
  repositorio en el manifiesto (`limits`); el control documental ISO (código, versión, estado)
  espera a la fase 7; las copias compartidas incluyen los adjuntos por defecto.
- **Presupuestos de rendimiento** sobre un repositorio sintético con semilla (200 procesos, 5.000
  objetos, 50.000 referencias) y dos máquinas de referencia, como objetivos que hay que medir.

Consecuencias: no cambian la extensión BPMN, el esquema de escenarios ni los códigos de error
existentes; A1 añade `E-OBJETO-EN-USO`, `E-REVISION` y `E-ADJUNTO`. El motor, la CLI y el MCP siguen
funcionando sobre la versión 3 y deben llevar el catálogo, los adjuntos y las entradas conservadas
sin cambios. El espejo de `localStorage` del navegador se sustituye por IndexedDB.
`docs/BPMN_EXTENSION.md` ya apunta las referencias al catálogo por objeto; `docs/PROJECT_FORMAT.md`
se actualiza junto con el código de A1.

---

## ADR-033 — Semántica de simulación de los elementos BPMN de 1.0 (#639)

**Estado:** Aceptada (alcance decidido por Brito el 2026-10-26: todo lo que lista #639 salvo los
eventos de señal y de escalamiento). Se implementa por partes: eventos de inicio y de fin de
mensaje y eventos intermedios de lanzamiento *none* y de mensaje (#698, con este ADR); el marcador
de bucle estándar (#700); las tareas multi-instancia (#701); el evento de error adjunto y el
temporizador adjunto a un subproceso (#702); sus campos en el editor (#703). Hasta que una parte
llega, sus elementos siguen siendo `E-NOSOP` y el esquema estricto del escenario rechaza su campo
con `E-CLAVE-DESCONOCIDA`.

Contexto: el simulador rechaza con `E-NOSOP` (ADR-021) varios elementos comunes en procesos
reales y en el BPMN que exporta Bizagi, así que esos archivos fallan al importarlos para simular.
1.0 es la versión que los colegas usarán como alternativa a Bizagi, así que los necesita. Este
registro fija, por elemento, la semántica, el campo del escenario, qué cuentan los resultados y de
qué flujo de aleatorios sortea cada decisión, para que los PR de cada elemento no necesiten
ninguna decisión más.

### 1. Reglas que valen para todos los elementos

1. **Escenario versión 1, solo aditivo.** Todo campo nuevo es opcional y se añade según
   `SCENARIO_FORMAT.md` § 9 («v1 crece de forma aditiva»): ningún campo existente cambia de
   significado, `version` sigue en `1` y un escenario escrito antes de 1.0 produce los mismos
   bytes.
2. **Ningún campo de resultado nuevo, ninguna columna renombrada.** Los elementos nuevos reportan
   por los `elements[id]`, `flows[id]`, `process` y filas del log de eventos que ya existen. Los
   nombres de columna de Bizagi (`BIZAGI_PARITY.md`, `RESULTS_FORMAT.md` § 10), las 17 columnas
   del log de eventos y las hojas XLSX/CSV no cambian. «Instancias iniciadas»/«Instancias
   completadas» de un elemento cuentan lo que cada sección de abajo llama instancia.
3. **Flujos de aleatorios derivados.** R-DET-2 siembra un flujo por elemento con
   `hash(seed, replication, elementId)`. Una decisión nueva sortea de un flujo **derivado** con
   clave `<elementId>#<propósito>` (`#loop`, `#instances`, `#error`). `#` no es un carácter de
   NCName y todo id se sanea a NCName antes de leerse (R-DURA-4), así que una clave derivada nunca
   choca con un id BPMN. Cada decisión consume un número fijo de uniformes (R-DET-4 para las
   distribuciones), y solo cuando el elemento y su campo están presentes: un modelo sin los
   elementos nuevos, o un escenario que no declara sus campos, sortea exactamente los números que
   sorteaba y conserva sus resultados bit a bit (R-DET-3, R-DEG-5).
4. **Degradación.** Un escenario sin el campo nuevo recibe el comportamiento neutro que indica cada
   sección, más un aviso que nombra el elemento, que el motor emite la primera vez que un token
   llega al elemento —para un evento adjunto, la primera vez que un token entra en su anfitrión,
   como ya hace `W-BORDE-SIN-TIEMPO`— y que se deduplica como cualquier otro aviso (§ 17). Nunca un error y nunca
   variabilidad inventada.
5. **Lo que sigue siendo `E-NOSOP` después de 1.0.** Los eventos de señal y de escalamiento en
   cualquier posición; los eventos de error de inicio, intermedios y de fin (el error se sortea en
   el evento adjunto, § 5, no lo lanza un evento); un evento intermedio de captura de mensaje fuera
   de un event-based gateway (R-EVG-1); los eventos adjuntos que no sean un temporizador o un error
   interruptor; los marcadores de bucle y de multi-instancia en un subproceso (solo los llevan
   tareas y call activities); los eventos de enlace, compensación, cancelación, condicionales y de
   disparadores múltiples; los subprocesos de eventos, transaccionales y ad-hoc. Los ids y los
   textos del catálogo de R-NOSOP-2 no cambian; solo se estrecha su primera columna («Construcción
   detectada») a medida que llega cada parte.
6. **Códigos nuevos.** Cinco, cada uno añadido por el PR que implementa su elemento, con estos
   textos (los del lint llevan la ruta y los del motor el id del elemento, como sus vecinos):

   | Código | Dónde | `en` | `es` |
   |---|---|---|---|
   | `E-BUCLE-SIN-SALIDA` | lint (#700) | `a loop with probability 1 and no loopMaximum never ends (${path}).` | `un bucle con probabilidad 1 y sin loopMaximum nunca termina (${path}).` |
   | `E-PROB-ERROR-SUMA` | lint (#702) | `the error probabilities of the boundary events on ${hostId} add up to ${sum}, more than 1 (${path}).` | `las probabilidades de error de los eventos adjuntos a ${hostId} suman ${sum}, más de 1 (${path}).` |
   | `W-BUCLE-SIN-PARAMETROS` | motor (#700) | `${nodeId}: loop marker with no loop in the scenario; it runs once.` | `${nodeId}: marcador de bucle sin loop en el escenario; se ejecuta una vez.` |
   | `W-MULTI-SIN-CARDINALIDAD` | motor (#701) | `${nodeId}: multi-instance task with neither instances in the scenario nor a numeric loopCardinality; it runs one instance.` | `${nodeId}: tarea multi-instancia sin instances en el escenario ni loopCardinality numérico; ejecuta una instancia.` |
   | `W-ERROR-SIN-PROBABILIDAD` | motor (#702) | `${nodeId}: error boundary event without errorProbability; it never fires on ${hostId}.` | `${nodeId}: evento de error adjunto sin errorProbability; nunca dispara sobre ${hostId}.` |

   `E-BUCLE-SIN-SALIDA` cita `elements.<id>.loop.probability`; `E-PROB-ERROR-SUMA` cita
   `elements.<hostId>` e imprime la suma como `String(Number(sum.toFixed(6)))` en los dos idiomas
   (punto como separador decimal, sin ceros al final). `core/` repite las dos comprobaciones antes
   del primer evento y lanza, con el código dentro del mensaje como sus otras guardas:
   `E-BUCLE-SIN-SALIDA: ${nodeId}: a loop with probability 1 and no loopMaximum never ends.` /
   `E-BUCLE-SIN-SALIDA: ${nodeId}: un bucle con probabilidad 1 y sin loopMaximum nunca termina.`
   y `E-PROB-ERROR-SUMA: ${hostId}: the error probabilities of its boundary events add up to ${sum}, more than 1.` /
   `E-PROB-ERROR-SUMA: ${hostId}: las probabilidades de error de sus eventos adjuntos suman ${sum}, más de 1.`

   Un campo nuevo en un elemento que no lo admite es `E-CAMPO-NO-APLICA` con una variante por
   campo, como `/solo-inicio`: `/solo-bucle` `only accepted on a task with a loop marker (${path}).`
   / `solo se admite en una tarea con marcador de bucle (${path}).`; `/solo-multi`
   `only accepted on a multi-instance task (${path}).` / `solo se admite en una tarea multi-instancia (${path}).`;
   `/solo-error` `only accepted on an error boundary event (${path}).` /
   `solo se admite en un evento de error adjunto (${path}).` Un `loop` sin `count` ni
   `probability`, o con los dos, es un error de esquema en `elements.<id>.loop` con el mensaje
   `declare exactly one of count or probability` / ``declara exactamente uno de `count` o `probability` ``
   (los nombres de campo entre comillas invertidas: un texto en español no lleva nombres de campo en inglés sueltos, #519).
7. **Formas del IR.** Cada parte añade miembros opcionales al IR, escritos solo cuando el elemento
   está presente, así que todo otro IR queda como está. Se nombran abajo. Un tipo de nodo nuevo
   llega en el mismo PR a todos los sitios que nombran los tipos de nodo: `NODE_CATEGORY` en
   `process-document.ts`, las etiquetas de tipo de nodo de `describe_process` (`NODE_TYPES` en
   `messages/en.ts`, `TIPOS_NODO` en `messages/es.ts`), y en la web `ClaseElemento` y
   `fieldsForKind` (`scenarioFields.ts`) y `TIPO_BPMN` (`ScenarioPanel.tsx`). En el panel, `throw`
   no ofrece ningún campo (#698), `errorBoundary` ofrece `errorProbability` y una tarea ofrece
   `loop` o `instances` cuando tiene ese marcador (#703 añade los controles).
8. **Ids de regla.** `SEMANTICS.md` recibe las reglas de cada parte con los ids dados aquí:
   R-MSG-1…2 y R-THR-1…3 (§ 9.2, #698), R-LOOP-1…6 (§ 4.1, #700), R-MI-1…6 (§ 4.2, #701),
   R-ERR-1…5 (§ 9.3, #702) y R-BND-15…19 (§ 9, después de R-BND-14, #702).

### 2. Inicio de mensaje, fin de mensaje, lanzamiento intermedio *none* y de mensaje (#698, implementado)

- **R-MSG-1 — Un inicio de mensaje es un inicio.** Un `bpmn:startEvent` con exactamente un
  `messageEventDefinition` (en línea o por referencia) es el nodo `start` del IR: un generador de
  casos con `interTriggerTimer`, `triggerCount` y `calendar`, su propio flujo y los avisos de § 10.
  El mensaje en sí no se simula: no hay emisor ni correlación, y los message flows siguen sin
  llevar tokens (R-PERF-3). Dentro de un subproceso embebido se aplana exactamente como un inicio
  interno *none* (R-PLAN-1, R-PLAN-2).
- **R-MSG-2 — Un fin de mensaje es un fin.** Un `bpmn:endEvent` con exactamente un
  `messageEventDefinition` es el nodo `end` del IR (R-EVT-4) y tiene su entrada en
  `process.byEndEvent`.
- **R-THR-1 — Un lanzamiento intermedio es un hito.** Un `bpmn:intermediateThrowEvent` sin
  disparador, o con exactamente un `messageEventDefinition`, es el nodo `throw` del IR. Un token
  que llega cuenta un `started` y un `completed` y sale en el mismo instante por su primer flujo de
  salida, con sus marcas OR: sin tiempo, sin recurso, sin sorteo, sin fila en el log de eventos.
  Cualquier otro disparador, o más de uno, sigue siendo `E-NOSOP` con la construcción
  `intermediateThrowEvent`.
- **R-THR-2 — Sin campos propios.** `resources` es `E-CAMPO-NO-APLICA` (R-REC-10) y los campos de
  llegada son `E-CAMPO-NO-APLICA` (R5), como en un fin. `processingTime`, `calendar` y `fixedCost`
  se aceptan y no cambian nada, como en un fin: sin tiempo y sin cobro, porque solo las filas de
  una actividad llevan `elementCost` (R-COST-3). El panel Simular no ofrece ningún campo en él.
- **R-THR-3 — Determinismo.** Un lanzamiento no sortea nada, así que no mueve ningún flujo. El
  mismo diagrama dibujado con eventos de mensaje o *none*, con los mismos ids y referencias de
  mensaje que se resuelven, da resultados idénticos byte a byte. Su salto de más añade un evento
  `enter`, que cambia el `seq` de los eventos posteriores del mismo instante (R-TOK-3): quitar un
  lanzamiento de una secuencia (unir sus dos flujos) deja igual todo otro número salvo que otro
  token llegue al mismo elemento, cola o join en ese instante exacto, y entonces los dos pueden
  intercambiar su lugar y con él los sorteos del flujo de ese elemento.
- **Resultados.** `elements[throwId]` cuenta pasos; sus duraciones son ceros exactos como las de un
  gateway, y `W-REPLICACIONES-SIN-OBSERVACIONES` no se le aplica. No hay degradación: no hay campo
  que pueda faltar.

### 3. Marcador de bucle estándar (#700, implementado)

**Perfil e IR.** `standardLoopCharacteristics` en una tarea o call activity soportada (en un
subproceso embebido sigue siendo `E-NOSOP` `loopMarker`). El nodo de la tarea recibe
`loop: { maximum?: number }`; `maximum` es `loopMaximum` leído del literal en bruto del XML (como
`cancelActivity`, R-BND-10) cuando, recortado, es un literal entero decimal ≥ 1 (`/^\d+$/`), y
falta en otro caso: ausente, `0`, un signo, una fracción o cualquier otro texto significa sin tope. `testBefore` y `loopCondition` se leen y se
ignoran, así que la primera iteración siempre corre: decide el `loop` del escenario, como las
probabilidades sustituyen a `conditionExpression` (R-PERF-4).

**Campo del escenario.** `elements[<tarea>].loop`, un objeto estricto con **exactamente uno** de:

- `count`: entero ≥ 1. La tarea corre exactamente `count` veces por entrada (menos si `maximum` es
  menor).
- `probability`: número en `[0, 1]`. Tras cada iteración completada corre otra con esta
  probabilidad, así que una tarea sin `maximum` corre `1/(1 − p)` veces en promedio.

Ninguno o los dos es un error de esquema. Una `probability` fuera de `[0, 1]` es `E-PROB-RANGO` en
`elements.<id>.loop.probability`; `probability: 1` sin `maximum` es `E-BUCLE-SIN-SALIDA`. `loop` en
un elemento sin marcador de bucle es `E-CAMPO-NO-APLICA`.

- **R-LOOP-1 — Cada iteración es una instancia de actividad.** La iteración 1 se habilita cuando
  llega el token. Cada iteración tiene su propio `activityInstanceId`, su propia solicitud de
  recurso encolada en orden FIFO por su propia habilitación (R-REC-3), su propia muestra de
  `processingTime` del flujo de la tarea, su calendario (R-CAL-4/5) y su `fixedCost` al
  completarse. Las unidades se liberan al final de cada iteración, así que otro token puede
  tomarlas antes de la siguiente (no hay retención).
- **R-LOOP-2 — La decisión.** Cuando la iteración `k` se completa: si `k` es igual a `count` o a
  `maximum`, el token sale; si no, en modo `probability` se sortea un uniforme `u` de
  `<taskId>#loop` y la iteración siguiente se habilita en el mismo instante si `u < p`. El modo
  `count` nunca sortea, y no se sortea cuando un tope ya decide. La iteración siguiente la habilita
  un evento nuevo del heap encolado en ese instante, así que `(t, seq)` (R-TOK-3) la ordena como a
  cualquier otra habilitación; no es una entrada nueva: no cuenta ningún flujo ni rearma ningún
  evento adjunto (R-LOOP-5). Con un evento de error adjunto a la tarea, el error se decide primero
  (R-ERR-2): si dispara, el bucle termina y no se sortea `#loop`.
- **R-LOOP-3 — Un token, un paso por los flujos.** El caso conserva un token en la tarea durante
  todo el bucle; sale por el primer flujo de salida tras la última iteración, así que los flujos
  de entrada y de salida cuentan una vez por entrada.
- **R-LOOP-4 — Resultados.** `elements[tarea].started`/`completed` cuentan iteraciones (las
  «Instancias iniciadas/completadas» de Bizagi); `processing`, `resourceWait`, `offHoursWait` y
  `queueLength` son por iteración; `fixedCostTotal = fixedCost × iteraciones completadas`. El log
  de eventos tiene un grupo de filas por iteración.
- **R-LOOP-5 — Los eventos adjuntos cubren todo el bucle.** El bucle está abierto desde la
  habilitación de la iteración 1 hasta que el token sale, y eso es lo que comprueba R-BND-4. Un
  temporizador adjunto se arma una vez por entrada, desde el `enabledAt` de la iteración 1
  (R-BND-2), antes del `done` de la propia iteración, así que un empate interrumpe (R-BND-7). Si
  interrumpe, cierra la iteración en curso como `interrupted` (R-BND-5) y no corre ninguna
  iteración más; si no interrumpe, dispara como mucho una vez por entrada. Un evento de error
  adjunto sortea por iteración completada (R-ERR-1) y, si hay error, no corre ninguna iteración
  más.
- **R-LOOP-6 — Terminate y parada.** La iteración abierta se trata como dicen R-EVT-6 y R-ARR-5; no
  corre ninguna iteración más. Las iteraciones de tiempo cero siguen contando para el presupuesto
  de R-TOK-7.
- **Degradación.** Sin `loop`: exactamente una iteración, como si no hubiera marcador, más
  `W-BUCLE-SIN-PARAMETROS`.

### 4. Tarea multi-instancia (#701, implementado)

**Perfil e IR.** `multiInstanceLoopCharacteristics` en una tarea o call activity soportada (en un
subproceso sigue siendo `E-NOSOP` `multiInstanceMarker`). El nodo de la tarea recibe
`multiInstance: { sequential: boolean; cardinality?: number }`. `isSequential` se lee del literal
en bruto del XML como `cancelActivity` (R-BND-10): ausente, `"false"` o `"0"` es paralela, `"true"`
o `"1"` secuencial, y cualquier otro literal es `E-NOSOP` `multiInstanceMarker`. `cardinality` es
el cuerpo de `loopCardinality` cuando, recortado, cumple `/^\d+$/` (`0` incluido); un signo
(`"+3"`, `"-2"`), una expresión o un cuerpo vacío lo dejan ausente. `completionCondition`, las entradas y salidas de
datos y `behavior` se ignoran.

**Campo del escenario.** `elements[<tarea>].instances`: una distribución (§ 3 de
`SCENARIO_FORMAT.md`). En cada entrada, `N = floor(max(0, x) + 0.5)` (redondeo de la mitad hacia
arriba). Precedencia: `instances` si se declara, si no `cardinality`, si no `N = 1`. `N` no tiene
tope: como `triggerCount`, un valor enorme cuesta lo que dice (R-TOK-7 cuenta eventos, no
instancias), y elegirlo es cosa de quien modela. `instances` en una tarea sin el marcador es
`E-CAMPO-NO-APLICA`.

- **R-MI-1 — Sorteo de N.** Una muestra de `instances` por entrada, de `<taskId>#instances`, antes
  de la duración de cualquier instancia. Con `cardinality` o con el valor por omisión no se sortea
  nada.
- **R-MI-2 — Paralela.** Las `N` instancias se habilitan en el instante de llegada en orden `1…N`:
  cada una es una instancia de actividad con su propia muestra de `processingTime` del flujo de la
  tarea, en ese orden. La habilitación de cada instancia toma su propio `seq`, en orden de
  instancia, así que sus solicitudes comparten `enabledAt` y siguen totalmente ordenadas por
  `(enabledAt, seq)` (R-REC-3, R-TOK-3: no hay desempate nuevo). Compiten entre ellas y con otros
  tokens.
- **R-MI-3 — Secuencial.** La instancia 1 se habilita en el instante de llegada y la instancia
  `k + 1` en el instante en que se completa la `k`, como una habilitación nueva (se encola detrás
  de las solicitudes que ya esperan); cada duración se muestrea al habilitarse su instancia.
- **R-MI-4 — Finalización.** El token sale por el primer flujo de salida en el instante en que se
  completa la última instancia. Con `N = 0` sale en el mismo instante: sin instancias, sin filas,
  sin `started`, sin eventos adjuntos armados y sin sorteo de plazo ni de error; los flujos sí
  cuentan.
- **R-MI-5 — Resultados.** `elements[tarea].started`/`completed` cuentan instancias; las
  estadísticas por instancia y las filas del log de eventos son por instancia;
  `fixedCostTotal = fixedCost × instancias completadas`. El caso conserva un token (R-TOK-2) y los
  flujos cuentan una vez por entrada. Oráculos calculados a mano: secuencial `N = 3`, `d`
  constante y sin recursos tarda `3d`; paralela `N = 3` con una unidad tarda `3d`, con tres
  unidades `d`.
- **R-MI-6 — Eventos adjuntos, terminate y parada.** La actividad está abierta desde la entrada
  hasta que el token sale (R-BND-4). Un temporizador adjunto se arma una vez por entrada, desde el
  instante de entrada y antes del `done` de cualquier instancia. Si interrumpe, cierra toda
  instancia abierta como `interrupted` (las unidades concedidas se liberan y las solicitudes en
  cola se descartan, R-BND-5), y las instancias secuenciales aún no habilitadas nunca se crean; si
  no interrumpe, dispara como mucho una vez por entrada. Un evento de error adjunto sortea por
  instancia completada (R-ERR-1); si hay error, toda otra instancia abierta se cierra como
  `interrupted`, no empieza ninguna instancia más y el token sale una vez, por el evento adjunto.
  `terminate` y la parada tratan cada instancia abierta como dicen R-EVT-6 y R-ARR-5.
- **Degradación.** Ni `instances` ni `cardinality`: una instancia, más `W-MULTI-SIN-CARDINALIDAD`.

### 5. Evento de error adjunto (#702, implementado)

**Perfil e IR.** Un `bpmn:boundaryEvent` con exactamente un `errorEventDefinition` (con cualquier
`errorRef` o sin él), interruptor (`cancelActivity` ausente, `"true"` o `"1"`), adjunto a una tarea
soportada o a un subproceso embebido del perfil, con al menos un flujo de salida y ninguno de
entrada. Cualquier otra cosa (no interruptor, otro literal, sin flujo de salida) sigue siendo
`E-NOSOP` `boundaryEvent`. Es un tipo de nodo nuevo, `errorBoundary`, con `attachedTo` = el id del
anfitrión y sin `incoming`; es alcanzable exactamente cuando lo es su anfitrión.

**Campo del escenario.** `elements[<evento adjunto>].errorProbability`: un número en `[0, 1]`
(`E-PROB-RANGO`). Es un nombre nuevo porque `probability` sigue siendo un campo de sequence flow
(R4, R-XOR-8). En cualquier otro elemento es `E-CAMPO-NO-APLICA`; `resources` en el evento adjunto
es `E-CAMPO-NO-APLICA` (R-REC-10); `processingTime`, `calendar` y `fixedCost` se aceptan y no
cambian nada, como en un evento de lanzamiento (R-THR-2), y `W-ELEMENTO-SIN-PARAMETROS` no se le
aplica (`W-ERROR-SIN-PROBABILIDAD` sí). Las `errorProbability` declaradas en los eventos de error
de un mismo anfitrión suman como mucho 1 (`E-PROB-ERROR-SUMA` por encima de `1 + 1e-9`). Un
anfitrión subproceso necesita al menos un flujo de entrada y uno de salida (§ 6); sin ellos el
evento adjunto sigue siendo `E-NOSOP` `boundaryEvent`.

- **R-ERR-1 — Cuándo se decide el error.** En un anfitrión tarea, en cada **finalización** de una
  de sus instancias de actividad (cada iteración de un bucle, cada instancia de una tarea
  multi-instancia); una instancia interrumpida, terminada o todavía en vuelo no decide nada. En un
  anfitrión subproceso, cada vez que un token del caso sale de él por una salida (un flujo hacia
  uno de sus fines internos, R-PLAN-1).
- **R-ERR-2 — Un sorteo por decisión.** Si al menos uno de los eventos de error del anfitrión
  declara `errorProbability`, se sortea un uniforme `u` de `<hostId>#error` por decisión; los
  eventos adjuntos se recorren en orden de documento y dispara el primero cuya `errorProbability`
  acumulada supera `u`; si ninguno lo hace, el token sigue su camino normal. Las probabilidades
  son cuotas de las finalizaciones, como las de un XOR (R-XOR-7), y hay un solo sorteo, tenga el
  anfitrión los eventos adjuntos que tenga. Cuando los valores declarados suman 1 con margen
  `1e-9` y el redondeo deja `u` por encima de la última suma acumulada, dispara el último evento
  adjunto con `errorProbability > 0` (la regla de redondeo de R-XOR-7); con una suma menor, una `u`
  por encima de ella significa que no hay error.
- **R-ERR-3 — Error en una tarea.** La instancia hizo su trabajo: cuenta `completed`, cierra con
  `status = "completed"`, entra a las estadísticas de duración, cobra su `fixedCost` y libera sus
  unidades al terminar, como siempre: no hay trabajo cancelado que reportar. El token sale por el
  primer flujo de salida del evento adjunto en lugar del del anfitrión (el flujo de salida del
  anfitrión no cuenta), con las marcas OR del token del anfitrión (R-BND-6). Con un bucle no corre
  ninguna iteración más; con una tarea multi-instancia, R-MI-6.
- **R-ERR-4 — Error en un subproceso.** El token que sale va al evento adjunto en lugar de al
  destino de la salida; el flujo de salida sí cuenta, porque el token llegó al fin interno. Todo lo
  del caso que siga dentro del subproceso se cancela como dice R-BND-17. Cuando el flujo sale
  también de subprocesos que lo contienen, decide primero el más interno, y un token enviado a su
  evento de error no salió de los demás.
- **R-ERR-5 — Resultados.** El evento adjunto cuenta un `started` y un `completed` por disparo, en
  el mismo instante, y no emite fila en el log de eventos; como un temporizador adjunto, no está
  sujeto a `W-REPLICACIONES-SIN-OBSERVACIONES`.
- **Degradación.** Un evento adjunto sin `errorProbability` nunca dispara (probabilidad 0), más
  `W-ERROR-SIN-PROBABILIDAD`. Si ningún evento adjunto del anfitrión la declara, no se sortea
  nada.

### 6. Temporizador adjunto a un subproceso embebido (#702, implementado)

**Perfil e IR.** El temporizador adjunto de R-BND-1 y R-BND-10, con las mismas condiciones, adjunto
a un subproceso embebido del perfil en lugar de a una tarea. Sigue siendo un nodo `timer` con
`attachedTo` = el id del subproceso (que tras el aplanado ya no es un nodo del IR). El IR gana
`subprocesses?: Record<subProcessId, { parent?: string; entryFlows: string[]; exitFlows: string[] }>`,
escrito solo cuando un evento adjunto (temporizador o error) está adjunto a un subproceso, y
entonces con todos los subprocesos embebidos del proceso: `entryFlows` son los flujos que el
aplanado redirigió hacia dentro del subproceso, `exitFlows` los que redirigió desde sus fines
internos hacia fuera, y `parent` el subproceso que lo contiene. Un nodo está **dentro** de un
subproceso cuando su `subprocessId` es ese subproceso u otro anidado en él (siguiendo `parent`). Un
mismo flujo puede entrar, o salir, de varios subprocesos anidados a la vez: se abren del más
externo al más interno y se dejan del más interno al más externo. Un flujo también puede ser la
salida de un subproceso y la entrada del siguiente (dos subprocesos aplanados seguidos): el token
sale primero, con su decisión de error (R-ERR-4), y entra solo si no fue enviado a un evento de
error, así que un subproceso en el que nunca entra no abre instancia ni sortea plazo. Un evento
adjunto a un subproceso sin flujo de entrada o sin flujo de salida sigue siendo `E-NOSOP`
`boundaryEvent`.

- **R-BND-15 — La instancia del subproceso.** Por caso: una instancia se abre cuando un token del
  caso cruza un flujo de entrada mientras el caso no tiene ninguna instancia abierta de ese
  subproceso (un token que cruza uno mientras está abierta se suma a ella). Sigue abierta mientras
  al menos un token del caso esté dentro —en un nodo de dentro, retenido por una actividad o un
  join de dentro, o viajando por un flujo cuyo destino está dentro— y se cierra cuando el último
  sale por un flujo de salida, o cuando el caso muere.
- **R-BND-16 — El plazo.** Se arma al abrirse la instancia, con una muestra de `processingTime` del
  flujo propio del evento adjunto, 24×7 salvo que el evento declare `calendar` (R-BND-3), y solo
  dispara si esa instancia sigue abierta (R-BND-4, R-BND-9). Su evento se encola al abrirse,
  antes que todo lo que la instancia agenda, así que un plazo exactamente igual al trabajo dispara
  (R-BND-7, R-BND-13).
- **R-BND-17 — Interruptor.** Todo lo del caso que está dentro del subproceso se cancela en el
  instante del disparo: toda instancia de actividad abierta cierra como `interrupted` con la
  contabilidad de R-BND-5 (unidades concedidas liberadas y solicitudes en cola descartadas, costo
  por hora hasta ese instante, sin `fixedCost`, `started` sin `completed`); las habilitaciones
  pendientes de nodos de dentro se descartan; los contadores de joins AND/OR y las carreras de
  event-based gateways de dentro se descartan; las instancias de subprocesos anidados se cierran y
  sus plazos se descartan; las iteraciones de bucle y las instancias de multi-instancia que
  faltaban nunca corren. El caso pierde esos tokens, y un token sale por el primer flujo de salida
  del evento adjunto con las marcas OR del token que abrió la instancia. El tiempo ocupado de cada
  fila termina en su `observedUntil`, así que nada se cuenta dos veces en costos ni en
  utilización.
- **R-BND-18 — No interruptor.** Dispara como mucho una vez por instancia y añade un token sin
  marcas OR (R-BND-11, R-BND-12); el subproceso sigue corriendo.
- **R-BND-19 — Resultados.** Como R-BND-6: el evento adjunto cuenta un `started` y un `completed`
  por disparo y no emite fila; las instancias canceladas conservan sus propias filas con
  `status = "interrupted"`. `elements[<subproceso>]` sigue sin admitir parámetros
  (`E-SUBPROC-PARAMETRO`, R-PLAN-3); el evento adjunto tiene su propio id.
- **Degradación.** Sin `processingTime` en el evento adjunto: nunca dispara, con el
  `W-BORDE-SIN-TIEMPO` que ya existe, que nombra al subproceso como anfitrión.

### 7. Consecuencias

- `SCENARIO_FORMAT.md` § 2.5 lista `loop`, `instances` y `errorProbability` como especificados, y
  cada PR que los implementa pasa su fila a implementada, con el esquema zod,
  `docs/scenario.schema.json` y la plantilla de hoja de cálculo (#449) donde #703 lo indique.
  `version` sigue en `1`.
- `SEMANTICS.md` § 2, § 3, § 17 y § 18, `BIZAGI_PARITY.md` y sus versiones en español se
  actualizan en cada parte. Ninguna de estas semánticas se ha comprobado contra una corrida de
  Bizagi Modeler: `BIZAGI_PARITY.md` pone la multi-instancia entre lo que Bizagi no simula, y Lila
  la simula desde 1.0 por decisión del dueño, sin una corrida publicada con la que comparar.
- El soporte en el outline y en `edit_process` que #639 pide por elemento (#631) no forma parte de
  estas partes salvo que su issue lo diga; la paleta web y el menú contextual ya dibujan estos
  elementos.
- Techos, todos deliberados: el mensaje es una etiqueta, nunca una correlación; el error es una
  probabilidad por finalización, nunca un código de error emparejado con un evento de fin de
  error; un subproceso que tras el aplanado sale una vez por rama paralela (R-PLAN-1) decide su
  error una vez por salida; los marcadores de bucle y de multi-instancia en un subproceso esperan
  a un usuario que los necesite.

*(pruebas: `packages/engine/test/message-throw-events.test.ts` para § 2; `packages/engine/test/error-boundary-subprocess.test.ts` para § 5 y § 6; cada parte posterior nombra las suyas)*

---

## ADR-034 — RM-02: el formato de mapas (`maps/`, el mapa de macroprocesos dibujado)

**Estado:** Aceptada (2026-12-08) como contrato de las sesiones de paridad con ADONIS; las
decisiones del dueño aún pendientes están en § 14 del contrato. Sin implementar. Se apoya en
ADR-029 y ADR-032.

RM-01 reservó `maps/` y dejó su esquema a un contrato posterior. `docs/es/MAPS_FORMAT.md` lo fija:

- **Un archivo por mapa**, `maps/<id>.json`, que se descubre listando y que el manifiesto no
  nombra. Un mapa obliga a la versión 3 del repositorio, y la versión del repositorio se queda en
  la 3: 2.0.0-alpha.2 conserva `maps/` byte a byte en cada guardado en el sitio (los caminos que las descartan están en RM-02 § 9.3). Cada mapa
  lleva su propio `formatVersion`; un lector rechaza solo el mapa más nuevo, lo conserva byte a
  byte y abre el repositorio.
- **Nodos** `group` (opcionalmente `management`/`core`/`support`), `process` y `label`, anidados
  por `parent`, con geometría absoluta en unidades de BPMN DI; el orden de pintado es jerárquico
  (los descendientes de un nodo encima de él, el orden del arreglo entre hermanos). **Enlaces** de
  un solo tipo, `flow`, pintados encima de todos los nodos, son dibujos y nunca llegan a la
  semántica del motor. Los colores son fichas de una paleta, nunca colores del tema.
- **Un nodo de proceso apunta a una sola cosa por id** — un proceso (`processes[].id`) o un
  submapa — o a nada (un macroproceso marcador de posición). Un nodo con destino muestra el nombre
  actual del destino.
- **El mapa se dibuja y se guarda; el árbol de procesos sigue siendo derivado.** Ninguna regla los
  relaciona, así que no pueden contradecirse.
- **`mapIndex` derivado**, nunca persistido, aparte del índice de usos del catálogo. Los destinos
  sin resolver y los ciclos entre mapas se conservan, se informan (`W-MAPA-*`) y se muestran rotos;
  nunca se rechazan. Borrar un proceso que un mapa muestra se rechaza con `E-PROCESO-EN-USO` salvo
  que quien llama pase `removeReferences`, que convierte sus nodos en marcadores con nombre en la
  misma escritura — una sola regla para la app y para los agentes; borrar un mapa en uso es
  `E-MAPA-EN-USO`.
- **Requisito previo:** las entradas conservadas deben sobrevivir a todas las rutas de guardado
  (lo especifica RM-04, ADR-036) antes de cualquier código de mapas, y no se publica ninguna
  versión que lea la versión 3 antes de que esté: 2.0.0-alpha.2, nunca publicada, las descarta al
  cambiar de contenedor, en un *Guardar como* sin ellas y al guardar en el navegador tras una
  recarga (#769).
- **Editor:** diagram-js directamente (ya incluido, MIT), con un renderizador SVG puro del motor
  para todo uso de solo lectura; React Flow y un diagrama BPMN usado como mapa se compararon y se
  descartaron, y un editor escrito a mano queda como alternativa.

Consecuencias: no cambia ninguna salida existente (documentos de proceso, RACI, resultados, usos
del catálogo, escrituras de la CLI y el MCP) salvo que borrar un proceso al que apunta un mapa se
rechaza sin `removeReferences`; códigos nuevos `E-PROCESO-EN-USO`, `E-MAPA-EN-USO` y los avisos
`W-MAPA-ELEMENTO`, `W-MAPA-PROCESO-AUSENTE`, `W-MAPA-SUBMAPA-AUSENTE`, `W-MAPA-CICLO`,
`W-MAPA-PADRE`, `W-MAPA-ENLACE`. El armazón de la app tiene que aprender a mostrar en el lienzo
algo que no es un proceso BPMN.

---

## ADR-035 — RM-03: tipos de catálogo para puestos, personas, riesgos, controles y KPI

**Estado:** Aceptada (2026-12-08) como contrato de las sesiones de paridad con ADONIS; las
decisiones del dueño aún pendientes están en § 15 del contrato. Sin implementar. Amplía ADR-032.

RM-01 reservó los nombres de tipo `position`, `person`, `risk`, `control` y `kpi` y dejó sus
campos a contratos posteriores. `docs/es/CATALOG_TYPES.md` los fija:

- **El mismo mecanismo, la misma versión.** Cada uno es un objeto de catálogo
  `catalog/<tipo>/<id>.json` con el sobre de RM-01. La versión del repositorio se queda en la 3: no
  hay tipo de archivo, directorio, miembro del manifiesto, extensión BPMN ni campo de escenario
  nuevos.
- **Organización:** una persona ocupa puestos, un puesto está en una unidad y desempeña roles; no
  hay `reportsTo` (la línea de reporte se deriva del árbol de unidades y de `position.head`). La
  propiedad sigue apuntando a un rol. Una `person` guarda un nombre y sus puestos, nada más, y no es
  un usuario.
- **Evaluación de riesgos:** una escala explícita por repositorio como objeto `risk-scale` (un tipo
  nuevo); probabilidad e impacto inherentes y residuales como campos planos del riesgo; lo que falta
  no es cero; ninguna operación deriva ni rebaja un valor residual. Riesgo → controles se guarda en
  el riesgo. Un riesgo, control o KPI de un proceso entero es el `lila:*Ref` que ya existe, sobre el
  `bpmn:process`.
- **KPI:** solo la definición (unidad, meta, dirección, frecuencia, tipo de fuente); las
  mediciones esperan a su propio contrato, con `records/kpi-observation/` reservado (lo fija
  ADR-037).
- **Rol ↔ pool de simulación (LILA-096):** `role.poolLinks`, del lado del catálogo, para que los
  escenarios, sus revisiones y los resultados queden idénticos byte a byte. Nada crea capacidad
  automáticamente.
- **Referencias:** campos de referencia con listas en el índice de usos y en el borrado seguro; las
  escrituras del motor rechazan un id que añaden a un campo de referencia del catálogo cuando no
  nombra ningún objeto; una sola tabla (§ 2.6 del contrato) decide si un archivo queda excluido, se
  carga de solo lectura o es editable — los cuatro tipos de A1 leen sus campos de siempre como
  antes, y un objeto de los tipos nuevos nunca se excluye por un campo de tipo.

Consecuencias: ningún código público `E-` nuevo (los rechazos son motivos de `LILA-CATALOG`);
cuatro avisos de catálogo nuevos (`W-REF-DUPLICADA`, `W-RIESGO-FUERA-DE-ESCALA`,
`W-RIESGO-EVALUACION-INCOMPLETA`, `W-ENLACE-POOL`) y `W-REF-SIN-CATALOGO` ampliado a los campos de
los objetos. `updateCatalogObject` empieza a rechazar un `unitRef`, `parentRef` u `ownerRef` que
añade y que no nombra ningún objeto (#761).

---

## ADR-036 — RM-04: adjuntos (bytes de archivos dentro de un repositorio)

**Estado:** Aceptada (2026-12-08) como contrato de las sesiones de paridad con ADONIS; las
decisiones del dueño aún pendientes están en § 19 del contrato. El punto 3 y los límites de archivo
del punto 6 están construidos (#814–#819). Los adjuntos mismos, no (épica #913). Precisa § 6 del
contrato de ADR-032.

Nota (2026-12-22): enmendada por ADR-038: lo que un archivo puede ocupar una vez descomprimido, los
nombres que una carpeta no puede tener, la marca de archivo descargado y dónde guarda el navegador un
archivo añadido y no guardado.

Contexto: RM-01 (ADR-032) especificó los adjuntos en § 1.2, § 1.5, § 5 y § 6, pero el lote A1 no
construyó ni ellos ni el diseño de almacenamiento que suponían (un almacén de conjuntos de cambios
y una copia de trabajo en IndexedDB). 2.0.0-alpha.2 conserva el campo `attachment` de un documento
y las entradas bajo `attachments/` cuando guarda en el sitio, y descarta en silencio todas las
entradas conservadas cuando guarda una copia entre una carpeta y un `.lila` o en otra carpeta, en
un *Guardar como* al que no se le pasan (tras reiniciar, tras restaurar una copia de recuperación,
cualquier llamador del motor, el original incluido), tras una recarga del navegador o sobre un
archivo que no puede volver a leer (#769).
`docs/es/ATTACHMENTS.md` lo fija:

1. Solo los objetos `document` llevan bytes, un adjunto cada uno, en
   `attachments/<sha256>[.<ext>]`; el repositorio se queda en la versión 3.
2. Los bytes de los adjuntos se quedan junto al documento (`LilaPreserved.entries`), nunca dentro.
   El proceso principal de escritorio los guarda y prepara los nuevos en su carpeta de datos; el
   navegador mantiene su espejo de `localStorage` para el documento y añade un almacén IndexedDB
   para todas las entradas conservadas del proyecto abierto.
3. Toda entrada conservada sobrevive a todas las rutas de guardado: un guardado es en el sitio o una
   copia que lleva cada entrada conservada byte a byte, y escribe cada objeto y mapa sin cambios con
   los bytes con que se leyó. Esta regla cubre los adjuntos, los mapas de ADR-034 y cualquier otra
   entrada conservada. Las entradas conservadas de una carpeta son los archivos que el lector no
   cargó, nunca basura; una copia a una carpeta cuyos nombres coinciden tras plegar mayúsculas y
   normalizar a NFC se rechaza (`E-NOMBRE-DUPLICADO`).
4. Un guardado en el sitio quita una entrada solo si un documento cargado se refería a ella en la
   línea base, ya nada se refiere a ella y (en una carpeta) un listado nuevo no encuentra ningún
   archivo que lo haga. Ante cualquier duda se conserva.
5. Los tamaños se comprueban al abrir; el hash se verifica siempre que se usan o se copian los
   bytes. Una discrepancia impide entregar el archivo, nunca una copia del repositorio.
6. Un `.lila` debe quedar por debajo de 2.147.483.648 bytes y de 65.535 entradas: escritores y
   lectores lo rechazan más allá (`E-LIMITE-ARCHIVO`), y un guardado cuya lectura del archivo
   existente falla se rechaza. `limits` tiene un tope de 1 GiB por miembro.
7. La CLI adjunta, quita y extrae; el servidor MCP solo lee metadatos.
8. No se publica ninguna versión que lea la versión 3 hasta que toda entrada conservada sobreviva a
   todas las rutas de guardado.

Consecuencias: cuatro canales IPC nuevos en el escritorio, una carpeta de preparación, una copia de
recuperación que registra su origen, un almacén IndexedDB de entradas conservadas en el navegador,
y los códigos públicos `E-ADJUNTO` (con motivos), `E-LIMITE-ARCHIVO` y `E-NOMBRE-DUPLICADO`. Las
exportaciones no cambian. Quedan fuera los documentos versionados, la búsqueda dentro de los
adjuntos y las vistas previas que no sean imágenes rasterizadas.

---

## ADR-037 — RM-05: mediciones de KPI

**Estado:** Propuesta (2026-12-22) como contrato de la épica de KPI (#911); las decisiones del dueño
aún pendientes están en § 18 del contrato. Sin implementar. Completa ADR-035 y enmienda ADR-029.

ADR-035 definió el objeto `kpi` y dejó sus valores a este contrato. `docs/es/KPI_MEASUREMENTS.md` los
fija:

1. **Un archivo por KPI**, `records/kpi-observation/<id del kpi>.json`, con una medición por línea. Un
   archivo por medición ocupa unas 40 veces más y choca con el límite de entradas de un `.lila`. El
   repositorio se queda en la versión 3.
2. **No están detrás de la elección de los registros de calidad.** ADR-029 hace opcional `records/`
   porque auditorías y hallazgos son flujo de trabajo. Una medición es un número con fecha que el
   usuario escribió o importó. El interruptor abarca solo los registros de calidad (épica #919); la
   advertencia sobre dos personas editando dos copias se queda. Este contrato posee solo
   `records/kpi-observation/`.
3. **La identidad es KPI, lugar y fecha**, sin id generado, así que importar dos veces la misma hoja no
   cambia nada. Un valor distinto para la misma identidad se rechaza salvo que se elija reemplazar; dos
   valores distintos encontrados en un archivo son un conflicto y no dan valor.
4. **`manual` y `observed` se almacenan; `simulated` se deriva** de una corrida guardada cada vez y
   nunca se almacena. La elige `lastSavedRun` y la fecha el `savedAt` opcional, ambos de #924,
   exactamente como en Resultados. Un costo, una duración o un recurso que nadie escribió no da valor, no
   un 0.
5. **Estado** (`met`, `near`, `missed`) a partir de la meta y una sola tolerancia absoluta, para
   `higher`, `lower` y `target`. Un valor ausente nunca es 0; la falta de valor y la de estado llevan
   cada una su motivo. Un valor se marca como antiguo tras un período entero sin uno nuevo, o cuando su
   corrida ya no es vigente.
6. **Nada se convierte ni se combina.** Una medición conserva la unidad en que se tomó.
7. **Sin nombres de personas:** el responsable es un rol (`kpi.ownerRef`), y una medición no tiene
   autor.

Consecuencias: el tipo `kpi` gana `tolerance`, `metric` y `scenario`; el código público `E-MEDICION`
(con motivos) y cinco avisos (`W-MEDICION-SIN-KPI`, `W-MEDICION-DUPLICADA`, `W-MEDICION-CONFLICTO`,
`W-MEDICION-AMBITO`, `W-KPI-METRICA`). Borrar un KPI que tiene mediciones se rechaza salvo que quien
llama lo pida; borrar un proceso las conserva. Quedan fuera objetivos, iniciativas, cuadros de
mando, ingesta, agregación y umbrales libres.

---

## ADR-038 — RM-04 enmendado: archivos hostiles, nombres de carpeta, archivos descargados

**Estado:** Propuesta (2026-12-22) como contrato de la épica de adjuntos (#913); las decisiones del
dueño están en § 19 del contrato. Sin implementar. Enmienda ADR-036.

ADR-036 se escribió sobre 2.0.0-alpha.2, antes de que las entradas conservadas sobrevivieran a una
copia. `docs/es/ATTACHMENTS.md` describe ahora lo que construyeron #814–#819 y #845, y fija lo que
dejaron abierto:

1. **Lo que un archivo ocupa una vez descomprimido tiene una cota.** Hoy un `.lila` de 1,1 MB hecho
   a mano reserva 525 MB, y nada lo detiene. Antes de inflar o copiar nada, un lector suma el mayor
   de los dos tamaños de cada registro y rechaza 2.147.483.648 bytes o más (`E-LIMITE-ARCHIVO`,
   `reason: 'inflated'`); dos registros que se solapan, o que tienen el mismo nombre, son un archivo
   dañado (`E-ARCHIVO-DANADO`). El escritor respeta el mismo total. El archivo nunca se toca, y se
   abre como proyecto de carpeta una vez descomprimido.
2. **Una copia a una carpeta rechaza un nombre que ninguna carpeta puede tener** (U+0000; un
   segmento de más de 255 bytes; un último segmento de más de 205, que deja sitio a los nombres
   temporales) antes de escribir nada, con `LILA-ENTRY-PATH`.
3. **Lo que el escritorio abre o exporta de un repositorio se marca como descargado** (cuarentena de
   macOS, `Zone.Identifier` de Windows), porque la lista de extensiones sola no detiene una macro en
   un archivo ODF ni un script en un SVG. Abrir algo que no se puede marcar se rechaza
   (`not-marked`); una exportación lo dice.
4. **`file` debe nombrar una entrada cuyo hash es `sha256`; su extensión no tiene que ser la de
   `name`.** La extensión de la entrada decide qué abre el archivo, así que un `name` como
   `report.pdf.exe` es inofensivo y el archivo sigue siendo utilizable.
5. **En el navegador, un archivo añadido y no guardado está solo en memoria.** El espejo del documento
   tiene el último proyecto guardado, así que los bytes almacenados antes de un guardado serían de un
   campo que una recarga no restaura.
6. **Los dos escritores reciben las entradas preparadas y la base, e informan** de lo que escribieron,
   quitaron, dejaron fuera y encontraron dañado. Sin base no se quita nada. Una entrada cuyos bytes ya
   no corresponden a su nombre se sustituye cuando se añade otra vez el archivo correcto; ninguna
   otra se reescribe.
7. **Un archivo exportado y una copia sin archivos adjuntos nunca caen sobre el repositorio
   abierto**, decidido por identidad de archivo.

Comprobado en las versiones publicadas: lo que protege de ellas a los adjuntos es la versión 3, porque
ninguna la puede abrir. Un *Guardar como* de 1.0.x sobre un archivo así lo sustituye entero, tras la
pregunta del propio sistema, y ninguna regla de aquí puede cambiarlo.

Consecuencias: ningún código público nuevo; un motivo nuevo de `E-ADJUNTO`. Un proyecto real que
descomprimido ocupa 2 GiB o más y que hoy abre se rechaza; una vez publicada, esa cota no se puede
mover sin que haya archivos que una versión abre y otra rechaza. Los nombres que solo Windows
rechaza, en entradas conservadas que no son adjuntos, quedan para un issue propio.

---

## ADR-039 — Proveedores, clientes y unidades externas: un segundo namespace BPMN, y todo lo demás derivado

**Status:** Proposed (2026-12-22) como contrato de la épica de SIPOC e impacto (#912); las decisiones
del dueño están en § 16 del contrato. Sin implementar. Enmienda ADR-014.

Un SIPOC necesita dos relaciones que Lila no tiene, y «quién está fuera» en una unidad.
`docs/es/SIPOC_AND_IMPACT.md` (RM-06) fija:

1. **Los proveedores y clientes son referencias en el `bpmn:process`** a un rol o una unidad:
   `lilasipoc:supplier` y `lilasipoc:customer`, con `type` y `ref`. BPMN → catálogo, como toda
   referencia.
2. **Viven en un namespace nuevo,** `https://lila-modeler.org/schema/bpmn/sipoc/1`, prefijo
   `lilasipoc`. Ejecutado en 1.0.0, 1.0.2 y dos alphas: un elemento nuevo bajo `lila:` se descarta
   sin decir nada cuando el lienzo de cualquiera de ellas guarda el archivo (el motor de 1.0.0 lo
   rechaza, el de 1.0.2 lo conserva), y uno en un namespace que no conocen se conserva al abrir,
   editar y guardar. Por eso **no se añade ningún tipo de elemento a un namespace que una versión
   publicada ya conoce**; el crecimiento aditivo de ADR-014 terminó con 1.0.0. La alternativa, que
   las apps anteriores rechacen el archivo, pediría una versión de repositorio nueva y no protegería
   un `.bpmn` suelto. No se eligió un solo elemento genérico (`relation`, `type`, `ref`) para toda
   relación posterior: solo ayuda si todas tienen esa forma, cosa que nadie sabe aún, y un namespace
   hermano cuesta un descriptor.
3. **`external: true` en una unidad** significa fuera de la organización. Las unidades bajo ella
   también son externas, y un rol lo es cuando lo es su unidad. Derivado, nunca escrito; sin tipo
   «socio».
4. **La tabla SIPOC es derivada**, una por `bpmn:process`, con un solo orden normativo de las tareas.
   Las entradas no se atan a los proveedores, ni las salidas a los clientes.
5. **El informe de impacto es derivado**: de lo referenciado a quien lo referencia, paso a paso.
   Directo es un paso. Cada cosa aparece una vez, con todo lo que lleva a ella; los ciclos se listan y
   lo que no se pudo leer se dice. Aquello de lo que un rol es dueño se lista y no se sigue. Nunca se
   llega a personas.

Consecuencias: la versión del repositorio sigue siendo 3. El borrado seguro y «dónde se usa» ven las
referencias nuevas; una alpha anterior no, y borra sin preguntar una unidad así, lo que deja una
referencia sin resolver y no pierde nada. La hoja `unit` gana una columna. Un aviso de lint nuevo,
`W-UNIDAD-EXTERNA`.

---

## ADR-040 — Tipos de mapa: objetos del catálogo en los mapas, y relaciones que nunca se dibujan a mano

**Estado:** Propuesto (2026-12-22) como contrato de la épica de mapas de documentos y de aplicaciones
(#916); las decisiones del propietario están en § 24 del contrato. Sin implementar. Se apoya en ADR-034,
ADR-035 y ADR-039.

Los documentos y sistemas de la organización ya están en el catálogo; falta dibujarlos.
`docs/es/MAP_KINDS.md` (RM-07) fija:

1. **Ni un segundo editor ni un formato nuevo.** Un mapa puede llevar un `kind` (`documents`,
   `applications`), y un cuarto tipo de nodo, `object`, representa un objeto del catálogo por tipo e id.
   El tipo de mapa solo decide qué ofrece la app. Ejecutado en 2.0.0-alpha.8: no dibuja ninguno, lo dice y
   los vuelve a escribir, así que el `formatVersion` del mapa sigue en 1 y el del repositorio en 3.
2. **De qué depende un sistema es un campo del sistema**, `dependsOnRefs`, así que lo tienen dónde se usa,
   el borrado seguro, el impacto, las tablas, Excel, la CLI y MCP. Guardado en el dibujo no estaría en
   ninguno. Los ciclos se aceptan; que un sistema dependa de sí mismo, no.
3. **Las relaciones se derivan y nunca se guardan en un mapa**: qué proceso usa un objeto sale del BPMN, las
   dependencias del campo. No se puede dibujar a mano una flecha hacia un objeto, así que toda línea en uno
   es un hecho registrado.
4. **El grupo de un documento es el grupo en que se dibuja**, una opinión de cada mapa.
5. **Un registro de tres tablas en el motor** —tipos de mapa, tipos de objeto, relaciones—. Productos y
   datos (#917) añaden y amplían filas y no cambian ninguna regla; una app sin una fila conserva lo que no conoce.
6. **Mostrar un objeto en un mapa cuenta como uso al borrarlo**, y no como razón para que exista.

Consecuencias: la hoja `system` gana dos columnas; todo lo demás son los mismos bytes en un repositorio que
no usa nada de esto. Avisos nuevos `W-MAPA-TIPO`, `W-MAPA-OBJETO-TIPO`, `W-MAPA-OBJETO-AUSENTE` y
`W-SISTEMA-DEPENDENCIA`. Una alpha anterior borra sin preguntar un objeto que un mapa muestra, lo que deja
una referencia sin resolver y no pierde nada.

---

## ADR-041 — Productos y entidades de datos: dos tipos de catálogo, y quién los produce o los usa

**Estado:** Propuesto (2026-12-22) como contrato de la épica de mapas de productos y de datos (#917); las
decisiones del propietario están en § 21 del contrato. Sin implementar. Se apoya en ADR-035, ADR-039 y
ADR-040.

`docs/es/PRODUCTS_AND_DATA.md` (RM-08) fija:

1. **Un solo tipo, `product`, para productos y componentes.** Un componente es un producto que es parte de
   otro. `componentRefs`, en el producto que contiene, forma un grafo con partes compartidas y sin ciclos, y
   sin cantidades.
2. **Un tipo `data-entity`** con una lista legible, `dataFields` (un nombre y una descripción), y `relatesTo`
   (otra entidad y unas palabras). Sin tipos de dato, claves, longitudes ni cardinalidad formal: no es una
   herramienta de diseño de bases de datos.
3. **Las dos listas son líneas de texto en una celda** de la hoja cuando eso se lee de vuelta exacto, y JSON
   cuando no.
4. **Un proceso o una tarea los produce o los usa**, con `lilaobjects:makes` y `lilaobjects:uses` en un segundo
   espacio de nombres hermano. Ejecutado de nuevo: en `lila:` las apps publicadas los pierden al guardar. Los
   objetos de datos de BPMN no intervienen. La tabla SIPOC lista lo producido y lo usado entre las salidas y
   las entradas.
5. **El mapa de productos y el de datos son filas** del registro de ADR-040. Cambió una frase de RM-07: un tipo
   que es extremo de dos filas que salen de un proceso tiene dos números.

Consecuencias: el libro de todo el catálogo gana dos hojas; todo lo demás son los mismos bytes en un
repositorio que no usa nada de esto. Un aviso nuevo, `W-PRODUCTO-CICLO`. Una alpha anterior muestra los dos
tipos en solo lectura y los conserva; no ve a qué se refieren, así que puede dejar una referencia sin resolver.
En toda app publicada antes de esto, cambiar el tipo de una tarea, o cortarla y pegarla, quita sin decir nada las
referencias de esa tarea. Las versiones se quedan: es una edición de ese mismo elemento.

---

## ADR-042 — Versiones de un proceso: copias congeladas bajo `records/`, y un estado que es solo una etiqueta

**Status:** Proposed (2026-12-22) como contrato de la épica de versiones (#918); las decisiones del
dueño están en § 16 del contrato. Sin implementar. Enmienda ADR-029.

Una sola persona necesita saber qué cambió, volver atrás y decir qué versión es la que hay que seguir.
`docs/es/VERSIONS.md` (RM-09) fija:

1. **Una versión es una copia congelada** del diagrama y los escenarios de un proceso, hecha solo por un
   comando explícito. Su id nunca depende de su nombre ni del slug. Las corridas, los nombres del
   catálogo y los adjuntos no están en ella: las referencias se resuelven al catálogo de hoy, y el
   documento lo dice.
2. **Vive en `records/process-version/`**: una ficha con lo que puede cambiar, y una carpeta con los
   archivos congelados, cuyo SHA-256 está en la ficha. Ejecutado en alpha.3 y alpha.8: bajo `versions/`
   o `processes/<slug>/versions/`, copiar una carpeta pierde los archivos sin decir nada; bajo `records/`
   todas las rutas los conservan. El resumen detecta un cambio; no es prueba contra una manipulación.
3. **Los estados son etiquetas**: borrador, en revisión, liberada, archivada, con un «válida hasta»
   opcional que solo avisa. Una versión liberada por proceso. No prueban una aprobación, no se recoge
   ningún nombre, y solo una versión tiene estado. ADR-029 lo ponía en `process.json`; ese archivo sigue
   reservado, sin él.
4. **Recuperar nunca pierde el borrador de trabajo en silencio**: primero se guarda como versión, o quien
   llama dice que se puede descartar.
5. **La comparación es por id de elemento** sobre el modelo BPMN, no sobre su texto: lo que cambió de
   significado, aparte de lo que solo se movió. Los resultados se comparan aparte, con el `compare()` que
   ya existe, para las corridas que simularon exactamente lo que contiene la versión.

Consecuencias: la versión del repositorio sigue siendo 3, y nada cambia en un proyecto sin versiones. Un
archivo compartido lleva sus versiones antiguas, incluido el texto borrado, y la app lo dice al crear una.

---

## ADR-043 — Registros de calidad: un archivo cada uno, apagados por defecto y nunca parte del modelo

**Status:** Proposed (2026-12-22) como contrato de la épica de registros de calidad (#919); las decisiones
del dueño están en § 16 del contrato. Sin implementar. Enmienda ADR-029.

ADR-029 dejó sitio para registros de calidad opcionales. `docs/es/QUALITY_RECORDS.md` (RM-10) fija:

1. **Tres tipos**, auditoría, hallazgo y acción, un archivo JSON por registro en `records/quality-audit/`,
   `records/quality-finding/` y `records/quality-action/`. Cada relación se guarda una vez, en el registro
   que viene después.
2. **El interruptor es un archivo, `records/quality.json`, y apagado es que no esté.** Ejecutado en alpha.3 y
   alpha.8: un miembro nuevo del manifiesto lo pierde cada guardado sin decir nada; un archivo bajo
   `records/` lo conservan todos. Apagar oculta y nunca borra, y la CLI y el servidor MCP dan entonces
   números y ningún contenido.
3. **Los estados son etiquetas**, con unas pocas fechas; vencido se calcula a partir de una fecha que se da.
   Sin historial, sin firma, sin nombre de una persona y sin afirmar nada sobre una norma. Quien responde es
   un rol.
4. **Un registro no cambia nada, y nada cambia un registro.** Borrar lo que nombra no se rechaza y dice
   cuántos registros pierden su destino. La única excepción es el documento que guarda su evidencia, cuyo
   archivo se perdería: borrarlo, o quitar o reemplazar su archivo, pregunta antes, y también con cualquier
   documento con adjunto mientras un archivo de registro no se pueda leer.
5. **La evidencia es un `document`** del catálogo, con los adjuntos de RM-04 tal como son.
6. **Una copia sin registros** deja fuera esos archivos y el interruptor, y lista los documentos de evidencia
   que se quedan. Ningún documento, hoja o informe existente gana un registro.

Consecuencias: la versión del repositorio sigue siendo 3. Dos personas que editan dos copias siguen teniendo
que juntarlas ellas mismas, y la app lo dice antes de encenderlo.

---

## Ver también

- `LILA_MODELER_ESTRUCTURA.md` — documento de estructura completo (fuente de verdad de todas las ADR de este archivo).
- `docs/BIZAGI_PARITY.md` — tabla de paridad referenciada por ADR-021.
- `docs/BPMN_EXTENSION.md` — implementación operativa de ADR-012 y ADR-014.
- `docs/RESULTS_FORMAT.md` — implementación operativa de la parte de calendarios/utilización de ADR-016.
- `docs/PROJECT_FORMAT.md` — implementación operativa de ADR-018 y ADR-027 (la carpeta de proyecto y el contenedor `.lila`).
- `docs/es/REPOSITORY_CONTRACT.md` — contrato operativo de ADR-032 (repositorio versión 3, objetos de catálogo, identidad, almacenamiento por objeto).
- `docs/es/MAPS_FORMAT.md` — contrato operativo de ADR-034 (RM-02: `maps/`, el mapa de macroprocesos dibujado).
- `docs/es/CATALOG_TYPES.md` — contrato operativo de ADR-035 (RM-03: puestos, personas, riesgos, controles, KPI, escalas de riesgo y `role.poolLinks`).
- `docs/es/ATTACHMENTS.md` — contrato operativo de ADR-036 (RM-04: adjuntos — el campo, la entrada,
  los límites, el almacenamiento por front end, la recuperación — y las entradas conservadas en
  todas las rutas de guardado), enmendado por ADR-038 (archivos hostiles, nombres de carpeta,
  archivos descargados).
- `docs/es/KPI_MEASUREMENTS.md` — contrato operativo de ADR-037 (RM-05: mediciones de KPI — archivo, identidad, estado, antigüedad, valores simulados, Excel/CSV).
- `docs/es/SIPOC_AND_IMPACT.md` — contrato operativo de ADR-039 (RM-06: proveedores y clientes de un
  proceso, unidades externas, la tabla SIPOC, el informe de impacto).
- `docs/es/MAP_KINDS.md` — contrato operativo de ADR-040 (RM-07: mapas de documentos y de aplicaciones, `system.dependsOnRefs`).
- `docs/es/PRODUCTS_AND_DATA.md` — contrato operativo de ADR-041 (RM-08: productos, entidades de datos, sus mapas).
- `docs/es/VERSIONS.md` — contrato operativo de ADR-042 (RM-09: versiones guardadas, estados, recuperación, comparación).
- `docs/es/QUALITY_RECORDS.md` — contrato operativo de ADR-043 (RM-10: auditorías, hallazgos, acciones, su interruptor).
- `docs/DECISIONS-corpus-previo.md` — texto original de ADR-001 a ADR-008 (corpus previo, proyecto entonces llamado *Open Process Platform*).
- `BACKLOG.md` — desglose en épicas y tickets por hito.
