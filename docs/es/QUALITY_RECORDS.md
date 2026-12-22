# Registros de calidad (RM-10): auditorías, hallazgos y acciones

> Leer en: [English](../QUALITY_RECORDS.md).

**Estado:** propuesto el 2026-12-22 (ADR-043); el contrato de la épica de registros de calidad (#919,
sesión 17). Nada de este documento está implementado salvo lo que dice «hoy». Se apoya en
[el contrato del repositorio](REPOSITORY_CONTRACT.md) (RM-01), [los tipos del catálogo](CATALOG_TYPES.md)
(RM-03), [los adjuntos](ATTACHMENTS.md) (RM-04) y [las versiones](VERSIONS.md) (RM-09), y ocupa el espacio
que ADR-029 reserva para los registros de calidad.

**Debe**, **no debe** y **puede** son normativos. «La app» es la app web y la de escritorio por igual; «el
motor» es `@lila-modeler/engine` (y, a través de él, la CLI y el servidor MCP). «Hoy» significa
`origin/lote/a1-v2` en `a9d25dd4` (2.0.0-alpha.8 y trabajo posterior); «1.0.x» significa 1.0.2. Una
afirmación marcada **(ejecutado)** se comprobó ejecutando un motor compilado sobre archivos sintéticos;
**(leído)** significa que se leyó el código y no se ejecutó.

## 1. Qué añade este contrato

- **Tres clases de registro**: una **auditoría**, un **hallazgo** (no conformidad u observación) y una
  **acción** (correctiva o preventiva), un archivo JSON cada uno (§ 2).
- **Un interruptor**, apagado hasta que la persona lo enciende en el repositorio (§ 3).
- **Estados, fechas y pendientes vencidos** (§ 4), y vínculos con aquello de lo que trata un registro (§ 5).
- Una lista, un libro de Excel, comandos y tools de solo lectura, y una copia sin registros (§ 7, § 8).

Cinco reglas valen en todas partes:

1. **Un registro nunca cambia el modelo**, el catálogo, un mapa ni una versión, y ninguna operación sobre
   ellos cambia un registro.
2. **Apagar oculta, no borra.** Ningún interruptor, guardado ni app anterior quita un registro.
3. **No se recoge ningún nombre.** Lila nunca lee ni pregunta quién auditó, encontró, hizo o verificó algo, y
   no existe ni se reserva un campo para ello. Quien responde es un rol del catálogo.
4. **No se afirma nada.** Un estado es una etiqueta que cualquiera que tenga el archivo puede cambiar. Ninguna
   pantalla, exportación o respuesta dice que una organización cumple una norma.
5. **Ninguna otra salida gana un registro** (§ 10).

## 2. Los archivos

### 2.1 Disposición

```
records/quality.json                       the switch (§ 3)
records/quality-audit/<id>.json            one audit
records/quality-finding/<id>.json          one finding
records/quality-action/<id>.json           one action
```

Estos cuatro nombres son **los registros de calidad** allí donde una operación los abarca (RM-05 § 2.6). Las
mediciones de KPI (`records/kpi-observation/`), las versiones (`records/process-version/`) y cualquier otro
nombre bajo `records/` no lo son, y nada de aquí actúa sobre ellos. El manifiesto no cambia; los registros se
encuentran listando las carpetas, a un nivel de profundidad.

**Un archivo por registro**, no una lista por tipo: los registros se editan de uno en uno y durante meses, y
dos personas en git tocan entonces dos archivos. Cuesta unos 520 bytes de un `.lila` por registro (§ 11).

### 2.2 Los campos

Una sola tabla para los tres tipos, en el orden en que se escriben. Un campo que un tipo no tiene en la
columna «En» es allí un campo desconocido.

| Campo | En | Tipo | Obligatorio | Significado y validación |
| --- | --- | --- | --- | --- |
| `formatVersion` | todos | entero | sí | `1`. |
| `type` | todos | texto | sí | `quality-audit`, `quality-finding` o `quality-action`; igual a la carpeta. |
| `id` | todos | texto | sí | Igual al nombre del archivo sin `.json`. |
| `name` | todos | texto | sí | Lo que muestra la lista. Se escribe recortado. No vacío tras recortarlo, 200 caracteres como máximo, sin caracteres de control. No es clave ni único. |
| `state` | todos | texto | sí | Un token de § 4.1 para el tipo. |
| `kind` | hallazgo | texto | sí | `nonconformity` u `observation`. |
| `kind` | acción | texto | sí | `corrective` o `preventive`. |
| `description` | todos | texto | no | Texto libre, 4.000 caracteres como máximo. |
| `cause` | hallazgo | texto | no | Por qué ocurrió. Texto libre, 4.000 caracteres como máximo. |
| `about` | todos | lista | no | De qué trata el registro (§ 5.1). 50 entradas como máximo. |
| `auditRef` | hallazgo | id de auditoría | no | La auditoría que lo encontró. Un hallazgo puede venir del trabajo diario y no tener ninguna. |
| `findingRefs` | acción | lista de ids de hallazgo | no | Los hallazgos a los que responde. 50 como máximo. Una acción preventiva puede no tener ninguno. |
| `ownerRef` | todos | id de rol | no | El **rol** que responde del registro: de la auditoría, de resolver el hallazgo, de hacer la acción. |
| `evidenceRefs` | todos | lista de ids de documento | no | Los objetos `document` que guardan la evidencia (§ 6). 50 como máximo. |
| `foundOn` | hallazgo | fecha | no | El día en que se encontró. |
| `dueOn` | todos | fecha | no | El día para el que está planeada la auditoría, o en que el hallazgo o la acción deben estar terminados. |
| `doneOn` | auditoría, acción | fecha | § 4.2 | El día en que se hizo. |
| `closedOn` | hallazgo | fecha | § 4.2 | El día en que dejó de estar abierto. |
| `verifiedOn` | acción | fecha | § 4.2 | El día en que alguien comprobó si funcionó. |
| `effective` | acción | booleano | § 4.2 | Lo que dijo esa comprobación. |

- Los **caracteres** son puntos de código. El texto libre puede tener tabuladores y saltos de línea y ningún
  otro carácter de control; quien escribe usa LF para los saltos y omite un texto que queda en blanco al
  recortarlo. Las **fechas** son `YYYY-MM-DD`, una fecha real del calendario sin hora ni zona.
- **Ids.** La gramática es la de RM-01 § 2.3. Un id nuevo es `<type>-<12 characters of [0-9a-z]>`, no usado en
  ninguna de las tres carpetas por un archivo cargado o no. Dos tipos pueden tener el mismo id en un archivo
  hecho a mano: una referencia se busca en el tipo que espera, y un comando que recibe un id así pide
  `<type>/<id>` (`ambiguous-id`, § 9.2).
- **Cada relación se guarda una vez**: hallazgo → auditoría en `auditRef`, acción → hallazgo en `findingRefs`.
  Los hallazgos de una auditoría y las acciones de un hallazgo se derivan. No puede haber un ciclo.
- **Un id repetido en una lista, o una entrada igual de `about`, cuenta una vez**; la siguiente escritura de
  ese campo conserva el primero y quita la repetición, salvo que esta tenga miembros desconocidos: esa se queda. Una lista vacía se lee como ausente y no se escribe.
- **Sin `revision` ni marca de tiempo de un cambio.** Nada escribe un registro salvo la app, sobre el documento
  que tiene, y el escritorio tiene su propia comprobación de cambios en disco (`E-CAMBIO-EXTERNO`, leído). Dos copias
  que editan campos distintos no chocan así en git por un contador.
- **Escritura canónica**: el orden de la tabla, `JSON.stringify` con dos espacios, un salto de línea final y los campos
  desconocidos tras los conocidos, también dentro de una entrada de `about`. Un registro que nadie cambió
  conserva los bytes con que se leyó. En un archivo, los cuatro nombres van entre las entradas conservadas, por
  nombre (RM-01 § 1.5), y hacen que el repositorio sea de versión 3.

### 2.3 Un ejemplo completo

