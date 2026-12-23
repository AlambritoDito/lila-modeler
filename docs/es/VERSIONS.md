# Versiones de un proceso (RM-09): copias congeladas, estados, recuperación y comparación

> Leer en: [English](../VERSIONS.md).

**Estado:** propuesto el 2026-12-22 (ADR-042); el contrato de la épica de versiones (#918, sesión 16). Nada de este
documento está implementado salvo lo que dice «hoy». Se apoya en [el contrato del repositorio](REPOSITORY_CONTRACT.md)
(RM-01) y en [los adjuntos](ATTACHMENTS.md) (RM-04, entradas conservadas), y enmienda ADR-029.

**Debe**, **no debe** y **puede** son normativos. «La app» es la app web y la de escritorio por igual; «el motor» es
`@lila-modeler/engine` (y, a través de él, la CLI y el servidor MCP). «Hoy» significa `origin/lote/a1-v2` en `4157868`
(2.0.0-alpha.8); «1.0.x» significa 1.0.2. Una afirmación marcada **(ejecutado)** se comprobó ejecutando un motor
compilado sobre archivos sintéticos; **(leído)** significa que se leyó el código y no se ejecutó.

Dos términos. El **borrador de trabajo** es el proceso tal como se edita hoy: `model.bpmn` y sus
escenarios bajo `processes/<slug>/`. Una **versión** es una copia congelada de él. Sin ninguna de esas
palabras, «borrador» en este documento es el estado de § 4, que solo tiene una versión.

## 1. Qué añade este contrato

- **Una versión**: el diagrama y los escenarios de un proceso, congelados por un comando explícito (§ 2, § 3).
- **Un estado** para cada versión, con «válida hasta» (§ 4).
- **La recuperación** de una versión, sin perder el borrador de trabajo (§ 5).
- **Una comparación** por id de elemento entre dos versiones, o entre una versión y el borrador de
  trabajo (§ 6), y de sus resultados, aparte (§ 7).
- **La línea de origen** de documentos e informes: de qué versión y estado salen (§ 8).

Cinco reglas valen en todas partes, en cada vista, exportación y respuesta de una tool:

1. **Nada se crea solo.** Ningún guardado, exportación, liberación, recuperación ni simulación hace una
   versión si la persona o el agente no lo pidió en ese comando.
2. **El estado es una etiqueta** que pone quien tenga el archivo. **No prueba una aprobación**, y el
   texto de § 4.4 lo dice donde se pone o se imprime un estado.
3. **No se recoge ningún nombre.** Lila nunca lee ni pide el usuario de la máquina, y no existe ni se
   reserva ningún campo para un autor o un aprobador.
4. **Una versión nunca se reescribe.** Ninguna operación de Lila cambia contenido congelado; lo que
   puede cambiar está en § 2.3.
5. **Lo que no se leyó se dice.** Un lado que falta, cambió o no se puede leer nunca se parece a «sin
   cambios».

## 2. Los archivos

### 2.1 Disposición

```
records/process-version/<id de versión>.json                    la ficha: qué es la versión, y su estado
records/process-version/<id de versión>/model.bpmn              congelado
records/process-version/<id de versión>/<nombre>.scenario.json  congelado, uno por escenario
```

La ficha guarda todo lo que puede cambiar; la carpeta, solo archivos congelados. El manifiesto no cambia
y no lista nada: las fichas se encuentran listando la carpeta, como los mapas.

**Por qué ahí.** Se ejecutaron tres lugares en motores compilados, cada uno con una ficha, un modelo y un
escenario, en versiones 2 y 3, como archivo y como carpeta **(ejecutado en alpha.3 y alpha.8, mismo
resultado)**:

| Operación en 2.0.0-alpha.3 y alpha.8 | `versions/<id>/…` | `processes/<slug>/versions/<id>/…` | `records/process-version/…` |
| --- | --- | --- | --- |
| Abrir un `.lila` | Tres líneas «not understood by this version; kept as is» | Las mismas tres líneas | Ninguna línea |
| Abrir una carpeta | Ninguna línea | Ninguna línea | Ninguna línea |
| Guardar en el sitio, `.lila` y carpeta | Se conservan | Se conservan | Se conservan |
| Guardar como `.lila` → `.lila`, `.lila` → carpeta | Se conservan | Se conservan | Se conservan |
| **Guardar como carpeta → carpeta, carpeta → `.lila`** | **Se pierden, sin aviso** | **Se pierden, sin aviso** | Se conservan |
| Renombrar el proceso | Se conservan | Se conservan | Se conservan |
| Borrar el proceso | Se conservan | Se conservan, bajo un slug que nadie lista | Se conservan |
| Un archivo de versión 2 que baja a su último proceso | Se escribe como **versión 1** | Se escribe como **versión 1** | Se escribe como versión 3 |

«Se conservan» es byte a byte. Los dos primeros se pierden porque la copia de una carpeta lleva solo la
disposición y los nombres reservados (RM-04 § 9.1). Bajo `processes/<slug>/` una versión quedaría además
atada a un slug, que es una ruta y no una identidad (RM-01 § 3.2). `records/` está reservado desde ADR-029
y es el único de los tres que ninguna versión 2.0 pierde. A lo que se renuncia: las versiones no están
junto al proceso en la carpeta, y una persona las encuentra por la ficha, que nombra el proceso.

**El interruptor de los registros de calidad no alcanza a las versiones**, como no alcanza a las
mediciones de KPI (RM-05 § 2.6): una operación sobre registros de calidad nombra sus tipos y nunca actúa
sobre todo `records/`.

### 2.2 La ficha

| Campo | Tipo | Obligatorio | Significado y validación |
| --- | --- | --- | --- |
| `formatVersion` | entero | sí | `1`. |
| `type` | texto | sí | `process-version`; debe ser igual a la carpeta. |
| `id` | texto | sí | Igual al nombre del archivo sin `.json`. |
| `process` | id de proceso | sí | El proceso congelado (RM-01 § 3.2). Texto de la gramática de ids. |
| `processName` | texto | sí | El nombre del proceso cuando se congeló, tal como estaba; puede estar vacío. Solo se muestra cuando el proceso ya no está (§ 3.4). |
| `name` | texto | sí | Cómo la llama la persona: `1.0`, `Antes de la auditoría`. Se escribe recortado. No vacío tras recortar, 120 caracteres como máximo (puntos de código, aquí y en `note`), sin caracteres de control. No es único ni es una clave; la app avisa cuando otra versión del proceso lo tiene. |
| `createdAt` | texto | sí | El instante de creación, en la forma de `savedAt` ([formato de proyecto](PROJECT_FORMAT.md)). |
| `state` | texto | sí | `draft`, `in-review`, `released` o `archived` (§ 4). |
| `releasedOn` | fecha | no | `AAAA-MM-DD`, una fecha real. |
| `validUntil` | fecha | no | `AAAA-MM-DD`, una fecha real: el último día en que es válida. |
| `note` | texto | no | Texto libre, 2.000 caracteres como máximo. |
| `files` | lista | sí | Una entrada por archivo congelado: `model.bpmn` primero y exactamente una vez, luego los escenarios por nombre (unidades de código). |
| `files[].name` | texto | sí | `model.bpmn` o `<nombre>.scenario.json`, un solo segmento, válido como nombre de entrada (RM-01 § 1.4). No hay dos iguales según `folderNameKey`. |
| `files[].size` | entero ≥ 0 | sí | Bytes del texto normalizado (abajo). |
| `files[].sha256` | texto | sí | 64 dígitos hexadecimales en minúscula: SHA-256 del texto normalizado. |

- **Identidad.** Un id nuevo es `version-<12 caracteres de [0-9a-z]>`, creado y validado como dice RM-01
  § 2.3 para los objetos (incluidos los nombres que Windows rechaza). Nunca cambia y nunca sale del
  nombre. Un id está ocupado cuando lo tiene una ficha, cargada o no, o una carpeta de archivos
  congelados. `constructor` es un id válido: toda búsqueda por id pasa por un `Map`.
- **Texto normalizado**: los bytes UTF-8 del archivo con cada CR LF cambiado por LF. Git en Windows puede
  reescribir los finales de línea al extraer; sin esto, toda versión parecería cambiada. XML y JSON leen
  igual ambos una vez normalizados, y § 6 normaliza también: comparar un modelo con su copia en CR LF sin
  hacerlo da como cambiada cada descripción de varias líneas **(ejecutado)**.
- **`createdAt` y RM-01 § 2.1.** Las objeciones de allí son a una hora escrita en cada edición. Esta se
  escribe una vez, por el comando que crea la versión, y nunca por un guardado. Así, guardar dos veces da
  los mismos bytes. El motor no tiene reloj: la pasa quien llama. No hay «cambiada el».
- **Sin `revision`**: la escritura de una ficha se comprueba contra el estado que encuentra (§ 4.2), y el
  contenedor tiene su propia comprobación de cambios externos (`E-CAMBIO-EXTERNO`).
- **Escritura canónica**: los campos en el orden de la tabla, sangría de dos espacios y un salto de línea
  final; los campos desconocidos tras los conocidos, en una ficha y en una entrada de `files`. Una ficha
  que nadie cambió conserva los bytes con que se leyó. En un archivo, las fichas y los archivos congelados
  van entre las entradas conservadas, por nombre (RM-01 § 1.5).
- **Un escritor nunca escribe una ficha que § 2.4 excluiría.** Cada operación de § 3 y § 4 comprueba la ficha que
  va a escribir con las reglas del lector, y si no pasa la rechaza (`invalid`, con el campo).
- **Los archivos congelados** se escriben una vez: `model.bpmn` con el texto del modelo de trabajo tal
  como lo escribiría Guardar, y cada escenario con el texto canónico de su entrada de trabajo, sin tocar
  `extends`.

```json
{
  "formatVersion": 1,
  "type": "process-version",
  "id": "version-4k9w2m7q1z8c",
  "process": "process-h1chk1n0a2b3",
  "processName": "Check-in",
  "name": "1.0",
  "createdAt": "2026-12-02T09:30:00.000Z",
  "state": "released",
  "releasedOn": "2026-12-04",
  "validUntil": "2027-12-31",
  "note": "Primera versión con el paso de pago nuevo.",
  "files": [
    { "name": "model.bpmn", "size": 41872, "sha256": "9b74c9897bac770ffc029102a200c5de1b8b2c3a4f5e6d7c8b9a0f1e2d3c4b5a" },
    { "name": "as-is.scenario.json", "size": 1204, "sha256": "1f8ac10f23c5b5bc1167bda84b833e5c057a77d2bca1f3a1a1f3a1b2c3d4e5f6" }
  ]
}
```

### 2.3 Qué significa «inmutable»

Los archivos son abiertos: cualquiera puede editarlos con otro programa. Los resúmenes **detectan un
cambio**; **no son prueba contra una manipulación**, porque quien edita el contenido puede editar también
la ficha.

| Integridad de una versión | Cuándo | Qué hace Lila |
| --- | --- | --- |
| `ok` | Todos los archivos de `files` están y coinciden | Todo |
| `changed` | Un archivo no coincide con su resumen y no falta ninguno | La abre, compara, exporta y recupera, siempre con el aviso de § 4.4; se niega a liberarla |
| `missing` | Un archivo de `files` no está | La lista, le cambia nombre, nota y estado (no a `released`) y la borra. Nada más |

- Los resúmenes se comprueban al leer el contenido, nunca al abrir. Hasta entonces una lista dice «sin
  comprobar». `changed` no impide recuperar: ese contenido puede ser la única copia del trabajo.
- Lila no tiene un comando que dé por bueno un contenido cambiado. Se recupera y se crea una versión nueva.
- **Lo que puede cambiar** en una ficha: `name`, `note`, `state`, `releasedOn` y `validUntil`, solo con las
  operaciones de § 3 y § 4. Los demás campos quedan fijos al crearla.
- Un archivo en la carpeta de la versión que `files` no nombra no es parte de la versión y se conserva.
- **Abrir como proyecto un archivo congelado se rechaza** (`E-VERSION`, `frozen`, con el nombre del
  repositorio). Hoy la carpeta `records/process-version/<id>/` se abre como un proyecto propio, y guardarlo
  escribe dentro un `lila-project.json` y reescribe su modelo **(ejecutado)**. El rechazo cubre esa carpeta y su
  `model.bpmn` abierto como archivo suelto en la app, reconocidos por su ruta; un navegador que no da la ruta no puede
  saberlo. Los comandos que solo leen un `.bpmn` (`lila validate`, `lila run`, `lila export diagram`) lo siguen aceptando.

### 2.4 Lectura

Solo `records/process-version/<nombre>.json`, a un nivel de profundidad, es una ficha. Un repositorio nunca
deja de abrirse por una versión. Una ficha con algo inválido se excluye, se explica en `problems` y se
conserva byte a byte, como `<detalle> Not loaded; kept as is.`, con el primer detalle que aplique:

| Orden | Situación | `<detalle>` |
| --- | --- | --- |
| 1 | No es JSON, o no es un objeto | El mensaje del parser, o `the content is not a JSON object.` |
| 2 | El nombre del archivo no es un id | `the file name is not an object id (^[a-z0-9][a-z0-9-]{0,63}$).` |
| 3 | Otro `formatVersion` | `"formatVersion" <n> is not understood by this version.` |
| 4 | Un campo que incumple § 2.2, en el orden de su tabla | `"<field>" is not valid.`; todo lo que esté mal dentro de `files` se informa como `files` |

Mientras está excluida, sus archivos congelados se conservan sin línea, y toda operación sobre ese id se rechaza
(`unreadable-card`). Los archivos congelados cuya ficha no existe dan una línea por carpeta, `no version file
<id>.json; its files are kept as they are.` Una compilación posterior que añada un campo opcional no necesita otro
`formatVersion`; una que añada un estado o cambie un significado, sí.

Avisos de lint, en `catalogWarnings` de `lila validate` y `validate_bpmn` y en la lista de la app. Ambos
textos son normativos:

| Código | Inglés | Español |
| --- | --- | --- |
| `W-VERSION-CAMBIADA` | `<file>: <name> changed after the version was created.` | `<file>: <name> cambió después de crear la versión.` |
| `W-VERSION-INCOMPLETA` | `<file>: <name> is missing; the version cannot be opened.` | `<file>: falta <name>; la versión no se puede abrir.` |
| `W-VERSION-LIBERADAS` | `<n> versions of <process> are released: <ids>. None counts as the released one until the others are archived.` | `Hay <n> versiones liberadas de <process>: <ids>. Ninguna cuenta como la liberada hasta archivar las demás.` |

Los dos primeros necesitan el contenido: la CLI y el servidor MCP lo leen todo, la app solo el de las versiones ya
abiertas. El lint nunca avisa de una versión vencida: su salida dependería del día.

### 2.5 En memoria

Las fichas son parte del documento, como los mapas. **Los archivos congelados quedan a su lado**, como
entradas conservadas (RM-04 § 5): en el proceso principal del escritorio, en el almacén de bytes del
navegador y en el `LilaPreserved` del motor. Nunca cruzan al renderer ni al espejo de `localStorage`, salvo
una versión a la vez, cuando se lee. En el repositorio sintético más grande el documento solo ya tiene
14,4 millones de caracteres de JSON y cada versión añade unos 64 KB de texto **(ejecutado)**; llevarlas en
cada autoguardado no es una opción.

**Contenido aún sin guardar.** Una versión creada en la sesión tiene sus archivos en el documento (`versionContents`,
§ 9) hasta el primer guardado que los escribe; entonces salen de ahí. Así, una versión nunca guardada sobrevive a la
copia de recuperación del escritorio sin ningún mecanismo nuevo. Un navegador no tiene copia de recuperación: al
recargar se abre el último documento guardado en él, así que una versión creada después se pierde con los demás
cambios sin guardar, y el navegador pregunta antes de salir de la página **(ejecutado** con un cambio de la app de
hoy**)**. Al restaurar `recovery.lila`, los archivos congelados que contiene vuelven a `versionContents`, y los demás
se leen del origen. Un borrado aún sin guardar no sobrevive: una ficha que está en el origen y falta en la copia de
recuperación se vuelve a cargar, porque nada la distingue de una que añadió otro programa. La confirmación lo dice
(§ 4.4).

## 3. Operaciones

Cambian el proyecto abierto y llegan al archivo con el siguiente guardado. Ninguna entra en el historial de
deshacer: deshacer una edición nunca añade, cambia ni quita una versión.

### 3.1 Crear

`createVersion` congela el borrador de trabajo de un proceso, con las ediciones sin guardar, en estado
`draft`. Orden de comprobación: el proceso existe; la ficha es válida; los nombres de los escenarios se pueden
congelar; algo cambió; los límites de § 10.

- **Nombres de escenarios.** Hoy un `.lila` con `Base.scenario.json` y `base.scenario.json` en un proceso se abre sin
  ningún problema, y también uno cuyo proceso tiene el nombre en blanco **(ejecutado)**. El nombre en blanco se congela
  tal cual. Dos nombres iguales según `folderNameKey`, o uno que una carpeta no puede tener (RM-04 § 9.1), rechazan la
  creación (`scenario-name`): la persona cambia uno antes.
- **Nada cambió**: se rechaza (`no-changes`) cuando los archivos tienen los resúmenes de la versión más reciente de
  ese proceso **y el contenido de esa versión, leído en ese momento, es `ok`**. Una `missing` o `changed` no contiene
  el borrador, diga lo que diga su ficha, así que la versión se crea. La más reciente es la de mayor `createdAt`; un
  empate se decide por el mayor id en unidades de código.
- **Lo que no se puede congelar** es un escenario del proceso que no se pudo leer. La versión se crea sin él,
  y la respuesta lo nombra en `leftOut`; la app lo dice antes.
- **El tamaño se muestra antes y después**, con estas cifras: `bytes`, la suma de los tamaños UTF-8 de los
  archivos congelados y la ficha, y `packed`, lo que crece el archivo: por cada entrada, su tamaño como la
  guardaría `encodeLila`, más 76 bytes y dos veces su nombre. En un proceso del repositorio sintético ambas
  predicen 63.756 y 7.286 bytes, y el archivo creció 7.286 **(ejecutado)**. La lista de versiones muestra el
  total del proceso.
- **La primera versión de un proyecto de versión 1 o 2 lo pasa a versión 3**, con la misma pregunta que hace el
  primer objeto de catálogo (`wouldUpgrade`). Un `.bpmn` suelto no tiene versiones.
- Las versiones no comparten nada: dos con el mismo modelo lo guardan dos veces. Se comprime a cerca de una
  décima parte **(ejecutado)**, y compartir haría que borrar una versión dependiera de las demás.

`lila:versionTag` sigue siendo lo que es, un texto dentro del BPMN para otras herramientas ([extensión
BPMN](BPMN_EXTENSION.md) § 3). Crear una versión **nunca escribe el BPMN**. La app ofrece como nombre la etiqueta,
cuando hay una que ninguna versión del proceso usa, y si no `Versión <n>` (`Version <n>`), donde `n` es uno más que
las versiones que tiene el proceso. La CLI y el servidor MCP exigen un nombre. Una etiqueta cambiada es un cambio como
cualquier otro en § 6.

### 3.2 Abrir, exportar

Una versión se abre **en solo lectura** en el mismo lienzo: sin paleta, sin propiedades editables, y nada de lo
que se haga marca el proyecto como cambiado. Su cabecera muestra el nombre, el estado y los avisos de § 4.4.
Desde una versión se pueden exportar el documento del proceso, el diagrama y el `.bpmn`.

**Qué resuelve una versión y qué no.** Contiene un diagrama y escenarios, nada más:

| Dentro de una versión | Se resuelve a |
| --- | --- |
| Un id de catálogo (rol, sistema, documento, riesgo…) | El objeto de **hoy**: su nombre y campos de hoy. Uno borrado se muestra sin resolver, con su id |
| El adjunto de un objeto documento | El archivo de hoy. Uno anterior ya no está si se reemplazó y se guardó: una versión no es un uso para RM-04 § 4.3 |
| `calledElement` de una actividad de llamada | Un proceso de trabajo de hoy, por la regla de RM-01 § 3.2, nunca una versión |
| Valores de KPI, corridas, mapas | No son parte de una versión. Los mapas, y las relaciones que dibujan (RM-07), muestran el borrador de trabajo |

### 3.3 Borrar

- Una versión se borra con un comando explícito y confirmación: la ficha y los archivos que nombra `files`.
  Cualquier estado salvo **`released`**, que se rechaza (`released`): primero se archiva.
- No se puede deshacer. Hasta el próximo guardado el archivo todavía la tiene, y una copia de recuperación restaurada la
  trae de vuelta (§ 2.5). La confirmación dice las dos cosas (§ 4.4).
- **Cómo lo sabe quien escribe.** Un archivo congelado se deja fuera de un guardado en el sitio cuando su ficha se
  leyó **o se escribió** en esta sesión y ya no está en el documento; en una carpeta se borra del disco. Un navegador
  los quita de su almacén de bytes con el guardado que escribe el borrado, no antes: recargar sin guardar trae la
  ficha de vuelta, y sus archivos tienen que seguir ahí. Los archivos cuya ficha esta sesión nunca leyó ni escribió
  siempre se conservan. Una copia no lleva una versión borrada.

### 3.4 Qué pasa con las versiones cuando cambia otra cosa

| Operación | Versiones |
| --- | --- |
| Renombrar el proceso, o editarlo | Nada. La lista muestra el nombre actual del proceso |
| **Borrar el proceso** | **Se quedan.** La confirmación dice cuántas son y ofrece borrarlas también, incluidas las liberadas. Cuando un mapa muestra el proceso, el rechazo de RM-02 § 7.3 va primero y no borra ninguna versión. Si se dejan, aparecen en «Versiones de procesos borrados» con `processName`, y se pueden recuperar como proceso nuevo (§ 5) |
| Importar un proceso o un repositorio en otro | No vienen; la importación lo dice |
| Duplicar un proceso | Hoy ningún comando lo hace (leído). Uno que llegue después no las copia |
| Copiar el repositorio | Van con él, enteras |
| **Borrar un objeto de catálogo** que solo usan versiones | No se rechaza. Los usos en los borradores de trabajo y en mapas ([RM-07](MAP_KINDS.md) § 10.3) lo rechazan como siempre. La confirmación y la respuesta dicen en cuántas versiones aparece, y cuáles no se pudieron leer; allí se muestra sin resolver |
| `replaceWith`, `removeReferences`, adoptar un id | Nunca tocan contenido congelado |

**Dónde se usa.** El índice de usos de RM-01 § 4 cubre los borradores de trabajo y no cambia. Los usos en
versiones son una pregunta aparte, a demanda, `versionUses` (§ 9), que se muestra bajo su propio título. Lee el
texto de cada versión y solo analiza las que contienen el id, o una referencia numérica de carácter (`&#`), que
podría ocultarlo.

### 3.5 Todas las rutas de guardado

| Ruta | Fichas | Archivos congelados |
| --- | --- | --- |
| Guardar en el sitio, `.lila` y carpeta; los escritores del motor | Se escriben; las que no cambiaron, con sus bytes | Se quedan |
| Guardar como en las cuatro direcciones, `lila project copy`, descarga del navegador o guardado tras recargar | Igual | Se llevan (RM-04 § 9.1); sin comprobar resúmenes, tal como están |
| «Guardar una copia sin archivos adjuntos» | Igual | Se llevan |
| `recovery.lila` | Dentro | Solo `versionContents`; el resto, del origen (RM-04 § 11). Si el origen no está: `missing` |
| Recargar el navegador | Del espejo, que tiene el último documento guardado | Del almacén de bytes; lo que no pudo guardar: `missing` |

Lo que existe hoy, para estas entradas como entradas conservadas: guardar en el sitio y las cuatro direcciones de Guardar
como a través del motor **(ejecutado en alpha.8)**; las rutas del navegador y de recuperación **(leído)**. `lila project
copy` y «Guardar una copia sin archivos adjuntos» están planeados (RM-04 § 9).

## 4. Estados

### 4.1 Cuáles son

| Token | Inglés | Español | Significado |
| --- | --- | --- | --- |
| `draft` | Draft | Borrador | Congelada, sin proponer |
| `in-review` | In review | En revisión | Alguien la está mirando |
| `released` | Released | Liberada | La que hay que seguir |
| `archived` | Archived | Archivada | Ya no se usa |

**Solo una versión tiene estado.** El borrador de trabajo no tiene: siempre es «borrador de trabajo, no una
versión guardada». El `processes/<slug>/process.json` reservado tampoco lo guarda, y sigue reservado para otros
metadatos de un proceso. El control documental de los documentos del catálogo (RM-01 § 2.5, § 10) es otra cosa y
sigue en espera.

### 4.2 Transiciones

| De | A |
| --- | --- |
| `draft` | `in-review`, `released`, `archived` |
| `in-review` | `draft`, `released`, `archived` |
| `released` | `archived` |
| `archived` | `draft` |

Cualquier otra se rechaza (`transition`), incluido el estado que ya tiene.

- **A `released`**: la integridad debe ser `ok` (si no, `content-changed` o `content-missing`).
- **Una versión liberada por proceso.** Liberar otra se rechaza (`released-exists`) salvo que quien llama diga
  `archivePrevious`; entonces la anterior se archiva en la misma operación. En la app, la confirmación la nombra.
  Un archivo con dos (una mezcla) se lee: `W-VERSION-LIBERADAS`, y ninguna salida elige una. Con varias,
  `archivePrevious` las archiva todas.
- No se guarda historial de cambios de estado.

**Las fechas.** Una sola tabla; una fecha dada donde no se acepta se rechaza (`invalid`, con el campo):

| Estado tras la operación | `releasedOn` | `validUntil` | Se imprime (§ 8) y se muestra |
| --- | --- | --- | --- |
| `draft`, `in-review` | No se acepta. Una transición aquí la quita | No se acepta. Una transición aquí la quita | Ninguna |
| `released`, por una transición | La dada, u hoy; una antigua en la ficha se reemplaza | La dada, o ninguna; una antigua se quita | Ambas |
| `released`, ya lo estaba | Se puede mover, no quitar | Se puede poner, mover o quitar | Ambas |
| `archived` | No se acepta. Se conserva desde `released`, se quita desde otro estado | Lo mismo | Solo `releasedOn` |

`releasedOn` nunca es posterior a hoy, y `validUntil` nunca anterior a `releasedOn`, comprobado sobre lo que resulta:
mover una más allá de la otra se rechaza con el campo que se dio (`validUntil` cuando se dieron ambas). Una ficha
editada a mano puede tener otras combinaciones: se carga, las conserva e imprime lo que la tabla imprime para su
estado.

### 4.3 Vencida

Una versión está **vencida** cuando está `released`, tiene `validUntil` y `today` es posterior. Ese mismo día
todavía es válida. Vencida se calcula y nunca se guarda: el estado sigue siendo `released`, y nada se archiva
solo.

`today` es una fecha de calendario, `AAAA-MM-DD`: en la app, la del reloj y la zona horaria de la máquina; en el
motor, siempre un argumento. La CLI y el servidor MCP aceptan `--today`/`today`, usan por defecto la fecha local y
responden con la que usaron. Con el mismo archivo y el mismo `today`, la salida es la misma en todas partes.

El aviso se ve en la lista de versiones, en la cabecera de la versión, en la cabecera de su proceso mientras es la
liberada, y en los documentos (§ 8). Nunca interrumpe y nunca envía nada.

### 4.4 Textos normativos

| Dónde | Inglés | Español |
| --- | --- | --- |
| Al poner o imprimir un estado | `The state is a label that anyone with this file can change. It does not prove an approval.` | `El estado es una etiqueta que cualquiera que tenga este archivo puede cambiar. No prueba una aprobación.` |
| Junto a `name` y `note` | `This text travels with every copy of the file. Leave out the names of people.` | `Este texto viaja con cada copia del archivo. No escribas nombres de personas.` |
| Lista de versiones | `Versions live in this file. Two copies edited apart are not brought together on their own.` | `Las versiones viven en este archivo. Dos copias editadas por separado no se juntan solas.` |
| Antes de crear | `It will add <bytes> to the project (<packed> in a .lila). Every copy of the file will carry what the process says now, even if you delete it later.` | `Agregará <bytes> al proyecto (<packed> en un .lila). Cada copia del archivo llevará lo que el proceso dice ahora, aunque después lo borres.` |
| Después de crear | `Version "<name>" created: <bytes> (<packed> in a .lila). Save the project to keep it.` | `Versión «<name>» creada: <bytes> (<packed> en un .lila). Guarda el proyecto para conservarla.` |
| Vencida | `Expired: it was valid until <date>.` | `Vencida: fue válida hasta el <date>.` |
| `changed` | `The content changed after the version was created.` | `El contenido cambió después de crear la versión.` |
| `missing` | `The content of this version is not in this copy.` | `El contenido de esta versión no está en esta copia.` |
| Al confirmar una eliminación | `This cannot be undone. The version leaves the file when you save; until then, restoring a recovery copy brings it back.` | `Esto no se puede deshacer. La versión sale del archivo cuando guardas; hasta entonces, restaurar una copia de recuperación la trae de vuelta.` |
| Abierta una versión | `The names of roles, systems and documents are today's.` | `Los nombres de roles, sistemas y documentos son los de hoy.` |

La CLI y el servidor MCP escriben en el momento, así que omiten la última frase de «Después de crear» y de «Al confirmar
una eliminación».

## 5. Recuperación

`recoverVersion` copia el modelo y los escenarios congelados a un borrador de trabajo. La versión no cambia. Hay
dos destinos, y quien llama siempre dice cuál.

**Como borrador de trabajo de su proceso** (`as: 'draft'`; lo que la app ofrece por defecto):

1. **El borrador ya está guardado** solo cuando alguna versión de ese proceso tiene sus resúmenes **y los archivos
   congelados de esa versión, leídos en ese momento, están `ok`** (de las entradas conservadas o de
   `versionContents`). Una ficha sola nunca cuenta: una versión `missing` o `changed` ya no contiene el borrador.
   Ninguna versión contiene tampoco un borrador cuyo modelo tiene U+FFFD o con un escenario que no es UTF-8.
   Entonces no se pregunta nada, y las dos opciones del paso 2 no hacen nada.
2. Si no, quien llama debe decir una de estas: `saveDraftAs: <nombre>`, que primero crea una versión como dice
   § 3.1; o `discardDraft: true`. Sin ninguna, se rechaza (`draft-not-saved`) y nada cambia. Cuando esa versión no se
   puede crear, la respuesta es el rechazo de § 3.1 y no se recupera nada. La app pregunta con tres botones: **Guardar el
   borrador actual como versión y recuperar** (el primero, con el nombre ya escrito), **Recuperar sin guardarlo**,
   **Cancelar**.
3. El texto del modelo es el de la versión, byte a byte, y su revisión sube en uno. Los escenarios son exactamente los
   de la versión, con los mismos nombres de entrada; la revisión de cada uno es una más que la mayor entre la entrada
   de trabajo de ese nombre y las corridas guardadas que lo nombran, o 1 si no hay ninguna. Los escenarios que la
   versión no tiene salen del borrador de trabajo.
4. El proceso conserva su id, slug, nombre, lugar y corridas. Las corridas aparecen como de un modelo anterior.
5. Si un escenario del proceso no se pudo leer y la versión tiene uno cuyo nombre es igual según `folderNameKey`, se
   rechaza (`unreadable-scenario`): escribirlo perdería el archivo que alguien tiene que corregir.

**Como proceso nuevo** (`as: 'process'`; el único cuando se borró el proceso): un id de proceso nuevo, un slug libre,
el nombre `<processName> (<nombre de la versión>)`, o solo el de la versión cuando `processName` está en blanco,
revisiones en 1, sin corridas. Los ids BPMN no se tocan (RM-01 § 3.5). Por eso ambos procesos declaran el mismo id de
`bpmn:process`, y una llamada a él pasa a ser ambigua (RM-01 § 3.2); la app lo dice antes.

- Ambas son una sola operación, todo o nada. El lienzo abre el modelo recuperado como si se abriera del archivo, así
  que su historial de deshacer empieza vacío; el camino de vuelta es la versión del paso 2.
- Una versión `changed` se puede recuperar, con su aviso; una `missing` no (`content-missing`).
- Los nodos de mapa que mostraban un proceso borrado siguen como marcadores: el proceso nuevo tiene otro id, y nada los
  enlaza de nuevo por sí solo. Recuperar como borrador de trabajo no cambia ningún mapa.
- Las referencias a objetos borrados desde entonces se quedan y se muestran sin resolver. No se crea nada.

## 6. Comparación

### 6.1 Los lados

Dos lados del **mismo proceso**: dos versiones, o una versión y el borrador de trabajo. Si no, se rechaza
(`other-process`). Se llaman *antes* y *después*. Por defecto *antes* es la más antigua por `createdAt` y el borrador
de trabajo siempre es *después*; quien llama puede invertirlos.

- **Un lado que no se puede leer** va en `unreadable`, con su `side` y un `reason`, y no hay **ninguna lista**: no «se
  eliminó todo». Los motivos son los de la tabla de abajo.
- **Un lado leído con pérdidas** (un id repetido o reservado, un tipo desconocido de un namespace conocido) se
  compara, e `incomplete` lista para ese lado lo que el lector dejó fuera. El lector descarta el segundo elemento con
  un id repetido con solo un aviso **(ejecutado)**; sin esto la comparación diría «sin cambios».
- **Los ids son los del archivo.** El lector descarta un elemento cuyo id no es un nombre XML (`"1 S"`), así que el texto
  pasa antes por `sanitizeXmlIds` del motor, como en `parseBpmn`, y todo valor igual a un id reescrito vuelve al suyo con
  el mapa que esa función devuelve, antes de comparar nada **(ejecutado)**.

| `reason` | Cuándo | Inglés | Español |
| --- | --- | --- | --- |
| `content-missing` | La integridad de la versión es `missing` | `the content of this version is not in this copy.` | `el contenido de esta versión no está en esta copia.` |
| `not-xml` | El lector rechaza el texto: no es XML, o está cortado, que el lector no distingue | `the diagram is not XML, or is cut short.` | `el diagrama no es XML, o está cortado.` |
| `no-definitions` | Es XML, y su primer elemento no es `bpmn:definitions` | `the file is XML but not a BPMN diagram.` | `el archivo es XML pero no un diagrama BPMN.` |
| `too-deep` | Un valor de contenido (§ 6.3) tiene más de 200 elementos uno dentro de otro, él incluido | `the diagram has content nested more than 200 levels deep.` | `el diagrama tiene contenido anidado a más de 200 niveles.` |

Se comprueban en este orden. La respuesta lleva el código; la app y la CLI escriben el texto después del nombre del lado.
`content-missing` es el mismo código y el mismo texto que en § 9.

### 6.2 Los ítems

Un **ítem** es un elemento con `id` que es uno de estos: un elemento raíz directamente bajo `bpmn:definitions`
(proceso, colaboración, mensaje, error, almacén de datos…), un `bpmn:FlowElement`, un `bpmn:Artifact`, un
`bpmn:Participant`, un `bpmn:MessageFlow` o un `bpmn:Lane`; y que está directamente bajo `bpmn:definitions`, bajo otro
ítem o bajo un conjunto de carriles de un ítem. La clave es el id, exacto. Un id cambiado es uno eliminado y uno agregado.

Todo lo demás es **contenido del ítem más cercano por encima**: definiciones de evento, marcadores de bucle, condiciones,
conjuntos de carriles, elementos de extensión. Dos reglas resuelven lo que hay dentro de un contenido:

- **El contenido va entero.** Un elemento de esos tipos **sin `id`** (legal en BPMN) es contenido, y también todo lo que
  tiene dentro: lo de dentro nunca es un ítem, aunque tenga id. Lo mismo vale para lo que hay dentro de un elemento de
  extensión.
- **La excepción es el conjunto de carriles de un ítem.** Sus carriles con `id` son ítems, con su propia fila, y no se
  escriben en el conjunto; los que no tienen `id`, sí.

El `id` de un contenido no se compara, porque las herramientas lo regeneran.

`bpmn:definitions` no es un ítem. Lo que cambia en él (documentación, extensiones, un elemento raíz sin `id` y el orden
de los procesos) va en `file`, con los campos de § 6.3. Su `id`, sus namespaces, el exportador, `targetNamespace` y los
atributos de lenguaje no se comparan.

| Cambio de un ítem | Cuándo |
| --- | --- |
| `added` | Solo en *después* |
| `removed` | Solo en *antes* |
| `changed` | En ambos, con al menos un campo de § 6.3 distinto |
| `visual` | En ambos, ningún campo de § 6.3 distinto, al menos un aspecto de § 6.4 distinto |

Un ítem `changed` lista también sus aspectos visuales. Los hijos de un subproceso eliminado se listan uno a uno, cada
uno con su `parent`.

### 6.3 Campos semánticos

Cada lado de un ítem pasa a ser una lista de entradas `(field, path) → valor`. Una entrada cuyo texto JSON difiere, o que
solo tiene un lado, es una diferencia. `path` está presente solo donde la tabla da uno; un lado sin la entrada no tiene
`before` o no tiene `after`. Esta tabla es toda la regla:

| `field` | `path` | Valor (JSON) |
| --- | --- | --- |
| `type` | | El tipo BPMN, un texto |
| `name` | | Un texto; un nombre vacío no es entrada |
| `documentation` | | Una lista, en el orden del archivo, uno por elemento: su texto, o su valor de contenido cuando tiene más que el texto |
| `parent` | | El id del ítem que lo contiene; un conjunto de carriles intermedio no cuenta |
| `lane` | | Una lista: los ids de los carriles más internos que lo listan, ordenados. Solo cuentan los carriles que son ítems |
| `source`, `target` | | El id escrito en `sourceRef`, `targetRef` de un flujo o asociación |
| `references` | | Una lista sin repeticiones, ordenada: `"<relation> <id>"`, con la relación de RM-01 § 4 (`"responsibility:R role-1"`) |
| `attributes` | El id de la definición | Una lista: los valores de los `lila:attributeValue` con ese `ref`, en el orden del archivo |
| `properties` | El nombre de la propiedad BPMN (`eventDefinitions`, `loopCharacteristics`, `calledElement`), o el tipo de un elemento `lila:` (`lila:VersionTag`, `lila:AttributeDefinition`) | Todo lo demás que definen BPMN o Lila: un valor de contenido, o una lista de ellos donde BPMN admite varios. Un elemento `lila:` siempre da una lista |
| `order` | `boundaryEvents`, `outgoing`, `startEvents`; `processes` en `file` | Una lista de ids, abajo |
| `extensions` | El `$name` de un elemento ajeno, o la clave de un atributo ajeno, ambos abajo | Una lista de valores de contenido en el orden del archivo; el texto del atributo |

**Valor de contenido.**

- **Un texto, número o booleano** es él mismo, con el tipo que le da el lector. **Una referencia** es el id escrito,
  resuelva o no. **Lo que BPMN deja repetir** es una lista en el orden del archivo, tenga el largo que tenga; el resto
  es un solo valor.
- **Un elemento que definen BPMN o Lila** es un objeto: `$type`, su tipo tal como se lee; una clave por cada atributo,
  referencia o elemento hijo presente, con el nombre de su propiedad (`timeDuration`, `lanes`); `extensionElements`,
  la lista de sus hijos; y sus atributos ajenos.
- **Un elemento de cualquier otro namespace** es un objeto: `$name`, que es `{<IRI>}<name>`; sus atributos; `$body`, su
  texto, cuando no es solo espacios; y `$children`, una lista.
- **Un atributo ajeno**, y todo atributo de un elemento de otro namespace, tiene la clave `@{<IRI>}<name>` cuando está
  escrito con prefijo y `@<name>` cuando no. Su valor es su texto.
- `<IRI>` es la del namespace vigente donde está escrito, vacía cuando no hay ninguno; nunca un prefijo, ni uno que el
  lector inventa para un namespace por defecto (`ns0`). Las claves de todo objeto van en orden de unidades de código.
- **Se dejan fuera**: `id`, salvo en un `lila:AttributeDefinition`, donde es la clave; `bpmn:incoming` y `bpmn:outgoing`;
  las declaraciones de namespace; una lista sin nada dentro; y un atributo igual a su valor por defecto. Un elemento sin
  nada más se escribe igual, como `{ "$type": … }`: así son una diferencia un marcador de bucle agregado o un temporizador
  vacío cambiado por una señal vacía.
- **Un atributo igual a su valor por defecto** se deja fuera también de `properties`. Los valores por defecto son los que
  declara el lector del motor (`bpmn.json` de bpmn-moddle) y estos, que no declara. Un subtipo toma los de su tipo:

| Tipo | Atributo y valor por defecto |
| --- | --- |
| `bpmn:Process` | `isExecutable` false, `isClosed` false, `processType` `None` |
| `bpmn:Collaboration` | `isClosed` false |
| `bpmn:Association` | `associationDirection` `None` |
| `bpmn:ItemDefinition` | `itemKind` `Information` |
| `bpmn:Transaction` | `method` `##Compensate` |
| `bpmn:ServiceTask`, `bpmn:SendTask`, `bpmn:ReceiveTask` | `implementation` `##WebService` |
| `bpmn:UserTask`, `bpmn:BusinessRuleTask`, `bpmn:GlobalUserTask`, `bpmn:GlobalBusinessRuleTask` | `implementation` `##unspecified` |

Todos menos `isExecutable`, para el que BPMN no declara ninguno, son los del esquema de BPMN 2.0 **(ejecutado**,
comparando las dos listas**)**.

**Los conjuntos de carriles, enteros.** El proceso `P` tenía solo la tarea `T`, y recibe esto **(ejecutado)**:

```xml
<bpmn:laneSet id="LS" name="Areas">
  <bpmn:lane id="L" name="Front desk"><bpmn:flowNodeRef>T</bpmn:flowNodeRef></bpmn:lane>
  <bpmn:lane name="Spare" />
</bpmn:laneSet>
```

Los `items` de la respuesta son exactamente:

```json
[
  { "id": "L", "change": "added", "type": "bpmn:Lane", "name": "Front desk", "parent": "P", "fields": [], "visual": [] },
  { "id": "P", "change": "changed", "type": "bpmn:Process", "fields": [
    { "field": "properties", "path": "laneSets", "after": [
      { "$type": "bpmn:LaneSet", "lanes": [ { "$type": "bpmn:Lane", "name": "Spare" } ], "name": "Areas" } ] } ], "visual": [] },
  { "id": "T", "change": "changed", "type": "bpmn:Task", "parent": "P", "fields": [
    { "field": "lane", "after": ["L"] } ], "visual": [] }
]
```

- Sin el nombre y sin el carril de sobra, `after` es `[{ "$type": "bpmn:LaneSet" }]`: un conjunto de carriles siempre da
  una entrada.
- Un `bpmn:childLaneSet` vacío agregado a `L` da, en `L`, `{ "field": "properties", "path": "childLaneSet", "after":
  { "$type": "bpmn:LaneSet" } }`: un objeto, porque un carril tiene uno como máximo.
- Cambiar el nombre de `L` cambia `L` y no `P`; mover `T` a otro carril con id cambia `T` (`lane`) y no `P`.
- Un carril sin id conserva su `flowNodeRef`, una lista de ids, porque ningún `lane` puede nombrarlo: mover `T` entre dos
  de esos cambia `P`.

**Emparejamiento.** Las listas nunca se emparejan elemento a elemento: una lista es un solo valor, que se informa
entero en ambos lados. No hay índices en un `path`, y agregar uno delante no cambia las entradas siguientes.

**Orden.** Dentro de una lista de contenido cuenta, y se muestra como un cambio de esa entrada. De los elementos que son
ítems, el orden del archivo cuenta solo donde lo usa el simulador, comparado sobre los ids que tienen ambos lados:

| `path` de `order` | En | Orden de | Por qué |
| --- | --- | --- | --- |
| `outgoing` | El origen de los flujos | Sus elementos `bpmn:sequenceFlow`, **no** sus hijos `bpmn:outgoing` | R-XOR-7, R-TOK-3, y los empates de un gateway basado en eventos |
| `boundaryEvents` | La actividad que los lleva | Los eventos de borde pegados a ella | El sorteo entre errores, y los empates entre temporizadores |
| `startEvents` | El proceso o subproceso | Sus eventos de inicio | La cola cuando llegan en el mismo instante |
| `processes` | `file` | Los procesos, bajo `bpmn:definitions` | R-DURA-5: en un empate se simula el primero |

Cada uno de los tres primeros dio otro resultado con la misma semilla, y el cuarto otro proceso simulado, al
intercambiarlos **(ejecutado)**. Cualquier otro cambio de orden de ítems no da diferencias; 30 al azar en cada uno de seis
modelos, conservando esos órdenes, no dieron diferencias y dieron los mismos resultados **(ejecutado)**.

- `bpmn:incoming`, `bpmn:outgoing` y el `flowNodeRef` de un carril que es un ítem no se comparan como tales: lo dicen el
  flujo y el `lane` del elemento.
- Un elemento movido a otro carril es `changed` (`lane`) **(ejecutado)**; movido dentro de su carril, `visual`.
- El ejemplo del restaurante reescrito por la biblioteca BPMN del motor no da diferencias, aunque su texto es otro
  **(ejecutado)**.

### 6.4 Aspectos visuales

De los elementos `BPMNShape` y `BPMNEdge` que nombran el ítem, en el orden del archivo sobre todos los diagramas,
emparejados por posición; los números se comparan como números. `visual` lista los aspectos que difieren, en este
orden, sin valores.

| Aspecto | Compara |
| --- | --- |
| `drawn` | Cuántos hay (dibujado solo en un lado, por ejemplo) |
| `position` | `x`, `y` |
| `size` | `width`, `height` |
| `route` | Los puntos de la línea |
| `label` | Los límites de la etiqueta |
| `appearance` | Todo lo demás en él: expandido, horizontal, marcador visible, colores |

### 6.5 Escenarios

Por nombre de entrada: `added`, `removed`, o `changed` con las rutas que difieren, como punteros JSON en orden de
unidades de código. Los escenarios se comparan como están guardados, sin resolver `extends`; el orden de las claves no
cuenta, y una lista es un solo valor. Una clave que solo tiene un lado da su propio puntero, no los de debajo.

**Un escenario que existe en un lado y no se pudo leer** es `unreadable`, con los `sides` donde pasa, tenga lo que
tenga el otro lado: nunca `added`, `removed` ni omitido. En una versión es un archivo que ya no es un objeto JSON
(contenido cambiado a mano); en el borrador de trabajo, un archivo de escenario del proceso que se dejó fuera al abrir
el proyecto y se explicó en `problems`. La pantalla dice «could not be read» / «no se pudo leer».

**Un escenario no es una versión**: AS-IS y TO-BE se comparan con la comparación de escenarios que ya existe, y
ninguna pantalla mezcla las dos.

### 6.6 La respuesta, su orden y su costo

- `items` se lista `added`, `removed`, `changed`, `visual`, y dentro de cada grupo en el orden del archivo: de
  *después*, y de *antes* para los eliminados. Los campos siguen el orden de § 6.3, y las rutas el de unidades de
  código. El resultado depende solo de los dos textos.
- Debe ser lineal en el tamaño de los dos archivos, y no debe usar recursión por profundidad de anidamiento. El
  prototipo que dio el ejemplo de abajo, sobre el lector compilado, tardó 51 ms con un proceso de 70 nodos, 0,7 s con 20.000
  tareas y terminó con 5.000 subprocesos anidados **(ejecutado)**. El motor no corta nada; la CLI y el servidor MCP
  siguen § 11.

**El JSON completo**, el mismo en `compareVersions`, `--json` y MCP. Los miembros en este orden; los marcados con `?` se
omiten cuando no hay nada que decir:

| Miembro | Contenido |
| --- | --- |
| `process` | El id del proceso |
| `before`, `after` | `{ version, name, state, integrity }` o `{ "draft": true }` |
| `unreadable?` | `[{ side, reason }]`, donde `side` es `before` o `after` y `reason` un código de § 6.1. Con él, ninguno de los miembros de abajo |
| `incomplete?` | `[{ side, lost }]`, donde `lost` son los mensajes del lector tal cual, sin traducir |
| `file` | Las diferencias en `bpmn:definitions`: `[{ field, path?, before?, after? }]` |
| `totals` | `{ added, removed, changed, visual }`: cuántos ítems hay de cada uno, contándolos siempre todos |
| `items` | `[{ id, change, type, name?, parent?, fields, visual }]`; `type`, `name` y `parent` son los de *después*, o los de *antes* en uno eliminado |
| `scenarios` | `[{ name, change, paths?, sides? }]`, por nombre; `change` es `added`, `removed`, `changed` o `unreadable` (§ 6.5); `paths` con `changed`, `sides` con `unreadable` |
| `results?` | Solo cuando se piden: `[{ scenario, before, after, comparison? }]`, una por escenario presente en ambos lados, por nombre: el id de la corrida de cada lado, o `null` cuando no tiene; `comparison` es lo que devuelve `compare()`, con las dos |

Ejemplo **(ejecutado** para `file`, `totals` e `items`; el resto está hecho a mano**)**. *Antes*, dentro de
`<bpmn:process id="P">`:

```xml
<bpmn:startEvent id="S" />
<bpmn:task id="Check" name="Check in"><bpmn:extensionElements><lila:systemRef ref="system-1" /></bpmn:extensionElements></bpmn:task>
<bpmn:task id="Pay" name="Pay" />
<bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="Check" />
<bpmn:sequenceFlow id="F2" sourceRef="Check" targetRef="Pay" />
```

*Después*:

```xml
<bpmn:startEvent id="S"><bpmn:timerEventDefinition id="x9"><bpmn:timeDuration>PT1H</bpmn:timeDuration></bpmn:timerEventDefinition></bpmn:startEvent>
<bpmn:userTask id="Check" name="Check in"><bpmn:documentation>Ask for the booking.</bpmn:documentation>
  <bpmn:extensionElements><lila:systemRef ref="system-2" /><lila:systemRef ref="system-1" /></bpmn:extensionElements></bpmn:userTask>
<bpmn:endEvent id="E" name="Done" />
<bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="Check" />
<bpmn:sequenceFlow id="F2" sourceRef="Check" targetRef="E" />
```

```json
{
  "process": "process-h1chk1n0a2b3",
  "before": { "version": "version-4k9w2m7q1z8c", "name": "1.0", "state": "released", "integrity": "ok" },
  "after": { "draft": true },
  "file": [],
  "totals": { "added": 1, "removed": 1, "changed": 3, "visual": 0 },
  "items": [
    { "id": "E", "change": "added", "type": "bpmn:EndEvent", "name": "Done", "parent": "P", "fields": [], "visual": [] },
    { "id": "Pay", "change": "removed", "type": "bpmn:Task", "name": "Pay", "parent": "P", "fields": [], "visual": [] },
    { "id": "S", "change": "changed", "type": "bpmn:StartEvent", "parent": "P", "fields": [
      { "field": "properties", "path": "eventDefinitions", "after": [
        { "$type": "bpmn:TimerEventDefinition", "timeDuration": { "$type": "bpmn:Expression", "body": "PT1H" } } ] } ], "visual": [] },
    { "id": "Check", "change": "changed", "type": "bpmn:UserTask", "name": "Check in", "parent": "P", "fields": [
      { "field": "type", "before": "bpmn:Task", "after": "bpmn:UserTask" },
      { "field": "documentation", "after": ["Ask for the booking."] },
      { "field": "references", "before": ["systemRef system-1"], "after": ["systemRef system-1", "systemRef system-2"] } ], "visual": [] },
    { "id": "F2", "change": "changed", "type": "bpmn:SequenceFlow", "parent": "P", "fields": [
      { "field": "target", "before": "Pay", "after": "E" } ], "visual": [] }
  ],
  "scenarios": [ { "name": "as-is.scenario.json", "change": "changed", "paths": ["/elements/Check/processingTime/value"] } ],
  "results": [ { "scenario": "as-is.scenario.json", "before": "5d0c6a1e-7f0b-4b53-9c57-0d4a7f3f2b11", "after": null } ]
}
```

### 6.7 Qué muestra la pantalla

- **La lista**, siempre completa: una fila por ítem con su cambio, tipo, nombre (o id) y, al abrirla, cada campo con
  antes y después. Grupos con sus cuentas. `visual` está cerrado, con su cuenta.
- **Sobre el diagrama**, un lado a la vez, con un conmutador **Antes / Después**:

| Lado que se muestra | Marca | Signo | Nombre que lee un lector de pantalla (EN / ES) |
| --- | --- | --- | --- |
| Después | `added` | `+` | Added / Agregado |
| Después y Antes | `changed` | `~` | Changed / Cambiado |
| Antes | `removed` | `−` | Removed / Eliminado |
| Después y Antes, solo con «Mostrar cambios visuales» activado (desactivado por defecto) | `visual` | `↔` | Moved or redrawn / Movido o redibujado |

- Una marca es una insignia con su signo y un contorno; el color nunca es la única diferencia. Los ítems sin figura en
  ese lado (un mensaje, un proceso) están solo en la lista, marcados «not on the diagram» / «no está en el diagrama».
  Elegir una fila selecciona el elemento, y cambia de lado si hace falta.
- Sin diferencias, lo dice. Si solo difieren los escenarios, o solo hay cambios visuales, dice exactamente eso.

## 7. Resultados, aparte

Una versión no contiene corridas y ninguna corrida nombra una versión. **Una corrida guardada es de una versión cuando
se cumplen las dos:**

1. **el motor simula lo mismo en ambos.** `parseBpmn` lee su `inputs.xml` y el modelo de la versión, cada uno con
   todos los escenarios de la versión, y los textos JSON de los dos `ProcessIR`, dejando fuera `source`, son iguales.
   Esa es la entrada exacta de `simulate`, incluidos los órdenes de § 6.3. Y las claves de `result.elements` son los
   ids de sus nodos, para que una corrida de otro proceso del mismo archivo no cuente;
2. **corrió el mismo escenario.** El texto JSON de su `inputs.scenario` es igual al del escenario de la versión con el
   mismo nombre de entrada tras resolver `extends` dentro de la versión y aplicar el esquema, como hacen los
   escritores de una corrida, dejando fuera `model`.

Cuando algo de esto no se puede leer o resolver, la corrida no es de esa versión. Una duda nunca es una coincidencia:
la persona puede simular la versión de nuevo. § 6 no se usa aquí.

En el ejemplo del restaurante una corrida coincide con su propio modelo, con el mismo modelo con otro exportador y
otro formato del texto (lo que guarda la app puede diferir así) y con una figura movida; no coincide con dos flujos de
un gateway intercambiados, ni coincide una corrida con otra semilla u otro número de réplicas **(ejecutado)**. No se
usan las revisiones: empiezan de nuevo en un escenario borrado y creado con el mismo nombre.

- Las candidatas son las corridas de ese proceso. Con varias, elige `lastSavedRun`. Para el borrador de trabajo, las
  corridas vigentes, como hace Resultados hoy.
- Por cada nombre de entrada de escenario presente en ambos lados, los dos resultados van al `compare()` que ya existe,
  con *antes* como base, y los muestra la vista de comparación actual, aparte de § 6. `compare()` no cambia.
- Un lado sin corrida es `null` en `results` (§ 6.6), y «No saved run» / «Sin corrida guardada» en la pantalla, nunca
  un cero. La app ofrece simular esa versión: corre los archivos congelados tal como están, y ese resultado vive en la
  sesión y **no se guarda**.
- Las corridas de un proceso borrado se fueron con él, así que sus versiones no tienen ninguna.

## 8. Documentos e informes

Las **líneas de origen** son párrafos puestos justo después de «Generado por Lila Modeler …», en este orden:

| Salida | Cuándo | Líneas (EN) | Líneas (ES) |
| --- | --- | --- | --- |
| Documento de proceso de una versión, Word y HTML | Siempre | `Saved version "<name>". State: <state>. Created on <date> (UTC).`; las fechas que § 4.2 imprime para su estado, cuando la ficha las tiene: `Released on <date>.`, y `Valid until <date>.` o el texto de «vencida»; el texto de «changed» si aplica; el texto «los nombres … son los de hoy»; el texto del estado | `Versión guardada «<name>». Estado: <state>. Creada el <date> (UTC).`; `Liberada el <date>.`; `Válida hasta el <date>.`; y los de § 4.4 |
| Documento de proceso del borrador de trabajo | El proceso tiene una versión | `Working draft, not a saved version.`; y, con exactamente una liberada, `Released version: "<name>".` más su línea de validez | `Borrador de trabajo, no una versión guardada.`; `Versión liberada: «<name>».` |
| Capítulo de un proceso en el manual del repositorio (#914) | Lo mismo | Lo mismo, al inicio del capítulo | Lo mismo |
| Informe de roles, informe de riesgos y controles, portada del manual | El repositorio tiene una versión | `Made from the working drafts, not from saved versions.` | `Hecho con los borradores de trabajo, no con versiones guardadas.` |

- `<date>` de creación son los diez primeros caracteres de `createdAt`; las demás son las fechas guardadas. `<state>` es
  la etiqueta de § 4.1. El día que se usa para «vencida» es la fecha del propio documento.
- «Versión 1.3.0», que el documento de hoy imprime por `lila:versionTag`, sigue donde está y como está.
- El documento de una versión no tiene resultados y lo dice con la nota de hoy. Los informes se hacen siempre con los
  borradores de trabajo; hacerlos con versiones liberadas queda fuera.
- **Sin cambios, byte a byte, con o sin versiones**: diagramas y mapas (SVG, PNG, PDF), libros y CSV de resultados,
  RACI, hojas de SIPOC, impacto y catálogo, libro de riesgos. Son datos, y no tienen una línea donde llevarlo.
- La regla de personas de #914 no cambia: el documento de una versión imprime lo que imprimiría el mismo documento del
  borrador de trabajo.

## 9. Superficie del motor (boceto)

Nombres y formas para que los issues puedan fijar su aceptación, no código que exista. Funciones puras en
`packages/engine/src/project/` y `src/bpmn/`, sin `node:*` y sin reloj.

```ts
type VersionState = 'draft' | 'in-review' | 'released' | 'archived';
interface VersionCard { /* § 2.2 */ readonly [field: string]: unknown }
interface VersionContent { readonly model: string; readonly scenarios: Readonly<Record<string, string>> } // textos
interface ProjectDocument { /* como hoy, más */ readonly versions?: readonly VersionCard[]; // ordenadas por id
  readonly versionContents?: Readonly<Record<string, VersionContent>> }                      // § 2.5

type ReadVersionFile = (version: string, name: string) => Promise<Uint8Array | null>; // de las entradas conservadas
function readVersion(document, read: ReadVersionFile, id): Promise<{ integrity: 'ok' | 'changed' | 'missing';
  files: { name: string; integrity: 'ok' | 'changed' | 'missing' }[]; content?: VersionContent }>;
function versionsOf(document, process?: string): VersionCard[];     // la más reciente primero
function isExpired(card: VersionCard, today: string): boolean;

function versionSize(document, process, fields): { bytes: number; packed: number };                    // § 3.1
function createVersion(document, read, process, fields: { name: string; note?: string; createdAt: string }): Promise<{ document; id; bytes; packed; leftOut: string[] }>;
function updateVersion(document, read, id, change: { name?; note?: string | null; state?; releasedOn?; validUntil?: string | null;
  archivePrevious?: boolean; today: string }): Promise<{ document; archived: string[] }>;
function deleteVersion(document, id): ProjectDocument;
function recoverVersion(document, read, id, options: { as: 'draft' | 'process'; saveDraftAs?: string; discardDraft?: boolean; createdAt: string }): Promise<{ document; process: string; savedAs?: string }>;
function versionUses(document, read, object: { type: string; id: string }): Promise<{ uses: { version: string; process: string; element: string; relation: string }[]; unreadable: string[] }>; // unreadable: las versiones cuyo contenido no se pudo leer

type Json = string | number | boolean | readonly Json[] | { readonly [key: string]: Json };
interface Difference { field: string; path?: string; before?: Json; after?: Json }                       // § 6.3
interface ItemChange { id: string; change: 'added' | 'removed' | 'changed' | 'visual'; type: string; name?: string; parent?: string; fields: Difference[]; visual: string[] }
type Side = 'before' | 'after';
type ModelComparison = { unreadable: { side: Side; reason: 'content-missing' | 'not-xml' | 'no-definitions' | 'too-deep' }[] }
  | { incomplete?: { side: Side; lost: string[] }[]; file: Difference[]; totals: Record<ItemChange['change'], number>; items: ItemChange[] };
function compareModels(before: string, after: string): Promise<ModelComparison>;
function compareVersions(document, read, before: string | null, after: string | null, options?: { results?: boolean }): Promise<VersionComparison>; // null: el borrador de trabajo; el JSON de § 6.6
function versionRuns(document, read, id): Promise<Record<string, StoredRun | null>>;  // § 7, por nombre de entrada de escenario
```

Los objetos literales con clave de nombre de escenario o de id representan la forma; las implementaciones usan `Map` u
objetos sin prototipo. SHA-256 es `crypto.subtle` en el navegador y en Node, así que estas funciones son asíncronas.
`formatVersionOf` responde 3 para un documento con una versión.

Rechazos: código del motor `LILA-VERSION`, que se muestra como **`E-VERSION`**, con un `reason` estable:

| Razón | Inglés | Español |
| --- | --- | --- |
| `no-version` | `there is no version <id>.` | `no hay ninguna versión <id>.` |
| `unreadable-card` | `the version file <file> could not be read; fix it by hand first.` | `el archivo de versión <file> no se pudo leer; corrígelo antes a mano.` |
| `no-process` | `there is no process <id> in the project.` | `no hay ningún proceso <id> en el proyecto.` |
| `invalid` | `"<field>" is not valid.` | `«<field>» no es válido.` |
| `scenario-name` | `the scenario "<name>" cannot be saved in a version: <its name is too long for a folder/it is equal to "<other>" on many systems>. Rename it first.` | `el escenario «<name>» no se puede guardar en una versión: <su nombre es demasiado largo para una carpeta/es igual a «<other>» en muchos sistemas>. Cámbiale el nombre antes.` |
| `no-changes` | `nothing changed since the version "<name>" (<id>).` | `nada cambió desde la versión «<name>» (<id>).` |
| `transition` | `a version cannot go from <state> to <state>.` | `una versión no puede pasar de <state> a <state>.` |
| `content-changed` | `the content changed after the version was created, so it cannot be released.` | `el contenido cambió después de crear la versión, así que no se puede liberar.` |
| `content-missing` | `the content of this version is not in this copy.` | `el contenido de esta versión no está en esta copia.` |
| `released-exists` | `"<name>" (<id>) is released; archive it in the same step or first.` | `«<name>» (<id>) está liberada; archívala en el mismo paso o antes.` |
| `released` | `a released version cannot be deleted; archive it first.` | `una versión liberada no se puede eliminar; archívala antes.` |
| `draft-not-saved` | `the current draft is not saved in any version; save it as one or say that it can be discarded.` | `el borrador actual no está guardado en ninguna versión; guárdalo como una o indica que se puede descartar.` |
| `unreadable-scenario` | `<file> could not be read and would be overwritten; fix or remove it by hand first.` | `<file> no se pudo leer y se sobrescribiría; corrígelo o quítalo antes a mano.` |
| `other-process` | `the two versions are of different processes.` | `las dos versiones son de procesos distintos.` |
| `limit` | `<n> versions at most <in this process/in this repository>.` | `<n> versiones como máximo <en este proceso/en este repositorio>.` |
| `frozen` | `this file belongs to a saved version of <repository>; open the repository instead.` | `este archivo es de una versión guardada de <repository>; abre el repositorio.` |

Se comprueban en este orden, y un rechazo no escribe nada.

## 10. Límites, entrada hostil y costo

- **Límites de escritura: 200 versiones por proceso y 1.000 por repositorio.** Un repositorio que los supera se abre y
  se guarda; solo se rechaza crear. Los límites de un archivo (RM-04 § 10.1) valen como para cualquier entrada; crear
  no los comprueba, así que un archivo en su límite se rechaza al guardar, sin escribir nada.
- **Medido** en `synthetic-org-l-1` (200 procesos, 70 nodos de flujo cada uno), motor compilado, en una máquina Linux
  compartida de 4 núcleos, **no el equipo de referencia** de RM-01 § 9.2, mediana de 5; las versiones se añadieron como
  entradas conservadas, como las ve una compilación de hoy **(ejecutado)**:

  | Versiones | Archivo | Abrir | Guardar |
  | --- | --- | --- | --- |
  | 0 | 2,6 MB | 0,10 s | 0,51 s |
  | 100 | 3,4 MB | 0,16 s | 0,63 s |
  | 1.000 | 9,9 MB | 0,36 s | 1,9 s |

  Una versión son 64 KB de texto y unos 7 KB en el archivo. El resumen de 200 modelos tarda 8 ms, y buscar un id en su
  texto 6 ms.
- **Objetivos, sin medir**: comparar dos versiones de 70 nodos, lectura incluida, en 200 ms; la lista de 1.000 versiones
  en pantalla en 300 ms; `versionUses` con 1.000 versiones en 1 s cuando 10 contienen el id; ningún cambio de más de
  10 ms al abrir un repositorio sin versiones.
- **Memoria.** Hoy un `.lila` se descomprime entero, así que 1.000 versiones de ese tamaño son 64 MB retenidos por el
  proceso principal o la pestaña. RM-04 § 5 dice lo mismo de los adjuntos, y su remedio cubre ambos.
- **Entrada hostil.** Una ruta fuera de la carpeta de la versión es imposible: `files[].name` es un segmento de una
  gramática fija (§ 2.2) y solo se leen esos nombres. Tamaños, entradas repetidas y solapes son de RM-04 § 10.1; nunca se
  siguen enlaces simbólicos (`keptOf`, leído). Dos escenarios que difieren solo en mayúsculas excluyen la ficha, y una
  copia a una carpeta rechaza los nombres que chocan, como hoy. El tamaño de una ficha nunca se usa para reservar memoria.
  Al comparar texto hostil se muestra como texto; en pantalla y en HTML se escapa como cualquier nombre.
- No se produce ninguna hoja de cálculo, así que ningún nombre ni nota puede inyectar una fórmula.

## 11. CLI y MCP

Todos toman el `.lila`; las exportaciones de abajo, también la carpeta de proyecto donde ya la toman sin versión
(#745). `--process` toma el slug, como en todas partes. Todos responden con `--json`; los que escriben aceptan
`--dry-run`/`dryRun`.

| CLI `lila process version …` | MCP | |
| --- | --- | --- |
| `list <file> [--process slug] [--today date]` | `list_process_versions` | Fichas, la más reciente primero, con `expired`, `bytes` y `today`. La CLI las imprime todas; MCP 100 salvo `limit`, con `total`. La integridad es `unchecked` salvo con `--check`/`check` |
| `show <file> <id> [--today date]` | `get_process_version` | Una ficha con su integridad |
| `create <file> --name text [--process slug] [--note text]` | `create_process_version` | `{ id, bytes, packed, leftOut }`; con `dryRun`, el tamaño antes |
| `set <file> <id> [--name] [--note] [--state] [--released-on] [--valid-until date\|--clear-valid-until] [--archive-previous] [--today]` | `update_process_version` | § 4. La respuesta lleva el texto del estado de § 4.4 en `notice` |
| `delete <file> <id>` | `delete_process_version` | § 3.3 |
| `recover <file> <id> --as draft\|process [--save-draft-as name\|--discard-draft]` | `recover_process_version` | § 5 |
| `compare <file> <before> <after> [--visual] [--results] [--persons]` | `compare_process_versions` | § 6; `draft` nombra el borrador de trabajo, así que un id `draft` en un archivo se escribe `version:draft`. Los ítems `visual` solo se cuentan salvo que se pidan. MCP devuelve 200 ítems salvo `limit`, mientras `totals` los cuenta todos, y un `before` o `after` cuyo texto JSON pasa de 2.000 caracteres pasa a ser un texto con los 2.000 primeros, con `truncated: true` en esa diferencia. Con resultados, las filas de § 7 |

- `lila export doc`, `lila export diagram` y `lila process export-bpmn` ganan `--version <id>`; `export_document`,
  `export_diagram` y `get_process_bpmn` ganan `version`. Con ella, `--run`, `--scenario` y `--overlay` se rechazan como
  uso inválido.
- `lila process delete` y `delete_process` ganan `--delete-versions`/`deleteVersions`, y la respuesta `keptVersions` o
  `deletedVersions` (ids); `lila catalog usages` y `find_usages` ganan `--versions`/`versions`; el borrado de un
  objeto responde `versionUses` (cuántas versiones lo usan, cada una contada una vez) y, solo cuando hay alguna,
  `unreadableVersions` (los ids de las versiones cuyo contenido no se pudo leer, que no entran en la cuenta).
  `lila project show` y `get_project` ganan `versions` (una cuenta) por proceso. **Cada miembro nuevo aparece solo cuando el
  proyecto tiene una versión**, así que toda respuesta sin versiones es byte a byte la de hoy.
- **Personas.** `compare_process_versions` y su comando siguen la regla única de #993: en `references`, un id que
  tiene una persona, o que empieza por `person-` y no se resuelve al tipo esperado, se cambia en su `"<relation>
  <id>"` por «una persona (nombre omitido)» salvo que se pidan las personas. Nombres, notas y documentación se
  imprimen como están escritos. En pantalla se muestra como está escrito.
- Lo que devuelven las tools MCP llega al proveedor del modelo del agente, incluido el texto de versiones antiguas.

## 12. Referencias a una versión

RM-01 § 3.3 reserva un miembro `version`. Es este:

```json
{ "process": "process-h1chk1n0a2b3", "version": "version-4k9w2m7q1z8c", "element": "Task_Verify" }
```

- `version` es el id de una ficha y siempre va con `process`. `element` es opcional. Sin `version` la referencia es al
  borrador de trabajo, como hoy.
- **Se resuelve** cuando una ficha cargada tiene ese id y su `process` es ese. Si no, está sin resolver: se conserva, se
  muestra con su id y «version not in this repository» / «la versión no está en este repositorio», y **nunca se resuelve
  al borrador de trabajo ni a otra versión**. Un elemento se busca en el modelo congelado cuando hace falta.
- El estado, el nombre y el resumen nunca se copian en una referencia.
- Borrar una versión no busca esas referencias por sí mismo; el contrato que las guarda (registros de calidad, RM-10)
  añade su número a la confirmación y a la respuesta. No rechaza el borrado: lo que un registro dice del pasado sigue
  siendo verdad.

## 13. Compatibilidad

| Contenedor | 1.0.x | 2.0.0-alpha.3 y alpha.8 |
| --- | --- | --- |
| `.lila` o carpeta de versión 3 con versiones | Se rechaza, `E-MANIFEST` **(ejecutado)** | Se abre sin mensaje, y guarda y copia fichas y archivos congelados byte a byte, en todas las direcciones **(ejecutado)** |
| Versión 2, con los archivos añadidos a mano | `.lila`: lo abre, los informa, los conserva al guardar en el sitio y en un Guardar como al que se le dan **(ejecutado)**. Carpeta: la abre y no los toca **(ejecutado)** | La abre y escribe versión 3 **(ejecutado)** |

- **La versión del repositorio sigue siendo 3**: ninguna compilación que lee la versión 3 corrompe una versión al editar
  a su alrededor (RM-01 § 1.4).
- Lo que una alpha no sabe: borra un proceso o un objeto sin decir que lo tienen versiones, y escribe documentos sin
  líneas de origen. Nada se pierde en ninguno de los dos casos.
- **Idénticos byte a byte sin versiones**: todo archivo, carpeta, documento, informe, hoja y respuesta. **Con versiones**,
  todos ellos salvo los documentos de § 8 y los miembros de § 11. `lila run`, `compare` y el `RunResult` nunca cambian.
- Dos copias del archivo editadas por separado: las versiones creadas en cada una tienen ids distintos y se mezclan en git
  sin conflicto. Dos liberaciones, una en cada copia, dan `W-VERSION-LIBERADAS`.

## 14. Fuera de alcance

- Varios usuarios, permisos, firmas, comentarios, notificaciones, portal, servidor; cualquier prueba de quién aprobó.
- Un historial de cambios de estado; «válida desde»; recordatorios antes de la fecha; archivar solo.
- Versiones de mapas, de objetos de catálogo, de adjuntos o del repositorio entero; corridas en una versión; una copia
  congelada de los nombres de catálogo que usaba una versión.
- Mezclar dos versiones, o tomar cambios sueltos de una.
- Exportar una comparación a Word, HTML u hoja de cálculo; comparar dos procesos distintos.
- Informes y manual hechos con versiones liberadas; «Guardar una copia sin versiones» (§ 16, 7).
- Crear versiones por calendario, al guardar o al liberar; guardar los resultados de una versión (§ 7).

ADONIS 19.1 documenta un flujo de liberación con borrador, revisión, liberación, archivado de la anterior, historial de
versiones y validez opcional, en su edición Enterprise ([investigación](research/ADONIS-CAPABILITIES.md)). Lila toma los
estados y la validez como etiquetas, sin el flujo.

## 15. Promesas que el código actual no puede cumplir

| Hace falta | Hoy | Tamaño |
| --- | --- | --- |
| Fichas como parte del documento | Entradas conservadas. Las mediciones muestran todos los lugares que tocar: `lila.ts`, `projectIO.ts`, `document.ts`, `upgrade.ts`, `projectWatcher.ts`, la marca de cambios de la app | M |
| Dejar fuera los archivos congelados cuya ficha se borró (§ 3.3) | Un escritor vuelve a escribir toda entrada conservada | S |
| Leer los archivos de una versión desde la app | Las entradas conservadas del escritorio nunca salen del proceso principal: un canal IPC nuevo, que toma un id de versión y responde con los textos que nombra `files`. El navegador lee su almacén de bytes | S |
| Un archivo congelado no es un proyecto (§ 2.3) | Se abre y se escribe (ejecutado) | S |
| Un lienzo de solo lectura con el aspecto actual | Solo el visor de teléfono (`Visor.tsx`) | M |
| La comparación | Nada compara modelos | L |
| Una corrida emparejada por contenido | `isCurrentRun` compara revisiones | S |

## 16. Decisiones del dueño pendientes

Cada una está escrita con su valor recomendado por defecto, así que nada bloquea. Solo la primera no se puede cambiar
después de la primera entrega que escriba estos archivos.

1. **Las versiones viven bajo `records/process-version/`** (§ 2.1). Los lugares alternativos se pierden en las copias de
   carpetas en todas las alphas 2.0.
2. **Una versión liberada por proceso; liberar otra archiva la anterior, tras decirlo** (§ 4.2). La alternativa deja
   liberar varias y ninguna salida puede decir cuál seguir.
3. **«Válida hasta» es opcional y solo avisa** (§ 4.3). La alternativa archiva sola.
4. **Borrar un proceso conserva sus versiones** (§ 3.4). La alternativa las borra con él.
5. **Una versión guarda ids, no los nombres del catálogo de ese día** (§ 3.2), porque #918 dice que contiene solo el
   diagrama y sus escenarios; el documento lo dice. La alternativa congela también los nombres y añade datos personales y
   tamaño. Solo puede cambiar para versiones posteriores: las ya hechas nunca tendrán los nombres.
6. **Los libros y los CSV no llevan línea de origen** (§ 8). La alternativa cambia hojas que leen otras herramientas.
7. **No hay «Guardar una copia sin versiones»** (§ 14). Las versiones viajan con cada copia y la pantalla que las crea lo
   dice; quien quiera compartir sin ellas las borra en una copia.
8. **Recuperar ofrece primero guardar el borrador actual como versión** (§ 5), y nunca lo hace solo.

## 17. Cortes de entrega

| # | Corte | Toca | Depende de | Se acepta cuando |
| --- | --- | --- | --- | --- |
| 1 | Fichas y archivos congelados: leer, escribir, borrar, resúmenes, diagnósticos | Motor | — | Cada fila de § 3.5 que tiene el motor, en archivo y carpeta, compara cada entrada byte a byte; cada fila de § 2.4; una ficha y un escenario llamados `constructor`; las copias en CR LF son `ok`; crear, guardar, borrar, guardar no deja ningún archivo; un archivo sin versiones es idéntico |
| 2 | Crear, actualizar, borrar, recuperar; borrado de proceso y de objeto; `versionUses` | Motor | 1 | Cada celda de § 4.2; cada razón de § 9; `packed` es igual a lo que crece el archivo; recuperar sobre un borrador sin guardar se rechaza, también cuando una versión `missing` o `changed` tiene sus resúmenes; cada fila de la tabla de fechas; toda ficha escrita se vuelve a leer; el día de `validUntil` y el siguiente |
| 3 | `compareModels`, `compareVersions` | Motor | 1 | El ejemplo de § 6.6, exacto; un fixture por fila de las tablas de § 6.3 y § 6.4 y por cada cosa que se deja fuera; la misma salida dos veces, y los mismos ítems con los elementos reordenados; un elemento sin `id`; **los conjuntos de carriles de § 6.3, exactos: un primer conjunto, con nombre y sin él, un `childLaneSet`, un carril sin `id`**; ids que no son nombres XML (`"1 S"`); cada valor por defecto de § 6.3 escrito no da nada; un archivo con otros prefijos no da nada; los dos archivos hostiles de § 6.6; cada `reason` de § 6.1; un escenario ilegible en una versión y en el borrador de trabajo; lados `incomplete` |
| 4 | `versionRuns` y resultados por versión | Motor | 3 | Coinciden una corrida guardada por la app y una de la CLI; otra semilla no; tampoco cada uno de los cuatro órdenes de § 6.3 intercambiado; un escenario borrado y creado de nuevo no |
| 5 | Líneas de origen; documento, diagrama y `.bpmn` de una versión | Motor | 2 | Cada fila de § 8 en ambos idiomas, Word y HTML, con una fecha inyectada; bytes idénticos sin versiones |
| 6 | CLI y MCP | Motor, `packages/mcp` | 2, 3, 4, 5 | Cada fila de § 11; barrido de personas de `compare`; respuestas idénticas sin versiones |
| 7 | La plomería de la app: leer una versión, vigilante, recuperación, recarga | `apps/web/src/store/`, `apps/desktop/src/` | 1 | Una versión aún sin guardar sobrevive a una copia de recuperación restaurada; una guardada sobrevive a recargar el navegador; Guardar como en las cuatro direcciones |
| 8 | Lista de versiones, crear, estados, avisos, vista de solo lectura | Vistas nuevas, `strings.*`, `app.css` | 2, 7 | Tamaños antes y después; los textos de § 4.4; vencida con un reloj fijo; nada editable |
| 9 | Recuperar y borrar; borrar un proceso con versiones | Lo mismo | 8 | Los tres botones; el borrador vuelve desde su versión |
| 10 | Comparación: lista y marcas sobre el diagrama | Lo mismo | 3, 8 | § 6.7, teclado incluido; no solo por color |
| 11 | Resultados por versión | `CompareView.tsx`, `strings.*` | 4, 10 | § 7, incluido un lado sin corrida |
| 12 | Documentos de una versión desde la app | `strings.*` | 5, 8 | La app y la CLI dan el mismo documento para la misma fecha |

Del 1 al 6 no necesitan trabajo web; el 3 puede ir junto al 2. Del 7 al 12 editan archivos compartidos y van uno tras
otro. Las vistas son componentes que tanto la interfaz actual como la nueva (#915) pueden montar.

Los issues antiguos: #89 son los cortes 1, 2, 8 y 9; #90 son 3, 4, 10 y 11; #91 es su parte local, en 2, 5, 8 y 12. Sus
comentarios, búsqueda y aprobación quedan fuera (§ 14).
