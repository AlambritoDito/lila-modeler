# Productos y datos (RM-08): productos, entidades de datos, quién los produce y los usa, y sus mapas

> Leer en: [English](../PRODUCTS_AND_DATA.md).

**Estado:** propuesto el 2026-12-22 (ADR-041); el contrato de la épica de mapas de productos y de datos
(#917, sesión 15). Nada de este documento está implementado salvo lo que dice «hoy». Se apoya en
[el contrato del repositorio](REPOSITORY_CONTRACT.md) (RM-01), [los tipos de catálogo](CATALOG_TYPES.md)
(RM-03), [SIPOC e impacto](SIPOC_AND_IMPACT.md) (RM-06) y [los tipos de mapa](MAP_KINDS.md) (RM-07), y
añade filas al registro del último. Lo que no menciona queda como esos dicen.

**Debe**, **no debe** y **puede** son normativos. «La app» es la app web y la de escritorio por igual;
«el motor» es `@lila-modeler/engine` (y, a través de él, la CLI y el servidor MCP). «Hoy» significa
`origin/lote/a1-v2` en `a9d25dd4`; «1.0.x» significa 1.0.2. Una afirmación marcada **(ejecutado)** se
comprobó ejecutando la versión que se nombra sobre archivos hechos a mano; **(leído)** significa que se
leyó el código y no se ejecutó.

## 1. Qué añade este contrato

| Qué se añade | Dónde se guarda | § |
| --- | --- | --- |
| Dos tipos de catálogo: **producto** y **entidad de datos** | `catalog/product/<id>.json`, `catalog/data-entity/<id>.json` | 2, 3 |
| De qué está hecho un producto | `componentRefs`, en el producto que contiene | 2 |
| Qué contiene una entidad y con qué se relaciona | `dataFields` y `relatesTo`, en la entidad | 3 |
| Qué procesos y tareas los **producen** o los **usan** | El BPMN, en dos elementos de un espacio de nombres hermano nuevo | 5 |
| **Mapa de productos** y **mapa de datos** | Filas del registro de RM-07 | 8 |

**Ningún directorio, miembro del manifiesto, campo de mapa ni tipo de nodo nuevos, y ninguna versión
nueva**: el repositorio sigue en 3 y el `formatVersion` del mapa en 1.

No es una herramienta de diseño de bases de datos: una entidad dice con palabras qué guarda la
organización sobre algo. Tipos de dato, longitudes, marcas de obligatorio o único, claves, índices, listas
de valores permitidos, herencia y cardinalidad formal se rechazan como campos (§ 20).

## 2. `product`

| Campo | Tipo | Obligatorio | Significado | Validación |
| --- | --- | --- | --- | --- |
| `ownerRef` | id de rol | no | El rol que responde por el producto | Como `risk.ownerRef` (RM-03 § 4.5) |
| `componentRefs` | array de ids de producto | no | Los productos de los que está hecho | Reglas de lista de RM-03 § 4.1; nunca cierra un ciclo (abajo) |

```json
{
  "type": "product",
  "id": "product-h0stay0000a1",
  "name": "Hotel stay",
  "revision": 1,
  "ownerRef": "role-h0pm0000000x",
  "componentRefs": ["product-h0r00m0000b2", "product-h0brkfst00c3"]
}
```

- **Un tipo, no dos.** Un componente *es* un producto: un desayuno se vende solo y es parte de una estancia.
  Con un tipo `component` la misma cosa cambiaría de tipo, y por tanto de id y de archivo, el día en que
  alguien la vendiera. «Componente» es lo que un producto es para otro, no lo que es. Un servicio también
  es un producto.
- **Se guarda en el todo**, el único lugar. «Componente de» se deriva. Así, un cambio en un componente llega a
  los productos que lo contienen, la dirección de RM-06 § 6.2.
- **Un grafo, no un árbol.** Un producto puede ser componente de cualquier número de productos, y estar en la
  lista de un producto y también en la de uno de sus componentes.
- **Sin ciclos.** Se rechaza una escritura que haría que un producto se contuviera a sí mismo, directamente o
  a través de otros (`component-cycle`, § 7). Como con el padre de una unidad, se comprueba cada id
  **añadido**, contra el catálogo como queda tras la operación: un ciclo que ya está en un archivo no impide
  otras ediciones, y quitar un id siempre se permite.
- **Un ciclo que se encuentra en un archivo** (una fusión, una edición a mano) se conserva, se carga, sigue
  editable y tiene un aviso de lint. Ningún lector recorre los componentes sin marcar lo que ya visitó.
- El orden de la lista se conserva y no significa nada. **No hay cantidad**: una lista de materiales queda
  fuera (§ 21, decisión 2).

## 3. `data-entity`

### 3.1 Campos

| Campo | Tipo | Obligatorio | Significado | Validación |
| --- | --- | --- | --- | --- |
| `ownerRef` | id de rol | no | El rol que responde por los datos | Como arriba |
| `dataFields` | array de `{ "name", "description"? }` | no | Qué se sabe de cada una, en orden de lectura | De 1 a 100 entradas (§ 3.2) |
| `relatesTo` | array de `{ "ref", "label"? }` | no | Las entidades con las que se relaciona | De 1 a 100 entradas (§ 3.3) |

```json
{
  "type": "data-entity",
  "id": "data-entity-h0b00k1ng0a1",
  "name": "Booking",
  "revision": 1,
  "dataFields": [
    { "name": "Arrival", "description": "The first night" },
    { "name": "Nights" }
  ],
  "relatesTo": [{ "ref": "data-entity-h0gu3st000b2", "label": "made by" }]
}
```

El token es `data-entity` y no `entity`, que también se usa para una empresa.

### 3.2 `dataFields`: qué contiene la entidad

| Miembro | Tipo | Obligatorio | Límites |
| --- | --- | --- | --- |
| `name` | texto | sí | No vacío tras recortar espacios, como mucho 80 caracteres, una línea |
| `description` | texto | no | No vacío si está, como mucho 240 caracteres, una línea |

- Los caracteres son unidades UTF-16, como en `kpi.unit`. **Una línea** significa ninguno de U+0000–U+001F
  salvo el tabulador, U+007F–U+009F, U+2028 y U+2029.
- **El orden es del autor** y toda vista lo conserva. Un nombre puede repetirse: una reserva puede tener dos
  «Dirección». Nada se refiere a una entrada, así que no tiene id.
- **No es `attributes`.** Los `attributes` del sobre (RM-01 § 2.1) son pares de nombre y *valor* sobre el
  objeto: `Retention: 5 years`. `dataFields` dice qué se registra de cada reserva, y nunca guarda un valor.
  Los nombres son distintos en el archivo, la hoja, la CLI, MCP y la app, donde son «Data fields» / «Campos
  de datos» y «Attributes» / «Atributos». Ningún código copia de uno a otro.

### 3.3 `relatesTo`: relaciones entre entidades

| Miembro | Tipo | Obligatorio | Límites |
| --- | --- | --- | --- |
| `ref` | id de entidad de datos | sí | Quien escribe solo escribe un id de la gramática |
| `label` | texto | no | Las palabras sobre la línea: `made by`. No vacío si está, como mucho 80 caracteres, una línea |

- Se guarda en la entidad donde se escribió, se lee «Booking se relaciona con Guest (made by)» y se muestra
  desde las dos. Escribirla en ambos lados se permite y da dos relaciones, cada una con su etiqueta.
- Una entidad puede relacionarse consigo misma (el jefe de un empleado es un empleado), y varias veces con la
  misma con etiquetas distintas (una dirección de facturación y una de entrega).
- **El mismo `ref` y `label` dos veces** (o dos veces sin etiqueta) se rechaza al escribir
  (`duplicate-reference`); en un archivo cuenta una vez.
- La etiqueta es texto del autor y nada la lee: se puede escribir `1..n`, y no se comprueba.

### 3.4 Entradas: reglas comunes

- **Los miembros que no están en las tablas se conservan**, después de los conocidos. En el formulario, editar
  una entrada conserva los suyos. En cualquier otra escritura, una entrada cuyos miembros conocidos son
  iguales a los de una guardada se escribe como esa, con sus otros miembros, **salvo que se dé con otros miembros
  propios**: entonces se escribe como se da, y una edición de ellos no se pierde. Cada entrada guardada responde
  por una. Las demás se escriben como se dan.
- Una lista se reemplaza entera y una vacía no se escribe, como toda lista de RM-03.

## 4. Una lista como texto

`dataFields` y `relatesTo` se escriben con **una línea por entrada**, `head: rest`, allí donde son texto: la
celda de Excel y de CSV, la celda de la tabla de la app y las opciones de la CLI. `head` es `name` o `ref`, y
`rest` es `description` o `label`:

```text
Arrival: The first night
Nights
```

- **Lectura.** Un texto que, recortado, empieza por `[` es JSON. Cualquier otro se parte en los saltos de
  línea (CR LF, LF o CR), cada línea se recorta y las vacías se descartan. Una línea se corta en su primer
  signo de dos puntos seguido de un espacio o del final de la línea; las dos partes se recortan, y un resto
  vacío es que no hay resto.
- **Escritura.** Las líneas, cuando leerlas de vuelta da el valor guardado: las mismas entradas en el mismo
  orden con los mismos miembros. Si no, el JSON compacto del valor. Así, un nombre como `Address: street`, un
  espacio inicial, un miembro desconocido y un valor que no es una lista no pierden nada.
- **Un primer nombre que empieza por `[`** (`[VIP] flag`) se lee como JSON, y se rechaza con el segundo mensaje
  para `dataFields` o `relatesTo` del § 7, que dice qué escribir. En el formulario cada entrada tiene sus cuadros,
  y una opción de la CLI es una entrada y nunca JSON, así que ahí la regla no existe.
- **Una lista válida siempre cabe en una celda de esta forma**: en los límites del § 3 son 32.299 caracteres,
  y una celda admite 32.767. La forma JSON de una lista cercana a los límites puede no caber; entonces esa
  fila se deja fuera y se informa (RM-03 § 10).

Ejecutado sobre el escritor y el lector de XLSX de hoy con un prototipo de estas reglas: 16 listas (dos
puntos, corchetes, fórmulas, tabuladores, saltos, `__proto__`, la mayor) volvieron iguales, también después de
que LibreOffice abriera y guardara el libro. En CSV, una que empieza por `'=` no, el límite de #743 para toda
columna **(ejecutado)**.

## 5. Referencias desde procesos y tareas

### 5.1 Los elementos

```xml
<bpmn:task id="Task_Verify" name="Verify booking">
  <bpmn:extensionElements>
    <lilaobjects:uses type="data-entity" ref="data-entity-h0b00k1ng0a1" />
    <lilaobjects:makes type="data-entity" ref="data-entity-h0b00k1ng0a1" />
  </bpmn:extensionElements>
</bpmn:task>
```

| Elemento | Qué significa para un producto | Qué significa para una entidad de datos |
| --- | --- | --- |
| `lilaobjects:makes` | Lo produce, o lo entrega | Crea, cambia o borra sus registros |
| `lilaobjects:uses` | Lo necesita, trabaja sobre él o lo pone en otro | Lee sus registros |

| Atributo | Tipo | Obligatorio al escribir | Significado |
| --- | --- | --- | --- |
| `type` | `product` o `data-entity` | sí | El tipo de catálogo de `ref` |
| `ref` | id de catálogo | sí | El objeto |

- **Producir y usar se distinguen** porque la épica pide los procesos «que los producen o los usan». No hay una
  división más fina: crear, cambiar y borrar es una pregunta de base de datos. Un elemento puede tener ambos.
- `type` está por la razón de RM-06 § 2.1, y **la lectura es total** como allí se dice: cualquier otro valor es
  un tipo desconocido, se conserva y nunca se resuelve. Un tercer tipo no necesita otro espacio de nombres.

### 5.2 Un espacio de nombres hermano

`https://lila-modeler.org/schema/bpmn/objects/1`, prefijo `lilaobjects`, descriptor
`lilaobjects.moddle.json`. La regla de RM-06 § 2.2 se cumple, comprobada otra vez con estos elementos. En el
bpmn-js de cada versión con su propio descriptor:

| | 1.0.2 | 2.0.0-alpha.3 | 2.0.0-alpha.8 |
| --- | --- | --- | --- |
| `<lila:uses …>`, `<lila:makes …>`, `<lila:productRef …>`: abrir y guardar, con o sin editar | **Se pierden** (ejecutado) | **Se pierden** (ejecutado) | **Se pierden** (ejecutado) |
| `<lilaobjects:uses …>`, `<lilaobjects:makes …>`: abrir, editar otra tarea, deshacer, guardar | Se conservan (ejecutado) | Se conservan (ejecutado) | Se conservan (ejecutado) |
| Los mismos en una tarea que se copia y se pega | La copia no los tiene, el original los conserva (ejecutado) | Igual (ejecutado) | Igual (ejecutado) |
| Los mismos en una tarea a la que se **cambia el tipo** (de tarea a tarea de usuario, a subproceso) | **Se pierden** de esa tarea (ejecutado) | **Se pierden** (ejecutado) | **Se pierden** (ejecutado) |
| Los mismos en una tarea que se **corta y se pega** | **Se pierden** de esa tarea (ejecutado) | **Se pierden** (ejecutado) | **Se pierden** (ejecutado) |

**Qué se pierde, y qué ve el usuario.** En las tres ediciones bpmn-js hace un elemento nuevo y copia solo los
elementos de extensión para los que tiene descriptor (RM-06 § 2.2). Se van las referencias de *ese* elemento (en la
primera, solo de la copia); las del proceso y las de todos los demás se quedan. Cuando lo que se corta y se pega es
un pool, todo lo que hay en él es un elemento nuevo, incluido su proceso **(ejecutado)**. **La app no dice nada**, ninguna app anterior muestra estas
referencias, y una más nueva no puede saber que estaban. Deshacer el cambio de tipo las devuelve, y también
deshacer a la vez el pegado y el corte. La base de hoy hace lo mismo **(ejecutado)**. Con el descriptor nuevo
registrado las tres ediciones las conservan **(ejecutado)**, así que el descriptor puede registrarse antes de
construir el resto (§ 22).

El escritor del motor conservó ambas formas en las tres **(ejecutado)**: solo el lienzo las pierde. Lo que RM-06
§ 2.2 dice de un archivo que usa un prefijo de Lila para otra cosa vale para `lilaobjects`, con el mismo mensaje.
Si los dos elementos van en `lilasipoc`, lo que solo es posible hasta que una versión publicada lleve ese
descriptor, es § 21, decisión 6.

### 5.3 Dónde, orden y repetidos

- **Donde hoy puede estar `lila:input`**: cualquier elemento que se puede anotar, incluidos el proceso y un
  pool. Una referencia en un pool cuenta para su proceso, como hace `placeOf` hoy.
- **Una escritura** nombra la lista de un elemento, `uses` o `makes`, y reemplaza esa entera. Los elementos
  nuevos van después de `lilasipoc:customer` y antes de `lila:versionTag`: `uses`, luego `makes`, atributos
  `type`, `ref`.
- Como RM-06 § 2.4, para la lista de ese elemento: el orden no significa nada; el mismo `type` y `ref` cuenta
  una vez y nunca se escribe dos; un `ref` vacío es una fila sin rellenar; una entrada que ya estaba se
  escribe como se encontró, con sus atributos de más; una de tipo desconocido se lleva y no se añade.
- `xmlns:lilaobjects` se escribe solo en un archivo que tiene uno de estos elementos.

### 5.4 Documentos, objetos de datos y la tabla SIPOC

- **`lila:input` y `lila:output` siguen siendo lo que son: documentos.** Un formulario es un documento; aquello
  con lo que se rellena es una entidad. Ninguna referencia existente se convierte en otra, y un documento no se
  puede producir ni usar con estos elementos.
- **Los objetos de datos y los almacenes de datos de BPMN no intervienen.** Tienen nombre y ningún id de
  catálogo. Lila no crea una entidad a partir de uno, ni lee «produce» o «usa» de sus asociaciones, ni los
  empareja por nombre (RM-06 § 1, regla 4). La app no ofrece estas referencias en ellos; una escrita allí a
  mano es un uso como cualquier otro.
- **La tabla SIPOC los lista** (RM-06 § 4): lo que un proceso `uses` va en Entradas y lo que `makes` en Salidas,
  entre los documentos. Así, un proceso que produce un producto nunca muestra unas Salidas vacías. No se guarda
  nada para ello.

La tabla está construida (#1006, #1011) y esto solo le añade. Sin `uses` ni `makes` toda salida son los mismos
bytes:

| Salida | Qué se añade |
| --- | --- |
| Una entrada de la tabla | Una por `type` e `id`: un documento y un producto con el mismo id son dos. Un elemento que lo nombra dos veces está una vez. Un `ref` vacío no se lista |
| Orden | RM-06 § 4.4, por nombre, luego id y luego tipo: `document`, `product`, `data-entity` y después cualquier otro por su texto |
| `inputs`, `outputs` en el JSON | `type`, antes de `id`, **solo cuando la entrada no es un documento**: `product`, `data-entity`, o el texto encontrado en uno desconocido, `""` si no lo hay |
| Sin resolver, o sin buscar | Como un documento: `resolved: false` y sin `name`; `[<id>]` en la hoja `sipoc`; `name` vacío en `entries` |
| Hoja `entries` y el CSV | Ninguna columna nueva. `type` lleva el tipo; `external` está vacía |
| `outside` | Los cuenta con la regla de `lila:input` (RM-06 § 4.5) |
| Texto de `lila insights sipoc` | La línea de un documento, con el tipo y un espacio delante, salvo que esté vacío |

## 6. Dónde se usa, renombrar y borrar

- **Índice de usos.** Usos de proceso con las relaciones `uses:product`, `uses:data-entity`, `makes:product` y
  `makes:data-entity`, con el texto encontrado si el tipo es desconocido. Usos de objeto con los campos
  `ownerRef`, `componentRefs` y `relatesTo`, uno por id distinto. Uno sin resolver está en `unresolved`.
- **Renombrar** escribe el archivo del objeto y nada más.
- **Borrar** es RM-03 § 8.4 con los nodos de mapa de RM-07 § 10.3. En el BPMN, RM-06 § 5.4 para un elemento con
  `type`: se reemplaza, se quita y se adopta por tipo, y una entrada de tipo desconocido no se toca.

| Campo | `removeReferences` | `replaceWith` |
| --- | --- | --- |
| `componentRefs` | Una lista de RM-03 § 8.4 | Lo mismo; se descarta cuando el id nuevo es el producto que tiene la lista. Se rechaza entero (`component-cycle`) cuando el producto nuevo contiene a uno que lo tendría |
| `relatesTo` | Se va toda entrada con ese `ref`; una lista que queda vacía se quita | `ref` se reemplaza en su sitio y la etiqueta queda. La entrada se descarta cuando repetiría otra, o cuando el id nuevo es la entidad que tiene la lista |

- Un objeto que se nombra a sí mismo no impide su propio borrado, como una unidad hoy.
- Deshacer es lo de RM-07 § 10.4. El lienzo abierto debe devolver cada elemento con su `type`.

## 7. Validación

**Lectura.** Los dos tipos siguen la columna de «los seis tipos» de RM-03 § 2.6: un campo de tipo erróneo nunca
excluye un objeto. En el orden de las tablas de campos:

| Qué se encuentra en un archivo | Estado | Diagnóstico |
| --- | --- | --- |
| Un `ownerRef` que no es texto; un `componentRefs` que no es una lista de textos; un `dataFields` o un `relatesTo` que no es un array, tiene más de 100 entradas o tiene una entrada que incumple un tipo o un límite del § 3 | **Solo lectura** | Una entrada de `problems`, `<detail> Loaded read-only; kept as is.` |
| Una referencia a nada, a otro tipo o fuera de la gramática de ids | Editable, sin resolver | `W-REF-SIN-CATALOGO` |
| Un id repetido en `componentRefs`; un `ref` y `label` repetidos en `relatesTo` | Editable, cuenta una vez | `W-REF-DUPLICADA` |
| Un producto en un ciclo de componentes | Editable | `W-PRODUCTO-CICLO` |
| Una lista vacía | Editable, igual que ausente | Ninguno |

El `<detail>` de los campos nuevos, en inglés en ambos idiomas, como todos los de `catalogFieldProblems` hoy
**(leído)**: `"componentRefs" must be a list of object ids.`; `"dataFields" must be a list of 1 to 100 {
"name", "description" } entries: one line of text each, at most 80 and 240 characters.`; `"relatesTo" must be a
list of 1 to 100 { "ref", "label" } entries: an id, and one line of text of at most 80 characters.`; y para un
texto del § 4 que empieza por `[` y no es JSON, `"<field>" starts with "[", so it is read as JSON, and it is
not valid JSON: write the list as JSON, or put another entry first.`

**Las escrituras** comprueban los ids que añaden (RM-03 § 8.2), en este orden: `invalid`,
`duplicate-reference`, `no-reference`, `component-cycle`. Rechazos y avisos nuevos, ambos textos normativos:

| Código o motivo | Inglés | Español |
| --- | --- | --- |
| `LILA-CATALOG`, `component-cycle` | `product/<component> is product/<id> or contains it: as its component it would close a loop of components.` | `product/<component> es product/<id> o lo contiene: como componente suyo cerraría un ciclo de componentes.` |
| `W-PRODUCTO-CICLO`, lint, uno por producto que se contiene a sí mismo | `product/<id>: it contains itself, directly or through its components; componentRefs is kept as it is.` | `product/<id>: se contiene a sí mismo, directamente o a través de sus componentes; componentRefs se conserva tal cual.` |
| `W-REF-SIN-CATALOGO`, una referencia de tipo desconocido | `<element> (process <id>): the type of the <relation> reference "<ref>" is neither product nor data-entity, so it points at no object; it is kept as it is.` | `<element> (proceso <id>): el tipo de la referencia <relation> "<ref>" no es ni product ni data-entity, así que no apunta a ningún objeto; se conserva tal cual.` |
| El rechazo de la operación de anotar, motivo `object-type` | `an element makes or uses a product or a data-entity, not "<type>".` | `un elemento produce o usa un product o una data-entity, no "<type>".` |

Un `ref` vacío dado a la anotación se rechaza con el `empty-ref` de hoy. `W-PRODUCTO-CICLO` es
`{ code, object, field: "componentRefs", message }`, después de los avisos de las referencias de su objeto.

## 8. Mapa de productos y mapa de datos

Las filas de RM-07 § 7. Lo que un mapa hace con ellas es de RM-07 y no se repite aquí.

**Tipos de mapa**

| Token | Nombre (inglés / español) | Tipos de objeto que ofrece |
| --- | --- | --- |
| `products` | Product map / Mapa de productos | `product` |
| `data` | Data map / Mapa de datos | `data-entity` |

**Tipos de objeto**

| Tipo | Nombre (inglés / español) |
| --- | --- |
| `product` | Product / Producto |
| `data-entity` | Data entity / Entidad de datos |

**Relaciones**, después de `uses`, en este orden:

| Token | De → a | Fuente | Palabras (de ida; de vuelta) | Línea | Consigo mismo |
| --- | --- | --- | --- | --- | --- |
| `has-component` | `product` → `product` | Campo `componentRefs` | has component; component of / tiene como componente; componente de | Rayas | No |
| `makes` | proceso → `product`, `data-entity` | Índice de usos: `makes:product`, `makes:data-entity` | makes; made by / produce; producido por | Rayas | No |
| `relates-to` | `data-entity` → `data-entity` | Campo `relatesTo`, con una función que da `label` | relates to; related from / se relaciona con; relacionada desde | Rayas | Sí |

**La fila `uses` gana** `product` (`uses:product`) y `data-entity` (`uses:data-entity`). Un documento de salida
sigue siendo «usado» en un mapa: esa fila no cambia para los tipos que tenía.

**Dos números en vez de uno.** Un producto o una entidad es extremo de dos filas que empiezan en un proceso, así
que RM-07 § 4.4 cuenta cada una aparte (su frase cambia con este contrato):

| Dónde | Texto |
| --- | --- |
| Al pie de la caja | `Made by: N · Used by: M` / `Producido por: N · Usado por: M`, las mismas palabras con cualquier número. Cuando no se puede leer algún proceso, a cada número le sigue `+` |
| Panel y alternativa en texto | `Made by N processes`, `Made by 1 process`, `Made by no process`, `Made by at least N processes` / `Lo producen N procesos`, `Lo produce 1 proceso`, `No lo produce ningún proceso`, `Lo producen al menos N procesos`; después la frase de RM-07 para `uses` |
| `mapOutline`, `lila map show`, `get_map` | `madeBy`, antes de `usedBy`, solo en nodos de estos dos tipos: los procesos con un token de la fila `makes` |

**Una caja no lista los campos de datos**: con ellos el mapa se convierte en el diagrama de tablas que esto no
es. Están en el panel del nodo y en la ficha (§ 21, decisión 5).

## 9. Un ejemplo completo

Los objetos de los §§ 2 y 3, sobre el hotel de RM-07 § 8, con una entidad Guest (`Full name`; `E-mail: Where the
invoice goes`), la tarea del § 5.1 en Check-in y `<lilaobjects:makes type="product"
ref="product-h0stay0000a1" />` en su `bpmn:process`. `maps/map-data0000001a.json`:

```json
{
  "formatVersion": 1,
  "id": "map-data0000001a",
  "name": "Front office data",
  "kind": "data",
  "revision": 1,
  "nodes": [
    { "id": "node-ch3ck1n00001", "kind": "process", "x": 0, "y": 6, "width": 160, "height": 60,
      "target": { "process": "process-h1chk1n0a2b3" } },
    { "id": "node-b00k1ng00001", "kind": "object", "x": 260, "y": 0, "width": 180, "height": 72,
      "target": { "type": "data-entity", "object": "data-entity-h0b00k1ng0a1" } },
    { "id": "node-gu3st0000001", "kind": "object", "x": 560, "y": 0, "width": 180, "height": 72,
      "target": { "type": "data-entity", "object": "data-entity-h0gu3st000b2" } }
  ],
  "links": []
}
```

| Salida | Qué dice |
| --- | --- |
| Relaciones del mapa, en orden | Check-in usa Booking; Check-in produce Booking; Booking se relaciona con Guest (made by) |
| Cajas | Booking `Producido por: 1 · Usado por: 1`; Guest `Producido por: 0 · Usado por: 0` |
| SIPOC de Check-in | Entradas: Booking. Salidas: Booking, Hotel stay. Y sus documentos |
| Impacto de Room night | Hotel stay (1); Check-in entero a través de Hotel stay (2); cada nodo de Check-in en un mapa, incluido el de arriba (3) |
| Impacto de Guest | Booking (1), listada y no seguida; su propio nodo en el mapa de arriba (1) |
| Sin usar | Guest no lo está: Booking se relaciona con ella. Una entidad que nadie nombra, sí |

## 10. Resúmenes, fichas e impacto

**Qué ganan las salidas.** `product` y `data-entity` se unen a los tipos con ficha de objeto, después de
`control`.

| Salida | Qué se añade |
| --- | --- |
| Resumen del repositorio | «Sin usar» lista los dos tipos después de `control`; conserva su significado, ningún uso en el índice de usos: un producto que nadie produce, usa ni contiene. Una referencia sin resolver tiene la relación del § 6 (`uses:product`) o el campo. Ninguna hoja ni columna nueva |
| Ficha de proceso, JSON | `uses` y luego `makes`, después de `controls`: `{ type, id, name?, resolved, uses }`, el último como en las otras listas. **Cada una solo cuando tiene una entrada**; ninguna en un modelo que no se puede leer. Una entrada por `type` e `id`, por nombre, id y tipo (`product`, `data-entity`, cualquier otro por su texto). Un `ref` vacío no se lista |
| Ficha de proceso, libro | Una hoja por cada una de las dos listas que esté, abajo, después de `Controls` / `Controles` y antes de `Calls` / `Llamadas` |
| Ficha de objeto, JSON | `labels`, al final, en una fila de `references` o de `objectUses` cuyo campo es `relatesTo`: las etiquetas distintas entre las dos entidades, en el orden del archivo. Ausente cuando no hay ninguna. Los campos de datos están en `object`, que tiene el objeto como está guardado: **ningún miembro nuevo** |
| Ficha de objeto, libro | Una última columna `Labels` / `Etiquetas` en las hojas `References` / `Referencias` y `Used by objects` / `Uso en objetos`, **solo en una hoja donde alguna fila tiene etiquetas**: unidas por `; `, vacía sin ellas. Los campos de datos son la fila `dataFields` de `Object` / `Objeto`, como JSON, igual que toda lista allí |

| Hoja | Filas | Columnas, en orden |
| --- | --- | --- |
| `Uses` / `Usa` | Una por objeto y elemento que lo usa | `Type` / `Tipo`, `Id` / `Id`, `Name` / `Nombre`, `In catalog` / `En el catálogo`, `Element id` / `Id del elemento`, `Element name` / `Nombre del elemento` |
| `Makes` / `Produce` | Una por objeto y elemento que lo produce | Las mismas |

- **Valores.** `Type` es el token, o el texto encontrado en uno desconocido. Una entrada sin resolver tiene el
  nombre vacío y `no` en `In catalog`; `Not checked` / `No revisado` cuando los ids no se buscan. El proceso mismo es
  `the process` / `el proceso`, como en las otras hojas.
- **Texto de la CLI.** `insights process` imprime las dos listas con los mismos encabezados y en el mismo lugar, solo
  cuando están, cada línea como hoy con el tipo y un espacio delante. `insights object` añade ` · ` y las etiquetas,
  unidas por `; `, a una fila que las tiene. `process annotate` imprime `Uses` / `Usa` y `Makes` / `Produce` después
  de los clientes, como `<type>=<id>` unidos por `, `, solo las que la llamada escribe.

**Impacto** (RM-06 § 6; construido, #1008 y #1009). A los elementos que producen o usan un objeto se llega como a
toda referencia del BPMN, con las relaciones del § 6 en `through`. Las exportaciones no ganan hoja ni columna. Además:

| De | A | Por | Sigue desde ahí |
| --- | --- | --- | --- |
| producto | los productos que lo contienen | `product.componentRefs` | sí |
| entidad de datos | las entidades que se relacionan con ella | `data-entity.relatesTo` | no |
| rol | los productos y entidades de los que es dueño | `ownerRef` | no |

Una relación entre entidades se lista y no se sigue, como la propiedad: en un mapa de datos casi todo está
unido, y seguirla haría de cada informe el repositorio entero. `cycles` gana los pasos entre productos de un
mismo ciclo, `kind` = `product`, `from` el producto que contiene, `to` el componente, después de los sistemas
de RM-07 § 11.3. Como con los sistemas, un producto que se lista a sí mismo es un paso.

## 11. Tablas y Excel

Dos hojas, en este orden después de `kpi`, con las reglas de RM-03 § 10:

| Hoja | Columnas del tipo, en orden |
| --- | --- |
| `product` | `ownerRef`, `ownerRef.name`, `componentRefs`, `componentRefs.name` |
| `data-entity` | `ownerRef`, `ownerRef.name`, `dataFields`, `relatesTo`, `relatesTo.name` |

- `dataFields` y `relatesTo` son el texto del § 4 **en una celda**, así que una entidad es una fila, con una
  revisión, y una importación es una actualización por objeto. Una hoja aparte con una fila por campo de datos
  necesitaría una clave para entradas que no la tienen.
- `relatesTo.name` es la compañera: un nombre por entrada, en orden, unidos por `; `. No lleva las etiquetas.
- Una celda de fecha se rechaza (`cell-type`); un número o un booleano es su texto, una línea; un texto que no
  vale para el campo rechaza la fila con `invalid` o `duplicate-reference`.
- En la tabla de la app la celda se edita como texto de varias líneas, como hoy `description`; una entrada que
  las líneas no pueden llevar muestra el JSON.
- **Tabla de elementos** (`elementTable`, su JSON, CSV y XLSX): las columnas `uses`, `uses.name`, `makes`,
  `makes.name`, después de `output.name`, **las cuatro juntas y solo en una tabla donde alguna fila tiene una de
  ellas**; una fila sin ellas tiene las celdas vacías.

| Celda | Resuelto | Sin resolver | Ids sin buscar (versión 1 o 2) |
| --- | --- | --- | --- |
| `uses`, `makes` | `<type>/<id>` | `<type>/<id>`, el tipo como se encontró | `<type>/<id>` |
| `uses.name`, `makes.name` | El nombre | `[<type>/<id>]` | `<type>/<id>` |

Las entradas van en el orden del archivo, cada una una vez, unidas por `; `, con un nombre por cada id. En una fila
del JSON, `uses` y `makes` son `{ ids, names }` como las demás referencias, con esos mismos textos, y solo en una
fila que tiene alguna.

## 12. CLI y MCP

| CLI | MCP | |
| --- | --- | --- |
| `lila catalog create --type product`, `--type data-entity`, y `update` | `create_catalog_object`, `update_catalog_object` | Los tipos |
| `--component-ref <id>` (repetible), `--clear-component-refs` | `componentRefs`: una lista de ids | § 2 |
| `--data-field "<name>: <description>"` (repetible), `--clear-data-fields` | `dataFields`: `[{ name, description? }]` | § 3.2 |
| `--relation "<id>: <label>"` (repetible), `--clear-relations` | `relatesTo`: `[{ ref, label? }]` | § 3.3 |
| `lila process annotate … --uses product=<id> --makes data-entity=<id>`, `--clear-uses`, `--clear-makes` | `annotate_element` con `uses`, `makes`: `[{ type, ref }]` | § 5 |

- Cada opción de una lista es una entrada y todas juntas reemplazan la lista. `--data-field` y `--relation` leen
  una línea del § 4; un salto de línea en una es un error de uso, y un nombre con dos puntos y espacio necesita
  MCP o una hoja.
- `list`, `show`, `usages`, `delete`, `adopt`, `export`, `import` y sus tools aceptan los dos tipos sin nada
  propio. `lila map` y sus tools muestran las filas del § 8; `insights` muestra el § 10.
- Las respuestas de MCP siguen los límites de hoy: 9 MB, y páginas donde hay páginas.

## 13. En la app

- **Panel del catálogo:** los dos tipos entre los demás. Un producto tiene su dueño y sus componentes, con el
  selector de listas. Una entidad tiene su dueño; «Campos de datos», una lista de filas con nombre y
  descripción que se pueden añadir, quitar y mover; y «Relaciones», filas con una entidad y sus palabras, y
  debajo, solo de lectura, las que otras entidades tienen con esta. Bajo Campos de datos, una línea dice que
  describen los datos y no son un lugar para registros reales.
- **Panel de propiedades** de una tarea o un proceso: «Produce» y «Usa», junto a las entradas y salidas, cada
  uno con el selector de los dos tipos. Cada cambio es un paso del deshacer del lienzo.
- **Mapas:** el panel de un producto muestra sus componentes y qué lo contiene; el de una entidad, sus campos de
  datos y relaciones. Editarlos allí cambia el catálogo, como las dependencias de un sistema.

## 14. Compatibilidad al abrir

Un repositorio y un proyecto suelto de versión 1 se ejecutaron en cada versión, con el motor, la CLI, el servidor
MCP (las dos alphas) y el bpmn-js de esa versión. Las apps mismas no se abrieron.

| Qué | 2.0.0-alpha.8 (ejecutado) | 2.0.0-alpha.3 (ejecutado) | 1.0.2 (ejecutado) |
| --- | --- | --- | --- |
| El repositorio | Abre, sin informar ningún problema | Igual | Rechazado, `E-MANIFEST`; el archivo no se toca |
| Los dos tipos, uno con el id `constructor` | Se cargan, se listan y se muestran; **solo lectura**: actualizar, borrar, crear y adoptar se rechazan, en la CLI y en MCP | Igual | — |
| Guardar; archivo → carpeta, carpeta → archivo, carpeta → carpeta | Cada objeto, mapa y modelo byte a byte | Igual | — |
| Guardar sin los bytes leídos (una recarga del navegador) | Los objetos se escriben en forma canónica, no se pierde nada | Igual | — |
| Anotar otra tarea; renombrar o borrar otro proceso | Las referencias y los objetos se conservan | Igual | — |
| Copiar, cortar y pegar una tarea, o cambiar su tipo, en el lienzo | **Esa tarea pierde sus referencias**, § 5.2 | Igual | Igual |
| Quién lo usa | Dice 0 usos: no ve ninguna referencia del BPMN ni de estos objetos | Igual | — |
| Borrar el rol dueño de un producto | **No se rechaza**; `ownerRef` queda, sin resolver en una versión más nueva | Igual | — |
| Exportar a Excel | Deja fuera los dos tipos y dice cuántos | Igual | — |
| Importar una hoja llamada `product` | La ignora y lo dice; no se escribe nada | Igual | — |
| Un mapa de tipo `products` con una caja de objeto | Como dice RM-07 § 16 de cualquier tipo de mapa y de objeto | Como RM-07 § 16 | — |
| Un `.lila` de versión 1 o un `.bpmn` suelto con los elementos del § 5 | Abre; el modelo se guarda byte a byte | Igual | Igual |

- **1.0.2** abre un archivo de versión 1 y lo conserva todo, salvo las referencias de una tarea a la que allí se
  cambia el tipo, o que se corta y se pega (§ 5.2). Los ids no se buscan, como en toda referencia.
- **Una alpha anterior hace dos cosas mal**: deja una referencia sin resolver, que se conserva y se informa, y en
  su lienzo quita las referencias de una tarea a la que se cambia el tipo, o que se corta y se pega (o está en un pool
  al que le pasa), **sin decir nada**.
- **Aun así, las versiones se quedan.** RM-01 § 1.4 toma una nueva solo cuando un lector anterior corrompería un
  archivo al editar *alrededor* de lo que no conoce. Estas son ediciones de ese mismo elemento o del pool en que está, el argumento de
  RM-06 § 10.3; toda edición de otra cosa las conserva. Una versión nueva dejaría a 1.0.2 y a todas las alphas
  fuera del archivo entero.
- **Un archivo escrito a mano en `catalog/product/`** antes de este contrato, un nombre que RM-01 reservó, sigue
  RM-03 § 2.5: nada se reescribe al abrir, y el § 7 decide su estado.

## 15. Qué conserva cada camino de guardado

Los objetos nuevos son archivos del catálogo, las referencias nuevas están en el BPMN y las cajas nuevas en
archivos de mapa, así que RM-01 § 1.4, RM-02 § 9.3 y RM-04 § 9.1 valen como están: archivo, carpeta, las cuatro
direcciones de una copia, recuperación y recarga del navegador. Un objeto que nadie editó conserva sus bytes,
incluidos los de solo lectura.

| Operación | Productos y entidades | Referencias del BPMN |
| --- | --- | --- |
| Renombrar un proceso | — | Se conservan |
| Duplicar un proceso | — | La copia las tiene: es un proceso más que produce o usa |
| Borrar un proceso | Ninguno cambia | Se van con él |
| Copiar, cortar y pegar un elemento, o cambiar su tipo | — | Se conservan, con el descriptor del § 5.2; sin él, § 5.2 |
| Importar un proceso de otro repositorio (RM-01 § 3.5): **planeado, sin corte aquí**; hoy solo se importa un archivo BPMN, cuyas referencias se conservan tal cual | Los que referencia vienen con él. `componentRefs` y `relatesTo` quedan como estaban, salvo el id de un objeto que el usuario importa como nuevo, que se reescribe en ellos; los ids que no vinieron quedan sin resolver | Se conservan, reescritas en el mismo caso |

## 16. Salidas idénticas byte a byte

En un repositorio sin nada de este contrato, todo son los bytes de antes: archivos, carpetas, modelos (sin
`xmlns:lilaobjects`), mapas, índice de usos, lint, fichas, resumen, SIPOC, impacto, tabla de elementos, CLI y
MCP. Las excepciones son el libro de todo el catálogo, que gana las dos hojas con sus encabezados como tiene una
por cada tipo conocido; los textos de ayuda; y las listas de miembros de las tools MCP.

Siempre iguales, con o sin productos y datos: la simulación y sus resultados, el documento del proceso, el
manual del repositorio, el informe de riesgos, el RACI y las demás hojas del catálogo.

## 17. Privacidad y entradas hostiles

- **Personas.** Nada de aquí apunta a una persona, y ningún selector ofrece una. Una referencia escrita a mano
  puede aun así llevar el id de una: en las exportaciones SIPOC, el resumen, las fichas y los mapas sigue RM-06
  § 8 y RM-07 § 19, y un `type` desconocido lo que dice RM-06 § 8. La tabla de elementos imprime los ids como
  están escritos, como hoy.
- **Una entidad describe datos personales y no debe contenerlos.** `dataFields` no tiene lugar para un valor; la
  app lo dice (§ 13). Lo que alguien escribe es suyo, y viaja con cada copia.
- Los nombres de campos de datos, las descripciones y las etiquetas son texto del usuario: se escapan en SVG y
  HTML, y en una hoja con #743.

| Entrada | Regla |
| --- | --- |
| Ids, tipos, nombres o miembros llamados `constructor` o `__proto__` | `Map` y claves propias (#762). Las dos alphas cargan y conservan un producto `constructor` **(ejecutado)** |
| Un ciclo de componentes; una cadena de 20.000 | Se visita una vez, sin recursión (§ 18) |
| Una lista de 101 entradas, o con un texto muy largo | Objeto de solo lectura; el archivo se conserva |
| Un `componentRefs` de miles de ids | Cada id distinto una vez; en un mapa, el límite de RM-07 § 4.5; en una hoja, una celda de más de 32.767 caracteres deja fuera su fila, y se informa |
| Miles de etiquetas entre dos entidades | Como mucho 100 por entidad (§ 3.3); en la línea, las 5 de RM-07 § 4.3 |
| Saltos de línea y caracteres de control en un nombre | No valen (§ 3.2). En una hoja, un salto empieza otra entrada |
| Una celda con JSON muy anidado | La rechaza la comprobación de profundidad que las celdas JSON tienen hoy **(leído)** |
| Trucos de ZIP, mayúsculas en rutas, nombres reservados de Windows | Ninguna clase nueva de nombre de entrada: RM-01 §§ 1.4 y 2.3 |

## 18. Coste

En el mayor repositorio sintético (RM-07 § 20 lo describe) en `06acb213`, con 2.000 productos de 5 componentes y 1.000
entidades de 20 campos de datos y 4 relaciones añadidos. Medianas en una máquina Linux compartida de 4 núcleos,
Node 22:

| Paso | Tiempo (ejecutado) |
| --- | --- |
| Mitad de objetos del índice de usos, hoy; con los 3.000 objetos | 12 ms; 25 ms |
| `usageIndex`, hoy; con 19.900 referencias más en los modelos, leídas y aún no indexadas | 1.217 ms; 1.224 ms |
| Comprobación de ciclos de una escritura: 2.000 productos; una cadena de 20.000 (prototipo) | 1 ms; 12 ms |
| Ciclos de todo el catálogo para el lint: 2.000 productos; un ciclo de 20.000 (prototipo) | 7 ms; 40 ms |
| Texto del § 4 de 1.000 entidades (prototipo) | 9 ms |

Un lote o una importación **no debe** comprobar los ciclos una vez por fila: una vez para todas sus filas, y otra
cada vez que una fila rechazada se deja como estaba, lo que puede cerrar un ciclo. **Objetivo,
no medido:** el formulario de una entidad con 100 campos de datos responde a una tecla en 50 ms.

## 19. Superficie del motor y qué le falta al código

```ts
CATALOG_TYPES: […, 'product', 'data-entity'];
TYPE_FIELDS.product = ['ownerRef', 'componentRefs'];
TYPE_FIELDS['data-entity'] = ['ownerRef', 'dataFields', 'relatesTo'];   // and SETTABLE, FIELD_RULES, CATALOG_TABLE_COLUMNS
interface DataField { readonly name: string; readonly description?: string }
interface EntityRelation { readonly ref: string; readonly label?: string }
interface ObjectReference { readonly type: string; readonly ref: string }     // type as found, '' without one
interface Annotations { /* as RM-06, plus */ uses?: readonly ObjectReference[]; makes?: readonly ObjectReference[] }
type CatalogReference = /* as RM-06, or */ { elementId: string; kind: 'uses' | 'makes'; type: string; ref: string };
function parseEntryLines(text: string, head: string, rest: string): unknown;       // § 4
function formatEntryLines(value: unknown, head: string, rest: string): string;     // § 4
function componentCycles(catalog: readonly CatalogObject[]): ReadonlySet<string>;  // § 2: products that contain themselves
```

| Qué hace falta | Hoy (leído) | Tamaño |
| --- | --- | --- |
| Referencias cuyo tipo está en el elemento | `expectedTypeOf` toma el tipo de la referencia (#1003), para `supplier` y `customer` con `role` y `unit`; `uses` y `makes` necesitan su propio par de tipos | S |
| El descriptor registrado en todas partes | Una constante compartida, `LILA_MODDLE` (#1003) | S |
| Un campo de referencia que guarda más que ids | `REFERENCE_FIELDS` conoce un id o una lista de ids; lo leen el índice, el borrado, las comprobaciones y el lint | M |
| Referencias que no están en `REF_KINDS` | Proveedores y clientes ya van aparte (#1003); los tipos nuevos los siguen. `ELEMENT_TABLE_COLUMNS` es una sola lista fija | S |
| Entradas de más de un tipo en las columnas SIPOC, y en las listas de una ficha | `SipocDocument` (#1006) y `CardEntry` no tienen `type`; `sipoc.ts` busca solo documentos | S |
| Pasos de un ciclo de productos en el informe de impacto | `impact.ts` (#1008) encuentra ciclos de llamadas y de unidades | S |
| Una comprobación de ciclos sobre un grafo | `parentCycleProblem` recorre un solo padre | S |
| Una lista de entradas en una celda | Las clases de `TableColumnKind` no tienen ninguna; la tabla de la app tiene editores de varias líneas | S |
| El lienzo abierto tras un borrado | `catalogLive.ts` devuelve los elementos con un `type` (`PARTY_OF`, #1004); los dos nuevos se unen a esa lista | S |

## 20. Fuera de alcance

- Generar un esquema, importar SQL, DMN, decisiones y casos de uso. Fijado por la épica.
- Todo lo que el § 1 rechaza para una entidad; servicios, versiones, variantes, precios y existencias de un
  producto.
- Cantidades de un componente, y atributos de una relación que no sean su etiqueta.
- Una relación entre un producto y una entidad, o de cualquiera de ellos con un sistema o un documento: un mapa
  muestra ambos junto al proceso que los une.
- Crear entidades a partir de objetos de datos, almacenes de datos, documentos o encabezados de archivos, y
  cualquier emparejamiento por nombre.
- Productos y datos en el documento del proceso y en los anexos del manual.
- Una vista de árbol de los componentes; un mapa hecho solo a partir del catálogo (RM-07 § 23).

## 21. Decisiones del propietario

Cada una tiene tomado su valor por defecto, así que nada queda bloqueado.

1. **Un solo tipo para productos y componentes** (por defecto), ¿o dos? Uno se puede dividir después con un
   campo; dos no se podrían unir sin cambiar ids.
2. **Cantidad de un componente.** Fuera (por defecto). Más adelante sería un campo nuevo junto a
   `componentRefs`.
3. **Producir y usar, sin más detalle** (por defecto), ¿o crear, leer, cambiar y borrar para los datos?
4. **Productos y datos en la tabla SIPOC**, como entradas y salidas (por defecto), ¿o solo documentos allí?
5. **Campos de datos en la caja de un mapa de datos.** No se dibujan (por defecto), ¿o una opción del mapa?
6. **El espacio de nombres de los dos elementos.** Es la única decisión que no se puede cambiar después de la
   primera versión publicada que los escriba, y la opción B tiene un plazo anterior.

| Opción | A favor | En contra |
| --- | --- | --- |
| A. Un segundo espacio de nombres hermano, `lilaobjects` (por defecto) | Sin plazo: nada publicado lo conoce. El nombre dice qué contiene. Su descriptor puede ir solo en la próxima versión, con la ventaja de B | Un descriptor más y un prefijo reservado más |
| B. `uses` y `makes` en `lilasipoc` | Un espacio de nombres en vez de dos. Toda app desde la próxima versión los conserva al copiar, cortar y cambiar de tipo, aun antes de construir esto | Solo **hasta la primera versión publicada que lleve el descriptor `lilasipoc`**: ninguna lo lleva, y el código fusionado ya lo tiene (#1003). Los nombres y atributos tendrían que fijarse y fusionarse antes de esa versión. El prefijo dice SIPOC y contendría entidades de datos |
| C. `lila:` | Ningún espacio de nombres nuevo | Toda app publicada los pierde al abrir y guardar, sin editar (§ 5.2) |

Las apps ya publicadas se comportan igual con A y con B.

## 22. Cortes de entrega sugeridos (no normativo)

El motor antes que la web. Cada corte mantiene el § 16. Los cortes del motor de RM-06 que necesitan están
fusionados; los de RM-07 se nombran.

| # | Corte | Pruebas de aceptación |
| --- | --- | --- |
| 1 | Los dos tipos: campos, comprobaciones, lint, índice, borrado, ciclos | Cada fila de los §§ 6 y 7; entradas con miembros desconocidos; id `constructor`; un archivo sin tocar conserva sus bytes |
| 2 | Texto del § 4, hojas, celdas de la tabla, CLI y MCP del catálogo | Las 16 listas del § 4 en XLSX y CSV; una exportación sin tocar se importa sin cambios; la mayor lista válida |
| 3 | `lilaobjects`: descriptor (que puede entrar solo, antes de una versión), leer, escribir, índice, borrar, adoptar, anotar en CLI y MCP | Un modelo sin ellos es el mismo texto; tipo desconocido que se lleva; un prefijo en uso para otra cosa; el lienzo los conserva al cambiar de tipo, cortar, copiar y pegar; alpha.8 los conserva al editar cualquier otra cosa |
| 4 | Filas del registro; los dos números; `madeBy` (después de los cortes 1, 3, 4 y 5 de RM-07) | El ejemplo del § 9 en SVG, alternativa en texto y `get_map`; relación consigo misma con etiqueta; un ciclo en un archivo |
| 5 | Fichas, resumen, tabla de elementos; las columnas SIPOC y el impacto | El ejemplo del § 9; cada fila de las tablas de los §§ 5.4, 10 y 11, en ambos idiomas; las tablas sin las referencias nuevas son los mismos bytes |
| 6 | Panel del catálogo y tablas de los dos tipos | No se pierde texto al cerrar; reordenar; deshacer; una entrada con miembros desconocidos editada en el formulario |
| 7 | «Produce» y «Usa» en el panel de propiedades; el lienzo abierto tras un borrado | Un deshacer por cambio; copiar y pegar una tarea los conserva |
| 8 | Los dos tipos de mapa en la app (después de los cortes 6 a 8 de RM-07) | Crear ambos mapas, elegir varios objetos, panel, alternativa en texto |