Los bloques son lo que produce quien escribe, byte a byte, con un salto de línea al final.

`records/quality-audit/quality-audit-4k9w2m7q1z8c.json`, una auditoría de una versión guardada:

```json
{
  "formatVersion": 1,
  "type": "quality-audit",
  "id": "quality-audit-4k9w2m7q1z8c",
  "name": "Front desk, autumn round",
  "state": "done",
  "about": [
    {
      "process": "process-h1chk1n0a2b3",
      "version": "version-4k9w2m7q1z8c"
    }
  ],
  "ownerRef": "role-h8ad7t0r3x5q",
  "dueOn": "2026-11-20",
  "doneOn": "2026-11-24"
}
```

`records/quality-finding/quality-finding-b7x1n5t9c3ld.json`:

```json
{
  "formatVersion": 1,
  "type": "quality-finding",
  "id": "quality-finding-b7x1n5t9c3ld",
  "name": "Identity not checked for late arrivals",
  "state": "open",
  "kind": "nonconformity",
  "description": "In 3 of 20 late arrivals the check-in form has no document number.",
  "cause": "The night shift checks guests in before the form is printed.",
  "about": [
    {
      "process": "process-h1chk1n0a2b3",
      "version": "version-4k9w2m7q1z8c",
      "element": "Task_Verify"
    },
    {
      "object": {
        "type": "control",
        "id": "control-h0d41lyr3c0n"
      }
    }
  ],
  "auditRef": "quality-audit-4k9w2m7q1z8c",
  "ownerRef": "role-h6sh3f8t2s7v",
  "evidenceRefs": [
    "document-h6n1ght4ud1t"
  ],
  "foundOn": "2026-11-24",
  "dueOn": "2027-01-31"
}
```

`records/quality-action/quality-action-p2w8k4r6y0mj.json`:

```json
{
  "formatVersion": 1,
  "type": "quality-action",
  "id": "quality-action-p2w8k4r6y0mj",
  "name": "Print the form when the booking is made",
  "state": "verified",
  "kind": "corrective",
  "findingRefs": [
    "quality-finding-b7x1n5t9c3ld"
  ],
  "ownerRef": "role-h6sh3f8t2s7v",
  "dueOn": "2026-12-10",
  "doneOn": "2026-12-08",
  "verifiedOn": "2026-12-20",
  "effective": true
}
```

### 2.4 Lectura

Un repositorio nunca deja de abrirse por un registro. Un archivo que incumple una regla queda **excluido,
explicado en `problems` y conservado byte a byte**, como `<detail> Not loaded; kept as is.`, con el primer
detalle que corresponda:

| Orden | Situación | `<detail>` |
| --- | --- | --- |
| 1 | Más de 1.048.576 bytes | `the file is larger than 1 MiB.` |
| 2 | No es UTF-8, no es JSON o no es un objeto | El mensaje del intérprete, o `the content is not a JSON object.` |
| 3 | Listas u objetos anidados a más de 64 niveles; el propio registro es el nivel 1 | `the content is nested more than 64 levels deep.` |
| 4 | El nombre del archivo no es un id | `the file name is not an object id (^[a-z0-9][a-z0-9-]{0,63}$).` |
| 5 | Otro `formatVersion` | `"formatVersion" <n> is not understood by this version.` |
| 6 | Un campo que incumple § 2.2 por sí solo, en el orden de su tabla; que falte `formatVersion` es este caso | `"<field>" is not valid.` |

- Lo que solo está mal **frente a otra cosa** (un destino que no está, una fecha que no corresponde al estado)
  no excluye: el registro se carga y § 9.1 lo informa.
- La regla 3 existe porque `JSON.parse` lee un campo desconocido anidado 5.000 veces y después hace fallar a
  `JSON.stringify` **(ejecutado)**: un registro así podría abrirse y nunca guardarse.
- **Un archivo de registro** es cualquier `<name>.json` directamente en una de las tres carpetas, se llame como se
  llame. Está *cargado* o *excluido*. Cualquier otro nombre allí se conserva sin una línea, como hoy todo lo que
  hay bajo `records/`, y nunca se cuenta.
- Quien escribe nunca escribe un archivo que esta tabla excluiría; la operación se rechaza (`invalid`).
- Una versión posterior que añada un campo opcional no necesita otro `formatVersion`; una que añada un estado
  o un token, suba un límite o cambie un significado, sí.

## 3. El interruptor

### 3.1 Dónde está

`records/quality.json`, con las reglas de lectura de § 2.4 (la regla 4 no se aplica):

```json
{
  "formatVersion": 1,
  "enabled": true
}
```

`enabled` es un booleano obligatorio. **Encendido** significa que este archivo está cargado y dice `true`. Todo
lo demás es apagado: sin archivo (el valor por defecto), `false`, o un archivo que quedó excluido. Los campos
desconocidos se conservan.

**Por qué un archivo.** Se probaron tres sitios guardando, copiando en las cuatro direcciones, borrando y
renombrando un proceso y borrando un objeto, en alpha.3 y alpha.8, versiones 1 a 3 **(ejecutado)**:

| Sitio | Qué hacen esas versiones |
| --- | --- |
| Un miembro nuevo del manifiesto | **Lo pierde cada guardado**, en el archivo y en la carpeta, sin decir nada |
| Un miembro dentro de `limits` | Se conserva en la versión 3; las versiones 1 y 2 no tienen `limits`, y los dos ajustes no tienen nada en común |
| `records/quality.json` | Todas lo conservan byte a byte |

Es del repositorio, así que viaja con él: quien abre una copia ve lo que veía su autor.

### 3.2 Encendido y apagado

| | Apagado, sin registros | Apagado, con registros | Encendido |
| --- | --- | --- | --- |
| La app | Nada salvo el interruptor | Lo mismo, y una vez por apertura el aviso «ocultos» de § 3.3 | La lista (§ 7), los formularios y la sección de § 5.4 |
| Escribir un registro | Se rechaza (`off`) | Se rechaza (`off`) | § 4, § 5 |
| CLI y MCP | § 7.5 | § 7.5: los números, sin contenido | § 7.4 |
| Lint (§ 9.1) | — | No dice nada | Dice todo |
| `problems` de un archivo excluido (§ 2.4) | — | Se dice | Se dice |
| Se borra algo que nombra un registro, o un documento pierde su archivo (§ 5.3) | — | Se dan los números, y la evidencia está protegida | Lo mismo |
| Cada ruta de guardado (§ 8.1) | — | Se conservan | Se conservan |

- **Dónde**: una vista "Quality records" / «Registros de calidad», que se abre desde el menú Archivo, planeada como
  lo demás. Apagado, tiene los textos de § 3.3 y el interruptor; encendido, la lista de § 7.2 con el interruptor
  debajo. No está en el diálogo de Ajustes, que es de la app y no de un repositorio.
- **Encender** escribe el archivo con `true`. En un proyecto de versión 1 o 2 hace la pregunta que hace el
  primer objeto del catálogo (`wouldUpgrade`), porque lo vuelve de versión 3. Un `.bpmn` suelto no tiene
  interruptor.
- **Apagar** escribe `false` y no borra nada. Cuando ya está apagado, con archivo o sin él, no se escribe nada. La app dice el texto de § 3.3 y cuántos registros se quedan.
- Con un `records/quality.json` que quedó excluido, ambos se rechazan (`settings-unreadable`): alguien tiene
  que corregir ese archivo.
- Solo la app lo enciende o apaga, por un comando explícito de la persona. Es un solo cambio, que se deshace
  como las escrituras de § 4.4.
- Ocultar **no es proteger**: quien tiene el archivo tiene los registros. § 8.2 es la forma de dejarlos fuera.

### 3.3 Textos normativos

