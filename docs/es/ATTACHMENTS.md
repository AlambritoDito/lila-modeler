# Adjuntos (RM-04): los bytes de un archivo dentro de un repositorio

> Leer en: [English](../ATTACHMENTS.md).

**Estado:** aceptado el 2026-12-08 (ADR-036; propuesto el 2026-12-07); el contrato del trabajo de adjuntos del plan
organizacional. **Nada de este documento está implementado salvo lo que dice «hoy».** Convierte los
§ 1.2, § 1.5, § 5 y § 6 de [el contrato del repositorio](REPOSITORY_CONTRACT.md) (RM-01) en algo que
se puede construir sobre el código tal como está en 2.0.0-alpha.2, donde el lote A1 no construyó el
diseño de almacenamiento de RM-01 (ni almacén de conjuntos de cambios ni copia de trabajo en
IndexedDB). El § 22 dice qué frases de RM-01 siguen en pie y cuáles cambian. Los contratos hermanos
son mapas (RM-02, ADR-034, `docs/MAPS_FORMAT.md`) y tipos de catálogo (RM-03, ADR-035,
`docs/CATALOG_TYPES.md`); este es dueño de la mecánica de los bytes de archivo y de nada de lo suyo.

También es dueño de un mecanismo más ancho que los adjuntos: **toda entrada conservada sobrevive a
todo camino de guardado** (§ 9.1). Un adjunto es una entrada conservada, y también lo son un mapa
de RM-02, una entrada que esta versión no entiende, un objeto roto y un escenario o una corrida
ilegibles. Hoy varios caminos de guardado las pierden todas; la regla que cierra esos caminos se
escribe aquí una vez, para todas.

**Debe**, **no debe** y **puede** son normativos. «La app» es la app web y la de escritorio por
igual; «el motor» es `@lila-modeler/engine` (y, a través de él, la CLI y el servidor MCP). «Hoy» es
`origin/lote/a1-v2` en 2.0.0-alpha.2; «1.0.x» es 1.0.2 en `origin/main`. Lo marcado **(ejecutado)**
se comprobó corriendo el motor compilado de esa versión sobre archivos y carpetas hechos a mano; lo
marcado **(leído)** sale de leer el código que se nombra al lado.

## 1. Qué es un adjunto

- Un adjunto son **los bytes de un archivo, propiedad de un objeto `document`** del catálogo. Solo
  los objetos `document` llevan bytes (decisión 2 del orquestador). Un rol, un sistema, un riesgo,
  un control, un proceso, un elemento BPMN o un mapa que necesita un archivo se refiere a un objeto
  `document` por su id; ninguno nombra nunca una entrada de `attachments/`.
- **Un adjunto por documento** (RM-01 § 6 sigue en pie). Un documento con varios archivos son
  varios objetos documento. Es también lo que documenta ADONIS: un «Referenced document» por objeto
  Document (§ 17). El nombre de campo `attachments` (plural) queda reservado en los objetos
  `document` para que un contrato posterior pueda añadir una lista sin chocar.
- Un documento sin adjunto es solo metadatos, o una `url`. `url` y `attachment` pueden estar los
  dos: el enlace es donde vive el documento, el adjunto es la copia que viaja.
- Los bytes viven en una entrada, `attachments/<sha256>[.<ext>]`, direccionada por contenido e
  inmutable (§ 2.2). El campo `attachment` del documento lleva los metadatos (§ 2.1).
- Un adjunto hace que el repositorio sea **versión 3**; no hace falta una versión nueva (§ 12).
- **Entradas conservadas** son lo que un contenedor tiene al lado del documento y vuelve a
  escribir tal como lo encontró: en un archivo, `LilaPreserved.entries`
  (`packages/engine/src/project/lila.ts`); en una carpeta, la lista del § 9.1. Las entradas de
  adjunto son entradas conservadas con gramática y con dueño.

## 2. Esquema normativo

### 2.1 El campo `attachment` de un objeto `document`

| Campo | Tipo | Obligatorio | Significado |
| --- | --- | --- | --- |
| `file` | texto | sí | La ruta de la entrada. Debe ser igual a la ruta derivada de `sha256` y `name` (§ 2.2). |
| `name` | texto | sí | El nombre original del archivo, que se muestra y se usa al abrirlo o exportarlo (§ 2.3). |
| `mediaType` | texto | sí | Sale de la extensión de `name` cuando se añadió el archivo (§ 2.4). Nunca se deduce del contenido ni decide qué hace la app con el archivo. |
| `size` | entero ≥ 1 | sí | Bytes de la entrada. No mayor que 4.294.967.295. |
| `sha256` | texto | sí | SHA-256 de los bytes, 64 caracteres hexadecimales en minúsculas. |

Los miembros se escriben en ese orden; los que esta versión no conoce se conservan después, en su
orden, mientras el adjunto no se sustituya. Sustituir o quitar el adjunto sustituye o quita el campo
entero. Los campos conocidos del objeto siguen el orden de `TYPE_FIELDS` en
`packages/engine/src/project/catalog.ts`: `ownerRef`, `url`, `attachment`.

```json
{
  "type": "document",
  "id": "document-x9d2k7m4q1wa",
  "name": "Check-in form",
  "description": "What the receptionist fills in when a guest arrives.",
  "revision": 2,
  "ownerRef": "role-7k2m9q4x1pzd",
  "attachment": {
    "file": "attachments/9b74c9897bac770ffc029102a200c5de1b8b2c3a4f5e6d7c8b9a0f1e2d3c4b5a.pdf",
    "name": "Check-in form.pdf",
    "mediaType": "application/pdf",
    "size": 48213,
    "sha256": "9b74c9897bac770ffc029102a200c5de1b8b2c3a4f5e6d7c8b9a0f1e2d3c4b5a"
  }
}
```

### 2.2 La entrada

```
attachments/<sha256>[.<ext>]
```

- Gramática del nombre completo de la entrada: `^attachments/[0-9a-f]{64}(\.[a-z0-9]{1,10})?$`. Un
  solo nivel; sin subcarpetas.
- `<ext>` es la **extensión de `name`**: los caracteres tras su último `.`, en minúsculas, cuando
  ese punto no es el primer carácter y cumplen `^[a-z0-9]{1,10}$`; si no, no hay. No se normaliza
  (`jpeg` sigue siendo `jpeg`). Está solo para que una persona pueda abrir el archivo desde una
  carpeta; la identidad es el hash.
- **La deduplicación es por nombre de entrada.** Dos documentos cuyos archivos tienen los mismos
  bytes y la misma extensión comparten una entrada. Los mismos bytes con otra extensión son otra
  entrada.
- **Inmutable.** Una entrada nunca se reescribe. Un archivo distinto es una entrada distinta.
- En un `.lila` una entrada de adjunto va **almacenada, sin comprimir** (nivel 0), con la marca de
  tiempo fija de toda entrada. Hoy `encodeLila` ya lo hace con todo nombre bajo `attachments/`
  (ejecutado).
- Un nombre bajo `attachments/` que no cumple la gramática (`attachments/notes.txt`,
  `attachments/2026/x.pdf`) **no es un adjunto**: se conserva byte a byte como cualquier entrada
  que esta versión no entiende, se informa (§ 2.6), nunca cuenta para los límites y nunca se quita.
- **Los nombres se comparan exactos, tal como los da el listado.** En una carpeta sobre un sistema
  de archivos que no distingue mayúsculas, un archivo cuyo nombre difiere de `file` solo en
  mayúsculas no es esa entrada: el documento está `missing` y el archivo cae en V6 (las mayúsculas
  quedan fuera de la gramática). El lector nunca abre una ruta que él construyó para ver si el
  sistema de archivos la resolvería.
- Los restos del sistema operativo y de los escritores bajo `attachments/` (`.DS_Store`,
  `Thumbs.db`, `*.tmp-*`, `*.prev-*`, `*.lock`; RM-01 § 1.4) se descartan sin informe **antes** de
  que ninguna regla del § 2.6 los mire.

### 2.3 El nombre del archivo

`name` es lo que ve el usuario y como se llama una copia exportada.

- **Al añadir un archivo**, su nombre base se normaliza a Unicode NFC y **se guarda en esa
  forma**, para que el mismo archivo dé los mismos bytes en `catalog/document/<id>.json` tanto si
  el sistema entrega el nombre compuesto como descompuesto (macOS da NFD). El alta **se rechaza**
  (`E-ADJUNTO`, motivo `name`) cuando el nombre normalizado está vacío, mide más de 255 bytes en
  UTF-8, o contiene `/`, `\`, un carácter por debajo de U+0020, U+007F–U+009F, o un control
  bidireccional (U+061C, U+200E, U+200F, U+202A–U+202E, U+2066–U+2069). No se rechaza nada más:
  `CON.pdf` o `a:b.pdf` es un nombre válido en el repositorio, que nunca usa `name` como ruta.
- **Al leer un repositorio**, `name` se conserva como esté, contenga lo que contenga, y **no hace
  inválido el adjunto**: solo tiene que ser un texto. Un repositorio recibido o editado a mano
  puede traer ahí cualquier texto; la protección no es un rechazo al leer sino la regla siguiente.
- **Todo uso de `name` fuera del repositorio pasa por `safeExportName`**: un archivo escrito al
  abrir o exportar, el nombre de una descarga, un atributo `title` o `download`, la ruta por
  defecto de un diálogo. Es una función total del nombre guardado y del **nombre de la entrada**
  (§ 14):
  1. normalizar a NFC;
  2. quitar todo carácter por debajo de U+0020, U+007F–U+009F y los controles bidireccionales de
     arriba;
  3. sustituir cada uno de `< > : " / \ | ? *` por `_`;
  4. tomar la raíz: el texto hasta el último `.` cuando lo que le sigue es la extensión de la
     entrada sin distinguir mayúsculas, y si no el texto entero; quitar espacios y puntos al
     principio y al final;
  5. si la raíz, comparada sin mayúsculas, es un nombre de dispositivo reservado (`con`, `prn`,
     `aux`, `nul`, `com1`–`com9`, `lpt1`–`lpt9`), también cuando le sigue `.` y algo más,
     anteponerle `_`;
  6. cortar la raíz a 150 unidades UTF-16 sin partir un par sustituto, y volver a quitar espacios
     y puntos finales;
  7. si no queda nada, la raíz es `attachment`;
  8. el resultado es la raíz más `.` y **la extensión del nombre de la entrada**, o la raíz sola
     cuando la entrada no tiene.

  | `name` guardado | Extensión de la entrada | `safeExportName` |
  | --- | --- | --- |
  | `Check-in form.pdf` | `pdf` | `Check-in form.pdf` |
  | `Check-in form.PDF` | `pdf` | `Check-in form.pdf` |
  | `../../etc/passwd.txt` | `txt` | `_.._etc_passwd.txt` |
  | `con.pdf` | `pdf` | `_con.pdf` |
  | `invoice`, U+202E (un cambio de dirección a derecha-izquierda), `fdp.exe` | `pdf` | `invoicefdp.exe.pdf` |
  | U+0000 solo, o el texto vacío | `pdf` | `attachment.pdf` |
  | `notes` | ninguna | `notes` |

  Esto nunca cambia el `name` guardado. Mostrado como texto en la app, `name` pasa solo por los
  pasos 1 y 2.
- `name` no se puede editar en esta versión: para cambiarlo, se sustituye el adjunto.

### 2.4 Tipos

La lista de RM-01 § 6 sigue en pie (decisión del dueño del 2026-10-14). Pertenece a la versión de
la app, no al repositorio:

| Extensiones | `mediaType` |
| --- | --- |
| `pdf` | `application/pdf` |
| `docx` | `application/vnd.openxmlformats-officedocument.wordprocessingml.document` |
| `xlsx` | `application/vnd.openxmlformats-officedocument.spreadsheetml.sheet` |
| `pptx` | `application/vnd.openxmlformats-officedocument.presentationml.presentation` |
| `odt`, `ods`, `odp` | `application/vnd.oasis.opendocument.text`, `…spreadsheet`, `…presentation` |
| `txt`, `md`, `csv` | `text/plain`, `text/markdown`, `text/csv` |
| `png`, `jpg`/`jpeg`, `gif`, `webp` | `image/png`, `image/jpeg`, `image/gif`, `image/webp` |
| `svg` | `image/svg+xml` |

- Un archivo se acepta cuando la extensión de su nombre (§ 2.2) está en la lista. Sin extensión se
  rechaza (motivo `no-extension`); con cualquier otra, se rechaza (motivo `type-not-allowed`).
- El contenido **nunca se inspecciona** para decidir el tipo: un `.pdf` que no es un PDF se guarda
  como `.pdf` y lo abre lo que el sistema operativo use para `.pdf`.
- Un adjunto que ya está en un repositorio y cuya extensión no está en la lista (una edición a
  mano, una versión más nueva con una lista más larga) se conserva, se lista y se puede exportar,
  pero no se abre ni se previsualiza. Su `mediaType` se conserva como esté escrito.
- Allí donde la app actúa según el tipo — abrir, previsualizar — la extensión que comprueba es la
  del **nombre de la entrada**, nunca la de `name` y nunca `mediaType`.

### 2.5 Límites

El miembro opcional `limits` del manifiesto (RM-01 § 1.2) sigue en pie, con un cambio (el techo,
§ 10.1):

```json
{
  "version": 3,
  "id": "6f1c2d4e-0b7a-4c55-9a51-3e2f8d7b9c10",
  "name": "Hotel",
  "processes": [
    { "id": "process-4k9w2m7q1z8c", "slug": "front-desk", "name": "Front desk",
      "model": { "id": "Process_FrontDesk", "name": "model.bpmn", "revision": 2 },
      "scenarioRevisions": {} }
  ],
  "limits": { "attachmentBytes": 52428800, "repositoryBytes": 524288000 },
  "engine": "2.0.0"
}
```

- Valores por defecto: 20 MB por adjunto (20.971.520 bytes) y 200 MB de adjuntos por repositorio
  (209.715.200 bytes), en la carpeta y en el archivo por igual.
- **Qué cuenta.** El total del repositorio es la suma de los tamaños de las entradas que cumplen la
  gramática del § 2.2 y están en el contenedor o preparadas para él, cada entrada una vez por
  muchos documentos que la compartan, **con referencias o sin ellas** (una entrada sin referencias
  sigue ocupando el archivo). Las entradas que faltan (§ 4.2) y los nombres fuera de la gramática
  no cuentan.
- **Qué se comprueba.** Solo al añadir: un archivo mayor que `attachmentBytes` se rechaza (motivo
  `too-large`); un archivo cuya entrada aún no está en el repositorio y que llevaría el total por
  encima de `repositoryBytes` se rechaza (motivo `repository-full`). Un archivo cuya entrada ya
  existe no suma nada.
- **Los límites nunca quitan nada** (RM-01 § 1.2 sigue en pie). Un repositorio por encima de sus
  límites se abre y se guarda en el sitio con normalidad; una carpeta demasiado grande para ser un
  archivo solo se rechaza cuando se escribe como `.lila` (§ 10.1).
- **Techo de cada miembro: 1.073.741.824 (1 GiB)**, no los 4.294.967.295 de RM-01: un `.lila` de
  2 GiB o más no se puede leer en absoluto (§ 10.1; decisión del dueño 1 del § 19). Hoy
  `checkLimits` (`packages/engine/src/project/lila.ts`) acepta hasta 4.294.967.295 (ejecutado: un
  miembro inválido se informa en `problems`, se conserva y se vuelve a escribir).
- Hoy no hay pantalla para cambiar `limits`, y este contrato no exige ninguna: el miembro se edita
  a mano o con la CLI (§ 15). Una pantalla de ajustes es una entrega posterior y opcional (§ 21).

### 2.6 Validación y diagnósticos

Leer nunca rechaza un repositorio por un adjunto. Cada regla tiene un resultado estable:

