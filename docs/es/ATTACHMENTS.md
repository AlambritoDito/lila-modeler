# Adjuntos (RM-04): los bytes de un archivo dentro de un repositorio

> Leer en: [English](../ATTACHMENTS.md).

**Estado:** aceptado el 2026-12-08 (ADR-036; propuesto el 2026-12-07), con una enmienda propuesta el
2026-12-22 (ADR-038: archivos hostiles, nombres que una carpeta no puede tener, la marca de archivo
descargado, el lado de la escritura); el contrato del trabajo de adjuntos del plan organizacional.
**Lo construido son las entregas 1–4 del § 21 — las entradas conservadas sobreviven a todo camino de
guardado — y nada de los adjuntos mismos**: una frase describe el código solo cuando dice «hoy».
Convierte los § 1.2, § 1.5, § 5 y § 6 de [el contrato del repositorio](REPOSITORY_CONTRACT.md)
(RM-01) en algo que se puede construir sobre el código tal como está, donde el lote A1 no construyó
el diseño de almacenamiento de RM-01 (ni almacén de conjuntos de cambios ni copia de trabajo en
IndexedDB). El § 22 dice qué frases de RM-01 siguen en pie y cuáles cambian. Los contratos hermanos
son mapas (RM-02, ADR-034, `docs/MAPS_FORMAT.md`) y tipos de catálogo (RM-03, ADR-035,
`docs/CATALOG_TYPES.md`); este es dueño de la mecánica de los bytes de archivo y de nada de lo suyo.

También es dueño de un mecanismo más ancho que los adjuntos: **toda entrada conservada sobrevive a
todo camino de guardado** (§ 9.1). Un adjunto es una entrada conservada, y también lo son un mapa
de RM-02, una entrada que esta versión no entiende, un objeto roto y un escenario o una corrida
ilegibles. La regla se escribe aquí una vez, para todas, y está construida (#814–#819).

**Debe**, **no debe** y **puede** son normativos. «La app» es la app web y la de escritorio por
igual; «el motor» es `@lila-modeler/engine` (y, a través de él, la CLI y el servidor MCP). «Hoy» es
`origin/lote/a1-v2` en a7b01976: 2.0.0-alpha.8 más lo que se mezcló después, incluido el lector de
archivos de #845. «1.0.x» es 1.0.0, 1.0.1 y 1.0.2; la última tiene etiqueta pero su release es un
borrador. **Ninguna alpha de 2.0.0 está publicada**, ni en GitHub ni en npm. Lo marcado
**(ejecutado)** se comprobó corriendo el motor compilado de la versión que se nombra — la de «hoy»
cuando no se nombra ninguna — sobre archivos y carpetas hechos a mano; lo marcado **(leído)** sale de
leer el código que se nombra al lado.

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
| `file` | texto | sí | La ruta de la entrada: un nombre de entrada del § 2.2 cuyo hash es `sha256`. Al añadir un archivo se deriva de `sha256` y `name`; al leer, su extensión no tiene que ser la de `name` (§ 2.6, V1). |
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
- **Inmutable.** Una entrada cuyos bytes corresponden a su nombre nunca se reescribe; un archivo
  distinto es una entrada distinta. Una entrada cuyos bytes no corresponden a su nombre está dañada,
  y añadir otra vez el archivo correcto los sustituye (§ 6.1).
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
     principio y al final; **cuando la entrada no tiene extensión, sustituir por `_` cada `.` que
     quede en la raíz**, para que el nombre no pueda aportar una;
  5. si la raíz hasta su primer `.`, sin los espacios anteriores a ese punto y comparada sin
     mayúsculas, es un nombre de dispositivo reservado (`con`, `prn`, `aux`, `nul`, `conin$`,
     `conout$`, `com` o `lpt` seguido de `1`–`9`, `¹`, `²` o `³`), anteponer `_` a la raíz;
  6. cortar la raíz a 150 unidades UTF-16, y luego más hasta que el resultado entero del paso 8 mida
     como mucho 200 bytes en UTF-8, sin partir nunca un par sustituto; volver a quitar espacios y
     puntos finales (150 unidades pueden ser 450 bytes, y la mayoría de los sistemas de archivos
     paran en 255);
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
  | `report.pdf.exe` | `pdf` | `report.pdf.exe.pdf` |
  | `invoice.pdf.exe` | ninguna | `invoice_pdf_exe` |
  | 150 × `€`, `.pdf` | `pdf` | 65 × `€`, `.pdf` (199 bytes) |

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
    {
      "id": "process-4k9w2m7q1z8c",
      "slug": "front-desk",
      "name": "Front desk",
      "model": {
        "id": "Process_FrontDesk",
        "name": "model.bpmn",
        "revision": 2
      },
      "scenarioRevisions": {}
    }
  ],
  "limits": {
    "attachmentBytes": 52428800,
    "repositoryBytes": 524288000
  },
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
  2 GiB o más no se puede leer en absoluto (§ 10.1; decisión 1 del § 19). Hoy
  `checkLimits` (`packages/engine/src/project/lila.ts`) acepta hasta 4.294.967.295 (ejecutado: un
  miembro inválido se informa en `problems`, se conserva y se vuelve a escribir); lo cambia #932.
- Hoy no hay pantalla para cambiar `limits`, y este contrato no exige ninguna: el miembro se edita
  a mano o con la CLI (§ 15). Una pantalla de ajustes es una entrega posterior y opcional (§ 21).

### 2.6 Validación y diagnósticos

Leer nunca rechaza un repositorio por un adjunto. Cada regla tiene un resultado estable:

| # | Situación | Resultado | Dónde se ve |
| --- | --- | --- | --- |
| V1 | `attachment` no es un objeto, falta un miembro o es de otro tipo, `sha256` o `size` fuera de la gramática, o `file` no es un nombre de entrada del § 2.2 cuyo hash es `sha256`. Nada de `name` forma parte de esta regla, tampoco su extensión: sobre una entrada `.pdf`, `report.pdf.exe` es válido y se abre como `.pdf` (§ 2.3). | El documento **se carga**; el estado de su adjunto es `invalid`; el campo se conserva como esté escrito. `problems`: `catalog/document/<id>.json` — `"attachment" is not valid: <why>. The document is loaded without a usable attachment; the field is kept as is.` | `problems` (el informe de apertura de la app, `get_project`), la ficha del documento |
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
con los miembros en el orden del § 2.1. `<derived path>` es lo que escribiría el alta del archivo, a
partir de `sha256` y `name`.

Las líneas de `problems` no tienen severidad: son la lista informativa que todo lector ya devuelve
(`ProjectProblem` en `packages/engine/src/project/types.ts`). No se añade ningún código de lint:
`lintCatalog` (`catalog-lint.ts`) conserva sus dos avisos. **Hoy** no existe nada de V1–V6: el campo
se conserva valga lo que valga — incluso `"attachment": 42` o un `file` de `../../etc/passwd` cargan
sin problema — y todo nombre bajo `attachments/` se conserva sin informe (ejecutado).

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
| `missing` | Abrir, exportar, previsualizar o extraer en estado `missing` (V2). En una carpeta, también cuando la entrada, o una carpeta del camino hasta ella, es un enlace simbólico (§ 5.2). |
| `hash-mismatch` | Abrir, exportar, previsualizar o extraer en estado `damaged` (V3), o cuando los bytes leídos no son los que nombra `sha256` (V4). |
| `not-openable` | Abrir o previsualizar una extensión fuera de la lista (V8). |
| `not-marked` | Solo abrir: la copia temporal no se pudo marcar como descargada (§ 16). El texto le dice al usuario que use «Guardar una copia». |

Un archivo que no se puede escribir o leer tiene sus propios códigos (§ 10.1): `LILA-ARCHIVE-LIMIT`
y `LILA-ARCHIVE-DAMAGED`, `ProjectFormatError` como los demás códigos de contenedor, mostrados como
`E-LIMITE-ARCHIVO` y `E-ARCHIVO-DANADO`. Una copia a una carpeta cuyos nombres de entrada chocarían
en un sistema de archivos que no distingue mayúsculas tiene otro (§ 9.1): `LILA-NAME-CLASH`,
mostrado como `E-NOMBRE-DUPLICADO`. `LILA-NO-OBJECT`, `LILA-REVISION`, `LILA-CATALOG` y sus códigos
públicos conservan su significado para la mitad de objeto de una operación (`catalog-ops.ts`).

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
    objeto creado con `Object.create(null)` como ya lo es `newExtras` en `lila.ts`. **Hoy uno no lo
    es**: `readZip` (`packages/engine/src/project/zip.ts`) reúne las entradas en un objeto plano, así
    que una entrada llamada exactamente `__proto__` se pierde al leer y en el siguiente guardado, en
    silencio; `constructor`, `toString` y `attachments/__proto__` sobreviven (ejecutado). Nunca puede
    ser una entrada de adjunto, pero es una entrada conservada (§ 9.1); el § 20 anota el arreglo.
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
  (`control.evidenceRefs`, RM-03; un riesgo no tiene), la de un registro de calidad
  ([RM-10](QUALITY_RECORDS.md) § 6) y los nodos de mapa (RM-02) llevan un id de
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
| `create_catalog_object` o `update_catalog_object` con un miembro `attachment` en la petición | **Siempre se rechaza**, valga lo que valga: un objeto, `null`, o el campo guardado devuelto sin cambios. Solo `attach` y `detach` cambian el campo (§ 15). Un agente que edita lo que devolvió `get_catalog_object` deja fuera `attachment`. Vale lo mismo para una fila de `applyCatalogBatch` o `applyCatalogEdits`: se rechaza esa fila y no se aplica nada de ella. Hoy las funciones del motor ignoran el miembro en silencio (ejecutado, también con `null`), y el servidor MCP lo rechaza antes de que el motor lo vea, con un mensaje sobre el esquema: `Unrecognized key: "attachment"` (ejecutado; los esquemas de entrada son estrictos). Así que los esquemas de MCP deben declarar el miembro para que se alcance el texto del motor. | `LILA-CATALOG`, `unknown-field`, con su propio texto: `"attachment" is set with attach and removed with detach; leave it out.` |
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
  paso 3: una entrada sin referencias se informa y no hace daño, un archivo perdido sí. Un archivo
  AppleDouble de macOS (`._<nombre>.json`, reconocido por sus primeros bytes) es binario y está lleno
  de caracteres NUL, que impedirían toda retirada mientras siga ahí: sus NUL se ignoran y un hash
  escrito en él sigue contando.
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
  - **Donde un guardado puede ser en el sitio**, lo hace ese guardado (la opción `prune` de los
    escritores, § 14). Hasta entonces no cambia nada, y una copia hecha antes sigue llevando las
    entradas.
  - **Donde ningún guardado puede ser en el sitio** (un navegador sin la File System Access API, o un
    proyecto que no tiene archivo recordado), las entradas salen de las entradas conservadas del
    repositorio abierto cuando el usuario confirma, así que la siguiente descarga o el siguiente
    «Guardar como» no las lleva; la confirmación lo dice. Sus bytes siguen en el almacén de bytes de
    la sesión (§ 5), y una entrada a la que el documento vuelve a referirse — se deshizo una retirada,
    se adjuntó otra vez el mismo archivo — vuelve a las entradas conservadas antes del siguiente
    guardado.
  - Una copia por sí misma nunca quita nada (§ 9.1), con `prune` o sin él.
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
- **Un lector que nunca va a escribir** (el visor del celular, § 9.2) puede saltarse los bytes:
  `decodeLilaArchive(bytes, { attachments: 'skip' })`. No infla ni copia las entradas que cumplen el
  § 2.2; `LilaPreserved.skipped` las lista, `{ file, size }[]`, con los tamaños que declara el
  directorio del ZIP, y `entries` no tiene ninguna de ellas. Toda otra entrada se lee como siempre.
  - Todo rechazo del § 10.1 que sale del directorio se aplica como en una lectura completa. Lo que
    necesita el contenido — que una entrada comprimida infle a su tamaño declarado — no se comprueba
    en una entrada saltada.
  - Un resultado con `skipped` **no debe** escribirse: `encodeLila`, `writeLilaFile` y
    `keptFromPreserved` lanzan cuando reciben uno. `skipped` no existe en una lectura completa.

### 5.2 Escritorio

El proceso principal tiene los bytes; el renderer nunca, salvo una imagen de mapa de bits que
previsualiza.

