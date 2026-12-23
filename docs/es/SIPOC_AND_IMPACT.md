# SIPOC e impacto (RM-06): proveedores, clientes, unidades externas y a qué llega un cambio

> Leer en: [English](../SIPOC_AND_IMPACT.md).

**Estado:** propuesto el 2026-12-22 (ADR-039); el contrato de la épica de SIPOC e impacto (#912,
sesión 12). Nada de este documento está implementado salvo lo que dice «hoy». Se apoya en
[el contrato del repositorio](REPOSITORY_CONTRACT.md) (RM-01), [los tipos de
catálogo](CATALOG_TYPES.md) (RM-03) y [la extensión BPMN](BPMN_EXTENSION.md), y enmienda ADR-014.

**Debe**, **no debe** y **puede** son normativos. «La app» es la app web y la de escritorio por
igual; «el motor» es `@lila-modeler/engine` (y, a través de él, la CLI y el servidor MCP). «Hoy»
significa `origin/lote/a1-v2` en `2e83ee25` (2.0.0-alpha.8); «1.0.x» significa 1.0.0 y 1.0.2. Una
afirmación marcada **(ejecutado)** se comprobó ejecutando un motor compilado, o el bpmn-js de esa
compilación, sobre archivos hechos a mano; **(leído)** significa que se leyó el código y no se ejecutó.

## 1. Qué añade este contrato

- **Proveedores y clientes de un proceso**: referencias desde el proceso BPMN a roles o unidades del
  catálogo (§ 2).
- **`external`** en una unidad: está fuera de la organización (§ 3).
- **La tabla SIPOC** de un proceso: proveedores, entradas, tareas, salidas, clientes. Derivada (§ 4).
- **El informe de impacto** de un objeto o de un proceso: a qué llega un cambio en él, directa e
  indirectamente. Derivado (§ 6).

Cuatro reglas valen en todas partes, en cada vista, exportación y respuesta de una tool:

1. **Nada derivado se guarda.** La tabla SIPOC y el informe de impacto son funciones puras del
   documento. Los únicos datos nuevos guardados son los dos elementos BPMN de § 2 y el campo de § 3.
2. **La dirección sigue siendo BPMN → catálogo** (RM-01 § 3.1). Un rol o una unidad nunca lista los
   procesos a los que provee.
3. **Lo que no se leyó se dice.** Los procesos ilegibles, las llamadas sin resolver y las listas
   cortadas son parte de la respuesta. «No se encontró nada» y «no se comprobó» nunca se parecen.
4. **Nada se adivina.** Un pool, un carril, un flujo de mensaje o un nombre nunca se convierte en
   proveedor, cliente o unidad externa.

## 2. Proveedores y clientes

### 2.1 Los elementos

```xml
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"
                  xmlns:lila="https://lila-modeler.org/schema/bpmn/1"
                  xmlns:lilasipoc="https://lila-modeler.org/schema/bpmn/sipoc/1" id="Defs_1"
                  targetNamespace="https://lila-modeler.org/bpmn">
  <bpmn:process id="Process_CheckIn" name="Check-in" isExecutable="false">
    <bpmn:extensionElements>
      <lila:controlRef ref="control-h0d41lyr3c0n" />
      <lilasipoc:supplier type="unit" ref="unit-h6b00k1ngd3k" />
      <lilasipoc:supplier type="role" ref="role-h9gu3st0000a" />
      <lilasipoc:customer type="role" ref="role-h9gu3st0000a" />
    </bpmn:extensionElements>
    …
  </bpmn:process>
</bpmn:definitions>
```

| Elemento | Atributo | Tipo | Obligatorio al escribir | Significado |
| --- | --- | --- | --- | --- |
| `lilasipoc:supplier` | `type` | `role` o `unit` | sí | El tipo de catálogo de `ref`. |
| | `ref` | id de catálogo | sí | Quién aporta algo que el proceso necesita. |
| `lilasipoc:customer` | `type` | `role` o `unit` | sí | El tipo de catálogo de `ref`. |
| | `ref` | id de catálogo | sí | Quién recibe algo que el proceso produce. |

- `type` hace falta porque un id puede ser de objetos de dos tipos (RM-01 § 2.3) y cada uno de los
  demás elementos de referencia apunta a un solo tipo.
- **La lectura es total.** `type="role"` espera un rol y `type="unit"` una unidad. Cualquier otro
  valor, y la falta de `type`, es un **tipo desconocido** (también `Role` y un texto vacío: el texto
  se compara tal cual): la entrada se conserva como está, nunca se resuelve, ni siquiera a un objeto
  del tipo que nombra, y se muestra sin resolver. Su relación es `supplier:` o `customer:` más el
  texto encontrado (nada, si no hay `type`). Un lector publicado no se puede corregir después: esto
  deja sitio a un tercer tipo; leerlo como `unit` no lo dejaría.
- El mismo rol o unidad puede ser a la vez proveedor y cliente.

### 2.2 Por qué un segundo namespace

`https://lila-modeler.org/schema/bpmn/1` iba a crecer añadiendo elementos. Eso no funciona con una
app ya publicada: cada compilación lee el archivo con **su propio** descriptor de ese namespace, y
bpmn-moddle descarta un elemento cuyo namespace conoce y cuyo tipo no.

| La app de | `<lila:supplier …/>`, luego editar y guardar | `<lilasipoc:supplier …/>`, luego editar y guardar |
| --- | --- | --- |
| 1.0.0 | **Se pierde** **(ejecutado)** | Se conserva **(ejecutado)** |
| 1.0.2 | **Se pierde** (su descriptor con bpmn-moddle) **(ejecutado)** | Se conserva **(ejecutado)** |
| 2.0.0-alpha.3 | **Se pierde** **(ejecutado)** | Se conserva **(ejecutado)** |
| 2.0.0-alpha.8 | **Se pierde** **(ejecutado)** | Se conserva **(ejecutado)** |
| bpmn-js sin descriptor de Lila, como lo llevan otras herramientas | Se conserva **(ejecutado)** | Se conserva **(ejecutado)** |

La pérdida es silenciosa: `advertenciasDePerdida` (`apps/web/src/modelerXml.ts`) avisa de un id
ilegal o repetido y no de un tipo desconocido **(leído)**. Un namespace desconocido lo conservan
todas ellas al abrir, editar, deshacer y guardar. **Una excepción (ejecutado):** bpmn-js no copia un
elemento de extensión para el que no tiene descriptor, así que en esas apps un pool que se copia, o
se corta, y se pega tiene un proceso sin sus proveedores ni clientes. Lo mismo le pasa a uno escrito a mano en un
pool o en una tarea (§ 2.3) cuando se cambia el tipo de ese elemento, o se corta y se pega **(ejecutado)**. Bajo
`lila:` también se perderían ahí. Cambiar un pool a uno vacío quita su proceso con todos sus datos en cualquier
compilación, hasta que se deshace **(ejecutado)**. (El único pool de un diagrama, cortado y pegado, pierde todos los datos de su proceso
en cualquier compilación: § 15.)

Por eso los dos elementos viven en **`https://lila-modeler.org/schema/bpmn/sipoc/1`**, prefijo
canónico **`lilasipoc`**, con su propio descriptor, `sipoc.moddle.json`, junto a `lila.moddle.json`.
El prefijo no es `sipoc`: moddle-xml no puede escribir un archivo que liga un prefijo registrado a
otro IRI y lo usa, y es fácil que otra herramienta use `sipoc`. Un archivo que ya liga este IRI a
otro prefijo conserva el suyo. El IRI no resuelve y no cambia. La regla para los contratos
siguientes, que enmienda ADR-014: **en cuanto una versión publicada lleva un descriptor, su namespace
no recibe más tipos de elemento; los tipos nuevos van en un namespace hermano nuevo, cuyo prefijo
empieza por `lila`.**

**Un uso ajeno del prefijo.** Con el segundo descriptor registrado, un archivo con elementos de otra
herramienta bajo `xmlns:sipoc` se lee y se escribe conservándolos **(ejecutado)**. Uno con elementos
de otra herramienta bajo `xmlns:lilasipoc` se lee, y toda escritura de él falla con
`no namespace uri given for prefix <ns0>` **(ejecutado)**. Ningún prefijo se libra de eso: a `lila`
le pasa lo mismo hoy **(ejecutado)**. Con un atributo de otra herramienta bajo uno de estos prefijos
es peor: la escritura no falla y lo pierde **(ejecutado)**.

Lila no renombra prefijos. Un archivo **usa** un prefijo para otro namespace cuando algún elemento o
atributo suyo, a cualquier profundidad y se declare donde se declare el prefijo, está en ese
namespace mediante ese prefijo. Con un archivo así:

- **El motor busca ese uso antes de volver a serializar el modelo** y no espera a la excepción.
  Rechaza la escritura, antes que por cualquier otro motivo, con el mensaje de § 7, que nombra el
  primer uso en orden de archivo. El archivo se queda como estaba. Una operación sobre varios
  modelos, como un borrado del catálogo, no escribe entonces ninguno.
- **Leer nunca se rechaza.** El lint, el índice de uso, una simulación, las fichas y las
  exportaciones funcionan. Una operación que devuelve el texto del modelo como lo recibió, como una
  del catálogo sin usos en ese modelo o un guardado del repositorio, no es una escritura de él y no
  se rechaza.
- **La app lo dice al abrir, no al guardar.** No abre ese modelo para editarlo, da el mensaje de § 7
  y, en un repositorio, abre los demás procesos, como hace con un modelo que el lienzo no puede
  dibujar (#762). Lo repite cuando la persona elige ese proceso, y se queda donde estaba. Si no hay
  otro proceso que abrir, sigue lo que había en pantalla. El visor, que no escribe nada, muestra el
  modelo. Nadie edita lo que no se puede guardar.
- **La persona siempre puede sacar el archivo sin cambios.** Un guardado del repositorio conserva ese
  modelo byte a byte, `lila process export-bpmn` lo escribe como está **(ejecutado)**, y en la app el
  mensaje viene con un botón que guarda el `.bpmn` de ese proceso, el mismo texto que se leyó. El
  botón está también cuando no se abre nada más: la única copia puede ser la que guardó el navegador.

Un archivo que solo declara el prefijo sí se escribe, y los elementos nuevos llevan `lilasipoc_1`
**(ejecutado)**.

Un archivo se lee por namespace, sea cual sea su prefijo **(ejecutado)**. `<lila:supplier>` no se lee.

### 2.3 Dónde se escriben

- **En el `bpmn:process`**, dentro de `bpmn:extensionElements`, como los riesgos de todo el proceso
  (RM-03 § 5.2). En una colaboración cada proceso lleva los suyos. Es el único sitio donde Lila los
  escribe.
- Una escritura dirigida a un **participante con proceso** va a su proceso; lo demás que lleve esa
  escritura va donde va hoy. Una escritura a cualquier otra cosa (una tarea, un carril, la
  colaboración, un pool sin proceso) se rechaza (§ 7). Cuando un lote nombra dos veces la misma lista
  de un proceso, por su id o por sus pools, gana la última, como hoy con un mismo elemento.
- Un archivo hecho a mano puede tenerlos en otro sitio. En un participante con proceso cuentan como de
  su proceso, como hace hoy `placeOf`. En cualquier otro se conservan, son usos del índice de uso
  (§ 5.1) y la tabla SIPOC no los lista: dice cuántas referencias quedan fuera (§ 4.5).

### 2.4 Orden, duplicados y escritura canónica

- **El orden no significa nada.** La lectura conserva el orden del archivo; las vistas ordenan por
  nombre (§ 4.4).
- **La lista de un proceso** son sus propias entradas y luego las de los participantes cuyo
  `processRef` es él, cada grupo en orden de archivo. La tabla, el panel y las reglas de abajo usan
  esa lista. Las anotaciones de un elemento son solo lo que tiene ese elemento.
- **Duplicados.** El mismo nombre de elemento, `type` como está escrito y `ref` dos veces en esa
  lista cuenta una vez. Una escritura nunca añade el segundo: una entrada repetida en la lista dada
  se escribe una vez, en su primer lugar. Los duplicados que ya existan se conservan hasta que
  alguien escriba esa lista.
- **Un `ref` vacío o ausente** es una fila sin rellenar: ninguna vista la lista. Sigue siendo una
  referencia sin resolver para el lint, como hoy en todas las clases. No está en la lista del
  proceso, así que una escritura de esa lista lo quita.
- **Escritura canónica.** Una escritura sustituye la lista entera que nombra (proveedores, clientes o
  las dos) y deja la otra en paz. Los elementos nuevos van detrás de todos los elementos de extensión
  conservados, en este orden: las clases que ya existen como las escribe `applyAnnotations`, luego
  los proveedores, luego los clientes, cada lista en el orden dado, y luego el `lila:versionTag` y
  los atributos extendidos que lleve la misma escritura. Los atributos de un elemento nuevo van en el
  orden `type`, `ref`.
- **Una entrada que ya estaba se escribe como está.** Cuando la lista dada tiene una entrada que la
  lista del proceso tenía, con el mismo `type` (o sin él) y `ref`, el elemento que se escribe es el
  primero de los encontrados, con cualquier otro atributo que tenga. Así un atributo posterior
  (§ 2.5) sobrevive a un cambio en el resto de la lista.
- **Qué quita una escritura.** La lista que una escritura sustituye es la que muestra la tabla: la
  escritura quita también los elementos de esa lista de todo participante cuyo `processRef` es ese
  proceso. Es el único caso en que esta escritura cambia un segundo elemento.
- **Un tipo desconocido no se escribe, solo se arrastra.** Una lista dada puede tener una entrada de
  un tipo desconocido que el proceso ya tiene en esa lista, en él mismo o en un participante cuyo
  `processRef` es él, con el mismo `type` (o sin él) y `ref`, y se escribe en el proceso como está,
  igual que una responsabilidad ajena hoy. Cualquier otra se rechaza (§ 7). «Ya tiene» se mira en el
  modelo tal como se leyó, antes de cualquier edición del mismo lote.
- Un `extensionElements` que queda vacío se quita. `xmlns:lilasipoc` se escribe solo en un archivo
  que tenga uno de estos elementos: un archivo sin ellos se serializa al mismo texto con y sin el
  descriptor nuevo registrado **(ejecutado)**.

### 2.5 Las entradas y salidas no se atan a un proveedor o un cliente

Esta versión no dice qué proveedor aporta qué entrada, ni qué cliente recibe qué salida. Un vínculo
así sería una tercera referencia (proceso, parte, documento) guardada en un sitio más, y el producto
de referencia no tiene ninguno en las páginas leídas (§ 14). Una versión posterior puede añadir un
atributo opcional a los dos elementos: un atributo desconocido lo conservan todas las apps probadas
**(ejecutado)**.

## 3. `external` en una unidad

### 3.1 El campo

| Campo | Tipo | Obligatorio | Significado |
| --- | --- | --- | --- |
| `external` | booleano | no | `true`: la unidad está fuera de la organización (una agencia de viajes, un regulador, los huéspedes). |

```json
{
  "type": "unit",
  "id": "unit-h5tr4v3lag3n",
  "name": "Travel agency",
  "revision": 1,
  "external": true
}
```

- **Solo se escribe `true`**, detrás de `parentRef`. Ausente y `false` significan lo mismo: sin
  marcar. Un lector acepta `false` y no lo reescribe (RM-03 § 4.1).
- Un rol no tiene ese campo: **un rol es externo cuando lo es su unidad.** No hay un tipo «socio
  externo»: una unidad marcada como externa lo es, y `partner` sigue siendo un nombre reservado
  (RM-01 § 2.5).
- **Cualquier otro valor** (`"yes"`, `1`, `null`) se lee como sin marcar. El objeto sigue siendo
  **editable**, el valor se conserva hasta que alguien ponga el campo, y el lint lo dice (§ 7). No debe
  excluir el objeto ni volverlo de solo lectura: una unidad puede tener ya un campo con ese nombre, y
  hoy se abre.

### 3.2 Herencia

Una unidad es **externa** cuando ella, o cualquier unidad por encima de ella según `parentRef`, tiene
`external: true`. Esto se deriva y nunca se escribe.

- `external: false` bajo una unidad externa no la devuelve adentro. Hay que ponerla bajo otra unidad.
- La subida se detiene en un `parentRef` sin resolver y en una unidad ya visitada, así que un ciclo
  termina. Todas las unidades de un ciclo que tiene una marcada son externas.
- Las vistas dicen cuál: «externa», o «externa (por Travel agency)», nombrando la unidad marcada más
  cercana.

Una sola función del motor lo responde para todo el catálogo (§ 9); ninguna vista recorre el árbol por
su cuenta.

### 3.3 Qué cambia en lo que existe

| Sitio | Efecto |
| --- | --- |
| Organigrama, vista RACI | Una marca con palabras junto a la unidad, o junto al rol según su unidad. Nada se oculta, se mueve ni se cuenta aparte. |
| Informe de roles (Word, HTML) | La misma marca, en el documento: su línea de unidad cambia cuando la unidad es externa, y solo entonces. |
| Manual del repositorio (Word, HTML) | La misma marca detrás del nombre de la unidad dondequiera que un anexo la nombre: el anexo de Unidades (su nombre y su unidad superior) y la unidad de un rol o de un puesto. |
| Puestos y personas | Ninguna marca propia, ni ahí ni en ningún otro sitio: un puesto bajo una unidad externa puede desempeñar un rol interno. Una unidad nombrada junto a un puesto conserva su propia marca. |
| CSV y XLSX del organigrama y de RACI | Ninguno: los mismos bytes. |
| `W-ACTIVIDAD-SIN-RESPONSABLE` y cualquier otro lint | Ninguno. Un rol externo que es Responsable es un Responsable. |
| Simulación, pools de recursos, `poolLinks` | Ninguno. |
| Hoja de catálogo de `unit`, editor de tablas | Una columna más (§ 3.4). |

### 3.4 Excel y CSV

La hoja `unit` de RM-03 § 10 pasa a ser `parentRef`, `parentRef.name`, `external`. La columna está en
todas las exportaciones, haya o no unidades externas. Una celda es `TRUE` o vacía, leída como todos
los booleanos de esa sección, con un añadido: un valor guardado que no es ni `true` ni `false` se
exporta como su texto JSON compacto (`"yes"`), y ese mismo texto de vuelta es «sin cambios». Cualquier
otro texto se rechaza (`cell-type`).

Una hoja sin la columna no cambia nada. Una alpha anterior que importa una hoja con ella la ignora y lo
dice **(ejecutado)**.

## 4. La tabla SIPOC

### 4.1 Una tabla por `bpmn:process`

Un proceso del repositorio es un `.bpmn`, que puede tener varios `bpmn:process`. La respuesta es una
lista con una tabla por cada uno, en orden de archivo, incluidos los que no tienen tareas. Un pool sin
proceso (caja negra) no tiene tabla y nunca se lee como proveedor ni como cliente. Un proceso llamado
por una actividad de llamada es otra tabla, y aquí nunca se expande.

### 4.2 Las cinco columnas

| Columna | Qué lista |
| --- | --- |
| Proveedores | `lilasipoc:supplier` del proceso (§ 2.3) |
| Entradas | `lila:input` en el proceso, en su pool o en cualquier elemento dentro de él; y lo que usa ([RM-08](PRODUCTS_AND_DATA.md) § 5.4) |
| Proceso | Sus actividades (§ 4.3) |
| Salidas | `lila:output`, como las entradas; y lo que produce ([RM-08](PRODUCTS_AND_DATA.md) § 5.4) |
| Clientes | `lilasipoc:customer` del proceso |

- «Cualquier elemento dentro de él» es lo que `annotatableElements` alcanza desde ese `bpmn:process`:
  elementos de flujo a cualquier profundidad, flujos de secuencia, carriles y artefactos.
- Un documento, un producto o una entidad de datos se lista **una vez por columna**, con los elementos que lo nombran, cada uno una vez.
  Un pool cuenta como su proceso también aquí. Uno que una tarea produce y otra posterior consume
  está en las dos columnas: la tabla no decide cuáles cruzan la frontera.
- `lila:documentRef` no es ni entrada ni salida y no se lista. Los objetos de datos, los almacenes de
  datos y sus asociaciones no tienen id de catálogo: no se listan, y la tabla dice cuántos
  `dataObjectReference` y `dataStoreReference` tiene el proceso, a cualquier profundidad (§ 4.5).

### 4.3 Las tareas y su orden

Las actividades son los tipos que mira `W-ACTIVIDAD-SIN-RESPONSABLE`: todas las clases de tarea, los
subprocesos (incluidos los ad hoc, las transacciones y los de evento) y las actividades de llamada.
Las compuertas y los eventos no se listan.

Se listan en orden de lectura. Para un contenedor (el proceso, o un subproceso):

1. La cola empieza con sus nodos de flujo a los que no entra ningún flujo de secuencia del contenedor,
   en orden de archivo, salvo los eventos de borde y los subprocesos de evento.
2. Se toma el primero de la cola. Si ya se visitó, se salta. Si no, se visita: se lista cuando es una
   actividad y, cuando es un subproceso, se lista su contenido justo detrás con estos mismos pasos, con
   él como `parent`. Luego se ponen en la cola sus eventos de borde, en orden de archivo, y luego los
   destinos de sus flujos de secuencia salientes, en orden de archivo de los flujos.
3. Cuando la cola se vacía, se visita cada nodo aún no visitado, en orden de archivo, sin poner nada en
   la cola: los subprocesos de evento, y los nodos a los que solo se llega desde un bucle sin inicio.

Un flujo de secuencia cuyo origen o destino no está en el contenedor se ignora.
`<bpmn:incoming>`/`<bpmn:outgoing>` no se leen: son opcionales.

Para un proceso con, en orden de archivo, un subproceso de evento `OnCancel` (que contiene `Refund`),
`Pack`, `Close`, un inicio, una compuerta, un subproceso `Prepare` (que contiene `Clean` e `Inspect`,
con un flujo de `Inspect` a `Clean`) y su evento de borde `Late`, luego `Escalate`, `Alone1` y
`Alone2`; y los flujos inicio → compuerta, compuerta → `Prepare`, compuerta → `Pack`, `Prepare` →
`Close`, `Pack` → `Close`, `Close` → compuerta, `Late` → `Escalate`, `Alone1` ⇄ `Alone2`, el orden es
`Prepare`, `Inspect`, `Clean`, `Pack`, `Close`, `Escalate`, `OnCancel`, `Refund`, `Alone1`, `Alone2`
(un prototipo de estos pasos, **(ejecutado)**).

No es el orden del documento de proceso, que describe un solo proceso simulado con sus subprocesos
aplanados. Los dos coinciden en los procesos que no los tienen.

Una actividad de llamada muestra el proceso al que se resuelve, con la regla de `processTree`; una que
no se resuelve a nada muestra el texto de su `calledElement`.

### 4.4 Orden de las demás columnas

Por nombre, luego id y luego `type` (`role`, `unit`; en entradas y salidas `document`, `product`, `data-entity`; y después cualquier otro por su texto), y una sin
resolver por su id, con la comparación que usa `processCard`. Los elementos de una entrada siguen el
orden del archivo. Las filas de columnas distintas **no están relacionadas**: el primer proveedor no
aporta la primera entrada. Las vistas y la documentación de la hoja lo dicen.

### 4.5 Qué dice la tabla de sí misma

`dataObjects` (cuántos están dibujados y no listados), `outside` (referencias de proveedor, cliente,
entrada y salida del archivo en un elemento que no pertenece a ningún proceso: la colaboración, un
flujo de mensaje, un pool sin proceso; más los proveedores y clientes en un elemento que no es ni un
proceso ni su pool; productos y entidades de datos ([RM-08](PRODUCTS_AND_DATA.md) § 5.4) con la regla de las entradas y salidas; cada elemento cuenta una vez, repetidos incluidos, y uno con `ref` vacío no
cuenta) y, en un proyecto de versión 1 o 2, que los ids no se buscaron (`checked: false`). Un modelo
que no se puede leer no tiene tabla y da el motivo; nunca es una tabla vacía.

### 4.6 Un ejemplo

El hotel de Insights (`packages/engine/test/project/fixtures/insights-hotel.ts`) con cinco objetos más:
las unidades `Travel agency` (externa), `Booking desk` (bajo ella) y `Guests` (externa), la unidad
`constructor` «Night cleaning» (`"external": "yes"`) y el rol `Guest` (unidad `Guests`). Check-in tiene
los proveedores Booking desk, Guest, `unit-h0gh0st0000x` y uno escrito a mano
`type="person" ref="person-ben-carter"`, y los clientes Guest y Reception desk. Con las reglas de
arriba (un prototipo sobre el motor compilado, **(ejecutado)**):

| Proveedores | Entradas | Proceso | Salidas | Clientes |
| --- | --- | --- | --- | --- |
| Booking desk (externa, por Travel agency) | Registration card | Greet guest | Registration card | Guest (externo, por Guests) |
| Guest (externo, por Guests) | | Verify booking | | Reception desk |
| [person-ben-carter] | | Take payment | | |
| [unit-h0gh0st0000x] | | Bill the stay → Billing | | |

El tercer proveedor es de un tipo desconocido: sigue sin resolver, tenga o no una persona ese id. En
una exportación sin personas se lee como dice § 8.

### 4.7 Exportación

- **XLSX**, tres hojas. `sipoc`: `process`, `supplier`, `input`, `task`, `output`, `customer`; por
  cada tabla, tantas filas como su columna más larga, al menos una, con `process` (el nombre del
  `bpmn:process`, o su id cuando no tiene) en todas las filas. `entries`: una fila por entrada, con
  las columnas de abajo. `summary`: qué dice la tabla de sí misma, más abajo. Las hojas van en este
  orden.
- **CSV**: la tabla `entries`, escrita con `toCsv` como las demás exportaciones.

| Columna de `entries` | Valor |
| --- | --- |
| `process` | El slug |
| `bpmnProcess` | El id del `bpmn:process` |
| `column` | `supplier`, `input`, `task`, `output` o `customer` |
| `type` | `role`, `unit`, `document`, `product`, `data-entity`, o el tipo BPMN de una actividad sin su prefijo (`UserTask`); en una entrada de un tipo desconocido, el texto encontrado, o vacío |
| `id` | El id |
| `name` | El nombre; vacío sin resolver o cuando el elemento no tiene |
| `external` | `TRUE` para un rol o unidad que es externo (§ 3.2); si no, vacío |
| `resolved` | `TRUE`, `FALSE`, o `not checked` cuando los ids no se buscaron; vacío en una tarea |
| `elements` | En una entrada o una salida, los ids de los elementos que la nombran, unidos con `; `; vacío en el resto |
| `parent` | En una actividad dentro de un subproceso, el id del subproceso |
| `calls` | En una actividad de llamada, el slug al que llama, o su `calledElement` entre corchetes; vacío cuando no tiene |

Las filas van por tabla, luego en el orden de § 4.2 y luego en el orden de cada columna. En `sipoc`,
una entrada sin resolver, o que no se buscó, es su id entre corchetes y una actividad sin nombre es
su id. Sus celdas no llevan nada más: «externo», el subproceso y el proceso llamado están en
`entries`. El texto que sustituye al id de una persona (§ 8) va sin corchetes, porque no es un id.
Los nombres de hoja, las claves de columna y los tokens no se traducen, y `TRUE` y `FALSE` son texto.
Una celda de más de 32.767 caracteres sigue la regla de § 6.8.

**Lo que la tabla dice de sí misma también se exporta.** La hoja `summary` tiene las columnas `key` y
`value` y las filas `process`, `checked`, `outside`, una `dataObjects <bpmn:process id>` por tabla y,
cuando el modelo no se puede leer, `unreadable` con el motivo en lugar de `outside` y `dataObjects`,
en este orden. `process` es el slug, `checked` es `TRUE` o `FALSE`, los recuentos son números, y las
tablas van en el orden del archivo. En `entries` y en el CSV, un proceso ilegible es una fila con
`process`, `column` = `unreadable` y el motivo en `name`; la hoja `sipoc` no tiene entonces filas. En
un CSV, `outside` y `dataObjects` los da el front end que lo escribe.

## 5. Referencias, objetos que no existen, renombrado seguro y borrado seguro

### 5.1 En el índice de uso

`lilasipoc:supplier` y `lilasipoc:customer` son usos como cualquier otra referencia BPMN (RM-01 § 4),
en orden de archivo entre ellas. La relación lleva el tipo, como una responsabilidad lleva su letra:
**`supplier:role`, `supplier:unit`, `customer:role`, `customer:unit`**, con el tipo como está escrito
(§ 2.1). `readCatalogReferences` da `kind: 'supplier' | 'customer'` con ese `type`; el tipo esperado
de una referencia sale de la referencia, ya no solo de su clase. Una entrada de un tipo desconocido
es una referencia sin resolver y no es uso de ningún objeto, sea cual sea el objeto que tenga ese
tipo y ese id.

«Dónde se usa», la ficha de objeto y el resumen del repositorio los toman del índice sin ninguna regla
propia. Una unidad que solo provee a un proceso deja de ser un objeto sin uso.

### 5.2 Referencias que no se resuelven (#761)

Se conservan como están escritas y se avisan con el `W-REF-SIN-CATALOGO` que ya existe, cuyos
`<relation>` y `<type>` salen de § 5.1. Por ejemplo:
`Process_CheckIn (proceso process-h1chk1n0a2b3): la referencia supplier:unit "unit-h0gh0st0000x" no coincide con ningún objeto unit del catálogo; se conserva tal cual.`
Una entrada de un tipo desconocido tiene el mismo código y su propio texto (§ 7): «no coincide con
ningún objeto person» sería falso cuando esa persona existe. Nada se niega a abrir, simular o
guardar. Si una escritura puede añadir un id sin resolver sigue lo que cada escritor hace hoy con las
demás referencias.

### 5.3 Renombrar

Renombrar un rol o una unidad cambia su `name` y nada más: no se reescribe ningún BPMN y todas las
vistas muestran el nombre nuevo.

### 5.4 Borrar

RM-01 § 3.4 vale sin cambios, y ahora ve estos usos:

- Un objeto en uso se rechaza (`LILA-OBJECT-IN-USE`) con sus usos.
- `replaceWith` un objeto del **mismo tipo** reescribe `ref`. Uno que repetiría una entrada de la
  misma lista en el mismo elemento se quita, como hoy. Una unidad nunca se sustituye por un rol:
  sigue el rechazo de hoy (`replace-type`).
- `removeReferences` quita los elementos.
- `adoptReference` convierte un proveedor o cliente sin resolver en un rol o una unidad, según diga
  su `type`.
- Todas cambian solo `ref`. Una entrada de un tipo desconocido no es uso de ningún objeto: sustituir,
  quitar y adoptar no la tocan, y ninguna vista ofrece adoptarla. Cuando alguien la adopta con el
  tipo encontrado, un tipo que el catálogo no conoce se rechaza con el `unknown-type` de hoy; con uno
  que sí conoce el objeto se crea, como hoy, y la entrada se queda como estaba, porque no apunta a
  ese objeto. Desaparece cuando alguien escribe esa lista sin ella.

### 5.5 Deshacer

- En el panel del proceso, añadir o quitar un proveedor o un cliente es un paso del deshacer propio del
  lienzo (⌘Z), como lo es un riesgo del proceso.
- Borrar, sustituir o adoptar en el catálogo sigue siendo una operación, que deshace «Deshacer el
  último cambio del catálogo» devolviendo a la vez el BPMN y el catálogo. En el lienzo vivo debe
  restaurar cada elemento con su `type`.
- Poner `external` es un cambio de catálogo como cualquier otro campo.

## 6. El informe de impacto

### 6.1 La pregunta y su sujeto

«Si esto cambia, ¿a qué llega?» El sujeto es un objeto de cualquier tipo conocido salvo `person` y
`position` (ningún proceso, mapa ni otro objeto depende de ellos por las relaciones de § 6.2), o un
proceso, por su id o, en un proyecto de versión 1 o 2, su slug. La CLI y el servidor MCP aceptan el
slug también en la versión 3, y le dan al motor el id. Otro tipo, y un id que nada de ese tipo tiene,
se rechaza (`LILA-CATALOG`, motivo `no-reference`), como hace `objectCard`.

### 6.2 Qué se sigue, y en qué dirección

Siempre desde **lo referenciado hacia quien lo referencia**. Nunca al revés: un cambio en un control
no llega al documento que usa como evidencia.

| Desde | Hacia | Por | Sigue desde ahí |
| --- | --- | --- | --- |
| unidad | las unidades bajo ella | `unit.parentRef` | sí |
| unidad | sus roles | `role.unitRef` | sí |
| unidad, rol | puestos | `position.unitRef`, `position.roleRefs` | no |
| rol | aquello de lo que es dueño | `ownerRef` de system, document, risk, control, kpi, product, data entity | no |
| documento | los controles de los que es evidencia | `control.evidenceRefs` | sí |
| control | los riesgos que trata | `risk.controlRefs` | sí |
| escala de riesgo | los riesgos evaluados con ella | `risk.scaleRef` | sí |
| sistema | los sistemas que dependen de él | `system.dependsOnRefs` ([RM-07](MAP_KINDS.md) § 11.3) | sí |
| producto | los productos que lo contienen | `product.componentRefs` ([RM-08](PRODUCTS_AND_DATA.md) § 10) | sí |
| entidad de datos | las entidades que se relacionan con ella | `data-entity.relatesTo` ([RM-08](PRODUCTS_AND_DATA.md) § 10) | no |
| objeto | los nodos de mapa que lo muestran | `target.object`, como los resuelve `mapIndex` | no |
| objeto | los elementos que lo nombran | toda referencia BPMN, incluidas `supplier` y `customer` | sí |
| elemento | su proceso | — | sí |
| proceso | los procesos que lo llaman | actividades de llamada, como las resuelve `processTree` | sí |
| proceso | los nodos de mapa que lo muestran | `target.process`, como los resuelve `mapIndex` | no |

- **La propiedad se lista y no se sigue.** Cambiar el rol dueño de un sistema cambia quién responde por
  el sistema, no las tareas que lo usan. El sistema tiene su propio informe.
- Nunca se llega a personas: solo `person.positionRefs` lleva a ellas, y los puestos detienen el
  recorrido.
- No se siguen: los mapas que muestran otro mapa, la unidad superior, la tarea siguiente del flujo ni
  `role.poolLinks`, que muestra la ficha de objeto del rol.
- Un elemento es un lugar como lo da `placeOf`: un pool con proceso es su proceso.

### 6.3 Directo e indirecto

Cada cosa tiene una **distancia**: los mínimos pasos de § 6.2 desde el sujeto. El paso de un elemento a
su proceso cuesta 0; todos los demás cuestan 1. **Directo es distancia 1. Indirecto es 2 o más.**

| Sujeto | Directo | Indirecto |
| --- | --- | --- |
| rol | Elementos y procesos donde tiene una responsabilidad, provee o recibe; puestos; aquello de lo que es dueño | Quienes llaman a esos procesos; mapas |
| unidad | Unidades justo bajo ella, sus roles y puestos; procesos a los que provee o de los que recibe | Elementos de sus roles y de las unidades bajo ella; aquello de lo que sus roles son dueños; quienes llaman; mapas |
| sistema | Elementos que lo nombran y sus procesos; sistemas que dependen de él; mapas que lo muestran | Los elementos, dependientes y mapas de esos sistemas; quienes llaman; mapas |
| producto | Elementos que lo producen o lo usan y sus procesos; productos que lo contienen; mapas que lo muestran | Los elementos, contenedores y mapas de esos productos; quienes llaman; mapas |
| entidad de datos | Elementos que la producen o la usan y sus procesos; entidades que se relacionan con ella; mapas que la muestran | Quienes llaman; mapas |
| kpi | Elementos que lo nombran y sus procesos | Quienes llaman; mapas |
| documento | Elementos que lo nombran y sus procesos; controles de los que es evidencia; mapas que lo muestran | Los elementos y riesgos de esos controles; los elementos de esos riesgos; quienes llaman; mapas |
| control | Elementos donde se ejecuta; los riesgos que trata | Los elementos de esos riesgos; quienes llaman; mapas |
| riesgo | Elementos que lo nombran y sus procesos | Quienes llaman; mapas |
| escala de riesgo | Los riesgos evaluados con ella | Los elementos de esos riesgos; quienes llaman; mapas |
| proceso | Procesos que lo llaman; mapas que lo muestran | Quienes llaman a esos procesos; sus mapas |

### 6.4 Qué contiene el informe

Cada cosa aparece **una vez**, con su distancia y todo lo que lleva a ella, así que ningún camino se
pierde y el informe se queda en el tamaño del repositorio por muchos caminos que haya. «Lleva a ella»
significa un paso de § 6.2 desde el sujeto o desde otra cosa del informe de la que el recorrido sigue:
un control listado solo porque el rol es su dueño no lleva a ninguna parte, y ninguna fila lo nombra en
`through`.

| Lista | Cada fila | Orden |
| --- | --- | --- |
| `objects` | `type`, `id`, `name`, `distance`, `through`: los objetos que llevan a él, cada uno con el campo de este que lo nombra | distancia, luego nombre, luego id, luego tipo |
| `elements` | proceso, id y nombre del elemento, si es el proceso entero, `distance`, `through`: los objetos que llevan a él, cada uno con sus relaciones | proceso en orden de proyecto, luego orden de archivo |
| `processes` | id, slug, nombre, `distance`, `calls`: sus actividades de llamada que llaman al sujeto o a un proceso listado, cada una con su destino | distancia, luego orden de proyecto |
| `maps` | id y nombre del mapa, id y nombre del nodo, el proceso o el objeto que muestra, `distance` | nombre del mapa, id del mapa, luego el nodo en orden de archivo |

- El sujeto nunca es una fila de su propio informe. Una fila de elemento de todo el proceso no
  sustituye a la fila de su proceso.
- `through` lista los objetos en el orden de `objects`, el sujeto primero, y las relaciones en orden de
  archivo, cada una una vez. `calls` sigue el orden de archivo.
- Un proceso y sus pools son una sola fila de `elements`, con las relaciones de todos ellos, en la
  posición del proceso en el archivo.
- `objects` nunca contiene lo que un elemento listado además use. Está vacío para un proceso.
- La comparación de nombres e ids es la de `processCard` en `objects` y la de `mapIndex` en los mapas.

Un **árbol** es un dibujo de estas filas: sujeto → objetos → elementos agrupados por proceso → quienes
llaman. Una cosa con varias entradas se dibuja bajo la más cercana, la primera según el orden de
arriba, y dice cuántas otras tiene. Ninguna segunda función lo calcula.

### 6.5 Ciclos, mostrados cortados

Las llamadas pueden formar un bucle, y también `parentRef` en un archivo editado a mano. El recorrido
visita cada cosa una vez, así que termina. El informe tiene una lista `cycles` con cada paso seguido
cuyos dos extremos están en el mismo bucle, incluidos un proceso que se llama a sí mismo y una unidad
que es su propia superior: en las llamadas, el proceso que llama, el elemento y el proceso llamado; en
las unidades, la unidad y su superior. Las vistas dibujan ese paso cortado, con el nombre de aquello a
lo que vuelve. El orden es el de proyecto y de archivo en las llamadas, y luego el de catálogo en las
unidades. Los pasos entre sistemas de un mismo bucle van después de las unidades
([RM-07](MAP_KINDS.md) § 11.3), y los pasos entre productos después de los sistemas ([RM-08](PRODUCTS_AND_DATA.md) § 10).

### 6.6 Límites, dichos y nunca silenciosos

- `processesRead`: cuántos procesos tienen un modelo que se leyó, así que los de `unreadable` no
  están en la cuenta. `unreadable`: los procesos cuyo modelo no se puede leer, con el motivo. El
  sujeto puede usarse ahí, así que un informe que tenga alguno es **parcial**, y lo dice antes de sus
  listas. Sus llamadas sí cuentan: leerlas no necesita el modelo entero.
- `unresolvedCalls`: cuántas actividades de llamada del repositorio no se resuelven a ningún proceso.
  Detrás de una puede esconderse alguien que llama. `ambiguous` en una llamada cuyo destino es uno de
  varios con ese id.
- `ambiguousCalls`: cuántas llamadas marcadas `ambiguous` podrían haberse resuelto también al sujeto
  o a un proceso listado distinto de su destino. Cada llamada cuenta una vez, también cuando su
  destino está en el informe. Los procesos a los que una llamada podría resolverse son los que
  `processTree` encuentra hoy, incluida la parte local de `calledElement`. Se queda con uno, así que
  sin esto el informe de otro diría que nadie lo llama.
- Cuando no se llega a nada, el informe dice «No se encontró nada en N procesos», nunca solo una lista
  vacía.
- El motor no corta. Un front end que muestra o devuelve parte de una lista da su total. El servidor
  MCP pagina cada lista como hace hoy `get_repository_summary`: `total`, una página de filas, y
  `section` con `offset` para la siguiente.

### 6.7 Qué no duplica

| | Responde | Alcanza |
| --- | --- | --- |
| Índice de uso (RM-01 § 4) | Qué referencias nombran este objeto | Un paso, solo ids |
| Ficha de objeto (`objectCard`) | Qué es este objeto y dónde se usa | Un paso, con nombres, titulares y evaluaciones |
| Informe de impacto | A qué llega un cambio | Todos los pasos de § 6.2 |

Se construye sobre `usageOfReadable`, `processTree` y `mapIndex`, cada una llamada una vez. Sus
elementos directos son los `processUses` de la ficha de objeto, salvo que un pool cuenta como su
proceso.

### 6.8 Exportación

Una sola tabla, en CSV y en la hoja `impact` del libro. Las filas son `objects`, `elements`,
`processes` y `maps`, en ese orden, cada una en su propio orden.

| Columna | Objeto | Elemento | Proceso | Mapa |
| --- | --- | --- | --- | --- |
| `kind` | `object` | `element` | `process` | `map` |
| `reach` | `direct` o `indirect` | igual | igual | igual |
| `distance` | número | número | número | número |
| `type` | tipo de catálogo | `process` para el proceso entero; si no, `element` | `process` | `map` |
| `id` | id | id del elemento | id del proceso, o su slug si no tiene | id del mapa |
| `name` | nombre | nombre del elemento | nombre | nombre del mapa |
| `process` | vacío | slug | slug | slug del proceso que muestra; vacío en un objeto |
| `node` | vacío | vacío | vacío | id del nodo |
| `through` | `<type>/<id> <field>`, uno por campo, unidos con `; ` | `<type>/<id> <relation>`, uno por relación, unidos con `; ` | `<element> → <slug>` unidos con `; ` | vacío; `<type>/<id>` del objeto que muestra |

Detrás de los mapas, una fila por proceso ilegible: `kind` = `unreadable`, `type` = `process`, `id`,
`name` y `process` como en una fila de proceso, el motivo en `through`, y `reach`, `distance` y
`node` vacíos. Así, un CSV de un informe parcial dice que lo es.

El libro añade tres hojas, en este orden detrás de `impact`:

- `summary` tiene las columnas `key` y `value` y estas filas, en este orden: `subjectType`,
  `subjectId`, `subjectName`, `objects direct`, `objects indirect`, `elements direct`,
  `elements indirect`, `processes direct`, `processes indirect`, `maps direct`, `maps indirect`,
  `processesRead`, `partial` (`TRUE` cuando hay algún proceso ilegible, si no `FALSE`), `unreadable`
  (cuántos), `unresolvedCalls`, `ambiguousCalls`. Los totales cuentan filas, así que `maps` cuenta
  nodos; los recuentos son números.
- `cycles` tiene las columnas `kind` (`call`, `unit`, `system` o `product`), `from`, `element` y `to`: slugs y el id del
  elemento para una llamada, ids de objeto y `element` vacío para el resto, en el orden de § 6.5.
- `unreadable` tiene las columnas `process` (el slug), `id`, `name` y `reason`; `id` está vacío
  cuando el proceso no tiene.

Los procesos ilegibles van en orden de proyecto, aquí y en `impact`. `cycles` y `unreadable` están
solo cuando tienen filas. Los nombres de hoja, las claves de columna y los tokens no se traducen, y
`TRUE` y `FALSE` son texto. El CSV se escribe con `toCsv`. Una celda de más de 32.767 caracteres
sigue la regla de `elementTableWorkbook`: su fila se deja fuera y se informa, en todas las hojas y en
el CSV. El motivo de un proceso ilegible, en cambio, se corta a esa longitud, así que su fila nunca
falta.

### 6.9 Ejemplos

En el hotel de § 4.6 con los dos mapas de `maps-hotel.ts` (un prototipo sobre el motor compilado,
**(ejecutado)**):

- **Property system**: los elementos `Task_Verify` y `Task_Payment` de Check-in (directo); el proceso
  Check-in (directo); el nodo de Check-in en el mapa Hotel (indirecto).
- **Travel agency**: la unidad Booking desk (directo); el proceso Check-in, al que provee Booking desk
  (indirecto, 2); su nodo de mapa (3).
- **Night audit report**: el control Daily booking reconciliation (directo) y el riesgo Overbooking
  (2); Check-in entero por el control (2) y `Task_Verify` por el riesgo (3).
- **Proceso Archive**: lo llama Billing (directo); Check-in y Check-out llaman a Billing (2); el nodo
  de mapa del propio Archive (directo), los dos de Billing (2), los de Check-in y Check-out (3).
- **Unidad `constructor`**: no se encontró nada en 4 procesos.

## 7. Diagnósticos

Ningún código existente cambia de significado.

| Caso | Código | Texto (EN) | Texto (ES) |
| --- | --- | --- | --- |
| Proveedor o cliente que no coincide con ningún objeto | `W-REF-SIN-CATALOGO` | El de hoy (§ 5.2) | El de hoy |
| Proveedor o cliente de un tipo desconocido (§ 2.1) | `W-REF-SIN-CATALOGO` | `<element> (process <id>): the type of the <relation> reference "<ref>" is neither role nor unit, so it points at no object; it is kept as it is.` | `<element> (proceso <id>): el tipo de la referencia <relation> "<ref>" no es ni role ni unit, así que no apunta a ningún objeto; se conserva tal cual.` |
| `external` ni `true` ni `false` | `W-UNIDAD-EXTERNA` (nuevo; solo lint) | `unit/<id>: "external" is not true or false; it counts as not marked and is kept as it is.` | `unit/<id>: "external" no es true ni false; cuenta como no marcada y se conserva tal cual.` |
| Escribir un proveedor o cliente en un elemento que no es un proceso ni un pool con uno | el rechazo de la operación de anotar, motivo `not-a-process` | `<element>: suppliers and customers go on a process, or on a pool that has one.` | `<element>: los proveedores y clientes van en un proceso, o en un pool que tenga uno.` |
| Escribir con un `type` que no es `role` ni `unit`, sin arrastrarlo (§ 2.4) | el mismo, motivo `party-type` | `a supplier or customer is a role or a unit, not "<type>".` | `un proveedor o cliente es un rol o una unidad, no "<type>".` |
| Escribir con un `ref` vacío | el mismo, motivo `empty-ref` | El de hoy | El de hoy |
| Escribir en un archivo que usa el prefijo `lila` o `lilasipoc` para otro namespace (§ 2.2) | el rechazo de la escritura, motivo `prefix-in-use` | `this file uses the prefix "<prefix>" for <iri>, so it cannot be written.` | `este archivo usa el prefijo "<prefix>" para <iri>, así que no se puede escribir.` |
| Poner en `external` algo que no es `true`, `false` ni `null` | `LILA-CATALOG`, motivo `invalid` | La forma de hoy para un campo booleano | La de hoy |
| Informe de impacto de una persona, un puesto o un objeto desconocido | `LILA-CATALOG`, motivo `no-reference` | El de hoy | El de hoy |

`W-UNIDAD-EXTERNA` es `{ code, object, field: "external", message }`, con los avisos de su objeto y
detrás de los de sus referencias.

## 8. Personas, ids válidos y privacidad

- **Personas.** Un proveedor o un cliente es un rol o una unidad, nunca una persona, y ningún
  selector ofrece una. Un id escrito a mano puede ser aun así el de una persona. Toda salida de las
  que se listan abajo sigue la regla de #993 y su única función: salvo que se pidan las personas, un
  id que no se resuelve al tipo esperado, y que tiene una persona o que empieza por `person-`, se
  sustituye por «una persona (nombre omitido)». La fila se queda y cuenta. En pantalla se muestra
  como está escrito.
- **Una entrada de un tipo desconocido tampoco se resuelve nunca para esa regla.** La regla imprime
  un id cuando un objeto del tipo dado lo tiene, así que `type="person"` con el id de una persona que
  existe se imprimiría **(leído)**. Preguntarle sin tipo no es la solución: esa es otra rama, que
  solo oculta los ids de personas que existen, y un id `person-…` que nadie tiene se imprimiría
  **(leído)**. Para una entrada de un tipo desconocido la regla es: se oculta cuando una persona
  tiene el id o este empieza por `person-`, lo tenga quien lo tenga además.
- **Dónde se aplica**: las exportaciones SIPOC y sus salidas de CLI y MCP, el resumen del
  repositorio, y las fichas de objeto y de proceso, que no listan ningún proveedor ni cliente sin
  resolver y mantienen la regla de hoy para lo demás. El lint (`lila validate` y su herramienta MCP)
  no está entre ellas, ni ninguna otra salida que ya exista: citan el id como está escrito, como con
  toda referencia. El lint es para quien corrige el archivo.
- **El informe de impacto no tiene esa opción**: todos los ids que imprime son de cosas que se
  resolvieron, salvo dentro del motivo de un proceso ilegible, que cita ids y texto suelto del
  archivo como las fichas de hoy. Nunca llega a una persona. El nombre de un puesto no es el de una
  persona.
- **Ids con nombre de miembro de objeto** (#762). `constructor` es un id de objeto válido: una unidad
  con él provee, recibe y se informa como cualquier otra. `toString` y `__proto__` están fuera de la
  gramática de los ids de objeto, así que un `ref` con uno nunca se resuelve; se conserva y se muestra.
  Toda búsqueda por un id leído de un archivo pasa por un `Map` o por una comprobación de propiedad
  propia.
- **Un elemento con un id así.** Desde #956 (`5b6914be`), `constructor` y `toString` se leen como
  cualquier otro id de elemento, y solo `__proto__` sigue haciendo ilegible su proceso **(ejecutado en
  `e8de79ea`)**. Entonces la tabla SIPOC da el motivo y el informe de impacto lista el proceso en
  `unreadable`; ninguno puede mostrarlo como un proceso sin tareas.
- Un id se compara tal cual: las mayúsculas importan y no se recorta nada, como en todas las
  referencias hoy.

## 9. Superficie del motor (boceto)

Un boceto: nombres y formas contra los que los issues enuncian su aceptación, no código que exista.
Funciones puras en `packages/engine/src/project/` y `src/bpmn/`, sin `node:*` y sin reloj.

```ts
/** Written: `role` or `unit`. Read: the text found, '' without one (§ 2.1). */
interface Party { readonly type: string; readonly ref: string }
interface Annotations { /* as today, plus */ suppliers?: readonly Party[]; customers?: readonly Party[] }
type CatalogReference = /* as today, or */ { elementId: string; kind: 'supplier' | 'customer'; type: string; ref: string };
function expectedTypeOf(reference: Pick<CatalogReference, 'kind' | 'type'>): string | undefined; // undefined: an unknown type

/** unit id → the nearest marked unit, itself included. A unit that is not external has no entry. */
function externalUnits(catalog: readonly CatalogObject[]): ReadonlyMap<string, string>;

interface SipocParty { type: string; id: string; name?: string; resolved: boolean; external?: string }
interface SipocDocument { type?: string; /* RM-08 § 5.4: only when it is not a document */ id: string; name?: string; resolved: boolean; uses: { element: string; elementName: string; processLevel: boolean }[] }
interface SipocTask { element: string; name: string; type: string; parent?: string; calls?: { slug: string; name: string } | { calledElement: string } }
interface SipocTable { bpmnProcess: string; name: string; suppliers: SipocParty[]; inputs: SipocDocument[];
  tasks: SipocTask[]; outputs: SipocDocument[]; customers: SipocParty[]; dataObjects: number }
type ProcessSipoc = { id?: string; slug: string; name: string; checked: boolean } &
  ({ tables: SipocTable[]; outside: number } | { unreadable: string });
function processSipoc(document, processId: string, options?: { locale? }): Promise<ProcessSipoc>;
function processSipocWithoutPersons(sipoc, locale?): ProcessSipoc; // § 8: what the CLI and MCP give unless persons are asked for
function processSipocWorkbook(sipoc, options: { locale?; includePersons? }): { bytes: Uint8Array; report: TableExportReport };
function processSipocCsv(sipoc, options: { locale?; includePersons? }): { text: string; report: TableExportReport };

interface ImpactObject { type: string; id: string; name: string; distance: number; through: { type: string; id: string; fields: string[] }[] }
interface ImpactElement { slug: string; element: string; elementName: string; processLevel: boolean; distance: number;
  through: { type: string; id: string; relations: string[] }[] }
interface ImpactProcess { id?: string; slug: string; name: string; distance: number;
  calls: { element: string; elementName: string; target: string; ambiguous?: true }[] }
interface ImpactMap { map: string; mapName: string; node: string; nodeName: string; process?: string; object?: { type: string; id: string }; distance: number }
type ImpactCycle = { kind: 'call'; from: string; element: string; to: string } | { kind: 'unit' | 'system' | 'product'; from: string; to: string };
interface ImpactReport { subject: { type: string; id: string; name: string };
  objects: ImpactObject[]; elements: ImpactElement[]; processes: ImpactProcess[]; maps: ImpactMap[]; // § 6.4
  cycles: ImpactCycle[]; processesRead: number; unreadable: UnreadableProcess[]; unresolvedCalls: number; ambiguousCalls: number }
function impactReport(document, subject: { type: string; id: string }, options?: { pause?; locale? }): Promise<ImpactReport>;
function impactReportWorkbook(report, options: { locale? }): { bytes: Uint8Array; report: TableExportReport };
function impactReportCsv(report, options: { locale? }): { text: string; report: TableExportReport };
```

| CLI | MCP | |
| --- | --- | --- |
| `lila process annotate <file> <element> --supplier unit=<id> --customer role=<id>`, `--clear-suppliers`, `--clear-customers` | `annotate_element` con `suppliers`, `customers` | § 2 |
| `lila catalog create`/`update … --external`, `--no-external` | `create_catalog_object`, `update_catalog_object` con `external` | § 3 |
| `lila insights sipoc <file> [--process slug] [--json] [--xlsx out] [--csv out] [--persons]` | `get_process_sipoc` | § 4 |
| `lila insights impact <file> --id id [--type type] [--json] [--xlsx out] [--csv out]` | `get_impact_report` | § 6 |

## 10. Compatibilidad al abrir

### 10.1 Qué hace cada compilación

El archivo es el hotel de § 4.6. «Guarda» es el guardado propio del motor; lo que hace el lienzo de la
app está en § 2.2.

| Compilación | `.lila` de versión 3 | `.lila` de versión 1 o `.bpmn` suelto con los elementos de § 2 |
| --- | --- | --- |
| 1.0.0, 1.0.2 | Se niega: «declares version 3» **(ejecutado)**. Nunca escribe. | Abre, analiza sin ningún aviso, conserva el BPMN byte a byte al guardar y todos los elementos cuando se anota una tarea **(ejecutado con el `.lila`)**. |
| 2.0.0-alpha.3 a alpha.7 | Abre. Conserva `external` al guardar y al renombrar la unidad, y los proveedores al anotar una tarea; de las entradas del archivo solo cambia `lila-project.json` al guardar **(ejecutado, alpha.3 y alpha.7)**. | No ejecutado. |
| 2.0.0-alpha.8 | Lo mismo, y guarda byte a byte **(ejecutado)**. | Abre y guarda byte a byte **(ejecutado)**. |

Lo que una alpha anterior, o 1.0.x en un archivo que abre, hace mal:

- Pega un pool sin sus proveedores ni clientes (§ 2.2). Tras un corte se pierden, salvo que se
  deshaga el corte **(ejecutado)**.
- **Borra sin preguntar una unidad que solo provee a un proceso**, porque no ve ese uso. La referencia
  se queda y aparece sin resolver en la primera compilación que la lee **(ejecutado)**.
- Conserva un `external` mal formado cuando se renombra la unidad **(ejecutado)**.
- Ignora la columna `external` de una hoja y lo dice **(ejecutado)**.
- Lista esa unidad como sin uso **(leído)**.

### 10.2 Otras herramientas

Una herramienta que conserva los namespaces desconocidos conserva estos elementos, como hace con
`lila:` (BPMN_EXTENSION § 8). bpmn-js sin ningún descriptor de Lila lo hace **(ejecutado)**. No se
ejecutó ninguna otra herramienta.

### 10.3 Versión

**La versión del repositorio sigue siendo 3**, y ni los elementos ni el campo la fuerzan: RM-01 § 1.4
toma una versión nueva solo cuando un lector anterior corrompería un archivo al editar a su
alrededor, y ninguno lo hace: un pool pegado (§ 10.1) o un cambio de tipo (§ 2.2) es una edición de ese mismo proceso o elemento. Los
elementos pueden estar en un proyecto de versión 1 o 2, donde los ids no se buscan, como todas las
demás referencias. `external` vive en el catálogo, así que solo en la versión
3. Nada se migra al abrir.

## 11. Salidas idénticas byte a byte

Estas **deben** seguir idénticas, byte a byte:

- Archivos y carpetas de versión 1, 2 y 3 tras abrir y guardar, con o sin los datos nuevos.
- Un `.bpmn` sin los elementos nuevos tras cualquier escritura (anotar, editar, disponer, borrar del
  catálogo): el mismo texto que antes de este contrato, sin `xmlns:lilasipoc`.
- Todos los demás objetos de catálogo, y una unidad que nadie cambió.
- `lila run`, `run_simulation`, las corridas guardadas y toda exportación de resultados. Un modelo da
  el mismo modelo interno con y sin los elementos **(ejecutado)**.
- El documento de proceso (Word, HTML), la tabla de elementos, las exportaciones de RACI y de riesgos,
  la ficha de proceso y su libro, y todas las hojas de catálogo salvo `unit`. Ninguna lista proveedores
  ni clientes, los tenga o no el archivo.
- La ficha de objeto, «dónde se usa» y el resumen de un repositorio sin proveedores ni clientes.

Tres salidas cambian a propósito: la hoja y el CSV de `unit`, por la columna de § 3.4, siempre; el
documento del informe de roles (Word, HTML), por la marca de § 3.3, solo en un rol cuya unidad es
externa; y el manual del repositorio (Word, HTML), por la misma marca, solo donde nombra una unidad
externa.

Las exportaciones de § 4.7 y § 6.8 son los mismos bytes en cada ejecución, máquina y zona horaria: sin
reloj, sin rutas, sin números que dependan del idioma y sin nada del entorno. `locale` cambia solo los
mensajes.

## 12. Límites de coste

- La tabla SIPOC lee un modelo. Su orden visita cada nodo y cada flujo de secuencia una vez, y debe
  buscar los flujos por origen, no recorrerlos en cada nodo.
- El informe de impacto es lineal en referencias, llamadas y nodos de mapa. No debe usar
  `usedIn.paths` de `processTree`, que se corta en 100.
- Los dos deben ceder entre procesos con la opción `pause` que ya existe cuando los dibuja una página.
- Los issues fijan los tiempos sobre `synthetic-org-l`; este contrato no fija ninguno.

## 13. Fuera de alcance

- Atar una entrada a un proveedor o una salida a un cliente (§ 2.5); cantidades, requisitos o medidas
  de una entrada.
- Proveedores y clientes en el documento de proceso, en la tabla de elementos y en el editor de tablas.
- Sugerir proveedores a partir de pools de caja negra, flujos de mensaje o `poolLinks`.
- Un SIPOC de todo el repositorio, o de un proceso con los que llama expandidos.
- Ishikawa, un modelador gráfico de dependencias, un grafo visual, simular un cambio, consultas
  guardadas.
- El impacto de una persona o un puesto; las mediciones de KPI (RM-05), los adjuntos (RM-04) y
  `poolLinks` en el informe de impacto.
- Los mapas que muestran otros mapas en el informe de impacto.
- Varios usuarios, cuentas, permisos, portal, servidor, comentarios y flujo de liberación.

## 14. Evidencia de ADONIS

Páginas del manual de usuario de ADONIS 19.1 abiertas el 2026-12-22. No se observó nada en un ADONIS en
marcha.

| Tema | Qué dice la página | Página | Qué hace Lila |
| --- | --- | --- | --- |
| SIPOC | Un widget del panel de un diagrama de proceso de negocio, con cinco columnas. **Documentado.** | [igh-000000](https://docs.boc-group.com/adonis/en/docs/19.1/user_manual/igh-000000/) | § 4 |
| Proveedor y cliente | Socios externos, unidades organizativas y roles listados como proveedores o clientes del proceso en el diagrama. **Documentado.** | la misma | Roles y unidades; un socio externo es una unidad marcada `external` |
| Entrada y salida | Documentos listados como entrada o salida del diagrama, o como entrada o salida de datos de sus objetos. **Documentado.** | la misma | `lila:input`/`lila:output` en el proceso o sus elementos; sin objetos de datos |
| Proceso | Todas las tareas del diagrama. **Documentado.** Su orden: **no está en la página.** | la misma | § 4.3 |
| Interno o externo | Los proveedores y clientes pueden ser lo uno o lo otro. **Documentado.** | la misma | `external`, en la unidad |
| Qué proveedor da qué entrada | **No está en las páginas leídas.** | la misma | Fuera (§ 13) |
| Dependencias | El modelador de dependencias muestra las referencias entrantes y salientes de un objeto como un árbol por tipo, un paso cada vez, y construye un modelo. **Documentado.** | [dep-000000](https://docs.boc-group.com/adonis/en/docs/19.1/user_manual/dep-000000/) | Una lista calculada de todos los pasos, en una dirección; sin modelo |
| Directo e indirecto, ciclos, límites | **No está en las páginas leídas.** | la misma | § 6, propio de Lila |
| Uso en modelos | Una tabla de los modelos que contienen un objeto. **Documentado.** | [igh-000000](https://docs.boc-group.com/adonis/en/docs/19.1/user_manual/igh-000000/) | «Dónde se usa» y la ficha de objeto, ya construidas |

## 15. Promesas que el código actual no puede cumplir

Ningún canal IPC, almacenamiento ni dependencia nuevos. Lo que no existe:

| Hace falta | Hoy | Tamaño |
| --- | --- | --- |
| Un segundo descriptor, registrado en todos los sitios donde está el primero | `BpmnModdle({ lila })` en diez sitios del motor y `moddleExtensions: { lila }` en tres de la app web, cada uno por su cuenta; una constante compartida debe sustituirlos, o un escritor sin ella trata los elementos como ajenos | S |
| Una referencia cuyo tipo esperado no lo fija su clase | `expectedTypeOf(kind)`, que usan el índice, el lint, borrar, adoptar, las fichas, las tablas y el documento | S |
| Proveedores y clientes fuera de las salidas que salen de `REF_KINDS` | La tabla de elementos y sus CSV y XLSX hacen dos columnas por entrada de esa lista; las clases nuevas no deben entrar en ella | S |
| El lienzo vivo tras un borrado del catálogo o su deshacer | `RELATION_OF` en `apps/web/src/catalogLive.ts` lista los elementos que conoce, cada uno con solo un `ref`; sin los nuevos, el lienzo conservaría una referencia borrada | S |
| `external`, mal formado y aun así editable | Las unidades no tienen ningún booleano, y los campos booleanos que existen vuelven su objeto de solo lectura cuando están mal formados | S |
| Actividades en orden de lectura para cualquier proceso de un archivo, con su subproceso | `flowOrder` trabaja sobre el modelo aplanado de un solo proceso simulado | S |
| Un modelo que se lee bien y no se abre para editarlo, con una forma de guardarlo como está (§ 2.2) | La app se salta un modelo por los ids que el lienzo no puede dibujar (#762), lo dice y no ofrece ningún archivo | S |
| Los demás procesos a los que podría resolverse una llamada ambigua (§ 6.6) | `processTree` los encuentra y da solo el destino y `ambiguous` | S |
| El recorrido de § 6.2 | Nada pasa de un paso; `processTree` tiene quienes llaman directamente y hasta 100 caminos | M |

**El primer pool y el último.** Dibujar el primer pool alrededor de un proceso conserva estos
elementos y `lila:riskRef` en el mismo proceso. Borrar el último pool quita su proceso con todo lo
que lleva, incluidos la documentación y `lila:riskRef`, y bpmn-js pone uno nuevo y vacío en su lugar;
deshacer lo restaura todo. Cortar y pegar el único pool pierde los mismos datos, con o sin el segundo
descriptor **(ejecutado en 1.0.0, alpha.8 y `486cf071`)**. La app no se lo dice a la persona: #1030,
un defecto de hoy que este contrato no arregla. El issue del panel web lleva la prueba de regresión.

## 16. Decisiones del dueño pendientes

El contrato está escrito con cada valor recomendado, así que nada bloquea.

1. **Un segundo namespace para los elementos nuevos** (§ 2.2). Recomendado y escrito, porque el mismo
   elemento bajo `lila:` lo pierde, sin decir nada, toda app publicada hasta ahora. La alternativa
   conserva un solo namespace y acepta esa pérdida en los archivos que se abran en 1.0.x o en una alpha
   anterior.
2. **Una unidad bajo una externa es externa** (§ 3.2). Recomendado y escrito. La alternativa es marcar
   cada unidad a mano.
3. **Las entradas no se atan a proveedores, ni las salidas a clientes** (§ 2.5). Recomendado y escrito.
4. **El informe de impacto lista aquello de lo que un rol es dueño y no sigue desde ahí** (§ 6.2).
   Recomendado y escrito. Seguir haría que el informe de cualquier rol dueño de un sistema común fuera
   el repositorio entero.

Las cuatro se pueden cambiar hasta la primera versión publicada que escriba estos archivos; la primera
no se puede cambiar después.

## 17. Cortes de entrega sugeridos (no normativo)

| # | Corte | Toca |
| --- | --- | --- |
| 1 | Los dos elementos: descriptor, lectura, escritura, índice, lint, borrar, adoptar | Motor |
| 2 | `external`: campo, valor derivado, lint, hoja, CLI y MCP del catálogo | Motor, `packages/mcp` |
| 3 | `processSipoc` y sus exportaciones | Motor |
| 4 | `impactReport` y sus exportaciones | Motor |
| 5 | CLI y MCP de las anotaciones, la tabla SIPOC y el informe de impacto | Motor, `packages/mcp` |
| 6 | Proveedores y clientes en el panel del proceso; el lienzo vivo tras un borrado | `PropertiesPanel.tsx`, `catalogLive.ts`, `strings.*` |
| 7 | `external` en el panel de catálogo, el organigrama y la vista RACI | `CatalogPanel.tsx`, `strings.*` |
| 8 | La vista SIPOC | Vista nueva, `strings.*`, `app.css` |
| 9 | La vista de impacto | Vista nueva, `strings.*`, `app.css` |
| 10 | La app y un archivo que usa uno de los prefijos para otro namespace (§ 2.2) | `App.tsx`, `modelerXml.ts`, `strings.*` |

Los cortes 1 a 5 no necesitan trabajo web. 3 depende de 1 y 2; 4 de 1; 5 de todos ellos; 10 de 1; 6 a
10 editan los catálogos de textos y van uno detrás de otro.