| Dónde | Inglés | Español |
| --- | --- | --- |
| Junto al interruptor, antes de encenderlo, y al inicio de la lista | `Audits, findings and actions change often, and several people follow them. Keeping them in a file is optional and not recommended: two people can edit two copies, and nothing brings them together or records who changed what.` | `Las auditorías, los hallazgos y las acciones cambian a menudo y los siguen varias personas. Guardarlos en un archivo es opcional y no se recomienda: dos personas pueden editar dos copias, y nada las junta ni registra quién cambió qué.` |
| Junto al interruptor, y en la hoja `summary` de § 7.3 | `They are notes of your own work. They do not show that a standard is met.` | `Son notas de tu propio trabajo. No demuestran que se cumpla ninguna norma.` |
| Al apagarlo | `The records will be hidden, not deleted: <n> stay in the file and in every copy of it.` | `Los registros se ocultarán, no se borrarán: <n> se quedan en el archivo y en cada copia.` |
| Apagado, con registros («ocultos») | `This project holds <n> quality records that are hidden. They travel with every copy.` | `Este proyecto contiene <n> registros de calidad que están ocultos. Viajan con cada copia.` |
| Junto a `name`, `description` y `cause` | El texto de RM-09 § 4.4 para `name` y `note` | El mismo |
| Al añadir evidencia | `The file travels with every copy of the project. Check whether it names people.` | `El archivo viaja con cada copia del proyecto. Revisa si nombra a personas.` |

`<n>` cuenta los archivos de registro (§ 2.4), incluidos los excluidos.

## 4. Estados y fechas

### 4.1 Estados y transiciones

| Tipo | Estado | Inglés | Español | Puede pasar a |
| --- | --- | --- | --- | --- |
| auditoría | `planned` | Planned | Planeada | `done`, `cancelled` |
| | `done` | Done | Hecha | `planned` |
| | `cancelled` | Cancelled | Cancelada | `planned` |
| hallazgo | `open` | Open | Abierto | `closed`, `dismissed` |
| | `closed` | Closed | Cerrado | `open` |
| | `dismissed` | Dismissed (it was not a finding) | Descartado (no era un hallazgo) | `open` |
| acción | `open` | Open | Abierta | `done`, `cancelled` |
| | `done` | Done, not verified | Hecha, sin verificar | `verified`, `open` |
| | `verified` | Verified | Verificada | `open` |
| | `cancelled` | Cancelled | Cancelada | `open` |

El primer estado de cada tipo es su estado **pendiente**. Cualquier otra transición se rechaza (`transition`),
incluida la del estado que ya tiene. Un registro puede crearse en cualquier estado, con las fechas que ese
estado necesita.

- **Reabrir** es la transición de vuelta al estado pendiente. Quita las fechas de § 4.2 y `effective`. No se
  guarda historial.
- **Ninguna escritura crea un par de una acción `open` y un hallazgo que no está `open`**: se rechaza
  (`open-actions`). Tres escrituras pueden: un hallazgo deja de estar `open` mientras lo nombra una acción abierta;
  una acción pasa a `open`, o se crea así, mientras nombra un hallazgo de esos; una acción abierta gana uno en
  `findingRefs`. **Un par que el archivo ya tenía nunca rechaza una escritura**, así que cualquiera de los dos
  registros se puede renombrar, terminar o desvincular, de uno en uno. El rechazo nombra el hallazgo o, si se
  escribe una acción, el primero de esos en su `findingRefs`. La app ofrece abrir el hallazgo, o terminar o desvincular las acciones.
- Cerrar un hallazgo cuyas acciones están hechas y **sin verificar** se permite; la confirmación dice cuántas.
- **Una acción que no funcionó** está `verified` con `effective: false`. La app ofrece entonces una acción nueva
  para los mismos hallazgos; reabrir la anterior borraría el resultado. Nunca cambia el hallazgo ni la
  evaluación de un riesgo (RM-03 § 6.4).

### 4.2 Las fechas de cada estado

| Estado tras la escritura | `doneOn` | `closedOn` | `verifiedOn` | `effective` |
| --- | --- | --- | --- | --- |
| auditoría o acción `done` | Obligatorio | — | No se acepta | No se acepta |
| acción `verified` | Obligatorio | — | Obligatorio | Obligatorio |
| hallazgo `closed`, `dismissed` | — | Obligatorio | — | — |
| cualquier otro | No se acepta | No se acepta | No se acepta | No se acepta |

- **Una transición** toma cada fecha obligatoria de lo que se da; si no, de lo guardado cuando el estado que
  deja lo acepta; si no, del valor por defecto, y quita los valores guardados que el estado nuevo no acepta. `effective` no tiene valor por defecto: lo da
  quien llama.
- **El valor por defecto** es hoy, salvo donde hoy incumpliría el orden de abajo frente a la otra fecha de su par:
  entonces es esa otra fecha. Así, un valor por defecto nunca se rechaza, ni siquiera cuando un colega en otra zona
  horaria ya guardó mañana.
- **Sin una transición**, un valor obligatorio puede cambiarse o añadirse y no quitarse, y uno que no se acepta puede
  quitarse y no darse. Ambos rechazos son `invalid` con ese campo.
- `dueOn` y `foundOn` son opcionales en todos los estados, pueden ponerse, cambiarse o quitarse en cualquier
  momento, y el motor nunca los rellena. El formulario propone hoy para `foundOn`.
- **Orden.** Un `foundOn`, `doneOn`, `closedOn` o `verifiedOn` **dado** no es posterior a hoy. Cuando una escritura
  da una fecha del par `foundOn` ≤ `closedOn`, o `doneOn` ≤ `verifiedOn`, el par se comprueba en el resultado. Se
  rechaza (`invalid`) con el campo que se dio, y con `closedOn` o `verifiedOn` cuando se dieron las dos. `dueOn` no tiene regla de orden: una fecha ya pasada
  es un pendiente vencido, no un error. No se compara nada entre dos registros.
- **Solo se comprueba lo que cambia una escritura.** Un archivo con otra combinación se carga (§ 9.1), se puede
  renombrar y se puede corregir campo a campo.

### 4.3 Vencido

Un registro está **vencido** cuando está en su estado pendiente, tiene `dueOn` y `today` es posterior a él. Ese
mismo día no lo está. Vencido se calcula y nunca se guarda; no cambia ningún estado, no interrumpe nada y no
envía nada. Una acción hecha y sin verificar no está vencida: la lista tiene un filtro para ella (§ 7.1).

`today` se da, toma su valor por defecto y se informa como en RM-09 § 4.3.

### 4.4 Escribir

Crear, actualizar, borrar y el interruptor son operaciones sobre el proyecto abierto; el archivo cambia con el
siguiente guardado. Cada una es un solo cambio, que «Deshacer el último cambio del catálogo» revierte como un
cambio del catálogo, y rechaza cuando uno de esos registros se editó desde entonces; en Studio es una entrada
de su línea de cambios. Nunca entra en el historial de deshacer de un diagrama.

**Las referencias añadidas se comprueban, las guardadas no** (la regla de RM-03 § 8.2): un id que una escritura
añade a `ownerRef`, `evidenceRefs`, `auditRef`, `findingRefs` o `about` debe resolverse; si no,
`no-reference`. Un `element` se acepta con el aviso `element-not-checked`, como hace RM-05 § 10.3.

**Borrar un registro** pide confirmación. Uno que otros nombran se rechaza (`in-use`, con sus ids) salvo que
quien llama diga `removeReferences`: entonces los hallazgos pierden su `auditRef`, o las acciones ese id de
`findingRefs`, y se quedan. La app ofrece exactamente eso, y dice cuántos. Los documentos de evidencia se quedan
en el catálogo, y la confirmación dice cuántos: después, § 8.2 ya no sabe que eran evidencia.

## 5. De qué trata un registro

### 5.1 Las entradas de `about`

Cada entrada es una de estas, y nunca ambas:

| Entrada | Apunta a | Se resuelve cuando |
| --- | --- | --- |
| `{ "process": <id> }` | El proceso, como su borrador de trabajo | El repositorio tiene ese proceso |
| `{ "process", "element": <BPMN id> }` | Un elemento del borrador de trabajo | Y su modelo tiene ese elemento |
| `{ "process", "version": <id> }`, con o sin `element` | Una versión guardada, o un elemento de ella | RM-09 § 12; un elemento, en el modelo congelado |
| `{ "object": { "type", "id" } }` | Un objeto del catálogo | `type` es `risk` o `control`, y uno tiene ese id |

