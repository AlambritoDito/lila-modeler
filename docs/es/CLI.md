# CLI (LILA-045/046/047/053, #450)

> Leer en: [English](../CLI.md)

`lila` es la interfaz de línea de comandos de `@lila-modeler/engine`: el mismo motor de validación y
simulación que usan la app web, la app de escritorio y el servidor MCP, manejado desde una
terminal. Esta página es la referencia que necesita un agente o un script: cada comando con un
ejemplo real, sus códigos de salida, qué escriben `--json`/`--csv`/`--xlsx` y cómo leer el
resultado.

Cada ejemplo de abajo corre desde la raíz del repositorio, sobre el benchmark
[`examples/pedido`](../../examples/pedido) ya versionado. Requiere Node.js **22 o superior**.

## Instalación

La CLI viaja en el paquete del motor, [`@lila-modeler/engine`](https://www.npmjs.com/package/@lila-modeler/engine)
en npm, con la etiqueta `latest`. Instálalo, o córrelo sin instalar:

```bash
npm install -g @lila-modeler/engine      # pone `lila` en tu PATH
npx -p @lila-modeler/engine lila validate model.bpmn
npx @lila-modeler/engine validate model.bpmn
```

Los ejemplos de abajo usan `npx lila …` desde un clon del repositorio, que además trae el benchmark
`examples/pedido` sobre el que corren:

```bash
git clone https://github.com/AlambritoDito/lila-modeler.git
cd lila-modeler
npm ci
npm run build
```

`npx lila` resuelve el binario del propio workspace (`packages/engine/bin/lila.js`), sin consultar
el registro.

`npx lila` solo encuentra esta CLI dentro del clon (después de `npm ci`). En cualquier otro lado
descarga el paquete `lila` ajeno de npm, así que desde otro directorio usa uno de los comandos de
`@lila-modeler/engine` de arriba, llama al binario directo (`node <clon>/packages/engine/bin/lila.js
…`) o usa `npx --no lila …`, que se niega a instalar.

## `validate`

Parsea un archivo `.bpmn` (o un proceso de un `.lila`, ver [abajo](#un-lila-como-entrada-466)), imprime su IR (nodos, flujos, lanes) y la validación completa
(códigos de error/aviso de `docs/SEMANTICS.md` §17). Solo avisos sigue saliendo con `0`; cualquier
error sale con `1`.

```bash
npx lila validate examples/pedido/model.bpmn
```
Código de salida: `0`.

Un modelo fuera del perfil soportado —aquí, un boundary event, que el motor no simula
(`docs/SEMANTICS.md` §2)— sale con `1` y nombra cada problema:

```bash
npx lila validate packages/engine/test/fixtures/boundary-event.bpmn
```
Código de salida: `1`.

`--json` imprime el mismo reporte (`{ ir, ignoredProcessIds, errors, warnings }`, más
`catalogWarnings` para un `.lila` de versión 3, ver [Avisos del catálogo](#un-lila-como-entrada-466)) como un único
documento JSON en vez del texto de arriba; la regla del código de salida es la misma.

## `run`

Valida modelo y escenario, simula con réplicas, e imprime las tablas estilo Bizagi (elementos del
proceso, flujos de secuencia, recursos) más las extras de Lila: ranking de cuellos de botella,
resumen del proceso, desglose por desenlace. Sale con `1` si el modelo o el escenario tienen un
error de validación, o si el `model` del escenario no coincide con el archivo dado en la línea de
comandos; `0` en el resto de los casos.

```bash
npx lila run \
  examples/pedido/model.bpmn examples/pedido/as-is.scenario.json \
  --seed 42 --replications 3 \
  --json results/run.json --csv results/csv --xlsx results/as-is.xlsx
```
Código de salida: `0`.

- `--json <archivo>` escribe el `RunResult` determinista (`docs/RESULTS_FORMAT.md`) como un único
  documento JSON. Su forma es `runResultSchema`, exportado desde `@lila-modeler/engine/result-schema`:
  validar contra él antes de confiar en un archivo parseado.
- `--csv <directorio>` escribe `elements.csv`, `flows.csv`, `resources.csv`, `process.csv` (RFC
  4180) y `log.csv` (el event log, escrito en streaming mientras corre la simulación, con
  timestamps ISO desde `run.start`). Es la única bandera que escribe el event log; `--json` y
  `--xlsx` no lo llevan. La tool MCP `run_simulation` escribe los mismos bytes de `log.csv` con
  `logTo` (`docs/es/MCP.md`).
- `--xlsx <archivo>` escribe un libro con las hojas Resumen, Elementos, Flujos, Recursos y
  Parámetros. Sin hoja de event log: para eso está `--csv`.
- Las tres crean los directorios que falten, escriben a una ruta temporal y renombran de forma
  atómica, y se niegan a sobrescribir una ruta que sea un directorio.
- `--save` (con un `.lila` y un escenario suyo) guarda la corrida en el proyecto, como la app; ver
  «Guardar una corrida» en [`export`](#export-538).

## `compare`

Simula dos o más escenarios sobre el mismo modelo y los imprime lado a lado: valor más delta
relativo contra el primer escenario (la base), con un `*` que marca una diferencia
estadísticamente significativa al 95 % de confianza.

```bash
npx lila compare \
  examples/pedido/model.bpmn \
  examples/pedido/as-is.scenario.json examples/pedido/to-be-3-cajeros.scenario.json \
  --seed 42 --replications 3 \
  --json results/compare.json
```
Código de salida: `0`.

La tabla por defecto es un subconjunto curado de KPI; `--all` imprime todas las métricas que
produce `compare()` para cada elemento, recurso, flujo y desenlace. `--json <archivo>` escribe el
`CompareResult`; `--xlsx <archivo>` escribe un libro con una pestaña por escenario más una pestaña
Comparación (la tool MCP `compare_scenarios` escribe los mismos bytes con `format: "xlsx"` y
`saveTo`). `compare` no tiene `--csv`: compara corridas ya terminadas, no reproduce una.

## `export` (#538)

Produce los entregables sin la app —sin ventana ni navegador— con el mismo código del motor que
usa la app:

- `lila export diagram <modelo.bpmn|proyecto.lila|carpeta>` dibuja el diagrama con el renderizador SVG
  propio del motor (la geometría del DI de BPMN, colores de Lila Light sobre blanco). Sin `--out`
  imprime el SVG por stdout. Con `--overlay bottlenecks|heatmap` (#669) colorea el diagrama con una
  corrida guardada del `.lila` o de la carpeta de proyecto, con la escala de la app y los colores `sim.bottleneck` de Lila
  Light: `bottlenecks` tiñe el corte de cuellos del lienzo, cada uno con su espera media y su
  utilización; `heatmap` tiñe cada tarea medida como el mapa de calor de Resultados, con su espera,
  y marca el corte. La corrida se dibuja sobre el modelo con el que corrió. Una capa sobre un
  `.bpmn`, o sin corrida guardada, es un error; también `--run` o `--scenario` sin `--overlay`.
- `lila export doc <proyecto.lila|carpeta> --out archivo.docx|archivo.html` escribe el documento del
  proceso, como «Exportar documento» de la app: diagrama, descripciones en orden de flujo (con las
  anotaciones de texto de cada elemento como líneas `Nota`; las de un flujo, un carril o de nada,
  bajo la descripción del proceso), el escenario y los resultados de una corrida guardada. El HTML incrusta el diagrama SVG y las
  gráficas de la corrida en SVG, las mismas de Resultados en la app, salvo el histograma del tiempo
  de ciclo (una corrida guardada no conserva los tiempos por caso). El Word va **sin diagrama y sin
  gráficas**: Word necesita un PNG y el motor no rasteriza. Una nota por stderr dice qué quedó
  fuera.
- `lila export results <proyecto.lila|carpeta> --out libro.xlsx|directorio` escribe los resultados de una
  corrida guardada: un `.xlsx` (Resumen, Elementos, Flujos, Recursos, Parámetros) o, con
  `--format csv`, `elements.csv`, `flows.csv`, `resources.csv` y `process.csv` en el directorio,
  los mismos archivos que escribe `lila run` (una corrida guardada no conserva el log de eventos,
  así que no hay `log.csv`). Añade los p50/p90/p95 de la espera por recurso por elemento, una hoja
  `Percentiles` o `percentiles.csv`, volviendo a simular las entradas guardadas de la corrida;
  cuando esa nueva corrida no reproduce los KPI guardados (otra versión del motor u otra
  plataforma), quedan fuera y una nota por stderr dice por qué (`docs/es/RESULTS_FORMAT.md` § 12).

`lila export map <proyecto.lila|carpeta> <id de mapa>` dibuja un mapa; ver [`map`](#map-1161).

**Una carpeta de proyecto** (#745, `docs/es/PROJECT_FORMAT.md`) sirve a `diagram`, `doc` y `results` en lugar
del `.lila`, nombrada por sí misma o por su `lila-project.json`, y da los mismos archivos que el
`.lila` con ese contenido, incluidas las marcas de orden de bytes (`docs/es/PROJECT_FORMAT.md`). Se rechaza una carpeta sin ese manifiesto, con el manifiesto dañado o a la
que le falta un modelo. Un escenario o una corrida que no se puede leer queda fuera, como en un
`.lila`. Ningún archivo de la estructura de proyecto de la carpeta es nunca un destino, con `--force`
o sin él; un archivo nuevo dentro de la carpeta se escribe como en cualquier otro sitio.

**Una versión guardada** (RM-09, [`docs/es/VERSIONS.md`](VERSIONS.md) § 11): `diagram`, `doc` y
`process export-bpmn` admiten `--version <id>` y exportan lo que esa versión congeló en vez del
borrador de trabajo. Los nombres de roles, sistemas y documentos son los del catálogo de hoy, el
documento va sin resultados y el proceso puede que ya no esté en el proyecto. `--process` no hace
falta; uno que no sea el de la versión sale con `1`, igual que `--run`, `--scenario` y `--overlay`, y
que una versión cuyo contenido falta (`E-VERSION`). Si el contenido cambió después de crear la
versión, se dice: en el documento, y por stderr con el diagrama y el `.bpmn`. Cuando un repositorio
tiene versiones, sus documentos dicen además de qué versión y estado salen (`docs/es/VERSIONS.md`
§ 8).

`--format` sale por defecto de la extensión de `--out` (`.docx`, `.html`, `.xlsx`). `--process`
elige el proceso de un repositorio, como en el resto. Las **corridas** son las que la app guardó en
el `.lila`: `--run latest` (por defecto) es la corrida del modelo y escenario actuales,
`--scenario <nombre>` la acota a un escenario (necesario si varios tienen una corrida actual) y
`--run <id>` elige una por id; un error lista los ids; `--run <id>` junto con `--scenario` es un error. El documento solo admite una corrida actual
y, sin ella, va sin resultados; `results` sin corrida es un error que lo dice. Los resultados de
una corrida anterior se exportan contra el modelo con el que corrió.

### `export manual` y `export risk-report` (#988)

Los dos informes de todo el repositorio, solo desde un `.lila`:

```text
lila export manual <repo.lila> --out f.docx|f.html [--format docx|html] [--process <slug>]… [--persons] [--force] [--locale en|es]
lila export risk-report <repo.lila> --out f.docx|f.html [--format docx|html] [--persons] [--force] [--locale en|es]
```

- `manual` escribe un capítulo por proceso (diagrama, descripciones de los elementos, riesgos y
  controles) y anexos con los objetos del catálogo que usan y con todo KPI que tenga un valor, lo use
  algo o no; las mediciones en conflicto cuentan como valores, las solo futuras no, y un KPI cuyo
  archivo de mediciones no se puede leer también se lista. `--process`, repetible, elige los
  capítulos; quedan en el orden del proyecto, y un slug desconocido es un error que lo nombra.
- `risk-report` escribe el registro de riesgos, la matriz riesgo × control, los controles y lo que
  no está cubierto. Necesita un repositorio de versión 3.
- El HTML lleva los diagramas. El Word del manual va **sin ninguno** (no hay rasterizador).
- Los nombres e ids de personas guardadas en el catálogo se **omiten** salvo con `--persons`; son
  datos personales. **El texto escrito por usuarios** (nombres, descripciones, notas, atributos,
  etiquetas del diagrama) se imprime tal cual, diga lo que diga.
- La ruta escrita va por stdout; lo que quedó fuera o no se pudo leer, por stderr. Valen las reglas
  de abajo sobre sobrescribir.

**No se sobrescribe nada**: un archivo de salida que ya existe es un error y no se escribe nada,
salvo con `--force`. El archivo que se exporta (el `.lila` o `.bpmn`) nunca es un destino, con
`--force` o sin él, por ninguna ruta que llegue a él. Cada archivo se escribe en un temporal a su
lado y se publica de una vez, así que un error nunca deja medio archivo. Con `--force` o sin él,
un destino que ya existe y no es un archivo normal (una carpeta, un dispositivo, una tubería, un
socket) se rechaza y queda como está, igual que una ruta con un padre que no es una carpeta. Un
enlace simbólico en `--out` se reemplaza, no se escribe a través de él; se rechaza el que lleva a
un dispositivo, una tubería o un socket, y el que está directamente en `/dev` (`/dev/stdout`).

```bash
npx lila export diagram examples/pedido.lila --out results/pedido.svg
```
Código de salida: `0`.

```bash
npx lila export doc examples/pedido.lila --out results/pedido.html
```
Código de salida: `0`.

**Guardar una corrida**: `lila run <proyecto.lila> <escenario> --save` simula un escenario del
archivo y guarda la corrida en el `.lila` exactamente como la app (misma forma, las revisiones de
modelo y escenario con que corrió, construida por la misma función del motor), así que la app la
abre como corrida actual y `lila export` la usa. La escritura es atómica y bajo el candado del
archivo; las escrituras concurrentes llegan todas, y se rechaza guardar si el modelo o ese escenario
cambiaron. Un `.bpmn` o un escenario en disco no se pueden guardar. La app conserva todas las
corridas, y `--save` también:

```text
npx lila run proyecto.lila as-is --seed 42 --replications 5 --save
npx lila export results proyecto.lila --out results/as-is.xlsx
```

`examples/pedido.lila` no guarda corridas, así que sus resultados no se pueden exportar hasta
guardar una (el mensaje dice cómo):

```bash
npx lila export results examples/pedido.lila --out results/pedido.xlsx
```
Código de salida: `1`.

## `process annotate` y `process raci` (#99)

Documenta un proceso desde la terminal, como lo hace el panel de propiedades de la app, y lee su
matriz RACI:

- `lila process annotate <proyecto.lila> <idElemento>` escribe en el elemento con ese id BPMN:
  `--documentation <texto>` reemplaza su descripción (`""` la quita); `--responsibility TIPO:rol`
  (repetible, `TIPO` uno de `R`, `A`, `C`, `I`) reemplaza toda su lista RACI, y
  `--clear-responsibilities` la vacía; `--ref tipo=id` (repetible; `systemRef`, `documentRef`,
  `riskRef`, `controlRef`, `kpiRef`, `input`, `output`) reemplaza las listas de los tipos dados
  (`tipo=` vacía uno); `--attribute id=valor` (repetible, por id o nombre del atributo) fija un
  atributo extendido, comprobado contra las definiciones de atributos del proyecto (`id=` quita el
  valor; los atributos que no se dan se quedan). Imprime el elemento como queda; `--json` imprime
  `{ file, process, elementId, dryRun, changed, written, before, after }`.
- `--supplier unit=<id>|role=<id>` y `--customer unit=<id>|role=<id>` (repetibles) reemplazan los
  proveedores o los clientes de un proceso ([SIPOC_AND_IMPACT.md](SIPOC_AND_IMPACT.md) § 2);
  `--clear-suppliers` y `--clear-customers` los vacían. Junto con la opción de la misma lista son un
  error de uso. El elemento es el proceso o un pool que tenga uno. El texto se parte en el primer
  `=`, y un id que el catálogo no tiene se escribe como lo escribe `--ref` (`lila validate` lo
  avisa). Un `type` distinto de `role` o `unit` se rechaza salvo que el proceso ya tenga esa misma
  entrada. Las entradas escritas a mano en el pool del proceso se quitan de él, y la respuesta dice
  cuántas (`removedFromPools` en `--json`, donde `before` y `after` listan los proveedores y
  clientes del proceso).
- `--uses product=<id>|data-entity=<id>` y `--makes …` (repetibles) reemplazan los productos y las
  entidades de datos que el elemento usa o produce ([PRODUCTS_AND_DATA.md](PRODUCTS_AND_DATA.md)
  § 5); `--clear-uses` y `--clear-makes` las vacían. Junto con la opción de la misma lista son un
  error de uso. Cualquier elemento que admita `--ref` las admite, el proceso y un pool incluidos, y
  se escriben en el elemento nombrado; sobre un proceso dentro de un pool se rechazan, como `--ref`.
  El texto se parte en el primer `=`; un id vacío se rechaza, y uno que el catálogo no tiene se
  escribe (`lila validate` lo avisa). Otro tipo se rechaza salvo que el elemento ya tenga esa entrada
  en esa lista. La respuesta lista `Usa` y `Produce` solo de las listas que la llamada escribe;
  `before` y `after` de `--json` traen los `uses` y `makes` del elemento.
- `lila process raci <proyecto.lila>` imprime la matriz RACI: una fila por elemento con
  responsabilidades, en el orden del documento del proceso (`lila export doc`), una columna por
  rol. `--json` imprime `{ file, process, roles, rows }`; `--csv` imprime `id,name,lane,<roles>`
  como CSV.

`--dry-run` muestra el resultado y no escribe nada. Una escritura guarda el `.lila` de forma
atómica, bajo su candado, con los demás procesos intactos (ver
[Un `.lila` como entrada](#un-lila-como-entrada-466)); la revisión del modelo sube en uno, como
cuando guarda la app. Un elemento desconocido, un tipo que no es RACI o un valor de atributo que
no cabe en su definición es un error, y no se escribe nada.

```bash
npx lila process annotate examples/pedido.lila Task_TomarPedido --responsibility R:cajero --responsibility A:gerente --ref systemRef=POS --dry-run
```
Código de salida: `0`.

```bash
npx lila process raci examples/pedido.lila --json
```
Código de salida: `0`.

## `process attribute` (#633)

Define los atributos extendidos que luego puede tener un elemento (`--attribute` de arriba), como
el diálogo de atributos de la app, y los lista:

- `lila process attribute define <proyecto.lila> --name <nombre> --type text|number|list|date
  --applies-to task|gateway|event|subProcess|lane|process` define uno, con `--option <valor>`
  (repetible) para una lista y `--default <valor>`. Se pasa siempre la definición entera. Cambia la
  definición con `--id`; sin él, la que tiene ese nombre (sin distinguir mayúsculas) para ese tipo
  de elemento; si no hay, crea una con un id determinista, `Attr_` y el nombre en ASCII minúsculo
  (`SLA (h)` → `Attr_sla_h`), así que repetirlo no cambia nada. Las reglas son las del diálogo: un
  nombre único por tipo de elemento, una lista con al menos una opción, opciones solo en una lista
  y un valor por defecto que encaje. `--remove` (con `--id`, o con `--name` y `--applies-to`) quita
  la definición y sus valores; cambiarle el tipo, el `--applies-to` o quitarle opciones quita los
  valores que ya no encajan. Imprime la definición y cada valor quitado; `--json` imprime
  `{ file, process, dryRun, changed, written, before, after, removedValues, definitions }`.
- `lila process attribute list <proyecto.lila>` imprime las definiciones del proceso; `--json`
  imprime `{ file, process, definitions }`.

`--dry-run` muestra el resultado, con los valores que se quitarían, y no escribe nada. Una
escritura guarda el `.lila` como `process annotate`.

```bash
npx lila process attribute define examples/pedido.lila --name SLA --type number --applies-to task --default 24 --dry-run
```
Código de salida: `0`.

```bash
npx lila process attribute list examples/pedido.lila --json
```
Código de salida: `0`.

## `scenario import` y `scenario template` (#514)

«Descargar plantilla» e «Importar Excel/CSV…» de la app (`docs/es/SCENARIO_SHEETS.md`) sobre un
escenario de un `.lila`:

- `lila scenario template <proyecto.lila> <escenario> --out hoja.xlsx` escribe la hoja del
  escenario (Elements, Arrivals, Resources, Assignments, Calendars), rellenada con sus valores,
  para que una persona la complete. Un archivo existente se rechaza salvo con `--force`.
- `lila scenario import <proyecto.lila> <escenario> <hoja.xlsx|hoja.csv>` planifica la hoja contra
  el escenario resuelto e imprime cada cambio (`Cajero (cajero) · capacity: 2 → 3`), las filas no
  aplicadas y las notas, y escribe los cambios en el archivo propio del escenario — su delta cuando
  hace `extends` de otro, exactamente como la app. Un plan que dejaría el escenario con errores se
  rechaza y no se escribe nada. `--dry-run` imprime el plan y no escribe nada; `--json` imprime
  `{ file, process, scenario, sheet, dryRun, written, tables, changes, issues }`.

```bash
npx lila scenario template examples/pedido.lila as-is --out results/as-is.xlsx
```
Código de salida: `0`.

```text
npx lila scenario template proyecto.lila as-is --out as-is.xlsx
# … una persona rellena as-is.xlsx …
npx lila scenario import proyecto.lila as-is as-is.xlsx --dry-run
npx lila scenario import proyecto.lila as-is as-is.xlsx
```

## `project show` y `scenario show` (#628)

Lo que tiene un `.lila`, leído sin escribir nada — ni escritura ni cambio de revisión:

- Con una versión guardada, `project show` da además `versions` por proceso, y en texto dice cuántas son de
  procesos eliminados, que no entran en ninguna cuenta.
- `lila project show <proyecto.lila>` imprime el nombre del proyecto y su versión de formato (2
  para un repositorio de varios procesos, 1 si no) y, por proceso, su slug, nombre, id del
  `bpmn:process`, revisión del modelo y número de nodos de flujo, sus escenarios (entrada, nombre,
  revisión, `extends`) y sus corridas guardadas (id, escenario, réplicas, inicio simulado y si la
  corrida está **vigente** u **obsoleta**: obsoleta cuando el modelo o el escenario cambiaron
  después de ella). Un `.lila` no guarda la fecha en que se tomó una corrida; `start` es el
  `run.start` del escenario que corrió. `--json` imprime `{ file, name, formatVersion,
  processes: [{ slug, name, processId, modelRevision, elements, scenarios: [{ entry, name,
  revision, extends }], runs: [{ id, scenario, start, replications, current }], attributes }] }`,
  donde `attributes` son las definiciones de atributos extendidos del proceso (ver
  `process attribute`), `null` si el modelo no se puede releer entero.
- `lila scenario show <proyecto.lila> <escenario>` imprime el escenario como está guardado (con su
  `extends`), o con `--resolved` fusionado por `extends` con los valores por defecto del motor —el
  objeto que parchea `patch_scenario`, con `model` relativo al escenario—. Después, las notas del
  validador contra el modelo del proceso (primero los errores `E-…`, luego los avisos `W-…`), las
  comprobaciones que hace `run` antes de simular, así que sirve de lint de escenarios; aun con
  errores sale con `0`. `--json` imprime `{ file, process, entry, revision, resolved, scenario,
  runnable, notes }`.

```bash
npx lila project show examples/pedido.lila --json
```
Código de salida: `0`.

```bash
npx lila scenario show examples/pedido.lila to-be-3-cajeros --resolved
```
Código de salida: `0`.

## `scenario patch` y `project create` (#635)

El lado CLI de las tools MCP `patch_scenario` (para un `.lila`) y `create_project`
([`docs/es/MCP.md`](MCP.md#mcp-y-cli-lado-a-lado)), sobre las mismas funciones del motor:

- `lila scenario patch <proyecto.lila> <escenario> --patch <ops.json>` aplica un
  [JSON Patch](https://www.rfc-editor.org/rfc/rfc6902) (`add`, `replace`, `remove` y `test`; sin
  `move` ni `copy`) a un escenario del `.lila`, valida el resultado contra el modelo del proceso y
  solo lo escribe si valida. Sin `--save-to` parchea el escenario en sitio: el patch se aplica al
  escenario resuelto, que se escribe entero, sin `extends`. Con `--save-to nombre` crea (o
  reemplaza) el escenario `nombre`, que hereda (`extends`) del escenario dado (o de
  `--extends-from nombre`) y solo trae las claves que tocó el patch. `--name` y `--description`
  fijan los del resultado. Un patch inválido, o un resultado que no valida, sale con `1` y no
  escribe nada. Un patch que no cambia nada no escribe nada y lo dice: el escenario conserva su
  revisión y sus corridas guardadas siguen vigentes. `--dry-run` valida todo y no escribe nada;
  `--json` imprime `{ scenario, file, process, entry, written, dryRun, notes }`. Parchear un
  escenario `.json` suelto es solo de MCP: desde la CLI, se edita el archivo.
- `lila project create <ruta.lila> --name nombre --bpmn <archivo.bpmn>` crea un `.lila` nuevo con un
  proceso. Un modelo con errores de validación sale con `1`, salvo con `--allow-unsimulatable`:
  entonces se guarda como un diagrama que no simula y sus errores se imprimen como notas.
  `--scenario nombre=archivo.json` (repetible) añade un escenario que se guarda como
  `nombre.scenario.json`; uno que todavía no puede correr se guarda como borrador y se lista con lo
  que le falta. Un modelo sin diagrama recibe uno. El archivo se escribe entero o nada, y un
  archivo que ya existe sale con `1` salvo con `--force`. Sobre un enlace simbólico, `--force`
  escribe el archivo al que apunta el enlace, se llame como se llame. `--json` imprime
  `{ file, name, processId, laidOut, warnings, notes, scenarios }`.

```bash
npx lila scenario patch examples/pedido.lila as-is --patch examples/outline/pedido-patch.json --save-to to-be-4-cocineros --dry-run --lang es
```
Código de salida: `0`.

```text
Simulacro: el resultado valida y se escribiría en to-be-4-cocineros.scenario.json; no se escribió nada.
aviso W-ELEMENTO-SIN-PARAMETROS: el elemento existe en el modelo y no tiene parámetros; toma sus valores por defecto (elements.Task_Empacar).
```

El archivo ya existe, así que `project create` lo rechaza sin `--force`:

```bash
npx lila project create examples/pedido.lila --name Pedidos --bpmn examples/pedido/model.bpmn --lang es
```
Código de salida: `1`.

```text
lila project create: /…/examples/pedido.lila ya existe; no se escribió nada. Pasa --force (`overwrite` en MCP) para reemplazarlo.
```

Un recorrido completo, en una carpeta tuya: crear un proyecto, derivar un escenario y comparar los dos.

```text
npx lila project create pedidos.lila --name Pedidos --bpmn examples/pedido/model.bpmn --scenario as-is=examples/pedido/as-is.scenario.json
npx lila scenario patch pedidos.lila as-is --patch examples/outline/pedido-patch.json --save-to to-be-4-cocineros
npx lila compare pedidos.lila as-is to-be-4-cocineros
```

## `process export-bpmn` y `process import` (#632)

El BPMN de un proceso de un `.lila`, tal cual, hacia fuera y hacia dentro — las tools MCP
`get_process_bpmn` y `put_process_bpmn` ([`docs/es/MCP.md`](MCP.md#el-bpmn-de-un-proceso)):

- `lila process export-bpmn -p <proyecto.lila>` imprime el modelo del proceso como está guardado,
  o lo escribe en `--out archivo.bpmn` (un archivo que ya existe se rechaza salvo con `--force`).
  No escribe nada en el `.lila`. Con `--version <id>`, el modelo de esa
  [versión guardada](#export-538).
- `lila process import -p <proyecto.lila> --bpmn <archivo.bpmn>` añade el BPMN (una exportación de
  Bizagi, por ejemplo) como proceso nuevo del `.lila`, que tiene que existir; un proyecto versión 1
  pasa a ser un repositorio. El slug es `--process`, o sale de `--name`, si no del nombre del pool,
  del proceso o del archivo; uno que ya está en el archivo sale con `1`. El proceso nuevo recibe un
  `as-is.scenario.json` con los valores por defecto de la app (20 llegadas con un minuto entre
  ellas, un minuto por tarea). Con `--replace` reemplaza en cambio el modelo del proceso
  `--process`: la revisión sube (las corridas guardadas quedan obsoletas), las anotaciones son las
  del modelo nuevo, las entradas de escenario que ya no aplican se quitan y se imprimen como notas,
  y un error de escenario que con el modelo viejo no había sale con `1`.

Un modelo con errores de validación sale con `1` y no escribe nada, salvo con
`--allow-unsimulatable`: entonces se guarda como diagrama que no se simula, con sus errores
impresos como notas. Un archivo que no es BPMN se rechaza siempre. Un modelo cuyo proceso
simulado no tiene diagrama se maqueta salvo con `--no-layout`; uno que no se puede maquetar
(bpmn-moddle no lo lee entero, solo está dibujado en parte o el maquetador falla) se guarda tal
como llegó, con una nota que dice por qué. La escritura es la escritura atómica y con candado del `.lila`
(ver [Un `.lila` como entrada](#un-lila-como-entrada-466)), con los demás procesos intactos;
`--dry-run` no escribe nada; `--json` imprime el objeto de resultado de `put_process_bpmn`:
`{ file, mode, slug, name, processId, revision, dryRun, laidOut, summary, scenarioRemovals, notes,
warnings, slugs }`.

Los dos toman el proyecto como `-p/--project <proyecto.lila>` o como posicional `<proyecto.lila>`,
y lo mismo `process raci` y `process attribute` (#645): sirve cualquiera de las dos convenciones;
dar las dos se rechaza.

```bash
npx lila process export-bpmn -p examples/pedido.lila --out results/pedido.bpmn
```
Código de salida: `0`.

```bash
npx lila process import -p examples/pedido.lila --bpmn examples/bizagi-exports/bizagi-miwg-A.1.0-roundtrip.bpmn --dry-run
```
Código de salida: `0`.

A.3.0 tiene eventos de borde que el simulador no admite, así que se rechaza salvo con
`--allow-unsimulatable`:

```bash
npx lila process import -p examples/pedido.lila --bpmn examples/bizagi-exports/bizagi-miwg-A.3.0-roundtrip.bpmn --dry-run
```
Código de salida: `1`.

## `process rename|delete` y `scenario rename|delete` (#634)

Ordenar un `.lila` — las tools MCP `rename_process`, `delete_process`, `rename_scenario` y
`delete_scenario` ([`docs/es/MCP.md`](MCP.md#renombrar-y-borrar)), con las mismas reglas:

- `lila process rename <proyecto.lila> <slug> --name <nombre>` renombra un proceso; su slug no
  cambia. Un proyecto con un solo proceso sale con `1`.
- Las versiones de un proceso borrado se quedan; `--delete-versions` las borra también, las liberadas
  incluidas. Con una versión guardada en el proyecto, la respuesta trae `keptVersions` o `deletedVersions`
  (ids), y, solo cuando las hay, `unreadableVersions`: fichas que no se pudieron leer, que se quedan y pueden
  ser del proceso. Un rechazo no borra ninguna.
- El borrado de un proceso, de una versión guardada o de un objeto del catálogo, también con `--dry-run`,
  dice cuántos registros de calidad nombran lo que se va ([registros de calidad](QUALITY_RECORDS.md) § 5.3):
  `qualityUses` en `--json`, cada registro una vez, y `unreadableRecords`, los archivos de registros que no se
  pudieron leer y no entran en ese número. Cada uno solo cuando no es 0, también con los registros apagados.
  No se da el nombre ni el id de ningún registro, y ningún registro cambia. En un proceso, los registros que
  nombran una de sus versiones guardadas solo cuentan con `--delete-versions`.
- `lila process delete <proyecto.lila> <slug>` borra un proceso con sus escenarios y sus corridas
  guardadas. El último proceso, o uno que una actividad de llamada de otro proceso nombra en su
  `calledElement`, sale con `1` (el rechazo lista esas actividades). Si queda un solo proceso,
  conserva su nombre y su slug; si se llama como el proyecto, el proyecto se escribe como un archivo
  de versión 1, donde el slug sale del nombre. Un proceso al que apuntan nodos de un mapa
  (RM-02 § 7.3) sale con `1` con `E-PROCESO-EN-USO` y esos nodos como `<id de mapa>/<id de nodo>`,
  y una pista que nombra `--remove-references`; con `--remove-references` el proceso se borra y esos
  nodos pasan a ser marcadores con su nombre, en la misma escritura (`detached` en `--json`). Nunca
  anula el rechazo por actividades de llamada. Si ningún mapa apunta al proceso, la salida y cada
  entrada de `maps/` quedan como antes. Los `poolLinks` de los roles del catálogo que nombran el
  proceso (`docs/es/CATALOG_TYPES.md` § 7) se quitan en la misma escritura, cada uno de esos roles
  con una revisión más; la salida dice cuántos roles (`updatedRoles` en `--json`, ausente si no hay
  ninguno). Un borrado rechazado no quita ningún vínculo.
- `lila scenario rename <proyecto.lila> <escenario> --name <nombre>` renombra un escenario; su
  archivo no cambia, y sube su revisión y la de los escenarios que heredan de él. Un nombre por el
  que ya se encuentra otro escenario del proceso sale con `1`.
- `lila scenario delete <proyecto.lila> <escenario>` borra un escenario con sus corridas guardadas.
  El último escenario del proceso, o uno del que heredan otros, sale con `1`.

`<escenario>` es un escenario del proceso (su nombre de archivo, con o sin `.scenario.json`, o su
`"name"`); `--process slug` elige el proceso de un `.lila` con varios. Un rechazo no escribe nada.
La escritura es la escritura atómica y con candado del `.lila` (ver
[Un `.lila` como entrada](#un-lila-como-entrada-466)), con los demás procesos intactos; `--dry-run`
no escribe nada; `--json` imprime el objeto de resultado de la tool MCP, y sin él la CLI imprime su
`summary` y sus `notes`.

```bash
npx lila --lang es scenario rename examples/pedido.lila to-be-3-cajeros --name TO-BE --dry-run
```
Código de salida: `0`.

```text
Simulacro: se renombraría el escenario to-be-3-cajeros.scenario.json del proceso pedido a "TO-BE" en /…/examples/pedido.lila. No se escribió nada.
```

El AS-IS no se puede borrar mientras el TO-BE herede de él:

```bash
npx lila --lang es scenario delete examples/pedido.lila as-is --dry-run
```
Código de salida: `1`.

```bash
npx lila --lang es scenario delete examples/pedido.lila to-be-3-cajeros --dry-run --json
```
Código de salida: `0`.

pedido es un proyecto de un solo proceso, así que su proceso no se puede renombrar ni borrar:

```bash
npx lila --lang es process delete examples/pedido.lila pedido --dry-run
```
Código de salida: `1`.

## `process version` (#1231)

Las versiones guardadas de un proceso ([`docs/es/VERSIONS.md`](VERSIONS.md)): una copia congelada de su
modelo y sus escenarios, dentro del `.lila`. Toman un `.lila`, no una carpeta.

```sh
lila process version list <proyecto.lila> [--process slug] [--today YYYY-MM-DD] [--check] [--json]
lila process version show <proyecto.lila> <id> [--today YYYY-MM-DD] [--json]
lila process version create <proyecto.lila> --name nombre [--process slug] [--note texto] [--dry-run] [--json]
lila process version set <proyecto.lila> <id> [--name nombre] [--note texto] [--state draft|in-review|released|archived]
    [--released-on date] [--valid-until date|--clear-valid-until] [--archive-previous] [--today date] [--dry-run] [--json]
lila process version delete <proyecto.lila> <id> [--dry-run] [--json]
lila process version recover <proyecto.lila> <id> --as draft|process [--save-draft-as nombre|--discard-draft] [--dry-run] [--json]
lila process version compare <proyecto.lila> <antes|draft> <después|draft> [--visual] [--results] [--persons] [--json]
```

- `list` imprime las fichas, la más nueva primero, con `expired`, `bytes` y el día usado (`--today`, por
  omisión la fecha local); la integridad es `unchecked` salvo con `--check`, que lee todos los archivos
  congelados. La versión de un proceso eliminado se lista con el nombre con que se guardó. Una ficha que no
  se puede leer va en `problems`.
- `create` guarda el borrador actual como versión `draft`. Se rechaza si nada cambió. `--dry-run` da el
  tamaño y ningún id. La primera versión de un proyecto versión 1 o 2 lo convierte en versión 3.
- `set` cambia nombre, nota (`--note ""` la quita), estado y fechas. El estado es una etiqueta que
  cualquiera con el archivo puede cambiar; no prueba una aprobación (la respuesta lo dice en `notice`). Una
  sola versión liberada por proceso: `--archive-previous` archiva la otra en la misma escritura.
- `delete` no se puede deshacer. Una versión liberada se rechaza: archívala antes. Responde `qualityUses` y
  `unreadableRecords` como los otros borrados ([arriba](#process-renamedelete-y-scenario-renamedelete-634)).
- `recover --as draft` sobrescribe el borrador de trabajo del proceso: si ninguna versión lo tiene, indica
  `--save-draft-as nombre` o `--discard-draft`. `--as process` crea un proceso nuevo. `leftOut` nombra los
  escenarios que no se pudieron leer; `draftLeftOut`, los que le faltan al borrador guardado.
- Un modelo o un escenario que no estaba en UTF-8 se congela con caracteres de reemplazo, no con sus bytes
  originales; la respuesta lo avisa. `recover` avisa de cada archivo de escenario que escribe con ellos.
- `compare` dice qué cambió de `before` a `after`, dos versiones de un proceso; `draft` es el borrador de
  trabajo, y una versión cuyo id es `draft` se escribe `version:draft`. Los elementos salen agregados,
  eliminados, cambiados o solo movidos o redibujados (`visual`: se cuentan, y se listan con `--visual`); los
  escenarios se comparan aparte. Un lado que no se puede leer se nombra con el motivo, y no hay listas.
  `--results` añade una fila por escenario presente en ambos lados con la corrida guardada de cada uno,
  `Sin corrida guardada` cuando no hay. Una corrida guardada cuenta para una versión solo si simuló
  exactamente ese diagrama y ese escenario, nombres incluidos. Sin `--persons` los ids de personas se omiten
  de referencias y valores; nombres, notas y documentación se imprimen como están escritos. No se corta nada
  (#1232).
- Los rechazos son `E-VERSION`, salida `1`, y no escriben nada. Un nombre que empieza con `-` se escribe
  `--name=-x`.

```sh
npx lila process version create examples/pedido.lila --name "Antes de la auditoría" --dry-run
```

## `catalog` (#673)

Los roles, unidades, sistemas y documentos del catálogo de un repositorio, desde la terminal — las
tools MCP de catálogo ([`docs/es/MCP.md`](MCP.md#el-catálogo)), sobre las mismas funciones del motor
y con las mismas reglas. Todos los subcomandos reciben el `.lila` como primer argumento posicional:

- `lila catalog list <proyecto.lila>` lista los objetos, por tipo y luego por id (`--type t` para un
  solo tipo), con la versión de formato del archivo. `--json` imprime lo de `list_catalog`,
  `{ file, formatVersion, objects }`. Los archivos de catálogo que no se pudieron cargar no figuran en
  la lista: un aviso en stderr dice cuántos, y `--json` añade `filesNotLoaded` (`lila project show`
  dice cuáles y por qué).
- `lila catalog show <proyecto.lila> <id>` imprime un objeto entero, con su revisión (pásala como
  `--base-revision` a `update`). `--json` imprime lo de `get_catalog_object`, `{ file, object }`. Si
  no se pudo cargar el archivo del objeto, el comando lo dice, nombra el archivo y sale con `1`.
- `lila catalog create <proyecto.lila> --type role|unit|system|document|position|person|risk-scale|risk|control|kpi|product|data-entity --name <nombre>` crea un
  objeto con un id generado (`<tipo>-` y 12 caracteres) y revisión 1. `--description texto`,
  `--attribute nombre=valor` (repetible, en orden), `--unit-ref id` (un rol o un puesto),
  `--parent-ref id` (una unidad), `--external`/`--no-external` (una unidad que está fuera de la
  organización, y con ella todas las que cuelgan de ella), `--owner-ref id` y `--url url` (un sistema o un documento), `--depends-on-ref id` (un sistema que
  necesita para funcionar; repetible, nunca él mismo),
  `--role-ref id` (un puesto; repetible, en orden), `--head`/`--no-head` (un puesto),
  `--position-ref id` (una persona; repetible, en orden) y `--pool-link proceso=pool` (un rol;
  repetible; el pool es todo lo que sigue al primer `=`) fijan sus campos. Una persona (`person`)
  es un dato personal que viaja con cada copia del archivo.
  Para un riesgo (`risk`): `--owner-ref` y `--control-ref id` (repetible, en orden). Para un control:
  `--owner-ref`, `--kind preventive|detective|corrective`, `--method manual|semi-automated|automated`,
  `--frequency continuous|per-event|daily|weekly|monthly|quarterly|yearly|ad-hoc`, `--key`/`--no-key`
  (un control clave) y `--evidence-ref id` (un documento; repetible, en orden). Para un KPI (`kpi`):
  `--owner-ref` (un rol), `--unit texto` (32 caracteres como máximo), `--target n`, `--tolerance n`
  (0 o más), `--direction higher|lower|target`, `--frequency` (como en un control),
  `--source manual|simulated|observed`, `--metric valor`
  ([KPI_MEASUREMENTS.md](KPI_MEASUREMENTS.md) § 5.1) y `--scenario nombre.scenario.json`; un número
  negativo se escribe `--target=-1`. Para un producto (`product`): `--owner-ref` (un rol) y
  `--component-ref id` (un producto del que está hecho; repetible, en orden). Para una entidad de
  datos (`data-entity`): `--owner-ref` y `--data-field "nombre: descripción"` (lo que se sabe de cada una, nunca un valor;
  repetible, en orden), y `--relation "id: etiqueta"` (una entidad con la que se relaciona, ella misma incluida, y las
  palabras de la línea, que se pueden omitir; repetible). Cada opción es una sola entrada, cortada en sus primeros dos puntos seguidos de un espacio o del
  final, y nunca se lee como JSON; un salto de línea en ella es un error, y un nombre con dos puntos y un espacio necesita
  MCP o una hoja ([PRODUCTS_AND_DATA.md](PRODUCTS_AND_DATA.md) § 4). Para una escala de
  riesgo (`risk-scale`): `--likelihood-level etiqueta` e `--impact-level etiqueta` (repetibles, de
  menor a mayor, de 2 a 10 de cada una, las dos obligatorias) y `--band desde=nombre` (repetible;
  `desde` es la puntuación mínima de la banda, probabilidad por impacto, la primera `1`, en orden
  ascendente; el nombre es todo lo que sigue al primer `=`). La evaluación de un riesgo no se fija
  aquí: ver `assess`.
- `lila catalog update <proyecto.lila> <id> --base-revision n` lo renombra (`--name`) o cambia los
  campos que se den, con las opciones de `create`. Una opción que no se da deja su campo como está;
  `""` quita un campo opcional (el `null` del MCP; en `create`, `""` se guarda tal cual, como lo
  guarda el MCP); `--attribute` reemplaza la lista entera y `--clear-attributes` la quita. Igual `--role-ref`,
  `--position-ref` y `--pool-link` con sus listas, que quitan `--clear-role-refs`,
  `--clear-position-refs` y `--clear-pool-links`; `--depends-on-ref` también reemplaza su lista, que quita `--clear-depends-on-refs`; `--no-head` quita `head` y `--no-external` quita `external`. Lo mismo con
  `--control-ref`/`--clear-control-refs`, `--evidence-ref`/`--clear-evidence-refs`, `--component-ref`/`--clear-component-refs`, `--data-field`/`--clear-data-fields`, `--relation`/`--clear-relations`, `--band`/`--clear-bands`
  y `--no-key`; las dos listas de niveles de una escala son obligatorias, así que quitarlas se
  rechaza. Una revisión distinta de la del objeto sale con `1` y
  `E-REVISION`: vuelve a leerlo.
  `create` y `update` rechazan (salen con `1`) una referencia que añaden a un id que no nombra
  ningún objeto del tipo esperado, o un componente que haría que un producto se contuviera a sí
  mismo; los ids ya guardados no se vuelven a comprobar.
- `lila catalog assess <proyecto.lila> <id del riesgo> --base-revision n` fija o quita la evaluación
  de un riesgo (`assess_risk`): `--inherent P,I` y `--residual P,I` (primero probabilidad y luego
  impacto, números de nivel de la escala, `1` el primero), `--clear-inherent`, `--clear-residual`,
  `--assessed-on AAAA-MM-DD`, `--clear-assessed-on` y `--scale id`. Sin `--scale` se usa la escala
  del riesgo, o si no, la única; un archivo sin ninguna recibe una 5 × 5 por defecto, con etiquetas
  en el idioma de `--locale`, en la misma escritura. `--type risk` solo desambigua un id. Un nivel
  por encima de los de la escala se rechaza. `--json` y `--dry-run` funcionan como en `create`.
- `lila catalog delete <proyecto.lila> <id>` borra un objeto que nada usa. Uno en uso sale con `1`,
  `E-OBJETO-EN-USO` y la lista de sus usos, salvo con `--replace-with <id>` (otro objeto del mismo
  tipo se queda con cada referencia) o `--remove-references`. Un `kpi` con mediciones necesita además `--delete-measurements`, que borra
  su archivo de mediciones con él. `--base-revision n` se comprueba si se
  da. Un sistema o documento que muestran nodos de mapas también está en uso: el rechazo lista cada
  uno como `mapa <id de mapa>/<id de nodo>`, después de los demás usos. `--remove-references`
  convierte esos nodos en marcadores con el nombre del objeto y `--replace-with` hace que muestren el
  otro objeto (un nombre escrito en un nodo se queda), en la misma escritura; una línea por mapa,
  `mapa <id>: N nodos pasaron a ser marcadores` o `mapa <id>: N nodos muestran ahora <tipo>/<id>`, y
  `maps` en `--json`, solo cuando los hay.
- Un documento que es **evidencia de un registro de calidad** ([registros de calidad](QUALITY_RECORDS.md) § 5.3)
  no se pierde en silencio: `catalog delete`, `detach` y `attach` de otros bytes sobre su archivo se
  rechazan con `document/<id>: no se cambió nada.` y el motivo, salvo con `--drop-evidence`, también
  con `--dry-run` y con los registros apagados. Mientras haya un archivo de registro que no se pudo
  leer, lo mismo vale para todo documento con archivo. Ningún registro cambia.
- `lila catalog usages <proyecto.lila> [<id>]` es «dónde se usa» (`find_usages`): los usos de ese
  objeto, cada uno `slug elemento relación` u `objeto campo`, o, si ningún objeto tiene ese id, las
  referencias a él que no se resuelven. Sin `<id>`: los usos de cada objeto, cada referencia sin
  resolver y los ids de proceso BPMN que declara más de un proceso. Los nodos de mapas que muestran
  un objeto van aparte, después de sus usos (`mapUses` en `--json`, solo cuando los hay): un mapa no
  es un uso en el índice de usos. Con un id que ningún objeto tiene, son los nodos rotos que lo nombran.
- Las versiones guardadas van aparte: `usages <id> --versions` añade `versions` (`uses`, y `unreadable`, las
  versiones que no se pudieron leer) cuando el proyecto tiene una versión. Necesita un id. Un uso ahí nunca
  impide borrar: con una versión guardada, `delete` responde `versionUses`, en cuántas versiones se usa el
  objeto (no cuántos usos), y `unreadableVersions`, solo cuando las hay, que no entran en esa cuenta.
- `delete` responde además `qualityUses` y `unreadableRecords`, solo cuando no son 0: cuántos registros de
  calidad nombran el objeto y cuántos archivos de registros no se pudieron leer
  ([registros de calidad](QUALITY_RECORDS.md) § 5.3).
- `lila catalog adopt <proyecto.lila> <ref> --type t` convierte una referencia escrita a mano
  (`roleRef="cajero"`, `systemRef="POS"`) en un objeto (`adopt_reference`): un valor que es un id
  válido pasa a ser el id del objeto; cualquier otro recibe uno generado, y cada referencia a él se
  reescribe. `--name` vale por defecto el propio valor.

`--type` también elige el objeto cuando objetos de varios tipos comparten un id. Una escritura
guarda el `.lila` de forma atómica y con su candado (ver
[Un `.lila` como entrada](#un-lila-como-entrada-466)); un modelo reescrito recibe una revisión
nueva, así que sus corridas guardadas quedan obsoletas. `--dry-run` lo comprueba todo y no escribe
nada; una actualización que no cambia nada no escribe nada. Una escritura imprime lo que hizo, el
objeto (no en un borrado), los demás objetos cuyos campos de referencia cambió y una
línea por cada modelo que reescribió; `--json` imprime el resultado de la tool,
`{ file, dryRun, changed, written, object, created, updated, deleted, processes, wouldUpgrade, note? }`.
`--locale en|es` es el `locale` de las tools, lo mismo que el `--lang` global.

**Versión 3.** El primer objeto que se crea o se adopta en un archivo de versión 1 o 2 lo guarda
como repositorio versión 3. La salida, también la de un simulacro, termina con un aviso: Lila
1.0.0-beta.15 a beta.28 y las versiones anteriores no pueden abrir el archivo actualizado. `--json`
dice `wouldUpgrade: true` y lleva esa `note`.

```bash
npx lila catalog list examples/pedido.lila --json
```
Código de salida: `0`.

```bash
npx lila --lang es catalog create examples/pedido.lila --type role --name Cajero --dry-run
```
Código de salida: `0`.

```text
Simulacro: se crearía role/role-1do2zmmcwzfi en /…/examples/pedido.lila. No se escribió nada.
role/role-1do2zmmcwzfi  "Cajero"  revisión 1
aviso Este cambio guarda el archivo como repositorio versión 3 (añade un catálogo). Lila 1.0.0-beta.15 a 1.0.0-beta.28 y las versiones anteriores no pueden abrirlo; la actualización no se puede deshacer.
```

```bash
npx lila --lang es catalog create examples/pedido.lila --type control --name Conciliacion --kind detective --method manual --frequency daily --key --dry-run
```
Código de salida: `0`.

En un repositorio con el riesgo `risk-h2n0sh0wd3p0`, se evalúa en su escala (en un archivo sin
escala, esto crea además la escala por defecto):

```text
npx lila catalog assess hotel.lila risk-h2n0sh0wd3p0 --base-revision 1 --inherent 3,4 --assessed-on 2026-12-01
```

`show` imprime las listas de un riesgo, un control o una escala de riesgo con una entrada por línea,
con el nombre de cada objeto referenciado, y cada banda como `Nombre ≥ desde`.

```bash
npx lila catalog adopt examples/pedido.lila cajero --type role --dry-run --json
```
Código de salida: `0`.

```bash
npx lila --lang es catalog usages examples/pedido.lila
```
Código de salida: `0`.

pedido todavía no tiene catálogo, así que no hay nada que borrar:

```bash
npx lila --lang es catalog delete examples/pedido.lila cajero
```
Código de salida: `1`.

La recepcionista de [`docs/es/MCP.md`](MCP.md#el-catálogo), en un repositorio propio (`hotel.lila`,
tres procesos con una tarea `Task_1` cada uno): crear el rol, usarlo, renombrarlo y borrarlo en
favor de otro.

```text
npx lila catalog create hotel.lila --type role --name Recepcionista
npx lila process annotate hotel.lila Task_1 --process check-in --responsibility R:role-4k9w2m7q1z8c
npx lila catalog usages hotel.lila role-4k9w2m7q1z8c
npx lila catalog update hotel.lila role-4k9w2m7q1z8c --base-revision 1 --name "Agente de recepción"
npx lila catalog delete hotel.lila role-4k9w2m7q1z8c
npx lila catalog delete hotel.lila role-4k9w2m7q1z8c --replace-with role-p0x3n8d2r5ta
```

El primer borrado se rechaza mientras el rol está en uso:

```text
lila catalog delete: E-OBJETO-EN-USO: role/role-4k9w2m7q1z8c está en uso (1 uso: check-in Task_1 responsibility:R). No se escribió nada; bórralo con replaceWith (otro objeto del mismo tipo) o removeReferences.
Desde la CLI: --replace-with <id> (un objeto del mismo tipo) o --remove-references.
```

### Archivos adjuntos (#936)

Un objeto `document` puede llevar un archivo ([adjuntos](ATTACHMENTS.md)). El servidor MCP no puede
adjuntar, extraer ni leer ninguno: son órdenes solo de la CLI.

- `lila catalog attach <proyecto.lila> <id> --file <ruta> --base-revision n` guarda el archivo bajo
  `attachments/` y pone el `attachment` del documento, sustituyendo el que tuviera. Se admiten `pdf`,
  `docx`, `xlsx`, `pptx`, `odt`, `ods`, `odp`, `txt`, `md`, `csv`, `png`, `jpg`, `jpeg`, `gif`,
  `webp` y `svg`, de hasta 20 MB cada uno y 200 MB en total salvo que los `limits` del proyecto digan
  otra cosa. Un enlace simbólico se sigue; el nombre guardado es el del propio enlace.
- `lila catalog detach <proyecto.lila> <id> --base-revision n` quita el campo. Una entrada a la que
  ya nada se refiere sale del archivo en la misma escritura.
- `lila catalog extract <proyecto.lila> <id> --out <ruta>` comprueba el archivo contra su hash y lo
  escribe. Si `--out` es una carpeta, escribe dentro una versión segura del nombre guardado. Un
  archivo existente exige `--force`; el propio `.lila` nunca se sobrescribe. `--json` imprime
  `{ file, bytes }`.
- `lila catalog attachments <proyecto.lila>` lista los documentos con campo `attachment` y su estado
  (`present`, `missing`, `damaged`, `invalid`), las entradas a las que nada se refiere y los nombres
  bajo `attachments/` que no son entradas. `--verify` además calcula el hash de cada archivo,
  `--prune` quita las entradas sin referencias y nada más. `--json` imprime `{ file, entries, bytes,
  documents, missing, damaged, unreferenced, foreign, removed? }` (`missing` y `damaged` son ids de
  documentos).

`attach` y `detach` admiten `--dry-run` y `--json` (el resultado de `create` más
`attachmentsWritten` y `attachmentsRemoved`). Un rechazo sale con `1`, `E-ADJUNTO: <motivo>`, y no
escribe nada.

`show` añade `attachmentState` en un documento con archivo, `delete` de un documento así quita la
entrada cuando nada más se refiere a ella e informa `attachmentsRemoved` (con `--dry-run`, lo que
quitaría), y `project show` añade una línea (`attachments: { count, bytes, missing, unreferenced }`
con `--json`) cuando el repositorio tiene adjuntos.

```bash
npx lila catalog attach hotel.lila document-x9d2k7m4q1wa --file "Check-in form.pdf" --base-revision 1
npx lila catalog extract hotel.lila document-x9d2k7m4q1wa --out .
npx lila catalog attachments hotel.lila --verify
```

## `project copy` y `project limits` (#937)

- `lila project copy <proyecto.lila> --out <copia.lila>` escribe una copia que lleva cada entrada con
  su contenido byte a byte: versiones guardadas, mapas, archivos adjuntos, los que nadie usa y las
  entradas que esta versión no entiende. La basura del sistema operativo y los restos de escrituras
  se quedan, como en cualquier guardado. La entrada solo se lee. `--without-attachments` deja fuera
  todo lo que está bajo `attachments/` y nada más: cada documento conserva su campo `attachment` y
  muestra el archivo como `missing`; adjuntar el mismo archivo otra vez lo restaura.
- `--out` debe llamarse `.lila`. Un archivo existente necesita `--force` y se reemplaza entero, sin
  mezclarse. El propio proyecto se rechaza incluso con `--force`, con cualquier nombre (otra grafía,
  un enlace duro, un enlace simbólico). Un enlace simbólico en `--out` se reemplaza, no se escribe a
  través de él. Una carpeta, un archivo de solo lectura y un `.lila` de un formato más nuevo no se
  reemplazan.
- Cada adjunto al que un documento se refiere se comprueba contra su hash. El que no coincide se
  copia tal cual y se imprime (si sus bytes tampoco coinciden con la suma del archivo, lo dice en
  su lugar el aviso de entradas dañadas). `--json` imprime `{ file, attachmentsNotIncluded, attachmentsDamaged }`
  (nombres de entrada): los archivos que un documento nombra y la copia no tiene, y los que no son lo
  que dice su documento.
- `--without-records` deja fuera los [registros de calidad](../QUALITY_RECORDS.md) (§ 8.2) y su
  interruptor: cada entrada bajo `records/quality-audit/`, `records/quality-finding/` y
  `records/quality-action/` a cualquier profundidad, y `records/quality.json`, con cualquier
  combinación de mayúsculas, así que en la copia quedan apagados. Las mediciones, las versiones, los
  mapas, el catálogo, las corridas y los archivos adjuntos se quedan. Un documento que un registro
  nombra como evidencia también se queda, salvo con `--without-evidence` (solo junto con
  `--without-records`): deja fuera los documentos que son solo evidencia, con los archivos a los que
  ningún otro documento se refiere. Un documento es solo evidencia cuando ningún proceso, objeto del
  catálogo, mapa ni versión guardada contiene su id, sea cual sea el miembro o el elemento; si alguno
  de ellos, o un archivo en su lugar, no se pudo leer, no se deja fuera ninguno.
- Con `--without-records` la respuesta tiene además `recordsLeftOut` (cuántas entradas) y, cada uno
  solo si no está vacío ni es 0, `evidenceLeftOut` (cuántos documentos), `evidenceOnly` (ids, se
  dejen fuera o no), `evidenceKept` (`[{ id, reason }]`, `used` o `unknown`), `recordsUnreadable`
  (archivos de registros, cuya evidencia por eso no aparece) y `unreferencedAttachments` (cuántos
  archivos adjuntos de la copia no tienen documento que se refiera a ellos). No se da ningún nombre
  ni texto de un registro.
- `lila project limits <proyecto.lila>` imprime los límites vigentes, en bytes: `attachmentBytes` (un
  archivo, 20 MiB si no se fija) y `repositoryBytes` (todos, 200 MiB). `--attachment-bytes n` y
  `--repository-bytes n` los escriben en el manifiesto; cada uno es un número entero de 1 a
  1073741824 (1 GiB). Un límite solo se aplica a lo que se adjunte después: no quita nada.
  `--dry-run` no escribe. `--json` imprime `{ file, limits, dryRun, changed, written, wouldUpgrade }`.
- Solo el repositorio versión 3 tiene límites, así que fijar uno en un archivo versión 1 o 2 lo
  actualiza (la salida lo dice; `wouldUpgrade` en `--json`), y Lila 1.0.0-beta.28 y anteriores no
  pueden abrirlo. Imprimir no cambia nada.

```bash
npx lila project copy hotel.lila --out para-enviar.lila --without-attachments
npx lila project limits hotel.lila --attachment-bytes 52428800
```

## `catalog export|import` y `process elements` (#823)

El catálogo como hoja de cálculo, ida y vuelta ([`docs/es/CATALOG_SHEETS.md`](CATALOG_SHEETS.md),
RM-03 § 10), y la tabla de elementos de los procesos — las tools MCP `export_catalog_sheet` e
`import_catalog_sheet` ([`docs/es/MCP.md`](MCP.md#el-catálogo)) sobre las mismas funciones del motor:

- `lila catalog export <proyecto.lila> --out <archivo.xlsx|archivo.csv>` escribe el catálogo: un
  libro con una hoja por tipo (`role`, `unit`, `system`, `document`, `position`, `person`, `risk-scale`, `risk`, `control`, `kpi`, `product`, `data-entity`), o solo `--type t`; un `.csv`
  es un solo tipo, así que necesita `--type`. Imprime el archivo y el informe: `tipos desconocidos: 0`, o, cuando se dejan objetos fuera,
  `tipos sin hoja` (tipos que esta versión no conoce, no se exportan), `archivos excluidos` (archivos del
  catálogo que no se pudieron leer: cuenta archivos), cada celda que perdió caracteres que un libro
  de Excel no admite (`celda con pérdida: <tipo>/<id> <columna>`) y cada fila omitida por una celda
  de más de 32.767 caracteres. Nunca escribe el `.lila`. Un archivo que ya existe no se reemplaza
  sin `--force`, y el `.lila` nunca.
- `lila catalog import <proyecto.lila> <hoja.xlsx|hoja.csv>` lee la hoja y la planifica: una línea
  por fila, `create <tipo>/<id> <campos>`, `update <tipo>/<id> <campos>` o `nothing <tipo>/<id>`
  (una fila con el id vacío es `create <tipo> (<hoja> fila <n>)`); cada fila rechazada por stderr
  como `<hoja> fila <n> columna <c>: <motivo>: <mensaje>`; las columnas, hojas y ediciones de
  celdas compañeras ignoradas; y un resumen. Sin `--dry-run` aplica las filas aceptadas como un
  solo cambio y guarda el `.lila` una vez, de forma atómica y bajo su candado (las demás entradas
  del archivo se conservan); no se escribe nada si no se aplica ninguna fila, así que una hoja sin
  cambios deja el archivo intacto. Un `.csv` necesita `--type`; con un libro, `--type` lee solo esa
  hoja. `--create-with-ids` crea una fila cuyo id no tiene ningún objeto, con ese id (sin la opción
  la fila se rechaza, `unknown-id`). El código de salida es `1` si se rechazó alguna fila, también
  en un simulacro — las demás filas se aplican igual, y el resumen dice cuántas de cada. El primer
  objeto que se crea en un archivo de versión 1 o 2 imprime el aviso de versión 3 de `catalog
  create`, también en un simulacro. `--json` imprime el resultado de `import_catalog_sheet`:
  `{ file, sheet, format, dryRun, rows, refused, ignoredColumns, ignoredSheets, companionEdits,
  wouldUpgrade, written, applied, created, updated, note? }`.
- `lila process elements <proyecto.lila>` imprime la tabla de elementos (una fila por elemento, las
  columnas de RM-03 § 10) de todos los procesos, o de `--process slug`, como CSV por la salida
  estándar; `--out archivo.csv|archivo.xlsx` la escribe en un archivo (`--force` para reemplazarlo).
  Cuando alguna fila usa o produce un producto o una entidad de datos, las columnas `uses`,
  `uses.name`, `makes` y `makes.name` siguen a `output.name`
  ([PRODUCTS_AND_DATA.md](PRODUCTS_AND_DATA.md) § 11).
  Un proceso cuyo modelo no se puede leer se nombra por stderr con el motivo y el comando sale con
  `1`; las filas de los demás procesos se imprimen igual. `--json` imprime
  `{ file, columns, rows, unreadable }`.

Los motivos (`unknown-id`, `no-reference`, `revision`…) son los del motor y sus mensajes están en
inglés; `--locale es` traduce el resto de la salida. Un agente obtiene los datos de la tabla de
elementos por proceso con `get_process_outline`, `get_raci_matrix` y `find_usages`; no hay tool MCP
para ella.

```bash
npx lila --lang es catalog export examples/pedido.lila --out catalogo.xlsx
```
Código de salida: `0`.

```text
Catálogo: /…/catalogo.xlsx
tipos desconocidos: 0; archivos excluidos: 0
```

```bash
npx lila process elements examples/pedido.lila
```
Código de salida: `0`.

En un repositorio propio (`hotel.lila`, sintético): una hoja donde el rol Auditor recibe una unidad
y el Billing clerk una unidad que no existe. El simulacro no escribe nada; la importación aplica la
primera fila, rechaza la segunda y sale con `1`:

```text
npx lila --lang es catalog import hotel.lila roles.csv --type role --dry-run
update role/role-h8ad7t0r3x5q unitRef
roles fila 3 columna unitRef: no-reference: the unitRef reference "unit-h0n0n3x1st00" matches no unit object in the catalog.
Simulacro: 0 por crear, 1 por actualizar, 0 sin cambios, 1 rechazada. No se escribió nada.

npx lila --lang es catalog import hotel.lila roles.csv --type role
update role/role-h8ad7t0r3x5q unitRef
roles fila 3 columna unitRef: no-reference: the unitRef reference "unit-h0n0n3x1st00" matches no unit object in the catalog.
Se aplicó 1 fila en /…/hotel.lila, 1 rechazada.
```

## `risk` (#777)

Vistas de solo lectura de los riesgos y controles de un `.lila`
([`docs/CATALOG_TYPES.md`](../CATALOG_TYPES.md) § 6.5 y § 11), con las mismas respuestas que la app
y que las tools MCP `get_risk_heatmap`, `get_risk_control_matrix` y `get_process_risks`. Ningún
comando escribe el `.lila`. Todos aceptan `--locale en|es`; `--json` imprime lo que devuelve su
tool, con `names` (id → nombre del catálogo). Una carpeta de proyecto se rechaza.

- `lila risk heatmap <proyecto.lila> [--scale id] [--basis inherent|residual] [--json|--csv]`: la
  cuadrícula de una escala (filas de probabilidad de mayor a menor, nombres de riesgo en las celdas,
  `·` si está vacía) y después los riesgos sin evaluar, los no ubicables y los que apuntan a una
  escala ausente del catálogo. `--basis` es `inherent` si no se indica. `--scale` es implícita cuando
  el catálogo tiene una escala; con varias es obligatoria (el rechazo las nombra); sin ninguna no hay
  cuadrícula (`"scale": null`) y las listas conservan los riesgos.
- `lila risk matrix <proyecto.lila> [--json|--csv]`: los controles de cada riesgo, los riesgos sin
  controles, los controles sin riesgos, los ids de control que no corresponden a ninguno y los
  elementos con un riesgo y sin control en ese mismo elemento (`coverage` en `--json`; un pool y el
  proceso al que hace referencia son aquí un solo elemento, listado como el proceso). Por encima de
  1.000.000 de celdas la matriz no se evalúa: el texto y `note` lo dicen, `truncated` es `true`, las
  listas están completas y `--csv` se rechaza.
- `lila risk register <proyecto.lila> [--process slug] [--json]`: sin `--process`, todos los riesgos
  (dueño, controles, ambas evaluaciones, fecha y procesos; `columns` y `rows` en `--json`). Con él,
  los riesgos y controles del proceso y de cada uno de sus elementos. Un elemento sin id no se lista.
- `lila risk register <proyecto.lila> --xlsx libro.xlsx [--force]` escribe el libro del registro de
  todo el proyecto (las hojas `risk`, `control`, `risk-scale` y un resumen), de forma atómica. Un
  archivo existente no se reemplaza sin `--force`, y el `.lila` nunca. No admite `--process` ni
  `--json`.

Un valor del resumen de más de 32.767 caracteres se sustituye por una nota, como en el libro, y una
salida que repetiría nombres por encima de 50.000.000 de caracteres se rechaza.

Un proyecto sin catálogo (versión 1 o 2) responde con resultados vacíos, lo dice y sale con `0`. Un
rechazo (escala desconocida o ambigua, proceso desconocido, una base que no lo es) sale con `1`.

```bash
npx lila --lang es risk matrix examples/pedido.lila
```
Código de salida: `0`.

## `insights` (#927)

Vistas de solo lectura de un `.lila`: qué involucra un proceso, dónde se usa un objeto y qué falta.
Las mismas cifras que la app y las mismas respuestas que las tools MCP `get_process_card`,
`get_object_card`, `get_repository_summary`, `get_process_sipoc` y `get_impact_report`. Ningún comando escribe el `.lila`, y una carpeta de
proyecto se rechaza.

- `lila insights process <proyecto.lila> [--process slug]`: los roles (con letras RACI), sistemas,
  documentos, entradas, salidas, riesgos y controles de un proceso con los elementos que usan cada
  uno, a qué llama, quién lo llama y su última corrida guardada. `--process` es implícito cuando el
  proyecto tiene uno. Lo que usa y produce (productos y entidades de datos,
  [PRODUCTS_AND_DATA.md](PRODUCTS_AND_DATA.md) § 10) va después de los controles como `Usa` y
  `Produce`, cada uno solo cuando tiene alguna entrada, con el tipo delante; `--xlsx` tiene entonces
  una hoja para cada uno, antes de `Llamadas`.
- `lila insights object <proyecto.lila> --id id [--type tipo]`: la ficha de un rol, unidad, sistema,
  documento, riesgo, control, producto o entidad de datos: sus campos y referencias, los procesos y objetos que lo usan y, en un
  rol, sus titulares y vínculos con pools; en un riesgo, ambas evaluaciones. `--type` hace falta
  cuando objetos de varios tipos tienen el id. Un objeto que los mapas muestran lista además esos
  nodos (mapa, nodo, nombre y el grupo en que está), y su libro tiene una hoja `Mapas`. Una fila
  de una relación entre entidades de datos (`relatesTo`) termina con sus palabras, tras ` · ` y unidas
  con `; ` (`labels` en `--json`; en el libro una última columna `Etiquetas`, solo en la hoja donde
  alguna fila las tiene).
- `lila insights summary <proyecto.lila>`: actividades sin responsable, referencias, llamadas,
  vínculos con pools y destinos de mapa sin resolver, objetos sin uso, riesgos sin control o sin
  evaluación y elementos con un riesgo sin control. Cada sección dice cuánto revisó, si no se revisó
  y por qué, y si es parcial porque un proceso no se pudo leer. Un nodo de mapa cuyo objeto falta es
  un destino de mapa con su tipo e id, y un objeto sin uso que los mapas muestran dice en cuántos
  (`onMaps` en `--json`; la columna `En mapas`, solo cuando alguna fila la tiene). Sin `--persons`, el
  id de persona que nombre un nodo de mapa se omite, también como nombre de una caja sin nombre propio.
- `lila insights sipoc <proyecto.lila> [--process slug] [--csv salida.csv]`: la tabla SIPOC de un
  proceso ([SIPOC_AND_IMPACT.md](SIPOC_AND_IMPACT.md) § 4): un bloque por cada `bpmn:process` de su
  modelo, con proveedores, entradas, tareas (en orden de lectura), salidas y clientes. Las columnas
  no se relacionan por fila. Las entradas listan además los productos y las entidades de datos que
  el proceso usa, y las salidas los que produce, cada uno con su tipo delante
  ([PRODUCTS_AND_DATA.md](PRODUCTS_AND_DATA.md) § 5.4). `--process` acepta también el id del proceso y, cuando el slug de un
  proceso es el id de otro, gana el id. Dice cuántos objetos de datos están dibujados y no se
  listan, cuántas referencias no pertenecen a ningún proceso y, en un proyecto sin catálogo
  (versión 1 o 2), que los ids no se buscaron. Un modelo que no se puede leer imprime la razón en
  vez de una tabla y sale con `0`, como `insights process`. `--json` imprime lo que devuelve
  `get_process_sipoc`. `--xlsx` y `--csv` (uno, o los dos a la vez) escriben las exportaciones del
  § 4.7; no se escribe ninguno si uno de ellos ya existe y no se da `--force`. El CSV no lleva los
  dos conteos, así que el comando los imprime.
- `lila insights impact <proyecto.lila> --id id [--type tipo] [--csv salida.csv]`: «si esto cambia,
  ¿a qué llega?» ([SIPOC_AND_IMPACT.md](SIPOC_AND_IMPACT.md) § 6), de un objeto del catálogo que no
  sea una persona ni una posición, o de un proceso (`--type process`, por su id o slug; cuando el
  slug de un proceso es el id de otro, gana el id). `--type` solo hace falta cuando el id es de
  objetos de dos tipos, procesos incluidos, y el error los nombra. Lista los objetos, elementos,
  procesos y nodos de mapa alcanzados, directos e indirectos por separado. Un sistema alcanza a los
  sistemas que dependen de él (`dependsOnRefs`), nunca a aquellos de los que depende. Un producto alcanza a los
  productos que lo contienen (`componentRefs`), nunca a sus componentes; las entidades que se
  relacionan con una entidad de datos (`relatesTo`), y los productos y entidades de un rol, se listan y
  no se siguen ([PRODUCTS_AND_DATA.md](PRODUCTS_AND_DATA.md) § 10). Un nodo de mapa
  muestra un proceso alcanzado o un objeto ([MAP_KINDS.md](../MAP_KINDS.md) § 11.3): el sujeto, o un
  sistema, documento o producto que el informe sigue, no uno que solo se lista porque un rol es su dueño. En
  `--json` esa fila tiene `object` (`{ type, id }`) en lugar de `process`; en el CSV y en el libro su
  `process` queda vacío y `through` lleva `<type>/<id>`. Después van los ciclos, de llamadas, unidades,
  sistemas o productos, y
  cuántos procesos se leyeron, cuántas llamadas no resuelven a ningún proceso y cuántas ambiguas
  podrían alcanzar también el informe. Con un proceso ilegible dice primero que el informe es parcial
  y lo nombra; si no alcanza nada, `No se encontró nada en N procesos.` `--json` imprime el informe,
  que es también lo que pagina `get_impact_report`. `--xlsx` y `--csv` escriben las exportaciones del
  § 6.8, con las mismas reglas que `sipoc`. No hay `--persons`: el informe nunca nombra a una persona,
  y el id o nombre de una persona escrito donde una relación o una razón lo cita se lee
  `una persona (nombre omitido)`: un tipo RACI distinto de R, A, C o I que contenga el id o el nombre
  de una persona, o `person-`, en cualquier parte y con cualquier mayúscula o minúscula, se reemplaza
  entero; en la razón de un proceso ilegible, se reemplaza el id de una persona, y un nombre escrito
  como en el catálogo y como palabra entera.

Todos aceptan `[--json] [--xlsx salida.xlsx [--force]] [--locale en|es]` y, salvo `impact`,
`[--persons]`. Sin flags
imprimen texto. `--json` imprime la respuesta entera. `--xlsx` escribe el mismo libro que el motor de
la app, de forma atómica: un archivo existente no se reemplaza sin `--force`, y el `.lila` nunca; con
`--json`, la salida estándar solo lleva el JSON. Una cifra sin datos dice `sin datos` en el texto y
no viene en el JSON. Los escenarios o corridas que no se pudieron leer son avisos por stderr; sin
`--persons` sus motivos no llevan el id de ninguna persona ni el texto que cita el analizador.

**Personas.** Por defecto la salida (texto, JSON y libro) no lleva el nombre de ninguna persona: los
titulares de un rol son sus posiciones y cuántas personas las ocupan, y una fila del resumen sobre
una persona no tiene nombre ni id. El id de una persona escrito donde se espera otra cosa (un
riesgo cuyo dueño es una persona) se lee `una persona (nombre omitido)`. En las fichas y el resumen, en las referencias de productos y datos
(`uses`, `makes` y los campos de un producto o una entidad de datos), la que no resuelve a nada, y
un tipo desconocido, se leen así con el id o el nombre de una persona, o `person-`, en cualquier
parte y en cualquier combinación de mayúsculas. `--persons` los añade. Son datos personales: un agente que lee
esta salida los envía al proveedor de su modelo
([`docs/CATALOG_TYPES.md`](../CATALOG_TYPES.md) § 4.3).

Un rechazo (no es un `.lila`, proceso o id desconocido, un id de varios tipos, un tipo sin ficha
o sin informe de impacto)
sale con `1`.

```bash
npx lila --lang es insights summary examples/pedido.lila
```
Código de salida: `0`.

## `map` (#1161)

Vistas de solo lectura de los mapas de un `.lila` o de una carpeta de proyecto (nombrada por sí
misma o por su `lila-project.json`): las mismas respuestas que las tools MCP `list_maps`, `get_map`
y `export_map` ([MAP_KINDS.md](../MAP_KINDS.md) § 14). Los mapas se crean y se editan en la app.
Ningún comando escribe el proyecto.

- `lila map list <proyecto.lila> [--json]`: los mapas por nombre y después por id, cada uno con su
  `id`, `name`, `kind` (ausente en un mapa de procesos), `description`, `revision` y cuántos
  `nodes`, `links` y `warnings` tiene. Los archivos de mapa que no se cargaron son avisos en stderr,
  o `problems` con `--json`. Un proyecto sin mapas imprime `No hay mapas.` y sale con `0`.
- `lila map show <proyecto.lila> <id de mapa> [--json]`: un mapa. `--json` imprime `{ file, map,
  unreadable, notListed, nodes, links, relations, warnings }`: `nodes` en el orden del archivo, sin
  geometría, con `name` como lo muestra la caja, `parent`, `target` (`type`, `id`, `slug` si es un
  proceso, `resolved`) y, en un objeto, `usedBy`, el número de procesos que lo usan, después de
  `madeBy`, el número de los que lo producen, solo en un producto o una entidad de datos
  ([RM-08](PRODUCTS_AND_DATA.md) § 8); `relations`
  (`depends-on`, `uses`, `has-component`, `makes`, `relates-to`) se leen del catálogo y de los procesos, nunca del mapa, y nombran ids de
  nodo. Se listan como máximo 4000; `notListed` cuenta el resto, y el texto dice
  `N relaciones quedan fuera (límite 4000).` Un proceso que no se puede leer está en `unreadable`, y
  entonces `madeBy`, `usedBy` y `relations` son un mínimo.
- `lila export map <proyecto.lila> <id de mapa> [--out archivo.svg] [--force]`: el mapa como SVG,
  con aspecto de papel, con sus relaciones y usos. Sin `--out` imprime el SVG por stdout, sin
  añadir nada. Con él, un archivo que ya existe no se reemplaza sin `--force`, y uno del proyecto
  nunca.

Todos aceptan `--locale en|es`, el idioma de los avisos y los textos. Un mapa se nombra por su id,
nunca por su nombre: un id desconocido sale con `1` y `LILA-NO-MAP`. En una caja, en su destino o
en un aviso, el id de una persona escrito donde se espera un proceso, un mapa o un objeto se lee
`una persona (nombre omitido)`; ninguna opción lo imprime.

```bash
npx lila --lang es map list examples/pedido.lila
```
Código de salida: `0`.

El proyecto de ejemplo no tiene mapas, así que estos dos rechazan el id:

```bash
npx lila --lang es map show examples/pedido.lila map-app1icat10n1
```
Código de salida: `1`.

```bash
npx lila --lang es export map examples/pedido.lila map-app1icat10n1
```
Código de salida: `1`.

`lila map show hotel.lila map-app1icat10n1 --json`, abreviado:

```text
{
  "file": "/work/hotel.lila",
  "map": { "id": "map-app1icat10n1", "name": "Applications", "kind": "applications", "revision": 1 },
  "unreadable": [],
  "notListed": 0,
  "nodes": [
    { "id": "node-pms000000001", "kind": "object", "name": "Property system",
      "target": { "type": "system", "id": "system-h0pms00000a1", "resolved": true }, "usedBy": 1 },
    …
  ],
  "links": [],
  "relations": [
    { "relation": "depends-on", "from": "node-pms000000001", "to": "node-pay000000001", "drawn": true },
    …
  ],
  "warnings": []
}
```

## `kpi` (#965, #966)

Cuánto vale cada KPI y si cumple su meta, y sus mediciones
([KPI_MEASUREMENTS.md](KPI_MEASUREMENTS.md)). Todo subcomando admite `--json` (lo que devuelve la
herramienta MCP), `--locale en|es` y `--persons`; sin esta última, los ids de personas se omiten.

- `lila kpi status <proyecto.lila> [--process slug] [--today AAAA-MM-DD]`: una línea por serie, o
  por lugar de un proceso, con el valor, su fecha y origen, el estado y si es antiguo. Sin valor o
  sin estado dice por qué. `--today` es por omisión la fecha local, que se imprime. Se listan los
  procesos, archivos de mediciones y ejecuciones que no se pudieron leer.
- `lila kpi measurements <proyecto.lila> <id de kpi>`: todas las mediciones, de la más reciente a la
  más antigua.
- `lila kpi measure <proyecto.lila> <id de kpi> --date AAAA-MM-DD --value n`, con `--process slug`
  (y `--element id`) para un valor de un proceso o elemento (un valor negativo es `--value=-5`), `--unit`, `--source manual|observed` y
  `--origin texto` (`""` lo quita; sin nombres de personas). Hay un valor por lugar y fecha: uno
  distinto sale con `1`, `E-MEDICION` y ambos valores, salvo con `--replace`.
- `lila kpi unmeasure <proyecto.lila> <id de kpi> --date AAAA-MM-DD` (repetible), con los mismos
  `--process` y `--element`; una fecha sin medición se rechaza (`not-found`). Para un proceso que ya
  no existe, `--process` admite el id que muestra la lista.

- `lila kpi export <proyecto.lila> --out <archivo.xlsx|archivo.csv>` escribe todas las mediciones
  como una hoja, `kpi-observation` (KPI_MEASUREMENTS.md § 8.1), con filas en blanco para rellenar
  donde aún no hay medición. Un archivo existente exige `--force`; nunca se escribe sobre el propio
  `.lila`. Las celdas que un libro no admite y los procesos que no se pudieron leer son advertencias,
  y también cada KPI que queda fuera porque su archivo de mediciones no se pudo leer. La hoja lleva nombres, ids y `origin` tal como están guardados;
  `--persons` solo afecta a lo que se imprime.
- `lila kpi import <proyecto.lila> <hoja.xlsx|hoja.csv>` lee una hoja así (§ 8.2) y escribe las
  filas aceptadas como un solo cambio. Imprime cada medición añadida o reemplazada, con todo valor
  descartado, cada rechazo con su fila, columna y motivo, las columnas ignoradas, las advertencias y
  los totales (las filas sin cambios solo se cuentan). Una fila con un valor distinto del guardado se
  rechaza (`exists`) salvo con `--replace`, que vale para toda la importación. `--dry-run` no escribe
  nada, y tampoco una hoja que no cambia nada. Sale con `1` si se rechaza alguna fila, aunque las
  demás se escriban.

`measure`, `unmeasure` e `import` no escriben nada con `--dry-run`, y rechazan un archivo que
cambió desde que se leyó (`E-CAMBIO-EXTERNO`).

```bash
lila kpi status hotel.lila --today 2026-12-22
lila kpi measure hotel.lila kpi-h1ch3ck1nm1n --date 2026-12-31 --value 4.2 --origin "Bitácora de recepción"
lila kpi export hotel.lila --out kpi.xlsx
lila kpi import hotel.lila kpi.xlsx --dry-run
```

## `quality` (#1297, #1298)

Los [registros de calidad](QUALITY_RECORDS.md) de un `.lila` (auditorías, hallazgos y acciones,
§ 7.4): las mismas respuestas que las herramientas MCP `list_quality_records` y
`get_quality_record`. Los subcomandos solo leen el proyecto; ningún comando escribe los registros ni
su interruptor. Una carpeta de proyecto o su `lila-project.json` se
rechazan. Son notas de tu propio trabajo y no demuestran que se cumpla ninguna norma.

- `lila quality list <proyecto.lila>`: todos los registros, primero los pendientes por fecha de
  vencimiento y luego los demás por su fecha más reciente. Filtros, que se combinan:
  `--type quality-audit|quality-finding|quality-action`, `--kind k`, `--state s` (`pending` es el
  estado pendiente de cada tipo), `--overdue`, `--process slug` (o el id de un proceso que ya no
  está), con él `--element id` y `--version id`, `--object tipo/id` (lo que trata de un riesgo o un
  control, lo que un rol tiene a su cargo, aquello de lo que un documento es evidencia), `--audit id`
  y `--finding id` (un id que ningún registro tiene se rechaza). `--json` imprime
  `{ file, enabled, today, counts, total, records, unreadable }`, con todas las filas.
- `lila quality show <proyecto.lila> <id>`, o `<tipo>/<id>` cuando registros de varios tipos tienen
  el id: un registro con su `description`, `cause` y, en una acción, lo que trata a través de sus
  hallazgos, y después `linked`: los hallazgos de una auditoría o las acciones de un hallazgo.

- `lila quality export <proyecto.lila> --out <archivo.xlsx> [--force]`: todos los registros como un
  libro, el de § 7.3, que nada importa. Un archivo que ya existe necesita
  `--force`, y el propio `.lila` nunca se sobrescribe. Hojas, en este orden: `summary` (`key`,
  `value`: `today`, `audits`, `findings`, `actions`, `overdue`, `unreadable`, `note`),
  `quality-audit`, `quality-finding`, `quality-action` (una fila por registro, en orden de id; a cada
  columna de referencia le sigue `<campo>.name`, y `about` es su JSON compacto) y, solo cuando un
  archivo de registro no se pudo leer, `unreadable` (`file`, `message`). Cada celda es texto o un
  número, nunca una fórmula. Un registro con una celda de más de 32.767 caracteres no tiene fila; el
  comando lo nombra. Una exportación de más de 50.000.000 de caracteres se rechaza. Los caracteres que
  un libro no admite se quitan de su celda ([RM-03](CATALOG_TYPES.md) § 10); el comando nombra el
  registro y la columna, y `--json` añade `lossy` (`[{ type, id, column }]`, 100 como máximo, con
  `lossyNotListed`), solo cuando hay alguno. En la hoja `unreadable` el `id` es el nombre del archivo, de 200 caracteres como máximo. `--json` imprime
  `{ file, project, today, rows, leftOut, unreadable }`: `leftOut` es `[{ type, id, field }]`, 100 como
  máximo, con `leftOutNotListed`, y `unreadable` es un número.

Los tres aceptan `--today AAAA-MM-DD` (por omisión la fecha local, que la respuesta lleva),
`--persons`, `--locale en|es` y `--json`. Sin `--persons`, el id de una persona escrito donde se
espera otra cosa se lee `una persona (nombre omitido)`; `name`, `description` y `cause` se imprimen
tal como están escritos, también en el libro. Un elemento de una versión guardada toma su nombre del
modelo congelado; mientras falte un archivo de la versión no se lee (`resolved: null`), y el libro
escribe su id. Una respuesta tiene como máximo 50.000 referencias; una lista recortada
dice cuántas quedan fuera (`aboutNotListed` y similares). Los rechazos terminan con `1` y
`E-REGISTRO`.

Con los registros desactivados, `list` solo da números (`counts`, con `overdue` en `null`), imprime
que los registros están ocultos y termina con `0`; `show` y `export` se rechazan.

El proyecto de ejemplo no tiene registros ni interruptor, así que el primer comando imprime esa
línea, con 0, y el segundo rechaza:

```bash
npx lila quality list examples/pedido.lila
```
Código de salida: `0`.

```bash
npx lila quality show examples/pedido.lila quality-finding-b7x1n5t9c3ld
```
Código de salida: `1`.

## `mcp`

Arranca el servidor MCP (`@lila-modeler/mcp`) por stdio, para que lo lance un cliente MCP, no algo que se
corre a mano en una terminal para leer su salida. Los detalles, el contrato de las tools y el
registro en clientes están en [`docs/es/MCP.md`](MCP.md); el comando de fondo es:

```text
node packages/engine/bin/lila.js mcp
```

`lila mcp` necesita `@lila-modeler/mcp` instalado junto al motor; la CLI sola se detiene con
`lila mcp: falta el paquete @lila-modeler/mcp`. Fuera de un clon, lo habitual es arrancar el
servidor con el comando del propio paquete, `npx -y @lila-modeler/mcp`.

## `process`

Crea un proceso a partir de un **esquema**, lee uno de vuelta (#97) y edita uno (#98). Un esquema es el proceso como
datos —carriles más una lista ordenada de pasos con ramas— y es el mismo JSON que recibe la tool
MCP `create_process`; su formato y sus reglas están en
[`docs/es/MCP.md`](MCP.md#crear-un-proceso-desde-un-esquema).

```text
lila process create --outline <archivo.json> -p <archivo.lila> [--name nombre] [--process slug] [--dry-run] [--json]
lila process show -p <archivo.lila> [--process slug] [--json]
lila process edit -p <archivo.lila> --ops <operaciones.json> [--process slug] [--dry-run] [--no-layout] [--json]
```

`process create` arma el BPMN, lo maqueta (pool, carriles, flujos), lo valida y lo agrega al `.lila`
como un `processes/<slug>/` nuevo con un escenario base `as-is.scenario.json`; si el `.lila` no
existe, lo crea. `--name` sustituye el nombre del esquema y `--process` elige el slug (si no, sale
del nombre). Nunca reemplaza un proceso: un slug que ya está en el archivo sale con `1` y no escribe
nada, igual que un esquema con problemas (se listan todos, cada uno con su ruta). `--dry-run` arma
y comprueba todo sin escribir. Imprime un resumen de una línea y los avisos del validador; `--json`
imprime en su lugar el objeto resultado de `create_process` y, si falla, `{ "error", "issues" }`
(cada problema con su `path` y su `message`) antes de salir con `1`. Con un `.lila` nuevo,
`--process` tiene que ser el slug que da el nombre.

```bash
npx lila process create --outline examples/outline/credit-application.json -p credit.lila --dry-run --lang es
```
Código de salida: `0`.

```text
Simulacro: se crearía el proceso "Credit application" (credit-application) en el archivo nuevo /…/credit.lila: 5 pasos, 2 carriles. No se escribió nada.
```

El slug `pedido` ya está en `examples/pedido.lila`, así que esto se rechaza:

```bash
npx lila process create --outline examples/outline/credit-application.json -p examples/pedido.lila --process pedido --dry-run
```
Código de salida: `1`.

`examples/outline/claim-escalation.json` es la escalación a las 48 horas de la
[guía para agentes](GUIA-AGENTES.md#ejemplo-escalar-a-las-48-horas): un temporizador de borde que
no interrumpe «Assess claim» y manda el siniestro a un supervisor a las 48 horas, un flujo por
defecto, variantes de tarea y una compuerta por eventos donde la confirmación del cliente compite
con un temporizador de cinco días que termina el caso con un evento de fin de terminación:

```bash
npx lila process create --outline examples/outline/claim-escalation.json -p claims.lila --dry-run --lang es
```
Código de salida: `0`.

```text
Simulacro: se crearía el proceso "Claim handling" (claim-handling) en el archivo nuevo /…/claims.lila: 10 pasos, 3 carriles. No se escribió nada.
```

Su escenario base corre una hora, como el de todo proceso creado: alarga `run.duration` (en la app
o con la tool MCP `patch_scenario`) antes de correrlo, o ningún caso llega al plazo de 48 horas.

`process show` imprime el esquema de un proceso, un paso por línea con su tipo, nombre, carril,
duración, recursos y a dónde va (`end`, `terminate`, o las ramas con su probabilidad y `default`);
los inicios van primero cuando el esquema los lista (`start` o `timer start`, y el paso al que
lleva cada uno), y cada temporizador de borde tiene una línea bajo su paso (`boundary <id>  timer`
o `timer (non-interrupting)`, su nombre, su demora y a dónde lleva), y también sus objetos de
datos (`data in` o `data out` y el nombre) y sus notas (`note` y el texto). `--json` imprime `{ slug, outline, warnings }`, con el esquema en
forma normal (la que devuelve `create_process`). Duraciones, recursos y probabilidades de rama
salen del `as-is.scenario.json` del proceso. Lo que un esquema no puede llevar se avisa por stderr.

```bash
npx lila process show -p examples/pedido.lila --lang es
```
Código de salida: `0`.

`process edit` aplica una lista de operaciones a un proceso, todas o ninguna: el arreglo JSON que la
tool MCP `edit_process` recibe como `operations` (`add`, `connect`, `remove`, `rename`, `setType`,
`moveToLane`, `addLane`, `removeLane`, `moveLane`, `addBoundary`, `annotate`, `addDataObject`, `setCalledProcess`…; formato y reglas en
[`docs/es/MCP.md`](MCP.md#editar-un-proceso)). Se
comprueba cada operación, se valida el resultado y el `.lila` se escribe solo si todo está bien; si
no, sale con `1`, no escribe nada y lista cada problema con el índice de su operación. El proceso se
maqueta de nuevo salvo con `--no-layout`, que conserva todas las posiciones y solo coloca las figuras
nuevas. Imprime un resumen, una línea por operación, notas (cada entrada de escenario que se quitó
porque ya no aplica, con sus valores anteriores, para que el proceso siga simulando; probabilidades de
rama que ya no suman 1) y los avisos del validador;
`--json` imprime el objeto resultado de `edit_process`. `--dry-run` no escribe nada.

`examples/outline/pedido-edit.json` agrega un paso "Charge" con duración y el cajero, renombra y
cambia el tipo de dos pasos, agrega dos carriles y pasa la cocina al carril de cocina:

```bash
npx lila process edit -p examples/pedido.lila --ops examples/outline/pedido-edit.json --dry-run --lang es
```
Código de salida: `0`.

```text
Simulacro: se editaría el proceso "pedido" (pedido) en /…/examples/pedido.lila: 6 operaciones, 0 elementos quitados. No se escribió nada.
  0: agregado task "Task_Cobrar" después de "Task_TomarPedido"
  1: renombrado "Task_Preparar": "Prepare food" → "Cook"
  …
```

Quitar el split paralelo es ambiguo (un flujo de entrada, dos de salida), así que se rechaza toda la
edición, el renombre incluido:

```bash
npx lila process edit -p examples/pedido.lila --ops examples/outline/pedido-edit-ambiguous.json --dry-run --lang es
```
Código de salida: `1`.

## Qué conserva una escritura de un modelo

Vale para los comandos y las herramientas MCP que escriben un modelo BPMN. La salida se escribe de
nuevo a partir de lo que el lector tomó del archivo; no se edita como texto.

- Una tabulación o un retorno de carro escritos como referencia (`&#9;`, `&#13;`, `&#xD;`) en un
  atributo o en el texto de un elemento siguen siendo una referencia, también cuando el cambio mueve o
  copia el valor. Un valor nuevo que pone el cambio se escribe con los caracteres, salvo que el archivo
  tenga ese mismo texto con referencias. Si un archivo tiene un texto de las dos maneras, cada uno se
  distingue por su lugar, y una copia en otro lugar se escribe con los caracteres. El espacio en blanco
  alrededor de un id no es parte del id y se va.
- Una escritura se rechaza, nombrando el elemento, cuando un elemento BPMN tiene dos veces un hijo
  del que solo se lee uno (dos condiciones en un flujo, dos `targetRef` en una asociación de datos) y
  el que quedaría fuera tiene un atributo o contenido. Dos `conversationAssociation` son la
  excepción: el formato los admite, se lee uno y el otro se pierde sin rechazo.

Esto no se conserva y nada lo avisa:

- Los comentarios XML (alguno dentro de un elemento de otra herramienta puede sobrevivir) y las
  instrucciones de procesamiento.
- El orden del texto mezclado en un elemento de otra herramienta: en `<a>uno<b/>dos</a>`, `uno` y
  `dos` salen juntos, antes de `<b/>`.
- El texto que es solo espacio en blanco, referencias incluidas, también junto a una sección CDATA:
  `<documentation>&#9;</documentation>` sale vacío.
- La forma: la sangría, el orden de atributos y declaraciones y las secciones CDATA, que pueden salir
  como texto escapado.

## Opciones generales

Aplican a cualquier subcomando, en cualquier posición de la línea de comandos:

- `--lang en|es` — idioma de la salida (los mensajes, no los nombres de columna ni los ids BPMN,
  que son un contrato estable). Por defecto: `LILA_LANG`, luego `LANG`, inglés si ninguna existe.
- `-h`, `--help` — uso de `lila` o de `lila <comando> --help`.
- `-v`, `--version`, o el subcomando `version` — imprime la versión instalada de `@lila-modeler/engine` y
  sale con `0`.

```bash
npx lila --version
```
Código de salida: `0`.

## Códigos de salida

| Código | Significado |
| --- | --- |
| `0` | El comando corrió; `validate` puede haber impreso avisos igual. |
| `1` | Error de uso, comando desconocido, un error de validación del modelo o del escenario, un esquema con problemas o un proceso que ya existe (`process create`), una edición rechazada (`process edit`), un escenario cuyo `model` no coincide con el archivo dado, un `.lila` que no se puede abrir o cuyo proceso o escenario no se encuentra, una exportación sin corrida o sobre un archivo existente, un rechazo del catálogo (`E-OBJETO-EN-USO`, `E-REVISION`, un id desconocido o campos inválidos), un `catalog import` con una fila rechazada (las demás filas se aplican igual), un `process elements` con un proceso que no pudo leer, o un error no capturado del comando (mensaje por stderr). |

## Para agentes

Un cambio de modelo solo es seguro de entregar después de este ciclo, todo sobre la salida
`--json` para que un script decida sin parsear prosa:

1. **Validar primero.** `lila validate model.bpmn --json`; revisar el código de salida y luego
   `errors` (`code`, `id`, `message`). Detenerse aquí si no es `0`: nada de lo que sigue es
   confiable.
2. **Correr con una semilla fija y réplicas suficientes** para un intervalo de confianza angosto:
   `lila run model.bpmn escenario.json --seed 1 --replications 30 --json results/run.json`.
3. **Leer `results/run.json`** con cualquier herramienta JSON. Su forma sigue
   `docs/RESULTS_FORMAT.md` y valida contra `runResultSchema` (`@lila-modeler/engine/result-schema`); los
   nombres de columna son el contrato de paridad de `docs/BIZAGI_PARITY.md`, no se traducen.
4. **Para evaluar un cambio**, escribir un segundo escenario que extienda (`extends`) al primero
   con solo las claves que cambian (`docs/SCENARIO_FORMAT.md`), y luego `lila compare
   model.bpmn base.json cambiado.json --seed 1 --replications 30 --json
   results/compare.json`. Leer `deltaRel` y `significant` de cada fila; una métrica puede moverse
   sin que `significant` sea verdadero con pocas réplicas.

Las tablas de texto en stdout llevan los mismos números; existen para una persona en una
terminal, no para parsearlas.

## Un `.lila` como entrada (#466)

Un comando que escribe un `.lila` conserva, byte a byte, una entrada que no puede usar y que no
coincide con su suma de verificación (CRC-32), y la guarda con una válida, así que al abrir el
proyecto ya no se avisa de ella. Ese comando lo dice una vez (#1367): un aviso en stderr con los
primeros veinte nombres de entrada y cuántos más hay y, en una respuesta `--json`, `damagedCarried`
con todos. Un archivo sin daño no
imprime nada nuevo.

Un archivo `.lila` es un **zip** de una carpeta de proyecto Lila (`docs/PROJECT_FORMAT.md`).
`validate`, `run` y `compare` lo aceptan donde aceptan un `.bpmn`; no hay que descomprimir nada
antes. El [`examples/pedido.lila`](../../examples/pedido.lila) del repositorio es la carpeta
`examples/pedido` en un solo archivo:

```bash
npx lila validate examples/pedido.lila
```
Código de salida: `0`.

Con un modelo `.lila`, un **argumento de escenario** se resuelve en este orden:

1. **Un archivo que existe** en esa ruta (relativa al directorio actual) es ese archivo, igual que
   con un `.bpmn`. Se simula contra el proceso del archivo `.lila`; su propio campo `model` no se
   compara con el archivo, y `validateScenario` sigue rechazando un id de elemento que el proceso
   no tenga.
2. **Si no, nombra un escenario del proceso**: por su nombre de entrada
   (`to-be-3-cajeros.scenario.json`), ese mismo nombre sin `.scenario.json` (`to-be-3-cajeros`) o
   el `"name"` del escenario (`"TO-BE 3 cashiers"`, que entonces tiene que ser único en el
   proceso). Su `model` y su `extends` se resuelven dentro del archivo, exactamente como en la
   carpeta del proyecto. Un nombre que no coincide con nada lista los escenarios que sí existen.

```bash
npx lila run examples/pedido.lila as-is --seed 42 --replications 3 --json results/run.json
```
Código de salida: `0`.

```bash
npx lila compare examples/pedido.lila as-is to-be-3-cajeros --seed 42 --replications 3
```
Código de salida: `0`.

Los dos imprimen, y escriben, exactamente lo mismo que esos comandos sobre
`examples/pedido/model.bpmn` y sus archivos de escenario. Las rutas de salida (`--json`, `--csv`,
`--xlsx`) no cambian: relativas al directorio actual, nunca dentro del archivo — la CLI no escribe
en un `.lila`.

**Varios procesos.** Un proyecto de versión 2 (un *repositorio*, `docs/PROJECT_FORMAT.md`) tiene
más de un proceso, cada uno con su modelo y sus escenarios. `--process <slug>` elige uno; con un
solo proceso es implícito, y con varios y sin `--process` el comando se detiene con un error que
lista los slugs. Un slug que no está en el proyecto también es un error, igual que `--process` con
un `.bpmn`:

```bash
npx lila validate examples/pedido.lila --process facturacion
```
Código de salida: `1`.

```text
lila run proyecto.lila as-is --process pedido --seed 1 --replications 30 --json results/run.json
```

**Avisos del catálogo (#95).** Para un `.lila` de versión 3 (un repositorio con catálogo), `validate`
también lista las referencias del proceso que no coinciden con ningún objeto del catálogo
(`W-REF-SIN-CATALOGO`) y sus actividades sin rol Responsable (`W-ACTIVIDAD-SIN-RESPONSABLE`), además
de, para todo el repositorio, los campos de referencia de objetos del catálogo que no coinciden con
nada (`W-REF-SIN-CATALOGO`) o repiten un id en una lista (`W-REF-DUPLICADA`): en una
sección `Avisos del catálogo (N):` de la salida de texto, cuando los hay, y en `catalogWarnings` con
`--json`. Nunca cambian el código de salida; un `.bpmn` y un proyecto de versión 1 o 2 imprimen
exactamente lo mismo que antes, y también se omiten cuando el modelo del proceso no se puede leer
sin perder contenido ([SEMANTICS.md § 17](SEMANTICS.md#17-catálogo-de-errores-y-avisos)).

**Versiones guardadas (#1224).** Para un repositorio con [versiones guardadas](VERSIONS.md),
`catalogWarnings` dice además qué archivos congelados cambiaron o faltan (`W-VERSION-CAMBIADA`,
`W-VERSION-INCOMPLETA`) y qué procesos tienen más de una versión liberada (`W-VERSION-LIBERADAS`), de
todo el repositorio y diga lo que diga `--process`; estos se mantienen cuando el modelo del proceso no
se puede leer. La carpeta de una versión guardada, `records/process-version/<id>/`, no es un proyecto:
abrirla o guardarla como tal se rechaza (`E-VERSION`). `validate`, `run` y `export diagram` siguen
aceptando su `model.bpmn`.

**Registros de calidad (#1293).** Mientras los [registros de calidad](QUALITY_RECORDS.md) del
repositorio están activados, `validate` también lista sus avisos, después de todos los demás y diga lo
que diga `--process`: una referencia que no se resuelve (`W-REGISTRO-AUSENTE`), una fecha que no
corresponde al estado o un hallazgo que no está abierto con una acción abierta (`W-REGISTRO-ESTADO`),
fechas en desorden (`W-REGISTRO-FECHAS`) y, pasados 1000, cuántos quedan fuera (`W-REGISTRO-LIMITE`).
Cada entrada es `{ code, file, field, message }`, la última `{ code, count, message }`. Un elemento de
una versión guardada se busca en su modelo congelado, aunque haya cambiado; mientras falte un archivo de
la versión, no da aviso.

Las tools MCP aceptan un `.lila` de la misma forma, y `patch_scenario` puede escribir un escenario
dentro de uno (`docs/MCP.md`).
