# Adjuntos (RM-04): los bytes de un archivo dentro de un repositorio

> Leer en: [English](../ATTACHMENTS.md).

**Estado:** propuesto el 2026-12-07 (ADR-036); el contrato del trabajo de adjuntos del plan
organizacional. **Nada de este documento está implementado salvo lo que dice «hoy».** Convierte los
§ 1.2, § 1.5, § 5 y § 6 de [el contrato del repositorio](REPOSITORY_CONTRACT.md) (RM-01) en algo que
se puede construir sobre el código tal como está en 2.0.0-alpha.2, donde el lote A1 no construyó el
diseño de almacenamiento de RM-01 (ni almacén de conjuntos de cambios ni copia de trabajo en
IndexedDB). El § 22 dice qué frases de RM-01 siguen en pie y cuáles cambian. Los contratos hermanos
son mapas (RM-02, ADR-034, `docs/MAPS_FORMAT.md`) y tipos de catálogo (RM-03, ADR-035,
`docs/CATALOG_TYPES.md`); este es dueño de la mecánica de los bytes de archivo y de nada de lo suyo.

**Debe**, **no debe** y **puede** son normativos. «La app» es la app web y la de escritorio por
igual; «el motor» es `@lila-modeler/engine` (y, a través de él, la CLI y el servidor MCP). «Hoy» es
`origin/lote/a1-v2` en 2.0.0-alpha.2; «1.0.x» es 1.0.2 en `origin/main`. Lo marcado **(ejecutado)**
se comprobó corriendo el motor compilado de esa versión sobre archivos y carpetas hechos a mano; lo
marcado **(leído)** sale de leer el código que se nombra al lado.

## 1. Qué es un adjunto

- Un adjunto son **los bytes de un archivo, propiedad de un objeto `document`** del catálogo. Solo
  los objetos `document` llevan bytes (decisión 2 del orquestador). Un rol, un sistema, un riesgo,
  un control, un proceso, un elemento BPMN o un mapa que necesita un archivo se refiere a un objeto
  `document` por su id; ninguno nombra jamás una entrada de `attachments/`.
- **Un adjunto por documento** (RM-01 § 6 sigue en pie). Un documento con varios archivos son varios
  objetos documento. Es también lo que documenta ADONIS: un «Referenced document» por objeto
  Document (§ 17). El nombre de campo `attachments` (plural) queda reservado en los objetos
  `document` para que un contrato posterior pueda añadir una lista sin chocar.
- Un documento sin adjunto es solo metadatos, o una `url`. `url` y `attachment` pueden estar los
  dos: el enlace es donde vive el documento, el adjunto es la copia que viaja.
- Los bytes viven en una entrada, `attachments/<sha256>[.<ext>]`, direccionada por contenido e
  inmutable (§ 2.2). El campo `attachment` del documento guarda los metadatos (§ 2.1).
- Un adjunto hace que el repositorio sea **versión 3**; no hace falta una versión nueva (§ 12).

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
  ese punto no es el primer carácter y cumplen `^[a-z0-9]{1,10}$`; si no, no hay extensión. No se
  normaliza (`jpeg` se queda `jpeg`). Solo está para que una persona pueda abrir el archivo desde
  una carpeta; la identidad es el hash.
- **Se deduplica por nombre de entrada.** Dos documentos cuyos archivos tienen los mismos bytes y la
  misma extensión comparten una entrada. Los mismos bytes con otra extensión son otra entrada.
- **Inmutable.** Una entrada nunca se reescribe. Un archivo distinto es una entrada distinta.
- En un `.lila` una entrada de adjunto va **almacenada, sin comprimir** (nivel 0), con la fecha fija
  de todas las entradas. Hoy `encodeLila` ya lo hace con todo nombre bajo `attachments/`
  (ejecutado).
- Un nombre bajo `attachments/` que no cumple la gramática (`attachments/notes.txt`,
  `attachments/2026/x.pdf`) **no es un adjunto**: se conserva byte a byte como cualquier entrada
  que esta versión no entiende, se informa (§ 2.6), nunca cuenta en los límites y nunca se quita.

### 2.3 El nombre del archivo

`name` es lo que ve el usuario y como se llama una copia exportada. Al añadir un archivo se toma su
nombre base tal cual y se **rechaza** (`E-ADJUNTO`, motivo `name`) cuando, tras normalizarlo a
Unicode NFC, está vacío, pasa de 255 bytes en UTF-8, o contiene `/`, `\`, un carácter por debajo de
U+0020, U+007F o un control bidireccional (U+202A–U+202E, U+2066–U+2069). No se rechaza nada más:
un nombre que Windows no aceptaría (`CON.pdf`, `a:b.pdf`, un punto final) es válido en el
repositorio, porque el repositorio nunca usa `name` como ruta.

`name` se convierte en ruta en un único sitio, cuando se escribe una copia fuera del repositorio
(abrir, exportar uno). Ahí se usa `safeExportName` (§ 14): el nombre con cada carácter que Windows
rechaza (`< > : " / \ | ? *`) sustituido por `_`, sin puntos ni espacios finales, con un nombre de
dispositivo reservado (`con`, `prn`, `aux`, `nul`, `com1`–`com9`, `lpt1`–`lpt9`, con o sin
extensión) precedido de `_`, y el resultado cortado a 150 caracteres conservando la extensión. El
`name` guardado no cambia por esto.

`name` no se puede editar en esta versión: para cambiarlo, se sustituye el adjunto.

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

- Se acepta un archivo cuando la extensión de su nombre (§ 2.2) está en la lista. Sin extensión se
  rechaza (motivo `no-extension`); con cualquier otra, también (motivo `type-not-allowed`).
- El contenido **nunca se inspecciona** para decidir el tipo: un `.pdf` que no es un PDF se guarda
  como `.pdf` y lo abre lo que el sistema operativo use para `.pdf`.
- Un adjunto que ya está en un repositorio y cuya extensión no está en la lista (una edición a
  mano, una versión posterior con una lista más larga) se conserva, se lista y se puede exportar,
  pero no se abre ni se previsualiza. Su `mediaType` se conserva como esté escrito.

### 2.5 Límites

El `limits` opcional del manifiesto (RM-01 § 1.2) sigue en pie, con un cambio (el techo, § 10.1):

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
  gramática del § 2.2 y están en el contenedor o preparadas para él, cada entrada una vez la
  compartan los documentos que la compartan, **referenciada o no** (una entrada sin referencias
  sigue ocupando el archivo). Las entradas ausentes (§ 4.2) y los nombres fuera de la gramática no
  cuentan.
- **Qué se comprueba.** Solo al añadir: un archivo mayor que `attachmentBytes` se rechaza (motivo
  `too-large`); uno cuya entrada aún no está en el repositorio y llevaría el total por encima de
  `repositoryBytes` se rechaza (motivo `repository-full`). Un archivo cuya entrada ya existe no suma
  nada al total.
- **Los límites nunca quitan nada** (RM-01 § 1.2 sigue en pie). Un repositorio por encima de sus
  límites se abre, se guarda y se convierte con normalidad.
- **Techo de cada miembro: 2.147.483.648 (2 GiB)**, no los 4.294.967.295 de RM-01 (el § 10.1 explica
  por qué el valor mayor no se puede cumplir; decisión del dueño 1 del § 19). Hoy `checkLimits`
  (`packages/engine/src/project/lila.ts`) acepta hasta 4.294.967.295 (ejecutado: un miembro no
  válido se informa en `problems`, se conserva y se vuelve a escribir).
- Hoy no hay pantalla para cambiar `limits`, y este contrato no exige ninguna: el miembro se edita
  a mano o con la CLI (§ 15). Una pantalla de ajustes es una entrega posterior y opcional (§ 21).

### 2.6 Validación y diagnósticos

Leer nunca rechaza un repositorio por un adjunto. Cada regla tiene un resultado estable:

| # | Situación | Resultado | Dónde se ve |
| --- | --- | --- | --- |
| V1 | `attachment` no es un objeto, falta un miembro o es de otro tipo, `sha256` o `size` fuera de la gramática, o `file` no es la ruta derivada de `sha256` y `name` | El documento **se carga**; el estado de su adjunto es `invalid`; el campo se conserva como esté escrito. `problems`: `catalog/document/<id>.json` — `"attachment" is not valid: <why>. The document is loaded without a usable attachment; the field is kept as is.` | `problems` (el informe de apertura de la app, `get_project`), la ficha del documento |
| V2 | El campo es válido y la entrada no está | Estado `missing`: «no incluido en esta copia». **No** es una línea de `problems` ni un aviso de lint: es un estado normal (§ 9.3). | La ficha del documento, `lila catalog show`, el resumen de adjuntos de `lila project show` |
| V3 | La entrada está y su longitud no es `size` | Estado `damaged`. `problems`: `attachments/<name>` — `holds <n> bytes, not the <m> that document <id> declares; kept as is, not opened.` | `problems`, la ficha del documento |
| V4 | El hash de la entrada no es `sha256` cuando se leen los bytes (§ 8) | La lectura se rechaza: `E-ADJUNTO`, motivo `hash-mismatch`; estado `damaged` durante la sesión; la entrada se conserva tal cual. | La operación que la leyó (abrir, exportar, copiar) y luego la ficha del documento |
| V5 | Una entrada de la gramática a la que no se refiere ningún documento cargado | Se conserva. `problems`: `attachments/<name>` — `no document refers to this attachment; kept as is.` | `problems`, el resumen de adjuntos |
| V6 | Un nombre bajo `attachments/` fuera de la gramática | Se conserva. `problems`: `attachments/<name>` — `not an attachment entry (attachments/<sha256>[.<ext>]); kept as is.` | `problems` |
| V7 | `attachment` en un objeto que no es `document` | Un campo desconocido como cualquier otro: se conserva, se ignora, no se informa. Una entrada que solo él nombra cae en V5. | — |
| V8 | Una extensión fuera de la lista en un campo válido | Estado `present`; abrir y previsualizar se rechazan (motivo `not-openable`); exportar se permite. | La ficha del documento |

Las líneas de `problems` no tienen severidad: son la lista informativa que todo lector ya devuelve
(`ProjectProblem` en `packages/engine/src/project/types.ts`). No se añade ningún código de lint:
`lintCatalog` (`catalog-lint.ts`) conserva sus dos avisos. **Hoy** no existe ninguna de V1–V6: el
campo se conserva valga lo que valga —incluso `"attachment": 42` carga sin problema— y todo nombre
bajo `attachments/` se conserva sin informar (ejecutado).

Los rechazos de una operación usan un solo código público, **`E-ADJUNTO`** (RM-01 § 8), cuyo
equivalente en el motor es `LILA-ATTACHMENT` con un `reason` estable:

| `reason` | Cuándo |
| --- | --- |
| `too-large` | El archivo es mayor que `attachmentBytes`. |
| `repository-full` | La entrada nueva llevaría el total por encima de `repositoryBytes`. |
| `type-not-allowed` | La extensión no está en la lista. |
| `no-extension` | El nombre no tiene extensión. |
| `empty` | El archivo tiene cero bytes (decisión del dueño 3 del § 19). |
| `name` | El nombre incumple el § 2.3. |
| `not-a-document` | El objeto de destino no es de tipo `document`. |
| `unreadable` | No se pudo leer el archivo de origen (ya no está, es una carpeta, sin permiso, un marcador de la nube que no se descargó). |
| `hash-mismatch` | Los bytes leídos no son los que nombra `sha256` (V4). |
| `missing` | La operación necesita bytes que no están en esta copia (V2). |
| `not-openable` | Abrir o previsualizar una extensión fuera de la lista (V8). |