| # | Situación | Resultado | Dónde se ve |
| --- | --- | --- | --- |
| V1 | `attachment` no es un objeto, falta un miembro o es de otro tipo, `sha256` o `size` fuera de la gramática, o `file` no es la ruta derivada de `sha256` y `name`. El contenido de `name` no forma parte de esta regla (§ 2.3). | El documento **se carga**; el estado de su adjunto es `invalid`; el campo se conserva como esté escrito. `problems`: `catalog/document/<id>.json` — `"attachment" is not valid: <why>. The document is loaded without a usable attachment; the field is kept as is.` | `problems` (el informe de apertura de la app, `get_project`), la ficha del documento |
| V2 | El campo es válido y la entrada no está | Estado `missing`: «no incluido en esta copia». **No** es una línea de `problems` ni un aviso de lint: es un estado normal (§ 9.3). | La ficha del documento, `lila catalog show`, el resumen de adjuntos de `lila project show` |
| V3 | La entrada está y su longitud no es `size` | Estado `damaged`. `problems`: `attachments/<name>` — `holds <n> bytes, not the <m> that document <id> declares; kept as is, not opened.` | `problems`, la ficha del documento |
| V4 | El hash de la entrada no es `sha256` cuando se leen los bytes (§ 8) | Estado `damaged` durante la sesión; la entrada se conserva tal cual. Sin línea de `problems`: se descubre después de abrir. **Abrir, exportar uno, previsualizar y extraer se rechazan** (`E-ADJUNTO`, motivo `hash-mismatch`). **Una copia del repositorio nunca se rechaza ni pierde la entrada**: se copia como esté y se informa en el informe de escritura (`attachmentsDamaged`, § 9.1). | La operación y luego la ficha del documento; el informe de escritura de una copia |
| V5 | Una entrada de la gramática a la que nada se refiere (el § 4.3 define «se refiere») | Se conserva. `problems`: `attachments/<name>` — `no document refers to this attachment; kept as is.` | `problems`, el resumen de adjuntos |
| V6 | Un nombre bajo `attachments/` fuera de la gramática | Se conserva. `problems`: `attachments/<name>` — `not an attachment entry (attachments/<sha256>[.<ext>]); kept as is.` | `problems` |
| V7 | `attachment` en un objeto que no es `document` | Se conserva como cualquier campo que esta versión no interpreta; no da al objeto un estado de adjunto y no se informa. **Sí** se refiere a la entrada que nombra (§ 4.3), así que esa entrada no es V5 y nunca se quita. | — |
| V8 | Una extensión fuera de la lista en un campo válido | Estado `present`; abrir y previsualizar se rechazan (motivo `not-openable`); exportar se permite. | La ficha del documento |

`<why>` en V1 es exactamente uno de estos textos: `it is not an object.`; `"<member>" is missing.`;
`"<member>" must be text.`; `"size" must be an integer of at least 1.`; `"sha256" must be 64
lowercase hexadecimal characters.`; `"file" must be "<derived path>".` — el primero que aplique,
con los miembros en el orden del § 2.1.

Las líneas de `problems` no tienen severidad: son la lista informativa que todo lector ya devuelve
(`ProjectProblem` en `packages/engine/src/project/types.ts`). No se añade ningún código de lint:
`lintCatalog` (`catalog-lint.ts`) conserva sus dos avisos. **Hoy** no existe nada de V1–V6: el
campo se conserva valga lo que valga — incluso `"attachment": 42` carga sin problema — y todo
nombre bajo `attachments/` se conserva sin informe (ejecutado).

Los rechazos de una operación usan un solo código público, **`E-ADJUNTO`** (RM-01 § 8), cuyo
equivalente en el motor es una clase de error nueva con código `LILA-ATTACHMENT` y un `reason`
estable:

| `reason` | Cuándo |
| --- | --- |
| `too-large` | El archivo es mayor que `attachmentBytes`; o la vista previa de una entrada de más de 20.971.520 bytes (§ 5.2). |
| `repository-full` | La entrada nueva llevaría el total por encima de `repositoryBytes`. |
| `type-not-allowed` | La extensión no está en la lista. |
| `no-extension` | El nombre no tiene extensión. |
| `empty` | El archivo tiene cero bytes (decisión del dueño 3 del § 19). |
| `name` | El nombre de un archivo que se añade incumple el § 2.3. |
| `not-a-document` | El objeto de destino es de un tipo conocido que no es `document`. |
| `unreadable` | No se pudo leer el archivo de origen (ya no está, es una carpeta, sin permiso, un marcador de la nube que no se descargó). |
| `no-attachment` | Abrir, exportar, previsualizar, extraer o quitar en un documento que no tiene campo `attachment`. |
| `invalid` | Abrir, exportar, previsualizar o extraer en estado `invalid` (V1). Quitar se permite: borra el campo. |
| `missing` | Abrir, exportar, previsualizar o extraer en estado `missing` (V2). |
| `hash-mismatch` | Abrir, exportar, previsualizar o extraer en estado `damaged` (V3), o cuando los bytes leídos no son los que nombra `sha256` (V4). |
| `not-openable` | Abrir o previsualizar una extensión fuera de la lista (V8). |

Un archivo que no se puede escribir o leer tiene su propio código (§ 10.1): `LILA-ARCHIVE-LIMIT`,
un `ProjectFormatError` como los demás códigos de contenedor, mostrado como `E-LIMITE-ARCHIVO`.
Una copia a una carpeta cuyos nombres de entrada chocarían en un sistema de archivos que no
distingue mayúsculas tiene otro (§ 9.1): `LILA-NAME-CLASH`, mostrado como `E-NOMBRE-DUPLICADO`.
`LILA-NO-OBJECT`, `LILA-REVISION`, `LILA-CATALOG` y sus códigos públicos conservan su significado
para la mitad de objeto de una operación (`catalog-ops.ts`).

### 2.7 Orden canónico

RM-01 § 1.5 sigue en pie y es lo que `encodeLila` escribe hoy (ejecutado): manifiesto, procesos,
objetos de catálogo por tipo y luego id, **adjuntos ordenados por nombre**, y después las demás
entradas conservadas, por nombre. Los nombres bajo `attachments/` fuera de la gramática se ordenan
con los adjuntos, como hoy. Dos guardados del mismo repositorio dan bytes idénticos (ejecutado, con
adjuntos).

## 3. Ids válidos

- **`sha256`**: `^[0-9a-f]{64}$`. En mayúsculas no es válido (V1), porque el valor es un nombre de
  archivo en sistemas de archivos que no distinguen mayúsculas.
- **Nombre de entrada**: § 2.2. Un nombre de entrada ZIP seguro y un nombre de archivo seguro en
  Windows por construcción: 64 caracteres hexadecimales nunca son un nombre de dispositivo
  reservado.
- **Id de documento**: la gramática de RM-01 § 2.3, sin cambios. Este contrato no introduce ningún
  otro id.
