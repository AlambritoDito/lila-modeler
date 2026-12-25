# El formato de proyecto de Lila: la carpeta y el archivo `.lila`

> Leer en: [English](../PROJECT_FORMAT.md)

Un proyecto de Lila es una **carpeta** (ADR-018). Un archivo `.lila` es esa misma carpeta
**comprimida en zip**, con la misma disposición y los mismos nombres de archivo (ADR-027). Los dos
son el mismo proyecto en dos contenedores:

```bash
cd pedido && zip -r ../pedido.lila .   # un .lila válido
unzip pedido.lila -d pedido            # una carpeta de proyecto válida
```

Entre una forma y otra no se convierte, migra ni reescribe nada. La carpeta es lo que se guarda en
git —se compara y se fusiona, que es justo la razón de que sea la forma principal—. El `.lila` es
lo que se le pasa a alguien: un archivo que adjuntar, descargar o abrir con doble clic.

Un proyecto puede tener **varios procesos** (ADR-029, #498). Con uno que se llama como el
proyecto es la disposición de la versión 1 de abajo, sin cambios; con dos o más, o con uno que tiene
nombre propio, es un *repositorio* versión 2 en el que cada proceso
conserva esa misma disposición dentro de `processes/<slug>/` (ver [Versión 2](#versión-2-el-repositorio)).
Un repositorio con objetos de catálogo —roles, unidades, sistemas y documentos, y los del contrato
de [los tipos de catálogo](CATALOG_TYPES.md)— es la versión 3 (ver [Versión
3](#versión-3-el-catálogo)), tal como la define [el contrato del
repositorio](REPOSITORY_CONTRACT.md). Los mapas están especificados en [el formato de
mapas](MAPS_FORMAT.md) (RM-02) y los archivos adjuntos en [adjuntos](ATTACHMENTS.md) (RM-04): un
objeto `document` puede llevar un archivo, guardado bajo `attachments/`, que manejan `lila catalog
attach|detach|extract` ([CLI](CLI.md#archivos-adjuntos-936)); la app todavía no tiene una pantalla
para ello. El resto de la ADR-029, un almacén por objeto, no forma parte del formato; el [roadmap
organizacional](ROADMAP.md) dice en qué orden está planeado.

## Disposición

| Entrada | Qué es |
| --- | --- |
| `lila-project.json` | El manifiesto (abajo). Obligatorio en un `.lila`; opcional en una carpeta, donde se reconstruye si falta. |
| `model.bpmn` | El XML BPMN, byte a byte. Obligatorio. |
| `<nombre>.scenario.json` | Un documento de escenario crudo por escenario, con `extends` intacto: nunca se resuelve ni al entrar ni al salir. El nombre del archivo es la identidad del escenario: es a lo que apunta `extends`. |
| `runs/<id>.result.json` | Una corrida guardada: el `RunResult` del motor más las entradas que la produjeron (`docs/RESULTS_FORMAT.md`). |

Las entradas se escriben en un orden canónico —manifiesto, modelo, escenarios por nombre, corridas
por id— y con una fecha fija, así que guardar dos veces el mismo proyecto produce los mismos bytes.

**Un escenario quitado.** Un guardado en el mismo sitio borra de un `.lila` o de una carpeta un
escenario que el proyecto ya no tiene solo cuando la sesión lo tenía; ante la duda, se queda. Uno que
cambió en disco desde la última lectura da `E-CAMBIO-EXTERNO` y no se escribe nada, salvo que el
guardado sobrescriba.

- **En un `.lila`**, se puede borrar lo que encontró la última lectura o escritura correcta del
  archivo: un escenario, una corrida guardada o un proceso entero (que se va con sus escenarios y
  corridas).
- **En una carpeta**, su `*.scenario.json` (#1359) se borra cuando la sesión lo escribió o lo encontró
  la primera vez que leyó la carpeta. Una lectura posterior no añade nada a eso, así que un escenario
  que añade otro programa se queda hasta que un guardado lo escriba. También se quedan un enlace
  simbólico, un archivo que no se pudo leer, uno cuyo nombre ahora se escribe de otra forma
  (mayúsculas, forma Unicode) y uno que una lectura posterior encontró cambiado o ausente. «Guardar
  como», un proyecto nuevo, guardar un solo `.bpmn` y borrar un proceso no borran ninguno (la carpeta
  de un proceso borrado se queda, [abajo](#versión-2-el-repositorio)), y las corridas guardadas de un
  escenario quitado se quedan en `runs/`. Tras restaurar una copia de recuperación, el primer guardado
  en la carpeta de origen es un «Guardar como», así que el archivo de un escenario quitado antes del
  cierre se queda y se vuelve a leer en la siguiente apertura (#1402). Para borrarlo, cierra la
  aplicación, abre la carpeta, quita el escenario y guarda en el mismo sitio.
- **Una carpeta que otro programa convirtió en repositorio** (#1506). Un escenario que la sesión
  puede borrar en la raíz de una carpeta versión 1 abierta, y que el proyecto ya no tiene, se borra
  en el `processes/<slug>/` del proceso con ese `model.id`, y en ningún otro. Un guardado que no
  sobrescribe lo nombra, porque la sesión nunca lo leyó allí; haya cambiado o no entretanto, se va al
  sobrescribir. Si la carpeta se ha vuelto a leer, se queda.

**Un proceso sustituido** (#1399). Una carpeta versión 1 guarda un solo proceso en su raíz. Cuando un
guardado en el mismo sitio del mismo proyecto no escribe ninguno con el `model.id` de su manifiesto,
lo que el proceso anterior deja allí y el nuevo no tiene se mueve a `processes/<slug>-old/` (luego
`-old-2`, …), byte a byte y en el mismo commit de todo o nada: cada escenario que la sesión puede
borrar (arriba) y cada corrida guardada que escribió, o que encontró la primera vez que leyó la carpeta;
una lectura posterior no añade nada a eso. La carpeta aparte no se vuelve a leer, y «Guardar como» y las demás copias no la llevan.

- **Lo que el proceso nuevo escribe con el mismo nombre se escribe encima**, igual que `model.bpmn`:
  su `as-is.scenario.json` sustituye al anterior, que la persona borró con su proceso.
- **Nada más se mueve.** Un diagrama vuelto a dibujar, tenga los ids que tenga, sigue teniendo sus
  escenarios y corridas. Un archivo que la sesión nunca conoció (uno que añadió otro programa), un
  archivo que no se puede leer, un enlace simbólico y un nombre demasiado largo para escribirlo se
  quedan en la raíz, y el proceso nuevo los lee o los informa. También se queda todo cuando el
  manifiesto falta o no se puede leer, cuando el proceso nuevo tiene el mismo `model.id`, y tras una
  recuperación cuyo registro no dice nada de un archivo.
- **No en un guardado que no sea en el mismo sitio:** «Guardar como», una copia, guardar un solo
  `.bpmn`, un `.lila`.
- Un guardado cortado por un proceso al que se mata puede dejar archivos anteriores en la raíz; sus
  copias ya están en la carpeta aparte.

**Una lectura que no llega a abrirse.** Una lectura rechazada no cambia nada de aquello con lo que
compara el siguiente guardado ni de lo que puede borrar, y en la app de escritorio tampoco un «Abrir»
que no llega a abrir (por ejemplo, un BPMN que no se puede interpretar): un cambio hecho por otro
programa sigue dando `E-CAMBIO-EXTERNO`. La recarga tras un cambio externo aún no está cubierta: una
que no llega a abrir sigue contando, así que el guardado que la sigue escribe encima de ese cambio
sin preguntar ([#1471](https://github.com/AlambritoDito/lila-modeler/issues/1471)).

Un `model.bpmn` es UTF-8. Uno que no lo es (un archivo hecho a mano o por otra herramienta) se abre
con U+FFFD en lugar de lo que no se puede leer, y cada comando de `lila` que abre su proceso lo dice
por stderr. Mientras su texto no cambie, una escritura del `.lila` desde la CLI o MCP vuelve a
escribir los bytes que tenía. Las herramientas de la CLI y de MCP que editarían ese modelo se niegan
(`E-MODELO-NO-UTF8`): conviértelo a UTF-8 e impórtalo de nuevo (`lila process import --replace`).

La aplicación no los conserva para el diagrama que tiene abierto: vuelve a escribirlo, así que al
guardar, aunque no hayas editado nada, los bytes se sustituyen por UTF-8 con los caracteres de
sustitución. Solo los conservan los procesos que no se abrieron. «Guardar como» en una carpeta de
proyecto también escribe los caracteres de sustitución del diagrama abierto; el `.lila` de origen no se
toca.

Un `*.scenario.json` también es UTF-8. De uno que no lo es, en un `.lila` o en una carpeta de
proyecto, se avisa igual, nombrando el archivo. Un guardado que no cambia lo que dice el escenario (el
valor JSON, sea cual sea su formato o el orden de sus claves) vuelve a escribir los bytes que tenía:
desde la CLI, MCP o la aplicación, en el mismo sitio o como copia a un `.lila` o a una carpeta, también
cuando el proyecto pasa de un proceso a un repositorio o al revés.

Un escenario toma los bytes de su propio archivo y de ningún otro: el que tiene ese nombre en la carpeta
de su proceso, que se busca por el `slug` (en un proyecto versión 1, la raíz, que es el primer proceso
cuando el proyecto pasa a ser un repositorio). Cuando un repositorio versión 2 vuelve a un solo proceso y
el programa que lo guarda no dice cuál quedó, lo dice el id del modelo, si solo un proceso lo tiene. Dos
archivos que se leen igual pueden tener bytes distintos, así que lo que dice un escenario nunca decide.
Uno que no viene de un archivo propio (un proceso copiado con otro slug, una versión recuperada como
proceso, un escenario con otro nombre de archivo) se escribe en UTF-8, con los U+FFFD, y el archivo del que se copió
conserva sus bytes. Al recuperar una versión con U+FFFD en un escenario, y cuando lo que escriben
`patch_scenario` o `lila scenario patch` toma U+FFFD de un escenario que no es UTF-8, la respuesta lo
dice y nombra el archivo.

Las herramientas de la CLI y de MCP rechazan un cambio que dejaría U+FFFD en un escenario así
(`E-ESCENARIO-NO-UTF8`): sustituye en ese cambio todos los caracteres ilegibles, o convierte el archivo a
UTF-8 (en un `.lila`, descomprímelo, convierte el archivo y comprímelo de nuevo). Se aceptan escribir
sobre él un escenario sin U+FFFD y borrarlo. La aplicación escribe en UTF-8 un escenario que edites, con
los U+FFFD que tenga.

De un `*.scenario.json` que se le da a un comando por su ruta (`lila run`, `lila project create
--scenario`, `patch_scenario`) y que no es UTF-8 también se avisa; lo que se escribe a partir de él (un
proyecto nuevo, una corrida guardada) lleva U+FFFD.

Los demás archivos de texto de un proyecto siguen las mismas reglas: `lila-project.json`, las corridas
guardadas, los objetos del catálogo, los mapas y el `model.bpmn` de una carpeta de proyecto. De uno que
no es UTF-8 se avisa nombrándolo, y un guardado que no cambia lo que dice vuelve a escribir sus bytes,
tomados solo de su propio lugar: en el mismo sitio, en una copia entre un `.lila` y una carpeta, y
cuando la disposición lo mueve. Una corrida guardada nunca se sobrescribe: un guardado deja como está el
archivo de una corrida que contiene el mismo valor JSON, sea cual sea su formato o codificación, y
rechaza el que contiene otro (`E-RUN-DUPLICADO`).

- En el manifiesto, lo que dice es su proyecto, sus procesos, sus límites y sus revisiones: el formato,
  `engine` y los campos que esta versión no conoce no cuentan. Un cambio que lo escribiría con U+FFFD se
  rechaza (`E-ARCHIVO-NO-UTF8`; `E-ESCENARIO-NO-UTF8` es el de un escenario). La mayoría de las
  ediciones suben ahí una revisión, así que un manifiesto dañado normalmente hay que convertirlo antes a
  UTF-8. Una escritura que solo añade una corrida guardada lo deja como está.
- También se rechaza un cambio en un objeto del catálogo o un mapa dañado que dejaría U+FFFD en él
  (`E-ARCHIVO-NO-UTF8`).
- La aplicación, que avisa al abrir, escribe en UTF-8 lo que edites, con los U+FFFD que tenga.
- Un `model.bpmn` de una carpeta que se lee como Windows-1252 conserva sus bytes al guardar en el mismo
  sitio; una copia a un `.lila`, que es UTF-8, lleva los mismos caracteres convertidos.
- Un archivo de mediciones, ficha de versión o registro de calidad que no es UTF-8 no se carga y se
  conserva tal cual.

### Cuándo se guardó una corrida

Una corrida puede llevar `savedAt`, el momento en que se guardó, tal como lo escribe
`toISOString()` de JavaScript: en UTC y terminado en `Z` (`2026-12-02T09:30:00.000Z`; la fracción de
segundo es opcional). Es opcional e informativo: nada más en el archivo depende de él. Una corrida
está **sin fecha** cuando el valor falta o tiene cualquier otra forma (no es texto, no termina en
`Z`, lleva un desfase, es solo una fecha); sigue siendo válida y el valor se conserva tal como está
guardado. Las corridas guardadas antes de la 2.0 están sin fecha.

La última corrida guardada de un proceso es la corrida con fecha del instante más reciente. Si
ninguna tiene fecha, una corrida de las revisiones actuales del modelo y del escenario gana a una
anterior. Los empates restantes los gana el id mayor. Dos límites: un modelo editado y luego
deshecho cuenta como cambiado desde la corrida (la revisión solo sube), y un `model.bpmn` editado a
mano en un proyecto de carpeta sin subir la revisión no se detecta.

## El manifiesto

```json
{
  "version": 1,
  "id": "e2a1…",
  "name": "pedido",
  "model": { "id": "Process_Pedido", "name": "model.bpmn", "revision": 3 },
  "scenarioRevisions": { "as-is.scenario.json": 2, "to-be-3-cajeros.scenario.json": 1 },
  "engine": "1.0.0-beta.1"
}
```

`engine` es el único campo que la carpeta no tiene: la versión de `@lila-modeler/engine` que
escribió las corridas de este archivo. Es informativo —los lectores lo anotan y siguen— y a
propósito no forma parte del documento en memoria, así que abrir y guardar lo vuelve a sellar en
vez de arrastrar la versión de otra persona.

## Versión 2: el repositorio

Un proyecto con más de un proceso, o cuyo único proceso tiene nombre propio (#1175), se escribe en la
versión 2 (ADR-029). El manifiesto conserva su
nombre, `lila-project.json`, y lista los procesos; cada proceso es exactamente la disposición de la
versión 1, sin manifiesto propio, en su carpeta:

```
lila-project.json              manifiesto, "version": 2
processes/<slug>/model.bpmn
processes/<slug>/<nombre>.scenario.json
processes/<slug>/runs/<id>.result.json
```

```json
{
  "version": 2,
  "id": "e2a1…",
  "name": "pedido",
  "processes": [
    { "slug": "pedido", "name": "Pedido",
      "model": { "id": "Process_Pedido", "name": "model.bpmn", "revision": 3 },
      "scenarioRevisions": { "as-is.scenario.json": 2 } },
    { "slug": "facturacion", "name": "Facturación",
      "model": { "id": "Process_Facturacion", "name": "model.bpmn", "revision": 1 },
      "scenarioRevisions": {} }
  ],
  "engine": "1.0.0"
}
```

- **El slug es la carpeta**: minúsculas `a-z`, dígitos y guiones, único en el proyecto, sacado del
  nombre al crear el proceso y que no cambia al renombrarlo. `name` es lo que enseña la pestaña del
  lienzo. El orden de `processes` es el de las pestañas.
- **La versión 2 solo se escribe cuando hace falta.** Mientras el único proceso de un proyecto
  se llama como el proyecto, se guarda en la versión 1, byte a byte, así que las versiones de la app
  que solo leen la 1 lo siguen abriendo. Añadir un segundo proceso escribe la versión 2, y también un
  único proceso cuyo nombre no es el del proyecto (#1175): la versión 1 no tiene dónde guardar ese
  nombre y le da al proceso el del proyecto. Así, volver a un proceso escribe la versión 1 solo si el
  que queda se llama como el proyecto; si no, el proyecto sigue en la versión 2 y ese proceso conserva
  su nombre, su slug y su carpeta en cada guardado, desde la app, la CLI y el servidor MCP.
  Un manifiesto versión 2 que lista un solo proceso con el nombre del proyecto (escrito por otra
  herramienta, o editado a mano) se sigue leyendo como repositorio: ese proceso conserva su slug, y un
  proceso añadido después va a su lado en vez de moverlo a otra carpeta — hasta que se guarda con ese
  único proceso (versión 1). Desde entonces su slug sale otra vez del nombre del proyecto, así que
  puede cambiar, y un agente que siga pasando el slug viejo en `--process` (`process` en las
  herramientas MCP) recibe «no tiene el proceso». Con un solo proceso, omite `--process`. Las
  versiones de la app anteriores a #1175 que leen la versión 2 (también las 1.0.x) abren un proyecto
  versión 2 con un solo proceso, pero lo guardan en la versión 1 y ahí se pierde su nombre.
- **Un proyecto versión 1 se lee como un repositorio de un proceso**, en carpeta y en `.lila`. No
  se migra nada: abrirlo y guardarlo sin cambios devuelve los mismos bytes.
- **La carpeta se mueve, no se copia.** El primer guardado en versión 2 de una *carpeta* versión 1
  mueve el `model.bpmn`, los escenarios y las corridas del primer proceso de la raíz a
  `processes/<slug>/`, en el mismo commit de todo o nada que el resto del guardado. Volver a la
  versión 1 escribe otra vez los archivos de la raíz y deja `processes/` en disco para que lo quites tú.
  La carpeta de un proceso borrado también se queda, huérfana, y no vuelve: un proceso nuevo nunca
  toma un slug que esté listado en disco, que tenga carpeta en `processes/` o que se haya borrado
  en la sesión —«Cobro» pasa a `cobro-2`—, y el escritor rechaza (`E-CARPETA-OCUPADA`, sin borrar
  nada) un proceso nuevo cuya carpeta ya tenga escenarios o corridas de otro (no cuentan los archivos
  que tienen byte por byte lo que el guardado escribiría ahí: son los que deja un guardado cortado, y
  volver a guardar el mismo documento los toma). Un manifiesto editado a
  mano después de que la app lo leyera (uno que quita un proceso abierto, por ejemplo) se rechaza antes
  como `E-CAMBIO-EXTERNO`. El manifiesto se escribe después de los
  archivos de los procesos, así que un cierre brusco a mitad de ese primer guardado deja intacto el
  proyecto versión 1.
- **Los escenarios y las corridas son de cada proceso.** La simulación corre un proceso a la vez —el
  del lienzo— y una actividad de llamada sigue siendo una tarea con su propio tiempo; hacer doble
  clic en una abre el proceso cuyo id de proceso BPMN es su `calledElement`.
- **En el `.lila`**, lo que quede fuera de las carpetas `processes/<slug>/` listadas se avisa y se
  conserva, igual que un archivo suelto en un archivo versión 1 (ver [Qué se tolera](#qué-se-tolera-y-qué-no));
  un proceso listado sin su `model.bpmn` es fatal (`LILA-NO-MODEL`).

## Versión 3: el catálogo

Un repositorio con objetos de catálogo se escribe en la versión 3 ([el contrato del
repositorio](REPOSITORY_CONTRACT.md) § 1–2, ADR-032). Es la disposición de la versión 2 más un archivo
JSON por objeto, y un id para cada proceso del manifiesto:

```
lila-project.json              manifiesto, "version": 3
processes/<slug>/…             como en la versión 2
catalog/<tipo>/<id>.json       un archivo por objeto de catálogo
```

```json
{
  "version": 3,
  "id": "e2a1…",
  "name": "Hotel",
  "processes": [
    { "id": "process-4k9w2m7q1z8c", "slug": "front-desk", "name": "Front desk",
      "model": { "id": "Process_FrontDesk", "name": "model.bpmn", "revision": 2 },
      "scenarioRevisions": { "as-is.scenario.json": 1 } }
  ],
  "engine": "1.0.0"
}
```

```json
{
  "type": "role",
  "id": "role-7k2m9q4x1pzd",
  "name": "Recepcionista",
  "description": "Recibe a los huéspedes.",
  "revision": 2,
  "unitRef": "unit-b3r8w1c6k0qe"
}
```

- **Objetos.** Todo objeto tiene `type`, `id`, `name` (no vacío), `revision` (un entero, al menos 1)
  y, opcionalmente, `description` y `attributes` (una lista de pares de texto `{ "name", "value" }`).
  Los tipos de esta versión son `role` (`unitRef`), `unit` (`parentRef`), `system` (`ownerRef`, `url`)
  y `document` (`ownerRef`, `url`); una `url` es una dirección `http`/`https` que se muestra como
  enlace y nunca se descarga. El `attachment` de un `document` se lee y se comprueba
  ([adjuntos](ATTACHMENTS.md) § 2.6: lo que esté mal se avisa en `problems` y el archivo se conserva
  siempre); ninguna operación añade, abre ni quita uno todavía. Los campos que esta versión no conoce se conservan, en
  su orden. Los objetos de un tipo que no conoce (`risk`, `control`, `kpi`…) se leen comprobando su
  sobre y conservando todos sus campos, como objetos de solo lectura; [los tipos de
  catálogo](CATALOG_TYPES.md) (RM-03) especifican `position`, `person`, `risk-scale`, `risk`,
  `control` y `kpi`, que se leen así hasta que ese contrato se construya. Un archivo se escribe con
  sangría de dos espacios y un salto de línea final; un objeto que nadie cambió conserva los bytes
  con los que se leyó allí donde esos bytes viajan (todo guardado del motor, la CLI, el servidor MCP
  y el escritorio, y la app web hasta que se recarga), y si no se reescribe con los mismos campos.
- **Ids.** El id de un objeto nuevo es `<tipo>-<12 caracteres de [0-9a-z]>`, aleatorio; todo id
  cumple `^[a-z0-9][a-z0-9-]{0,63}$`, nunca cambia y nunca sale del nombre. Una referencia escrita a
  mano antes de que existiera el catálogo (`rol-1`) puede convertirse en un objeto con ese mismo id
  si cumple la gramática y no es un nombre que Windows rechaza (`con`, `nul`…). Los ids son únicos en
  todo el catálogo; el mismo id con dos tipos (una edición a mano, una fusión) carga los dos y se avisa.
- **Ids de proceso.** Cada proceso de un manifiesto versión 3 tiene un `id`, `process-<12
  caracteres de [0-9a-z]>`: su identidad de almacenamiento en el repositorio. Un proyecto versión 1
  o 2 recibe ids nuevos cuando pasa a la versión 3; solo se escriben en un manifiesto versión 3.
  `--process` (`process` en las herramientas MCP) sigue recibiendo el slug.
- **La versión 3 se escribe cuando hace falta, y después se queda.** El primer objeto de catálogo
  pasa el proyecto a la versión 3; quitar el último lo deja en la versión 3, con sus ids de proceso.
  Un proyecto versión 3 con un solo proceso sigue en `processes/<slug>/` en vez de volver a la
  versión 1, así que su slug no cambia nunca bajo un agente. Un objeto de catálogo o un nombre
  reservado (abajo) que aparezca en un archivo versión 1 o 2 —añadido a mano o por otra
  herramienta— se lee, y el siguiente guardado escribe la versión 3.
- **Un objeto roto** —que no es JSON, al que le falta un campo obligatorio o cuyo `type`/`id` no
  coincide con su ruta— se excluye y se explica en `problems`, y se conserva byte a byte: otros
  objetos pueden apuntar a él, y arreglarlo a mano no debe costar perderlo.
- **`limits`**, los límites opcionales de adjuntos del manifiesto, se vuelven a escribir tal como
  estaban; un miembro inválido (el máximo es 1 GiB, 1.073.741.824) se avisa en `problems`.
- **Las versiones anteriores se niegan limpiamente a abrirla**: de la 1.0.0-beta.15 a la 1.0.2 con
  `LILA-MANIFEST` («declara la versión 3»; una carpeta con `E-MANIFEST`), y las que solo leen la
  versión 1 con «falta model.bpmn». Abrir no cambia ningún archivo. Guardar *encima* no es igual de
  seguro: en esas versiones «Guardar como» sobre un `.lila` versión 3 lo sustituye, como cualquier
  archivo que no pueden leer, y la 1.0.x también guarda encima de la carpeta versión 3 del mismo
  proyecto si tiene un solo proceso (#1056).
- **Guardar un proyecto nunca escribe encima de una versión más nueva** (#1056). Ningún guardado,
  creación ni edición de un proyecto con esta versión reemplaza un `.lila` cuyo manifiesto declara
  una versión que no sabe leer (un número distinto de 1, 2 y 3): ni «Guardar como», ni
  «sobrescribir», ni `create_project` / `lila project create --force`. Una ruta que tú indicas para
  una exportación o un archivo de resultados (`--out`, `--json`, `saveTo`) no se comprueba, y el
  «Guardar como» de la versión del navegador tampoco comprueba. El rechazo es `E-MANIFEST` y no se escribe nada. Lo decide solo el manifiesto, así que
  se cumple aunque esta versión rechace antes otra cosa del archivo. Un archivo cuyo manifiesto no
  se puede leer (no es un ZIP, truncado, dañado, de 2 GiB o más) se trata como cualquier archivo
  ilegible.
- **En una carpeta** (#671) la versión 3 son los mismos archivos, descomprimidos; el manifiesto de la
  carpeta no lleva `engine`, como en las versiones 1 y 2. El primer guardado versión 3 de una carpeta
  versión 1 mueve sus archivos a `processes/<slug>/` en el mismo commit de todo o nada que usa la
  versión 2, junto con los objetos del catálogo: primero los objetos y los archivos de los procesos,
  luego el manifiesto y al final los archivos que salen de la raíz. Un fallo a mitad de camino
  devuelve la carpeta versión 1 ([el contrato del repositorio](REPOSITORY_CONTRACT.md) § 7). Un
  guardado escribe solo los archivos de objetos que cambiaron: un objeto que su archivo ya tiene, con
  el formato que sea, no se reescribe. El archivo de un objeto eliminado en la sesión se borra, pero
  solo si esta versión lo leyó como objeto; un archivo que otro añadió mientras tanto, o uno roto, se
  queda. Un archivo de objeto que cambió en disco desde que se leyó es `E-CAMBIO-EXTERNO`, como un
  modelo o un escenario, y el escritorio recarga cuando otro programa cambia un archivo de
  `catalog/`. Un archivo de mediciones de KPI (`records/kpi-observation/<id del KPI>.json`) sigue las
  mismas reglas y una más: las mediciones nunca se escriben sobre un archivo de esa ruta que esta
  versión no pudo leer, sea cual sea el guardado (`E-DOCUMENTO` en una carpeta, `LILA-DOCUMENT` en un
  `.lila`, y los dos nombran el archivo). Como en el archivo, un catálogo o una carpeta no vacía de un nombre reservado (`maps/`…)
  que aparece en una carpeta versión 1 o 2 se lee como versión 3, y el siguiente guardado la escribe.
- Las fichas de las versiones guardadas, `records/process-version/<id>.json`
  ([versiones](VERSIONS.md) § 2), son parte del documento: un repositorio con una es versión 3. Una
  ficha con algo inválido se explica en `problems`, se conserva byte a byte y nunca se sobrescribe
  (`E-DOCUMENTO` en una carpeta, `LILA-DOCUMENT` en un `.lila`, y los dos nombran el archivo). Una
  ficha sin cambios conserva los bytes con los que se leyó; una cambiada se escribe con sus campos en
  el orden de § 2.2, los desconocidos después, sangría de dos espacios y un salto de línea final. En
  una carpeta un guardado trata el archivo de una ficha como el de mediciones. Los archivos
  congelados, `records/process-version/<id>/`, son entradas conservadas (abajo); una carpeta de ellos
  cuyo archivo de ficha no existe da una línea en `problems`. Un escritor escribe los archivos de una
  versión nueva a partir del documento (`versionContents`), tal como los nombra su ficha. Un guardado
  en el mismo sitio omite (en una carpeta, borra) los archivos que nombra una ficha cuando esa ficha
  se leyó o se escribió en la sesión y el documento ya no la tiene, y una copia no los lleva. Todo lo
  demás se queda: un archivo que la ficha no nombra, y todos los de una ficha que la sesión nunca
  leyó, que también se conserva.
- Los registros de calidad, `records/quality-audit/`, `records/quality-finding/` y
  `records/quality-action/` con un `<id>.json` por registro, y su interruptor, `records/quality.json`,
  son parte del documento ([su contrato](QUALITY_RECORDS.md) § 2): un repositorio con uno es versión 3.
  Un archivo con algo no válido se explica en `problems`, se conserva byte a byte y nunca se escribe
  encima (`E-DOCUMENTO` en una carpeta, `LILA-DOCUMENT` en un `.lila`, y los dos nombran el archivo).
  Un archivo sin cambios conserva los bytes con que se leyó. En una carpeta, un guardado trata cada uno
  como un archivo de mediciones.

Las entradas se escriben manifiesto, procesos (como en la versión 2), objetos de catálogo ordenados
por tipo y luego por id, y al final los archivos de mapas, de mediciones, de fichas de versión y de registros de calidad con las entradas que se conservan tal como estaban (abajo), todo ordenado
por nombre, con la misma fecha fija: dos guardados del mismo repositorio siguen dando los mismos bytes.

## Versiones

`version` es `1`, `2` o `3`. Los cambios a este formato solo pueden **añadir campos opcionales**; lo
que haría que un lector interpretara mal un archivo lleva una `version` nueva, y el lector la rechaza
en vez de adivinar: el lector actual rechaza una versión 4 con `LILA-MANIFEST` (`E-MANIFEST` en una
carpeta, cuyo escritor tampoco guarda encima de un manifiesto de una versión que no lee, así que no
se escribe nada). Abrir nunca reescribe un archivo: los archivos están en el disco del usuario, no en
una base de datos que alguien controle, así que el lector toma cada forma publicada tal como es y
guardar escribe la actual. Un cambio que necesite una migración la trae consigo
([Compatibilidad](#compatibilidad)).

Una versión de la app que solo lee la versión 1 (hasta la 1.0.0-beta.14) rechaza limpiamente un
repositorio versión 2: busca el `model.bpmn` de la raíz antes de leer la versión del manifiesto, así
que el rechazo que da es «falta model.bpmn» (`E-NO-MODEL` en un `.lila`, `E-SIN-MODELO` en una
carpeta), nunca un proyecto leído a medias.

## Compatibilidad

Desde la 1.0.0, Lila promete:

- **Todo `.lila` escrito por una versión publicada abre en todas las versiones posteriores**, y sus
  escenarios corren. Eso incluye las betas anteriores a la 1.0. Los archivos congelados de
  `packages/engine/test/fixtures/released-lila/` las representan, y una prueba abre, corre, guarda
  y vuelve a abrir cada uno en cada build. Nunca se regeneran.
- **Un cambio de formato trae una migración y un fixture congelado.** Una `version` nueva llega con
  un lector para cada una de las anteriores: un archivo viejo se migra en memoria al abrirlo y no se
  escribe nada hasta que guardas. También añade a los fixtures congelados un archivo escrito por la
  última versión publicada antes del cambio.
- **Las entradas desconocidas se conservan.** Desde la 1.0.1 (#725, § 1.4 del [contrato del
  repositorio](REPOSITORY_CONTRACT.md)) las versiones 1 y 2 avisan de las entradas que no pueden
  usar y las vuelven a escribir sin cambios ([abajo](#qué-se-tolera-y-qué-no)). Hasta la 1.0.0 se
  avisaba de ellas y se descartaban al guardar.
- **Una forma que un escritor publicado dejó mal se repara al leer**, no se rechaza. Por ahora hay
  una:

**El proyecto de diagrama suelto (#613, #699).** Hasta la 1.0.0-beta.23, «Guardar como» de un
diagrama suelto (`ventas.bpmn`) como proyecto escribía el diagrama como `model.bpmn`, pero dejaba
`ventas.bpmn` en el `model.name` del manifiesto y en el `model` de los escenarios. Al reabrirlo,
toda corrida se detenía con «El escenario apunta a ventas.bpmn, pero el modelo activo es
model.bpmn». El lector ahora lo repara:

- El modelo de un `.lila` es siempre su `model.bpmn`, así que un manifiesto versión 1, o un proceso
  de uno versión 2, que nombra otro archivo se lee como `model.bpmn`.
- Si el `.lila` no contiene el archivo que nombraba el manifiesto, cada escenario cuyo `model` es
  exactamente ese nombre pasa a apuntar a `model.bpmn`. Un escenario que lo `extends` hereda el
  arreglo.
- Nada más cambia, revisiones incluidas, así que las corridas guardadas siguen vigentes. El
  siguiente guardado escribe los nombres reparados.
- Un escenario que nombra cualquier otro archivo se deja como está. También uno que nombra una
  entrada que el `.lila` sí contiene: esa entrada está fuera de la disposición y se conserva tal cual.
  «Ejecutar» sigue rechazando un modelo de verdad distinto, ahora y después de guardar.

Lo hace el lector de `.lila` del motor, así que el navegador, la app de escritorio, la CLI y el
servidor MCP abren ese archivo igual. Las carpetas de proyecto se leen tal como están.

## Qué se tolera y qué no

Abrir es tolerante donde el formato es flexible y estricto donde no lo es:

- Un `*.scenario.json` puede tener un **borrador que todavía no valida**: para eso se edita. Solo
  tiene que ser un objeto JSON.
- Un escenario ilegible o una corrida inválida se **excluyen y se explican** en los `problems` del
  proyecto; nunca abortan la apertura. Perder una corrida rota no debería costarte el proyecto.
  Su entrada se **conserva byte a byte** en el `.lila` (#725), así que guardar nunca borra lo que
  todavía puedes arreglar a mano, ni deja apuntando a la nada a los escenarios que heredan de él.
  Se mueve con su proceso cuando el proyecto pasa a ser un repositorio o vuelve a tener un solo
  proceso. Borrar el proceso que la contiene se rechaza hasta que la arregles o la quites a mano, y
  también cualquier guardado que la pondría donde el proyecto ya escribe una entrada.
- **Ningún guardado escribe encima de un archivo que no se pudo leer ni lo borra** (#1441). Un
  escenario o una corrida cuyo nombre necesita el guardado (también con otras mayúsculas) queda como
  `<nombre>.unreadable.scenario.json` o `<nombre>.unreadable.result.json` (`.unreadable-2`, … si
  está ocupado), con sus bytes, y la siguiente apertura lo informa ahí; el que se guarda se queda con
  el nombre. Cuando una carpeta de versión 1 pasa a ser un repositorio, todos los escenarios y
  corridas ilegibles de su raíz se mueven a `processes/<slug>/` del primer proceso; un enlace
  simbólico entre ellos, incluida la carpeta `runs`, hace que se rechace ese guardado y se nombra.
  Una herramienta que nombra su destino lo rechaza: `patch_scenario` con `saveTo` y `lila scenario
  patch`. También se rechaza el guardado que escribiría un objeto del catálogo o un mapa sobre un
  archivo que ya no se podía leer al abrir el proyecto (uno que se rompe después se reemplaza si
  eliges sobrescribir) y, en una carpeta que no cambia de forma, el guardado de una corrida con el id
  de una ilegible (`E-RUN-DUPLICADO`). Una copia en otra carpeta que tiene un proyecto lo
  sigue reemplazando entero, incluido lo que no puede leer.
- **«Guardar como» no borra nada de una carpeta que no tiene un proyecto** (#1562): sin `model.bpmn`
  ni un manifiesto con id. Sus archivos se quedan, se llamen como se llamen, y los que están donde la
  estructura los lee forman parte del proyecto desde la siguiente apertura. Un escenario sobre el que
  escribe el guardado se reemplaza, y uno que no se puede leer se conserva como
  `<nombre>.unreadable.scenario.json`.
- **Una copia no se lleva por delante nada que no se haya visto en una carpeta que la sesión
  conoce** (#1401). En una carpeta cuyo proyecto esta sesión ha leído, o ha escrito con una copia o
  con «Guardar como», una copia solo borra, o escribe encima de, los archivos que vio allí tal como
  están ahora. Si otro programa añadió o cambió
  uno después, la copia se rechaza (`E-CAMBIO-EXTERNO`, con su nombre) y no se escribe nada, salvo
  que ya tenga lo que la copia escribiría o que el guardado sobrescriba. Vale para los archivos de la
  estructura: los de proceso en la raíz y bajo `processes/`, `catalog/<tipo>/*.json` y las carpetas
  reservadas. Cualquier otra carpeta con un proyecto se reemplaza entera, también una que la sesión solo conoce por un
  diagrama suelto o por un registro de recuperación de una versión anterior.
- Que falte `lila-project.json` o `model.bpmn` es **fatal**: no hay proyecto.
- Una **marca de orden de bytes (BOM)** al principio de un archivo (una, y solo ahí) no forma parte
  de su texto, ni en un `.lila` ni en una carpeta (#1070). Guardar una carpeta deja como está un
  archivo con marca que ya dice lo que se iba a escribir, con su marca y su formato; el que cambia se
  escribe sin la marca.
- Las entradas con segmentos `..`, rutas absolutas, letras de unidad o barras invertidas se
  **rechazan sin más**: un zip que trae una no es un proyecto al que le falta un archivo.

**Lo que no está en la disposición de arriba se conserva, no se descarta**, en todas las versiones
([el contrato del repositorio](REPOSITORY_CONTRACT.md) § 1.4):

- Un `notes.md` dentro de un `.lila` aparece en `problems` como «not understood by this version;
  kept as is» (esta versión no lo entiende y lo conserva tal cual), y todo guardado lo vuelve a
  escribir byte a byte: el de la app, el de la CLI y el del servidor MCP. Lo mismo un escenario o
  una corrida que no se pudo leer (#725).
- Los nombres reservados para fases posteriores —`maps/`, `analysis/`, `dashboards/`, `records/`,
  `attachments/` y `processes/<slug>/process.json`— se conservan sin avisar, y pasan el repositorio
  a la versión 3. Bajo `attachments/`, un archivo al que ningún documento se refiere, uno cuyo tamaño
  no es el que declara su documento y un nombre que no es el de un adjunto se conservan y se avisan. `maps/` lo especifica [el formato de mapas](MAPS_FORMAT.md), `attachments/`
  [adjuntos](ATTACHMENTS.md), `records/kpi-observation/` [las mediciones de
  KPI](KPI_MEASUREMENTS.md), las fichas de `records/process-version/` [versiones](VERSIONS.md) y los
  registros de calidad [su contrato](QUALITY_RECORDS.md). Los archivos de mapas y de mediciones, las
  fichas de versión y los registros de calidad con su interruptor que esta versión sabe leer son parte
  del documento; cualquier otro de esas
  carpetas, también uno que no se pudo leer, se conserva.
- La basura del sistema operativo (`__MACOSX/`, `.DS_Store`, `Thumbs.db`) y los restos de los propios
  escritores (`*.tmp-*`, `*.prev-*`, `*.lock`) se descartan sin avisar.
- Un escenario o una corrida ilegible pertenece a su proceso y se mueve con él cuando el proyecto
  pasa de un proceso a varios o al revés. Borrar un proceso que todavía tiene uno se rechaza
  (`LILA-ENTRY-PATH`) en vez de perderlo: arregla o quita antes la entrada a mano (#725). Las
  entradas bajo un `processes/<slug>/` que el manifiesto no lista son una carpeta huérfana, y se
  conservan; un guardado que daría su slug a un proceso mientras la carpeta tiene un `model.bpmn`,
  un escenario o una corrida se rechaza (`LILA-ENTRY-PATH`) en vez de leerlos después como de ese
  proceso.

Se conservan **junto al** documento, nunca dentro: el documento es lo que cruza la frontera IPC del
escritorio (`structuredClone`) y va a la copia en `localStorage` del navegador (`JSON.stringify`), y
ninguno de los dos lleva bytes con honestidad. La regla es la de [adjuntos](ATTACHMENTS.md) § 9.1
(RM-04):

- **Un guardado en el sitio las deja donde están.** El motor, la CLI y el servidor MCP vuelven a
  escribir las entradas del `.lila` que sobrescriben, leídas dentro de su `.lila.lock`
  (`writeLilaFile`), así que toda escritura de un agente las conserva. Sobre el archivo del mismo
  proyecto se conservan diga lo que diga `saveAs`: una escritura ahí a la que no se le pasan es en
  el sitio y las toma del archivo. Un guardado en el sitio sobre un archivo que no se puede leer (de
  2 GiB o más, que no es un ZIP, truncado, con un manifiesto que esta versión no sabe interpretar)
  se rechaza con el código de ese fallo y no escribe nada; un «Guardar como» sobre un archivo así lo
  reemplaza (#814), salvo uno de una versión más nueva (#1056). En una carpeta el escritor solo toca los archivos que son suyos, así que se
  quedan en el disco sin tocar y no se avisan (salvo un symlink, o lo que una copia no podría llevar: ver abajo).
- **También los registros que añadió otro programa.** Un guardado que sobrescribe un `.lila`
  conserva cada objeto del catálogo, mapa, archivo de mediciones, registro de calidad (y el
  interruptor) y ficha de versión que la sesión nunca leyó ni escribió, como una carpeta conserva su
  archivo. El que la sesión leyó o escribió y el documento ya no tiene se borra, también si otro
  programa lo cambió mientras tanto; el que cambiaron los dos se escribe como lo tiene el documento.
  Sin «sobrescribir», el archivo cambiado se sigue rechazando con `E-CAMBIO-EXTERNO`. Un registro que
  otro programa dejó ilegible para esta versión no se borra: es una entrada conservada.
- **Y los escenarios, las corridas y los procesos que añadió otro programa** (#1392). Un guardado que
  sobrescribe conserva un escenario o una corrida añadidos a un proceso que el proyecto sigue
  teniendo, y un proceso entero, con sus archivos y su entrada en el manifiesto (listado después de
  los propios del proyecto), byte a byte en un `.lila` y sin tocarlos en una carpeta. Un proyecto de
  un solo proceso pasa a ser un repositorio en el disco. Se puede borrar lo que encontró la última
  lectura o escritura, como en [un escenario quitado](#disposición) para un `.lila`: un proceso que
  añadió otro programa se puede borrar en cuanto el proyecto se ha vuelto a leer. Un escenario
  conservado mantiene su revisión en el manifiesto, así que sus corridas guardadas siguen igual de
  vigentes. Un escenario o una corrida
  con un nombre que el proyecto también escribe es el mismo: se escribe el del proyecto. Un proceso es
  su id (versión 3) o su slug. Cuando el proceso de otro programa tiene el slug de uno que el proyecto
  añade, o el de uno que la sesión nunca leyó y que difiere del que tiene el proyecto, no se pueden
  escribir los dos: no se escribe nada (`E-CARPETA-OCUPADA`), y «Guardar como» en otro destino
  conserva lo tuyo. No entra: un proceso al que le falta su `model.bpmn`, un «Guardar como» sobre un
  destino que esta sesión nunca leyó ni escribió y, en una carpeta que el guardado convierte de
  versión 1 en repositorio, un escenario añadido en la raíz, que se queda ahí sin usarse.
- **Toda copia las lleva, byte a byte, en las dos direcciones**: `.lila` → `.lila`, `.lila` →
  carpeta, carpeta → carpeta y carpeta → `.lila`. Una copia escribe además cada objeto del catálogo
  que no cambió en la sesión con los bytes de los que se leyó. Al motor se le pasan: `preserved`
  (de `readLilaFile`, o `preservedFromFolder` para una carpeta) a `writeLilaFile`, y `kept` (de
  `keptFromPreserved`, o `keptFromFolder` para una carpeta) a `writeProjectFolder`. Una copia a una
  carpeta reemplaza entero el proyecto que haya allí, y rechaza los nombres que serían el mismo archivo en muchos
  sistemas (`LILA-NAME-CLASH`, mostrado como `E-NOMBRE-DUPLICADO`) antes de escribir nada. Quien
  llama al motor y escribe un destino nuevo sin pasarlas lo escribe sin ellas.
- **En Windows, se rechazan los nombres que no puede tener.** Una escritura a una carpeta (una
  copia, un guardado en el sitio, un escenario que crea `patch_scenario`) que crearía un nombre de
  dispositivo reservado (`con`, `nul`, `com1`…, también con extensión), un nombre acabado en punto o
  espacio, o uno con `< > : " | ? *` o un carácter de control, no escribe nada y lista los nombres
  (`LILA-ENTRY-PATH`, [adjuntos](ATTACHMENTS.md) § 9.1). Guardar como `.lila` funciona. Un nombre que
  la carpeta ya tiene no se rechaza; macOS y Linux no cambian.
- **Las entradas conservadas de una carpeta** son los archivos de la disposición que el lector no
  cargó (`listKeptEntries`, `readKeptEntry`): todo archivo bajo `attachments/`,
  `analysis/`, `dashboards/` y `records/`, en `maps/` solo un mapa excluido y cualquier archivo ajeno
  (un mapa válido se carga), `processes/<slug>/process.json`, y los objetos del
  catálogo, escenarios y corridas que excluyó. La basura nunca es una de ellas, y un symlink entre
  ellas se excluye y se avisa, nunca se sigue. **Los demás archivos ajenos de una carpeta** (un
  `README.md`, `.git/`, un `notes.md` en la raíz) no se llevan a un `.lila` ni se copian a otra
  carpeta: se quedan donde están, sin tocar. Una carpeta de la disposición que no se puede listar, o
  un nombre de archivo con `\`, se avisa al abrir, y una copia se rechaza (`LILA-ENTRY-PATH`) en vez
  de dejarlo fuera; un archivo que no se puede leer se rechaza cuando una copia llega a él
  (`E-CAMBIO-EXTERNO`), igual que una entrada que cambia mientras una copia la lee. Un guardado en
  el sitio los deja en paz. Desde un `.lila`, cada entrada conservada pasa a ser un archivo, incluida
  una que esta versión no entiende; pero los archivos bajo `catalog/` que no son
  `catalog/<tipo>/<nombre>.json` con un nombre de tipo válido, los que están bajo un
  `processes/<slug>/` que el manifiesto no lista y los que no son de Lila dentro de uno listado
  todavía no son entradas conservadas de una carpeta, así que una copia de esa carpeta los deja
  atrás sin decirlo.
- **El escritorio** recuerda, para el proyecto abierto, el `.lila` o la carpeta de donde lo leyó o
  donde lo escribió por última vez (#817). Guardar ahí es un guardado en el sitio, se llame como se
  llame la orden; guardar en cualquier otro sitio es una copia que las lleva, en todas las
  direcciones (de `.lila` o carpeta a `.lila` o carpeta). Su copia de autoguardado
  (`recovery.lila`) no las tiene: se quedan en ese archivo o carpeta, que nombra
  `recovery-source.json` junto a la copia, así que un proyecto restaurado vuelve a llevarlas y
  guardar en esa misma ruta es un guardado en el sitio. Si ese origen ya no está o ahora es otro
  proyecto, la restauración lo dice y el proyecto restaurado solo tiene el documento.
  El registro también lista lo que la sesión sabía de los archivos de ese origen, así que una
  restauración no borra ningún archivo añadido desde entonces, y trata un archivo cambiado o borrado
  desde entonces como un cambio externo (#1002).
- **La app web** las guarda en memoria para el archivo que abrió y las escribe en cada guardado a un
  archivo. La copia en `localStorage` que recupera la sesión tras recargar no puede tenerlas, así que
  al abrir un archivo así se muestra un aviso de que la recuperación automática no las incluirá.
  Tras una recarga, el siguiente guardado escribe el archivo sin ellas, en el archivo que el usuario
  elija, el original incluido (navegador: #818/#819).
- **El catálogo** forma parte del documento, así que siempre viaja: guardados, autoguardado,
  recuperación y toda escritura de un agente.

**Límites.** Un `.lila` tiene menos de 65 535 entradas, el manifiesto incluido, y pesa menos de
2 GiB (2 147 483 648 bytes): el escritor no tiene ZIP64, y Node no lee entero un archivo mayor. Un
guardado que llegaría a cualquiera de los dos límites se rechaza (`LILA-ARCHIVE-LIMIT`, mostrado
como `E-LIMITE-ARCHIVO`) antes de escribir nada, y todo lector rechaza un archivo de 2 GiB o más,
por su tamaño, con el mismo código. Una copia de carpeta a `.lila` se rechaza igual antes de leer
ninguna entrada conservada cuando sus tamaños ya lo deciden: una entrada de 2 GiB o más, los
archivos de `attachments/` (que se guardan sin comprimir) llegando juntos a 2 GiB, o demasiadas
entradas. La forma de carpeta no tiene ninguno de los dos límites: una copia de carpeta a carpeta
copia cada entrada conservada de archivo a archivo, sea cual sea su tamaño
([adjuntos](ATTACHMENTS.md) § 2.5, § 10.1).

Lo que un `.lila` ocupa una vez descomprimido también debe quedar por debajo de 2 GiB (#933): sobre
todos los registros del directorio, el mayor de su tamaño comprimido y su tamaño sin comprimir. Todo
lector rechaza lo demás antes de descomprimir nada, con el mismo código (`reason: 'inflated'` en el
motor) y un mensaje que dice que el archivo no se modificó, que según él ocuparía tanto y que se
puede descomprimir y abrir la carpeta como proyecto; el escritor se niega a escribir uno.

Un objeto del catálogo, escenario, corrida, archivo de mediciones o ficha de versión que anida
listas y objetos a más de 100 niveles no se analiza, por corto que sea (#1414): un guardado lo
sangra, y un archivo corto y profundo crecería hasta que la siguiente apertura lo rechazara. Un
archivo JSON de un proyecto de más de 1 000 000 de caracteres, el manifiesto incluido, no se analiza
si es así de profundo, o si contiene a la vez más de 2 000 000 de valores y más de uno por cada 8
caracteres (#1080): un archivo comprimido pequeño puede inflarse hasta un texto así, que costaría
gigabytes. Un manifiesto se rechaza con `LILA-MANIFEST` (`E-MANIFEST`, también en una carpeta);
cualquier otro archivo queda fuera, se explica en `problems` y se conserva como todo archivo que no
se pudo leer ([arriba](#qué-se-tolera-y-qué-no)). Un manifiesto más corto se lee a cualquier
profundidad: cuando un guardado lo sangraría más allá de estas cotas se escribe compacto, y cuando
eso tampoco es posible, el guardado se rechaza antes de escribir nada. Un mapa está acotado por sus
2 MiB ([mapas](MAPS_FORMAT.md) § 8.1). Las cotas son por archivo, no sobre el proyecto entero.

Un escritor exige lo mismo de cada objeto del catálogo, escenario, corrida, archivo de mediciones o
ficha de versión que compone, antes de escribir nada (#1414, #1440). El que tiene demasiados valores
para la longitud de su texto (un guardado vuelve a componer el archivo, así que uno largo que se
leyó gracias a su relleno sale más corto, y un documento de un `.lila.json` no tiene texto alguno)
se escribe con espacios al final hasta tener 8 caracteres por valor: la siguiente apertura lo lee, y
nada más cambia en él. Un escenario congelado en una versión guardada lleva los mismos espacios. Se
rechazan dos casos, nombrando el archivo, sin escribir ni descartar nada: una entrada demasiado
anidada (un escenario en borrador, o una corrida llegada en un `.lila.json` o en el almacenamiento
del navegador) y una con más de unos 67 millones de valores, que ningún texto que un lector admita
puede contener. Quita ese contenido, o elimina el archivo, y guarda de nuevo.

Una carpeta no vacía de un nombre reservado sigue haciendo del repositorio una versión 3, como
arriba. No se publica ninguna versión que lea la versión 3 antes de que las apps sigan esta regla
(valor recomendado por defecto, decisión del dueño pendiente: RM-04 § 19, decisión 5).

## Tipo MIME y extensión

El tipo MIME es `application/vnd.lila-modeler+zip`. No está registrado en la IANA; sigue la
convención del sufijo estructurado `+zip` (RFC 8081), así que un cliente que no sabe nada de Lila
puede reconocer igualmente que es un ZIP.

La extensión `.lila` tampoco está registrada. El único otro uso encontrado es **LARSIM «LiLa»**, un
formato de modelado hidrológico de las agencias del agua alemanas, sin tipo MIME registrado ni
asociación de archivos de escritorio: la colisión es nominal y ninguna herramienta nuestra ni suya
puede confundir uno con otro, porque un proyecto de Lila empieza con la firma ZIP `PK`.

## Dónde está el código

`packages/engine/src/project/`: `types.ts` (el contrato del documento), `document.ts` (validación
estructural, con códigos de error estables), `lila.ts` (`encodeLila`/`decodeLila` sobre `fflate`, los
manifiestos de las versiones 2 y 3, y `decodeLilaArchive`, que además devuelve las entradas que se
conservan junto al documento), `repository.ts` (`processesOf`/`withProcesses`, que pliegan la lista
de procesos en el documento: sus campos de primer nivel son el primer proceso, y `process`/`processes`
llevan el resto), `catalog.ts` (objetos de catálogo e ids: `newCatalogId`, `newProcessId`,
`isCatalogId`, `isAdoptableId`) y `upgrade.ts` (`formatVersionOf`, `upgradesToVersion3`,
`asVersion3`, `withCatalog`: en qué versión se escribe un documento, y el paso sin vuelta a la 3). Se publica como `@lila-modeler/engine/project`, que sigue siendo apto para el navegador. La mitad de
disco es `packages/engine/src/project-fs/`, publicada como `@lila-modeler/engine/project-fs` (solo
Node, #466): el lector/escritor de carpetas `projectIO.ts`, el archivo `.lila` `lilaFile.ts` e
`input.ts`, que abre un proceso de un `.lila` para la CLI y el servidor MCP y escribe un escenario de
vuelta. El escritorio, la CLI y el servidor MCP la usan.

Un lector no se cree ningún registro que pueda comprobar (#845): el directorio central debe estar
donde dice el registro final, medir lo que dice y tener ese número de entradas; una entrada
comprimida debe descomprimirse a su tamaño declarado; una entrada almacenada debe declarar los dos
tamaños iguales y terminar donde empieza el registro siguiente, o en su descriptor de datos. Dos
registros no pueden solaparse ni tener el mismo nombre, y el nombre en la cabecera local de una
entrada debe ser, byte a byte, el del directorio, porque ninguna suma lo cubre (#933). Si no,
el archivo se rechaza entero con `LILA-ARCHIVE-DAMAGED` (`E-ARCHIVO-DANADO`) y queda como estaba.
Además, cada entrada se comprueba contra el CRC-32 del
directorio central (#951), y el contenido dañado nunca se toma por bueno. Una diferencia en un
escenario, corrida, medición, mapa u objeto de catálogo que ya no se puede leer se trata como
cualquier archivo ilegible: se excluye, se conserva byte a byte y se informa en `problems`, con la
suma de verificación, y el resto del proyecto se abre (tras guardar tiene una suma válida y sigue sin
poder leerse, así que sigue excluido). Una diferencia en una entrada de adjunto
(`attachments/<sha256>[.<ext>]`) se conserva y se informa igual. Una escritura que conserva una de
esas entradas nunca se detiene por ella: guarda los bytes tal como están con una suma válida y, como
al abrir ya no se avisa de nada, el motor nombra la entrada en el informe de esa escritura
(`damagedCarried`, #1367), que la CLI y el servidor MCP dicen una vez. Cualquier otra (el manifiesto, un
modelo, contenido que todavía se lee, una entrada que esta versión no lee) rechaza el archivo y
nombra la entrada. La basura y las carpetas no se comprueban. Una entrada cuyo nombre solo una de
sus dos cabeceras marca como UTF-8 se lee como dice el directorio, y un registro de carpeta (un
nombre que termina en `/`) que contiene bytes se ignora; `problems` nombra ambas.

Para rescatar los archivos de un archivo rechazado, descomprime una copia con una herramienta que
informe de los archivos dañados, como `unzip` de Info-ZIP (algunas se detienen en el primero, otras
no dicen nada), quita de la carpeta la entrada que nombra el mensaje y cualquier otra que la
herramienta marque, y abre la carpeta como proyecto en la app de escritorio. Una carpeta no guarda
sumas de verificación, así que un archivo dañado que se quede en ella se lee como bueno. Una carpeta
sin el `model.bpmn` de un proyecto no se abre; en un repositorio, cada carpeta dentro de `processes/`
todavía se puede abrir por separado.

Los códigos del motor son `LILA-ZIP`, `LILA-ARCHIVE-DAMAGED`, `LILA-NO-MANIFEST`, `LILA-MANIFEST`, `LILA-NO-MODEL`,
`LILA-ENTRY-PATH` (el contenedor) y `LILA-DOCUMENT`, `LILA-PROBLEMS`, `LILA-RUN`, `LILA-RUN-INPUTS`
(el documento). Cada interfaz los redacta a su manera: el escritorio los traduce a sus propios
`E-ZIP`, `E-ARCHIVO-DANADO`, `E-NO-MANIFEST`, `E-MANIFEST`, `E-NO-MODEL`, `E-ENTRY-PATH`, `E-DOCUMENTO`, `E-DIAGNOSTICO`,
`E-CORRIDA`, `E-ENTRADAS-CORRIDA` en la frontera IPC (un mapa explícito en `lilaFile.ts`, listado en
la cabecera de `bridge.ts`); la app web los traduce en `apps/web/src/project.ts`. Guardar un `.lila`
pasa por las mismas guardias `E-CARPETA-OCUPADA`/`E-CAMBIO-EXTERNO` que guardar una carpeta, con un
`<archivo>.lila.lock` junto al archivo mientras comprueba y escribe, para que quienes escriben desde
procesos distintos (el escritorio, la CLI, servidores MCP) se turnen; quien no consigue el bloqueo en
3 segundos rechaza con `E-ARCHIVO-OCUPADO` (no se escribe nada). Quien lo tiene lo toca cada 2
segundos, así que un bloqueo sin tocar durante 10 segundos se borra como restos de un cierre
inesperado; nadie borra un bloqueo cuyo token (un id aleatorio escrito dentro) no haya comprobado.

Antes de borrar un bloqueo así de un `.lila`, quien escribe borra los temporales de ese archivo
(`<archivo>.lila.tmp-<id aleatorio>`, y ningún otro). Así, un programa que estuvo suspendido más de
10 segundos (un equipo que se duerme) no puede reemplazar un guardado más nuevo al despertar: su
guardado se rechaza con `E-ARCHIVO-OCUPADO`. Si no se pueden borrar (o no se puede listar la carpeta),
no se escribe nada y la respuesta es `E-DESTINO-INVALIDO`, que nombra el archivo o la carpeta que lo
impide. El bloqueo se queda: los guardados se rechazan hasta que vuelva a cumplir 10 segundos, y
entonces se intenta borrarlos otra vez. Un temporal borrado así es de un guardado que
nunca terminó: el `.lila` conserva el último que sí.

Guardar un `.lila` que es un enlace simbólico escribe el archivo al que apunta, así que el enlace
sigue siéndolo; el temporal y el bloqueo quedan junto a ese archivo, los mismos para los dos nombres.
Un enlace que no lleva a ningún archivo se rechaza con `E-ENLACE-ROTO`. Un archivo sin permiso de
escritura (el atributo de solo lectura en Windows) se rechaza con `E-SOLO-LECTURA`, también si se
pidió sobrescribir. Ninguno escribe nada.

### Solo se leen archivos normales

Un archivo de una carpeta, un `.lila`, un bloqueo y una ruta que nombra un escenario se leen solo
cuando son archivos normales, directamente o a través de un enlace simbólico que por lo demás se
acepte. Cualquier otra cosa (una tubería con nombre, un socket, una carpeta, un dispositivo) no se
abre. La lectura que lo necesita se rechaza con `E-NO-REGULAR`, nombrándolo; un manifiesto que es un
enlace a una de esas cosas se rechaza igual. Una tubería, un socket o un dispositivo donde los archivos
de una carpeta solo se listan (un escenario, una corrida, `process.json`, un objeto del catálogo, un
mapa, un archivo bajo `records/` o `attachments/`) se pasa por alto y se avisa en los problemas con
`E-NO-REGULAR`; ningún guardado lo sustituye ni lo borra, y una copia no lo lleva. Una carpeta con uno
de esos nombres se pasa por alto sin aviso, como antes.

La única excepción es lo que el usuario escribe para `lila`: una ruta en su línea de órdenes, la
contenga como la contenga el argumento (`ruta`, `--opcion=ruta`, `nombre=ruta`), y `/dev/stdin` o
`/dev/fd/N` se escriban donde se escriban, `extends` incluido, pueden ser una tubería, para que
`lila run model.bpmn <(…)` y `--ops /dev/stdin` sigan funcionando. Un `.lila`, los archivos de una
carpeta que se abre, un adjunto y las hojas de un catálogo o de mediciones tienen que ser archivos
normales.

### Varios programas escribiendo en una carpeta

Quien escribe en una carpeta de proyecto (el guardado del escritorio, `patch_scenario`) tiene
`lila-project.json.lock` en la carpeta, con las mismas reglas, desde que comprueba hasta que registra
lo que escribió. El nombre no depende del manifiesto: una carpeta versión 1 que solo tiene un
`model.bpmn` usa el mismo bloqueo, y también quien guarda un solo `.bpmn` de la carpeta. La carpeta
de un proceso de un repositorio se escribe con el bloqueo del repositorio.

- **Ningún archivo falta nunca.** Cada archivo anterior se conserva junto al nuevo como `*.prev-*`
  (un enlace duro, o una copia donde el disco no los admite) y el nuevo se renombra encima. Solo se
  aparta un archivo que el guardado quita. Los `*.prev-*` se borran cuando todo está en su sitio.
- **Un bloqueo perdido.** A quien queda detenido más de 10 segundos (un equipo en reposo) otro puede
  quitarle el bloqueo. Vuelve a leer su token antes de cada archivo: si ya no está, se detiene, borra
  sus propios temporales y no deshace nada, porque deshacer podría borrar lo que guardó el otro. Si no
  había escrito nada responde `E-ARCHIVO-OCUPADO`; si no, `E-GUARDADO-CORTADO`. Si lo que falta es la
  carpeta (se movió o se borró durante el guardado), responde `E-DESTINO-INVALIDO` (`patch_scenario`
  lo dice con palabras): nadie tomó el relevo. La carpeta no se vuelve a crear en su ruta anterior; si
  se movió, lo que ya se había escrito se fue con ella. Mientras una
  carpeta grande aún se está borrando archivo por archivo todavía no falta, y el guardado puede
  responder con lo primero que haya fallado.
- **Quitar un bloqueo.** Un bloqueo solo lo quita, su dueño u otro, quien tiene el archivo de reclamo
  de ese mismo bloqueo (`*.lock.stale-*`, creación exclusiva), así que de varios que encuentran el
  bloqueo de un cierre inesperado ninguno quita el que otro acaba de tomar. Un cierre en ese instante
  puede dejar un archivo de reclamo vacío, que no hace nada y se puede borrar.
- **Una carpeta escrita a medias**, por un bloqueo perdido o por un cierre inesperado, conserva sus
  `*.prev-*`. La próxima vez que se abre, los problemas del proyecto dicen que un guardado se cortó y
  los nombran. Nunca se borran por el usuario.
- **Abrir durante un guardado.** Lo que se abre es un solo guardado, nunca los archivos de dos. Al
  abrir se espera a que termine el guardado, o a que su bloqueo cuente como restos de un cierre, y la
  carpeta se vuelve a leer si hubo un guardado mientras se leía. Si a los 11 segundos sigue en marcha,
  los problemas del proyecto lo dicen. La carpeta de un proceso de un repositorio, abierta sola,
  espera igual los guardados del repositorio e informa de sus guardados cortados. Un programa que
  guarda una y otra vez sin pausa puede hacer esperar a quien abre hasta que este avise de que aún se
  estaba guardando.
- `patch_scenario` se niega, como cambio en disco, cuando otro guardó uno de los archivos con los que
  calculó su resultado antes de que él tuviera el bloqueo.