Un archivo que no se puede escribir en absoluto tiene su propio código (§ 10.1):
`LILA-ARCHIVE-LIMIT`, mostrado como `E-LIMITE-ARCHIVO`. `LILA-NO-OBJECT`, `LILA-REVISION`,
`LILA-CATALOG` y sus códigos públicos conservan su significado para la mitad de objeto de una
operación (`catalog-ops.ts`).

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
  `lila:input` y `lila:output` del BPMN (RM-01 § 3.1), la evidencia de un riesgo o un control
  (RM-03) y los nodos de un mapa (RM-02) guardan un id de documento con las reglas de sus propios
  contratos. Sus diagnósticos de referencia sin resolver (`W-REF-SIN-CATALOGO`, #761) son suyos; un
  documento resuelto cuyo adjunto falta no es una referencia sin resolver.
- El índice de usos (RM-01 § 4) no lista adjuntos: una entrada tiene exactamente los usos que
  `attachmentIndex` (§ 14) deriva del catálogo, y nunca se persisten.

### 4.2 Una referencia a bytes que no están (#761)

| Caso | ¿Se acepta? | Diagnóstico |
| --- | --- | --- |
| Un campo válido cuya entrada falta, al abrir | Se acepta | V2: estado `missing`, sin línea en `problems` |
| Añadir un archivo | No puede dejar una entrada ausente: los bytes se preparan antes de escribir el campo (§ 6.1) | — |
| Un agente o un importador que escribe un campo `attachment` directamente | Se rechaza: `create_catalog_object` y `update_catalog_object` rechazan el campo (`LILA-CATALOG`, `unknown-field`); solo `attach` lo escribe (§ 15). Hoy lo ignoran en silencio (ejecutado). | El `E-…` de `LILA-CATALOG` |
| Adjuntar a un id que no es un objeto | Se rechaza | `LILA-NO-OBJECT` |
| Adjuntar a un objeto que no es `document`, o de un tipo que esta versión no conoce | Se rechaza | `E-ADJUNTO` `not-a-document`; `LILA-CATALOG` `read-only` |

### 4.3 Borrar, deshacer, compartir una entrada

La regla de borrado seguro de RM-01 § 3.4 trata de las referencias **al documento** y no cambia: un
documento en uso se rechaza con sus usos, y solo se borra con *sustituir por* o *quitar las
referencias*. El adjunto añade esto:

- **El adjunto se va con su documento.** La confirmación del borrado nombra el archivo y su tamaño
  cuando la entrada va a salir del repositorio. Con *sustituir por*, el sustituto conserva su
  propio adjunto; no se traspasa nada.
- **La regla de la base decide qué quita un guardado.** La *base* es el documento tal como se leyó
  del contenedor o se escribió en él por última vez. Un guardado quita una entrada **solo si** un
  documento cargado se refería a ella en la base **y** ningún documento cargado se refiere a ella
  ahora. Todo lo demás se conserva: una entrada que ya estaba sin referencias al abrir (V5), una
  fuera de la gramática (V6), una de la base que otro documento sigue compartiendo.
- **Dos documentos que comparten una entrada:** borrar uno conserva la entrada; borrar los dos la
  quita en el siguiente guardado. Los recuentos se derivan al guardar y nunca se almacenan.
- **Deshacer antes del siguiente guardado** restaura el campo; los bytes nunca salieron de la
  sesión (§ 5).
- **Deshacer después de un guardado que quitó la entrada:** los bytes siguen en el almacén de
  bytes de la sesión, que conserva toda entrada leída o preparada hasta que se cierra el
  repositorio (§ 5). El documento vuelve a referirse a la entrada y el siguiente guardado la
  escribe de nuevo. Cerrado el repositorio, ya no hay deshacer y no se debe nada.
- **Una entrada referida solo por un objeto roto** (un `catalog/document/*.json` que no se pudo
  cargar, RM-01 § 2.4) parece sin referencias: V5, se conserva. La limpieza explícita de abajo no
  debe perderla.
- **Limpieza explícita.** «Quitar los adjuntos sin referencias» (`pruneAttachments`, § 14) quita
  las entradas de V5 y nada más. Se rechaza mientras el repositorio tenga un archivo de
  `catalog/document/` que no se cargó, y nunca toca los nombres de V6.
- **Agentes:** `delete_catalog_object` sobre un documento quita la entrada en la misma escritura
  cuando la regla de la base lo dice, y lo informa (`attachmentsRemoved`). Hoy deja la entrada,
  sin referencias (ejecutado).

## 5. Dónde están los bytes, en cada momento

La regla común a todos los frentes: **los bytes de un adjunto nunca entran en `ProjectDocument`**.
El documento cruza la frontera IPC del escritorio (`structuredClone`) y va al espejo de
`localStorage` del navegador (`JSON.stringify`); lleva los metadatos de `attachment` y nada más.
Hoy ya es así: los bytes viajan en `LilaPreserved.entries`, junto al documento (ejecutado: un
documento con un adjunto se serializa en torno a 1 KB).

Cada frente tiene un **almacén de bytes de la sesión**: toda entrada de adjunto leída del contenedor
abierto o preparada en la sesión, por nombre de entrada, conservada hasta que se cierra el
repositorio.

### 5.1 Motor, CLI y MCP

- Un archivo se lee entero: `decodeLilaArchive` descomprime todas las entradas y devuelve los
  adjuntos en `LilaPreserved.entries` (ejecutado). Este contrato mantiene esa forma: una entrada
  de adjunto **es** una entrada conservada con un nombre del § 2.2, así que todo escritor que lleva
  `preserved` —`writeLilaFile` lo lee del archivo que sobrescribe, dentro del bloqueo— lleva los
  adjuntos sin saber de ellos (ejecutado: `create_catalog_object`, `update_catalog_object` y
  `delete_catalog_object` sobre un `.lila` con un adjunto dejan sus bytes idénticos).
- La CLI y el servidor MCP trabajan sobre un `.lila`, no sobre una carpeta
  (`LilaCatalogTarget.file`, `project-fs/catalog.ts`). No tienen sesión: la base es el archivo tal
  como lo abrió la orden.
- Un lector que nunca va a escribir (el visor de teléfonos, § 9.2) puede saltarse los bytes:
  `decodeLilaArchive(bytes, { attachments: 'skip' })` lista las entradas con sus tamaños desde el
  directorio del ZIP y no copia su contenido. Un documento decodificado así **no debe**
  codificarse.

### 5.2 Escritorio

El proceso principal tiene los bytes; el renderer nunca, salvo una imagen ráster que previsualiza.

| Momento | Dónde están los bytes | Mecanismo |
| --- | --- | --- |
| El repositorio es un `.lila`, abierto | En el archivo y en la memoria del proceso principal (`keptEntries` en `apps/desktop/src/main.ts`, por id de proyecto) | Existe hoy (#690) |
| El repositorio es una carpeta, abierto | En `attachments/` en disco; se leen a demanda | El lector lista la carpeta; **nuevo** (§ 20) |
| Añadido, sin guardar | Copiado a `userData/attachments/<sha256 del id del proyecto>/<nombre de entrada>` al añadirlo, por el proceso principal, desde la ruta que devolvió el diálogo nativo | **Nuevo**: carpeta de preparación y canal |
| Guardado | Escrito en el contenedor; la copia preparada se queda hasta que se cierra el repositorio | **Nuevo** |
| Quitado por un guardado | Copiado a la carpeta de preparación antes de salir del contenedor (para el deshacer del § 4.3) | **Nuevo** |
| Abierto o exportado | Verificado y luego escrito en un archivo temporal (abrir) o en la ruta elegida (exportar) por el proceso principal | Canales **nuevos** |
| Repositorio cerrado, o app cerrada sin nada que recuperar | Se borra la carpeta de preparación de ese repositorio | **Nuevo** |
| Arranque | Se borran todas las carpetas de preparación salvo la que nombra `recovery.lila` (§ 11) | **Nuevo** |

IPC de hoy (`apps/desktop/src/main.ts`, todos los canales por `guardedHandle`/`guardedOn`):
`lila:chooseFolder`, `lila:chooseSaveFile`, `lila:importBpmn`, `lila:readProject`,
`lila:writeProject`, `lila:forgetProject`, `lila:watchProject`, `lila:setDirty`,
`lila:setMenuState`, `lila:listRecents`, `lila:readSettings`, `lila:writeSettings`,
`lila:exportar`, `lila:writeRecovery`, `lila:takeRecovery`, `lila:openRecent`,
`lila:pendingOpenPath`. Ninguno sirve para un adjunto: `lila:exportar` admite una lista cerrada de
tipos (`svg|png|pdf|docx|html|xlsx|csv|json`, `exportacion.ts`) y bytes construidos por el renderer,
con un tope de 64 MB, y ningún canal lee un archivo elegido por el usuario que no sea un BPMN.
`shell.openPath` no se usa hoy en ningún sitio (solo `shell.openExternal`, para enlaces
`http`/`https`).

**Canales nuevos** (los nombres son parte de este contrato; las formas, un esbozo, § 14):

| Canal | Qué hace |
| --- | --- |
| `lila:stageAttachment` | Muestra el diálogo nativo de abrir filtrado por la lista de tipos, comprueba los § 2.3–2.5 con `stat` antes de leer, calcula el hash mientras copia a la carpeta de preparación y devuelve los metadatos de `attachment` o `null` (cancelado). Los bytes nunca cruzan el IPC. |
| `lila:openAttachment` | Busca la entrada (preparación, luego el contenedor abierto), la verifica (§ 8), la escribe en una carpeta temporal con `safeExportName` y la abre con el sistema operativo (§ 16). |
| `lila:exportAttachment` | Muestra el diálogo de guardar con `safeExportName`, verifica y escribe los bytes. |
| `lila:readAttachment` | Devuelve los bytes verificados de una entrada `png`, `jpg`/`jpeg`, `gif` o `webp` para la vista previa; cualquier otra extensión se rechaza. Es la «lectura explícita de un adjunto» que RM-01 § 9.3 exime del techo de 8 MB por mensaje IPC. |

**Ampliados**, sin canal nuevo:

- `lila:readProject` y `lila:openRecent` devuelven además `attachments`: las entradas presentes,
  como `{ file, size }[]` —como `occupiedSlugs` hoy, nunca parte del documento guardado—, para que
  el renderer distinga `present` de `missing` y liste V5/V6 sin tener bytes.
- `lila:writeProject` resuelve cada entrada que el documento referencia desde, por orden, el
  contenedor de destino, la carpeta de preparación y el contenedor desde el que se abrió el
  repositorio (lo que hace que «Guardar como» y carpeta ↔ `.lila` lleven los bytes, § 9.1). Devuelve
  un informe en vez de nada:
  `{ attachmentsWritten, attachmentsRemoved, attachmentsNotIncluded, attachmentsDamaged }`, con
  nombres de entrada. `attachmentsNotIncluded` es lo que permite a la app decir qué le falta a una
  copia en lugar de omitirlo en silencio.

Todo argumento es una identidad de la disposición —un nombre de entrada del § 2.2, comprobado contra
la gramática— más la ruta del proyecto ya autorizada; nunca una ruta libre del renderer
(`isTrustedSender`, `requireAuthorizedDir`). Arrastrar y soltar un archivo sobre la ventana **no**
es parte de este contrato en el escritorio: daría al proceso principal una ruta elegida por el
renderer, o metería los bytes por el IPC.

### 5.3 Navegador

| Momento | Dónde están los bytes | Mecanismo |
| --- | --- | --- |
| Hay un `.lila` abierto | En la memoria de la pestaña, en `conservadas` (`apps/web/src/project.ts`, por id de proyecto) | Existe hoy |
| Añadido, sin guardar | En memoria, y reflejado en IndexedDB antes de escribir el campo | Memoria: trivial. IndexedDB: **nuevo** — hoy no hay código de IndexedDB en el repositorio |
| Guardado con la File System Access API | Escrito en el `.lila` con `createWritable` (el archivo se cambia en `close()`) | Existe hoy (`BrowserStore.escribir`) |
| Guardado sin ella (Firefox, Safari) | En el `.lila` descargado | Existe hoy |
| Tras recargar | Se leen de IndexedDB a demanda | **Nuevo** |
| Abierto o exportado | Una descarga de un `Blob` (§ 16) | **Nuevo**, pequeño |

- **El espejo de la sesión sigue en `localStorage`** (`lila.project.v1`) para el documento. Este
  contrato **no** exige sustituir todo el espejo por una copia de trabajo en IndexedDB, como pedía
  RM-01 § 5.3; solo los bytes necesitan un sitio.
- **El almacén de bytes en IndexedDB:** base de datos `lila-attachments`, versión 1, un almacén
  `entries` con clave `[<sha256 del id del proyecto>, <nombre de entrada>]` y valor
  `{ bytes: Blob, size: number }`. Un adjunto preparado se escribe ahí **antes** de escribir el
  campo del documento. Las entradas de un archivo abierto se escriben ahí en segundo plano tras
  abrirlo. Las de otros proyectos se borran cuando se abre un repositorio distinto y ha pasado su
  ventana de deshacer la apertura.
- **Cuando IndexedDB no está disponible** (modo privado en algunos navegadores, cuota agotada,
  almacenamiento bloqueado) no se rechaza nada: los bytes se quedan en memoria y se muestra el aviso
  que ya existe de que la recuperación automática no incluirá esos archivos
  (`avisoEntradasSinRecuperacion`), como hoy.
- **Hoy, tras recargar** (leído: el constructor de `BrowserStore`, `leerSesion`, `conservadas`): el
  documento vuelve de `localStorage` con su campo `attachment`, los bytes ya no están, el manejador
  del archivo tampoco, y el siguiente guardado escribe un `.lila` **sin** las entradas — en el
  archivo que elija el usuario, el original incluido. Se le avisó al abrir, pero la pérdida es
  real. Mientras no exista el almacén de bytes, una versión **no debe** ofrecer añadir adjuntos en
  el navegador.
- **Memoria (leído, no medido en una pestaña).** Con el códec de archivo entero de hoy la pestaña
  tiene los bytes de los adjuntos una vez mientras el repositorio está abierto (`unzipSync` copia
  cada entrada almacenada: `slc` en fflate 0.8.3), el búfer del archivo elegido otra vez hasta que
  se libera, y una tercera copia —el archivo codificado— durante un guardado. Con 200 MB de
  adjuntos son 200 MB en reposo y unos 400–600 MB en los picos. El presupuesto de 400 MB de
  memoria del renderer de RM-01 § 9.3 no se puede cumplir en el navegador con este códec cuando un
  repositorio se acerca a su límite por defecto (§ 20).
- **Hash:** `crypto.subtle.digest('SHA-256', bytes)`, que necesita un contexto seguro (`https` o
  `localhost`; la app publicada es `https`). El tamaño se comprueba en `File.size` antes de leer el
  archivo.

## 6. Operaciones

Cada una es un cambio de catálogo que se puede deshacer, como las ediciones del panel de catálogo
hoy (#93), y sube en uno la `revision` del documento (se comprueba `baseRevision`, RM-01 § 5.4).

### 6.1 Añadir

1. Elegir el archivo: el diálogo nativo en el escritorio, el selector de archivos en el navegador.
2. Comprobar, en este orden y antes de leer el contenido: nombre (§ 2.3), extensión (§ 2.4),
   tamaño > 0, tamaño ≤ `attachmentBytes`.
3. Leer y calcular el hash. Escritorio: `crypto` de Node, en flujo, mientras se copia a la carpeta
   de preparación. Navegador: `crypto.subtle`. Un fallo de lectura es `unreadable`.
4. Derivar el nombre de la entrada. Si la entrada aún no está en el repositorio ni preparada, se
   comprueba el total (`repository-full`); si ya está, no se añade nada (deduplicación).
5. Preparar los bytes de forma duradera (§ 5) y, **después**, escribir el campo.

Añadir desde el flujo de «documento nuevo» crea el objeto y adjunta en un solo cambio; el nombre
del objeto es por defecto el del archivo sin su extensión.

### 6.2 Sustituir y quitar

Sustituir es añadir sobre un documento que ya tiene adjunto: el campo se sustituye entero. Quitar
borra el campo. En ambos, la entrada antigua no se toca hasta el guardado, donde decide la regla de
la base del § 4.3.

### 6.3 Abrir y exportar uno

Los dos leen los bytes y los verifican (§ 8). Abrir se rechaza con una extensión fuera de la lista
(`not-openable`); exportar se permite siempre. El estado `missing` rechaza los dos (`missing`); el
estado `damaged` rechaza los dos (`hash-mismatch`): un archivo dañado nunca se entrega a otro
programa como si fuera el documento. La mecánica del escritorio está en el § 16.

### 6.4 Modos de fallo

| Fallo | Resultado |
| --- | --- |
| El archivo de origen desaparece entre el diálogo y la lectura | `unreadable`; nada preparado, el documento intacto |
| Falla la escritura en la preparación (disco lleno) | La operación falla con el error del sistema; se quita la copia parcial; el documento intacto |
| Falla la escritura en IndexedDB en el navegador | El adjunto se añade en memoria; se muestra el aviso de recuperación del § 5.3 |
| La app se cae tras preparar y antes de escribir el campo | Un archivo preparado que nadie referencia: se quita en el siguiente arranque (§ 5.2) o con el siguiente repositorio (§ 5.3) |
| La app se cae tras escribir el campo y antes de guardar | § 11 |

## 7. Cambios que no deben perder el campo

Este contrato condiciona las sesiones que construyen tablas, importación de Excel y objetos
tipados:

- **Todo editor escribe con la semántica de `updateCatalogObject`**: un campo que no se menciona se
  queda. Editar una celda de una tabla, una edición masiva o un pegado **no deben** reconstruir un
  objeto `document` a partir de sus columnas visibles. Hoy `updateCatalogObject` conserva el campo
  en cada edición (ejecutado: renombrar un documento con adjunto lo conserva y sube la revisión).
- **Excel/CSV de documentos:** el adjunto aparece como columnas de solo lectura (`attachment.name`,
  `attachment.size`); una importación las ignora y nunca escribe, cambia ni borra el campo. Una
  importación que borra filas pasa por el borrado seguro (§ 4.3).
- **La evidencia de un riesgo o un control** (RM-03) es una lista de ids de documento. Que esos
  documentos tengan adjunto es asunto de este contrato, no del riesgo.

## 8. Integridad

- **El hash se calcula una vez, al añadir el archivo.**
- **Abrir es barato, y perezoso con los hashes.** Al abrir solo se comprueban V1, V3, V5 y V6:
  necesitan los nombres y tamaños de las entradas, que el directorio del ZIP o un listado de
  carpeta dan sin leer contenido.
- **El hash se verifica siempre que se usan los bytes:** abrir, exportar uno, previsualizar, copiar
  a otro contenedor («Guardar como» en otra ruta, carpeta ↔ `.lila`) y el
  `lila catalog attachments --verify` explícito (§ 15). Un guardado **en el sitio** no recalcula el
  hash de las entradas que no añadió.
- **Una discrepancia nunca borra y nunca bloquea un guardado.** En una copia entre contenedores la
  entrada dañada se copia byte a byte y se informa (`attachmentsDamaged`): descartarla convertiría
  un archivo quizá recuperable en uno perdido.
- **Coste.** Medido en la máquina del § 10.2: el SHA-256 de 20 MB tarda unos 7 ms con
  `crypto.subtle` y con `crypto` de Node; el de 200 MB en 100 entradas, unos 63 ms con los bytes ya
  en memoria. El coste que inclina hacia lo perezoso no es el hash sino la lectura: una carpeta
  tendría que leer del disco todos los adjuntos en cada apertura. Eso no se midió.

## 9. Qué hace cada camino de guardado, exportación y entrega

### 9.1 Caminos que escriben un repositorio

| Camino | Hoy (2.0.0-alpha.2) | Con este contrato |
| --- | --- | --- |
| Guardar un `.lila` en el sitio — escritorio, CLI, MCP | Entradas conservadas: se leen del archivo dentro de su bloqueo (ejecutado) | Igual, más las entradas preparadas y lo que quita la regla de la base |
| Guardar un `.lila` en el sitio — navegador, misma sesión | Entradas conservadas desde la memoria (leído) | Igual |
| Guardar en el navegador tras recargar | **Entradas perdidas** (leído, § 5.3) | Conservadas, desde el almacén de bytes en IndexedDB |
| Guardar una carpeta en el sitio | `attachments/` intacta: el escritor solo toca sus archivos (ejecutado) | Entradas nuevas escritas, las de la regla de la base quitadas, el resto intacto |
| «Guardar como» `.lila` → `.lila`, escritorio, misma sesión | Conservadas (#690, `writeLilaKeeping`) (ejecutado en el motor: pasando `preserved`) | Conservadas |
| «Guardar como» `.lila` → `.lila` cuando no se pasan las entradas conservadas — tras reiniciar, tras restaurar `recovery.lila`, o cualquier llamada al motor | **Perdidas, incluso sobre el mismo archivo** (ejecutado: `writeLilaFile` con `saveAs` sobre el archivo del que se leyó lo escribe sin su adjunto) | Una escritura sobre un archivo del mismo id de proyecto siempre lleva las entradas de ese archivo; una ruta nueva las recibe del origen (§ 5.2) |
| «Guardar como» `.lila` → carpeta | **Perdidas en silencio**; el documento copiado sigue nombrando el archivo (ejecutado) | Copiadas, verificadas |
| «Guardar como» carpeta → otra carpeta | **Perdidas en silencio** (ejecutado) | Copiadas, verificadas |
| «Guardar como» carpeta → `.lila` | **Perdidas en silencio**: el lector de carpeta nunca lee los bytes (ejecutado) | Copiadas, verificadas |
| Copia de autoguardado (`recovery.lila`) | Sin bytes de adjuntos para un repositorio que abrió el escritorio (leído: la codifica el renderer, que no tiene ninguno) | Sigue sin ellos, a propósito (§ 11) |
| Un `.lila.json` de la demo anterior | Sin bytes; solo una entrada heredada | Sin cambios: abre con todos los adjuntos `missing` |

En las tres filas «perdidas en silencio» el original está intacto; los documentos de la copia
muestran su archivo como no incluido. Es el estado que RM-01 § 6 llama normal — pero nunca debe
alcanzarse sin que el usuario lo pida.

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

- **Hoy no hay función de compartir**: la app no tiene ninguna orden «compartir» (leído:
  `App.tsx`, los catálogos de textos). Compartir un repositorio es entregarle a alguien su `.lila`,
  escrito por «Guardar» o «Guardar como». Según el § 9.1 ese archivo **incluye los adjuntos por
  defecto** (decisión del dueño del 2026-10-14, sigue en pie).
- **Dejarlos fuera es una orden nueva y explícita**, no una opción de «Guardar»: «Guardar una copia
  sin archivos adjuntos…» escribe un `.lila` en la ruta que elija el usuario y **no** pasa a ser el
  repositorio abierto (a diferencia de «Guardar como», que mueve el vigilante del escritorio y el
  manejador de archivo del navegador). En la copia cada documento conserva su campo `attachment` y
  muestra el archivo como no incluido. Abrir esa copia es V2 por cada documento: sin `problems`,
  sin más aviso que el estado de los propios documentos.
- Una copia sin adjuntos que luego se guarda conserva sus campos. Adjuntar de nuevo el mismo
  archivo restaura la misma entrada, porque el nombre se deriva del contenido.
- Para agentes: `lila project copy <in.lila> --out <out.lila> --without-attachments` (§ 15).

## 10. Límites del ZIP y rendimiento

### 10.1 Qué cabe en el archivo

El escritor es `zipSync` de fflate (`encodeLila`, `packages/engine/src/project/lila.ts`), que
escribe tamaños y desplazamientos de 32 bits y un recuento de entradas de 16 bits, y **no tiene
ZIP64**. No comprueba ninguno de los dos límites. Ejecutado contra fflate 0.8.3:

- **70.000 entradas:** `zipSync` termina bien y escribe un recuento de 4.464 (70.000 mod 65.536);
  al leer el archivo vuelven 4.464 entradas. El resto queda inalcanzable, en silencio.
- **Tres entradas almacenadas de 1,5 GB (4,5 GB en total):** `zipSync` termina bien en unos 9 s y
  devuelve 4.831.838.464 bytes; al leerlo **no aparece ninguna entrada**.

Así que hoy nada impide que un guardado escriba un archivo que no se puede leer. Este contrato
exige:

- **`encodeLila` rechaza antes de reservar memoria** (`LILA-ARCHIVE-LIMIT`, mostrado como
  `E-LIMITE-ARCHIVO`) cuando el repositorio tiene más de 65.535 entradas o cuando la suma de los
  tamaños de sus entradas más sus cabeceras pasa de 4.294.967.295 bytes. No se escribe nada; el
  archivo en disco queda intacto. La forma de carpeta no tiene ninguno de los dos límites.
- **El techo de `limits` es 2 GiB** (§ 2.5), para que un repositorio en su propio límite aún deje
  sitio a sus procesos y corridas, y para que el `.lila` y la carpeta acepten los mismos
  repositorios.
- Ninguna entrada puede acercarse a 4 GiB mientras `attachmentBytes` ≤ 2 GiB.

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

- **Escritorio.** RM-01 § 7 sigue en pie: `recovery.lila` guarda el documento sin bytes de adjuntos.
  Lo que lo hace seguro es que cada byte está en otro sitio que sobrevive a una caída: un adjunto
  preparado, en la carpeta de preparación (§ 5.2); cualquier otro, en el contenedor desde el que se
  abrió el repositorio.
- **La copia de recuperación debe recordar su origen.** Hoy no lo hace (leído: `restaurarCopia` en
  `App.tsx` — «the copy does not remember where the project came from»): un repositorio restaurado
  se abre sin archivo detrás, su primer guardado es un «Guardar como», y el proceso principal,
  reiniciado, no tiene entradas conservadas para él — así que ese «Guardar como» escribe un `.lila`
  sin adjuntos, **sobre el original si el usuario lo elige** (§ 9.1, ejecutado en el motor). Con
  este contrato el proceso principal escribe, junto a `recovery.lila`, `recovery-source.json`:
  `{ "version": 1, "project": <sha256 del id del proyecto>, "source": <ruta absoluta o null> }`. Al
  restaurar vuelve a autorizar esa ruta para leer entradas, y la carpeta de preparación de ese
  proyecto no se borra en el arranque. `recovery-source.json` se escribe y se quita con
  `recovery.lila`.
- **Si el origen ya no está** (movido, borrado, un repositorio sin guardar), los adjuntos que solo
  él tenía se muestran como no incluidos; los preparados siguen ahí. Restaurar nunca falla por un
  adjunto.
- **Un `recovery.lila` escrito por una versión anterior** es un proyecto entero y se restaura como
  hoy.
- **Navegador.** El espejo de `localStorage` restaura el documento; el almacén de bytes en IndexedDB
  restaura los bytes, a demanda (§ 5.3). Una entrada que no está ahí es `missing`.

## 12. Compatibilidad al abrir

Qué `version` lleva un archivo con adjuntos: **3**, siempre. Un objeto `document` hace que el
catálogo no esté vacío, y cualquier entrada bajo `attachments/` es un nombre reservado; cualquiera
de los dos fuerza la versión 3 (`formatVersionOf` en `upgrade.ts`, `readOtherEntry` en `lila.ts`,
`readCatalog` en `projectIO.ts`). Sin versión nueva: un lector de la versión 3 que no interpreta los
adjuntos conserva el campo y las entradas (abajo), que es la regla de RM-01 § 1.4.

| Entrada | 1.0.x (1.0.2) | 2.0.0-alpha.2 |
| --- | --- | --- |
| `.lila` versión 3 con un documento y su adjunto | Rechazado: `LILA-MANIFEST`, «declares version 3; this reader understands versions 1 and 2» (ejecutado). No se escribe nada. | Abre. El campo se conserva como campo desconocido, sin validar; la entrada se conserva en silencio (ejecutado). Guardar en el sitio escribe ambos, la entrada almacenada (nivel 0), tras el catálogo, con bytes idénticos en un segundo guardado (ejecutado). |
| Carpeta versión 3 con lo mismo | Rechazada: `E-MANIFEST` (ejecutado) | Abre; `attachments/` no se lee, solo se advierte. Guardar en el sitio la deja como está (ejecutado). |
| `.lila` versión 1 o 2 con una entrada `attachments/` añadida a mano | Abre como versión 1 o 2; la entrada se informa («not understood by this version; kept as is») y se vuelve a escribir, almacenada, con la misma versión (ejecutado) | Abre **como versión 3** sin informar; el siguiente guardado escribe versión 3 — un archivo de versión 1 mueve su proceso a `processes/<slug>/` (ejecutado) |
| Carpeta versión 1 con una carpeta `attachments/` añadida a mano | Abre como versión 1; la carpeta se ignora y se deja como está (ejecutado) | Abre como versión 3; un guardado reescribe la carpeta como versión 3 y deja `attachments/` como está (ejecutado) |
| Un documento con `attachment` mal formado (`42`) | — (la versión 3 se rechaza) | Se carga, sin problema informado, y el valor se vuelve a escribir (ejecutado) |
| `limits` con un miembro no válido | — | Se informa en `problems`, se conserva y se vuelve a escribir (ejecutado) |
| Después: «Guardar como» a otro contenedor, o a otra ruta sin las entradas conservadas | — | **Los bytes se pierden en silencio** (§ 9.1, ejecutado) |
| Después: borrar el documento | — | El objeto se va; la entrada se queda, sin referencias (ejecutado) |
| Después: `update_catalog_object` con `attachment` | — | Se ignora en silencio: `changed: false` (ejecutado). `create_catalog_object` con él crea el objeto sin el campo (ejecutado) |

Qué significa esto para la versión (decisión 1 del orquestador): 2.0.0-alpha.2 no **corrompe** un
adjunto al editar a su alrededor —guardar en el sitio conserva campo y entrada byte a byte—, así que
la versión 3 sigue en pie. Lo que hace es **perder bytes de una copia**, y en dos casos (el
navegador tras recargar, una copia de recuperación restaurada y guardada sobre su original) del
original. 2.0.0-alpha.2 no está publicada, y ninguna versión publicada lee la versión 3. Este
contrato exige por tanto que **no se publique ninguna versión que lea la versión 3 hasta cerrar los
caminos del § 9.1 marcados como «perdidas»** (decisión del dueño 5): una versión de formato nueva
no ayudaría, porque esa misma versión sería su primer lector.

Un repositorio escrito con este contrato se abre en 2.0.0-alpha.2 como dice la primera fila, con las
pérdidas de las últimas.

## 13. Salidas idénticas byte a byte

Lo que debe seguir siendo byte a byte lo que es una vez construido este contrato:

- **Repositorios sin adjuntos.** Un `.lila` o una carpeta de versión 1, 2 o 3 sin ningún campo
  `attachment` y sin ningún nombre bajo `attachments/`, abierto y guardado sin cambios, da los
  bytes que da hoy — la garantía de RM-01 § 8 y de los archivos congelados de
  `packages/engine/test/fixtures/released-lila/`, que no se regeneran. En un repositorio así no se
  escribe nada de este contrato: ni `limits`, ni una entrada de directorio `attachments/` en un
  archivo, ni una carpeta `attachments/` vacía en disco. Sus `problems` son los que tiene hoy.
- **Repositorios con adjuntos, sin operación de adjuntos.** Guardar en el sitio escribe los bytes
  que 2.0.0-alpha.2 escribe hoy (ejecutado, § 2.7): el mismo orden de entradas, las entradas de
  adjunto almacenadas, un objeto documento sin tocar con los bytes con que se leyó (`sameObject` en
  `lila.ts`), y un campo no válido (V1) y un nombre fuera de la gramática (V6) escritos como se
  encontraron.
- **Toda exportación del § 9.2**, para cualquier entrada, con o sin adjuntos.
- **Toda orden de la CLI y herramienta MCP que no sabe de adjuntos** (§ 15) deja byte a byte cada
  entrada que no toca. Aceptación: un fixture de versión 3 con dos documentos que comparten una
  entrada, una entrada sin referencias y un nombre fuera de la gramática pasa por cada orden y
  herramienta que escribe, y se compara cada entrada no tocada.
- **Salidas de lectura de los agentes.** `get_catalog_object` y `lila catalog show --json` ganan
  `attachmentState` solo en un objeto que tiene campo `attachment`; `get_project` y
  `lila project show` ganan el resumen de adjuntos solo cuando el repositorio tiene ese campo o un
  nombre bajo `attachments/`. En cualquier otro caso su salida es idéntica.

Lo que cambia a propósito, respecto a 2.0.0-alpha.2:

- `problems` gana las líneas de V1, V3, V5 y V6 en los repositorios que tienen esas situaciones.
- Borrar un documento quita su entrada en ese guardado cuando la regla de la base lo dice (§ 4.3).
- `create_catalog_object` y `update_catalog_object` rechazan un campo `attachment` en vez de
  ignorarlo.
- Un miembro de `limits` por encima de 2.147.483.648 se informa como no válido (y se sigue
  escribiendo como se encontró).
- Las copias del § 9.1 que perdían los bytes ahora los llevan.

## 14. Superficie del motor (esbozo)

Nombres y formas para que los issues fijen su aceptación; no es código que exista. La mitad de
formato va en `packages/engine/src/project/attachments.ts`, apta para el navegador; la mitad de
disco, en `packages/engine/src/project-fs/`.

```ts
/** extension → mediaType. A Map: never a plain-object lookup (§ 3). */
export const ATTACHMENT_TYPES: ReadonlyMap<string, string>;
export const PREVIEWABLE: ReadonlySet<string>;              // png, jpg, jpeg, gif, webp
export const DEFAULT_LIMITS: { readonly attachmentBytes: 20_971_520; readonly repositoryBytes: 209_715_200 };
export const MAX_LIMIT = 2_147_483_648;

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
  | 'not-a-document' | 'unreadable' | 'hash-mismatch' | 'missing' | 'not-openable';
/** code 'LILA-ATTACHMENT'; `problem.reason` is an AttachmentRefusal. */
export class AttachmentError extends Error {}

export function attachmentExtension(name: string): string | null;
export function attachmentPath(sha256: string, name: string): string;
export function isAttachmentEntry(entryName: string): boolean;
export function attachmentProblem(value: unknown): string | null;            // V1
export function attachmentOf(object: CatalogObject): AttachmentRef | null;   // null: none, or invalid
export function safeExportName(name: string): string;                        // § 2.3
export function limitsOf(document: ProjectDocument): { attachmentBytes: number; repositoryBytes: number };
export function sha256Hex(bytes: Uint8Array): Promise<string>;               // crypto.subtle, browser and Node

/** What is there: names and sizes only, from the ZIP directory or a directory listing. */
export interface AttachmentEntry { readonly file: string; readonly size: number }

export interface AttachmentIndex {
  /** By document id (a Map: `constructor` is a valid id). */
  readonly documents: ReadonlyMap<string, { readonly ref: AttachmentRef | null; readonly state: AttachmentState }>;
  /** Entry name → the ids of the documents that share it. */
  readonly uses: ReadonlyMap<string, readonly string[]>;
  readonly unreferenced: readonly string[];   // V5
  readonly foreign: readonly string[];        // V6
  readonly bytes: number;                     // what counts against repositoryBytes (§ 2.5)
  readonly problems: readonly ProjectProblem[]; // V1, V3, V5, V6
}
export function attachmentIndex(document: ProjectDocument, entries: Iterable<AttachmentEntry>): AttachmentIndex;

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

/** The baseline rule of § 4.3: which entries a save writes and which it removes. */
export function settleAttachments(
  baseline: ProjectDocument | null, document: ProjectDocument, entries: Iterable<AttachmentEntry>,
): { readonly keep: readonly string[]; readonly remove: readonly string[]; readonly notIncluded: readonly string[] };
/** The explicit clean-up of § 4.3. Throws while a document file was not loaded. */
export function pruneAttachments(document: ProjectDocument, entries: Iterable<AttachmentEntry>): { readonly remove: readonly string[] };

/** Bytes checked against `ref` (V3, V4). Throws AttachmentError. */
export function verifyAttachment(ref: AttachmentRef, bytes: Uint8Array): Promise<void>;

// Changes to what exists
export function decodeLilaArchive(bytes: Uint8Array, options?: { readonly attachments?: 'read' | 'skip' }): DecodedLila;
// encodeLila: throws ProjectFormatError('LILA-ARCHIVE-LIMIT') per § 10.1.
// createCatalogObject / updateCatalogObject: `attachment` in the request is `unknown-field`.
// deleteCatalogObject: unchanged; the caller settles the entries with settleAttachments.
```

Mitad de disco (solo Node):

```ts
// project-fs/attachments.ts — a .lila, for the CLI and the MCP server
export function attachLilaFile(request: LilaCatalogTarget & { id: string; baseRevision: number; path: string; dryRun?: boolean }): Promise<LilaCatalogWrite>;
export function detachLilaFile(request: LilaCatalogTarget & { id: string; baseRevision: number; dryRun?: boolean }): Promise<LilaCatalogWrite>;
export function extractLilaAttachment(request: LilaCatalogTarget & { id: string; out: string; overwrite?: boolean }): Promise<{ file: string; bytes: number }>;
export function lilaAttachmentList(request: LilaCatalogTarget & { verify?: boolean }): Promise<AttachmentIndex & { damaged: readonly string[] }>;
export function copyLilaProject(request: { file: string; out: string; withoutAttachments?: boolean; overwrite?: boolean }): Promise<{ file: string; attachmentsNotIncluded: readonly string[] }>;

// projectIO.ts — a folder, for the desktop
export function listFolderAttachments(dir: string): Promise<AttachmentEntry[]>;   // names and sizes; symlinks excluded and reported
export function readFolderAttachment(dir: string, ref: AttachmentRef): Promise<Uint8Array>;
/** writeProjectFolder gains: where to take bytes from, and the baseline. */
export interface WriteProjectOptions {
  readonly attachments?: {
    readonly source: (file: string) => Promise<Uint8Array | null>;
    readonly baseline: ProjectDocument | null;
  };
}
```

- `LilaPreserved` sigue llevando los bytes de los adjuntos de un archivo (§ 5.1); no se añade una
  estructura paralela. `writeLilaFile` cambia en una cosa: una escritura sobre un archivo que tiene
  **el mismo id de proyecto** parte siempre de las entradas conservadas de ese archivo, con
  `saveAs` o sin él.
- **Orden del commit en carpeta** (RM-01 § 7 sigue en pie): primero los archivos de adjunto nuevos
  —nombres nuevos que no sobrescriben nada, así que una caída deja como mucho una entrada sin
  referencias—, luego los objetos y los archivos de proceso, luego el manifiesto, y al final lo que
  se quita. `commitWithRollback` se usa sin cambios.
- Los archivos de adjunto de una carpeta son archivos normales: un symlink bajo `attachments/` se
  excluye y se informa, como uno bajo `catalog/` hoy (`readCatalog`).
- **El vigilante del escritorio** (`relevantProjectFile` en
  `apps/desktop/src/projectWatcher.ts`) hoy solo cuenta `catalog/<tipo>/*.json`, los modelos, los
  escenarios y el manifiesto (leído). Con este contrato `attachments/<nombre de entrada>` también
  es un archivo del proyecto, de modo que un `git pull` que trae un adjunto ofrece recargar.

## 15. Agentes: CLI y MCP

Lo mínimo, decidido:

| | CLI | MCP |
| --- | --- | --- |
| Conservar los adjuntos en toda escritura | Sí — hoy (ejecutado) | Sí — hoy (ejecutado) |
| Leer los metadatos | `lila catalog show` imprime el campo hoy; gana el estado | `get_catalog_object` devuelve el campo hoy; gana `attachmentState` |
| Resumen del repositorio | `lila project show`: cuántos, bytes, ausentes, sin referencias | `get_project`: los mismos números |
| Listar y verificar | `lila catalog attachments <project.lila> [--verify] [--prune]` | — |
| Adjuntar un archivo | `lila catalog attach <project.lila> <id> --file <ruta> --base-revision n` | **No** (decisión del dueño 2) |
| Quitar | `lila catalog detach <project.lila> <id> --base-revision n` | **No** |
| Extraer uno | `lila catalog extract <project.lila> <id> --out <ruta>` | **No** |
| Copiar sin adjuntos | `lila project copy <in.lila> --out <out.lila> --without-attachments` | **No** |
| Límites | `lila project limits <project.lila> [--attachment-bytes n] [--repository-bytes n]` | **No** |

- **El servidor MCP nunca devuelve ni acepta bytes**, y en esta versión nunca lee un archivo de una
  ruta para adjuntarlo. Una herramienta que toma cualquier ruta local y mete ese archivo en un
  archivo hecho para compartirse tiene la forma de una exfiltración: un agente dirigido por un
  texto que leyó podría sacar un archivo del disco del usuario hacia un repositorio. La CLI la corre
  una persona, o un agente que ya tiene una terminal. Añadir `attach_document_file` más adelante es
  un cambio aditivo.
- `update_catalog_object` y `create_catalog_object` rechazan un campo `attachment` (§ 4.2).
  `delete_catalog_object` resuelve la entrada e informa `attachmentsRemoved`.
- Toda otra herramienta que escribe — `patch_scenario`, `run_simulation` con `saveRun`,
  `create_process`, `edit_process`, `annotate_element`, `import_scenario_sheet`,
  `put_process_bpmn`, renombrar y borrar procesos y escenarios, `define_attribute` — deja campos y
  entradas byte a byte, como exige RM-01 § 8 y como hacen hoy a través de `writeLilaFile`.
- `--dry-run` en `attach`/`detach` informa de lo que cambiaría y no escribe nada.
- `E-ADJUNTO` y `E-LIMITE-ARCHIVO` se suman al mapa explícito de `lilaFile.ts` (`CATALOG_CODES`).

## 16. Seguridad

- **Nunca se ejecuta.** La app no ejecuta, importa, pinta como HTML ni evalúa un adjunto.
- **Lista de tipos por extensión**, comprobada al añadir un archivo y otra vez al abrirlo (§ 2.4).
  El contenido nunca se inspecciona; `mediaType` nunca decide nada.
- **Vista previa: solo imágenes ráster** — `png`, `jpg`/`jpeg`, `gif`, `webp` — con un `<img>` cuya
  fuente es una URL de `Blob` con el tipo de la lista. Nada más se pinta dentro de la app: ni visor
  de PDF, ni vista de texto, ni vista previa de Office.
- **El SVG es opaco**: se guarda, se exporta, lo abre el sistema operativo, y la app nunca lo dibuja
  (un SVG puede llevar script y referencias externas).
- **Abrir en el escritorio** usa `shell.openPath`, que entrega el archivo al programa que el sistema
  operativo asocie a su extensión. Los riesgos y las reglas que los contienen:
  - solo se abren extensiones de la lista, así que nunca se pasa nada que el sistema *ejecutaría*
    (la lista no tiene ejecutables, scripts, accesos directos ni archivos comprimidos);
  - la ruta la construye el proceso principal: una carpeta nueva bajo el directorio temporal del
    sistema, más `safeExportName` — nunca un nombre o una ruta del renderer o del repositorio tal
    cual;
  - el archivo se escribe de solo lectura, tras verificar su hash, y la carpeta temporal se quita al
    cerrar la app;
  - un formato de Office con macros o heredado no está en la lista (RM-01 § 6); un `docx` o un
    `xlsx` aún pueden llevar enlaces externos y un `pdf` puede llevar script, cosa que gestiona el
    programa que los abre — la app muestra el nombre, el tamaño y el origen del archivo (el
    repositorio) y nada más.
- **Abrir en el navegador es una descarga**: un `<a download>` sobre una URL de `Blob`, con
  `safeExportName`. La app nunca navega a un adjunto ni lo abre en una pestaña de su propio origen,
  donde un archivo HTML o SVG correría con el almacenamiento de la app. El `Blob` de una descarga
  lleva el tipo `application/octet-stream`.
- **Los nombres de archivo** son datos: el § 2.3 rechaza separadores y caracteres de control y
  bidireccionales al añadir el archivo, y `safeExportName` se aplica donde un nombre se convierte en
  ruta. Un nombre se muestra siempre como texto.
- **Los nombres de entrada** son seguros por gramática, y `assertSafeEntryName` (`lila.ts`) sigue
  rechazando `..`, rutas absolutas, letras de unidad y barras invertidas en cualquier archivo.
- **La carpeta de preparación** se nombra con un hash, nunca con el id del proyecto (§ 3).
- **Las exportaciones nunca incrustan contenido de adjuntos** (§ 9.2).
- **Sin análisis.** Lila no busca malware en los adjuntos; un repositorio recibido de otra persona
  trae lo que esa persona puso.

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
  liberación y vigencia (reservado; fase de gobierno).
- Búsqueda dentro de los adjuntos, y cualquier índice de su contenido.
- Vista previa de PDF, Office, texto o SVG; cualquier visor que no sea `<img>` para imágenes
  ráster.
- Adjuntos en cualquier cosa que no sea un objeto `document`: otros tipos de catálogo, procesos,
  elementos BPMN, mapas, escenarios, corridas.
- Varios archivos en un documento; un archivo por idioma.
- Almacenamiento externo: enlaces o sincronización con discos en la nube o sistemas documentales,
  más allá del campo `url`.
- Análisis de malware, inspección de contenido, detección del tipo por contenido.
- Editar un adjunto en el sitio, renombrarlo, o registrar quién lo añadió y cuándo.
- Arrastrar y soltar archivos sobre la ventana del escritorio.
- Adjuntar desde el servidor MCP (decisión del dueño 2).
- Todo lo que la decisión 4 del orquestador excluye del plan entero: multiusuario, cuentas,
  permisos, portal, servidor, comentarios, flujo de liberación. Nada de aquí lo bloquea: las
  entradas son inmutables y direccionadas por contenido, que es lo que quiere un almacén de
  servidor.
- Un escritor de ZIP que copie las entradas intactas sin recodificarlas, la lectura perezosa de un
  archivo en el navegador y sustituir el espejo de `localStorage` (§ 20): diseños para cuando falle
  un presupuesto medido.

## 19. Decisiones que necesita el dueño

Cada una trae una opción recomendada; el contrato está escrito con ella.

1. **Techo de `limits`.** RM-01 permite hasta 4.294.967.295 bytes por miembro; un archivo de ese
   tamaño no se puede escribir (§ 10.1). **Recomendado: 2 GiB (2.147.483.648)** para los dos
   miembros. Los valores por defecto (20 MB, 200 MB) no cambian.
2. **¿Puede un agente adjuntar archivos por MCP?** **Recomendado: no** en esta versión; la CLI sí
   (§ 15).
3. **Archivos vacíos.** **Recomendado: rechazados** (`empty`). Un archivo de cero bytes casi siempre
   es una descarga fallida o un marcador de la nube.
4. **¿Debe el documento de proceso (Word/HTML) listar los nombres de los archivos adjuntos?**
   **Recomendado: no** por ahora: el documento sigue byte a byte como es, y una lista de nombres de
   archivo que el lector no puede abrir sirve de poco. Puede añadirse después como un cambio
   propio.
5. **Condición para publicar.** **Recomendado: no se publica ninguna versión que lea la versión 3
   antes de cerrar las pérdidas del § 9.1** (entregas 1, 2, 4 y 5 del § 21), se puedan o no añadir
   adjuntos en ella.
6. **Dejar fuera los adjuntos** es una orden aparte, «Guardar una copia sin archivos adjuntos…», no
   una casilla de «Guardar como» (§ 9.3). **Recomendado: sí**, después de todo lo demás.

Las cuatro decisiones de RM-01 § 10 siguen como están, salvo el techo de la decisión 2 (punto 1
de arriba).

## 20. Promesas que el código actual no puede cumplir

Lo que este contrato exige y necesita un mecanismo que hoy no existe. Tamaños: S (horas), M (uno o
dos días), L (varios días), para un autor con sus pruebas.

| Requisito | Mecanismo que falta | Tamaño |
| --- | --- | --- |
| El lector de carpeta sabe qué entradas hay (§ 5.2) | `listFolderAttachments`, y `attachments` en la respuesta de `lila:readProject`/`lila:openRecent` | S |
| «Guardar como» y carpeta ↔ `.lila` llevan los bytes (§ 9.1) | `writeProjectFolder` recibe una fuente de bytes y escribe, copia y quita entradas; el proceso principal recuerda el contenedor de origen por proyecto | M |
| Una escritura sobre el mismo proyecto nunca pierde sus entradas (§ 9.1) | Un cambio en `writeLilaFileLocked` | S |
| Añadir un archivo en el escritorio (§ 5.2) | Una carpeta de preparación en `userData`, `lila:stageAttachment`, sus mitades de preload y `DesktopStore`, limpieza al cerrar y al arrancar | M |
| Abrir, exportar uno y previsualizar en el escritorio | `lila:openAttachment`, `lila:exportAttachment`, `lila:readAttachment`; el primer uso de `shell.openPath`; una carpeta temporal que se quita al cerrar | M |
| `lila:writeProject` informa de lo que le falta a una copia | Su resultado pasa de nada a un informe; `DesktopStore.saveProject` y quienes lo llaman | S |
| La copia de recuperación encuentra sus adjuntos (§ 11) | `recovery-source.json`, volver a autorizar el origen al restaurar, conservar la carpeta de preparación entre arranques | M |
| El navegador conserva los bytes tras recargar (§ 5.3) | Un almacén de bytes en IndexedDB — **no existe código de IndexedDB** — detrás de una interfaz para que las pruebas no necesiten una dependencia nueva | M–L |
| Nunca se escribe un archivo que no se pueda leer (§ 10.1) | Una guarda en `encodeLila`, y su código en los dos mapas de errores | S |
| El visor no descomprime los adjuntos (§ 9.2) | La opción `attachments: 'skip'` de `decodeLilaArchive` (`unzipSync` de fflate admite un filtro) | S |
| Deshacer tras un guardado que quitó una entrada (§ 4.3) | El almacén de bytes de la sesión conserva las entradas quitadas hasta el cierre: una copia a la preparación antes de quitar (escritorio), el mapa en memoria (navegador) | S, dentro de las dos filas de arriba |
| Los cambios externos en `attachments/` ofrecen recargar | `relevantProjectFile` | S |
| «Guardar una copia sin archivos adjuntos…» (§ 9.3) | Una escritura que no pasa a ser el repositorio abierto: una opción `copy` de `lila:writeProject` (el renderer no puede construir la copia: no tiene las demás entradas conservadas), y una orden | S–M |
| Una pantalla para cambiar `limits` | Una superficie de ajustes del repositorio, que no existe | M; no se exige |
| RM-01 § 9.3: 400 MB de memoria del renderer con el repositorio abierto, en el navegador | Lectura perezosa del archivo (conservar el `File`, leer entradas por tramos) y un escritor que reutilice las entradas intactas | L; **fuera de este contrato** — el presupuesto necesita la edición del § 22 |
| RM-01 § 9.3: guardar en 3 s / 5 s con 200 MB de adjuntos | Nada, si la medición en el hardware de referencia aguanta; si no, el mismo escritor | No se sabe hasta medirlo |

No hace falta ninguna dependencia nueva en ejecución: el SHA-256 es `crypto.subtle` (navegador y
Node) o `crypto` de Node, y el ZIP sigue siendo fflate.

## 21. Entregas sugeridas (no normativo)

Archivos calientes, donde dos entregas no deben correr en paralelo: `apps/web/src/App.tsx`,
`apps/web/src/PropertiesPanel.tsx`, `apps/web/src/strings.en.ts`, `apps/web/src/strings.es.ts`,
`apps/web/src/app.css`.

| # | Entrega | Tamaño | Dónde | Notas |
| --- | --- | --- | --- | --- |
| 1 | El modelo: gramática, validación V1–V8, `attachmentIndex`, `limitsOf`, el techo de 2 GiB, la guarda de `encodeLila`, `attachments: 'skip'` | M | Solo motor | En paralelo a la serie web. Ningún archivo caliente |
| 2 | Operaciones: `attachFile`, `detachFile`, `settleAttachments`, `pruneAttachments`, `verifyAttachment`; el arreglo del mismo proyecto en `writeLilaFile`; `attachment` rechazado en crear/actualizar | M | Solo motor | Tras la 1. En paralelo a la serie web |
| 3 | CLI y MCP: `catalog attach|detach|extract|attachments`, `project copy`, `project limits`, los resúmenes, `attachmentsRemoved`; `docs/CLI.md`, `docs/MCP.md` | M | Solo motor | Tras la 2 |
| 4 | Carpeta: `listFolderAttachments`, la fuente de bytes del escritor, el orden del commit, «Guardar como» y conversión; la regla del vigilante | M | Motor + `apps/desktop/src/projectWatcher.ts` | Tras la 2 |
| 5 | Escritorio: carpeta de preparación, los cuatro canales, `attachments` en `readProject`, el informe de escritura, `recovery-source.json` | L | **Necesita escritorio**: `bridge.ts`, `main.ts`, `preload.cts`, `DesktopStore.ts` | Tras la 4. Toca `strings.*` por los diálogos (caliente) |
| 6 | Navegador: el almacén de bytes de la sesión y su espejo en IndexedDB, `BrowserStore`, `project.ts` | M–L | `apps/web/src/store/`, `project.ts` | Tras la 2. En paralelo a 4–5. Caliente: `strings.*` |
| 7 | La ficha del documento: añadir, sustituir, quitar, abrir, exportar, estados, la vista previa de imagen | M | `CatalogPanel.tsx`, `catalogo.ts` | Tras la 5 y la 6. Caliente: `App.tsx`, `strings.*`, `app.css` |
| 8 | Una marca en los documentos que tienen archivo, en los selectores | S | `SelectorCatalogo.tsx` | Caliente: `PropertiesPanel.tsx`, `app.css`. Opcional |
| 9 | El visor se salta los adjuntos | S | `Visor.tsx` | Tras la 1. Independiente |
| 10 | «Guardar una copia sin archivos adjuntos…», «Quitar los adjuntos sin referencias» | S–M | **Necesita escritorio** para la copia | Caliente: `App.tsx`, `strings.*` |
| 11 | Medir el § 10.2 en el hardware de referencia A y B, en la app | S | — | Cierra la aceptación de rendimiento; puede abrir el escritor del § 20 |

Las entregas 1–4, con la 5, son aquello a lo que la decisión del dueño 5 condiciona una
publicación; los adjuntos pasan a ser utilizables con la 7.

## 22. Ediciones propuestas a los documentos compartidos

Las aplica el orquestador, no este cambio. El texto exacto está en el pull request; en resumen:

- **RM-01 § 1.2:** el techo de cada miembro de `limits` es 2.147.483.648, y «la app lo cambia desde
  los ajustes del repositorio» pasa a ser «a mano o con la CLI».
- **RM-01 § 5.1, § 5.3:** el navegador conserva su espejo de `localStorage` para el documento y
  añade un almacén de bytes; la copia de trabajo en IndexedDB y el almacén de conjuntos de cambios
  quedan como diseño de reserva.
- **RM-01 § 6:** sigue en pie, con las reglas que este contrato hace exactas (V1–V8, la regla de la
  base, los motivos de `E-ADJUNTO`, `empty`, la regla del nombre de archivo) y una remisión aquí.
- **RM-01 § 7:** la copia de recuperación registra su origen (`recovery-source.json`).
- **RM-01 § 8:** `E-LIMITE-ARCHIVO` se suma a los códigos nuevos.
- **RM-01 § 9.3:** la fila de memoria se aplica al renderer del escritorio; la del navegador es el
  total de adjuntos más 400 MB hasta que un archivo se pueda leer de forma perezosa.
- **`PROJECT_FORMAT.md`:** «Attachments are not part of this version» y el lugar de `attachments/`
  entre los nombres reservados, cuando exista el código — nunca antes.
- **`DECISIONS.md`:** ADR-036.

## Dónde estará el código

Sin construir todavía. `packages/engine/src/project/attachments.ts` (el modelo, el índice, las
operaciones; apto para el navegador), `packages/engine/src/project/lila.ts` (la guarda, la opción
`skip`), `packages/engine/src/project-fs/attachments.ts`, `projectIO.ts` y `lilaFile.ts` (la mitad
de disco), `packages/engine/src/cli-catalog.ts` (las órdenes), `apps/desktop/src/bridge.ts`,
`main.ts` y `projectWatcher.ts` (los canales, la carpeta de preparación, el vigilante),
`apps/web/src/store/` y `project.ts` (los almacenes de bytes), `apps/web/src/CatalogPanel.tsx` (la
ficha). El `core/` del motor sigue sin código de adjuntos.