- `process`, `version` y el `id` de un objeto son textos de la gramática de ids, `type` uno de la gramática de
  tipos (RM-01 § 2.4), `element` un texto no vacío de 200 caracteres como máximo. Una entrada que lo incumple
  hace inválido `about` (§ 2.4).
- Dos entradas son iguales cuando lo son estos miembros. El orden se conserva y no significa nada.
- Otro `type` que no sea `risk` o `control` se lee, se conserva y se muestra sin resolver; una escritura no lo
  añade. A un rol, un sistema o un documento se llega por el proceso que lo usa.
- **Versión o borrador nunca se adivina.** Una entrada con versión abre esa versión, en solo lectura, y una sin
  ella abre el borrador de trabajo. Cuando la auditoría de un hallazgo nuevo nombra una versión, el formulario
  propone la misma; cuando una auditoría nueva nombra un proceso con exactamente una versión liberada, propone
  esa.
- No se guarda ningún nombre. Un destino que ya no está se muestra con su id y "not in this repository" / "no
  está en este repositorio"; una versión, con las palabras de RM-09 § 12.

### 5.2 A qué concierne un registro

Un registro **nombra** sus propias referencias. **Concierne** a lo que nombra su `about` y, si es una acción, a
lo que nombra el `about` de sus hallazgos. Lo segundo se deriva cada vez y nunca se copia en la acción. Los
números de § 5.3 usan *nombra*; los filtros y § 5.4 usan *concierne*, y señalan lo que llegó por un hallazgo
(`via`, § 7.4).

### 5.3 Cuando se borra un destino, o la evidencia pierde su archivo

Un registro dice qué se encontró un día, y eso sigue siendo cierto: **borrar, reemplazar o renombrar algo nunca
cambia un registro**, como con las mediciones (RM-05 § 10.4) y las versiones (RM-09 § 3.4).

| Se borra | Qué pasa |
| --- | --- |
| Un proceso | No se rechaza por los registros. Las entradas con versión se siguen resolviendo mientras la versión se conserve |
| Un elemento | No se pregunta nada. La entrada queda sin resolver |
| Una versión | No se rechaza (RM-09 § 12) |
| Un riesgo, un control, un rol | Los usos de RM-01 § 3.4 y RM-07 § 10.3 rechazan como siempre; los registros no. `replaceWith` y `removeReferences` no tocan los registros |
| Un documento | Sus demás usos rechazan como siempre; después, la regla de abajo |

**La evidencia no se pierde en silencio.** Esta es la única regla, encendido o apagado, para la app, la CLI y MCP,
también en modo de prueba. Tres operaciones **se rechazan** (`LILA-CATALOG`, motivo `is-evidence`) salvo que quien llama
diga `dropEvidence` (CLI `--drop-evidence`; en la app, la confirmación):

- **borrar un documento**, también con `replaceWith`, que un registro cargado nombra como evidencia;
- **quitar o reemplazar el archivo** de un documento así (RM-04 § 6.2; `lila catalog detach` y `attach`); adjuntar de
  nuevo los mismos bytes no es reemplazar;
- **cualquiera de las tres sobre un documento con `attachment`, sea cual sea, mientras haya un archivo de registro
  excluido**. Ese archivo puede nombrarlo. No se busca nada en él: un texto roto no puede demostrar que falta un id.

Con `dropEvidence` la operación sigue, ningún registro cambia, y la entrada se queda, sin resolver cuando el documento
ya no está. Un documento sin archivo se rechaza solo por el primer motivo: lo que se perdería es dónde está la
evidencia. El texto une las frases que correspondan:

| Cuándo | Inglés | Español |
| --- | --- | --- |
| Siempre, primero | `document/<id>: nothing was changed.` | `document/<id>: no se cambió nada.` |
| Lo nombran registros cargados | `It is evidence of <n> quality records.` | `Es evidencia de <n> registros de calidad.` |
| Hay archivos de registro excluidos | `<m> files of quality records could not be read and may name it: <files>.` | `<m> archivos de registros de calidad no se pudieron leer y podrían nombrarlo: <files>.` |
| Tiene `attachment` | `Its file will leave the project unless another document uses it.` | `Su archivo saldrá del proyecto salvo que lo use otro documento.` |
| El interruptor está apagado | `Quality records are hidden; they are turned on in the view "Quality records" of the app.` | `Los registros de calidad están ocultos; se encienden en la vista «Registros de calidad» de la app.` |
| Siempre, al final | `To go on, pass dropEvidence (CLI: --drop-evidence).` | `Para seguir, pasa dropEvidence (CLI: --drop-evidence).` |

**Los números.** La respuesta de todo borrado de un proceso, una versión o un objeto del catálogo, también en modo de
prueba, y la confirmación de la app, tienen dos miembros, cada uno solo cuando no es 0. No dan ningún nombre ni id de un
registro:

- `qualityUses`: cuántos registros cargados tienen una referencia **a lo que se borra**, cada registro una vez en toda la
  operación. Una entrada con versión cuenta para la versión y no para su proceso; así, con `deleteVersions` el proceso y
  sus versiones son una sola pregunta. Una referencia a algo que ya faltaba no cuenta; una entrada cuyo elemento ya
  faltaba, sí.
- `unreadableRecords`: cuántos archivos de registro están excluidos, y por eso no están en ese número.

### 5.4 Dónde se usa, fichas e impacto

- **En pantalla, solo mientras está encendido**: la ficha de un proceso, un riesgo, un control, un rol o un
  documento, y el panel de un elemento, tienen una sección «Registros de calidad» con los que le conciernen (de
  un rol, los que tiene a su cargo; de un documento, aquellos de los que es evidencia), los pendientes primero:
  los primeros 50, el número del resto y una forma de ir a la lista con ese filtro. En un elemento, los que tratan de una versión se listan bajo el nombre de esa versión.
- Es una sección junto a la ficha. `objectCard`, `processCard`, `usageIndex` y las exportaciones de ambas fichas
  no cambian; desde la línea de comandos la pregunta es un filtro de § 7.4.
- **El informe de impacto no sigue los registros** (RM-06 § 6): nada del modelo depende de uno.
- Un documento que solo es evidencia sigue **sin uso** en el resumen del repositorio, cuya salida no cambia. Lo
  que lo protege es § 5.3.

## 6. Evidencia

**Un registro no tiene archivos propios.** La evidencia es una lista de objetos `document`, como en un control
(RM-03 § 4.6), y cada documento tiene su adjunto, su `url` o ninguno.

- RM-04 no cambia lo que es un adjunto. A la entrada la referencia su documento, así que nunca se informa como
  sin referencias ni se limpia mientras el documento exista, y los tipos, los límites de 20 MB y 200 MB y cada
  ruta de guardado son los de RM-04.
- El formulario de un registro permite elegir un documento o añadir un archivo: esto crea el documento y adjunta
  el archivo como dice RM-04 § 6.1, y después lo nombra. Un hallazgo con tres fotos tiene tres documentos.
- Reemplazar el archivo de un documento reemplaza la evidencia, tras la pregunta de § 5.3; Lila no guarda la anterior. Un registro que deba
  conservar lo que se vio un día usa su propio documento.

## 7. La lista, el libro de Excel, la CLI y MCP

### 7.1 La lista y sus filtros

`qualityList` (§ 12) es la única lista. Los filtros se combinan, y cada uno es opcional:

| Filtro | Deja |
| --- | --- |
| `type`, `kind`, `state` | Ese token. `pending` como estado es el estado pendiente de cada tipo |
| `overdue` | § 4.3 |
| `process` | Lo que concierne a ese proceso, incluido cualquier elemento o versión de él |
| `element`, `version` | Con `process`: lo que concierne a ese elemento, en el borrador o en cualquier versión; esa versión |
| `object` | `<type>/<id>`. Un riesgo o un control: lo que le concierne. Un rol: lo que tiene a su cargo. Un documento: aquello de lo que es evidencia |
| `audit`, `finding` | Una auditoría, sus hallazgos y las acciones de estos; un hallazgo y sus acciones |

