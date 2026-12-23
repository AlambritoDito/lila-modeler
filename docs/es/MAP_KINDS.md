# Tipos de mapa (RM-07): mapas de documentos, mapas de aplicaciones y el registro que los sostiene

> Leer en: [English](../MAP_KINDS.md).

**Estado:** propuesto el 2026-12-22 (ADR-040); el contrato de la épica de mapas de documentos y de
aplicaciones (#916, sesión 14). Nada de este documento está implementado salvo lo que dice «hoy». Se
apoya en [el formato de mapas](MAPS_FORMAT.md) (RM-02), [el contrato del
repositorio](REPOSITORY_CONTRACT.md) (RM-01), [los tipos de catálogo](CATALOG_TYPES.md) (RM-03) y
[SIPOC e impacto](SIPOC_AND_IMPACT.md) (RM-06). Lo que no menciona queda como esos dicen.

**Debe**, **no debe** y **puede** son normativos. «La app» es la app web y la de escritorio por igual;
«el motor» es `@lila-modeler/engine` (y, a través de él, la CLI y el servidor MCP). «Hoy» significa
`origin/lote/a1-v2` en `4157868` (2.0.0-alpha.8 y arreglos posteriores); «1.0.x» significa 1.0.2. Una
afirmación marcada **(ejecutado)** se comprobó ejecutando el motor, la CLI, el servidor MCP o el código
del lienzo ya compilados de la versión que se nombra, sobre archivos hechos a mano; **(leído)**
significa que se leyó el código y no se ejecutó.

## 1. Qué añade este contrato

| Qué se añade | Dónde se guarda | § |
| --- | --- | --- |
| Un mapa puede decir su **tipo**: mapa de documentos, mapa de aplicaciones | `kind`, un campo opcional del mapa | 2 |
| Un nodo puede representar un **objeto del catálogo**: un documento, un sistema | Un tipo de nodo nuevo, `object` | 3 |
| Líneas que muestran **hechos del repositorio**: qué proceso usa qué, qué sistema depende de cuál | En ninguna parte: se derivan al mostrar el mapa | 4 |
| **De qué depende un sistema** | `dependsOnRefs`, un campo del objeto sistema | 5 |
| **El registro**: tres tablas pequeñas, de tipos de mapa, de tipos de objeto que se pueden dibujar y de relaciones | En el código del motor, en ningún archivo | 7 |

Un lienzo, un formato de archivo, un dibujante: los de RM-02. **Ningún editor, archivo, directorio,
miembro del manifiesto, elemento BPMN ni versión de repositorio nuevos.** La versión del repositorio
sigue en 3 y el `formatVersion` del mapa sigue en 1 (§ 16). Un mapa o un sistema que no usa nada de esto
se escribe con los bytes que tiene hoy.

## 2. El tipo de un mapa

| Campo del mapa | Tipo | Obligatorio | Significado |
| --- | --- | --- | --- |
| `kind` | string | no | Un token de la tabla de abajo. Se escribe después de `description` y antes de `revision`. |

| Token | Nombre en la app (inglés / español) | Tipos de objeto que ofrece |
| --- | --- | --- |
| *(ausente)* | Process map / Mapa de procesos | ninguno |
| `documents` | Document map / Mapa de documentos | `document` |
| `applications` | Application map / Mapa de aplicaciones | `system` |

[RM-08](PRODUCTS_AND_DATA.md) § 8 añade `products` y `data`.

- **El tipo decide qué ofrece la app, nunca qué puede contener un mapa ni qué se dibuja**: el nombre que
  aparece junto al mapa, las herramientas de la paleta y el tipo con que se abre el selector. Los nodos
  de proceso, grupo y etiqueta y los enlaces `flow` se ofrecen en todos. Un nodo de objeto se dibuja
  igual en un mapa de cualquier tipo.
- Un mapa de procesos no lleva token, así que ningún mapa existente cambia. Su paleta es la de hoy.
- El tipo se elige al crear el mapa y se puede cambiar después: una edición normal del mapa, una
  revisión más. Cambiarlo no cambia ningún nodo. Elegir «Mapa de procesos» quita el campo.
- **Un texto que no es un token de esta versión** se conserva como está escrito. El mapa se abre como
  mapa de procesos, su línea de nombre muestra el texto entre comillas y el lint dice `W-MAPA-TIPO` (§ 9).
- **Un `kind` que no es texto** es un campo desconocido (RM-02 § 2.5): se conserva, después de los conocidos
  una vez que se edita el mapa, con el mismo aviso. Elegir un tipo lo **reemplaza**, así que el archivo
  nunca tiene `kind` dos veces. Un mapa nunca se excluye por su `kind`.

## 3. Un nodo que representa un objeto

Un cuarto tipo de nodo junto a `group`, `process` y `label`:

| Campo | Tipo | Obligatorio | Significado |
| --- | --- | --- | --- |
| `kind` | string | sí | `object`. |
| `target` | object | no | `type` y `object`, los dos texto, en ese orden. |
| `target.type` | string | sí, en un destino | El tipo de catálogo (RM-01 § 2.4). |
| `target.object` | string | sí, en un destino | El id del objeto, nunca un nombre. |

`id`, `name`, `x`, `y`, `width`, `height`, `parent` y `color` son los de un nodo `process` (RM-02
§ 2.2). `category` se conserva y se ignora, como todo campo de otro tipo de nodo.

- **El objeto nunca se copia.** El nodo guarda el tipo y el id. Su nombre es el actual del objeto,
  resuelto al dibujarlo, salvo que el usuario haya escrito un rótulo propio en `name`: la regla de RM-02
  § 2.2 para nodos con destino, sin cambios. Así un cambio de nombre se ve en todos los mapas y no
  escribe ninguno.
- **Se guarda el tipo además del id** porque una referencia con tipo se resuelve contra el tipo que
  espera (RM-01 § 2.3): dos objetos de tipos distintos pueden compartir id en un archivo editado a mano.
- **Sin `target` es un marcador**: algo que el mapa quiere mostrar y el catálogo aún no tiene, o lo que
  queda después de borrar el objeto (§ 10.3). Es un estado normal sin diagnóstico, y no dice ningún tipo.
- **El mismo objeto puede estar en cualquier número de nodos**, en un mapa o en varios.
- **Solo los tipos del registro se dibujan como objetos** (§ 7.1): `document` y `system`. Con otro tipo,
  el nodo se dibuja como una caja simple con su propio `name` o, sin él, el id del destino. El nombre
  del objeto **nunca se lee**, así que un destino `person/…` escrito a mano no puede llevar el nombre de
  una persona a un dibujo (§ 19). El lint dice `W-MAPA-OBJETO-TIPO`.
- Los demás miembros de `target` se conservan, en orden, y se ignoran. Un `target` con `object` en un
  nodo `process`, o uno con `process` en un nodo `object` sin `type` y `object`, es un campo de tipo
  incorrecto: `W-MAPA-ELEMENTO`, como hoy.
- **Quien escribe** pone en `target` solo un objeto que existe en ese momento, de un tipo del registro.

**Aspecto (normativo para el lienzo y `renderMapSvg`).** El rectángulo, los colores y el nombre centrado
de un nodo de proceso, con esquinas rectas. Un nodo de al menos 56 de alto tiene además dos líneas de
texto de 10 unidades, a 8 del borde izquierdo: el tipo (`Documento`, `Sistema`) arriba y, cuando se
conocen los usos, cuántos procesos usan el objeto abajo (§ 4.4). Los nodos más bajos omiten las dos; la
alternativa en texto siempre las tiene. Un nodo de objeto nuevo mide 180 × 72. Un destino sin resolver
se dibuja roto como dice RM-02 § 8.2: borde discontinuo y `! `.

## 4. Relaciones: líneas que nadie dibuja

### 4.1 Las dos relaciones

| Token | De → a | De dónde se lee | Texto (hacia delante; hacia atrás) | Línea |
| --- | --- | --- | --- | --- |
| `depends-on` | `system` → `system` | El campo `dependsOnRefs` (§ 5) | depends on; needed by / depende de; requerido por | Discontinua `8 4`, punta rellena |
| `uses` | proceso → `document`, `system` | El BPMN del proceso, a través del índice de uso: `systemRef`, `documentRef`, `input` y `output` | uses; used by / usa; usado por | Punteada `2 4`, punta abierta |

- **Una relación es un hecho del catálogo o de un proceso, no del dibujo.** Se guarda una vez, allí
  (§ 5; el BPMN), y el mapa solo la muestra. Ningún archivo de mapa contiene una, así que ninguna
  caduca, y dos mapas no pueden decir cosas distintas.
- **Todas las relaciones del registro se muestran en todos los mapas**, sea cual sea su tipo, entre cada
  par de nodos que representan sus dos extremos: un objeto por su `target`, un proceso por un nodo
  `process` cuyo destino es ese proceso. Un nodo cuyo destino es un mapa, un marcador, un nodo roto, uno
  de un tipo sin fila y un grupo nunca son extremo.
- `uses` cubre todos los elementos del proceso y el proceso mismo.
- **Una relación dibujada nunca añade un nodo.** Lo que no está en el mapa se dice con palabras (§ 4.4).

### 4.2 Cómo se distinguen de lo dibujado a mano

- **Una línea que toca una caja de objeto es siempre un hecho del repositorio.** Los enlaces `flow` unen
  solo nodos `process` y `group`, exactamente como dice hoy RM-02 § 2.4. El lienzo no ofrece la
  herramienta de conectar en un nodo de objeto; un enlace con ese extremo en un archivo no se dibuja y
  se conserva (`W-MAPA-ENLACE`, como hoy con una etiqueta). Así nadie puede dibujar una flecha entre dos
  sistemas y creer que quedó registrada como dependencia (§ 24, decisión 2).
- Un `flow` es una línea continua. Una relación es discontinua o punteada: la diferencia nunca depende
  del color.
- Las relaciones no se pueden seleccionar, mover, doblar, nombrar ni borrar en el lienzo, no entran en su
  deshacer y nunca se entregan al código que convierte el lienzo en un archivo de mapa. Ese código añade
  hoy como enlace nuevo toda conexión que no conoce (`reconciliar`, `apps/web/src/mapa/exportMap.ts`)
  **(leído)**, así que las relaciones **no deben** ser conexiones del modelo del lienzo.
- La app tiene un interruptor para ocultarlas. No se guarda en el mapa ni cambia una exportación.

### 4.3 Qué es una relación: las mismas reglas para toda fila

Valen para cualquier fila del registro, las de hoy y las posteriores, en el dibujo y en todas las listas.

1. **Una relación es una fila, un nodo `from` y un nodo `to`.** Varios hechos de una fila entre las mismas dos
   cosas, en la misma dirección, son una relación: un proceso que usa un sistema en seis tareas, o dos
   referencias de un objeto a otro.
2. **Rótulos.** Una fila puede dar un rótulo a sus hechos (§ 7.2). La relación tiene los distintos, en el
   orden en que los guarda su fuente: los 5 primeros, cada uno cortado a 64 caracteres, en `labels`; el
   número de los demás en `moreLabels`. Se dibujan como un solo texto, unidos con `, ` y terminado en ` +N`
   cuando hay más, centrado en la línea a un tercio de su largo desde el extremo `from`.
3. **Las dos direcciones.** A → B y B → A de una fila son **dos relaciones**: dos filas en toda lista, dos
   frases, dos para el límite. Se dibujan como **una línea** con una punta en cada extremo, y cada una
   conserva sus rótulos en su propio tercio. Cuando el límite de § 4.5 deja fuera una de las dos, la línea
   tiene solo la punta de la otra. Su `<g>` tiene el `from` y el `to` de la que va primero, y
   `data-both="true"`.
4. **Una cosa relacionada consigo misma.** La fila dice cuál de las dos vale. *No permitida* (`depends-on`):
   las escrituras la rechazan, y una encontrada en un archivo no es una relación, con el aviso del
   contrato del campo. *Permitida*: una relación de cada nodo de esa cosa al mismo nodo, nunca a otro nodo
   de la misma cosa, dibujada como un bucle en el borde derecho: desde un tercio de la altura, 16 unidades
   hacia fuera, de vuelta en dos tercios, ahí la punta, el rótulo a su derecha.
5. **Trazado.** La línea recta de RM-02 § 2.4 sin puntos intermedios. Donde esa regla no deja nada que
   dibujar (cajas que se solapan o se contienen) no hay línea ni diagnóstico; la relación sigue en las
   listas con `drawn: false`.
6. **Dos filas entre los mismos dos nodos.** La línea de la primera fila de la tabla se dibuja como dice la
   regla 5. La de cada fila siguiente se mueve 8 unidades más, de lado: a la derecha vista desde el nodo
   que va primero en `nodes`.
7. **Orden.** El lugar de la fila en `MAP_RELATIONS`; luego el del nodo `from` en `nodes`; luego el del nodo
   `to`. Es el orden de toda lista, y la posterior se pinta encima de la anterior. Las relaciones se pintan
   encima de todos los nodos y debajo de todos los enlaces `flow`.

### 4.4 Qué procesos usan un objeto

| Dónde | Qué dice |
| --- | --- |
| En el nodo, y en la alternativa en texto | `Lo usan N procesos`, `Lo usa 1 proceso`, `No lo usa ningún proceso` |
| En el panel del nodo | El mismo número y luego la lista de procesos por nombre, cada uno con sus relaciones, marcados los que ya están en el mapa. Muestra 100 a la vez y da el total |
| En el mapa | Una línea `uses` a cada proceso que está en el mapa |

- N cuenta procesos distintos con una relación de la fila `uses`, de todo el repositorio y no solo los del mapa.
- Un tipo que es extremo de otra fila que sale de `process` tiene un número por fila; el contrato de esa fila
  da sus palabras y el nombre de su número ([RM-08](PRODUCTS_AND_DATA.md) § 8).
- Solo lo tiene un nodo cuyo destino se resuelve, y solo para un tipo que es extremo de `uses`. Un marcador,
  un nodo roto y una caja simple no dicen nada: los procesos que nombran un id ausente están en el resumen
  del repositorio.
- **Que falte no es cero.** Hasta que se leen los procesos no se muestra ningún número ni ninguna línea, y
  el panel dice `Leyendo los procesos…`. Cuando algún proceso no se puede leer, N es un mínimo: `Lo usan
  al menos N procesos`, también con 0, y el mapa dice cuántos no se pudieron leer. En inglés: `Used by N
  processes`, `Used by 1 process`, `Used by no process`, `Reading the processes…`, `Used by at least N
  processes`.
- El panel puede poner en el mapa un proceso de la lista, o un objeto de cualquier lado de una
  relación entre objetos: una acción explícita, un comando del lienzo. Nada más añade nodos.

### 4.5 El límite de relaciones

Un proceso en 1.000 nodos y un sistema en 1.000 dan 1.000.000 de relaciones en un mapa válido de unos 230 KB.
Por eso el límite es sobre lo que se **produce**, no solo sobre lo que se dibuja:

- `mapRelations` devuelve como mucho **4.000** relaciones, la cota que RM-02 § 2.1 pone a los enlaces: las
  primeras en el orden de § 4.3. El dibujo, la alternativa en texto, la CLI, MCP y el lienzo usan esa lista
  y ninguna otra, así que ninguno puede pasarla. Una con `drawn: false` ocupa un lugar, como cualquiera.
- `notListed` es el número exacto del resto. **Debe** contarse sin producirlas, por fila y por
  dirección: por cada par de cosas relacionadas, los nodos de una por los nodos de la otra; en una cosa
  relacionada consigo misma, sus nodos.
- Nunca es silencioso. La app, la alternativa en texto, la CLI y el propio dibujo, debajo de su última caja,
  dicen `N relations are left out (limit 4,000).` / `N relaciones quedan fuera (límite 4000).`; las respuestas
  JSON tienen `notListed`. N se escribe sin separador de miles, como hoy las cuentas de los mensajes del
  motor.
- Los procesos que usan un objeto se guardan una vez por objeto, no por nodo.

Se alcanza también sin repetir nodos: un mapa con 200 procesos y 1.800 objetos del repositorio sintético más
grande tiene 21.588 **(ejecutado, prototipo)**.

## 5. `dependsOnRefs` en un sistema

| Campo de `system` | Tipo | Obligatorio | Significado | Válido al escribir |
| --- | --- | --- | --- | --- |
| `dependsOnRefs` | array de ids de sistema | no | Los sistemas que este necesita para funcionar | Un campo de lista de RM-03 § 4.1: cada id una vez, una lista vacía no se escribe. Nunca el propio sistema |

Se escribe después de `url`. Es un **campo de lista de RM-03** en todo: la tabla de referencias
(`REFERENCE_FIELDS`), dónde se usa, el borrado seguro, la hoja, el formulario, la CLI y MCP salen de ahí.

**Por qué un campo del objeto y no del mapa.** La épica #916 pide que un sistema aparezca en dónde se
usa, impacto, tablas, Excel, CLI y MCP y no se copie nunca. Una dependencia guardada en un dibujo no
estaría en ninguno, y dos mapas podrían contradecirse. Se guarda en el sistema que depende, en un solo
lado; «requerido por» se deriva.

| Lo que hay en un archivo | Qué pasa | Diagnóstico |
| --- | --- | --- |
| No es un array, o una entrada no es texto | **Editable**, como `role.poolLinks` y `unit.external` (RM-03 § 2.6): un sistema que hoy carga no debe dejar de cargar. Las entradas de texto cuentan como referencias; el valor se conserva como está hasta que alguien edita el campo, y una edición lo reemplaza entero | `W-SISTEMA-DEPENDENCIA` |
| El id del propio sistema | Se conserva como está escrito. Ninguna línea; en el informe de impacto, solo un paso de `cycles` (§ 11.3). Exactamente como hoy una unidad que es su propia superior **(ejecutado)**: no impide un borrado, y en todo lo demás es un uso como cualquiera, así que dónde se usa y la ficha lo listan y el resumen no da el sistema por no usado | `W-SISTEMA-DEPENDENCIA` |
| Un id dos veces | Cuenta una vez | `W-REF-DUPLICADA`, como en RM-03 |
| Un id de ningún sistema | Sin resolver, se conserva | `W-REF-SIN-CATALOGO`, como en RM-03 |
| Una lista vacía | Lo mismo que ausente | ninguno |

**Las escrituras** comprueban los ids que añaden (RM-03 § 8.2): motivos `invalid`, `no-reference` y
`duplicate-reference`, y un motivo nuevo de `LILA-CATALOG`, `self-reference`, para el id del propio
sistema:

| Motivo | Inglés | Español |
| --- | --- | --- |
| `self-reference` | `system/<id> cannot depend on itself.` | `system/<id> no puede depender de sí mismo.` |

**Los ciclos se aceptan** (A necesita B, B necesita A): son reales, y rechazarlos solo los dejaría fuera
del registro. No son un problema que reportar, así que el lint calla. El mapa los dibuja y el informe de
impacto los lista cortados (§ 11.3).

## 6. El grupo de un documento

**Un grupo es un nodo `group` del mapa** (RM-02 § 2.2), y un documento está en el grupo en que se dibuja.
Es una opinión de ese mapa, no un hecho del documento: el mismo procedimiento puede estar bajo
«Recepción» en un mapa y bajo «Auditoría» en otro, y los dos tienen razón. No se guarda nada nuevo.

El punto 4 del alcance pide dónde se usa, tablas y Excel para *el documento*, que los tiene como objeto
del catálogo; el grupo aparece donde aparece el mapa: en el lienzo, en la alternativa en texto, en las
exportaciones y en `lila map show` y `get_map` (`parent`). Un grupo que se deba filtrar en una tabla es
hoy un atributo del objeto. La decisión 1 de § 24 tiene la alternativa, un campo del catálogo, que se
podría añadir después sin tocar este formato.

## 7. El registro, y cómo se añade una fila

Tres tablas constantes del motor, `MAP_KINDS`, `MAP_OBJECT_TYPES` y `MAP_RELATIONS`. El lienzo, el
dibujante, la alternativa en texto, la CLI y el servidor MCP las leen y no tienen lista propia. Se
consultan por claves propias, así que `constructor` es un token desconocido (#762).

### 7.1 Las tablas

- **Tipos de mapa:** token, los dos nombres, los tipos de objeto que ofrece. § 2.
- **Tipos de objeto:** tipo de catálogo, los dos nombres. Filas de hoy: `document` (Document / Documento)
  y `system` (System / Sistema).
- **Relaciones:** token; los tipos de cada extremo (`process` o tipos de objeto); la fuente, una de las dos
  de § 7.2; los dos textos en los dos idiomas; una de las dos líneas de § 4.1; si una cosa puede
  relacionarse consigo misma (§ 4.3, regla 4; no en las dos filas de hoy).

### 7.2 Añadir una fila, y ampliar una

[RM-08](PRODUCTS_AND_DATA.md) § 8 (productos y datos) añade y amplía filas con estas reglas:

1. **Un tipo de mapa:** un token de `^[a-z][a-z0-9-]{0,31}$` que no esté en la tabla, dos nombres, tipos
   que tengan fila.
2. **Un tipo de objeto:** un tipo de catálogo cuyo contrato esté escrito y cuyos objetos no sean datos
   personales. No hace falta nada más: nodo, destino, índice, borrado y exportaciones son iguales para
   todas las filas.
3. **Una relación:** un token de la misma gramática, añadido **al final de la tabla**; tipos que tengan fila, o
   `process`; una de las dos líneas, no la de una fila que pueda unir los mismos dos tipos; si una cosa puede
   relacionarse consigo misma; y **una fuente**, que ya guarda el hecho una vez:
   - *el índice de uso*: `from` es `process`, y por cada tipo en `to`, los tokens BPMN que cuentan
     (hoy `system`: `systemRef`; `document`: `documentRef`, `input`, `output`);
   - *un campo*: por cada tipo en `from`, una fila de `REFERENCE_FIELDS`, para que dónde se usa y el borrado
     lo vean. Un campo que contiene más que ids trae una función del objeto a una lista de
     `{ type, id, label? }`, y da las mismas referencias al índice de uso. `label` es un papel o una
     cardinalidad (§ 4.3, regla 2).
4. **Una fila existente puede ganar** tipos de extremo que tengan fila, y con cada tipo sus tokens o su campo.
   Su token, dirección, textos, línea, lugar y regla de sí misma no cambian nunca, ni lo que dice de los
   tipos que ya tenía.
5. **Lo que una fila no puede traer:** un tipo de nodo o de enlace nuevo, un miembro nuevo de `target`, una
   copia guardada de una relación en el mapa, un `formatVersion`, un diagnóstico propio ni una regla que
   § 4.3 no tenga.

**Una fila nueva puede añadir líneas a un mapa que nadie editó**, porque las relaciones se derivan: una
versión que sabe más muestra más. El archivo del mapa no cambia.

**Probado en papel** con lo que pide #917. Los nombres son solo una ilustración: las filas son las de
[RM-08](PRODUCTS_AND_DATA.md) § 8.

| Fila | Escrita como | Qué responde § 4.3 |
| --- | --- | --- |
| Tipos de mapa `products`, `data`; tipos `product`, `entity` | Filas de las dos primeras tablas | — |
| `component-of`: producto → producto | Nueva; un campo; discontinua; no consigo misma | Un producto en dos productos: dos relaciones. Dos que se contienen en un archivo: regla 3 |
| `relates-to`: entidad → entidad | Nueva; un campo con función, `label` como `billing 1..n`; discontinua; consigo misma permitida | Un pedido con dirección de cobro y de entrega: una relación, dos rótulos. El jefe de un empleado: regla 4. Declarada en los dos lados: regla 3, cada una con su rótulo |
| `uses` | Ampliada: `product` y `entity` con sus tokens | Nada nuevo; `document` y `system` como antes |

### 7.3 Qué hace una app con una fila que no conoce

| En el archivo | Una versión con este contrato y sin la fila | 2.0.0-alpha.8 (ejecutado, § 16) |
| --- | --- | --- |
| Un `kind` de mapa | Se abre como mapa de procesos; `W-MAPA-TIPO`; se conserva | Se abre; se conserva como campo desconocido |
| Un nodo de objeto de un tipo desconocido | Se dibuja como una caja simple con su `name` o el id; se puede mover, renombrar y borrar; `W-MAPA-OBJETO-TIPO`; `target` se conserva | No se dibuja; `W-MAPA-ELEMENTO`; se conserva |
| Un objeto de un tipo desconocido | Solo lectura, como hoy (RM-01 § 2.4), así que ahí no se puede borrar | Lo mismo |
| El campo de una relación desconocida | Un campo desconocido del objeto: se conserva. Ninguna línea, y nada dice que falte una, porque esta versión no puede saberlo | Lo mismo |

## 8. Un ejemplo completo

`maps/map-app1icat10n1.json`, sobre el repositorio sintético «Hotel»
(`packages/engine/test/project/fixtures/hotel.ts`; [política de ejemplos](EXAMPLES_POLICY.md)):

```json
{
  "formatVersion": 1,
  "id": "map-app1icat10n1",
  "name": "Applications",
  "kind": "applications",
  "revision": 1,
  "nodes": [
    { "id": "node-fr0nt0ff1c31", "kind": "group", "name": "Front office", "x": 0, "y": 0,
      "width": 480, "height": 160 },
    { "id": "node-ch3ck1n00001", "kind": "process", "x": 20, "y": 50, "width": 160, "height": 60,
      "parent": "node-fr0nt0ff1c31", "target": { "process": "process-h1chk1n0a2b3" } },
    { "id": "node-pms000000001", "kind": "object", "x": 270, "y": 44, "width": 180, "height": 72,
      "parent": "node-fr0nt0ff1c31", "color": "blue",
      "target": { "type": "system", "object": "system-h0pms00000a1" } },
    { "id": "node-pay000000001", "kind": "object", "x": 560, "y": 44, "width": 180, "height": 72,
      "target": { "type": "system", "object": "system-h0pay00000b2" } },
    { "id": "node-l0yalty00001", "kind": "object", "name": "Loyalty app (not chosen yet)", "x": 560,
      "y": 160, "width": 180, "height": 72 }
  ],
  "links": []
}
```

`catalog/system/system-h0pms00000a1.json`:

```json
{
  "type": "system",
  "id": "system-h0pms00000a1",
  "name": "Property system",
  "revision": 1,
  "url": "https://example.com/pms",
  "dependsOnRefs": ["system-h0pay00000b2"]
}
```

Con `Verify booking` de Check-in nombrando el Property system, el mapa dibuja dos relaciones: Check-in
*usa* Property system y Property system *depende de* Payment gateway. Las cajas dicen `Lo usa 1 proceso`
y `No lo usa ningún proceso`: Check-in no nombra la pasarela, y el mapa no finge que sí. El marcador no
dice ni tipo ni número. En un mapa de documentos las únicas diferencias son `"kind": "documents"` y
`"type": "document"`.

## 9. Validación

Un mapa se comprueba en el orden de RM-02 § 8.1; **no se añade ninguna comprobación de archivo**, así que
nada de aquí puede excluir un mapa. Por nodo, en este orden: los campos que tiene todo nodo; `kind`; en
`object`, que `target` esté ausente o tenga `type` y `object` como texto; si no, `W-MAPA-ELEMENTO` como
hoy.

Avisos nuevos de `lintMaps`. `W-MAPA-TIPO` va el primero de su mapa, antes de los de sus nodos. Los otros dos
están donde `W-MAPA-PROCESO-AUSENTE` en un nodo de proceso: antes de `W-MAPA-PADRE` del mismo nodo. Los dos
textos son normativos:

| Código | Condición | Inglés | Español |
| --- | --- | --- | --- |
| `W-MAPA-TIPO` | El `kind` del mapa está presente y no es un token del registro | `map <map>: the kind <value> is not one this version knows; the map is shown as a process map and the kind is kept.` | `mapa <map>: el tipo <value> no es uno que esta versión conozca; el mapa se muestra como mapa de procesos y el tipo se conserva.` |
| `W-MAPA-OBJETO-TIPO` | `target.type` no tiene fila | `node <node> (map <map>): objects of type "<type>" cannot be shown on a map by this version; the node is drawn as a plain box and its target is kept.` | `nodo <node> (mapa <map>): esta versión no puede mostrar en un mapa objetos de tipo "<type>"; el nodo se dibuja como una caja simple y su destino se conserva.` |
| `W-MAPA-OBJETO-AUSENTE` | El tipo tiene fila y ningún objeto cargado de ese tipo tiene el id; incluido un texto fuera de la gramática de ids | `node <node> (map <map>): the target <type> "<object>" matches no object of the catalog; the node is drawn broken and kept as it is.` | `nodo <node> (mapa <map>): el destino <type> "<object>" no coincide con ningún objeto del catálogo; el nodo se dibuja roto y se conserva tal cual.` |

`<value>` es el texto JSON del valor, cortado a 64 caracteres. Aviso nuevo de objetos, en
`catalogWarnings` y en la lista de problemas de la app:

| Código | Condición | Inglés | Español |
| --- | --- | --- | --- |
| `W-SISTEMA-DEPENDENCIA` | Mal formado (§ 5) | `system/<id>: dependsOnRefs is not a list of system ids; it is kept as it is.` | `system/<id>: dependsOnRefs no es una lista de ids de sistemas; se conserva tal cual.` |
| — | Su propio id | `system/<id>: dependsOnRefs lists the system itself; it is kept as it is and not drawn.` | `system/<id>: dependsOnRefs lista el propio sistema; se conserva tal cual y no se dibuja.` |

## 10. Dónde se usa, cambio de nombre y borrado

### 10.1 Dos índices, como hoy

Los mapas no cambian `usageIndex` (RM-02 § 10): responde qué procesos y objetos *se refieren* a un objeto.
`dependsOnRefs` está en él, como todo campo de lista: `{ "object": "system/…", "field": "dependsOnRefs" }`.

`mapIndex` gana los nodos de mapa que *muestran* un objeto:

- `objects`: por `<type>/<id>`, los nodos `{ map, node }`, en el orden de las demás listas. Solo tipos del
  registro, solo destinos que se resuelven.
- `unresolved` gana entradas `{ map, node, object: { type, id } }`.

«Dónde se usa» muestra los dos, por separado. Un mapa no es una razón para que exista el objeto, así que
un objeto que solo está en un mapa sigue **sin uso** (§ 11.1) y dice en cuántos mapas está.

### 10.2 Cambio de nombre

Escribe el archivo del objeto. Ningún mapa, ningún otro objeto (§ 3).

### 10.3 Borrado

Borrar un objeto que un mapa legible muestra se **rechaza** como cualquier objeto en uso:
`E-OBJETO-EN-USO` (motor `LILA-OBJECT-IN-USE`). Sus usos son los del índice de uso y luego los del índice
de mapas, cada uno escrito `mapa <map id>/<node id>` (`map …` en inglés), y el número es el de los dos.

| | `removeReferences` | `replaceWith` |
| --- | --- | --- |
| Nodos de mapa | Pierden `target` y toman el nombre del objeto si no tenían, como RM-02 § 7.3: un marcador con nombre en el mismo sitio, tamaño y color | `target.object` toma el id nuevo. Un `name` propio se queda |
| `dependsOnRefs` | Se quita el id; una lista que queda vacía se quita | Se reemplaza en su sitio; se descarta cuando el id nuevo ya está en la lista, **o es el sistema que tiene la lista** |

- Una operación y una escritura junto con los modelos y los demás objetos. Cada mapa que cambia sube una
  revisión, una vez. Un mapa que pasaría una cota de RM-02 § 2.1 rechaza la operación entera
  (`LILA-MAP-INVALID`).
- `CatalogChange` gana `maps`, los ids de los mapas reescritos, **solo cuando hay alguno**, así que toda
  otra respuesta conserva su forma. La CLI imprime, por mapa, `mapa <id>: N nodos pasaron a ser
  marcadores` o `mapa <id>: N nodos muestran ahora <type>/<id>` (`map <id>: N nodes became placeholders`,
  `map <id>: N nodes now show <type>/<id>`).
- `dryRun` informa de lo mismo y no escribe nada.
- **Los nodos que esta versión no puede leer como nodos de objeto del registro no son usos**: los mapas
  que excluyó y los destinos de un tipo sin fila. La última regla de RM-01 § 3.4.
- Borrar un sistema del que otros dependen sigue el mismo comando; el rechazo los lista.
- Borrar o separar un **proceso** es RM-02 § 7.3, sin cambios. Sus líneas `uses` se van con él.
- Adoptar una referencia (`adoptReference`) nunca escribe un mapa. Cuando el id se puede conservar, un nodo
  roto con ese destino se resuelve solo. Cuando no (un texto fuera de la gramática de ids, solo posible a
  mano), el objeto recibe un id nuevo y el nodo sigue roto hasta *Elegir otro*.

### 10.4 Deshacer en la app

El «Deshacer el último cambio del catálogo», de un nivel, devuelve los mapas que el cambio reescribió,
como hace con los modelos: destino y nombre de esos nodos como estaban, una revisión más. Se rechaza,
nombrando el mapa, cuando alguno se editó desde entonces. Un cambio del catálogo que reescribe el mapa que
está en el lienzo lo vuelve a dibujar y termina el historial de deshacer del lienzo, como hace hoy el
borrado de un proceso (`MapCanvas.tsx`) **(leído)**; si no, deshacer después en el lienzo devolvería un
destino que el borrado quitó.

Eso es la interfaz actual. En Studio hay una sola línea de cambios, para mapas y catálogo por igual ([su
contrato](../design/workspace/04-computer.md), en inglés); ahí un mapa reescrito por un cambio del
catálogo es uno de los archivos de esa entrada, y sus reglas reemplazan esta sección.

## 11. Resúmenes, fichas e impacto

### 11.1 Resumen del repositorio

- `unresolvedMapTargets` gana una fila por destino de objeto sin resolver: `missingObject: { type, id }` en
  el JSON; en el libro, el tipo en la columna que ya existe para el tipo que falta y el id en la del id
  que falta. Los dos siguen la regla de personas de § 19. `examined` cuenta también los destinos de objeto de tipos del registro.
- `unusedObjects` conserva su significado, sin uso en el índice de uso. Una fila cuyo objeto está en algún
  mapa tiene `onMaps`, el número de mapas. La hoja tiene la columna `On maps` / `En mapas` solo cuando
  alguna fila lo tiene.

### 11.2 Ficha del objeto

`objectCard` gana `mapUses`: `{ map, mapName, node, nodeName, group? }`, por nombre de mapa, id de mapa y
orden de los nodos, **solo cuando hay alguno**. `group` es el nombre del grupo en que está el nodo, así que
la ficha de un documento dice sus grupos. El libro tiene entonces una hoja `Maps` / `Mapas` después de los
usos en objetos. La ficha de un sistema lista sus dependencias entre sus referencias y los sistemas que
lo necesitan entre sus usos en objetos, sin nada nuevo. La ficha de la app abre el mapa con el nodo
seleccionado.

### 11.3 Informe de impacto (RM-06 § 6; contrato, sin construir)

| De | A | Por | Sigue desde ahí |
| --- | --- | --- | --- |
| sistema | los sistemas que dependen de él | `system.dependsOnRefs` | sí |
| objeto | los nodos de mapa que lo muestran | `target.object`, como lo resuelve `mapIndex` | no |

- Así una pasarela de pagos llega al sistema de gestión (1), a las tareas que lo usan (2) y a sus procesos
  (2). A las dependencias propias de un sistema no se llega: la dirección es siempre de lo referido a
  quien lo refiere.
- Los objetos que se listan y no se siguen (lo que un rol posee) tampoco traen sus mapas.
- No puede haber un nodo al que se llegue como objeto y también por un proceso: tiene un solo destino. Una
  fila de `maps` muestra un objeto *o* un proceso. En la exportación, una fila de objeto deja `process`
  vacío y tiene `<type>/<id>` en `through`.
- `cycles` gana los pasos entre sistemas de un mismo ciclo: `kind` = `system`, `from` el sistema que
  depende, `element` vacío, `to` el sistema del que depende, después de las unidades, en orden de
  catálogo. Un sistema que depende de sí mismo es un paso, como una unidad que es su
  propia superior.

## 12. Tabla y Excel

La hoja `system` gana dos columnas después de `url`: `dependsOnRefs` y `dependsOnRefs.name`, una lista de
ids y su compañera, con las celdas y las reglas de importación de RM-03 § 10. La tabla de la app gana las
mismas dos. Los encabezados están en todo repositorio, como con `unit.external`: es la única salida que
cambia en un repositorio que no usa nada de este contrato.

- Una hoja exportada antes de este contrato no tiene esa columna, y una importación deja el campo como
  está. Un 2.0.0-alpha.8 al que se da la hoja nueva informa de la columna como ignorada y conserva el
  campo **(ejecutado)**.
- Un valor mal formado, también uno que no es un array, se exporta como su texto JSON compacto (`"x"`,
  `["a",3]`), y ese mismo texto de vuelta es «sin cambio», como RM-06 § 3.4 con `external`. Cualquier otro
  texto se lee como la lista que dice (RM-03 § 10).
- Una fila que añade el id del propio sistema se rechaza con `self-reference`.
- Los mapas no tienen hoja: un mapa no es una tabla. Qué objetos muestra un mapa está en
  `lila map show --json`.

## 13. Alternativa en texto y exportaciones

- **`mapOutline`** lista los nodos de objeto entre los demás: `{ kind: "object", id, name, target?: { type,
  id, resolved }, usedBy? }`. Si recibe las relaciones, `usedBy` es el número de § 4.4, y después de los
  enlaces va un elemento por relación de la lista de § 4.5, incluidas las de `drawn: false`: `{ relation,
  from: { id, name }, to: { id, name }, drawn, labels?, moreLabels? }`, mostrado como «Property system
  depende de Payment gateway». Sin nodos de objeto el resultado es el de hoy.
- **`renderMapSvg`** dibuja siempre los nodos de objeto, y las relaciones y los números cuando los recibe:
  `relations`, el resultado de `mapRelations(document, mapId, usage)`, y `locale` para las palabras de
  §§ 3, 4.4 y 4.5. Cada línea es `<g data-map-relation="<token>" data-from="…" data-to="…">`. **Toda exportación los
  da**; solo el lienzo puede dibujar un mapa antes de que se lean los procesos.
- El SVG, PNG, PDF y la impresión de la app son los de RM-02 § 11. Un mapa sin nodos de objeto da los
  bytes que da hoy.
- El documento Word/HTML y el visor del teléfono quedan como los deja RM-02 § 11.

## 14. CLI y MCP

Solo lectura: nada de esto cambia el proyecto. Crear y editar mapas desde un agente espera, como dice
RM-02 § 12.

El hint `readOnlyHint` de MCP promete más: la llamada no escribe ningún archivo, así que un cliente
puede ejecutarla sin preguntar. `list_maps` y `get_map` lo declaran. `export_map` no (#1324): con
`saveTo` escribe un archivo, y con `overwrite` puede reemplazar uno de fuera del proyecto. Ninguna
tool con `saveTo` lleva el hint, tampoco en una llamada sin `saveTo`, porque el hint es de la tool.

| CLI | MCP | Responde |
| --- | --- | --- |
| `lila map list <project.lila> [--json]` | `list_maps({ project, locale? })` | `{ file, maps, problems }` |
| `lila map show <project.lila> <map id> [--json]` | `get_map({ project, map, section?, offset?, locale? })` | `{ file, map, unreadable, notListed, nodes, links, relations, warnings }` |
| `lila export map <project.lila> <map id> [--out file.svg] [--force]` | `export_map({ project, map, saveTo?, overwrite?, locale? })` | El SVG, aspecto de papel: por stdout o `{ map, svg }`; con un archivo, su ruta o `{ map, file }` |

- `maps`: `{ id, name, kind?, description?, revision, nodes, links, warnings }`, los tres últimos números,
  por nombre y luego id. `problems`: los mapas excluidos, `{ file, message }`. Un proyecto sin mapas
  responde con una lista vacía y sale con 0. `list_maps` acepta `offset?` y da `maps` por páginas, como abajo.
- `map`: `{ id, name, kind?, description?, revision }`. `unreadable`: los procesos que no se pudieron leer,
  como en el resumen del repositorio. `notListed`: las relaciones por encima del límite de § 4.5.
- `nodes`, en el orden del archivo, solo los dibujados: `{ id, kind, name, parent?, target?, usedBy? }`.
  `name` es lo que muestra la caja. `target` es `{ type, id, slug?, resolved }`, con `type` `process`, `map`
  o el tipo de objeto. `usedBy` es el número de § 4.4, un mínimo cuando `unreadable` no está
  vacío; los procesos están en `find_usages`. Sin geometría: eso es `export_map`.
- `links`: `{ id, from, to, name? }`. `relations`: `{ relation, from, to, drawn, labels?, moreLabels? }`, ids de
  nodo, en el orden de § 4.3, como mucho 4.000. `warnings`: los de `lintMaps` para este mapa, `{ code, node?, link?, message }`.
- En MCP las cuatro listas son `{ total, rows }` con un máximo de 500 filas, `section` y `offset` para las
  siguientes. Como hoy en `get_repository_summary`, una página de más de 9 MB se parte a la mitad hasta que
  cabe, y la llamada se rechaza solo cuando no cabe una fila. `total` cuenta las filas que se pueden pedir,
  así que `notListed` no está en él. Un SVG de más de 9 MB se rechaza con `saveTo` como salida. La CLI
  escribe las listas enteras.
- Un id que no es de un mapa cargado sale con 1 (`LILA-NO-MAP`); un mapa nunca se busca por nombre, que
  puede repetirse.
- **Lo que ya existe sigue al campo y al índice:** `catalog create|update` aceptan `--depends-on-ref <id>`
  (repetible, reemplaza la lista) y `--clear-depends-on-refs`; las herramientas MCP aceptan
  `dependsOnRefs`. `catalog usages` y `find_usages` ganan `mapUses`: con un id, una lista de `{ map, node }`,
  incluidos los destinos sin resolver de ese id; sin id, un objeto por `<type>/<id>` de los objetos del catálogo; en los dos casos
  **solo cuando hay alguno**. Crece con los nodos de los mapas, nunca con pares de ellos, y una respuesta
  MCP de más de 9 MB se rechaza. `catalog delete`, `insights object`, `insights summary` y sus herramientas
  cambian como dicen §§ 10 y 11. `lila validate` imprime el aviso nuevo del catálogo; sigue sin revisar los
  mapas.

## 15. En la app

Las vistas son componentes que tanto la interfaz actual como «Studio» (#915) pueden montar.

- **Mapa nuevo** pregunta el tipo, «Mapa de procesos» por defecto. La lista de mapas muestra el tipo junto
  al nombre.
- **La paleta** tiene una herramienta por tipo de objeto que ofrece el tipo de mapa. Abre el selector de
  catálogo de ese tipo, que permite buscar, elegir **varios a la vez** (hasta 200) y crear uno, como hace
  hoy el selector. Los elegidos se colocan en cuadrícula, en un comando del lienzo; los que ya están en el
  mapa van marcados.
- **El panel** de un nodo de objeto: nombre, color, qué muestra, con *Abrir*, *Elegir otro* y *Separar* como
  tiene un nodo de proceso; los procesos que lo usan; en un sistema, de qué depende y qué lo necesita. Las
  dependencias se editan ahí con el editor del formulario del sistema: es un cambio del **catálogo**, se
  deshace con «Deshacer el último cambio del catálogo» (en Studio, con su único Deshacer), y el panel lo
  dice.
- Enter o doble clic en un nodo de objeto abre su ficha, desde la que «En mapas» lleva a cada mapa.
- La confirmación de un borrado lista los nodos como `<nombre del mapa> › <nombre del nodo>` junto con los
  demás usos.

## 16. Compatibilidad al abrir

Se ejecutaron archivos candidatos en 2.0.0-alpha.8, 2.0.0-alpha.3 y 1.0.2: el motor, la CLI, el servidor
MCP y, en alpha.8, el código que convierte el lienzo en un archivo de mapa. Las apps no se abrieron.

| Qué | 2.0.0-alpha.8 (ejecutado) | 2.0.0-alpha.3 (ejecutado) | 1.0.2 (ejecutado) |
| --- | --- | --- | --- |
| El repositorio | Se abre | Se abre; no tiene mapas, conserva `maps/` como entradas que no conoce | Rechazado, `E-MANIFEST`, como todo archivo de versión 3; no escribe nada |
| Un mapa con `kind` | Carga y se puede editar. Tras una edición `kind` se conserva, movido después de `links` | Se conserva byte a byte | — |
| Un nodo `object` | No se dibuja, `W-MAPA-ELEMENTO`, se conserva. Mover otro nodo y guardar lo deja como estaba | Se conserva byte a byte | — |
| Editar alrededor: las escrituras de la CLI y MCP en el catálogo, un modelo y el nombre de un proceso; guardar como archivo → carpeta, carpeta → archivo, carpeta → carpeta, archivo → archivo | Todos los archivos de mapa byte a byte | Lo mismo | — |
| Borrar el grupo que contiene el nodo | El nodo conserva el `parent` de un grupo que ya no está: `W-MAPA-PADRE` en una versión más nueva, dibujado en el nivel superior | — | — |
| Borrar un objeto que solo muestra un mapa | No se rechaza: no ve el nodo. El nodo se queda, roto en una versión más nueva | Lo mismo | — |
| `dependsOnRefs` a través de la operación del formulario, la tabla, una importación de Excel, `catalog update` y MCP | Se conserva, también cuando cambia otro campo | Lo mismo (no tiene editor de tabla) | — |
| Borrar un sistema del que otros dependen | No se rechaza; el id se queda, sin resolver en una versión más nueva | Lo mismo | — |

- **Por qué `formatVersion` sigue en 1.** Uno nuevo hace que alpha.8 excluya el mapa entero
  (`map format version 2; this version understands 1. Not loaded; kept as is.` **(ejecutado)**), con sus
  nodos de proceso. RM-02 § 1.3 solo lo pide cuando un lector de la versión 1 leería mal o dañaría el
  mapa. No hace ninguna de las dos cosas: omite las cajas que no conoce, lo dice y las vuelve a escribir.
- **Por qué un tipo de nodo nuevo y no un miembro nuevo de `target`.** `{ "kind": "process", "target": {
  "object": … } }` da el mismo resultado en alpha.8 **(ejecutado)**; una caja que no es un proceso no debe
  decir que lo es.
- **Por qué la versión del repositorio sigue en 3.** Todo lo que una alpha anterior puede hacer mal acaba en
  una referencia que no se resuelve, que se conserva y se reporta. Nada se pierde ni se lee mal (RM-01
  § 1.4).
- 2.0.0-alpha.1 y alpha.2 pierden todos los mapas en algunas rutas de guardado; RM-02 § 9.3 dice cuáles, sin
  cambios.

## 17. Qué conserva cada ruta de guardado

No se guarda nada nuevo fuera de un archivo de mapa y uno de sistema, así que las reglas de RM-02 § 2.5 y
§ 9.3 y de RM-04 § 9.1 valen como están: archivo, carpeta, las cuatro direcciones de una copia,
recuperación y recarga del navegador llevan los dos archivos. Un mapa o un sistema que nadie editó
conserva sus bytes; uno editado conserva sus campos desconocidos, incluidos los de `target`.

| Operación | Mapas | Sistemas |
| --- | --- | --- |
| Cambiar el nombre de un proceso, un mapa o un objeto | No cambia ningún mapa con destino a él | — |
| Duplicar un proceso | No cambia ningún mapa; la copia es un proceso más que usa el objeto | — |
| Borrar un proceso | Sus nodos se separan (RM-02 § 7.3) | — |
| Borrar un objeto | § 10.3 | § 10.3 |
| Importar un proceso de otro repositorio (RM-01 § 3.5) | Nunca trae un mapa | Un sistema que viene con él conserva `dependsOnRefs` como está; los ids que no vinieron quedan sin resolver |

## 18. Salidas idénticas byte a byte

En un repositorio sin `kind`, sin nodos `object` y sin `dependsOnRefs`, todo son los bytes de hoy: cada
archivo del `.lila` y de la carpeta, `mapOutline`, `renderMapSvg` y las exportaciones de un mapa,
`usageIndex`, `lintMaps`, `lintCatalog`, `processTree`, fichas, resumen, RACI, resultados, el documento del
proceso y toda respuesta de la CLI y de MCP. Las excepciones son las dos columnas de la hoja `system`
(§ 12), los textos de ayuda y la lista de herramientas MCP. En un repositorio que los usa, todo mapa y todo
objeto que nadie tocó conserva sus bytes tras cada comando y herramienta que escribe.

## 19. Privacidad y entradas hostiles

- Un mapa de este contrato contiene ids, geometría y lo que el usuario escribió. No añade propietario,
  autor ni fecha.
- **Personas.** `person` nunca tiene fila (§ 7.2). **Toda salida de este contrato** que imprimiría el id de un
  destino de objeto sin resolver o de un tipo sin fila, cuando ese id es el de una persona o empieza por
  `person-`, imprime en su lugar `una persona (nombre omitido)`, las palabras de `get_object_card` hoy:
  - la caja y la alternativa en texto (§§ 3, 13), y `name`, `target.id` y el `message` de un aviso en § 14,
    donde lo mismo vale para un destino de proceso o de mapa sin resolver;
  - el resumen (§ 11.1): `missingObject.id`, y `nodeName` cuando es ese id, en el JSON, el libro, las
    exportaciones de la app y MCP. Ahí `--persons` / `includePersons` los imprime, como el resto;
  - la ficha de un sistema cuyo `dependsOnRefs` nombra una: la regla de `REFERENCE_FIELDS` cubre hoy sus ids,
    y las entradas que no son texto **deben** quedar cubiertas también.

  Solo muestran el id el panel de un nodo, la lista de problemas de la propia app y la hoja del catálogo, que
  contiene valores guardados. El dibujo de los nodos de proceso no cambia. Lo que un usuario escribe en una
  caja es suyo, como en RM-02.
- Un SVG exportado muestra los nombres de procesos, sistemas y documentos. Es su propósito; el propietario
  de un sistema y su URL no están en él.

| Entrada | Regla |
| --- | --- |
| Ids, tipos o `kind` llamados `constructor` o `__proto__` | Se consultan en `Map` o como claves propias (#762). Alpha.8 conserva un destino así como está escrito **(ejecutado)** |
| Un ciclo de `parent`, de submapas o de dependencias; una cadena de 700 sistemas | El dibujo necesita un paso por relación y nunca recorre. El informe de impacto visita cada cosa una vez, sin recursión |
| Un mapa de más de 2 MiB, 2.000 nodos o 4.000 enlaces | Se rechaza entero, RM-02 § 2.1. Un nodo de objeto cuenta como nodo |
| Un proceso en 1.000 nodos y un sistema que usa en 1.000: 1.000.000 de relaciones | Como mucho 4.000 producidas, en el dibujo y en toda lista, el resto contado (§ 4.5) |
| Un `dependsOnRefs` con muchos ids | Se lee una vez por id distinto; el mismo límite |
| Un campo con miles de rótulos entre dos cosas | 5 de 64 caracteres, el resto contado (§ 4.3, regla 2) |
| Nombres con marcado, caracteres de control o un `=` inicial | Se escapan en el SVG como todo nombre (`escapeXml`); en una hoja, la regla de #743 y RM-03 § 10 |
| Un tipo o un id usado como ruta | Nunca: se buscan en lo que se leyó |
| Trucos de ZIP, nombres que difieren en mayúsculas, nombres reservados de Windows | No existe ningún nombre de entrada nuevo. Valen RM-01 § 2.3 y RM-04 § 9.1 |

## 20. Coste

En el repositorio sintético más grande (`npm run synthetic -- --size l`: 200 procesos, 700 sistemas, 2.500
documentos, 50.000 referencias), medianas en una máquina Linux compartida de 4 núcleos, Node 22, que no es
el hardware de referencia de RM-01 § 9:

| Paso | Tiempo (ejecutado) |
| --- | --- |
| `usageIndex` del repositorio, hoy | 857 ms |
| Mitad de objetos del índice, hoy; con 5 dependencias en cada uno de los 700 sistemas | 5 ms; 7 ms |
| `mapIndex` y `lintMaps` de un mapa con 2.000 nodos (340 KB) | 4 ms; 1 ms |
| Relaciones de ese mapa, 200 procesos y 1.800 objetos: 21.588 (prototipo) | 18 ms |
| Las primeras 4.000 de 1.000.000 de relaciones y la cuenta del resto (prototipo): dos cosas en 1.000 nodos cada una; 2.000 cosas distintas | 1 ms; 102 ms |
| `renderMapSvg` del mapa; con 4.000 líneas, 1,7 MB | 12 ms; 27 ms |

Así que el coste es leer los procesos, que la app ya hace una vez tras abrir para «dónde se usa»; los mapas
**deben** compartir ese índice y nunca construir un segundo, ni reconstruirlo al mover un nodo. Un objeto lo
usan ahí como mucho 26 procesos (mediana 9), así que la lista de un panel es corta, y la de uno que usan los
200 va por páginas (§ 4.4).

**Objetivos sin medir:** un mapa con 500 nodos y 4.000 líneas de relación sigue siendo interactivo en el
lienzo (el objetivo de RM-02 § 13 para los nodos); las relaciones aparecen en 100 ms desde que el índice
está listo.

## 21. Superficie del motor (esbozo)

```ts
type MapTarget = { readonly process: string } | { readonly map: string } | { readonly type: string; readonly object: string };
// MapNode.kind gains 'object'; MapDocument gains `kind?: string`.

MAP_KINDS: Readonly<Record<string, { names; objectTypes: readonly string[] }>>;
MAP_OBJECT_TYPES: Readonly<Record<string, { names }>>;
MAP_RELATIONS: Readonly<Record<string, { from; to; source: RelationSource; names; line: 'dashed' | 'dotted'; self: boolean }>>;  // key order is § 4.3's
type RelationSource =                    // by type
  | { usage: Readonly<Record<string, readonly string[]>> }   // { system: ['systemRef'], document: ['documentRef', 'input', 'output'] }
  | { field: Readonly<Record<string, string | ((object: CatalogObject) => { type: string; id: string; label?: string }[])>> };

createMap(document, { name, description?, kind? }): MapWriteResult;
mapIndex(document): MapIndex;      // gains `objects`, and object entries in `unresolved`
interface MapRelations {
  readonly relations: readonly { relation: string; from: string; to: string; drawn: boolean; labels?: string[]; moreLabels?: number }[];  // at most 4,000
  readonly processes: ReadonlyMap<string, readonly { slug: string; relations: readonly string[] }[]>;  // by <type>/<id>; relations: BPMN tokens as in `source`; usedBy counts the processes with a token of the row `uses`, which with the rows of this document is all
  readonly partial: boolean;       // some process could not be read
  readonly notListed: number;      // over the limit of § 4.5
}
mapRelations(document, mapId, usage: UsageIndex): MapRelations;                    // § 4
renderMapSvg(document, mapId, { look?; canvas?; colors?; relations?; locale? }): string;
mapOutline(document, mapId, { relations? }?): MapOutlineItem[];
// catalog: TYPE_FIELDS.system, SETTABLE and REFERENCE_FIELDS gain dependsOnRefs; CatalogChange gains maps?.
```

## 22. Promesas que el código actual no puede cumplir

| Promesa | Hoy (leído salvo que se diga) | Tamaño |
| --- | --- | --- |
| Un borrado ve los nodos de mapa | `deleteCatalogObject` solo pregunta a `usageIndex` | S |
| Un `dependsOnRefs` que es un texto suelto se exporta como JSON | `tableCell` escribe el texto como está **(ejecutado)** | S |
| `nodeName` de un destino sin resolver oculta el id de una persona | `summaryWithoutPersons` oculta solo `process` y `missingMap`: un destino de proceso `person-ana` se ve hoy en `nodeName` **(ejecutado)**, un defecto aparte | S |
| Deshacer devuelve los mapas | `undoCatalogChange` devuelve catálogo, modelos y mediciones | M |
| Varios objetos desde un selector | `SelectorCatalogo.tsx` elige uno | M |
| Líneas en el lienzo que no son enlaces | El lienzo tiene figuras y enlaces; una capa que siga a una caja movida es nueva | M |
| Una lista mal formada en un tipo existente queda editable | Ningún campo de lista existe en los cuatro tipos A1; los campos de los demás tipos dejan el objeto en solo lectura | S |

## 23. Fuera de alcance

- Servicios, interfaces y nodos como tipos propios; intercambio con herramientas de arquitectura; DMN, casos
  de uso y modelos de conversación. Lo fija la épica.
- Productos, componentes y entidades de datos: [RM-08](PRODUCTS_AND_DATA.md), como filas (§ 7.2).
- Una relación escrita a mano entre dos objetos, atributos de una dependencia (protocolo, criticidad) y
  dependencias entre documentos.
- **Generar un mapa desde el catálogo**, y la disposición automática, RM-02 § 13. Elegir varios objetos a la
  vez (§ 15) cubre el primer mapa.
- Nodos de objeto para roles, unidades, riesgos, controles, KPI, puestos o personas.
- Editar mapas desde la CLI o MCP; mapas en el documento Word/HTML y en el visor del teléfono.
- Un ajuste del repositorio para los tipos, colores por tipo, iconos y formas distintas del rectángulo.
- Copiar un mapa, solo o con sus objetos, a otro repositorio: no existe esa importación (RM-02 § 13).

## 24. Decisiones del propietario

Cada una tiene tomado el valor reversible, así que nada bloquea.

1. **El grupo de un documento.** El grupo en que se dibuja, por mapa (por defecto), o un campo del
   documento, igual en todas partes y con una columna en Excel. Por defecto: el dibujo. Un campo se puede
   añadir después; uno ya rellenado no se puede quitar sin perder datos.
2. **Flechas dibujadas a mano hacia un objeto.** No se puede (por defecto), o se permiten como comentario.
   Por defecto: no se puede, así toda línea en un sistema es un hecho registrado. Permitirlas después no
   cambia ningún archivo.
3. **Dependencias en círculo.** Se aceptan y se dibujan (por defecto), o se rechazan al escribir como en las
   unidades.
4. **Un objeto que solo está en un mapa.** Se sigue listando sin uso, con el número de mapas (por defecto),
   o cuenta como usado.
5. **Borrar un objeto que un mapa muestra.** Listar los nodos y separarlos al confirmar (por defecto), como
   con los procesos, o rechazar hasta separar cada uno a mano.
6. **Un primer mapa hecho solo desde el catálogo.** Fuera (por defecto), o un comando de una vez que dibuje
   todos los sistemas en cuadrícula.

## 25. Entregas sugeridas (no normativo)

El motor antes que la web. Cada entrega mantiene § 18, comprobado con los archivos congelados y los mapas de
`maps-hotel.ts`.

| # | Entrega | Pruebas de aceptación |
| --- | --- | --- |
| 1 | Registro; `kind`; nodos `object` en códec, geometría, lint, texto y SVG | El ejemplo de § 8 leído, dibujado, editado y escrito; cada fila de § 9; tipo de mapa y de objeto desconocidos; 2.000 nodos |
| 2 | `dependsOnRefs`: campo, comprobaciones, lint, índice, hoja, celdas de tabla, campos de CLI y MCP | Cada fila de § 5; una exportación sin tocar se importa sin cambios; `self-reference` desde formulario, lote, hoja y CLI |
| 3 | `mapIndex.objects`; borrado seguro con mapas; `mapUses` en dónde se usa, ficha y resumen | Rechazo, `removeReferences` y `replaceWith` en dos mapas, prueba en seco, atómico con un modelo; el id de una persona en `missingObject` y `nodeName`, con y sin `--persons`; las respuestas sin mapas no cambian |
| 4 | `mapRelations`: líneas, números, límite; en SVG y texto | Cada regla de § 4.3, con una fila de prueba que tiene rótulos y permite relacionarse consigo misma; proceso ilegible; 1.000 × 1.000 nodos; el coste de § 20 |
| 5 | `lila map list` y `show`, `lila export map`, `list_maps`, `get_map`, `export_map` | CLI y MCP dan los mismos datos; páginas; regla de personas; toda entrada byte a byte tras una lectura |
| 6 | Lienzo: nodos de objeto, tipo en *Mapa nuevo* y en la lista, paleta y selector múltiple | 200 objetos en un comando y un deshacer; lienzo y SVG coinciden; teclado |
| 7 | Lienzo: relaciones, panel, alternativa en texto, *poner en el mapa* | Una relación nunca se escribe en el archivo; una caja movida lleva sus líneas; estados pendiente y parcial |
| 8 | Formulario y tabla de un sistema; diálogo de borrado; deshacer con mapas; «En mapas» de la ficha | Deshacer tras un borrado en dos mapas, rechazado tras una edición; el lienzo se vuelve a dibujar |
| 9 | Los pasos de § 11.3 en el informe de impacto | Con la entrega de RM-06, o después |

## Dónde estará el código

`packages/engine/src/project/`: `map-registry.ts` y `map-relations.ts` (nuevos), `maps.ts`,
`map-geometry.ts`, `map-index.ts`, `map-lint.ts`, `map-outline.ts`, `map-render.ts`, `usage.ts`,
`catalog.ts`, `catalog-ops.ts`, `catalog-lint.ts`, `catalog-table.ts`, `insights-*.ts`;
`packages/engine/src/project-fs/` y `cli-map.ts` (nuevo); `packages/mcp/src/server.ts`;
`apps/web/src/mapa/`.