- **Nombres iguales a miembros de `Object.prototype`** (#762):
  - Ningún `sha256` ni nombre de entrada puede ser uno: la gramática los excluye todos.
  - La gramática de la extensión admite `tostring`, `valueof` y otros parecidos en minúsculas, pero
    no los miembros mismos (`toString`, `valueOf`, `hasOwnProperty` llevan mayúsculas, `__proto__`
    lleva guiones bajos, `constructor` tiene once caracteres). Aun así son lo que un usuario puede
    poner tras el punto de un nombre de archivo, **antes** de aplicar gramática alguna. Por eso la
    búsqueda en la lista de tipos **no debe** ser una búsqueda en un objeto plano: con
    `TYPES[ext]`, un archivo llamado `notes.constructor` o `notes.__proto__` encontraría un valor
    verdadero y se aceptaría. Las implementaciones usan un `Map`, u `Object.hasOwn` sobre un objeto
    sin prototipo.
  - RM-01 § 2.3 admite `constructor` como id de objeto (excluye `__proto__`, `toString`,
    `hasOwnProperty` y `valueOf`). Un documento `document/constructor` con adjunto es válido. Toda
    estructura indexada por id de documento, por nombre de entrada o por `sha256` —el índice de
    adjuntos, la zona de preparación, los recuentos de referencias— **debe** ser un `Map`, o un
    objeto creado con `Object.create(null)` como ya lo es `newExtras` en `lila.ts`.
- **El id del proyecto no es un id de este contrato y no debe usarse como ruta.** El `id` del
  manifiesto es texto libre (`readRepositoryManifest` solo comprueba que sea texto). Todo lo que se
  guarde fuera del repositorio por proyecto (§ 5) se indexa por el SHA-256 del id del proyecto, en
  hexadecimal, nunca por el id.

## 4. Ciclos, referencias a cosas que no existen y borrado

### 4.1 La única referencia que añade este contrato

`document.attachment.file` → una entrada. Nada más apunta a una entrada.

- **Los ciclos son imposibles**: una entrada es una hoja cuyos bytes nunca se interpretan.
- **Los demás objetos y los mapas** llegan a un archivo a través del documento: `lila:documentRef`,
  `lila:input` y `lila:output` de BPMN (RM-01 § 3.1), la evidencia de un control
  (`control.evidenceRefs`, RM-03; un riesgo no tiene) y los nodos de mapa (RM-02) llevan un id de
  documento bajo las reglas de sus propios contratos. Sus diagnósticos de referencia sin resolver
  (`W-REF-SIN-CATALOGO`, #761) son suyos; un documento resuelto cuyo adjunto falta no es una
  referencia sin resolver.
- El índice de usos (RM-01 § 4) no lista adjuntos: una entrada tiene exactamente los usos que
  `attachmentIndex` (§ 14) deriva del catálogo, y nunca se persisten.

### 4.2 Una referencia a bytes que no están (#761)

| Caso | ¿Se acepta? | Diagnóstico |
| --- | --- | --- |
| Un campo válido cuya entrada no está, al abrir | Se acepta | V2: estado `missing`, sin línea de `problems` |
| Añadir un archivo | No puede producir una entrada que falte: los bytes se preparan antes de poner el campo (§ 6.1) | — |
| `create_catalog_object` o `update_catalog_object` con un miembro `attachment` en la petición | **Siempre se rechaza**, valga lo que valga: un objeto, `null`, o el campo guardado devuelto sin cambios. Solo `attach` y `detach` cambian el campo (§ 15). Un agente que edita lo que devolvió `get_catalog_object` deja fuera `attachment`. Hoy el miembro se ignora en silencio (ejecutado, también con `null`), y los esquemas de entrada de MCP — `z.object` no estrictos — lo quitan antes de que el motor lo vea (leído), así que el rechazo necesita que el esquema declare el miembro, no solo `catalog-ops.ts`. | `LILA-CATALOG`, `unknown-field`, con su propio texto: `"attachment" is set with attach and removed with detach; leave it out.` |
| Adjuntar a un id que no es ningún objeto | Se rechaza | `LILA-NO-OBJECT` |
| Adjuntar a un objeto de un tipo que esta versión no conoce | Se rechaza; se comprueba primero | `LILA-CATALOG`, `read-only` |
| Adjuntar a un objeto de un tipo conocido que no es `document` | Se rechaza | `E-ADJUNTO`, `not-a-document` |

### 4.3 Borrar, deshacer, compartir una entrada

La regla de borrado seguro de RM-01 § 3.4 trata de las referencias **al documento** y no cambia: un
documento en uso se rechaza con sus usos, y solo se borra con *sustituir por* o *quitar las
referencias*. El adjunto añade esto:

- **El adjunto se va con su documento.** La confirmación del borrado nombra el archivo y su tamaño
  cuando la entrada va a salir del repositorio. Con *sustituir por*, el sustituto conserva su
  propio adjunto; no se traspasa nada.
- **«Se refiere».** Algo se refiere a una entrada cuando:
  - un objeto cargado de cualquier tipo tiene un campo `attachment` — válido, inválido por V1 o
    de V7 — cuyo `sha256` es el hash de la entrada o cuyo `file` es el nombre de la entrada; o
  - un archivo `catalog/**/*.json` — bajo cualquier carpeta de tipo, sea `catalog/document/` o no —
    que **no** se cargó (excluido por roto, RM-01 § 2.4, RM-03 § 2.6) es JSON cuyo
    `attachment.sha256` o `attachment.file` nombra la entrada de ese modo; o
  - ese archivo no es JSON y su texto en bruto contiene los 64 caracteres hexadecimales de la
    entrada.

  Es más ancho a propósito que «tiene un adjunto utilizable»: un campo con una errata, el campo de
  una versión más nueva en otro tipo y un archivo que alguien está arreglando a mano conservan
  todos sus bytes.
- **Qué quita un guardado.** Un guardado **en el sitio** (§ 9.1) quita una entrada solo si se
  cumple todo esto:
  1. un documento cargado se refería a ella en la **base** — el documento tal como se leyó de este
     contenedor o se escribió en él por última vez;
  2. nada se refiere a ella ahora, según la definición de arriba;
  3. en una carpeta, un listado nuevo de `catalog/` — todas las carpetas de tipo — hecho dentro
     del commit, no encuentra ningún archivo, cargado o no, incluido uno añadido o cambiado por
     otro programa desde que se leyó el repositorio, que se refiera a ella.

  Todo lo demás se conserva: una entrada a la que nada se refería al abrir (V5), un nombre fuera
  de la gramática (V6), una entrada que otro documento sigue compartiendo. **Ante cualquier duda
  la entrada se conserva** — por ejemplo, un archivo de documento que no se puede leer en el
  paso 3: una entrada sin referencias se informa y no hace daño, un archivo perdido sí.
- **Dos documentos que comparten una entrada:** borrar uno conserva la entrada; borrar los dos la
  quita en el siguiente guardado. Los recuentos se derivan al guardar y nunca se almacenan.
- **Deshacer antes del siguiente guardado** restaura el campo; los bytes nunca salieron de la
  sesión (§ 5).
- **Deshacer después de un guardado que quitó la entrada:** los bytes siguen en el almacén de
  bytes de la sesión, que conserva toda entrada leída o preparada hasta que se cierra el
  repositorio (§ 5); en el escritorio la copia quitada está en la carpeta de preparación y
  registrada en su índice con el id del documento, así que el documento restaurado se puede seguir
  abriendo, exportando y previsualizando (§ 5.2). El documento vuelve a referirse a la entrada y el
  siguiente guardado la escribe de nuevo. Cerrado el repositorio, ya no hay deshacer y no se debe
  nada.
- **Limpieza explícita.** «Quitar los adjuntos sin referencias» (`pruneAttachments`, § 14) quita
  las entradas de V5 — a las que, por la definición de arriba, no se refiere nada cargado ni
  roto — bajo las mismas condiciones 2 y 3, y nada más. Nunca toca los nombres de V6.
- **Agentes:** `delete_catalog_object` sobre un documento quita la entrada en la misma escritura
  cuando la regla lo dice, y lo informa (`attachmentsRemoved`). Hoy deja la entrada atrás, sin
  referencias (ejecutado).

## 5. Dónde están los bytes, en cada momento

La regla común a todos los frentes: **los bytes nunca entran en `ProjectDocument`**. El documento
cruza la frontera IPC del escritorio (`structuredClone`) y va al espejo de `localStorage` del
navegador (`JSON.stringify`); lleva los metadatos de `attachment` y nada más. Hoy ya es así: los
bytes viajan en `LilaPreserved.entries`, al lado del documento (ejecutado: un documento con un
adjunto se serializa en cerca de 1 KB).

Cada frente tiene un **almacén de bytes de la sesión** para el repositorio abierto: **toda entrada
conservada** leída de su contenedor — adjuntos, nombres de V6, `maps/` y los demás nombres
reservados, entradas que esta versión no entiende, objetos rotos, escenarios y corridas ilegibles,
y los bytes de los que se leyó cada objeto del catálogo (y, con RM-02, cada mapa)
(`LilaPreserved.objects`), de un archivo o de una carpeta por igual — más todo adjunto preparado
en la sesión, por nombre de entrada, conservado hasta que se cierra el repositorio. Es lo que
permite que un guardado posterior las escriba allí donde escriba (§ 9.1).

### 5.1 Motor, CLI y MCP

- Un archivo se lee entero: `decodeLilaArchive` infla todas las entradas y devuelve las conservadas
  en `LilaPreserved.entries` (ejecutado). Este contrato mantiene esa forma: una entrada de adjunto
  **es** una entrada conservada con un nombre del § 2.2, así que todo escritor que lleva
  `preserved` — `writeLilaFile` lo lee del archivo que sobrescribe, dentro del bloqueo — lleva los
  adjuntos sin saber de ellos (ejecutado: `create_catalog_object`, `update_catalog_object` y
  `delete_catalog_object` sobre un `.lila` con un adjunto dejan sus bytes idénticos).
- La CLI y el servidor MCP trabajan sobre un `.lila`, no sobre una carpeta
  (`LilaCatalogTarget.file`, `project-fs/catalog.ts`). No tienen sesión: la base es el archivo tal
  como lo abrió el comando.
- Un lector que nunca va a escribir (el visor del celular, § 9.2) puede saltarse los bytes:
  `decodeLilaArchive(bytes, { attachments: 'skip' })` lista las entradas con sus tamaños desde el
  directorio del ZIP y no copia su contenido. Un documento decodificado así **no debe**
  codificarse.

### 5.2 Escritorio

El proceso principal tiene los bytes; el renderer nunca, salvo una imagen de mapa de bits que
previsualiza.

| Momento | Dónde están los bytes | Mecanismo |
| --- | --- | --- |
| El repositorio es un `.lila`, abierto | En el archivo, y en la memoria del proceso principal (`keptEntries` en `apps/desktop/src/main.ts`, por id de proyecto) | Existe hoy (#690), solo durante la sesión |
| El repositorio es una carpeta, abierta | En disco, en la carpeta; se listan al abrir y se leen cuando una escritura a otro contenedor los necesita | El lector lista las entradas conservadas del § 9.1; **nuevo** (§ 20) |
| Tras reiniciar, o al restaurar `recovery.lila` | En el contenedor de origen, que se vuelve a encontrar con `recovery-source.json` (§ 11) | **Nuevo** |
| Adjunto añadido, sin guardar | Copiado a `userData/attachments/<sha256 del id de proyecto>/<nombre de entrada>` al añadirlo, por el proceso principal, desde la ruta que devolvió el diálogo nativo; el **índice de preparación** `index.json` de allí lo registra (abajo) | **Nuevo**: carpeta de preparación y canal |
| Guardado | Escrito en el contenedor; la copia preparada y sus registros del índice siguen hasta que se cierra el repositorio | **Nuevo** |
| Quitado por un guardado | Copiado a la carpeta de preparación antes de salir del contenedor, y registrado en el índice de preparación con cada id de documento que se refería a él en la base (para el deshacer del § 4.3) | **Nuevo** |
| Abierto o exportado | Verificado y luego escrito en un archivo temporal (abrir) o en la ruta elegida (exportar) por el proceso principal | Canales **nuevos** |
| Repositorio cerrado, o app cerrada sin nada que recuperar | Se borra la carpeta de preparación de ese repositorio | **Nuevo** |
| Arranque | Se borran todas las carpetas de preparación salvo la que nombra `recovery-source.json` (§ 11) | **Nuevo** |

IPC hoy (`apps/desktop/src/main.ts`, todo canal a través de `guardedHandle`/`guardedOn`):
`lila:chooseFolder`, `lila:chooseSaveFile`, `lila:importBpmn`, `lila:readProject`,
`lila:writeProject`, `lila:forgetProject`, `lila:watchProject`, `lila:setDirty`,
`lila:setMenuState`, `lila:listRecents`, `lila:readSettings`, `lila:writeSettings`,
`lila:exportar`, `lila:writeRecovery`, `lila:takeRecovery`, `lila:openRecent`,
`lila:pendingOpenPath`. Ninguno puede servir un adjunto: `lila:exportar` acepta una lista cerrada
de tipos (`svg|png|pdf|docx|html|xlsx|csv|json`, `exportacion.ts`) y bytes construidos por el
renderer, con tope de 64 MB, y ningún canal lee un archivo elegido por el usuario que no sea un
BPMN. `shell.openPath` no se usa hoy en ningún sitio (solo `shell.openExternal`, para enlaces
`http`/`https`).

**Canales nuevos** (los nombres y las formas son parte de este contrato; las formas están en el
§ 14):

| Canal | Qué hace |
| --- | --- |
| `lila:stageAttachment` | Muestra el diálogo nativo de abrir filtrado por la lista, comprueba los § 2.3–2.5 con `stat` antes de leer, calcula el hash mientras copia a la carpeta de preparación, devuelve los metadatos de `attachment` o `null` (cancelado). Los bytes nunca cruzan IPC. |
| `lila:openAttachment` | Encuentra la entrada y su nombre con la búsqueda de abajo, la verifica (§ 8), la escribe en una carpeta temporal con `safeExportName` y la abre con el sistema operativo (§ 16). |
| `lila:exportAttachment` | Muestra el diálogo de guardar con `safeExportName`, verifica y escribe los bytes. |
| `lila:readAttachment` | Devuelve los bytes verificados de una entrada `png`, `jpg`/`jpeg`, `gif` o `webp` para la vista previa; cualquier otra extensión se rechaza (`not-openable`), y también una entrada de más de 20.971.520 bytes (`too-large`), diga lo que diga `attachmentBytes`. Es la «lectura explícita de un adjunto» que RM-01 § 9.3 exime del techo de 8 MB de IPC. |

**El renderer nunca envía un nombre ni una ruta.** Los tres canales de lectura reciben el proyecto
y un id de documento y un `sha256`. El proceso principal, por sí mismo:

1. comprueba el id y el hash contra sus gramáticas;
2. encuentra el nombre de la entrada y `name` con esta **búsqueda, en este orden** (normativo):
   1. el `catalog/document/<id>.json` del contenedor abierto — en un archivo `.lila`, tal como el
      proceso principal lo leyó o escribió por última vez; en una carpeta, releído del disco en el
      momento de la llamada — cuando su `attachment` nombra una entrada del § 2.2 con ese hash;
   2. si no, el registro del índice de preparación para (id de documento, `sha256`);
   3. si no, la operación se rechaza con el motivo `missing`.

   Toma `name` del sitio que respondió, nunca del renderer. Los bytes son los de ese nombre de
   entrada en el contenedor, el almacén de bytes de la sesión o la carpeta de preparación, donde
   estén; cuando el sitio que respondió nombra la entrada pero ninguno de ellos tiene sus bytes, la
   operación se rechaza con el motivo `missing`. Se verifican de todos modos (§ 8). Un documento
   cuyo adjunto se sustituyó en la sesión por los mismos bytes con otro nombre conserva el `name`
   del contenedor para estos canales hasta que se guarda;
3. toma la extensión del **nombre de la entrada**, y la comprueba contra la lista **en el proceso
   principal** antes de `shell.openPath` y antes de devolver bytes de vista previa;
4. construye el nombre del archivo con `safeExportName` (§ 2.3).

**El índice de preparación** (`index.json` de la carpeta de preparación del proyecto) es un array
JSON de registros `{ "id": <id de documento>, "sha256": <hex>, "file": <nombre de entrada>,
"name": <name> }`, **con clave (id de documento, `sha256`)**: como mucho un registro, y por tanto
un nombre, por par. Una entrada compartida nunca se abre con el nombre de otro documento: si el
documento B adjunta, sin guardar, los bytes que el documento A ya guardado tiene con otro nombre,
se añade un registro para B y la búsqueda de A no cambia. Se escribe un registro cuando se prepara
un adjunto (§ 6.1), y cuando un guardado quita una entrada del contenedor (uno por cada id de
documento que se refería a ella en la base), para que el deshacer del § 4.3 siga resolviendo. El
historial de deshacer del renderer no es visible para el proceso principal, así que un registro se
conserva mientras algún deshacer pueda necesitarlo: se descarta, con la carpeta de preparación,
cuando se cierra el repositorio o se cierra la app (tabla del § 5.2), nunca antes. En memoria el
índice es un `Map` (§ 3).

**Un repositorio que nunca se guardó** envía `dir: null`. El manejador se salta entonces
`requireAuthorizedDir` — que hoy lanza `E-ARGUMENTO` con cualquier cosa que no sea un texto no
vacío (`requireAuthorizedPath`, `apps/desktop/src/authorizedPaths.ts`) — y usa solo el índice de
preparación: los pasos 2.2 y 2.3 de la búsqueda.

**Ampliados**, sin canal nuevo:

- `lila:readProject` y `lila:openRecent` devuelven además `attachments`: las entradas bajo
  `attachments/` que están presentes, como `{ file, size }[]` — igual que `occupiedSlugs` hoy,
  nunca parte del documento guardado — para que el renderer distinga `present` de `missing` y
  liste V5/V6 sin tener bytes.
- `lila:writeProject` aplica el § 9.1: en el sitio, o una copia que lleva toda entrada conservada
  desde el almacén de bytes de la sesión, la carpeta de preparación y el contenedor del que se
  abrió el repositorio. Devuelve un informe en vez de nada:
  `{ attachmentsWritten, attachmentsRemoved, attachmentsNotIncluded, attachmentsDamaged }`,
  nombres de entrada en cada uno. `attachmentsNotIncluded` es lo que permite a la app decir qué le
  falta a una copia en vez de dejarlo fuera en silencio.

Todos los manejadores conservan las guardas de hoy (`isTrustedSender`, y `requireAuthorizedDir`
siempre que `dir` no sea `null`).
Arrastrar y soltar un archivo sobre la ventana **no** forma parte de este contrato en el
escritorio: entregaría al proceso principal una ruta elegida por el renderer, o empujaría los
bytes por IPC.

### 5.3 Navegador

| Momento | Dónde están los bytes | Mecanismo |
| --- | --- | --- |
| Hay un `.lila` abierto | En la memoria de la pestaña, en `conservadas` (`apps/web/src/project.ts`, por id de proyecto): toda entrada conservada | Existe hoy |
| Lo mismo, reflejado para una recarga | En IndexedDB: toda entrada conservada del proyecto que tiene el espejo (el último guardado) | **Nuevo** — hoy no hay código de IndexedDB en el repositorio |
| Adjunto añadido, sin guardar | En memoria, y escrito en IndexedDB antes de poner el campo | **Nuevo** |
| Guardado con la File System Access API | Escrito en el `.lila` con `createWritable` (el archivo se cambia en `close()`) | Existe hoy (`BrowserStore.escribir`) |
| Guardado sin ella (Firefox, Safari) | En el `.lila` descargado | Existe hoy |
| Tras recargar | Se leen de IndexedDB; el siguiente Guardar las escribe **todas** | **Nuevo** |
| Abierto o exportado | Una descarga de un `Blob` (§ 16) | **Nuevo**, pequeño |

- **El espejo de la sesión sigue en `localStorage`** (`lila.project.v1`) para el documento. La
  sustitución de todo el espejo por una copia de trabajo en IndexedDB, de RM-01 § 5.3, **no** la
  exige este contrato; solo los bytes necesitan un sitio.
- **El almacén de bytes en IndexedDB:** base de datos `lila-kept-entries`, versión 1, un almacén
  de objetos `entries` con clave `[<sha256 del id de proyecto>, <'entry' | 'object'>, <nombre de
  entrada>]`, valor `{ bytes: Blob, size: number }`, más un registro con clave
  `[<sha256 del id de proyecto>, 'meta', '']` cuyo valor es `{ token, slugs, models }`. Contiene **todo
  `LilaPreserved`** del proyecto del espejo — `entries`, `objects`, `slugs` y `models` — y no solo los
  adjuntos: tras recargar, un Guardar que tuviera los adjuntos pero no `maps/` ni un escenario
  ilegible los seguiría destruyendo, y sin `slugs` ni `models` `placeKept` no podría ni rechazar
  que se borre un proceso que tiene entradas ilegibles ni plegar a la versión 1 (§ 9.1). Las
  entradas conservadas de un proyecto se escriben ahí cuando un guardado lo escribe en el espejo
  (en segundo plano, en una sola transacción que además borra los registros de todo otro
  proyecto); un proyecto que se abre y nunca se guarda no se almacena, porque una recarga no lo
  restaura. Un adjunto preparado se escribe ahí **antes** de poner el campo del documento.
- **Sigue al espejo.** `lila.project.v1` es una sesión por perfil de navegador, compartida por
  todas las pestañas, y gana el último que escribe; el almacén de bytes es igual. Las entradas de
  otros proyectos se borran cuando el espejo se sustituye por otro repositorio, es decir, cuando un
  guardado escribe otro proyecto en él. `kept.v1` (los nombres de lo que conservó el proyecto del
  espejo, junto a `lila.project.v1`) se escribe en ese mismo momento, antes, con un `token` nuevo en
  cada escritura; el mismo `token` va en el registro `meta`, en la transacción que escribe los
  bytes. Tras una recarga, lo que tiene el almacén solo se usa si el token de su `meta` es el de
  `kept.v1`: si no (una escritura que falló o no llegó a confirmarse dejó registros de otra), no se
  usa nada de él y falta todo lo que nombra `kept.v1`. Tras una recarga en la que no volvieron
  todas sus entradas conservadas, un Guardar no escribe ni el almacén ni `kept.v1`, para que una
  recarga posterior aún pueda leerlas, hasta que se vuelve a abrir el archivo, se guarda otro
  proyecto o el usuario acepta guardar sin ellas. Dos pestañas, o dos copias de un mismo proyecto, comparten por
  tanto un almacén y pueden sustituirse las entradas conservadas, como hoy se sustituyen el
  documento. Eso se acepta.
- **Un Guardar que no puede tener las entradas conservadas no es silencioso.** Tras recargar, si
  el espejo tiene un repositorio cuyas entradas conservadas no se pudieron guardar o leer de
  vuelta (abajo), Guardar le dice al usuario qué le va a faltar al archivo escrito, por nombre, y
  pregunta antes de escribir.
- **Cuando IndexedDB no está disponible** (modo privado en algunos navegadores, cuota agotada,
  almacenamiento bloqueado) no se rechaza nada: los bytes quedan en memoria, y se muestra el aviso
  que ya existe de que la recuperación automática no incluirá estos archivos
  (`avisoEntradasSinRecuperacion`), como hoy.
- **Hoy, tras recargar** (leído: constructor de `BrowserStore`, `leerSesion`, `conservadas`): el
  documento vuelve de `localStorage`, toda entrada conservada ha desaparecido, el manejador de
  archivo recordado también, y el siguiente Guardar escribe un `.lila` **sin** ellas — en el
  archivo que elija el usuario, incluido el original. Al usuario se le avisó al abrir, pero la
  pérdida es real, y no necesita adjuntos para ocurrir. Hasta que exista el almacén de bytes, una
  versión **no debe** ofrecer añadir adjuntos en el navegador.
- **Memoria (leído, no medido en una pestaña).** Con el códec de archivo entero de hoy la pestaña
  tiene los bytes conservados una vez mientras el repositorio está abierto (`unzipSync` copia cada
  entrada almacenada: `slc` en fflate 0.8.3), el búfer del archivo elegido una vez más hasta que
  se recoge, y una tercera copia — el archivo codificado — durante un guardado. Para 200 MB de
  adjuntos esa lectura da 200 MB en reposo y unos 400–600 MB en los picos, que no cabrían en el
  presupuesto de 400 MB del renderer de RM-01 § 9.3. Es un **riesgo, no una medida**: el
  presupuesto sigue en pie, y el ticket que cierre la aceptación de rendimiento lo mide en una
  pestaña (la regla del propio RM-01 § 9.3; entrega 14 del § 21).
- **El tamaño de lo que una pestaña puede leer** — `File.arrayBuffer()` sobre un archivo grande y
  el mayor `ArrayBuffer` — no se verificó. Los límites del § 10.1 los fija lo que Node puede leer;
  el mismo ticket comprueba que el navegador lee un archivo en esos límites.
- **Hash:** `crypto.subtle.digest('SHA-256', bytes)`, que necesita un contexto seguro (`https` o
  `localhost`; la app publicada es `https`). El tamaño se comprueba con `File.size` antes de leer
  el archivo.

## 6. Operaciones

Cada una es un cambio de catálogo que se puede deshacer, como hoy las ediciones del panel de
catálogo (#93), y sube en uno la `revision` del documento (`baseRevision` se comprueba, RM-01
§ 5.4).

### 6.1 Añadir

1. Elegir el archivo: el diálogo nativo en el escritorio, el selector de archivos en el navegador.
2. Comprobar, en este orden y antes de leer el contenido: nombre (§ 2.3), extensión (§ 2.4),
   tamaño > 0, tamaño ≤ `attachmentBytes`.
3. Leer y calcular el hash. Escritorio: `crypto` de Node, en flujo, mientras se copia a la carpeta
   de preparación. Navegador: `crypto.subtle`. Un fallo de lectura es `unreadable`.
4. Derivar el nombre de la entrada. Si la entrada aún no está en el repositorio ni preparada,
   comprobar el total del repositorio (`repository-full`); si está, no se añade nada
   (deduplicación).
5. Preparar los bytes de forma duradera (§ 5) y **luego** poner el campo, con `name` en NFC.

Añadir desde el flujo de «documento nuevo» crea el objeto y adjunta en un solo cambio; el nombre
del objeto es por defecto el nombre del archivo sin su extensión.

### 6.2 Sustituir y quitar

Sustituir es añadir sobre un documento que ya tiene adjunto: el campo se sustituye entero. Quitar
(detach) borra el campo; en un documento que no tiene se rechaza (`no-attachment`), y en estado
`invalid` se permite. En los dos casos la entrada antigua no se toca hasta el guardado, donde
decide la regla del § 4.3.

### 6.3 Abrir, previsualizar y exportar uno

Todos leen los bytes y los verifican (§ 8). El resultado según el estado:

| Estado del adjunto del documento | Abrir, previsualizar | Exportar uno, `lila catalog extract` |
| --- | --- | --- |
| Sin campo `attachment` | `no-attachment` | `no-attachment` |
| `invalid` (V1) | `invalid` | `invalid` |
| `missing` (V2) | `missing` | `missing` |
| `damaged` (V3, V4) | `hash-mismatch` | `hash-mismatch` — un archivo dañado nunca se entrega como si fuera el documento |
| `present`, extensión fuera de la lista (V8) | `not-openable` | Se permite |
| `present`, una imagen de mapa de bits de más de 20.971.520 bytes | Abrir se permite; previsualizar, `too-large` | Se permite |
| `present` en los demás casos | Se permite (vista previa: solo imágenes de mapa de bits; si no, `not-openable`) | Se permite |

La mecánica del escritorio está en el § 16.

### 6.4 Modos de fallo

| Fallo | Resultado |
| --- | --- |
| El archivo de origen desaparece entre el diálogo y la lectura | `unreadable`; nada preparado, el documento intacto |
| Falla la escritura de preparación (disco lleno) | La operación falla con el error del sistema; se quita la copia parcial; el documento intacto |
| Falla la escritura en IndexedDB en el navegador | El adjunto se añade en memoria; se muestra el aviso de recuperación del § 5.3 |
| La app se cae después de preparar y antes de poner el campo | Un archivo preparado al que nadie se refiere: se quita en el siguiente arranque (§ 5.2) o con el siguiente repositorio (§ 5.3) |
| La app se cae después de poner el campo y antes de Guardar | § 11 |

## 7. Cambios que no deben perder el campo

Este contrato condiciona las sesiones que construyen tablas, importación de Excel y objetos
tipados:

- **Todo editor escribe con la semántica de `updateCatalogObject`**: un campo que no se envía se
  queda. Una edición de celda, una edición masiva o un pegado **no deben** reconstruir un objeto
  `document` a partir de sus columnas visibles, y no deben devolver `attachment` (§ 4.2). Hoy
  `updateCatalogObject` conserva el campo en toda edición (ejecutado: renombrar un documento con
  adjunto lo conserva y sube la revisión).
- **Excel/CSV de documentos:** el adjunto aparece como columnas de solo lectura
  (`attachment.name`, `attachment.size`); una importación las ignora y nunca pone, cambia ni borra
  el campo. Una importación que borra filas pasa por el borrado seguro (§ 4.3).
- **La evidencia de un control** (`control.evidenceRefs`, RM-03) es una lista de ids de documento.
  Si esos documentos tienen adjuntos es asunto de este contrato, no del control.

## 8. Integridad

- **El hash se calcula una vez, al añadir el archivo.**
- **Abrir es barato, y perezoso con los hashes.** Al abrir solo se comprueban V1, V3, V5 y V6:
  necesitan los nombres y tamaños de las entradas, que el directorio del ZIP o un listado de
  carpeta dan sin leer contenido.
- **El hash se verifica siempre que se usan los bytes:** abrir, previsualizar, exportar uno,
  extraer, el `lila catalog attachments --verify` explícito (§ 15), y — para las entradas a las
  que se refiere un documento cargado — toda copia del repositorio a otro contenedor (§ 9.1). Un
  guardado **en el sitio** no recalcula el hash de las entradas que no añadió.
- **Ante una diferencia** (V4) los dos tipos de uso difieren, y solo en esto: entregar un archivo
  al usuario **se rechaza**; copiar el repositorio **nunca** — la entrada se copia byte a byte y
  se informa (`attachmentsDamaged`). Perderla convertiría un archivo quizá recuperable en uno
  perdido. Una diferencia nunca borra nada y nunca bloquea un guardado.
- **Coste.** Medido en la máquina del § 10.2: el SHA-256 de 20 MB tarda unos 7 ms con
  `crypto.subtle` y con `crypto` de Node; el de 200 MB en 100 entradas, unos 63 ms con los bytes
  ya en memoria. Lo que decide a favor de la pereza no es el hash sino la lectura: una carpeta
  tendría que leer todos los adjuntos del disco en cada apertura. Eso no se midió.

## 9. Qué hace cada camino de guardado, exportación y entrega

### 9.1 Caminos que escriben un repositorio

**Dos reglas, y todo camino que escribe es una de ellas.**

- **En el sitio.** El destino es el contenedor del que el repositorio se leyó o en el que se
  escribió por última vez — se llame como se llame el comando. Todo lo que ya está ahí y que la
  sesión no cambió ni borró se queda como está; los adjuntos preparados se escriben; se quitan las
  entradas que permite el § 4.3, y también el archivo de un mapa cargado y luego borrado en la
  sesión (RM-02 § 2.5). No se recalcula ningún hash salvo el de lo nuevo.
- **Copia.** Cualquier otro destino. La copia lleva **toda entrada conservada, byte a byte**: los
  adjuntos a los que se refiere un documento, los que no tienen referencias (V5), los nombres
  fuera de la gramática (V6), las entradas bajo `maps/` y los demás nombres reservados que el
  lector no cargó, las entradas que esta versión no entiende, los objetos rotos, los escenarios y
  corridas ilegibles. Las entradas a las
  que se refiere un documento cargado se verifican por hash de camino; una diferencia nunca
  detiene la copia ni pierde la entrada (V4, § 8). En una copia el § 4.3 no quita nada. Un destino
  que ya tiene un archivo o un proyecto **se sustituye entero**: sus entradas antiguas no se
  mezclan, sea o no el mismo proyecto (la guarda existente `E-CARPETA-OCUPADA` contra un destino
  de otro proyecto se mantiene). La base del destino es lo que se escribió.
- **Los bytes originales viajan con una copia.** Una copia escribe todo objeto del catálogo, y con
  RM-02 todo mapa, que **no se cambió en la sesión con los bytes de los que se leyó** — lo que
  `LilaPreserved.objects` y `sameObject` (`lila.ts`) hacen hoy dentro de un mismo contenedor. Solo
  un objeto o un mapa cambiado en la sesión se escribe en forma canónica. Vale en todo camino de
  copia de la tabla de abajo: carpeta → `.lila`, `.lila` → carpeta, carpeta → carpeta, «Guardar
  como» `.lila` → `.lila`, el navegador tras recargar (el almacén de bytes tiene `objects`, § 5.3),
  el primer Guardar de un `recovery.lila` restaurado en otro sitio (la restauración lee los
  `objects` del origen al almacén de bytes de la sesión, § 11) y `lila project copy`. Es la mitad de
  la regla 1 del § 9.3 de RM-02 que especifica este contrato. **Hoy** no se cumple: un
  `catalog/role/role-7k2m9q4x1pzd.json` formateado a mano y sin cambios se reescribe en forma
  canónica en carpeta → `.lila`, `.lila` → carpeta, carpeta → carpeta y «Guardar como» `.lila` →
  `.lila` sin `preserved` (ejecutado por el revisor de este contrato, 2.0.0-alpha.2).
- **Las entradas conservadas de una carpeta** son, para esta regla, **los archivos bajo la
  estructura que el lector no cargó**: bajo los directorios reservados `attachments/`, `maps/`,
  `analysis/`, `dashboards/` y `records/`, todo archivo que el lector no cargó — hoy, todos; con
  RM-02, en `maps/`, un mapa excluido (un `formatVersion` más nuevo, un archivo roto, un nombre
  fuera de su gramática) y cualquier archivo ajeno; `processes/<slug>/process.json`; y los
  archivos de catálogo y de proceso que el lector excluyó por rotos o ilegibles. **No** «todo lo
  que hay bajo `maps/`»: un mapa que se cargó es parte del documento, como en un archivo, donde un
  mapa cargado no está en `LilaPreserved.entries`. Borrado en la sesión, lo quita el siguiente
  guardado en el sitio y no lo lleva una copia; sin cambios, se escribe con sus bytes originales
  (arriba). **Los demás archivos ajenos de una carpeta — un `README.md`, `.git/`, cualquier otra
  cosa que no sea del escritor — no se llevan a un `.lila` ni se copian a otra carpeta**; se quedan
  donde están, intactos. De un `.lila` a una carpeta, toda entrada conservada del archivo se
  escribe como archivo, incluidas las que esta versión no entiende.
- **La basura nunca es una entrada conservada**, bajo ningún directorio y en ninguno de los dos
  contenedores: la basura del sistema operativo y los restos de los escritores (RM-01 § 1.4;
  `isLitter` en `lila.ts`) no los lleva una copia ni se informan. `maps/.DS_Store` no se lleva,
  igual que `isLitter` ya lo descarta hoy de un archivo.
- **Las entradas conservadas se colocan como las coloca `placeKept`** (`lila.ts`), en los dos
  contenedores, y un escritor de carpeta no inventa una colocación propia: al plegar la versión una
  entrada se mueve con su proceso; una entrada que el documento ahora escribe él mismo le cede el
  sitio; una entrada que tiene un proceso borrado hace rechazar el guardado (`LILA-ENTRY-PATH`),
  como hoy.
- **Nombres que chocan en una carpeta.** Antes de que una copia **a una carpeta** escriba nada,
  todo nombre de entrada que escribiría — archivos del documento y entradas conservadas por igual,
  como rutas completas, con los segmentos vacíos y `.` colapsados como los colapsa el escritor de
  carpetas (`maps//x.json` es `maps/x.json`) — se compara tras `normalize('NFC')`, luego
  minúsculas, mayúsculas y minúsculas, luego `normalize('NFC')` (#815: solo minúsculas no
  detecta nombres que macOS guarda como un mismo archivo, como `ß`/`ss`, `ſ`/`s`, `ς`/`σ` y
  `ﬁ`/`fi`; la regla también junta la `ı` sin punto con la `i`, que macOS distingue, un rechazo
  inofensivo). Un nombre choca también con cada carpeta de otro nombre (`maps/a` y
  `maps/A/b.json`). Si dos nombres chocan (`maps/map-a.json` y `maps/Map-A.json`; `é` compuesta
  y descompuesta; `maps/Straße.json` y `maps/Strasse.json`), la copia **se rechaza** y
  no se escribe nada: `LILA-NAME-CLASH`, un `ProjectFormatError` mostrado como
  `E-NOMBRE-DUPLICADO`, con el texto `la copia a una carpeta no se escribió: "<primero>" y
  "<segundo>" serían el mismo archivo en muchos sistemas (solo difieren en mayúsculas o en la
  forma Unicode). Cambia el nombre de uno de ellos o quítalo en el origen y vuelve a guardar.` —
  `<primero>` y `<segundo>` los dos nombres de entrada tal como se encontraron, el primer par que
  choca en el orden canónico del § 2.7. No se renombra nada automáticamente. La comprobación se
  hace en toda plataforma, Linux incluido, para que el mismo repositorio se comporte igual en
  todas. Una copia de `.lila` a `.lila` no se ve afectada: los nombres de entrada del ZIP se
  comparan exactos. Hoy los dos nombres sobreviven a la decodificación, y escribir los dos como
  archivos en un sistema de archivos que no distingue mayúsculas conserva uno y pierde el otro sin
  ningún error (ejecutado por el revisor de este contrato, en macOS).
- **«Sin archivos adjuntos»** (§ 9.3) es la regla de copia menos exactamente las entradas bajo
  `attachments/` — con referencias, V5 y V6 por igual — y nada más.
- **Un guardado en el sitio que no puede obtener las entradas conservadas se rechaza.** Si la
  lectura del archivo abierto que se va a sobrescribir falla por cualquier motivo que no sea que
  el archivo no existe, el guardado se rechaza y no se escribe nada (§ 10.1). Una llamada del
  motor a `writeLilaFile` que no pasa entradas conservadas y escribe sobre un archivo del mismo
  proyecto es en el sitio: las entradas de ese archivo son las conservadas, con `saveAs` o sin él.
- **La única excepción es la copia de autoguardado.** `recovery.lila` no es un repositorio para
  abrir en otro sitio; lleva solo el documento y anota dónde está el resto (§ 11).

| Camino | Regla | Adjuntos con referencias | V5 | V6 | Otras entradas conservadas | Hash verificado | Ante una diferencia |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Guardar un `.lila` en el sitio — escritorio, CLI, MCP | En el sitio | Se quedan | Se quedan | Se quedan | Se quedan | Solo las entradas nuevas | — |
| Guardar una carpeta en el sitio | En el sitio | Se quedan | Se quedan | Se quedan | Se quedan (intactas en disco) | Solo las entradas nuevas | — |
| Guardar en el navegador al manejador de archivo recordado | En el sitio | Se llevan desde la memoria | Se llevan | Se llevan | Se llevan | Solo las entradas nuevas | — |
| Guardar en el navegador por descarga, o a un archivo recién elegido | Copia | Se llevan | Se llevan | Se llevan | Se llevan | Sí | Se copia como esté, se informa |
| Guardar en el navegador tras recargar | Copia | Se llevan desde IndexedDB | Se llevan | Se llevan | Se llevan | Sí | Se copia como esté, se informa |
| «Guardar como» `.lila` → `.lila` | Copia | Se llevan | Se llevan | Se llevan | Se llevan | Sí | Se copia como esté, se informa |
| «Guardar como» `.lila` → carpeta | Copia | Se llevan | Se llevan | Se llevan | Se llevan, como archivos | Sí | Se copia como esté, se informa |
| «Guardar como» carpeta → carpeta | Copia | Se llevan | Se llevan | Se llevan | Se llevan las entradas conservadas de la carpeta; los demás archivos ajenos se quedan | Sí | Se copia como esté, se informa |
| «Guardar como» carpeta → `.lila` | Copia | Se llevan | Se llevan | Se llevan | Se llevan las entradas conservadas de la carpeta; los demás archivos ajenos se quedan | Sí | Se copia como esté, se informa |
| Primer Guardar de un `recovery.lila` restaurado, a la ruta de origen | En el sitio | Se quedan; los preparados se escriben | Se quedan | Se quedan | Se quedan | Solo las entradas nuevas | — |
| Primer Guardar de un `recovery.lila` restaurado, a otro sitio | Copia, desde el origen que nombra `recovery-source.json` | Se llevan | Se llevan | Se llevan | Se llevan | Sí | Se copia como esté, se informa |
| `lila project copy` | Copia | Se llevan | Se llevan | Se llevan | Se llevan | Sí | Se copia como esté, se informa (`attachmentsDamaged`) |
| «Guardar una copia sin archivos adjuntos…», `lila project copy --without-attachments` | Copia menos `attachments/` | Se omiten | Se omiten | Se omiten | Se llevan | — | — |
| Autoguardado (`recovery.lila`) | Excepción | No se llevan | No se llevan | No se llevan | No se llevan | — | — |

Un adjunto preparado llega a un contenedor por la fila de esta tabla que sea el guardado; se le
calculó el hash al prepararlo y se verifica otra vez al escribirlo.

**Hoy (2.0.0-alpha.2)** solo se cumple una parte:

| Camino | Hoy |
| --- | --- |
| Guardar un `.lila` en el sitio — escritorio, CLI, MCP | Entradas conservadas: se leen del archivo dentro de su bloqueo (ejecutado) |
| Guardar un `.lila` en el sitio — navegador, misma sesión | Se llevan desde la memoria (leído) |
| Guardar en el navegador tras recargar | **Toda entrada conservada perdida** (leído, § 5.3) |
| Guardar una carpeta en el sitio | Intacta: el escritor solo toca sus archivos (ejecutado) |
| «Guardar como» `.lila` → `.lila`, escritorio, misma sesión | Conservadas (#690, `writeLilaKeeping`) (ejecutado en el motor: pasando `preserved`) |
| «Guardar como» `.lila` → `.lila` cuando no se pasan las entradas conservadas — tras reiniciar, tras restaurar `recovery.lila`, o cualquier llamada al motor | **Perdidas, incluso sobre el mismo archivo** (ejecutado: `writeLilaFile` con `saveAs` sobre el archivo del que se leyó lo escribe sin sus entradas conservadas) |
| «Guardar como» `.lila` → carpeta | **Perdidas en silencio**; el documento copiado sigue nombrando el archivo (ejecutado) |
| «Guardar como» carpeta → otra carpeta | **Perdidas en silencio** (ejecutado) |
| «Guardar como» carpeta → `.lila` | **Perdidas en silencio**: el lector de carpeta nunca lee los bytes (ejecutado) |
| Guardar sobre un archivo que no se puede volver a leer | **El archivo se sobrescribe sin sus entradas conservadas** (§ 10.1, ejecutado por el revisor de este contrato) |
| Copia de autoguardado (`recovery.lila`) | Sin entradas conservadas para un repositorio que abrió el escritorio (leído: la codifica el renderer, que no tiene ninguna) |
| Un `.lila.json` de la demo anterior | Sin bytes; solo una entrada heredada: abre con todos los adjuntos `missing` |

Toda fila «perdidas» pierde `maps/`, las entradas desconocidas y los escenarios ilegibles
exactamente igual que pierde los adjuntos (ejecutado con `notes.md`; el revisor ejecutó
`maps/m.json`), y el mismo código está en 1.0.2 para las entradas que conserva desde #725.

### 9.2 Caminos que escriben otra cosa

Ninguno incluye, enlaza ni lista un adjunto, ni hoy ni con este contrato; su salida para una
entrada dada **debe** seguir siendo byte a byte la que es (§ 13):

| Camino | Código |
| --- | --- |
| Documento de proceso, Word y HTML — app, `lila export doc`, `export_document` | `packages/engine/src/process-document.ts`, `exportDocument` en `project-fs/exports.ts`, `exportarDocumento` en `apps/web/src/App.tsx` |
| Informe por rol, Word y HTML | `buildRoleReport`, `exportarInformeRol` |
| RACI, CSV y XLSX — app, `lila process raci --csv`, `get_raci_matrix` | `raciCsv`, `exportarRaci` |
| Resultados: XLSX, carpeta de CSV, JSON, registro de eventos — app, `lila export results`, `export_results`, `run --json`, `compare --xlsx` | `exportResults` |
| Diagrama: SVG, PNG, PDF, imprimir — app, `lila export diagram`, `export_diagram` | `exportDiagram`, `exportarImagen` |
| BPMN de un proceso, JSON de escenario, plantilla de hoja de escenario | `get_process_bpmn`, `export_scenario_template` |
| El visor de teléfonos y tabletas | `apps/web/src/Visor.tsx` |

- **El documento de proceso nombra los documentos por su nombre de catálogo** (#756) y nada más. No
  lista nombres de archivo, no incrusta imágenes ni enlaza archivos: un enlace a una ruta local se
  rompe en cuanto se envía el documento, y filtra la ruta. Si debe listar nombres de archivo es la
  decisión del dueño 4.
- **La exportación HTML nunca debe incrustar contenido de un adjunto** — ni como URL de datos, ni
  como `<img>`, ni como texto. Un adjunto es contenido aportado por el usuario y de origen
  desconocido; el documento HTML se abre en un navegador.
- **El visor** lee hoy el `.lila` entero en memoria (`readLila` en `Visor.tsx`, leído), lo que en un
  teléfono supone descomprimir todos los adjuntos que nunca va a mostrar. Con este contrato
  decodifica con `attachments: 'skip'` (§ 5.1) y no muestra nada de los adjuntos.

### 9.3 Entregar a otra persona, y «dejar fuera los adjuntos»

- **Hoy no hay función de compartir**: no existe ningún comando «compartir» en la app (leído:
  `App.tsx`, los catálogos de textos). Compartir un repositorio es entregarle a alguien su `.lila`,
  escrito con Guardar o «Guardar como». Con el § 9.1 ese archivo **incluye los adjuntos por
  defecto** (decisión del dueño del 2026-10-14, sigue en pie).
- **Dejarlos fuera es un comando nuevo y explícito**, no una opción de Guardar: «Guardar una copia
  sin archivos adjuntos…» escribe un `.lila` en la ruta que elija el usuario y **no** pasa a ser el
  repositorio abierto (a diferencia de «Guardar como», que mueve el vigilante del escritorio y el
  manejador de archivo del navegador). Omite exactamente las entradas bajo `attachments/` (§ 9.1).
  En la copia cada documento conserva su campo `attachment` y muestra el archivo como no incluido.
  Abrir esa copia es V2 para cada documento: sin `problems`, sin más aviso que el estado de los
  propios documentos.
- Una copia sin adjuntos que luego se guarda conserva sus campos. Adjuntar de nuevo el mismo
  archivo restaura la misma entrada, porque el nombre se deriva del contenido.
- Para agentes: `lila project copy <in.lila> --out <out.lila> --without-attachments` (§ 15).

## 10. Límites del ZIP y rendimiento

### 10.1 Qué cabe en el archivo

Dos cosas acotan un `.lila`, y hoy no se comprueba ninguna:

- **El escritor** es `zipSync` de fflate (`encodeLila`, `packages/engine/src/project/lila.ts`),
  que escribe tamaños y desplazamientos de 32 bits y un recuento de entradas de 16 bits, y **no
  tiene ZIP64**.
- **El lector** lee el archivo entero: `readLilaFile` y `existingProject`
  (`packages/engine/src/project-fs/lilaFile.ts`) usan `readFile` de Node, que rechaza un archivo
  de 2.147.483.648 bytes o más (`ERR_FS_FILE_TOO_LARGE`). Es la cota más pequeña.

Ejecutado contra los dos motores compilados (fflate 0.8.3, Node 24.16.0):

- **70.000 entradas conservadas:** `encodeLila` termina bien; el recuento de entradas da la vuelta
  (70.000 mod 65.536), y decodificar el archivo devuelve 4.464 entradas conservadas. El resto
  queda inalcanzable, en silencio.
- **Tres entradas almacenadas de 1,5 GiB (4,5 GiB):** `encodeLila` termina bien y devuelve unos
  4,83 GB; `decodeLilaArchive` sobre el resultado lanza `LILA-ENTRY-PATH` (un nombre de entrada
  leído de un desplazamiento que dio la vuelta), y el lector del propio fflate devuelve entradas
  con nombres vacíos leídos de los desplazamientos que dieron la vuelta: `unzipSync` devuelve una
  entrada llamada `""`, y ofrece tres, todas llamadas `""`, a un filtro (ejecutado por el revisor
  de este contrato, 4.831.838.488 bytes).
- **Dos entradas almacenadas de 1,1 GiB (2.362.233.056 bytes, por debajo de todo límite del
  ZIP):** `writeLilaFile` termina bien; `readLilaFile` lanza entonces el `ERR_FS_FILE_TOO_LARGE`
  en bruto, sin código `E-…`. Peor: un guardado en el sitio posterior sobre ese archivo **termina
  bien y escribe 572 bytes**: `existingProject` convierte cualquier error de lectura en «ahí no hay
  proyecto», así que el guardado sigue sin las entradas conservadas. (Este caso lo ejecutó el
  revisor de este contrato, en 2.0.0-alpha.2 y en 1.0.2.)

Así que hoy un guardado puede escribir un archivo que nadie puede leer, y un guardado sobre uno
así lo destruye. Las dos cosas son defectos del código actual, con adjuntos o sin ellos. Este
contrato exige:

- **Todo escritor de archivo rechaza** (`LILA-ARCHIVE-LIMIT`, mostrado como `E-LIMITE-ARCHIVO`)
  cuando **la longitud en bytes del archivo codificado** sería de 2.147.483.648 o más, o cuando
  **su recuento de entradas** — toda entrada del archivo, incluido el manifiesto — sería de 65.535
  o más. Las dos cosas se miden sobre el archivo tal como se escribiría (cabeceras locales, datos
  de cada entrada almacenados o comprimidos, directorio central y registro final), después de
  codificar las entradas y **antes de ensamblar la salida o de tocar el disco**; el archivo en
  disco queda intacto. Un escritor puede rechazar antes cuando las entradas almacenadas por sí
  solas ya llegan a un límite. Quedar estrictamente por debajo de 65.535 y muy por debajo de
  4.294.967.295 mantiene además el archivo lejos de los valores que otras herramientas leen como
  «busca un registro ZIP64». Cuando el guardado rechazado es en el sitio, el mensaje le dice al
  usuario que una carpeta no tiene ese límite: `Este proyecto sería demasiado grande para un
  archivo .lila (2 GiB y 65.535 entradas como máximo); no se escribió nada. Guardarlo como carpeta
  no tiene ese límite.`
- **Todo lector de archivo rechaza un archivo de 2.147.483.648 bytes o más** con el mismo código,
  por su tamaño, en vez de con un error del sistema en bruto.
- **Un guardado cuya lectura del archivo existente falla se rechaza.** `existingProject` devuelve
  «no hay nada» solo cuando el archivo no existe. Cualquier otro fallo — demasiado grande,
  ilegible, no es un ZIP, un manifiesto que esta versión no sabe interpretar — rechaza el guardado
  con el código de ese fallo y no escribe nada. Solo un guardado **en el sitio** del archivo
  abierto se rechaza así: un «Guardar como» sobre un archivo existente que no se puede leer o no es
  un ZIP, una vez que el usuario confirmó sustituirlo, **lo sustituye** — es un destino, no el
  archivo de este proyecto, y la copia lleva las entradas conservadas propias del repositorio
  abierto (§ 9.1).
- **El techo de cada miembro de `limits` es 1 GiB** (§ 2.5): un repositorio en su propio límite de
  adjuntos deja así un gibibyte para sus modelos, corridas y demás entradas conservadas antes del
  límite del archivo.
- Ninguna entrada puede acercarse a los límites mientras `attachmentBytes` ≤ 1 GiB.
- **La forma de carpeta no tiene ninguno de los dos límites.** Una carpeta cuyo contenido no cabe
  se rechaza, con `E-LIMITE-ARCHIVO`, solo cuando se escribe como `.lila`.
- Un lector que tome el archivo por trozos levantaría la cota de 2 GiB; queda fuera de alcance
  (§ 20).

### 10.2 Qué se midió

Una máquina, que **no** es el hardware de referencia de RM-01 § 9.2: Apple M4 Pro, 24 GB, macOS
(Darwin 27.2.0), Node 24.16.0, el motor compilado de 2.0.0-alpha.2, fflate 0.8.3. Un repositorio
sintético con un proceso y 100 adjuntos de 2 MB de bytes aleatorios (200 MB, incompresibles como un
PDF, DOCX o JPEG reales). Mediana de cinco ejecuciones:

| Operación | Mediana |
| --- | --- |
| `encodeLila`, en memoria | 380 ms |
| `decodeLilaArchive`, archivo entero | 16 ms |
| `readLilaFile`, desde disco | 33 ms |
| `writeLilaFile`, guardar en el sitio (relee el archivo por sus entradas conservadas, codifica, escribe, renombra) | 442 ms |
| Una escritura de agente sobre un objeto (`update_catalog_object`: abrir, bloquear, releer, codificar, escribir) | 449 ms |
| SHA-256 de 20 MB, `crypto.subtle` / `crypto` de Node | 7 ms / 7 ms |
| SHA-256 de las 100 entradas | 63 ms |

Lo que estos números dicen y lo que no:

- **Cada guardado recodifica hoy el archivo entero**, adjuntos incluidos: el coste de un guardado
  crece con los adjuntos, no con el cambio. Las entradas almacenadas no se comprimen, pero cada una
  se copia y su CRC-32 se calcula de nuevo.
- El presupuesto de RM-01 § 9.3 para «Guardar tras cambiar un objeto» en un `.lila` — 3 s en el
  hardware A, 5 s en el B — es **plausible y está sin demostrar**: 0,44 s en una máquina mucho más
  rápida, en Node. No se midió en un M1 con 8 GB, en Windows, en Electron ni en una pestaña de
  navegador, y este contrato no lo promete.
- **En el navegador la codificación corre en el hilo principal** (`encodeProject` en
  `BrowserStore`): unos 0,4 s de entrada bloqueada por guardado con 200 MB en esta máquina, más en
  el hardware de referencia. El autoguardado del escritorio no se ve afectado: el renderer no tiene
  bytes de adjuntos, así que `recovery.lila` sigue siendo pequeño.
- **La memoria no se midió por operación.** Leyendo `zipSync`: un guardado tiene a la vez las
  entradas y la salida entera, es decir, unas dos veces el total de adjuntos, más el búfer del
  archivo cuando las entradas conservadas se releen del disco.
- Si un presupuesto falla en el hardware de referencia, el remedio es el que RM-01 § 5.3 ya nombra
  —construir el archivo nuevo con las entradas cambiadas más las intactas copiadas tal cual—, que
  necesita un escritor de ZIP que `zipSync` de fflate no es (§ 20). No es parte de este contrato.

## 11. Autoguardado y recuperación

- **Escritorio.** RM-01 § 7 sigue en pie: `recovery.lila` lleva el documento sin entradas
  conservadas. Lo que lo hace seguro es que cada byte está en otro sitio que sobrevive a una
  caída: un adjunto preparado, en la carpeta de preparación (§ 5.2); toda otra entrada conservada,
  en el contenedor del que se abrió el repositorio.
- **La copia de recuperación debe recordar su origen.** Hoy no lo hace (leído: `restaurarCopia` en
  `App.tsx` — «la copia no recuerda de dónde venía el proyecto»): un repositorio restaurado se
  abre sin archivo detrás, su primer Guardar es un «Guardar como», y el proceso principal,
  reiniciado, no tiene entradas conservadas para él — así que ese «Guardar como» escribe un `.lila`
  sin ellas, **sobre el original si el usuario lo elige** (§ 9.1, ejecutado en el motor). Con este
  contrato el proceso principal escribe, junto a `recovery.lila`, `recovery-source.json`:
  `{ "version": 1, "project": <sha256 del id de proyecto>, "source": <ruta absoluta o null> }`. Al
  restaurar vuelve a autorizar esa ruta, lee de ella las entradas conservadas, y los bytes de los
  que se leyeron sus objetos (`objects`), al almacén de bytes de la sesión (para un `.lila`) o las
  lista (para una carpeta), y trata un Guardar a esa misma ruta como en el sitio. La carpeta de
  preparación de ese proyecto no se borra al arrancar. `recovery-source.json` se escribe y se quita
  con `recovery.lila`.
- **Si el origen ya no está o ya no es ese proyecto** (movido, borrado, sustituido, un repositorio
  sin guardar), la restauración dice qué entradas conservadas no pudo encontrar, por nombre; los
  adjuntos que solo tenía el origen se muestran como no incluidos; los preparados siguen ahí. La
  restauración nunca falla por una entrada conservada.
- **Un `recovery.lila` escrito por una versión anterior** es un proyecto entero y se restaura como
  hoy.
- **Navegador.** El espejo de `localStorage` restaura el documento; el almacén de bytes en
  IndexedDB restaura toda entrada conservada (§ 5.3). Una entrada de adjunto que no esté ahí está
  `missing`.

## 12. Compatibilidad al abrir

Qué `version` lleva un archivo con adjuntos: **3**, siempre. Un objeto `document` hace que el
catálogo no esté vacío, y cualquier entrada bajo `attachments/` es un nombre reservado; cualquiera
de las dos cosas fuerza la versión 3 (`formatVersionOf` en `upgrade.ts`, `readOtherEntry` en
`lila.ts`, `readCatalog` en `projectIO.ts`). Sin versión nueva: un lector de la versión 3 que no
interpreta adjuntos conserva el campo y las entradas (abajo), que es la regla de RM-01 § 1.4.

| Entrada | 1.0.x (1.0.2) | 2.0.0-alpha.2 |
| --- | --- | --- |
| `.lila` versión 3 con un documento y su adjunto | Se rechaza: `LILA-MANIFEST`, «declares version 3; this reader understands versions 1 and 2» (ejecutado). No se escribe nada. | Abre. El campo se conserva en su sitio canónico tras `url` (está en `TYPE_FIELDS`), sin ninguna validación; la entrada se conserva en silencio (ejecutado). Guardar en el sitio escribe los dos, la entrada almacenada (nivel 0), tras el catálogo, con bytes idénticos en un segundo guardado (ejecutado). |
| Carpeta versión 3 con lo mismo | Se rechaza: `E-MANIFEST` (ejecutado) | Abre; `attachments/` no se lee, solo se nota. Guardar en el sitio la deja en paz (ejecutado). |
| `.lila` versión 1 o 2 con una entrada `attachments/` añadida a mano | Abre como versión 1 o 2; la entrada se informa («not understood by this version; kept as is») y se vuelve a escribir, almacenada, en la misma versión (ejecutado) | Abre **como versión 3** sin informe; el siguiente guardado escribe versión 3 — un archivo versión 1 mueve su proceso a `processes/<slug>/` (ejecutado) |
| Carpeta versión 1 con una carpeta `attachments/` añadida a mano | Abre como versión 1; la carpeta se ignora y se deja en paz (ejecutado) | Abre como versión 3; un guardado reescribe la carpeta como versión 3 y deja `attachments/` en paz (ejecutado) |
| Un documento cuyo `attachment` está mal formado (`42`) | — (la versión 3 se rechaza) | Se carga, sin problema informado, el valor se vuelve a escribir (ejecutado) |
| `limits` con un miembro inválido | — | Se informa en `problems`, se conserva y se vuelve a escribir (ejecutado) |
| Después: un guardado que el § 9.1 llama copia | Las entradas conservadas de #725 se pierden en los mismos caminos (ejecutado por el revisor) | **Los bytes se pierden en silencio** (§ 9.1, ejecutado) |
| Después: borrar el documento | — | El objeto se va; la entrada se queda, sin referencias (ejecutado) |
| Después: `update_catalog_object` con `attachment` | — | Se ignora en silencio: `changed: false` (ejecutado). `create_catalog_object` con él crea el objeto sin el campo (ejecutado) |

Lo que esto significa para la versión (decisión 1 del orquestador): 2.0.0-alpha.2 no **corrompe**
un adjunto al editar a su alrededor — un guardado en el sitio conserva campo y entrada byte a
byte, y con el § 4.3 una versión que no interpreta un campo lo sigue contando como referencia —
así que la versión 3 se mantiene. Lo que hace 2.0.0-alpha.2 es **perder entradas conservadas en
una copia**, y en tres casos (el navegador tras recargar, una copia de recuperación restaurada y
guardada sobre su original, un guardado sobre un archivo demasiado grande para volver a leerlo) en
el original. No está publicada, y ninguna versión publicada lee la versión 3. Este contrato exige
por tanto que **no se publique ninguna versión que lea la versión 3 hasta que toda entrada
conservada sobreviva a todo camino de guardado del § 9.1** (decisión del dueño 5; entregas 1–4 del
§ 21). RM-02 depende de la misma regla para `maps/`. Una versión de formato nueva no ayudaría: la
misma versión de la app sería su primer lector.

Un repositorio escrito con este contrato se abre en 2.0.0-alpha.2 como dice la primera fila, con
las pérdidas de las últimas.

## 13. Salidas idénticas byte a byte

Lo que debe seguir siendo byte a byte lo que es cuando se construya este contrato:

- **Repositorios sin adjuntos.** Un `.lila` o una carpeta de versión 1, 2 o 3 que no tiene ningún
  campo `attachment` ni ningún nombre bajo `attachments/`, abierto y guardado en el sitio sin
  cambios, da los bytes que da hoy — la garantía de RM-01 § 8 y de los archivos congelados de
  `packages/engine/test/fixtures/released-lila/`, que no se regeneran. En un repositorio así no se
  escribe nada de este contrato: ni `limits`, ni una entrada de directorio `attachments/` en un
  archivo, ni una carpeta `attachments/` vacía en disco. Sus `problems` son los de hoy.
- **Repositorios con adjuntos, sin operación de adjuntos.** Un guardado en el sitio escribe los
  bytes que 2.0.0-alpha.2 escribe hoy (ejecutado, § 2.7): el mismo orden de entradas, las entradas
  de adjunto almacenadas, un objeto documento intacto con los bytes de los que se leyó
  (`sameObject` en `lila.ts`), un campo que no es válido (V1) y un nombre fuera de la gramática
  (V6) escritos como se encontraron.
- **Toda exportación del § 9.2**, para toda entrada, con adjuntos o sin ellos.
- **Todo comando de la CLI y toda herramienta MCP que no sabe de adjuntos** (§ 15) deja byte a
  byte toda entrada que no toca. Aceptación: un fixture de versión 3 con dos documentos que
  comparten una entrada, una entrada sin referencias, un nombre fuera de la gramática, una entrada
  de `maps/` y una entrada desconocida pasa por cada comando y herramienta que escribe, y se
  compara toda entrada no tocada.
- **Salidas de lectura de los agentes.** `get_catalog_object` y `lila catalog show --json` ganan
  `attachmentState` solo en un objeto que tiene campo `attachment`; `get_project` y
  `lila project show` ganan el resumen de adjuntos solo cuando el repositorio tiene un campo así o
  un nombre bajo `attachments/`. En los demás casos su salida es idéntica.

Lo que cambia a propósito, frente a 2.0.0-alpha.2:

- `problems` gana las líneas de V1, V3, V5 y V6 en los repositorios que tienen esas situaciones.
- Borrar un documento quita su entrada en ese guardado cuando el § 4.3 lo dice.
- `create_catalog_object` y `update_catalog_object` rechazan un miembro `attachment` en vez de
  ignorarlo.
- Un miembro de `limits` por encima de 1.073.741.824 se informa como inválido (y se sigue
  escribiendo como se encontró).
- Toda copia del § 9.1 lleva toda entrada conservada; las que las perdían ya no. Toda copia
  escribe un objeto o un mapa sin cambios con los bytes de los que se leyó, en vez de en forma
  canónica.
- Una copia a una carpeta cuyos nombres de entrada chocan tras plegar mayúsculas y normalizar a NFC
  se rechaza (`E-NOMBRE-DUPLICADO`) en vez de perder uno de ellos.
- Un archivo en los límites del § 10.1 o por encima se rechaza en vez de escribirse, y un guardado
  sobre un archivo que no se puede leer se rechaza en vez de sobrescribirlo.

## 14. Superficie del motor (esbozo)

Nombres y formas para que los issues enuncien su aceptación; no es código que exista. La mitad de
formato va en `packages/engine/src/project/attachments.ts`, apta para el navegador; la mitad de
disco, en `packages/engine/src/project-fs/`.

```ts
/** extension → mediaType. A Map: never a plain-object lookup (§ 3). */
export const ATTACHMENT_TYPES: ReadonlyMap<string, string>;
export const PREVIEWABLE: ReadonlySet<string>;              // png, jpg, jpeg, gif, webp
export const PREVIEW_BYTES = 20_971_520;                     // § 5.2
export const DEFAULT_LIMITS: { readonly attachmentBytes: 20_971_520; readonly repositoryBytes: 209_715_200 };
export const MAX_LIMIT = 1_073_741_824;                      // of each `limits` member
export const ARCHIVE_BYTES = 2_147_483_648;                  // an archive must be smaller
export const ARCHIVE_ENTRIES = 65_535;                       // an archive must have fewer

export interface AttachmentRef {
  readonly file: string;
  readonly name: string;
  readonly mediaType: string;
  readonly size: number;
  readonly sha256: string;
}
export type AttachmentState = 'present' | 'missing' | 'damaged' | 'invalid';
export type AttachmentRefusal =
  | 'too-large' | 'repository-full' | 'type-not-allowed' | 'no-extension' | 'empty' | 'name'
  | 'not-a-document' | 'unreadable' | 'no-attachment' | 'invalid' | 'missing' | 'hash-mismatch'
  | 'not-openable';
/** A new class, code 'LILA-ATTACHMENT'; `problem.reason` is an AttachmentRefusal. */
export class AttachmentError extends Error {}

export function attachmentExtension(name: string): string | null;
export function attachmentPath(sha256: string, name: string): string;
export function isAttachmentEntry(entryName: string): boolean;
export function attachmentProblem(value: unknown): string | null;            // V1: one of the texts of § 2.6
export function attachmentOf(object: CatalogObject): AttachmentRef | null;   // null: none, or invalid
/** Total (§ 2.3): never throws, never returns an empty or unsafe name. */
export function safeExportName(name: string, entryName: string): string;
export function limitsOf(document: ProjectDocument): { attachmentBytes: number; repositoryBytes: number };
export function sha256Hex(bytes: Uint8Array): Promise<string>;               // crypto.subtle, browser and Node

/** What is there: names and sizes only, from the ZIP directory or a directory listing. */
export interface AttachmentEntry { readonly file: string; readonly size: number }
/** A `catalog/**/*.json` file of any type folder that was not loaded, as text (§ 4.3). */
export interface UnloadedCatalogFile { readonly file: string; readonly text: string }

/** The entry names `text` refers to (§ 4.3): by its `attachment` field if it is JSON, by any 64-hex run if not. */
export function attachmentReferences(text: string, entries: Iterable<AttachmentEntry>): readonly string[];

export interface AttachmentIndex {
  /** By document id (a Map: `constructor` is a valid id). */
  readonly documents: ReadonlyMap<string, { readonly ref: AttachmentRef | null; readonly state: AttachmentState }>;
  /** Entry name → what refers to it: object keys (`<type>/<id>`) and unloaded file names. */
  readonly uses: ReadonlyMap<string, readonly string[]>;
  readonly unreferenced: readonly string[];   // V5
  readonly foreign: readonly string[];        // V6
  readonly bytes: number;                     // what counts against repositoryBytes (§ 2.5)
  readonly problems: readonly ProjectProblem[]; // V1, V3, V5, V6
}
export function attachmentIndex(
  document: ProjectDocument, entries: Iterable<AttachmentEntry>, unloaded?: Iterable<UnloadedCatalogFile>,
): AttachmentIndex;

/** Throws AttachmentError. Everything § 6.1 can check without the content. */
export function checkNewAttachment(
  document: ProjectDocument, entries: Iterable<AttachmentEntry>, file: { readonly name: string; readonly size: number },
): void;

/** Sets the field of document `id`; pure. `entry` says whether new bytes have to be stored. */
export function attachFile(
  document: ProjectDocument, entries: Iterable<AttachmentEntry>,
  request: { readonly id: string; readonly baseRevision: number; readonly name: string; readonly size: number; readonly sha256: string },
): CatalogOperationResult & { readonly entry: { readonly file: string; readonly isNew: boolean } };
export function detachFile(document: ProjectDocument, request: { readonly id: string; readonly baseRevision: number }): CatalogOperationResult;

/**
 * § 4.3, conditions 1 and 2: which entries a save in place may remove. `unloaded` is every
 * `catalog/**/*.json` file, of any type folder, that was not loaded — for a folder, as listed from
 * `catalog/` inside the commit (condition 3). An entry in doubt is in `keep`.
 */
export function settleAttachments(
  baseline: ProjectDocument | null, document: ProjectDocument,
  entries: Iterable<AttachmentEntry>, unloaded: Iterable<UnloadedCatalogFile>,
): { readonly keep: readonly string[]; readonly remove: readonly string[]; readonly notIncluded: readonly string[] };
/** The explicit clean-up of § 4.3: the V5 entries, under the same definition. */
export function pruneAttachments(
  document: ProjectDocument, entries: Iterable<AttachmentEntry>, unloaded: Iterable<UnloadedCatalogFile>,
): { readonly remove: readonly string[] };

/** Bytes checked against `ref` (V3, V4). Throws AttachmentError. */
export function verifyAttachment(ref: AttachmentRef, bytes: Uint8Array): Promise<void>;

// Changes to what exists
export function decodeLilaArchive(bytes: Uint8Array, options?: { readonly attachments?: 'read' | 'skip' }): DecodedLila;
// encodeLila: throws ProjectFormatError('LILA-ARCHIVE-LIMIT') per § 10.1.
/** § 9.1: the first pair of names (canonical order) that collide after NFC and case folding, or null. */
export function folderNameClash(names: Iterable<string>): readonly [string, string] | null;
// createCatalogObject / updateCatalogObject: an `attachment` member in the request is `unknown-field` (§ 4.2).
// deleteCatalogObject: unchanged; the caller settles the entries with settleAttachments.
```

Mitad de disco (solo Node):

```ts
// project-fs/attachments.ts — a .lila, for the CLI and the MCP server
export function attachLilaFile(request: LilaCatalogTarget & { id: string; baseRevision: number; path: string; dryRun?: boolean }): Promise<LilaCatalogWrite>;
export function detachLilaFile(request: LilaCatalogTarget & { id: string; baseRevision: number; dryRun?: boolean }): Promise<LilaCatalogWrite>;
export function extractLilaAttachment(request: LilaCatalogTarget & { id: string; out: string; overwrite?: boolean }): Promise<{ file: string; bytes: number }>;
export function lilaAttachmentList(request: LilaCatalogTarget & { verify?: boolean }): Promise<AttachmentIndex & { damaged: readonly string[] }>;
export function copyLilaProject(request: { file: string; out: string; withoutAttachments?: boolean; overwrite?: boolean }):
  Promise<{ file: string; attachmentsNotIncluded: readonly string[]; attachmentsDamaged: readonly string[] }>;

// projectIO.ts — a folder, for the desktop
/**
 * The kept entries of a folder (§ 9.1): the files under the layout the reader did NOT load, names
 * and sizes; litter dropped under every directory; symlinks excluded and reported.
 */
export function listKeptEntries(dir: string): Promise<AttachmentEntry[]>;
export function readKeptEntry(dir: string, name: string): Promise<Uint8Array>;
/**
 * writeProjectFolder gains: the kept entries a copy carries, where their bytes come from, the
 * original bytes of loaded objects (and maps) to write when unchanged, and the baseline. A copy
 * calls folderNameClash on every name first and throws LILA-NAME-CLASH before writing anything.
 */
export interface WriteProjectOptions {
  readonly kept?: {
    readonly names: readonly string[];
    readonly source: (name: string) => Promise<Uint8Array | null>;
    /** As LilaPreserved.objects: entry name → the bytes it was read from, from either container. */
    readonly objects: ReadonlyMap<string, Uint8Array>;
    readonly baseline: ProjectDocument | null;
  };
}
export interface WriteReport {
  readonly attachmentsWritten: readonly string[];
  readonly attachmentsRemoved: readonly string[];
  readonly attachmentsNotIncluded: readonly string[];
  readonly attachmentsDamaged: readonly string[];
}
```

Canales del escritorio (`apps/desktop/src/bridge.ts`). Ningún argumento es una ruta ni un nombre
de archivo:

```ts
/** `dir`: the already-authorized project path, or null for a repository never saved. */
interface AttachmentTarget { readonly project: string; readonly dir: string | null; readonly id: string; readonly sha256: string }

// lila:stageAttachment — the dialog, the checks and the copy happen in the main process
stageAttachment(request: { readonly project: string; readonly dir: string | null }): Promise<AttachmentRef | null>;
// lila:openAttachment — resolves once the file was handed to the operating system
openAttachment(target: AttachmentTarget): Promise<void>;
// lila:exportAttachment — the path written, or null when the dialog was cancelled
exportAttachment(target: AttachmentTarget): Promise<string | null>;
// lila:readAttachment — raster images up to PREVIEW_BYTES only
readAttachment(target: AttachmentTarget): Promise<Uint8Array>;
// lila:readProject / lila:openRecent — the answer gains
readonly attachments?: readonly AttachmentEntry[];
// lila:writeProject — resolves to a WriteReport instead of nothing
```

- `dir` es la ruta del proyecto que el renderer ya tiene y que el proceso principal ya autorizó
  (`requireAuthorizedDir`), como hoy en `lila:writeProject`; no es la ruta de un archivo. `null`
  se salta esa comprobación y limita la búsqueda al índice de preparación (§ 5.2).
- El proceso principal resuelve `AttachmentTarget` con la búsqueda del § 5.2, en su orden: el
  `catalog/document/<id>.json` del contenedor abierto tal como se leyó o escribió por última vez,
  luego el registro del índice de preparación para (`id`, `sha256`), luego el rechazo `missing`.
  El índice de preparación es `{ id: string; sha256: string; file: string; name: string }[]` en
  disco, que se tiene como un `Map` con el par por clave; los registros de entradas que quitó un
  guardado se conservan hasta que se cierra el repositorio.
- `LilaPreserved` sigue llevando los bytes conservados de un archivo (§ 5.1); no se añade una
  estructura paralela. El lector de carpetas rellena la misma forma — `entries` con las entradas
  conservadas del § 9.1 (listadas, leídas cuando una copia las necesita), `objects` con los bytes
  de los que se leyó cada objeto del catálogo cargado y, con RM-02, cada mapa cargado — así que
  todo escritor, de archivo o de carpeta, escribe un objeto sin cambios con sus bytes originales
  (`sameObject`) en todo camino del § 9.1. `writeLilaFile` cambia como dicen el § 9.1 y el
  § 10.1: el archivo del mismo proyecto es el origen de las entradas conservadas cuando no se pasa
  ninguna, y una lectura fallida de él rechaza.
- **Orden del commit de carpeta** (RM-01 § 7 sigue en pie): primero los archivos nuevos — los
  adjuntos y las entradas conservadas que se llevan tienen nombres que no sobrescriben nada en un
  guardado en el sitio, así que una caída deja como mucho una entrada sin referencias — luego los
  objetos y los archivos de proceso, luego el manifiesto, luego las retiradas, después del listado
  nuevo del § 4.3. `commitWithRollback` se usa sin cambios.
- Las entradas conservadas de una carpeta son archivos regulares: un enlace simbólico bajo un
  directorio reservado se excluye y se informa, como hoy uno bajo `catalog/` (`readCatalog`).
- **El vigilante del escritorio** (`relevantProjectFile` en
  `apps/desktop/src/projectWatcher.ts`) hoy solo cuenta `catalog/<type>/*.json`, modelos,
  escenarios y el manifiesto (leído). Con este contrato `attachments/<nombre de entrada>` es
  también un archivo del proyecto, así que un `git pull` que trae un adjunto ofrece la recarga.

## 15. Agentes: CLI y MCP

El mínimo, decidido:

| | CLI | MCP |
| --- | --- | --- |
| Conservar las entradas conservadas en toda escritura | Sí — hoy (ejecutado) | Sí — hoy (ejecutado) |
| Leer los metadatos | `lila catalog show` imprime el campo hoy; gana el estado | `get_catalog_object` devuelve el campo hoy; gana `attachmentState` |
| Resumen del repositorio | `lila project show`: cantidad, bytes, faltantes, sin referencias | `get_project`: los mismos números |
| Listar y verificar | `lila catalog attachments <project.lila> [--verify] [--prune]` | — |
| Adjuntar un archivo | `lila catalog attach <project.lila> <id> --file <path> --base-revision n` | **No** (decisión del dueño 2) |
| Quitar | `lila catalog detach <project.lila> <id> --base-revision n` | **No** |
| Extraer uno | `lila catalog extract <project.lila> <id> --out <path>` | **No** |
| Copiar, con o sin adjuntos | `lila project copy <in.lila> --out <out.lila> [--without-attachments]` | **No** |
| Límites | `lila project limits <project.lila> [--attachment-bytes n] [--repository-bytes n]` | **No** |

- **El servidor MCP nunca devuelve ni acepta bytes**, y en esta versión nunca lee un archivo de una
  ruta para adjuntarlo. Una herramienta que toma cualquier ruta local y mete ese archivo en un
  archivo hecho para compartirse tiene la forma de una exfiltración: un agente dirigido por un
  texto que leyó podría sacar un archivo del disco del usuario a un repositorio. La CLI la corre
  una persona, o un agente que ya tiene una shell. Añadir `attach_document_file` más adelante es un
  cambio aditivo.
- `update_catalog_object` y `create_catalog_object` rechazan un miembro `attachment`, valga lo que
  valga (§ 4.2); sus esquemas de entrada de MCP declaran el miembro para que el rechazo se
  alcance. `delete_catalog_object` resuelve la entrada e informa `attachmentsRemoved`.
- Toda otra herramienta que escribe — `patch_scenario`, `run_simulation` con `saveRun`,
  `create_process`, `edit_process`, `annotate_element`, `import_scenario_sheet`,
  `put_process_bpmn`, renombrar y borrar procesos y escenarios, `define_attribute` — deja campos y
  entradas byte a byte, como exige RM-01 § 8 y como ya hacen hoy a través de `writeLilaFile`.
- `--dry-run` en `attach`/`detach` informa de lo que cambiaría y no escribe nada.
- **Códigos.** `LILA-ARCHIVE-LIMIT` y `LILA-NAME-CLASH` son `ProjectFormatError` y entran en
  `CODES` de `lilaFile.ts` como `E-LIMITE-ARCHIVO` y `E-NOMBRE-DUPLICADO`. `LILA-ATTACHMENT` es
  una clase de error nueva, que se traduce a `E-ADJUNTO` al lado de `CATALOG_CODES` (que tiene por
  clave `CatalogErrorCode` y se queda como está).

## 16. Seguridad

- **Nunca se ejecuta.** La app no corre, importa, renderiza como HTML ni evalúa un adjunto.
- **Lista por extensión**, comprobada al añadir un archivo y otra vez al abrirlo (§ 2.4) — en el
  escritorio **en el proceso principal**, contra la extensión del nombre de la entrada. El
  contenido nunca se olfatea; `mediaType` y `name` nunca deciden nada.
- **Vista previa: solo imágenes de mapa de bits** — `png`, `jpg`/`jpeg`, `gif`, `webp` — de hasta
  20.971.520 bytes, con un `<img>` cuyo origen es una URL de `Blob` con el tipo de la lista. Nada
  más se renderiza dentro de la app: ni visor de PDF, ni vista de texto, ni vista previa de Office.
- **SVG es opaco**: se guarda, se exporta, lo abre el sistema operativo, nunca lo dibuja la app
  (un SVG puede llevar script y referencias externas).
- **Abrir en el escritorio** usa `shell.openPath`, que entrega el archivo al programa que el
  sistema operativo asocia a su extensión. Los riesgos y las reglas que los contienen:
  - solo se abren extensiones de la lista, así que nunca se pasa nada que el sistema *ejecutaría*
    (la lista no tiene ejecutables, scripts, accesos directos ni formatos de archivo comprimido);
  - el renderer envía un id de documento y un hash, nunca un nombre ni una ruta (§ 5.2); el
    proceso principal construye la ruta él mismo: una carpeta nueva bajo el directorio temporal del
    sistema, más `safeExportName`, cuya extensión es siempre la de la entrada — así que un `name`
    como `report.pdf.exe`, o uno con un cambio de dirección a derecha-izquierda, no puede cambiar
    qué programa abre el archivo;
  - el archivo se escribe de solo lectura, después de verificar su hash, y la carpeta temporal se
    quita cuando se cierra la app;
  - los formatos de Office con macros o antiguos no están en la lista (RM-01 § 6); un `docx` o un
    `xlsx` puede llevar aun así enlaces externos y un `pdf` puede llevar script, de lo que se
    ocupa el programa que los abre — la app muestra el nombre, el tamaño y el origen (el
    repositorio) del archivo y nada más.
- **Abrir en el navegador es una descarga**: un `<a download>` sobre una URL de `Blob`, con
  `safeExportName`. La app nunca navega a un adjunto ni lo abre en una pestaña de su propio origen,
  donde un archivo HTML o SVG correría con el almacenamiento de la app. El `Blob` de una descarga
  lleva el tipo `application/octet-stream`.
- **Los nombres de archivo son datos, y un repositorio recibido puede traer cualquiera.** Nunca se
  rechazan al leer (§ 2.3); `safeExportName` es total y se aplica allí donde un nombre sale del
  repositorio. En la app un nombre se muestra como texto, sin caracteres de control ni
  bidireccionales.
- **Los nombres de entrada** son seguros por gramática, y `assertSafeEntryName` (`lila.ts`) sigue
  rechazando `..`, rutas absolutas, letras de unidad y barras invertidas en cualquier archivo.
- **La carpeta de preparación** se nombra con un hash, nunca con el id del proyecto (§ 3).
- **Las exportaciones nunca incrustan contenido de adjuntos** (§ 9.2).
- **Sin análisis.** Lila no revisa los adjuntos en busca de malware; un repositorio recibido de
  otra persona trae lo que ella haya puesto.

## 17. Evidencia de ADONIS

Páginas del manual de usuario de ADONIS 19.1 abiertas el 2026-12-07 (base
`https://docs.boc-group.com/adonis/en/docs/19.1/user_manual/`). *Documentado* significa que la
página lo dice; *inferido* es nuestra lectura; «no encontrado» significa no encontrado en las
páginas leídas.

| Capacidad | ADONIS 19.1 | Lila, y dónde difiere a propósito |
| --- | --- | --- |
| Un archivo se convierte en un objeto Document | Documentado ([condms-00000](https://docs.boc-group.com/adonis/en/docs/19.1/user_manual/condms-00000/)): arrastrar un archivo al Object Catalogue crea un Document cuyo atributo «Referenced document» lo guarda; a un Document existente se le pone con «Attach file» | El mismo modelo: los bytes son de un objeto `document`. Con el selector, no arrastrando, en el escritorio (§ 5.2) |
| Un archivo por Document | Documentado (condms-00000): un «Referenced document», que se sustituye con «Attach file» y se quita con «Remove attachment». Varios archivos en un objeto: no encontrado | Igual: un adjunto por documento (§ 1) |
| Archivos en otros objetos | No encontrado: una Task abre un documento a través de una relación con un objeto Document (condms-00000; relaciones en [adinf-00000](https://docs.boc-group.com/adonis/en/docs/19.1/user_manual/adinf-00000/)) | Igual (decisión 2 del orquestador) |
| Tipos y tamaño | Documentado (condms-00000): por defecto `doc, docx, ppt, pptx, xls, xlsx, csv, txt, pdf, rtf, png, jpg, gif, jpeg, bmp, zip, rar, 7z, axr, xml, bpmn`, hasta 50 MB, ambos configurables por el administrador | **Difiere:** una lista más corta, sin Office heredado ni archivos comprimidos, fija por versión de la app; 20 MB por defecto, configurable por repositorio (§ 2.4, § 2.5) |
| Borrar | Documentado (condms-00000): borrar el Document borra el archivo de la base de datos; «Remove attachment» borra el archivo y conserva el objeto | La misma intención; los bytes salen en el siguiente guardado, y un deshacer se respeta hasta cerrar el repositorio (§ 4.3) |
| Abrir y descargar | Documentado (condms-00000): el archivo se abre desde el menú del objeto o se descarga desde las propiedades. Una vista previa dentro de la aplicación: no encontrada | Igual; más una vista previa en la app solo de imágenes ráster (§ 16) |
| Enlace a un sistema documental externo | No encontrado en las páginas leídas | El campo `url` que ya existe; sin integración (§ 18) |
| Búsqueda de texto dentro de los documentos | Documentado ([searc-000000](https://docs.boc-group.com/adonis/en/docs/19.1/user_manual/searc-000000/)): la búsqueda cubre el contenido de los documentos de la base de datos | **Fuera de alcance** (§ 18) |
| Versiones y liberación de documentos | Documentado ([rwf-000000](https://docs.boc-group.com/adonis/en/docs/19.1/user_manual/rwf-000000/)): un flujo de liberación de documentos, solo en la Enterprise Edition y según licencia. La página se leyó en parte; los detalles de las versiones salen de un resumen de su segunda mitad | **Fuera de alcance**; `code`, `version` y `status` siguen reservados (RM-01 § 2.5) |
| En copias de seguridad y migración | Documentado (condms-00000): los documentos se exportan con el repositorio | Igual: el `.lila` y la carpeta llevan los bytes (§ 9.1) |
| En informes y publicación | Informes PDF/RTF: no se mencionan los documentos. La publicación HTML abre un documento referenciado a través de una URL base configurada y un inicio de sesión ([pubwc-000000](https://docs.boc-group.com/adonis/en/docs/19.1/user_manual/pubwc-000000/)); que enlaza en vez de incrustar es inferido | El documento de proceso nombra el documento y ni enlaza ni incrusta (§ 9.2) |
| Archivos traducidos | Documentado (condms-00000): un archivo por idioma | **Fuera de alcance** |

## 18. Fuera de alcance

- Documentos versionados y control documental: historial de archivos, `code`, `version`, `status`,
  liberación y vigencia (reservados; fase de gobierno).
- Búsqueda dentro de los adjuntos, y cualquier índice de su contenido.
- Vista previa de PDF, Office, texto o SVG; cualquier visor que no sea `<img>` para imágenes de
  mapa de bits.
- Adjuntos en algo que no sea un objeto `document`: otros tipos de catálogo, procesos, elementos
  BPMN, mapas, escenarios, corridas.
- Varios archivos en un documento; un archivo por idioma.
- Almacenamiento externo: enlaces o sincronización con discos en la nube o sistemas documentales,
  más allá del campo `url`.
- Análisis de malware, inspección de contenido, detección del tipo por contenido.
- Editar un adjunto en el sitio, renombrarlo, o registrar quién lo añadió y cuándo.
- Arrastrar y soltar archivos sobre la ventana del escritorio.
- Adjuntar desde el servidor MCP (decisión del dueño 2).
- Llevar a una copia los demás archivos ajenos de una carpeta (un `README.md`, `.git/`) (§ 9.1).
- Todo lo que la decisión 4 del orquestador excluye del plan entero: multiusuario, cuentas,
  permisos, portal, servidor, comentarios, flujo de liberación. Nada de aquí los bloquea: las
  entradas son inmutables y direccionadas por contenido, que es lo que quiere un almacén de
  servidor.
- Un lector de archivo que tome el archivo por trozos (lo que levantaría la cota de 2 GiB del
  § 10.1), un escritor de ZIP que copie las entradas intactas sin recodificar, la lectura perezosa
  de un archivo en el navegador, y sustituir el espejo de `localStorage` (§ 20): diseños para
  cuando falle un presupuesto medido o se quiera un repositorio mayor.

## 19. Decisiones que necesita el dueño

Cada una tiene un valor recomendado; el contrato está escrito con él.

1. **Techo de `limits`.** RM-01 permite hasta 4.294.967.295 bytes por miembro. La evidencia
   (§ 10.1): un archivo de 2.147.483.648 bytes o más no lo pueden leer el motor, la CLI, el
   servidor MCP ni el escritorio — Node rechaza el archivo — y hoy un guardado sobre uno así lo
   destruye; un archivo de más de 4 GiB o de 65.535 entradas se escribe ilegible. Así que el
   `.lila` entero debe quedar por debajo de 2 GiB, con adjuntos, modelos, corridas y demás
   entradas conservadas juntos. **Recomendado: 1 GiB (1.073.741.824) para cada miembro**, que deja
   un gibibyte para todo lo que no es un adjunto. Los valores por defecto (20 MB, 200 MB) no
   cambian. Repositorios mayores necesitan un lector que no existe (§ 20, L).
2. **¿Puede un agente adjuntar archivos por MCP?** **Recomendado: no** en esta versión; la CLI sí
   (§ 15).
3. **Archivos vacíos.** **Recomendado: se rechazan** (`empty`). Un archivo de cero bytes es casi
   siempre una descarga fallida o un marcador de la nube.
4. **¿Debe el documento del proceso (Word/HTML) listar los nombres de los archivos adjuntos?**
   **Recomendado: no** por ahora: el documento sigue siendo byte a byte lo que es, y una lista de
   nombres de archivo que el lector no puede abrir sirve de poco. Se puede añadir después como un
   cambio propio.
5. **Condición para publicar.** **Recomendado: no se publica ninguna versión que lea la versión 3
   antes de que toda entrada conservada sobreviva a todo camino de guardado** (§ 9.1; entregas 1–4
   del § 21) — los adjuntos, los mapas de RM-02 y toda otra entrada conservada por igual, se
   puedan o no añadir adjuntos en esa versión.
6. **Dejar fuera los adjuntos** es un comando aparte, «Guardar una copia sin archivos adjuntos…»,
   no una casilla de «Guardar como» (§ 9.3). **Recomendado: sí**, después de todo lo demás.

Las cuatro decisiones de RM-01 § 10 siguen como están.

## 20. Promesas que el código actual no puede cumplir

Lo que este contrato exige y necesita un mecanismo que hoy no existe. Los tamaños son S (horas),
M (uno o dos días), L (varios días), para un autor con pruebas.

**Las entradas conservadas sobreviven a todo camino de guardado** (el requisito previo; § 9.1,
§ 10.1, § 11):

| Requisito | Mecanismo que falta | Tamaño |
| --- | --- | --- |
| Un archivo en sus límites o por encima se rechaza, al escribir y al leer | La guarda en `encodeLila` y en los lectores; `LILA-ARCHIVE-LIMIT` en `CODES` y en los textos de la app web | S |
| Un guardado sobre un archivo que no se puede leer se rechaza | `existingProject` distingue «no hay archivo» de cualquier otro fallo | S |
| `writeLilaFile` sobre el archivo del mismo proyecto nunca pierde sus entradas conservadas | Un cambio en `writeLilaFileLocked` | S |
| Las entradas conservadas de una carpeta se conocen y se pueden leer | `listKeptEntries`, `readKeptEntry` | S–M |
| Una copia a una carpeta escribe toda entrada conservada; una copia desde una carpeta las lleva | `writeProjectFolder` recibe las entradas conservadas y su fuente de bytes; el camino carpeta → `.lila` construye `LilaPreserved` desde la carpeta | M |
| Una copia escribe todo objeto y mapa sin cambios con sus bytes originales, en todo camino de copia (§ 9.1) | El lector de carpetas conserva los bytes de los que se leyó cada objeto cargado (y, con RM-02, cada mapa), como `LilaPreserved.objects`; el escritor de carpetas y los caminos entre contenedores los usan; el almacén del navegador guarda `objects` | S–M |
| Las entradas conservadas de una carpeta son lo que el lector no cargó, nunca basura | `listKeptEntries` excluye los mapas cargados (RM-02) y la basura bajo todo directorio | S |
| Una copia a una carpeta nunca pierde un nombre por mayúsculas o por la forma Unicode | `folderNameClash` antes de escribir nada; `LILA-NAME-CLASH` en `CODES` y en los textos de la app web | S |
| El escritorio sigue teniendo las entradas conservadas tras reiniciar y tras restaurar una copia de recuperación | `recovery-source.json`; volver a autorizar y a leer el origen; tratar un Guardar a él como en el sitio; el proceso principal recuerda el contenedor de origen por proyecto | M |
| El navegador las sigue teniendo tras recargar | Un almacén en IndexedDB de `LilaPreserved`, `slugs` y `models` incluidos — **no existe código de IndexedDB** — detrás de una interfaz para que las pruebas no necesiten una dependencia nueva; la confirmación cuando faltan | M–L |

**Adjuntos:**

| Requisito | Mecanismo que falta | Tamaño |
| --- | --- | --- |
| El renderer sabe qué entradas de adjunto están presentes (§ 5.2) | `attachments` en la respuesta de `lila:readProject`/`lila:openRecent` | S |
| Un guardado en el sitio quita solo lo que permite el § 4.3 | `settleAttachments`, la lectura de los archivos de catálogo no cargados, el listado nuevo dentro del commit de carpeta | M |
| Añadir un archivo en el escritorio (§ 5.2) | Una carpeta de preparación en `userData` con su índice de preparación con clave (id de documento, `sha256`), `lila:stageAttachment`, sus mitades de preload y de `DesktopStore`, la limpieza al cerrar y al arrancar | M |
| Abrir, exportar uno y previsualizar en el escritorio | `lila:openAttachment`, `lila:exportAttachment`, `lila:readAttachment`, con la búsqueda del § 5.2 en el proceso principal (`dir: null` saltándose `requireAuthorizedDir`); el primer uso de `shell.openPath`; una carpeta temporal que se quita al cerrar | M |
| `lila:writeProject` informa de lo que le falta a una copia | Su resultado pasa de nada a un informe; `DesktopStore.saveProject` y quienes lo llaman | S |
| `create`/`update_catalog_object` rechazan `attachment` por MCP | Los esquemas de entrada de MCP declaran el miembro (hoy lo quitan) | S |
| El visor no infla los adjuntos (§ 9.2) | La opción `attachments: 'skip'` de `decodeLilaArchive` (`unzipSync` de fflate acepta un filtro) | S |
| Deshacer después de un guardado que quitó una entrada (§ 4.3) | El almacén de bytes de la sesión conserva las entradas quitadas hasta el cierre: una copia a preparación antes de quitar y un registro del índice de preparación por id de documento (escritorio), el mapa en memoria (navegador) | S, dentro de las filas de arriba |
| Los cambios externos en `attachments/` ofrecen la recarga | `relevantProjectFile` | S |
| «Guardar una copia sin archivos adjuntos…» (§ 9.3) | Una escritura que no pasa a ser el repositorio abierto: una opción `copy` de `lila:writeProject` (el renderer no puede construir la copia: en el escritorio no tiene las entradas conservadas), y un comando | S–M |
| Una pantalla para cambiar `limits` | Una superficie de ajustes del repositorio, que no existe | M; no se exige |

**Fuera de este contrato:**

| Requisito | Mecanismo que falta | Tamaño |
| --- | --- | --- |
| Un `.lila` de 2 GiB o más | Un lector de archivo que tome el archivo por trozos, y su equivalente en el navegador | L |
| RM-01 § 9.3: 400 MB de memoria del renderer con el repositorio abierto, en el navegador — en riesgo por lectura del código, no medido (§ 5.3) | Si la medida falla: lectura perezosa del archivo (conservar el `File`, leer entradas por trozos) y un escritor que reutilice las entradas intactas | L |
| RM-01 § 9.3: Guardar en 3 s / 5 s con 200 MB de adjuntos | Nada, si la medida en el hardware de referencia se cumple; si no, el mismo escritor | Desconocido hasta medir |

No hace falta ninguna dependencia nueva en tiempo de ejecución: SHA-256 es `crypto.subtle`
(navegador y Node) o `crypto` de Node, y el ZIP sigue siendo fflate.

## 21. Entregas sugeridas (no normativo)

Archivos calientes, donde dos entregas no deben correr en paralelo: `apps/web/src/App.tsx`,
`apps/web/src/PropertiesPanel.tsx`, `apps/web/src/strings.en.ts`, `apps/web/src/strings.es.ts`,
`apps/web/src/app.css`.

Las entregas 1–4 son el requisito previo — **las entradas conservadas sobreviven a todo camino de
guardado** — al que la decisión del dueño 5 condiciona una publicación y del que depende RM-02. No
necesitan código de adjuntos.

| # | Entrega | Tamaño | Dónde | Notas |
| --- | --- | --- | --- | --- |
| 1 | Seguridad del archivo: los límites del § 10.1 al escribir y al leer, `existingProject` rechazando, `writeLilaFile` sobre el mismo proyecto conservando sus entradas | S–M | Solo motor | En paralelo a la serie web. Caliente: `strings.*` por un mensaje |
| 2 | Copias de carpeta: `listKeptEntries` (lo que el lector no cargó, sin basura), `readKeptEntry`, el escritor llevando las entradas conservadas colocadas como las coloca `placeKept`, los bytes originales de todo objeto (y mapa) sin cambios en todo camino de copia, `folderNameClash` y `LILA-NAME-CLASH`, todas las direcciones de «Guardar como» en el motor | M | Solo motor | Tras la 1. En paralelo a la serie web. La aceptación incluye: un objeto formateado a mano y sin cambios conserva sus bytes en los cuatro caminos de copia de «Guardar como» (el navegador tras recargar es de la 4, la copia de recuperación restaurada de la 3, `lila project copy` de la 7); un archivo con `maps/map-a.json` y `maps/Map-A.json` copiado a una carpeta se rechaza nombrando los dos, sin escribir nada, en Linux igual que en macOS |
| 3 | Escritorio: el proceso principal recuerda el contenedor de origen, pasa las entradas conservadas en toda copia, `recovery-source.json` y su restauración | M | **Necesita escritorio**: `main.ts`, `keptEntries.ts`, `recovery.ts`, `DesktopStore.ts` | Tras la 2. Caliente: `App.tsx` (`restaurarCopia`), `strings.*` |
| 4 | Navegador: el almacén en IndexedDB de `LilaPreserved`, Guardar tras recargar, la confirmación cuando faltan entradas | M–L | `apps/web/src/store/`, `project.ts` | Tras la 1. En paralelo a 2–3. Caliente: `strings.*` |
| 5 | El modelo de adjuntos: gramática, validación V1–V8, `attachmentIndex`, `limitsOf` y el techo de 1 GiB, `safeExportName`, `attachments: 'skip'` | M | Solo motor | En paralelo a la serie web. Ningún archivo caliente |
| 6 | Operaciones: `attachFile`, `detachFile`, `settleAttachments` con el listado nuevo de la carpeta, `pruneAttachments`, `verifyAttachment`; `attachment` rechazado en crear/actualizar | M | Solo motor | Tras la 2 y la 5 |
| 7 | CLI y MCP: `catalog attach|detach|extract|attachments`, `project copy`, `project limits`, los resúmenes, `attachmentsRemoved`, los esquemas de MCP; `docs/CLI.md`, `docs/MCP.md` | M | Motor y `packages/mcp` | Tras la 6 |
| 8 | Adjuntos en el escritorio: carpeta de preparación, los cuatro canales, `attachments` en `readProject`, el informe de escritura, la regla del vigilante | L | **Necesita escritorio**: `bridge.ts`, `main.ts`, `preload.cts`, `DesktopStore.ts`, `projectWatcher.ts` | Tras la 3 y la 6. Caliente: `strings.*` |
| 9 | Adjuntos en el navegador: preparación en el almacén de bytes, descarga de un archivo | S–M | `apps/web/src/store/` | Tras la 4 y la 6 |
| 10 | La ficha del documento: añadir, sustituir, quitar, abrir, exportar, estados, la vista previa de imagen | M | `CatalogPanel.tsx`, `catalogo.ts` | Tras la 8 y la 9. Caliente: `App.tsx`, `strings.*`, `app.css` |
| 11 | Una marca en los documentos que tienen archivo, en los selectores | S | `SelectorCatalogo.tsx` | Caliente: `PropertiesPanel.tsx`, `app.css`. Opcional |
| 12 | El visor se salta los adjuntos | S | `Visor.tsx` | Tras la 5. Independiente |
| 13 | «Guardar una copia sin archivos adjuntos…», «Quitar los adjuntos sin referencias» | S–M | **Necesita escritorio** para la copia | Caliente: `App.tsx`, `strings.*` |
| 14 | Medir el § 10.2, la memoria del navegador y el tamaño que puede leer una pestaña, en el hardware de referencia A y B, en la app | S | — | Cierra la aceptación de rendimiento; puede abrir los mecanismos del § 20 |

Los adjuntos pasan a ser utilizables con la entrega 10.

## 22. Ediciones propuestas a los documentos compartidos

Las aplica el orquestador, no este cambio. El texto exacto está en el pull request; en resumen:

- **RM-01 § 1.2:** el techo de cada miembro de `limits` es 1.073.741.824, y «la app lo cambia desde
  los ajustes del repositorio» pasa a ser «a mano o con la CLI».
- **RM-01 § 1.4:** las entradas conservadas sobreviven a todo camino de guardado, por la regla del
  § 9.1 de aquí.
- **RM-01 § 5.1** (la fila «Bytes de adjuntos») y **§ 5.3** (Archivo, Navegador): hoy un archivo
  se lee y se escribe entero, y el navegador mantiene su espejo de `localStorage` y añade un
  almacén de bytes; la inflación bajo demanda, el commit de conjuntos de cambios y la copia de
  trabajo en IndexedDB quedan como diseño de reserva.
- **RM-01 § 6:** sigue en pie, con punteros aquí; Metadatos (estado `invalid`, no «falta»),
  Integridad (sin línea de `problems` por una diferencia de hash; una copia nunca se rechaza),
  Antes de Guardar (la copia preparada sigue hasta que se cierra el repositorio), «Inmutable y
  compartido» (la regla del § 4.3), Tipos (un archivo vacío se rechaza).
- **RM-01 § 7:** la copia de recuperación anota su origen (`recovery-source.json`); Navegador y
  Recuperación en el navegador describen el espejo más el almacén de bytes.
- **RM-01 § 8:** `E-LIMITE-ARCHIVO` y `E-NOMBRE-DUPLICADO` se suman a los códigos nuevos;
  `E-ADJUNTO` tiene motivos.
- **RM-01 § 9.3:** no cambia ningún número. El presupuesto de memoria sigue en pie; el riesgo del
  navegador queda anotado para el ticket que cierre la aceptación de rendimiento.
- **`PROJECT_FORMAT.md`:** «Attachments are not part of this version» y el sitio de `attachments/`
  entre los nombres reservados, cuando el código exista — nunca antes; y la frase sobre qué lleva
  «Guardar como», que hoy está incompleta.
- **`DECISIONS.md`:** ADR-036.

## Dónde estará el código

Aún sin construir. `packages/engine/src/project/attachments.ts` (el modelo, el índice, las
operaciones; apto para el navegador), `packages/engine/src/project/lila.ts` (los límites, la opción
`skip`), `packages/engine/src/project-fs/attachments.ts`, `projectIO.ts` y `lilaFile.ts` (la mitad
de disco), `packages/engine/src/cli-catalog.ts` (los comandos), `apps/desktop/src/bridge.ts`,
`main.ts`, `keptEntries.ts`, `recovery.ts` y `projectWatcher.ts` (los canales, la carpeta de
preparación, el origen de una copia de recuperación, el vigilante), `apps/web/src/store/` y
`project.ts` (el almacén de bytes), `apps/web/src/CatalogPanel.tsx` (la ficha). El `core/` del motor
queda libre de código de adjuntos.