**Orden**: primero los pendientes, por `dueOn`, al final los que no lo tienen; después los demás, primero el más
reciente de sus `doneOn`, `closedOn` y `verifiedOn`, al final los que no tienen ninguno. Empates: auditoría,
hallazgo, acción; después el id, por unidad de código.

### 7.2 Qué muestra la app

- Una sola lista con esos filtros, el número de vencidos y, en cada fila, su tipo, nombre, estado, fecha,
  responsable y de qué trata. «Vencido» es una palabra con su fecha, nunca solo un color. La primera vista deja
  lo que no está terminado: los registros pendientes y las acciones sin verificación.
- Un formulario para cada tipo, solo con las acciones que permite § 4.1. Una auditoría lista sus hallazgos; un
  hallazgo, sus acciones; ambos pueden añadir uno ya vinculado.
- Los archivos que no se pudieron leer se dicen sobre la lista, con su motivo.
- Nada aparece por sí solo: ninguna insignia fuera de esta vista, ningún mensaje en una fecha.

### 7.3 El libro de Excel

`.xlsx`, **solo exportación**; ninguna importación lo lee. Siempre todos los registros cargados: las hojas se
filtran en la hoja de cálculo. Las hojas, en este orden:

| Hoja | Columnas |
| --- | --- |
| `summary` | `key`, `value`: `today`, `audits`, `findings`, `actions`, `overdue`, `unreadable`, los números de `counts` (§ 7.4), y después `note` con el segundo texto de § 3.3 en el idioma de la exportación |
| `quality-audit`, `quality-finding`, `quality-action` | Los campos que el tipo tiene en § 2.2, en ese orden, sin `formatVersion` ni `type`; `overdue` después de `dueOn`. A cada uno de `about`, `auditRef`, `findingRefs`, `ownerRef` y `evidenceRefs` le sigue `<field>.name` |
| `unreadable` | `file`, `message` (§ 7.5). Solo cuando hay alguno |

- Filas en el orden de los ids. Las tres hojas están siempre. Los nombres de hoja, las claves y los tokens no se
  traducen.
- Las celdas siguen RM-03 § 10: fechas como texto, ids unidos con `; `, `TRUE` o vacío en `overdue`. `about` es su
  JSON compacto, las entradas como las define § 5.1. `effective` es `TRUE` o `FALSE`, y vacío cuando falta. `about.name` une con `; `: de un proceso
  `<process name>`, `<process name> (<version name>)`, con ` / <element name or id>` cuando lo tiene; de un objeto,
  su nombre. Cada parte que no se resuelve es su id entre corchetes, sola: `Check-in / [Task_Gone]`,
  `Check-in ([version-gone]) / [Task_Verify]`, `[process-gone] / [Task_Verify]`, `[control-gone]`. Un elemento sin
  nombre, o cuyo modelo no se pudo leer, es su id sin corchetes. Un proceso con el nombre en blanco es su slug.
- **Toda celda es texto o número con tipo, nunca una fórmula**, así que un nombre que empieza con `=` se muestra
  como se escribió. No hay CSV. Una fila con una celda de más de 32.767 caracteres se omite y se informa, como
  dice RM-03 § 10.

### 7.4 Comandos y tools

Todos de **solo lectura**: nada de aquí crea, cambia o borra un registro ni el interruptor. Reciben el `.lila`.

| CLI `lila quality …` | MCP | |
| --- | --- | --- |
| `list <file> [--type t] [--kind k] [--state s] [--overdue] [--process slug [--element id] [--version id]] [--object type/id] [--audit id] [--finding id] [--today date]` | `list_quality_records` | § 7.1. MCP recibe los mismos nombres, y devuelve 100 filas desde `offset` salvo `limit`, 500 como máximo |
| `show <file> <id>`, o `<type>/<id>` | `get_quality_record` | Un registro |
| `export <file> --out <file.xlsx> [--force]` | `export_quality_records` (`saveTo`, `overwrite`) | § 7.3. Nunca sobre el `.lila`. Responde `{ file, project, today, rows, leftOut, unreadable }`: cuántas filas se escribieron, `[{ type, id, field }]` de las filas de la última regla de § 7.3, y cuántos archivos de registro se excluyeron |

Todos reciben `--today`, `--persons` y `--locale`, y `--json` en la CLI; en MCP, `today`, `persons` y `locale`.
`<slug>` puede ser el id de un proceso que ya no está, y un destino que ya no está da los registros que aún lo
nombran. `--audit` o `--finding` con un id que no tiene ningún registro cargado se rechaza (`no-record`).

**El JSON.** Miembros en este orden; los que llevan `?` se omiten cuando no tienen valor:

| Respuesta | Miembros |
| --- | --- |
| list | `file`, `enabled`, `today`, `counts`: `{ audits, findings, actions, overdue, unreadable }` de todo el repositorio, `total`: filas tras los filtros, `records`: filas, `unreadable`: `[{ file, message }]` |
| una fila | `type`, `id`, `name`, `state`, `kind?`, `via?`, `about?`, `audit?`, `findings?`, `owner?`, `evidence?`, `foundOn?`, `dueOn?`, `overdue`, `doneOn?`, `closedOn?`, `verifiedOn?`, `effective?` |
| show | `file`, `today`, `record`: la fila más `description?`, `cause?` y `through?`, `linked`: las filas de los hallazgos de una auditoría o de las acciones de un hallazgo |

- `counts`: `audits`, `findings` y `actions` son los registros cargados, `unreadable` los archivos de registro
  excluidos. Los cuatro juntos son el `<n>` de § 3.3 y lo que cuenta el límite de § 11.
- `via` está cuando una fila pasó un filtro de `process`, `element`, `version` u `object` solo por un hallazgo: el
  id del primero en su `findingRefs`.
- `through`, solo en `show`, es a lo que concierne una acción por sus hallazgos: entradas como las de `about`, las
  iguales una vez, con `finding`, el id del primero que la tiene.
- Una referencia es `{ id, name, resolved }`, con `name` en `null` cuando no se resuelve. Una entrada de `about` es
  `{ process, version?, element? }`, cada uno una referencia, `process` con su `slug` cuando se resuelve; u
  `{ object }`, una referencia con `type`. Un elemento cuyo modelo no se pudo leer tiene `resolved: null`.

### 7.5 Límites, archivos ilegibles y el interruptor

- **Referencias.** Las filas de una respuesta tienen como máximo **50.000** referencias en la CLI y **1.000** en MCP, y
  `show` lo mismo con sus filas de `linked`. Son las entradas de `about`, `findings`, `evidence` y `through`, una cada
  una, tomadas en el orden de las filas y de los miembros; `audit` y `owner` están siempre. A partir de ahí una lista se
  corta, y `<member>NotListed` a su lado es el número exacto del resto.
- **Nombres.** El `name` de una referencia tiene 200 caracteres como máximo, cortado con `…`.
- **Filas.** La CLI las da todas. En MCP `linked` tiene 100, con `linkedNotListed`.
- **Archivos e ids.** `unreadable` y `leftOut` tienen los primeros 100, con `unreadableNotListed` y
  `leftOutNotListed`; en § 8.2, igual. Un rechazo nombra los primeros 20 ids o archivos, y después `and <k> more` / `y <k>
  más`.
- Cada `…NotListed` está solo cuando no es 0, y nada se corta sin uno. El libro tiene todas las filas.
- **`message`** de un archivo ilegible, en `list` y en el libro, pasa la regla de #1061 (`scrubber`): sin `persons`, lo que el
  intérprete cita del archivo se corta a `…` y un id de una persona se reemplaza. `file`, que dice qué corregir, se queda.
- **Apagado**: `list` responde con `enabled: false`, los números de `counts` salvo `overdue`, que es `null`, `total: 0`, y
  `records` y `unreadable` vacíos, con `unreadableNotListed`; la CLI imprime el texto «ocultos» de § 3.3 y sale con 0.
  `show` y `export` se rechazan (`off`). La persona los ocultó, y el proveedor del modelo de un agente lee lo que
  devuelve una tool. Las líneas de § 2.4 en `problems` se quedan: dicen qué archivo corregir, con la misma regla.