| Momento | Dónde están los bytes | Mecanismo |
| --- | --- | --- |
| El repositorio es un `.lila`, abierto | En el archivo, y en la memoria del proceso principal (el registro de orígenes de `apps/desktop/src/keptEntries.ts`, por id de proyecto) | Existe hoy (#690, #817) |
| El repositorio es una carpeta, abierta | En disco, en la carpeta; se listan al abrir y se leen cuando una escritura a otro contenedor los necesita | Existe hoy: el lector lista las entradas conservadas del § 9.1 (#816) y el registro guarda la lista (#817) |
| Tras reiniciar, o al restaurar `recovery.lila` | En el contenedor de origen, que se vuelve a encontrar con `recovery-source.json` (§ 11) | Existe hoy (#817) |
| Adjunto añadido, sin guardar | Copiado a `userData/attachments/<sha256 del id de proyecto>/<nombre de entrada>` al añadirlo, por el proceso principal, desde la ruta que devolvió el diálogo nativo; el **índice de preparación** `index.json` de allí lo registra (abajo) | **Nuevo** (#938): carpeta de preparación y canal |
| Guardado | Escrito en el contenedor; la copia preparada y sus registros del índice siguen hasta que se cierra el repositorio | **Nuevo** (#948) |
| Quitado por un guardado | Copiado a la carpeta de preparación antes de salir del contenedor, salvo que ya haya preparada una copia cuyos bytes corresponden a ese nombre, y registrado en el índice de preparación con cada id de documento que se refería a él en la base (para el deshacer del § 4.3) | **Nuevo** (#948) |
| Abierto o exportado | Verificado y luego escrito en un archivo temporal (abrir) o en la ruta elegida (exportar) por el proceso principal, y marcado como descargado (§ 16) | Canales **nuevos** (#939) |
| Repositorio cerrado, o app cerrada sin nada que recuperar | Se borra la carpeta de preparación de ese repositorio | **Nuevo** (#938) |
| Arranque | Se borran todas las carpetas de preparación salvo las de los proyectos que nombran `recovery-source.json` y los registros de las copias guardadas aparte (§ 11) | **Nuevo** (#938, #948) |

**La base** del § 4.3 también es nueva (#948): hoy el registro tiene la ruta y las entradas
conservadas del origen, no su documento. Cada origen guarda el documento que se leyó de él por
última vez, o el que escribió en él el último guardado que terminó bien; tras una restauración (§
11) es el documento leído del origen, nunca la copia de recuperación.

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
| `lila:stageAttachment` | Muestra el diálogo nativo de abrir filtrado por la lista, comprueba los § 2.3 y § 2.4 y el límite de tamaño del § 2.5, calcula el hash mientras copia a la carpeta de preparación, devuelve los metadatos de `attachment` o `null` (cancelado). Los bytes nunca cruzan IPC. |
| `lila:openAttachment` | Encuentra la entrada y su nombre con la búsqueda de abajo, la verifica (§ 8), la escribe en una carpeta temporal con `safeExportName` y la abre con el sistema operativo (§ 16). |
| `lila:exportAttachment` | Muestra el diálogo de guardar con `safeExportName`, verifica y escribe los bytes, nunca sobre el repositorio abierto (§ 9.3), y marca el archivo como descargado (§ 16). |
| `lila:readAttachment` | Devuelve los bytes verificados de una entrada `png`, `jpg`/`jpeg`, `gif` o `webp` para la vista previa; cualquier otra extensión se rechaza (`not-openable`), y también una entrada de más de 20.971.520 bytes (`too-large`), diga lo que diga `attachmentBytes`. Es la «lectura explícita de un adjunto» que RM-01 § 9.3 exime del techo de 8 MB de IPC. |

**El archivo de origen se abre una vez.** `lila:stageAttachment` lo abre sin quedarse bloqueado en
un FIFO, toma el tipo y el tamaño de ese descriptor y copia desde él, aplicando `attachmentBytes` a
los bytes que de verdad se copian: un archivo que no es regular, o que ya no está, es `unreadable`;
uno que crece por encima del límite mientras se copia es `too-large`; ninguno deja una copia
parcial. Un enlace simbólico que elige el usuario se sigue: lo que se guarda es un archivo regular.

**La petición lleva el id del documento** al que va el archivo; el proceso principal lo comprueba
contra su gramática y escribe con él el registro del índice. El flujo de «documento nuevo» elige el
id antes de llamar. El límite de tamaño es el `attachmentBytes` del contenedor abierto tal como se
leyó o escribió por última vez, o el valor por defecto cuando `dir` es `null`; el total del
repositorio lo comprueba el renderer con `attachFile`, y un archivo preparado que entonces se rechaza
queda sin usar hasta que se borra la carpeta.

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
   entrada en la carpeta de preparación o el almacén de bytes de la sesión cuando la tienen con
   bytes que corresponden al nombre, y si no en el contenedor; cuando el contenedor no la tiene, se
   usan los preparados tal como están, y los rechaza el § 8. Cuando el sitio que respondió nombra la
   entrada pero ninguno de ellos tiene sus bytes, la operación se rechaza con el motivo `missing`.
   Se verifican de todos modos (§ 8). Un documento cuyo adjunto se sustituyó en la sesión por los
   mismos bytes con otro nombre conserva el `name` del contenedor para estos canales hasta que se
   guarda.

   Como la búsqueda pide un campo que nombre una entrada del § 2.2 con ese hash, estos canales
   responden `missing`, no `invalid`, a un documento en estado `invalid`: la ficha conoce el estado
   (§ 2.6) y no ofrece el botón. **Los enlaces simbólicos nunca se siguen**:
   `catalog/document/<id>.json`, la entrada y las carpetas del camino hasta ellos se abren con las
   comprobaciones de `readKeptEntry`. Un archivo de documento que es un enlace no responde a la
   búsqueda, y una entrada que es un enlace — también una cambiada entre la comprobación y la
   lectura — no está: `missing`. No se lee nada de fuera del proyecto;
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
preparación: los pasos 2.2 y 2.3 de la búsqueda. **Un repositorio restaurado** (§ 11) también envía
`dir: null` hasta su primer guardado: el origen que la restauración encontró y autorizó es entonces
el contenedor abierto del paso 2.1.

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
| Lo mismo, reflejado para una recarga | En IndexedDB: toda entrada conservada del proyecto que tiene el espejo (el último guardado) | Existe hoy (#818, `apps/web/src/store/keptStore.ts`) |
| Adjunto añadido, sin guardar | Solo en memoria, en el almacén de bytes de la sesión. Una recarga antes de Guardar lo pierde, junto con el cambio que lo añadió (abajo) | **Nuevo** (#940) |
| Guardado con la File System Access API | Escrito en el `.lila` con `createWritable` (el archivo se cambia en `close()`) | Existe hoy (`BrowserStore.escribir`) |
| Guardado sin ella (Firefox, Safari) | En el `.lila` descargado | Existe hoy |
| Tras recargar | Se leen de IndexedDB; el siguiente Guardar las escribe **todas** | Existe hoy (#818) |
| Abierto o exportado | Una descarga de un `Blob` (§ 16) | **Nuevo**, pequeño (#940) |

- **Una recarga antes de Guardar restaura el último documento guardado**, porque el espejo de
  `localStorage` solo toma el proyecto cuando se guarda (`BrowserStore.guardarProyecto`, leído): abrir
  un archivo no lo almacena. Un archivo añadido desde ese guardado desaparece con la recarga, campo y
  bytes juntos, como todo otro cambio sin guardar; la protección es el aviso de cambios sin guardar.
  Sus bytes nunca se escriben en IndexedDB antes de un guardado, donde serían bytes a los que ningún
  documento se refiere.
- **Todo guardado escribe cada entrada con referencias que tiene el almacén de bytes de la sesión**,
  preparada o leída, y las entradas escritas pasan a formar parte de lo que refleja IndexedDB. Los
  bytes de un archivo añadido otra vez sustituyen a los que el almacén tenía con ese nombre (§ 6.1).

- **El espejo de la sesión sigue en `localStorage`** (`lila.project.v1`) para el documento. La
  sustitución de todo el espejo por una copia de trabajo en IndexedDB, de RM-01 § 5.3, **no** la
  exige este contrato; solo los bytes necesitan un sitio.
- **El almacén de bytes en IndexedDB:** base de datos `lila-kept-entries` en la app estable y
  `lila[<ruta base>].kept-entries` en la beta (`lila[/lila-modeler/beta/].kept-entries` en Pages;
  `databaseName` en `apps/web/src/channel.ts`): las dos se sirven desde un mismo origen y no deben
  compartir almacén. Versión 1, un almacén de objetos `entries` con clave `[<sha256 del id de
  proyecto>, <'entry' | 'object'>, <nombre de entrada>]`, valor `{ bytes: Blob, size: number }`, más
  un registro con clave `[<sha256 del id de proyecto>, 'meta', '']` cuyo valor es `{ token, slugs,
  models }`. Contiene **todo `LilaPreserved`** del proyecto del espejo — `entries`, `objects`,
  `slugs` y `models` — y no solo los adjuntos: tras recargar, un Guardar que tuviera los adjuntos
  pero no `maps/` ni un escenario ilegible los seguiría destruyendo, y sin `slugs` ni `models`
  `placeKept` no podría ni rechazar que se borre un proceso que tiene entradas ilegibles ni plegar a
  la versión 1 (§ 9.1). Las entradas conservadas de un proyecto se escriben ahí cuando un guardado
  lo escribe en el espejo (en segundo plano, en una sola transacción que además borra los registros
  de todo otro proyecto); un proyecto que se abre y nunca se guarda no se almacena, porque una
  recarga no lo restaura.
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
  pregunta antes de escribir. Existe hoy (#819).
- **Cuando IndexedDB no está disponible** (modo privado en algunos navegadores, cuota agotada,
  almacenamiento bloqueado) no se rechaza nada: los bytes quedan en memoria, y se muestra el aviso
  que ya existe de que la recuperación automática no incluirá estos archivos
  (`avisoEntradasSinRecuperacion`): los adjuntos por nombre de archivo y de documento, el resto por nombre de entrada.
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
   comprobar el total del repositorio (`repository-full`); si está, cuenta una vez (deduplicación).
   Los bytes recién leídos se preparan en los dos casos, y sustituyen a una copia preparada con ese
   nombre.
5. Preparar los bytes (§ 5: en el escritorio, un archivo en la carpeta de preparación; en el
   navegador, el almacén de bytes de la sesión, en memoria) y **luego** poner el campo, con `name` en
   NFC.

Añadir desde el flujo de «documento nuevo» crea el objeto y adjunta en un solo cambio; el nombre
del objeto es por defecto el nombre del archivo sin su extensión.

### 6.2 Sustituir y quitar

Sustituir es añadir sobre un documento que ya tiene adjunto: el campo se sustituye entero. Quitar
(detach) borra el campo; en un documento que no tiene se rechaza (`no-attachment`), y en estado
`invalid` se permite. En los dos casos la entrada antigua no se toca hasta el guardado, donde
decide la regla del § 4.3. Los dos se rechazan antes cuando el documento es, o puede ser, evidencia de un
registro de calidad ([RM-10](QUALITY_RECORDS.md) § 5.3).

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

Los motivos se dan en este orden: `missing`; `too-large`, por la longitud de los bytes y antes de
calcular su hash; `hash-mismatch`; `not-openable`.

La mecánica del escritorio está en el § 16.

### 6.4 Modos de fallo

| Fallo | Resultado |
| --- | --- |
| El archivo de origen desaparece entre el diálogo y la lectura | `unreadable`; nada preparado, el documento intacto |
| Falla la escritura de preparación (disco lleno) | La operación falla con el error del sistema; se quita la copia parcial; el documento intacto |
| Falla la escritura en IndexedDB en el navegador, en un guardado | El guardado vale; se muestra el aviso de recuperación del § 5.3 |
| Se recarga la pestaña del navegador después de añadir y antes de Guardar | Vuelve el último documento guardado, sin el archivo añadido (§ 5.3) |
| La app se cae después de preparar y antes de poner el campo | Un archivo preparado al que nadie se refiere: se quita en el siguiente arranque (§ 5.2); en el navegador solo estaba en memoria |
| La copia preparada ya no está cuando un guardado la necesita | El guardado se rechaza, `unreadable`, con su `name` y los documentos que lo usan; no se escribe nada y el documento sigue abierto (§ 14.2) |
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
  extraer, el `lila catalog attachments --verify` explícito (§ 15), y — para las entradas a las que
  se refiere un documento cargado — toda copia del repositorio a otro contenedor (§ 9.1). Un
  guardado **en el sitio** no recalcula el hash de las entradas, salvo las de `staged`, que compara
  (§ 14.2).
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
  sesión (RM-02 § 2.5) y los de una versión leída o escrita en ella y luego borrada ([RM-09](VERSIONS.md) § 3.3). No se recalcula ningún hash salvo el de las entradas preparadas (§ 14.2).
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
  la regla 1 del § 9.3 de RM-02 que especifica este contrato. Construido por #815–#818;
  `lila project copy` es de #937.
- **Las entradas conservadas de una carpeta** son, para esta regla, **los archivos bajo la
  estructura que el lector no cargó**: bajo los directorios reservados `attachments/`, `maps/`,
  `analysis/`, `dashboards/` y `records/`, todo archivo que el lector no cargó: todos, salvo en
  `maps/`, donde un mapa válido se carga y solo se conservan un mapa excluido (un `formatVersion`
  más nuevo, un archivo roto, un nombre fuera de su gramática) y cualquier archivo ajeno, y en
  `records/kpi-observation/` cuando RM-05 esté construido, por la misma regla, como las fichas de
  versión de `records/process-version/` cuando lo esté RM-09 y los registros de calidad cuando lo esté
  RM-10;
  `processes/<slug>/process.json`; y los archivos de catálogo y de proceso que el lector excluyó por
  rotos o ilegibles. **No** «todo lo que hay bajo `maps/`»: un mapa que se cargó es parte del
  documento, como en un archivo, donde un mapa cargado no está en `LilaPreserved.entries`. Borrado
  en la sesión, lo quita el siguiente guardado en el sitio y no lo lleva una copia; sin cambios, se
  escribe con sus bytes originales (arriba). **Los demás archivos ajenos de una carpeta — un
  `README.md`, `.git/`, cualquier otra cosa que no sea del escritor — no se llevan a un `.lila` ni
  se copian a otra carpeta**; se quedan donde están, intactos. De un `.lila` a una carpeta, toda
  entrada conservada del archivo se escribe como archivo, incluidas las que esta versión no
  entiende.
- **Lo que una carpeta no sabe que conserva** (un hueco de hoy, ejecutado). Un `.lila` conserva toda
  entrada, pero un lector de carpeta lista como conservado solo lo que nombra el punto de arriba,
  así que estos archivos, escritos por una copia desde un `.lila`, no se llevan cuando esa carpeta
  se vuelve a copiar: un archivo bajo `catalog/` que no sea `catalog/<tipo>/<nombre>.json` con un
  nombre de tipo válido (`catalog/notes.txt`, `catalog/planet/x.txt`, `catalog/Planet/x.json`),
  cualquier cosa bajo un `processes/<slug>/` que el manifiesto no lista, y un archivo que no es de
  Lila dentro de uno listado (`processes/front-desk/note.txt`). Se quedan en disco en esa carpeta,
  intactos, y ningún mensaje dice que una copia los dejó atrás. Ninguna entrada de adjunto se ve
  afectada: todo archivo bajo `attachments/` se lista. Cerrarlo no es una entrega de este contrato
  (§ 20).
- **La basura nunca es una entrada conservada**, bajo ningún directorio y en ninguno de los dos
  contenedores: la basura del sistema operativo y los restos de los escritores (RM-01 § 1.4;
  `isLitter` en `lila.ts`) no los lleva una copia ni se informan. `maps/.DS_Store` no se lleva,
  igual que `isLitter` ya lo descarta hoy de un archivo.
- **Las entradas conservadas se colocan como las coloca `placeKept`** (`lila.ts`), en los dos
  contenedores, y un escritor de carpeta no inventa una colocación propia: al plegar la versión una
  entrada se mueve con su proceso; una entrada que el documento ahora escribe él mismo le cede el
  sitio; una entrada que tiene un proceso borrado hace rechazar el guardado (`LILA-ENTRY-PATH`),
  como hoy.
- **Nombres que chocan en una carpeta.** Antes de que una copia **a una carpeta** escriba nada, todo
  nombre de entrada que escribiría — archivos del documento y entradas conservadas por igual, como
  rutas completas, con los segmentos vacíos y `.` colapsados como los colapsa el escritor de
  carpetas (`maps//x.json` es `maps/x.json`) — se compara tras `normalize('NFC')`, luego minúsculas,
  mayúsculas y minúsculas, luego `normalize('NFC')` (#815: solo minúsculas no detecta nombres que
  macOS guarda como un mismo archivo, como `ß`/`ss`, `ſ`/`s`, `ς`/`σ` y `ﬁ`/`fi`; la regla también
  junta la `ı` sin punto con la `i`, que macOS distingue, un rechazo inofensivo). Un nombre choca
  también con cada carpeta de otro nombre (`maps/a` y `maps/A/b.json`). Si dos nombres chocan
  (`maps/map-a.json` y `maps/Map-A.json`; `é` compuesta y descompuesta; `maps/Straße.json` y
  `maps/Strasse.json`), la copia **se rechaza** y no se escribe nada: `LILA-NAME-CLASH`, un
  `ProjectFormatError` mostrado como `E-NOMBRE-DUPLICADO`, con el texto `la copia a una carpeta no
  se escribió: "<primero>" y "<segundo>" serían el mismo archivo en muchos sistemas (solo difieren
  en mayúsculas o en la forma Unicode). Cambia el nombre de uno de ellos o quítalo en el origen y
  vuelve a guardar.` — `<primero>` y `<segundo>` los dos nombres de entrada tal como se encontraron,
  el primer par que choca en el orden canónico del § 2.7. No se renombra nada automáticamente. La
  comprobación se hace en toda plataforma, Linux incluido, para que el mismo repositorio se comporte
  igual en todas. Una copia de `.lila` a `.lila` no se ve afectada: los nombres de entrada del ZIP
  se comparan exactos. Existe hoy (`folderNameClash`, #815; ejecutado). El texto es impreciso en dos
  de los choques: un archivo contra una carpeta de su nombre (`attachments/x` y `attachments/x/y`) y
  un segmento `.` (`attachments/./x` y `attachments/x`) reciben el mismo «solo difieren en
  mayúsculas o en la forma Unicode». Los dos nombres que cita son los correctos, así que el texto se
  queda.
- **Nombres que una carpeta no puede tener.** Antes de que una copia **a una carpeta** escriba nada,
  se **rechaza**, `LILA-ENTRY-PATH` con el nombre de la entrada escapado como JSON, cuando un nombre
  que escribiría:
  - contiene U+0000;
  - tiene un segmento de más de 255 bytes en UTF-8; o
  - tiene un último segmento de más de `MAX_SEGMENT_BYTES` = 255 − `TEMP_SUFFIX_BYTES` = **205** bytes
    en UTF-8. `TEMP_SUFFIX_BYTES` es 50, los bytes del sufijo más largo que el escritor añade a un
    archivo mientras hace el commit (`.prev-<pid>-<uuid>`, con un pid de hasta 7 dígitos).

  Ejemplo: `attachments/a\u0000b.pdf`, o una entrada conservada de `notes/` cuyo último segmento
  mide 206 bytes. El destino queda exactamente como estaba y el `.lila` no se toca: se puede seguir
  guardando en el sitio. Los límites son los mismos en toda plataforma. Hoy una copia así falla con
  un error del sistema en bruto, `ERR_INVALID_ARG_VALUE` o `ENAMETOOLONG` (ejecutado: 207 bytes se
  escriben y 210 fallan, con un pid de cinco dígitos), y un segmento de 256 bytes en medio de un
  nombre deja atrás, vacías, las carpetas que había creado (ejecutado). Una entrada de adjunto nunca
  se ve afectada: su nombre tiene como mucho 75 bytes tras `attachments/`.
- **Nombres que Windows no puede tener** (#977). Solo en Windows, toda escritura de un proyecto a
  una carpeta (una copia, un guardado en el sitio y el escenario que crea `patch_scenario`) se
  rechaza antes de escribir nada, `LILA-ENTRY-PATH`, cuando una parte de un nombre que crearía es un
  nombre de dispositivo reservado (`con`, `prn`, `aux`, `nul`, `conin$`, `conout$`, `com` o `lpt`
  seguidos de `0`–`9`, `¹`, `²` o `³`; también con extensión y con espacios antes de ella; en
  cualquier combinación de mayúsculas), termina en punto o espacio, o contiene `< > : " | ? *` o un
  carácter de control (U+0000–U+001F). Cubre las entradas conservadas y los archivos que nombra el
  documento (escenarios, slugs de proceso, ids del catálogo, de mapas y de KPI, corridas). El mensaje
  lista hasta diez nombres, cuenta los demás y dice que guardar como `.lila` funciona y los conserva.
  Un nombre que la carpeta ya lista no se rechaza, así que guardar un proyecto existente no empieza a
  fallar. En macOS y Linux no cambia nada, y un `.lila` guarda estos nombres en todas partes.
- **«Sin archivos adjuntos»** (§ 9.3) es la regla de copia menos exactamente las entradas bajo
  `attachments/` — con referencias, V5 y V6 por igual — y nada más. «Sin registros de
  calidad» es la regla de copia menos lo que lista [RM-10](QUALITY_RECORDS.md) § 8.2.
- **Las entradas de adjunto que se escriben nuevas** — las preparadas (§ 14) — llegan a un
  contenedor solo si el documento que se guarda se refiere a ellas. En una carpeta, escribir o
  quitar una **nunca sigue un enlace simbólico**: cuando `attachments/` o la entrada misma lo es, el
  guardado se rechaza (`E-SYMLINK`), comprobado antes de escribir nada y otra vez justo antes de
  cada renombrado. El instante entre esa última comprobación y el renombrado queda abierto; el
  código lo dice.
- **Un guardado en el sitio que no puede obtener las entradas conservadas se rechaza.** Si la
  lectura del archivo abierto que se va a sobrescribir falla por cualquier motivo que no sea que
  el archivo no existe, el guardado se rechaza y no se escribe nada (§ 10.1). Una llamada del
  motor a `writeLilaFile` que no pasa entradas conservadas y escribe sobre un archivo del mismo
  proyecto es en el sitio: las entradas de ese archivo son las conservadas, con `saveAs` o sin él.
- **La única excepción es la copia de autoguardado.** `recovery.lila` no es un repositorio para
  abrir en otro sitio; lleva solo el documento y anota dónde está el resto (§ 11).

| Camino | Regla | Adjuntos con referencias | V5 | V6 | Otras entradas conservadas | Hash verificado | Ante una diferencia |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Guardar un `.lila` en el sitio — escritorio, CLI, MCP | En el sitio | Se quedan | Se quedan | Se quedan | Se quedan | Solo las entradas preparadas | — |
| Guardar una carpeta en el sitio | En el sitio | Se quedan | Se quedan | Se quedan | Se quedan (intactas en disco) | Solo las entradas preparadas | — |
| Guardar en el navegador al manejador de archivo recordado | En el sitio | Se llevan desde la memoria | Se llevan | Se llevan | Se llevan | Solo las entradas preparadas | — |
| Guardar en el navegador por descarga, o a un archivo recién elegido | Copia | Se llevan | Se llevan | Se llevan | Se llevan | Sí | Se copia como esté, se informa |
| Guardar en el navegador tras recargar | Copia | Se llevan desde IndexedDB | Se llevan | Se llevan | Se llevan | Sí | Se copia como esté, se informa |
| «Guardar como» `.lila` → `.lila` | Copia | Se llevan | Se llevan | Se llevan | Se llevan | Sí | Se copia como esté, se informa |
| «Guardar como» `.lila` → carpeta | Copia | Se llevan | Se llevan | Se llevan | Se llevan, como archivos | Sí | Se copia como esté, se informa |
| «Guardar como» carpeta → carpeta | Copia | Se llevan | Se llevan | Se llevan | Se llevan las entradas conservadas de la carpeta; los demás archivos ajenos se quedan | Sí | Se copia como esté, se informa |
| «Guardar como» carpeta → `.lila` | Copia | Se llevan | Se llevan | Se llevan | Se llevan las entradas conservadas de la carpeta; los demás archivos ajenos se quedan | Sí | Se copia como esté, se informa |
| Primer Guardar de un `recovery.lila` restaurado, a la ruta de origen | En el sitio | Se quedan; los preparados se escriben | Se quedan | Se quedan | Se quedan | Solo las entradas preparadas | — |
| Primer Guardar de un `recovery.lila` restaurado, a otro sitio | Copia, desde el origen que nombra `recovery-source.json` | Se llevan | Se llevan | Se llevan | Se llevan | Sí | Se copia como esté, se informa |
| `lila project copy` | Copia | Se llevan | Se llevan | Se llevan | Se llevan | Sí | Se copia como esté, se informa (`attachmentsDamaged`) |
| «Guardar una copia sin archivos adjuntos…», `lila project copy --without-attachments` | Copia menos `attachments/` | Se omiten | Se omiten | Se omiten | Se llevan | — | — |
| Autoguardado (`recovery.lila`) | Excepción | No se llevan | No se llevan | No se llevan | No se llevan | — | — |

Un adjunto preparado llega a un contenedor por la fila de esta tabla que sea el guardado; se le
calculó el hash al prepararlo y se verifica otra vez al escribirlo. Si sus bytes ya no coinciden, vale
V4 como para cualquier otra entrada: se escribe como esté y se informa (`attachmentsDamaged`).

**Hoy** se cumple toda fila que existe, para toda entrada conservada (#814–#819):

| Camino | Hoy |
| --- | --- |
| Guardar un `.lila` en el sitio — escritorio, CLI, MCP | Se llevan: se leen del archivo dentro de su bloqueo (ejecutado) |
| Guardar un `.lila` en el sitio — navegador, misma sesión | Se llevan desde la memoria (leído) |
| Guardar en el navegador tras recargar | Se llevan desde IndexedDB; lo que no se pudo guardar o leer de vuelta se nombra, y Guardar pregunta antes (leído, #818, #819) |
| Guardar una carpeta en el sitio | Intacta: el escritor solo toca sus archivos (ejecutado) |
| «Guardar como» `.lila` → `.lila`, pasando las entradas conservadas (`preserved`) | Se llevan (ejecutado) |
| `writeLilaFile` sobre el archivo del mismo proyecto, sin pasar nada, con `saveAs` o sin él | Se llevan, tomadas de ese archivo (ejecutado) |
| «Guardar como» `.lila` → carpeta, carpeta → carpeta, carpeta → `.lila`, pasando `kept` o `preserved` | Se llevan (ejecutado) |
| Una llamada al motor que escribe un destino **nuevo** y no pasa entradas conservadas | Se escribe sin ellas (ejecutado). El motor no puede saber que las había: quien llama pasa lo que devolvió `readLilaFile` o `readProjectFolder`. Todos los que llaman en este repositorio lo hacen (leído) |
| Guardar en el sitio sobre un archivo que no se puede volver a leer | Se rechaza, sin escribir nada (#814) |
| Escritorio tras reiniciar, o un `recovery.lila` restaurado | Se llevan desde el contenedor de origen (leído, #817) |
| Copia de autoguardado (`recovery.lila`) | Sin entradas conservadas, a propósito (§ 11) |
| Un `.lila.json` de la demo anterior | Sin bytes; solo una entrada heredada: abre con todos los adjuntos `missing` |

Lo que aún no existe, y por eso hoy no dice nada de los adjuntos: la columna del hash (nada se
verifica en una copia), las entradas preparadas, las retiradas del § 4.3, el informe de escritura,
`lila project copy` y la copia sin archivos adjuntos. El § 12 dice qué hacen las versiones
anteriores a estos arreglos.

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
  decodifica con `attachments: 'skip'` (§ 5.1; #944) y no muestra nada de los adjuntos.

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
- **Ni un adjunto exportado ni una copia sin archivos adjuntos pueden caer sobre el repositorio
  abierto.** El proceso principal rechaza (`E-DESTINO-INVALIDO`), sin escribir nada, un destino que
  sea el `.lila` abierto — el mismo archivo por identidad, no por cómo se escribe: incluidas otras
  mayúsculas, un enlace duro y un enlace simbólico — o que esté dentro del proyecto de carpeta
  abierto. Escribe un archivo temporal junto al destino y lo renombra, así que un fallo deja lo que
  había, y nunca escribe a través de un enlace simbólico.
- **En el navegador esa copia es una descarga**, nunca un archivo elegido con `showSaveFilePicker`:
  la especificación File System Access vacía un archivo existente en cuanto se elige, antes de que
  la app reciba su manejador (leído, sin probar), así que un rechazo llegaría tarde. A un navegador
  que pregunta dónde guardar cada descarga todavía se le puede señalar el archivo abierto: la app no
  lo ve, y la pregunta del propio navegador sobre si reemplazarlo es el único aviso.
- Una copia sin adjuntos que luego se guarda conserva sus campos. Adjuntar de nuevo el mismo
  archivo restaura la misma entrada, porque el nombre se deriva del contenido.
- Para agentes: `lila project copy <in.lila> --out <out.lila> --without-attachments` (§ 15).

## 10. Límites del ZIP y rendimiento

### 10.1 Qué cabe en el archivo

Dos cosas acotan el archivo de un `.lila`:

- **El escritor** es `zipSync` de fflate (`encodeLila`, `packages/engine/src/project/lila.ts`),
  que escribe tamaños y desplazamientos de 32 bits y un recuento de entradas de 16 bits, y **no
  tiene ZIP64**.
- **El lector** lee el archivo entero: `readLilaFile` y `existingProject`
  (`packages/engine/src/project-fs/lilaFile.ts`) usan `readFile` de Node, que rechaza un archivo
  de 2.147.483.648 bytes o más (`ERR_FS_FILE_TOO_LARGE`). Es la cota más pequeña.

Lo que pasaba sin comprobación, ejecutado en 2.0.0-alpha.2 y 1.0.2 (fflate 0.8.3, Node 24.16.0):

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

Así que un guardado podía escribir un archivo que nadie puede leer, y un guardado sobre uno así lo
destruía, con adjuntos o sin ellos. 1.0.x lo sigue haciendo. Las reglas de abajo están construidas
(#814), salvo donde nombran un issue:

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
  abierto (§ 9.1). La única excepción (#1056): un `.lila` cuyo manifiesto declara una versión de
  formato que esta versión no sabe leer no se reemplaza nunca al guardar, crear o editar un proyecto
  (`E-MANIFEST`; [formato del proyecto](PROJECT_FORMAT.md)). Las rutas que se indican para
  exportaciones y resultados, y el «Guardar como» del navegador, no se comprueban.
- **Un archivo cuyos registros no concuerdan entre sí o con su contenido se rechaza** con
  `LILA-ARCHIVE-DAMAGED` (`E-ARCHIVO-DANADO`), nunca se lee truncado: esa regla es de #845 (un
  recuento de entradas que dio la vuelta, un tamaño que miente, un directorio que no está donde dice
  el registro final). Un archivo cortado es `LILA-ZIP`. Las dos cosas existen hoy (ejecutado). Cada
  entrada se comprueba contra el CRC-32 del directorio central (#951); una que no coincide rechaza el
  archivo y se nombra, salvo que el lector ya excluya ese archivo por ilegible
  (`docs/es/PROJECT_FORMAT.md`). Una diferencia en una entrada de adjunto sigue V4 (§ 2.6): la entrada
  se conserva y el repositorio se abre, con una línea en `problems` `does not match its checksum: the
  attachment is damaged; kept as is.` (se detecta al abrir, a diferencia de un hash distinto). La
  basura y las carpetas no se comprueban.
- **Lo que un archivo puede ocupar una vez descomprimido** (la cota de inflado, #933). El tamaño del
  archivo no dice nada de lo que reserva abrirlo. Antes de inflar o copiar ninguna entrada, todo
  lector — `decodeLila`, `decodeLilaArchive` con `'skip'` o sin él, `readLilaPreserved` — toma el
  directorio central y:
  1. suma, sobre **todos los registros**, el mayor de su tamaño comprimido y su tamaño sin comprimir
     — lo que de verdad se copia o se infla, entradas almacenadas incluidas — y rechaza un total de
     `ARCHIVE_BYTES` (2.147.483.648) o más: `LILA-ARCHIVE-LIMIT`, con `reason: 'inflated'` en el
     error;
  2. rechaza dos registros cuyas entradas locales se solapan, sea cual sea el total:
     `LILA-ARCHIVE-DAMAGED`. Una entrada local son los bytes desde su cabecera local hasta el final
     de sus datos; dos registros que nombran la misma cabecera local se solapan. Ningún escritor
     produce eso, y «dañado» es lo que le sirve al usuario para actuar;
  3. rechaza dos registros con el mismo nombre, comparado exacto: `LILA-ARCHIVE-DAMAGED`. Ningún
     escritor de este proyecto los produce, y leer uno descartaría el otro en silencio.

  Los tamaños de los campos extra ZIP64 se resuelven antes. Un `0xFFFFFFFF` que se queda sin uno no
  es un tamaño: no se suma, y el registro se rechaza como dañado, igual que hoy. Las comprobaciones
  de #845 sobre el propio directorio van antes de las tres, y las que hace sobre el contenido,
  después.
- **Un registro cuyo nombre termina en `/` es una carpeta y no contiene nada.** Uno que contiene bytes
  sigue sin leerse como archivo, pero `problems` lo nombra: `is a folder name that holds <n> bytes;
  ignored and not written.` Hoy se descarta sin una línea (ejecutado por el revisor de este
  contrato; #933).
- **Ejemplos** (hechos a mano; los dos primeros abren hoy, ejecutado):

  | Archivo | Hoy | Con esta regla |
  | --- | --- | --- |
  | 501 registros que nombran una entrada almacenada de 1 MiB; 1,1 MB en disco | Abre; se reservan 525 MB | `LILA-ARCHIVE-DAMAGED` (se solapan; el total, 525 MB, está por debajo de la cota) |
  | Tres entradas comprimidas de 100 MiB de ceros; 0,3 MB en disco | Abre; 300 MiB en memoria | Abre: 300 MiB está por debajo de la cota |
  | 3.000 registros que nombran una entrada almacenada de 1 MiB | No ejecutado | `LILA-ARCHIVE-LIMIT`, `inflated`: el total va primero |
  | Una entrada que declara 2.147.483.648 bytes | No ejecutado con ese tamaño; una que declara 3 GB: `LILA-ARCHIVE-DAMAGED`, descubierto solo al inflar (ejecutado) | `LILA-ARCHIVE-LIMIT`, `inflated`, antes de inflar nada |
  | Dos entradas de 1.073.741.824 bytes | No ejecutado | `LILA-ARCHIVE-LIMIT`, `inflated` |
  | Un total de 2.147.483.647 bytes | No ejecutado | Esta regla no lo rechaza |

- **Un rechazo al leer nunca toca el archivo**, lo abra quien lo abra: la app, un comando que
  escribe, una herramienta MCP. El texto de `inflated` no es el del guardado («no se escribió nada…
  guardarlo como carpeta»). Dice que el archivo no se modificó, que según él descomprimido ocuparía tanto, y
  que se puede descomprimir y abrir la carpeta como proyecto, que no tiene ese límite; el navegador añade que para eso hace falta la app
  de escritorio (#933, #940).
- **El escritor respeta la misma cota:** `encodeLila` rechaza, con el mismo código y el texto del
  guardado, cuando los tamaños de las entradas antes de comprimir suman `ARCHIVE_BYTES` o más. Un
  motor nunca escribe un archivo que se negaría a abrir.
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
- **La copia de recuperación recuerda su origen** (existe hoy, #817). El proceso principal escribe,
  junto a `recovery.lila`, `recovery-source.json`: `{ "version": 1, "project": <sha256 del id de
  proyecto>, "source": <ruta absoluta o null> }`. Al restaurar vuelve a autorizar esa ruta, lee de
  ella las entradas conservadas, y los bytes de los que se leyeron sus objetos (`objects`), al
  almacén de bytes de la sesión (para un `.lila`) o las lista (para una carpeta), y trata un Guardar
  a esa misma ruta como en el sitio. `recovery-source.json` se escribe y se quita con
  `recovery.lila`. Nuevo con la preparación (#948): la carpeta de preparación de ese proyecto no se
  borra al arrancar, y la base se lee del origen (§ 5.2). El registro nombra además los archivos de
  mediciones de KPI que la sesión no pudo leer (#1191): uno reparado antes de restaurar se carga en el
  proyecto restaurado. Uno reparado después no: la copia pregunta antes y va sin sus mediciones.
- **Si el origen ya no está o ya no es ese proyecto** (movido, borrado, sustituido), la restauración
  **nombra la ruta del origen** que no pudo usar. El registro no tiene la lista de las entradas
  conservadas, así que no puede nombrarlas una a una, y esa es la regla: habría que reescribir la
  lista en cada cambio del origen. Los adjuntos que solo tenía el origen se muestran como no
  incluidos, documento a documento; los preparados siguen ahí. La restauración nunca falla por una
  entrada conservada.
- **Una copia que no se puede abrir se conserva** (#1271). Al restaurar, una copia que esta versión
  no puede leer (una versión de formato más nueva, o un archivo dañado) se mueve, con su
  `recovery-source.json`, a una carpeta `recovery-kept-*` nueva a su lado, y el mensaje dice dónde.
  Lo mismo pasa con una copia que la ventana no consigue abrir: cuando la ventana informa después de
  un documento limpio, o antes del primer autoguardado de otro proyecto. Si el documento en pantalla
  ya estaba sin guardar cuando se entregó la copia (editado mientras Restaurar leía su origen), puede
  que nada diga al escritorio si la copia se abrió; hasta que algo lo diga, se mueve en vez de
  borrarse, también al descartar, y el mensaje dice que Lila no puede saberlo. Mientras Restaurar lee
  el origen (puede tardar, en una carpeta de red), nada escribe sobre la copia ni la borra, y el
  autoguardado sigue para el proyecto que esté en pantalla: su primer autoguardado mueve antes la
  copia a una de esas carpetas, y el mensaje dice dónde. Restaurar termina igual, pero si la app se
  cierra antes, el siguiente arranque ofrece el autoguardado (o nada, si guardaste o descartaste), y
  la copia movida se abre a mano. Lila nunca borra esas carpetas, ni las carpetas de preparación de
  sus proyectos. Una copia que no se puede mover, o que
  no se puede leer del disco al arrancar, se queda donde está y el autoguardado queda desactivado
  hasta el siguiente arranque. Descartar borra la copia, como antes. Lo que falte del origen o de
  los adjuntos se dice solo cuando la copia restaurada muestra que se abrió (un documento con cambios
  sin guardar). El barrido lee solo `project` de cada `recovery-source.json`, también de las
  guardadas aparte, sea cual sea su versión; si hay un registro y no se puede leer de él ningún
  proyecto, no se borra nada.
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

**Versiones publicadas.** Compiladas y ejecutadas para este contrato: 1.0.0-beta.26, 1.0.0, 1.0.1 y
1.0.2, y solo el motor de 1.0.0-alpha.1 (su código de carpetas y archivos aún estaba en la app de
escritorio).

| Entrada | Qué hacen |
| --- | --- |
| `.lila` versión 3 con un documento y su adjunto, al abrir | Se rechaza: `LILA-MANIFEST`, «declares version 3; this reader understands versions 1 and 2»; 1.0.0-alpha.1 no encuentra un `model.bpmn` y lo dice. No hay documento, así que no hay nada que guardar encima (ejecutado) |
| Carpeta versión 3 con lo mismo | Se rechaza: `E-MANIFEST` (ejecutado) |
| Un guardado sobre un `.lila` que pasó a la versión 3 después de abrirlo | Se rechaza: `E-CAMBIO-EXTERNO`; el archivo queda intacto (ejecutado) |
| **«Guardar como» de otro proyecto que sí pueden leer, sobre un `.lila` versión 3** | **El archivo se sustituye, adjuntos incluidos** (ejecutado), sea o no el mismo proyecto: no pueden leer lo que hay ahí. La única advertencia es la pregunta «¿reemplazar?» del propio sistema |
| Lo mismo sobre una carpeta versión 3 | Otro proyecto: se rechaza, `E-CARPETA-OCUPADA`. El mismo proyecto: los archivos bajo `attachments/` y `catalog/` se quedan, el manifiesto pasa a versión 1 (ejecutado) y una versión de hoy la vuelve a leer como versión 3 |
| `.lila` versión 1 o 2 con una entrada `attachments/` añadida a mano | Hasta 1.0.0 se informa («ignored and not written») y **el siguiente guardado la pierde**. Desde 1.0.1 se informa («not understood by this version; kept as is») y un guardado en el sitio la conserva; un «Guardar como» al que no se le pasa, y cualquier copia desde o hacia una carpeta, la pierde (ejecutado) |
| Carpeta versión 1 con una carpeta `attachments/` añadida a mano | Un guardado en el sitio la ignora y la deja en paz; una copia la deja atrás (ejecutado) |

Así que lo único que protege los adjuntos de una versión publicada es **la versión 3**: la lleva
todo lo que escribe este contrato, y esas versiones no lo pueden abrir. Ninguna regla añadida aquí
puede cambiar lo que hace una versión ya publicada cuando sustituye un archivo que no puede leer.

**Las alphas de 2.0.0**, ninguna publicada:

| Entrada | 2.0.0-alpha.1 y alpha.2 | alpha.3, alpha.8 y hoy |
| --- | --- | --- |
| `.lila` versión 3 con un documento y su adjunto | Abre; el campo se conserva en su sitio canónico tras `url`, sin validación; la entrada se conserva en silencio. Guardar en el sitio escribe los dos, la entrada almacenada (nivel 0), con bytes idénticos en un segundo guardado (ejecutado) | Lo mismo (ejecutado) |
| Carpeta versión 3 con lo mismo | Abre; guardar en el sitio deja `attachments/` en paz (ejecutado) | Lo mismo (ejecutado) |
| Entrada de versión 1 o 2 con una entrada `attachments/` añadida a mano | Abre **como versión 3** sin informe; el siguiente guardado escribe versión 3 (ejecutado) | Lo mismo (ejecutado) |
| Un documento cuyo `attachment` está mal formado (`42`) | Se carga, sin problema informado, el valor se vuelve a escribir (ejecutado) | Lo mismo (ejecutado) |
| `limits` con un miembro inválido | Se informa en `problems`, se conserva y se vuelve a escribir (ejecutado) | Lo mismo (ejecutado) |
| Una copia desde o hacia una carpeta; «Guardar como» sobre el mismo archivo sin `preserved` | **Se pierde toda entrada conservada, en silencio** (ejecutado) | Se llevan (ejecutado) |
| Borrar el documento | El objeto se va; la entrada se queda, sin referencias (ejecutado) | Lo mismo (ejecutado) |
| `updateCatalogObject` con `attachment` | Se ignora en silencio: `changed: false`; `createCatalogObject` crea el objeto sin el campo (ejecutado) | Lo mismo (ejecutado). El servidor MCP lo rechaza: `Unrecognized key: "attachment"` (ejecutado) |

Lo que esto significa para la versión (decisión 1 del orquestador): ninguna versión que lee la
versión 3 **corrompe** un adjunto al editar a su alrededor — un guardado en el sitio conserva campo
y entrada byte a byte, y con el § 4.3 una versión que no interpreta un campo lo sigue contando como
referencia — así que la versión 3 se mantiene. Las dos primeras alphas **pierden entradas
conservadas en una copia**; nunca se publicaron, y no deben publicarse. Este contrato exigía que
**no se publicara ninguna versión que lea la versión 3 hasta que toda entrada conservada
sobreviviera a todo camino de guardado del § 9.1** (decisión 5 del § 19); las entregas 1–4 del § 21
cumplieron esa condición.

**La cota de inflado puede rechazar un archivo que hoy abre** (§ 10.1): uno cuyas entradas ocupan 2
GiB o más descomprimidas, que la versión de hoy sabe escribir y leer (ejecutado por el revisor
de #933: 2,25 MB en disco, 2,3 GB descomprimido). Queda intacto, y se abre como proyecto de carpeta una
vez descomprimido.

## 13. Salidas idénticas byte a byte

Lo que debe seguir siendo byte a byte lo que es cuando se construya este contrato:

- **Repositorios sin adjuntos.** Un `.lila` o una carpeta de versión 1, 2 o 3 que no tiene ningún
  campo `attachment` ni ningún nombre bajo `attachments/`, abierto y guardado en el sitio sin
  cambios, da los bytes que da hoy — la garantía de RM-01 § 8 y de los archivos congelados de
  `packages/engine/test/fixtures/released-lila/`, que no se regeneran. En un repositorio así no se
  escribe nada de este contrato: ni `limits`, ni una entrada de directorio `attachments/` en un
  archivo, ni una carpeta `attachments/` vacía en disco. Sus `problems` son los de hoy.
- **Repositorios con adjuntos, sin operación de adjuntos.** Un guardado en el sitio escribe los
  bytes que se escriben hoy (ejecutado, § 2.7): el mismo orden de entradas, las entradas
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

Lo que cambia a propósito, frente a hoy:

- `problems` gana las líneas de V1, V3, V5 y V6 en los repositorios que tienen esas situaciones.
- Borrar un documento quita su entrada en ese guardado cuando el § 4.3 lo dice.
- Las funciones del motor que crean o actualizan un objeto del catálogo rechazan un miembro
  `attachment` en vez de ignorarlo, y el rechazo de MCP lleva el texto del motor en vez del del
  esquema.
- Un miembro de `limits` por encima de 1.073.741.824 se informa como inválido (y se sigue
  escribiendo como se encontró).
- Un archivo que descomprimido ocupa 2 GiB o más, cuyos registros se solapan, o que tiene dos
  registros con el mismo nombre, se rechaza (§ 10.1). Una herramienta que añade a un ZIP un archivo
  cambiado sin quitar el anterior (`zipfile` de Python, en modo de añadir) produce un par así.
- `problems` gana una línea para un registro que contiene bytes con un nombre que termina en `/`
  (§ 10.1).
- Una copia a una carpeta con un nombre que ninguna carpeta puede tener se rechaza con
  `LILA-ENTRY-PATH` en vez de con un error del sistema en bruto (§ 9.1).

Las entregas 1–4 ya cambiaron, frente a 2.0.0-alpha.2: toda copia lleva toda entrada conservada y
escribe un objeto sin cambios con los bytes de los que se leyó; los nombres que chocan en una
carpeta se rechazan (`E-NOMBRE-DUPLICADO`); un archivo en los límites o por encima se rechaza en vez
de escribirse, y un guardado en el sitio sobre un archivo que no se puede leer se rechaza.

## 14. Superficie del motor

### 14.1 Lo que existe

Exportado hoy con estos nombres y firmas (sin los cuerpos). Apto para el navegador, desde
`@lila-modeler/engine/project`; todo en `packages/engine/src/project/lila.ts` salvo el error, en
`document.ts`:

```ts
/** What an archive holds beside the document. `objects`: entry name → the bytes an object or map was read from. */
export interface LilaPreserved {
  readonly entries: Readonly<Record<string, Uint8Array>>;
  readonly objects: Readonly<Record<string, Uint8Array>>;
  readonly slugs: readonly string[];
  readonly models?: Readonly<Record<string, string>>;
}
export interface DecodedLila { readonly document: ProjectDocument; readonly preserved: LilaPreserved }

export const ARCHIVE_BYTES = 2_147_483_648;                  // an archive must be smaller
export const ARCHIVE_ENTRIES = 65_535;                       // an archive must have fewer
export function archiveSize(entries: readonly { readonly name: string; readonly size: number }[]): number;
export function checkLimits(limits: unknown, problems: ProjectProblem[]): void;
export function encodeLila(document: ProjectDocument, preserved?: LilaPreserved | null): Uint8Array<ArrayBuffer>;
export function decodeLila(bytes: Uint8Array): ProjectDocument;
export function decodeLilaArchive(bytes: Uint8Array): DecodedLila;
/** The project id and the kept entries, without building the document. */
export function readLilaPreserved(bytes: Uint8Array): { readonly id: string; readonly preserved: LilaPreserved };
export function isLitter(name: string): boolean;

/** Where each kept entry goes, `[target, source]`, in both containers (§ 9.1). */
export function placeKeptEntries(
  names: readonly string[],
  from: Pick<LilaPreserved, 'slugs' | 'models'>,
  to: { readonly version: 1 | 2 | 3; readonly slugs: readonly string[]; readonly survivor: string | undefined },
  written: (name: string) => boolean,
): [string, string][];
export function survivorOf(document: ProjectDocument, preserved: Pick<LilaPreserved, 'models'>): string | undefined;
export function sameCatalogObjectBytes(original: Uint8Array, object: CatalogObject): boolean;
/** § 9.1: the path a name has as a file; the key two names are compared by; the first pair that collides. */
export function folderEntryPath(name: string): string;
export function folderNameKey(name: string): string;
export function folderNameClash(names: Iterable<string>): readonly [string, string] | null;

export class ProjectFormatError extends Error {
  readonly code: ProjectErrorCode;
  constructor(code: ProjectErrorCode, message: string);
}
```

Solo Node, desde `@lila-modeler/engine/project-fs` (`projectIO.ts`, `lilaFile.ts`):

```ts
export interface KeptEntry { readonly file: string; readonly size: number }
/** What a folder holds beside its document. `uncarried`: what no copy can carry, so a copy refuses. */
export interface FolderKept {
  readonly entries: readonly KeptEntry[];
  readonly uncarried: readonly string[];
  readonly objects: ReadonlyMap<string, Uint8Array>;
  readonly slugs: readonly string[];
  readonly models: Readonly<Record<string, string>>;
}
/** The kept entries a copy into a folder carries. `copyFrom` streams a checked file instead of reading `source`. */
export interface KeptEntries {
  readonly names: readonly string[];
  readonly source: (name: string) => Promise<Uint8Array | null>;
  readonly copyFrom?: (name: string) => Promise<CheckedEntry | null>;
  readonly objects: ReadonlyMap<string, Uint8Array>;
  readonly slugs: readonly string[];
  readonly models?: Readonly<Record<string, string>>;
}
export function listKeptEntries(dir: string): Promise<KeptEntry[]>;
/** Checked and opened without following a symlink: `E-SYMLINK`, `E-SIN-MODELO` (absent), `E-ARGUMENTO` (not a kept name). */
export function readKeptEntry(dir: string, name: string): Promise<Uint8Array>;
export function keptFromPreserved(preserved: LilaPreserved): KeptEntries;                 // .lila → folder
export function keptFromFolder(dir: string, kept: FolderKept): KeptEntries;               // folder → folder
export function preservedFromFolder(dir: string, kept: FolderKept, document: ProjectDocument): Promise<LilaPreserved>; // folder → .lila

export interface WriteProjectOptions {
  readonly saveAs?: boolean;
  readonly overwrite?: boolean;
  readonly modelFile?: string;
  readonly diagramOnly?: boolean;
  readonly kept?: KeptEntries;                                // given: the write is a copy
}
export interface WriteProjectFsImpl { readonly rename?: (oldPath: string, newPath: string) => Promise<void> }
export interface WriteLilaOptions extends WriteProjectOptions {
  readonly beforeWrite?: (() => Promise<void>) | undefined;
  /** Left out: taken from the same project's archive being written over. `null`: none. */
  readonly preserved?: LilaPreserved | null | undefined;
}
export function readProjectFolder(dir: string, modelFile?: string): Promise<ProjectFolderRead>; // its `kept` is a FolderKept
export function readLilaFile(file: string):
  Promise<{ document: ProjectDocument; problems: readonly ProjectProblem[]; loose: boolean; preserved: LilaPreserved }>;
export function writeProjectFolder(dir: string, document: ProjectDocument, options?: WriteProjectOptions, fsImpl?: WriteProjectFsImpl): Promise<void>;
export function writeLilaFile(file: string, document: ProjectDocument, options?: WriteLilaOptions): Promise<void>;
```

`CheckedEntry` (`{ name, path, dev, ino }`: un archivo regular tal como se comprobó, y su identidad en
ese momento) lo exporta `projectIO.ts` pero aún no el índice del paquete; lo exporta #935.

- **El escritorio** (`apps/desktop/src/keptEntries.ts`): `SourceRegistry`, `readProjectKeeping`,
  `writeProjectKeeping`, `restoreSource`; `recovery.ts` tiene `RecoverySource`.
- **El navegador** (`apps/web/src/store/keptStore.ts`): `KeptStore`, `IndexedDbKeptStore`,
  `MemoryKeptStore`.
- **Orden del commit de carpeta**, tal como está (`writeProjectFolder`, leído). En una caída, el
  manifiesto en disco siempre nombra archivos que existen:

  | | En el sitio | Copia |
  | --- | --- | --- |
  | 1 | Archivos de proceso (modelos, escenarios), luego corridas | Las entradas conservadas que se llevan |
  | 2 | Objetos del catálogo y mapas | Archivos de proceso, luego corridas |
  | 3 | El manifiesto | Objetos del catálogo y mapas |
  | 4 | Archivos de un proyecto versión 1 que pasaron a `processes/` | Archivos que la copia no escribe bajo `catalog/` y los directorios reservados |
  | 5 | Archivos de objetos del catálogo y mapas borrados | El manifiesto |
  | 6 | — | Archivos de proceso que la copia no escribe; luego las filas 4 y 5 de «En el sitio» |

  Un proyecto versión 1 guardado en el sitio escribe su manifiesto con los archivos de proceso,
  antes de las corridas. `commitWithRollback` ejecuta la lista entera y la deshace si algo falla.
- **Una copia decide qué quitar por la identidad del archivo**, dispositivo e inodo, nunca por el
  nombre (`copyRemovals`): un archivo que acaba de escribir no se quita porque el destino lo listara
  con otra grafía.

### 14.2 Lo que hay que construir

Nombres y formas para que los issues enuncien su aceptación; no es código que exista. La mitad de
formato va en `packages/engine/src/project/attachments.ts`, apta para el navegador (#932, #934); la
mitad de disco, en `packages/engine/src/project-fs/` (#935–#937).

```ts
/** extension → mediaType. A Map: never a plain-object lookup (§ 3). */
export const ATTACHMENT_TYPES: ReadonlyMap<string, string>;
export const PREVIEWABLE: ReadonlySet<string>;              // png, jpg, jpeg, gif, webp
export const PREVIEW_BYTES = 20_971_520;                     // § 5.2
export const DEFAULT_LIMITS: { readonly attachmentBytes: 20_971_520; readonly repositoryBytes: 209_715_200 };
export const MAX_LIMIT = 1_073_741_824;                      // of each `limits` member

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
  | 'not-openable' | 'not-marked';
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

/** What is there: names and sizes only, from the ZIP directory or a directory listing. Same shape as KeptEntry. */
export interface AttachmentEntry { readonly file: string; readonly size: number }
/**
 * Un archivo `catalog/**/*.json`, de cualquier carpeta de tipo, que no se cargó, como texto (§ 4.3).
 * `text: null` cuando el texto no está disponible o no es fiable (ilegible, un enlace simbólico,
 * demasiado largo para una cadena, bytes dañados). Entonces, o cuando un texto contiene un carácter
 * NUL (UTF-16 leído como UTF-8), `settleAttachments` y `pruneAttachments` no eliminan nada.
 */
export interface UnloadedCatalogFile { readonly file: string; readonly text: string | null }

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

/**
 * For a caller that holds a LilaPreserved (an archive writer, the browser): `preserved` with the
 * entries of `remove` taken out and those of `staged` that `document` refers to put in, over an
 * entry of the same name. It compares nothing: the caller leaves out of `staged` an entry whose bytes
 * do not match its name when `preserved` has that name (`staged`, below).
 */
export function withAttachments(
  document: ProjectDocument, preserved: LilaPreserved,
  change: { readonly staged?: ReadonlyMap<string, Uint8Array>; readonly remove?: readonly string[] },
): LilaPreserved;

// Changes to what exists
export function decodeLilaArchive(bytes: Uint8Array, options?: { readonly attachments?: 'read' | 'skip' }): DecodedLila; // #932
// LilaPreserved gains, present only after 'skip' (§ 5.1): readonly skipped?: readonly AttachmentEntry[];
// encodeLila, writeLilaFile, keptFromPreserved: throw when given a LilaPreserved with `skipped`.
// ProjectFormatError gains: readonly reason?: 'inflated';   // with 'LILA-ARCHIVE-LIMIT', on read only (§ 10.1, #933)
// Every reader: the inflate bound and the overlap check of § 10.1. encodeLila: the same total (#933).
// createCatalogObject, updateCatalogObject, applyCatalogBatch, applyCatalogEdits: an `attachment`
//   member is `unknown-field` (§ 4.2, #934).
// deleteCatalogObject: unchanged; the writer settles the entries (`baseline`, below).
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

// projectIO.ts — a copy into a folder (§ 9.1, #981)
export const TEMP_SUFFIX_BYTES = 50;                         // `.prev-<pid of up to 7 digits>-<uuid>`
export const MAX_SEGMENT_BYTES = 205;                        // 255 − TEMP_SUFFIX_BYTES, of the last segment

// Both writers (#935). WriteLilaOptions extends WriteProjectOptions, so it gains them too.
export interface WriteProjectOptions {
  // …the members of § 14.1, and:
  /** Entry name of § 2.2 → its bytes, or a checked file to stream them from. */
  readonly staged?: ReadonlyMap<string, Uint8Array | CheckedEntry>;
  /** The document as last read from, or written to, this destination (§ 4.3, condition 1). */
  readonly baseline?: ProjectDocument | null;
  /** § 4.3, explicit clean-up: also remove the V5 entries. */
  readonly prune?: boolean;
  /** Runs in place before anything is written, with each entry the save may remove: the desktop copies them for undo (#948). Throwing refuses the save. */
  readonly beforeRemove?: (entries: ReadonlyMap<string, Uint8Array | CheckedEntry>) => Promise<void>;
}
export interface WriteReport {
  readonly attachmentsWritten: readonly string[];
  readonly attachmentsRemoved: readonly string[];
  readonly attachmentsNotIncluded: readonly string[];
  readonly attachmentsDamaged: readonly string[];
}
export function writeProjectFolder(dir: string, document: ProjectDocument, options?: WriteProjectOptions, fsImpl?: WriteProjectFsImpl): Promise<WriteReport>;
export function writeLilaFile(file: string, document: ProjectDocument, options?: WriteLilaOptions): Promise<WriteReport>;
```

Cómo se comportan los dos escritores con ellas:

- **`staged`.** Quien llama pasa toda entrada añadida en la sesión, y toda entrada que quitó un
  guardado de esta sesión, incluidas las de la limpieza. El escritor considera una solo si el
  documento que guarda se refiere a ella (§ 4.3). La escribe cuando el destino, o lo que lleva la
  copia, no la tiene, **o la tiene con bytes que no corresponden a su nombre** y los preparados sí;
  solo las entradas de `staged` se comparan así. Una entrada sustituida así está en
  `attachmentsWritten`, no en `attachmentsDamaged`. Un `CheckedEntry` se copia en flujo desde el
  archivo que se comprobó, nunca desde lo que su ruta nombre después. Así vuelve también una entrada
  cuando se deshace una retirada.
- **Un archivo preparado que el guardado necesita y no puede leer** — ya no está en la carpeta de
  preparación — hace que se rechace el guardado: `LILA-ATTACHMENT`, `unreadable`. El mensaje da su
  `name` y los documentos que lo usan, no el nombre de la entrada, que es un hash. No se escribe
  nada y el documento sigue abierto; añadir otra vez el archivo, o quitar el adjunto, permite
  guardar.
- **`baseline`.** Un guardado en el sitio quita lo que permite `settleAttachments`. Sin `baseline`,
  o con `null`, no quita nada: quien llama sin conocer esta opción se comporta como hoy.
- **`prune`.** Un guardado en el sitio quita además las entradas que nombra `pruneAttachments`, bajo
  el mismo listado nuevo.
- **Una copia ignora `baseline` y `prune`**: el § 4.3 no quita nada en ella. Para
  `writeProjectFolder` una copia es una llamada con `kept`; para `writeLilaFile`, una con
  `preserved`, o sobre cualquier cosa que no sea el archivo del mismo proyecto.
- **`WriteReport`**, cada lista con nombres de entrada en el orden del § 2.7. `attachmentsWritten`:
  en el sitio, las entradas que añadió o sustituyó este guardado; en una copia, toda entrada del
  § 2.2 que escribió. `attachmentsRemoved`: las entradas que quitó el § 4.3; siempre vacía en una
  copia. `attachmentsNotIncluded`: las entradas que nombra un campo válido y que el resultado no
  tiene. `attachmentsDamaged`: las entradas a las que este guardado calculó el hash o midió y que no
  son lo que dice un campo (V3, V4). Guardar un diagrama suelto (`diagramOnly`) informa cuatro
  listas vacías.
- **Orden del commit en una carpeta.** Las entradas de adjunto nuevas y las sustituidas van primero,
  antes de la fila 1 del § 14.1, para que una caída deje como mucho una entrada sin referencias; las
  quitadas van al final, después del manifiesto y del listado nuevo del § 4.3, hecho dentro del
  commit, por el mismo `commitWithRollback`. Si ese listado encuentra un archivo que se refiere a
  una entrada, la entrada se queda.

Canales del escritorio (`apps/desktop/src/bridge.ts`). Ningún argumento es una ruta ni un nombre
de archivo:

```ts
/** `dir`: the already-authorized project path, or null for a repository never saved. */
interface AttachmentTarget { readonly project: string; readonly dir: string | null; readonly id: string; readonly sha256: string }

// lila:stageAttachment — the dialog, the checks and the copy happen in the main process
stageAttachment(request: { readonly project: string; readonly dir: string | null; readonly id: string }): Promise<AttachmentRef | null>;
// lila:openAttachment — resolves once the file was handed to the operating system; `not-marked` when it could not be marked
openAttachment(target: AttachmentTarget): Promise<void>;
// lila:exportAttachment — null when the dialog was cancelled; `marked`: the downloaded-file mark of § 16 was set
exportAttachment(target: AttachmentTarget): Promise<{ path: string; marked: boolean } | null>;
// lila:readAttachment — raster images up to PREVIEW_BYTES only
readAttachment(target: AttachmentTarget): Promise<Uint8Array>;
// lila:readProject / lila:openRecent — the answer gains
readonly attachments?: readonly AttachmentEntry[];
// lila:writeProject — resolves to a WriteReport instead of nothing, with the same `attachments` after the save (#948)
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
  estructura paralela. En una carpeta `FolderKept` lista las entradas y tiene los bytes de los
  objetos y mapas cargados, y una copia lee las entradas cuando las necesita.
- Las entradas conservadas de una carpeta son archivos regulares: un enlace simbólico bajo un
  directorio reservado, o un directorio reservado que lo es, se excluye y se informa, como uno bajo
  `catalog/` (ejecutado).
- **El vigilante del escritorio** (`relevantProjectFile` en `apps/desktop/src/projectWatcher.ts`)
  hoy cuenta `catalog/<type>/*.json`, `maps/*.json`, modelos, escenarios y el manifiesto (leído).
  Con este contrato una entrada del § 2.2 es también un archivo del proyecto (#938), así que un `git
  pull` que trae un adjunto ofrece la recarga; una entrada que Lila misma escribe o quita en un
  guardado, no (#948).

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
- **`attach`** lee `--file` como el § 5.2 lee el archivo que devolvió el diálogo: se abre una vez, un
  archivo regular o `unreadable`, el límite aplicado a los bytes que de verdad se leen. Un enlace
  simbólico se sigue, porque lo escribió el usuario; `name` es el nombre base del propio enlace.
- **`extract` y `project copy` nunca destruyen un archivo por sorpresa.** Un `--out` que existe
  necesita `--force` (la opción que ya tiene la CLI; `overwrite` en el § 14.2), contenga lo que
  contenga. El propio proyecto se rechaza como destino incluso con `--force`, decidido por la
  identidad del archivo (dispositivo e inodo), así que también se rechaza otra grafía, un enlace
  duro o un enlace simbólico a él. Nunca se escribe a través de un enlace simbólico en `--out`. Un
  `extract --out` que nombra una carpeta escribe `safeExportName` dentro de ella.
- `extract` es la salida de un comando, no un archivo abierto desde la app: no lleva la marca de
  archivo descargado (§ 16).
- **Códigos.** `LILA-ARCHIVE-LIMIT`, `LILA-ARCHIVE-DAMAGED` y `LILA-NAME-CLASH` son
  `ProjectFormatError`, y hoy están en `CODES` de `lilaFile.ts` como `E-LIMITE-ARCHIVO`,
  `E-ARCHIVO-DANADO` y `E-NOMBRE-DUPLICADO`. `LILA-ATTACHMENT` es
  una clase de error nueva, que se traduce a `E-ADJUNTO` al lado de `CATALOG_CODES` (que tiene por
  clave `CatalogErrorCode` y se queda como está).

## 16. Seguridad

Un adjunto, su nombre y el archivo que lo trae pueden venir de cualquiera. En resumen:

| El formato garantiza | Toda aplicación debe | Fuera de alcance |
| --- | --- | --- |
| Un nombre de entrada es un hash y una extensión corta: nunca una ruta ni un nombre reservado (§ 2.2, § 3) | No usar nunca el `name` guardado como ruta ni para elegir un programa (§ 2.3) | Si un archivo es malicioso |
| Los bytes se pueden comprobar contra el documento que los nombra (§ 8) | Comprobarlos antes de entregarlos, y rechazar si difieren | Quién añadió un archivo, y las firmas: un hash prueba los bytes, no su autor |
| Un archivo fuera de los límites del § 10.1 no es un `.lila` válido | Rechazarlo antes de inflar nada, y no tocarlo nunca | Los archivos comprimidos dentro de un adjunto (un `.docx` es un ZIP; Lila no lo abre) |
| Una versión que no conoce la versión 3 no lo puede abrir (§ 12) | Escribir versión 3 siempre que haya un adjunto | Lo que hace una versión vieja cuando sustituye un archivo que no puede leer |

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
  - solo se abren extensiones de la lista: no tiene ejecutables, scripts, accesos directos ni
    formatos de archivo comprimido. **Eso no es «nada puede ejecutarse».** Un programa puede
    ejecutar lo que hay dentro de un archivo de la lista: un `odt`, `ods` u `odp` puede llevar
    macros, y un `svg` suele abrirse en un navegador, que corre su script desde una dirección
    `file:`. Para eso está la marca de abajo;
  - el renderer envía un id de documento y un hash, nunca un nombre ni una ruta (§ 5.2); el
    proceso principal construye la ruta él mismo: una carpeta nueva bajo el directorio temporal del
    sistema, más `safeExportName`, cuya extensión es siempre la de la entrada — así que un `name`
    como `report.pdf.exe`, o uno con un cambio de dirección a derecha-izquierda, no puede cambiar
    qué programa abre el archivo;
  - el archivo se escribe después de verificar su hash, se marca como descargado, y solo entonces
    pasa a solo lectura, sin permiso de ejecución; la carpeta temporal se quita cuando se cierra la
    app;
  - el cierre no espera a una apertura ni a una exportación en curso: se interrumpe y se quita su
    copia parcial, y un archivo que ya estuviera en el destino elegido queda como estaba;
  - los formatos de Office con macros o antiguos no están en la lista (RM-01 § 6); un `docx` o un
    `xlsx` puede llevar aun así enlaces externos y un `pdf` puede llevar script, de lo que se
    ocupa el programa que los abre — la app muestra el nombre, el tamaño y el origen (el
    repositorio) del archivo y nada más.
- **La marca de archivo descargado** (#939). Para el sistema operativo, un archivo que escribe Lila
  es un archivo local que hizo el usuario. Uno que vino dentro de un repositorio no nació aquí, así
  que el escritorio marca como descargados tanto la **copia temporal que abre** como el **archivo
  que exporta**, igual que un navegador; el sistema y Office los tratan entonces con la cautela que
  tienen para uno (Gatekeeper, Vista protegida):
  - macOS: el atributo extendido `com.apple.quarantine`, con el valor
    `0081;<hora Unix en hexadecimal>;Lila Modeler;`. El sistema acepta ahí cualquier texto
    (ejecutado), así que un valor equivocado no da error. Se pone antes de que el archivo pase a solo
    lectura: en un archivo con modo 400 se rechaza (ejecutado);
  - Windows: un flujo de datos alternativo `Zone.Identifier` con `[ZoneTransfer]` y `ZoneId=3`. No se
    probó en una máquina Windows para este contrato;
  - Linux no tiene esa marca, y no se pone ninguna: ninguna de las dos operaciones informa de un
    fallo;
  - en el navegador, una descarga la marca el propio navegador.

  Se pone a través del sistema de archivos o ejecutando directamente la herramienta del sistema,
  nunca con una shell. **Si no se puede poner**, abrir se rechaza con el motivo `not-marked`, no se
  abre nada, y el texto dice que se use «Guardar una copia»; una exportación conserva el archivo y
  resuelve con `marked: false`, y la app dice que la copia no está marcada como descargada. `lila
  catalog extract` no pone ninguna marca: escribe donde se lo dijo una persona o un script, como
  hace `unzip`.
- **Abrir en el navegador es una descarga**: un `<a download>` sobre una URL de `Blob`, con
  `safeExportName`. La app nunca navega a un adjunto ni lo abre en una pestaña de su propio origen,
  donde un archivo HTML o SVG correría con el almacenamiento de la app. El `Blob` de una descarga
  lleva el tipo `application/octet-stream`.
- **Los nombres de archivo son datos, y un repositorio recibido puede traer cualquiera.** Nunca se
  rechazan al leer (§ 2.3); `safeExportName` es total y se aplica allí donde un nombre sale del
  repositorio. En la app un nombre se muestra como texto, sin caracteres de control ni
  bidireccionales.
- **Los nombres de entrada** son seguros por gramática, y `assertSafeEntryName` (`lila.ts`) sigue
  rechazando `..`, rutas absolutas, letras de unidad y barras invertidas en cualquier archivo
  (ejecutado). Una entrada ZIP marcada como enlace simbólico es un dato como cualquier otro: una
  copia a una carpeta escribe un archivo regular con su contenido (ejecutado).
- **Los archivos hostiles** — tamaños que mienten, muchos registros sobre una entrada, entradas que
  inflan sin fin, nombres que ninguna carpeta puede tener — los rechazan el § 10.1 y el § 9.1 antes
  de inflar o escribir nada.
- **Un proyecto de carpeta también es una carpeta ajena.** Los enlaces simbólicos de dentro nunca se
  siguen, ni al leer (§ 5.2) ni al escribir (§ 9.1).
- **La carpeta de preparación** se nombra con un hash, nunca con el id del proyecto (§ 3).
- **Las exportaciones nunca incrustan contenido de adjuntos** (§ 9.2).
- **Sin análisis.** Lila no revisa los adjuntos en busca de malware; un repositorio recibido de
  otra persona trae lo que ella haya puesto.
- **Datos personales.** Un archivo lleva lo que su programa escribió en él — nombres de autores,
  comentarios, cambios registrados, el lugar donde se tomó una foto — y Lila lo pasa sin cambios: ni
  lo busca ni lo quita, porque los bytes deben coincidir con su hash. Compartir el `.lila` lo
  comparte. La forma de dejar fuera los archivos es «Guardar una copia sin archivos adjuntos…» (§
  9.3). De lo suyo, Lila guarda solo el nombre base del archivo (§ 2.1), nunca la carpeta de la que
  vino, el usuario ni una fecha.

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
- Análisis de malware, inspección de contenido, detección del tipo por contenido, y quitar los
  metadatos de un archivo.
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

Cada una tiene un valor recomendado; el contrato está escrito con él, y la épica #913 construye con
los valores recomendados hasta que el dueño diga otra cosa. La decisión 7 la añadió ADR-038.

1. **Techo de `limits`.** RM-01 permite hasta 4.294.967.295 bytes por miembro. La evidencia
   (§ 10.1): un archivo de 2.147.483.648 bytes o más no lo pueden leer el motor, la CLI, el
   servidor MCP ni el escritorio — Node rechaza el archivo — y hoy un guardado sobre uno así lo
   destruye; un archivo de más de 4 GiB o de 65.535 entradas se escribe ilegible. Así que el
   `.lila` entero debe quedar por debajo de 2 GiB, con adjuntos, modelos, corridas y demás
   entradas conservadas juntos. («Hoy» es 1.0.x y 2.0.0-alpha.2; el § 10.1 rechaza las dos cosas
   desde #814.) **Recomendado: 1 GiB (1.073.741.824) para cada miembro**, que deja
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
7. **Cuánto puede ocupar un `.lila` una vez descomprimido** (§ 10.1). Cualquier cota rechaza también
   un proyecto real que se comprima muy bien. **Recomendado: 2 GiB**, la cota que ya tiene su
   archivo (`ARCHIVE_BYTES`). El archivo rechazado está intacto y se abre como proyecto de carpeta
   una vez descomprimido. El valor es barato de cambiar solo hasta que se publica. Subirlo después
   produce archivos que la versión anterior rechaza; bajarlo después rechaza archivos que antes
   abrían. «Rechazar solo lo que no está ya abierto», que nunca impediría un guardado, se consideró y
   falla: Lila escribiría un archivo que no puede volver a abrir. La cota no protege a un teléfono ni
   a una pestaña del navegador de un archivo justo por debajo: 600 MiB de ceros en 0,6 MB abren y se
   quedan en memoria (ejecutado por el revisor de este contrato).

Las cuatro decisiones de RM-01 § 10 siguen como están.

## 20. Promesas que el código actual no puede cumplir

Lo que este contrato exige y necesita un mecanismo que hoy no existe, y el issue que lo construye. Los
tamaños son S (horas), M (uno o dos días), L (varios días), para un autor con pruebas.

**Las entradas conservadas sobreviven a todo camino de guardado** (el requisito previo; § 9.1,
§ 10.1, § 11): construido, por #814 (los límites del archivo, un guardado sobre un archivo
ilegible), #815 y #816 (copias desde y hacia carpetas, bytes originales, nombres que chocan), #817 (el origen
en el escritorio, la recuperación) y #818 y #819 (el almacén del navegador y su pregunta antes de un
guardado con pérdida). El lector de #845 rechaza los archivos dañados. Lo que queda:

| Requisito | Mecanismo que falta | Tamaño |
| --- | --- | --- |
| Ninguna entrada se pierde por su nombre (§ 3) | `readZip` reúne las entradas en un objeto sin prototipo, para que `__proto__` sobreviva (#933) | S |
| Ninguna entrada se pierde por su nombre (§ 10.1) | Los lectores rechazan dos registros con el mismo nombre (#933) | S |
| No se descartan bytes en silencio (§ 10.1) | Una línea en `problems` para un registro que contiene bytes con un nombre que termina en `/` (#933) | S |

**Adjuntos:**

| Requisito | Mecanismo que falta | Tamaño |
| --- | --- | --- |
| El campo se entiende: estados, `problems`, límites, nombres seguros (§ 2) | `project/attachments.ts` (#932) | M |
| Un archivo no puede reservar más de 2 GiB, mida lo que mida (§ 10.1) | El total y la comprobación de solapes en los lectores, el total en `encodeLila`, `reason: 'inflated'` y sus textos (#933, #940) | S–M |
| Una copia a una carpeta rechaza nombres que ninguna carpeta puede tener (§ 9.1) | La comprobación en el plan de copia, con `MAX_SEGMENT_BYTES` (#981) | S |
| Los dos escritores reciben entradas preparadas, verifican en una copia y dicen qué hicieron (§ 14.2) | `staged`, `baseline`, `prune`, `WriteReport` (#935) | M |
| El renderer sabe qué entradas de adjunto están presentes (§ 5.2) | `attachments` en la respuesta de `lila:readProject`/`lila:openRecent` (#938) | S |
| Un guardado en el sitio quita solo lo que permite el § 4.3 | `settleAttachments` (#934), la lectura de los archivos de catálogo no cargados, el listado nuevo dentro del commit de carpeta (#935); en el escritorio, un documento base por origen (#948) | M |
| Añadir un archivo en el escritorio (§ 5.2) | Una carpeta de preparación en `userData` con su índice de preparación con clave (id de documento, `sha256`), `lila:stageAttachment`, sus mitades de preload y de `DesktopStore`, la limpieza al cerrar y al arrancar (#938) | M |
| Abrir, exportar uno y previsualizar en el escritorio | `lila:openAttachment`, `lila:exportAttachment`, `lila:readAttachment`, con la búsqueda del § 5.2 en el proceso principal (`dir: null` saltándose `requireAuthorizedDir`); el primer uso de `shell.openPath`; una carpeta temporal que se quita al cerrar (#939) | M |
| Lo que abre o exporta el escritorio se marca como descargado (§ 16) | Poner `com.apple.quarantine` y `Zone.Identifier`; el motivo `not-marked` (#939) | S |
| `lila:writeProject` informa de lo que le falta a una copia | Su resultado pasa de nada a un informe; `DesktopStore.saveProject` y quienes lo llaman (#948) | S |
| `create`/`update_catalog_object` rechazan `attachment` por MCP con el texto del motor | El rechazo del motor (#934), y esquemas de entrada de MCP que declaran el miembro (son estrictos y hoy lo rechazan ellos; #936) | S |
| El visor no infla los adjuntos (§ 9.2) | La opción `attachments: 'skip'` de `decodeLilaArchive` (#932), y el visor usándola (#944) | S |
| Deshacer después de un guardado que quitó una entrada (§ 4.3) | El almacén de bytes de la sesión conserva las entradas quitadas hasta el cierre: una copia a preparación antes de quitar y un registro del índice de preparación por id de documento (escritorio), el mapa en memoria (navegador) | S, dentro de #948 y #940 |
| Los cambios externos en `attachments/` ofrecen la recarga | `relevantProjectFile` (#938) | S |
| «Guardar una copia sin archivos adjuntos…» (§ 9.3) | Una escritura que no pasa a ser el repositorio abierto: una opción `copy` de `lila:writeProject` (el renderer no puede construir la copia: en el escritorio no tiene las entradas conservadas), y un comando (#945) | S–M |
| Una pantalla para cambiar `limits` | Una superficie de ajustes del repositorio, que no existe | M; no se exige |

**Fuera de este contrato:**

| Requisito | Mecanismo que falta | Tamaño |
| --- | --- | --- |
| Los archivos bajo `catalog/` o `processes/` que una carpeta no sabe que conserva los lleva una copia (§ 9.1) | Un lector de carpeta que los liste; hasta entonces el hueco está documentado en `PROJECT_FORMAT.md` | S |
| Una carpeta reservada con otras mayúsculas (`Attachments/<sha256>.pdf`, `Catalog/document/x.json`; solo la tiene un archivo hecho a mano) sigue siendo una entrada conservada tras una copia a una carpeta en macOS | Una regla en el plan de copia. Hoy no produce ningún choque, y la carpeta se vuelve a leer con ella como adjunto, o como objeto cargado (ejecutado por el revisor de este contrato) | S |
| Un `.lila` de 2 GiB o más | Un lector de archivo que tome el archivo por trozos, y su equivalente en el navegador | L |
| RM-01 § 9.3: 400 MB de memoria del renderer con el repositorio abierto, en el navegador — en riesgo por lectura del código, no medido (§ 5.3) | Si la medida falla: lectura perezosa del archivo (conservar el `File`, leer entradas por trozos) y un escritor que reutilice las entradas intactas | L |
| RM-01 § 9.3: Guardar en 3 s / 5 s con 200 MB de adjuntos | Nada, si la medida en el hardware de referencia se cumple; si no, el mismo escritor | Desconocido hasta medir |

No hace falta ninguna dependencia nueva en tiempo de ejecución: SHA-256 es `crypto.subtle`
(navegador y Node) o `crypto` de Node, y el ZIP sigue siendo fflate.

## 21. Entregas sugeridas (no normativo)

Archivos calientes, donde dos entregas no deben correr en paralelo: `apps/web/src/App.tsx`,
`apps/web/src/PropertiesPanel.tsx`, `apps/web/src/strings.en.ts`, `apps/web/src/strings.es.ts`,
`apps/web/src/app.css`.

Las entregas 1–4 eran el requisito previo — **las entradas conservadas sobreviven a todo camino de
guardado** — al que la decisión 5 condiciona una publicación y del que depende RM-02. Están
**hechas**. Las entregas 5–14 están abiertas, en la épica #913.

| # | Entrega | Tamaño | Issues | Dónde, y notas |
| --- | --- | --- | --- | --- |
| 1 | Seguridad del archivo: los límites del § 10.1 al escribir y al leer, el rechazo de un guardado en el sitio sobre un archivo ilegible, `writeLilaFile` sobre el mismo proyecto conservando sus entradas | S–M | **Hecha:** #814 | Motor. El rechazo de los archivos dañados llegó después, en #845 |
| 2 | Copias de carpeta: entradas conservadas listadas, leídas, colocadas y llevadas; bytes originales; `LILA-NAME-CLASH` | M | **Hecha:** #815, #816 | Motor |
| 3 | Escritorio: el contenedor de origen de cada proyecto, `recovery-source.json` y su restauración | M | **Hecha:** #817 | Escritorio |
| 4 | Navegador: el almacén en IndexedDB, Guardar tras una recarga, la pregunta cuando faltan entradas | M–L | **Hecha:** #818, #819 | `apps/web/src/store/`, `project.ts` |
| 5 | El modelo de adjuntos: gramática, validación V1–V8, `attachmentIndex`, `limitsOf` y el techo de 1 GiB, `safeExportName`, `attachments: 'skip'` | M | #932 | Solo motor |
| – | Seguridad del contenedor: la cota de inflado, registros que se solapan o se repiten | M | #933 | Solo motor. Comparte `lila.ts` con #932 |
| – | Nombres que una carpeta no puede tener, rechazados antes de copiar | S | #981 | Solo motor. Antes de #935, que comparte `projectIO.ts` |
| 6 | Operaciones: `attachFile`, `detachFile`, `settleAttachments`, `pruneAttachments`, el rechazo de `attachment` (#934); los dos escritores con `staged`, `baseline`, `prune` y el informe (#935) | M + L | #934, #935 | Solo motor. Tras la 5 |
| 7 | CLI y MCP: `catalog attach|detach|extract|attachments`, los resúmenes, los esquemas de MCP (#936); `project copy`, `project limits` (#937); `docs/CLI.md`, `docs/MCP.md` | M + S | #936, #937 | Motor y `packages/mcp`. Tras la 6 |
| 8 | Escritorio: la carpeta de preparación, la presencia y el vigilante (#938); el guardado, el informe, deshacer y la recuperación (#948); abrir, exportar, leer y la marca de archivo descargado (#939) | L | #938, #948, #939 | **Necesita escritorio.** Tras la 6, en ese orden. Caliente: `strings.*`; #948 también `App.tsx` |
| 9 | Navegador: el almacén de bytes de la sesión con archivos preparados, la descarga de un archivo, el texto de un archivo demasiado grande para descomprimir | M | #940 | `apps/web/src/store/`. Tras la 8 |
| 10 | La ficha del documento: añadir, sustituir, quitar, estados (#941); abrir, exportar, la vista previa de imagen (#942) | M + S | #941, #942 | Tras la 9. Caliente: `App.tsx`, `strings.*`, `app.css` |
| 11 | Una marca en los documentos que tienen archivo, en los selectores | S | #943 | Caliente: `strings.*`, `app.css` |
| 12 | El visor se salta los adjuntos | S | #944 | `Visor.tsx`, `project.ts` |
| 13 | «Guardar una copia sin archivos adjuntos…», «Quitar los adjuntos sin referencias» | S–M | #945 | **Necesita escritorio** para la copia. Caliente: `App.tsx`, `strings.*` |
| 14 | Medir el § 10.2, la memoria del navegador y el tamaño que puede leer una pestaña | S | #946 | Cierra la aceptación de rendimiento; puede abrir los mecanismos del § 20 |

Las entregas de escritorio y web van de una en una: #938, #948, #939, #940, #941, #942, #943, #944,
#945 y luego #946. Los adjuntos pasan a ser utilizables con la entrega 10.

## 22. Ediciones propuestas a los documentos compartidos

Propuestas por ADR-036 y aplicadas desde entonces, salvo `PROJECT_FORMAT.md`, que dice «Attachments
are not part of this version» hasta que lo cambie #936. ADR-038 añadió la última frase de los puntos
de RM-01 § 6 y § 8. En resumen:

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
  compartido» (la regla del § 4.3), Tipos (un archivo vacío se rechaza). Un `name` con otra extensión
  que `file` no es inválido, y en el navegador un archivo añadido está solo en memoria hasta Guardar.
- **RM-01 § 7:** la copia de recuperación anota su origen (`recovery-source.json`); Navegador y
  Recuperación en el navegador describen el espejo más el almacén de bytes.
- **RM-01 § 8:** `E-LIMITE-ARCHIVO` y `E-NOMBRE-DUPLICADO` se suman a los códigos nuevos;
  `E-ADJUNTO` tiene motivos. Se les suma `E-ARCHIVO-DANADO`, y `E-LIMITE-ARCHIVO` también significa
  «demasiado grande una vez descomprimido».
- **RM-01 § 9.3:** no cambia ningún número. El presupuesto de memoria sigue en pie; el riesgo del
  navegador queda anotado para el ticket que cierre la aceptación de rendimiento.
- **`PROJECT_FORMAT.md`:** «Attachments are not part of this version» y el sitio de `attachments/`
  entre los nombres reservados, cuando el código exista — nunca antes; y la frase sobre qué lleva
  «Guardar como», que hoy está incompleta.
- **`DECISIONS.md`:** ADR-036, enmendada por ADR-038.

## Dónde estará el código

Las entradas conservadas están construidas: `lila.ts` y `zip.ts` en `packages/engine/src/project/`,
`projectIO.ts` y `lilaFile.ts` en `packages/engine/src/project-fs/`, `keptEntries.ts` y
`recovery.ts` en `apps/desktop/src/`, `store/keptStore.ts` y `project.ts` en `apps/web/src/` (§
14.1).

Los adjuntos aún no. `packages/engine/src/project/attachments.ts` (el modelo, el índice, las
operaciones; apto para el navegador), `packages/engine/src/project/lila.ts` y `zip.ts` (la cota de
inflado, la opción `skip`), `packages/engine/src/project-fs/attachments.ts`, `projectIO.ts` y
`lilaFile.ts` (la mitad de disco), `packages/engine/src/cli-catalog.ts` (los comandos),
`apps/desktop/src/attachments.ts`, `bridge.ts`, `main.ts`, `keptEntries.ts`, `recovery.ts` y
`projectWatcher.ts` (los canales, la carpeta de preparación, la base, el vigilante),
`apps/web/src/store/` y `project.ts` (el almacén de bytes), `apps/web/src/CatalogPanel.tsx` (la
ficha). El `core/` del motor queda libre de código de adjuntos.