## 8. Guardados y copias

### 8.1 Cada ruta de guardado

Los registros y el interruptor son parte del documento, como los mapas y las mediciones. Así que guardar en el
sitio, Guardar como en las cuatro direcciones, `lila project copy`, «Guardar una copia sin archivos adjuntos»,
una descarga y el `recovery.lila` del escritorio los llevan todos, y un registro borrado en la sesión lo
quita el siguiente guardado en el sitio y no lo lleva una copia (RM-04 § 9.1). Los archivos excluidos y ajenos son
entradas conservadas.

**Un navegador no tiene copia de recuperación.** Al recargar se abre el último documento guardado en él, con sus
registros: uno escrito después se pierde con los demás cambios sin guardar, y el navegador pregunta antes de salir de
la página. #1265 lo ejecutó con un cambio de la app de hoy; este contrato solo lo leyó.

| Operación | Registros |
| --- | --- |
| Renombrar o editar un proceso o un objeto | Ningún registro cambia |
| Duplicar un proceso; importar un proceso, un objeto o un repositorio | No viene ningún registro. Una importación de un repositorio, que hoy no existe y no tiene corte aquí, debe decirlo cuando el origen tiene alguno |
| Crear, recuperar o comparar una versión | Una versión no contiene ninguno |
| Todo comando de la CLI y tool de MCP que escribe | Los cuatro nombres, byte a byte |

### 8.2 «Guardar una copia sin registros»

`Save a copy without quality records…` / `Guardar una copia sin registros de calidad…` escribe un `.lila` nuevo
del proyecto abierto, sea un `.lila` o una carpeta, con los cambios sin guardar. Está siempre que el proyecto
tenga uno de los cuatro nombres, encendido o apagado. El proyecto abierto no cambia, sigue abierto y sigue sin
guardar si lo estaba. Dónde se puede escribir la copia, y la descarga del navegador, son RM-04 § 9.3.

| | En la copia |
| --- | --- |
| Toda entrada bajo las tres carpetas, a cualquier profundidad: cargada, excluida, ajena, esté como esté el interruptor | **Fuera** |
| `records/quality.json` | **Fuera**, así que la copia está apagada |
| Mediciones de KPI, versiones, mapas, catálogo, corridas, adjuntos, todo lo demás | Va, por la regla de copia de RM-04 § 9.1. El diálogo dice que las mediciones y las versiones se quedan |
| Documentos que son evidencia, con sus archivos | Van, salvo que la persona pida otra cosa (abajo) |
| Archivos adjuntos a los que no se refiere ningún documento (V5 de RM-04) | Van, y el diálogo los cuenta |

- Los nombres se comparan con `folderNameKey`, así que `records/Quality-Audit/x.json` también queda fuera.
- **Los documentos de evidencia pueden contar lo que decían los registros**, así que antes de escribir el diálogo muestra,
  cada cosa bajo su título y solo cuando hay algo:
  - **solo evidencia**: un registro cargado nombra el documento, y ningún proceso, objeto del catálogo, mapa o versión.
    Una casilla, apagada por defecto, los deja fuera también, con los archivos a los que no se refiere ningún otro
    documento (RM-04 § 4.3);
  - **evidencia que se queda**, aun con la casilla: otra cosa la usa, o un proceso, un mapa, una versión o un objeto del
    catálogo no se pudo leer, y nada puede demostrar que no se usa. Entonces todo documento de evidencia está aquí;
  - **los archivos de registro que no se pudieron leer**, "so their evidence is not listed" / «así que su evidencia no
    aparece en la lista»;
  - cuántos archivos adjuntos no tienen un documento que se refiera a ellos. alpha.8 deja uno al borrar un documento de
    evidencia **(ejecutado)**; «Quitar los adjuntos sin referencias» (RM-04 § 4.3) los saca antes de la copia.
- **CLI**: `lila project copy <in.lila> --out <out.lila> --without-records [--without-evidence]`, que se combina con
  `--without-attachments`. `--without-evidence` solo es un uso inválido. No hay tool de MCP, como decide RM-04 § 15 para
  las copias. La respuesta gana estos, encendido o apagado, los cinco últimos solo cuando no están vacíos ni son 0:
  `recordsLeftOut`, cuántas entradas; `evidenceLeftOut`, cuántos documentos; `evidenceOnly`, ids, se dejen fuera o no;
  `evidenceKept`, `[{ id, reason }]` con `used` o `unknown`; `recordsUnreadable`, nombres de archivo;
  `unreferencedAttachments`, cuántos hay en la copia.

## 9. Diagnósticos

### 9.1 Lint

Avisos, en `catalogWarnings` de `lila validate` y `validate_bpmn` y en los problemas de la app, solo mientras está
encendido. Los últimos de todos, por archivo, después en el orden de esta tabla y de § 2.2. La entrada es
`{ code, file, field, message }`. Ambos textos son normativos:

| Código | Cuándo | Inglés | Español |
| --- | --- | --- | --- |
| `W-REGISTRO-AUSENTE` | Una referencia de un registro no se resuelve; uno por cada una distinta | `<file>: <field> names <target>, which is not in the repository; it is kept as it is.` | `<file>: <field> nombra <target>, que no está en el repositorio; se conserva tal cual.` |
| `W-REGISTRO-ESTADO` | Falta una fecha o `effective` que § 4.2 exige para el estado, o está una que no acepta; el primer campo | `<file>: "<field>" does not fit the state <state>; it is kept as it is.` | `<file>: «<field>» no corresponde al estado <state>; se conserva tal cual.` |
| `W-REGISTRO-FECHAS` | `closedOn` anterior a `foundOn`, o `verifiedOn` a `doneOn`; `field` es el primero de cada par | `<file>: "<field>" is before "<other>"; it is kept as it is.` | `<file>: «<field>» es anterior a «<other>»; se conserva tal cual.` |
| `W-REGISTRO-ESTADO` | Un hallazgo que no está `open` con una acción que sí (`field` es `state`); uno por acción | `<file>: the finding is <state> and the action <id> is still open.` | `<file>: el hallazgo está en <state> y la acción <id> sigue abierta.` |
| `W-REGISTRO-LIMITE` | Más de 1.000 de los cuatro anteriores: los primeros 1.000 y después este, con `count` en lugar de `file` y `field` | `<n> more warnings about quality records are left out (limit 1,000).` | `<n> avisos más sobre registros de calidad quedan fuera (límite 1000).` |

`<target>` es `<type>/<id>`, `process <id>`, `version <id>` o `<element> (process <id>)`: la primera parte que no se
resuelve. Un elemento solo se busca en un modelo que se puede leer, y en una versión solo cuando se leyó su
contenido (RM-09 § 2.4).

### 9.2 Rechazos

Código del motor `LILA-RECORD`, que se muestra como **`E-REGISTRO`**, con un `reason` estable. Se comprueban en este
orden; un rechazo no cambia nada:

| Motivo | Inglés | Español |
| --- | --- | --- |
| `settings-unreadable` | `records/quality.json could not be read; fix or remove it by hand first.` | `records/quality.json no se pudo leer; corrígelo o quítalo antes a mano.` |
| `off` | `quality records are turned off for this repository.` | `los registros de calidad están desactivados en este repositorio.` |
| `unreadable` | `<file> could not be read; fix it by hand first.` | `<file> no se pudo leer; corrígelo antes a mano.` |
| `no-record` | `there is no quality record <id>.` | `no hay ningún registro de calidad <id>.` |
| `ambiguous-id` | `<id> is the id of records of several types (<types>); give <type>/<id>.` | `<id> es el id de registros de varios tipos (<types>); indica <type>/<id>.` |
| `invalid` | `"<field>" is not valid.` | `«<field>» no es válido.` |
| `transition` | `<type> cannot go from <state> to <state>.` | `<type> no puede pasar de <state> a <state>.` |
| `no-reference` | `"<field>" names <target>, which is not in the repository.` | `«<field>» nombra <target>, que no está en el repositorio.` |
| `open-actions` | `the finding <id> cannot be <state> while these actions are open: <ids>.` | `el hallazgo <id> no puede estar en <state> mientras estas acciones estén abiertas: <ids>.` |
| `in-use` | `<id> is named by <n> records: <ids>. Say that the reference may be removed.` | `<id> está nombrado en <n> registros: <ids>. Indica que se puede quitar la referencia.` |
| `limit` | `<n> quality records at most in a repository.` | `<n> registros de calidad como máximo en un repositorio.` |

## 10. Salidas idénticas byte a byte

**Sin ninguno de los cuatro nombres**, todo son los bytes de hoy: cada archivo, carpeta, documento, hoja, informe y
respuesta, salvo los textos de ayuda y la lista de tools.

**Con ellos, encendido o apagado**, estas siguen idénticas a las del mismo repositorio sin ellos: el documento del
proceso en Word y HTML, el informe de roles, el informe de riesgos y el manual del repositorio, RACI, SIPOC,
impacto, el resumen del repositorio, las fichas de objetos y de procesos, las hojas de catálogo, riesgos y KPI, la
matriz y el mapa de calor, los diagramas y mapas, los documentos y comparaciones de una versión, los escenarios,
corridas y resultados, `usageIndex`, y toda respuesta de la CLI y de MCP que no está en esta lista:

- las respuestas de un borrado, con `qualityUses` y `unreadableRecords`, y el rechazo `is-evidence` de borrar un
  documento o de quitar o reemplazar su archivo (§ 5.3);
- `problems`, con las líneas de § 2.4, y `catalogWarnings`, con las de § 9.1;
- los comandos y tools nuevos, y las opciones nuevas de `lila project copy`.

Un documento que es evidencia es un objeto normal del catálogo: donde se listan documentos, está.

## 11. Privacidad, límites, entrada hostil y coste

- **Personas.** `ownerRef` recibe un rol, y ningún selector ofrece una persona. En lugar de quién auditó o encontró
  algo, un registro nombra el rol que responde; una organización que necesite un informe firmado lo guarda como
  documento y lo nombra como evidencia. Lila no lee lo que contiene.
- **El texto libre puede nombrar personas**, y un aviso es todo lo que § 3.3 puede hacer. El nombre, la descripción
  y la causa se imprimen como se escribieron, en el libro, la CLI y MCP, diga lo que diga `persons`.
- **Ids.** En el libro, la CLI y MCP, un id que no se resuelve al tipo esperado y que tiene una persona, o que
  empieza con `person-`, se reemplaza por "a person (name left out)" salvo que se pidan las personas: la regla única de #993
  (`personRule`), para toda referencia de un registro y dentro del JSON de `about`. En pantalla, en el lint y en los
  rechazos se muestra como está escrito.
- **Límite al escribir: 5.000 archivos de registro por repositorio** (§ 2.4), los tres tipos juntos, incluidos los excluidos. Un repositorio que lo supera se
  abre, se guarda y puede reducirse; solo se rechaza crear. Con texto típico son unos 2,8 millones de caracteres en el
  espejo del navegador, cuyos 5 millones se comparten con todo lo demás (RM-05 § 13).

| Entrada | Regla |
| --- | --- |
| `constructor` como id de registro; `__proto__` o `toString` como id de elemento | El primero es un id válido. Toda búsqueda pasa por un `Map`; una clave de varias partes es su `JSON.stringify` (#762) |
| Un archivo enorme o profundo; miles de archivos | § 2.4, reglas 1 y 3; los límites de un archivo (RM-04 § 10.1) |
| `../`, entradas repetidas o solapadas, nombres reservados de Windows, enlaces simbólicos | Ningún campo se usa nunca como ruta. RM-01 § 1.4 y § 2.3, RM-04 § 10.1; los enlaces simbólicos no se siguen |
| Nombres que solo difieren en mayúsculas | `records/Quality-Audit/` no se lee como registros y se conserva; una copia a una carpeta donde chocaría se rechaza (RM-04 § 9.1) |
| Una acción sobre 50 hallazgos con 50 entradas cada uno, 5.000 veces | `through` tiene 2.500 entradas como máximo y solo está en `show`; toda respuesta tiene los límites de § 7.5 |
| Marcado o fórmulas en un texto | Se escapa en pantalla; § 7.3 en el libro |

**Medido** en `synthetic-org-l-1` (200 procesos, 5.000 objetos), motor compilado, una máquina Linux compartida de 4
núcleos, **no el hardware de referencia** de RM-01 § 9.2, mediana de 3; los registros como entradas conservadas, como
los ve la versión de hoy **(ejecutado)**:

| Registros | Su texto | Archivo | Abrir | Guardar |
| --- | --- | --- | --- | --- |
| 0 | — | 2,6 MB | 0,15 s | 0,66 s |
| 1.000 | 0,6 MB | 3,2 MB | 0,14 s | 0,71 s |
| 5.000 | 3,2 MB | 5,2 MB | 0,23 s | 1,1 s |

Interpretar 5.000 tomó 14 ms, y un prototipo del índice por destino con la lista de vencidos 5 ms. 5.000 registros
usan el 8 % de las entradas de un archivo. **Objetivos, sin medir**: la lista de 5.000 en pantalla en 300 ms; `list`
en la CLI en 2 s con los nombres de los elementos; ningún cambio de más de 10 ms al abrir sin registros.

## 12. Superficie del motor (esbozo)

Nombres y formas para que los issues escriban su aceptación, no código que exista. Funciones puras en
`packages/engine/src/project/`, sin `node:*` y sin reloj.

```ts
type RecordType = 'quality-audit' | 'quality-finding' | 'quality-action';
type RecordTarget = { process: string; version?: string; element?: string } | { object: { type: string; id: string } };
interface QualityRecord { /* § 2.2 */ readonly [field: string]: unknown }
interface QualitySettings { readonly formatVersion: 1; readonly enabled: boolean; readonly [field: string]: unknown }
interface ProjectDocument { /* as today, plus */ readonly quality?: QualitySettings;
  readonly qualityRecords?: readonly QualityRecord[] }                          // sorted by type, then id

function qualityEnabled(document): boolean;
function setQualityEnabled(document, enabled: boolean): ProjectDocument;
interface RecordResult { document: ProjectDocument; changed: string[]; warnings: { code: 'element-not-checked'; process: string; element: string }[] } // <type>/<id>
function createQualityRecord(document, type: RecordType, fields, options: { today: string }): RecordResult & { id: string };
function updateQualityRecord(document, key: { type: RecordType; id: string }, change, options: { today: string }): RecordResult; // null removes a field
function deleteQualityRecord(document, key, options?: { removeReferences?: boolean }): RecordResult;

function isOverdue(record: QualityRecord, today: string): boolean;                       // § 4.3
function qualityList(document, models, options: { today: string } & QualityFilters): QualityList;   // § 7.4
function qualityUses(document, deleted: { process?: string; versions?: string[]; object?: { type: string; id: string } }): { qualityUses: number; unreadableRecords: number }; // § 5.3
function evidenceOf(document, read: ReadVersionFile): Promise<{ only: string[]; kept: { id: string; reason: 'used' | 'unknown' }[]; unreadable: string[] }>; // § 8.2
function qualityWorkbook(document, models, options: { today: string; persons?: boolean; locale? }): { sheets; leftOut };
// deleteCatalogObject, attachFile and detachFile gain dropEvidence; copyLilaProject gains withoutRecords and withoutEvidence
```

`models` es lo que da los nombres de los elementos: los borradores interpretados y las versiones que se leyeron.
`formatVersionOf` responde 3 para un documento con cualquiera de los dos miembros.

## 13. Compatibilidad

| Contenedor | 1.0.x | 2.0.0-alpha.3 y alpha.8 |
| --- | --- | --- |
| Versión 3, archivo o carpeta | Se rechaza, `E-MANIFEST` **(ejecutado)** | Se abre sin mensaje. Guardar en el sitio, las cuatro direcciones de Guardar como, renombrar y borrar un proceso conservan los cuatro nombres byte a byte, incluidos un archivo excluido y uno ajeno; dos guardados son idénticos **(ejecutado)** |
| Versión 1 o 2, con los archivos añadidos a mano | `.lila`: se abre, una línea por archivo en `problems`, los conserva en el sitio y en un Guardar como que los recibe. Carpeta: se abre, los deja en paz **(ejecutado)** | Se abre y escribe versión 3, todo conservado **(ejecutado)** |

- **La versión del repositorio sigue siendo 3**: ninguna versión que la lee corrompe un registro al editar a su
  alrededor.
- alpha.8 borra un rol, un control o un documento que un registro nombra sin decirlo **(ejecutado)**. La referencia
  queda sin resolver; el archivo de ese documento se queda en el proyecto, sin nada que se refiera a él (RM-04 § 4.3), y § 8.2 lo cuenta.
- Dos copias editadas por separado: los registros nuevos tienen ids distintos y se juntan en git; el mismo registro
  editado en ambas choca como texto, y uno que queda con marcas de conflicto se excluye y se conserva. Dos `.lila` no
  se juntan.

## 14. Fuera de alcance

- Notificaciones, recordatorios, asignación a personas, comentarios, firmas, aprobaciones, registros a prueba de
  manipulación, un historial de cambios, varios usuarios, un servidor.
- Cualquier afirmación, lista de comprobación o plantilla de una norma; requisitos y cobertura de cumplimiento.
- Escribir registros desde la CLI o MCP; importar un libro; CSV.
- Gravedad, métodos de causa raíz (un diagrama de Ishikawa es otro tipo de ADR-029), costos, auditorías
  recurrentes, programas de auditoría, un estado «en curso», un campo o número propio.
- Gráficas, tableros y conteos de hallazgos por control; registros en documentos, informes o el manual.
- Registros sobre mapas, puestos, KPI o repositorios enteros.

## 15. Promesas que el código actual no puede cumplir

| Se necesita | Hoy | Tamaño |
| --- | --- | --- |
| Registros como parte del documento | Entradas conservadas. Las mediciones muestran cada sitio que tocar: `lila.ts`, `projectIO.ts`, `document.ts`, `upgrade.ts`, y la marca de cambios, el deshacer y el espejo de la app | M |
| Que el escritorio ofrezca recargar cuando un registro cambia en disco | `relevantProjectFile` (`projectWatcher.ts`) conoce `maps/<name>.json` y `records/kpi-observation/`; necesita las tres carpetas y `records/quality.json` | S |
| Una copia sin algunas entradas | No existe un comando de copia; `lila project copy` es #937 | S, después de él |
| Que borrar un proceso responda con números; que quitar o reemplazar un archivo pregunte | No hay un miembro ni una opción para ello; borrar un objeto tiene la forma (`has-measurements`) | S |

## 16. Decisiones que necesita el dueño

Cada una está escrita con su valor por defecto, así que nada se bloquea. Solo la primera no puede cambiarse después de
que una versión publicada escriba estos archivos.

1. **Los cuatro nombres de § 2.1**, y con ellos que el interruptor sea un archivo.
2. **Apagado significa que la CLI y MCP dan números y ningún contenido** (§ 7.4). La alternativa los muestra igual,
   porque quien tiene el archivo puede leerlos. Los números de § 5.3 se dan también apagado: una prueba de un borrado dice a un
   agente cuántos registros nombran cada objeto.
3. **El libro es solo de exportación** (§ 7.3). Una importación puede añadirse después sobre las mismas columnas.
4. **Borrar un documento que es evidencia, o quitar o reemplazar su archivo, se rechaza hasta confirmarlo, y también para
   cualquier documento con adjunto mientras un registro no se pueda leer; cualquier otro borrado solo dice cuántos
   registros nombran el destino** (§ 5.3). La alternativa rechaza ambos, o ninguno.
5. **Una acción se verifica con un sí o un no, y no hay «en curso»** (§ 4.1). Un estado puede añadirse después;
   quitarlo, no.
6. **Un hallazgo no puede cerrarse mientras una de sus acciones esté abierta** (§ 4.1). La alternativa solo avisa.
7. **Una copia sin registros conserva los documentos de evidencia, después de listarlos** (§ 8.2). La alternativa deja
   fuera por defecto los que son solo evidencia.
8. **5.000 registros** (§ 11).

## 17. Cortes de entrega

| # | Corte | Toca | Depende de | Se acepta cuando |
| --- | --- | --- | --- | --- |
| 1 | Los cuatro nombres: leer, escribir, diagnósticos, versión 3 | Motor | — | Los archivos de § 2.3 y § 3.1, exactos; cada fila de § 2.4; ids `constructor` en dos tipos; cada ruta de § 8.1 que tiene el motor, archivo y carpeta, byte a byte; sin los nombres, idéntico |
| 2 | Operaciones: interruptor, crear, actualizar, borrar | Motor | 1 | Cada celda de § 4.1 y § 4.2; cada motivo de § 9.2; el día de `dueOn` y el siguiente; todo archivo raro de § 9.1 se puede renombrar, y corregir de un registro y un campo en uno; un valor por defecto frente a una fecha guardada de mañana; todo lo escrito se vuelve a leer |
| 3 | Destinos, lista, lint | Motor | 2; corte 1 de RM-09 | Cada fila de § 5.1 y § 7.1; el orden; una acción por su hallazgo; el mismo id de elemento en el borrador y en una versión; cada fila de § 9.1, y ninguna mientras está apagado; § 7.5 con 4.950 acciones sobre 50 hallazgos de 50 entradas |
| 4 | Borrar, quitar y reemplazar un archivo: los números, `is-evidence` | Motor, `packages/mcp` | 1; adjuntos (RM-04) | Cada fila y cada frase de § 5.3, encendido y apagado, también en modo de prueba; un registro con marcas de conflicto protege un documento con adjunto; un proceso borrado con sus versiones cuenta un registro una vez; respuestas idénticas sin registros |
| 5 | El libro de Excel | Motor | 3 | Columnas y celdas de § 7.3; un nombre que empieza con `=`; barrido de personas; fecha inyectada |
| 6 | `lila quality` y las tools de MCP | Motor, `packages/mcp` | 3, 5 | La CLI y MCP dan los mismos datos; cada línea de § 7.5, también apagado; barrido de personas, también con un archivo roto que cita a una persona; el `.lila` sin cambios después de cada uno |
| 7 | La copia sin registros | Motor | 1, #937; para «solo evidencia», RM-07 y RM-09 | § 8.2, desde un archivo y una carpeta, con nombres excluidos, ajenos y con otras mayúsculas; cada lista de evidencia, con un registro roto y un mapa roto; el original idéntico |
| 8 | La plomería de la app: marca de cambios, deshacer, espejo, vigilante, recuperación | `apps/web/src/`, `apps/desktop/src/` | 2 | Un registro sin guardar sobrevive a una copia de recuperación restaurada; uno guardado sobrevive a una recarga del navegador; Guardar como en las cuatro direcciones |
| 9 | El interruptor y sus textos | Vista nueva, `strings.*`, `app.css` | 8 | Apagado por defecto; § 3.2 y § 3.3; un proyecto de versión 1 pregunta |
| 10 | La lista y los filtros | Lo mismo | 3, 9 | § 7.2, teclado incluido; vencidos con un reloj fijo |
| 11 | Formularios, transiciones, evidencia | Lo mismo | 10; adjuntos en la app | Cada transición; un hallazgo cerrado con acciones abiertas; añadir un archivo |
| 12 | Sección de las fichas, diálogos de borrado, copia y libro | Lo mismo | 4, 5, 7, 10 | § 5.4 encendido y apagado; los números en las confirmaciones; la copia deja el proyecto abierto y sin cambios |

Del 1 al 7 no necesitan trabajo web. Del 8 al 12 editan archivos compartidos y van uno tras otro. Las vistas son
componentes que la interfaz actual y la nueva (#915) pueden montar.
