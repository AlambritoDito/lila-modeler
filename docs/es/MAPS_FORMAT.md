# El formato de mapas (RM-02): `maps/`, el mapa de macroprocesos dibujado

> Leer en: [English](../MAPS_FORMAT.md).

**Estado:** aceptado el 2026-12-08 (ADR-034; propuesto el 2026-12-07); el contrato del mapa de macroprocesos dibujado
(«process landscape») del lote A3. Nada de este documento está implementado salvo lo que dice
«hoy». Se apoya en [el contrato del repositorio](REPOSITORY_CONTRACT.md) (RM-01), que reservó el
nombre `maps/` (§ 1.1) y fijó la identidad de los procesos (§ 3.2) y las referencias entre modelos
(§ 3.3). Los contratos hermanos son RM-03 (`docs/CATALOG_TYPES.md`, ADR-035) y RM-04
(`docs/ATTACHMENTS.md`, ADR-036). [RM-07](MAP_KINDS.md) (ADR-040) amplía este formato con el tipo de un
mapa y los nodos que representan objetos del catálogo.

**Debe**, **no debe** y **puede** son normativos. «La app» es la app web y la de escritorio por
igual; «el motor» es `@lila-modeler/engine` (y, a través de él, la CLI y el servidor MCP).
«2.0.0-alpha.2» es la build de `origin/lote/a1-v2` (`59db7d91`); «1.0.2» es `origin/main`.

Un **mapa** es un dibujo que hace una persona: cajas para grupos de procesos (estratégicos,
misionales, de apoyo, o cualquier otra agrupación), cajas para procesos, líneas entre ellas y texto
suelto. Se guarda. No es el **árbol de procesos** (`processTree`,
`packages/engine/src/project/process-tree.ts`), que se deriva de las actividades de llamada y nunca
se guarda. La § 6 dice cómo conviven.

## 1. Dónde viven los mapas

### 1.1 Un archivo por mapa

```
maps/<id>.json        un mapa (sección 2)
```

- Un mapa es un archivo JSON directamente bajo `maps/`, en el `.lila` y en la carpeta por igual.
  `<id>` es la identidad del mapa (§ 3). Un repositorio puede tener cualquier número de mapas,
  también ninguno.
- **El manifiesto no lista los mapas.** Se descubren listando `maps/`, como los objetos de catálogo
  se descubren listando `catalog/` (RM-01 § 1.2): una lista en el manifiesto haría que cada mapa
  nuevo tocara el único archivo que toca también cualquier otra edición.
- **Nada dice cuál es «el» mapa.** La app lista los mapas por `name` y luego por `id` (orden de
  puntos de código). Un mapa al que no apunta ningún nodo de otro mapa (§ 2.3) es una *raíz*; la
  app abre la primera raíz cuando el usuario pide «el mapa». Cuando no hay raíz (a todos los mapas
  les apunta alguno, lo que exige un ciclo, § 8.3), abre el primer mapa de ese mismo orden: menor
  `name`, luego menor `id`. No se guarda ningún puntero (§ 14, decisión 4).
- Solo `maps/<nombre>.json` a un nivel de profundidad es un mapa. Cualquier otra entrada bajo
  `maps/` (una ruta más profunda, un archivo que no termina en `.json`) se conserva en silencio y
  nunca se lee, como toda entrada bajo un nombre reservado hoy (`readOtherEntry` en
  `packages/engine/src/project/lila.ts`). Los restos `*.tmp-*`, `*.prev-*` y `*.lock` son basura
  (RM-01 § 1.4).
- Un mapa no lleva bytes de archivo. Lo que necesite un archivo (una imagen de fondo, un logo)
  referenciaría un objeto `document` por id según RM-04; la versión 1 del formato de mapa no tiene
  ese campo (§ 13).

### 1.2 Versión del repositorio

**Un repositorio que tiene un mapa es versión 3**, y la versión del repositorio se queda en 3: este
contrato no añade una versión 4.

- Escribir el primer mapa convierte un repositorio de versión 1 o 2 en versión 3, con la misma
  confirmación única que pide hoy el primer objeto de catálogo (`upgradeQuestion` en
  `apps/web/src/catalogUpgrade.ts`). `formatVersionOf` (`packages/engine/src/project/upgrade.ts`)
  debe responder 3 para un documento que tiene un mapa, legible o no.
- La versión 3 es además lo que hace posibles las referencias de un mapa: los ids de proceso solo
  existen en un manifiesto de versión 3 (RM-01 § 1.2). Un repositorio de versión 1 o 2 recibe ids
  de proceso nuevos en cada apertura, así que un `maps/` hecho a mano en uno nunca puede resolver
  sus destinos de proceso (§ 9.2).
- Por qué no una versión 4: la § 9 muestra que 2.0.0-alpha.2 conserva un mapa byte a byte en cada
  guardado del mismo contenedor y nunca edita dentro de él, así que la regla de RM-01 § 1.4 («una
  versión nueva solo si un lector anterior, al editar a su alrededor, lo corrompería») no la pide.
  Los caminos de guardado en los que alpha.2 *pierde* un mapa están en la § 9.3, con la regla que
  se sigue de ellos: no se publica ninguna build que lea la versión 3 hasta que estén cerrados.

### 1.3 La versión de formato del propio mapa

Cada mapa lleva `formatVersion` (§ 2.1). Este documento especifica `1`.

- Un lector que encuentra un `formatVersion` que no conoce (2 o más) **rechaza solo ese mapa**: el
  mapa se excluye, se explica en `problems` (§ 8.1) y se conserva byte a byte, como un archivo de
  catálogo que no se pudo leer (RM-01 § 2.4). El repositorio se abre; los demás mapas y procesos
  funcionan.
- No rechaza el repositorio: un mapa dibujado con una build más nueva no debe dejar a nadie fuera
  de sus procesos.
- **«Conservado byte a byte» vale en todo camino de guardado**, incluidos un cambio de contenedor,
  *Guardar como*, la recuperación y una recarga del navegador. Eso descansa en el prerrequisito de
  la § 9.3 y **es falso hasta que se entregue**: esta regla es toda la historia de compatibilidad
  hacia delante del formato de mapa, así que no se construye código de mapas antes que él.
- Un nodo de otro mapa que apunta al mapa excluido se muestra sin resolver (§ 8.2). No se le puede
  enlazar nada y no se puede borrar desde la app, porque esta build no sabe qué contiene.
- Un formato posterior toma un `formatVersion` nuevo solo cuando un lector de la versión 1 que
  conserva los campos desconocidos (§ 2.5) aun así leería mal o dañaría el mapa; los campos
  opcionales nuevos no lo requieren.

## 2. Esquema

### 2.1 El mapa

| Campo | Tipo | Obligatorio | Significado |
| --- | --- | --- | --- |
| `formatVersion` | entero | sí | `1`. § 1.3. |
| `id` | cadena | sí | La identidad (§ 3); debe ser igual al nombre del archivo sin `.json`. |
| `name` | cadena | sí | Lo que muestra la interfaz. No vacío tras recortar. No es clave ni único. |
| `description` | cadena | no | Texto plano. |
| `kind` | cadena | no | De qué es el mapa; ausente en un mapa de procesos. [RM-07](MAP_KINDS.md) § 2. |
| `revision` | entero ≥ 1 | sí | 1 al crearse, +1 en cada guardado que cambia el contenido del mapa, como en los objetos de catálogo (RM-01 § 5.4). |
| `nodes` | arreglo de nodos (§ 2.2) | sí | Puede estar vacío. El orden del arreglo es el orden de pintado **entre hermanos** (§ 2.2). |
| `links` | arreglo de enlaces (§ 2.4) | sí | Puede estar vacío. Se pintan sobre todos los nodos, en el orden del arreglo. |

Sin marcas de tiempo ni autor, por las razones de RM-01 § 2.1. Sin tamaño de lienzo: la extensión
es la caja que envuelve los nodos y los puntos de quiebre.

**Límites.** Un archivo de mapa tiene como máximo 2,097,152 bytes (2 MiB) y contiene como máximo
2,000 nodos y 4,000 enlaces; toda coordenada `x`, `y` y de punto de quiebre está dentro de
±1,000,000, y todo `width` y `height` es como máximo 1,000,000. Un mapa que pasa cualquiera de
ellos se **rechaza entero**: se excluye, se explica en `problems` (§ 8.1) y se conserva byte a
byte. Los escritores nunca producen uno: el editor rechaza el gesto que cruzaría un límite.

### 2.2 Nodos

| Campo | Tipo | Obligatorio | Clases | Significado |
| --- | --- | --- | --- | --- |
| `id` | cadena | sí | todas | Único dentro del mapa (§ 3). |
| `kind` | cadena | sí | todas | `group`, `process`, `label` u `object` ([RM-07](MAP_KINDS.md) § 3). |
| `name` | cadena | ver abajo | todas | Texto plano; admite saltos de línea. |
| `x`, `y` | número finito | sí | todas | Esquina superior izquierda, en unidades de mapa, en el sistema de coordenadas del mapa (no relativa al padre). |
| `width`, `height` | número finito > 0 | sí | todas | Tamaño en unidades de mapa. |
| `parent` | cadena | no | todas | Id de un nodo `group` del mismo mapa que contiene a este nodo. |
| `color` | cadena | no | `group`, `process`, `object` | Un token de color (§ 2.6). |
| `category` | cadena | no | `group` | `management`, `core` o `support`. |
| `target` | objeto | no | `process`, `object` | Lo que el nodo representa (§ 2.3; en `object`, [RM-07](MAP_KINDS.md) § 3). |

- **`group`** — un contenedor: una franja o caja que contiene procesos, etiquetas y otros grupos.
  Así se dibuja «estratégicos / misionales / de apoyo»; `category` dice cuál de ellos es un grupo
  (`management`, `core`, `support`), para la alternativa en texto y para filtros posteriores. Un
  grupo sin `category` es una agrupación libre. Un valor distinto de los tres se conserva y se
  trata como ausente.
- **`process`** — una caja que representa un proceso o un macroproceso. Con `target` abre aquello a
  lo que apunta; **sin él es un marcador de posición**: un macroproceso que todavía no tiene modelo,
  o cuyo modelo vive en otra parte. Un marcador de posición es un estado normal, no un problema, y
  no recibe ningún diagnóstico.
- **`label`** — texto suelto. Nunca tiene destino y no puede ser extremo de un enlace.
- **`name`** es obligatorio y no vacío en `label`. En `group` y en un `process` sin destino es
  opcional (una caja sin nombre se dibuja vacía). En un `process` **con** destino, `name`
  normalmente está **ausente** y el nodo muestra el nombre actual del proceso o del mapa al que
  apunta, resuelto al dibujarlo — así un renombrado se ve en todas partes sin tocar el mapa. Un
  escritor guarda `name` en un nodo con destino solo cuando el usuario tecleó una etiqueta propia,
  y nunca copia en él el nombre del destino.
- **Las unidades de mapa** son las del DI de BPMN: una unidad es un píxel CSS al 100 % de zoom, x
  crece hacia la derecha e y hacia abajo.
- **Números.** Los lectores aceptan cualquier número finito dentro de los límites de la § 2.1,
  fracciones incluidas. Un mapa que nadie editó se conserva byte a byte (§ 2.5), así que sus
  fracciones se quedan. **Cuando un mapa se edita, el archivo entero se reescribe en forma
  canónica y toda coordenada `x`, `y`, `width`, `height` y de punto de quiebre se redondea con
  `Math.round` a un entero** — también en los nodos que la edición no tocó; un `width` o `height`
  que redondearía a 0 pasa a 1. La primera edición de un mapa con fracciones mueve por tanto sus
  nodos menos de una unidad, una sola vez.
- **Un campo que pertenece a otra clase** (`target` en un grupo, `color` o `category` en una
  etiqueta, `category` en un proceso) se conserva y se ignora. No es un fallo.
- **El anidamiento** es `parent`. La geometría sigue siendo absoluta, como en el DI de BPMN: mover
  un grupo reescribe el `x`/`y` de sus descendientes en el mismo comando. Un lector no exige que un
  hijo quede dentro del rectángulo de su padre (una edición a mano puede dejarlo fuera); el editor
  lo mantiene dentro.
- **El orden de pintado es jerárquico.** Los descendientes de un nodo (por `parent`) se pintan
  directamente encima de él, antes que cualquier otra cosa que venga después. Entre hermanos —
  nodos con el mismo `parent`, o las raíces — **el orden del arreglo es el orden de pintado**, de
  atrás hacia delante. El orden es por tanto un recorrido en profundidad: cada raíz en el orden
  del arreglo, cada una seguida de sus hijos en el orden del arreglo, y así sucesivamente. Los
  enlaces se pintan encima de todos los nodos, en el orden del arreglo. Es lo que hace un lienzo
  de diagram-js (los gráficos de un hijo viven en la capa de su padre), y `renderMapSvg` debe
  hacer lo mismo (§ 11).
  - Un hijo que precede a su padre en el arreglo se pinta encima de su padre como cualquier hijo;
    su posición en el arreglo solo lo ordena entre sus hermanos. Sin diagnóstico.
  - Un escritor nunca reordena el arreglo por su cuenta. «Traer al frente» y «enviar al fondo»
    mueven el nodo **solo entre sus hermanos**; sus descendientes siguen por la regla y no se
    mueven en el arreglo. Un nodo que cambia de padre conserva su posición en el arreglo. Un nodo
    nuevo se añade al final.
  - Un nodo cuyo `parent` se ignora (`W-MAPA-PADRE`, § 8.2) es una raíz para esta regla.
- **Forma.** Todo nodo es un rectángulo de esquinas rectas, en la app y en toda exportación. La
  regla de radio cero de la app (`apps/web/src/modernist.test.tsx`) vale para el mapa como para el
  resto de la interfaz. En la versión 1 no existe ningún campo de forma, fuente, borde o estilo de
  línea (§ 14, decisión 1).

### 2.3 A qué apunta un nodo de proceso

`target` es un objeto con **exactamente uno** de estos miembros:

| Miembro | Valor | Significado |
| --- | --- | --- |
| `process` | id de proceso | El proceso con ese `processes[].id` en el manifiesto (RM-01 § 3.2). La referencia de RM-01 § 3.3 al proceso mismo. |
| `map` | id de mapa | Otro mapa del mismo repositorio: un submapa que detalla este nodo. |

- **Siempre un id, nunca un slug, un id de proceso BPMN o un nombre.** El slug es una ruta y el id
  de proceso BPMN puede repetirse (RM-01 § 3.2).
- Un campo con un miembro, en vez de dos campos opcionales, para que «un nodo con dos destinos» no
  se pueda escribir: activar un nodo siempre significa una sola cosa.
- Un miembro cuyo valor es una cadena fuera de la gramática de ids de la § 3 (`"Process_1"`, un
  slug con una mayúscula) es un destino bien formado que **no se resuelve a nada**: queda sin
  resolver, con el mismo aviso que un id que no coincide con nada (§ 8.2). Un valor que no es una
  cadena es un campo de tipo equivocado (`W-MAPA-ELEMENTO`).
- `element` (RM-01 § 3.3: un elemento dentro del proceso) y `version` (identidad de liberación,
  fase 7) quedan reservados. Un escritor de la versión 1 no los crea; un lector los conserva y los
  ignora.
- **El mismo proceso puede ser destino de cualquier número de nodos**, en un mapa o en varios. El
  mismo mapa también. Sin diagnóstico.
- Un nodo `process` no referencia objetos de catálogo; un nodo `object` sí ([RM-07](MAP_KINDS.md) § 3). Ningún nodo
  tiene campo de dueño, rol o unidad (§ 13).

### 2.4 Enlaces

| Campo | Tipo | Obligatorio | Significado |
| --- | --- | --- | --- |
| `id` | cadena | sí | Único dentro del mapa, en el mismo espacio de nombres que los ids de nodo (§ 3). |
| `kind` | cadena | sí | `flow`. |
| `from` | cadena | sí | Id de un nodo `process` o `group` de este mapa. |
| `to` | cadena | sí | Id de un nodo `process` o `group` de este mapa, distinto de `from`. |
| `name` | cadena | no | Texto plano dibujado junto al punto medio de la línea. |
| `waypoints` | arreglo de `{ "x": número, "y": número }` | no | Puntos de quiebre entre los dos extremos, en orden, en unidades de mapa. |

- Un `flow` es una línea dirigida con punta de flecha en `to`: «la salida de este alimenta a
  aquel». Es la única clase en la versión 1 (§ 14, decisión 6). Dos nodos pueden unirse con varios
  enlaces.
- **Un enlace es un dibujo.** No es un flujo de secuencia, ni una llamada, ni una dependencia que
  el motor conozca. Nunca llega a la simulación, al árbol de procesos, al índice de uso del
  catálogo ni a ninguna validación de un proceso (§ 6).
- **Trazo (normativo, para que todo renderizador dibuje la misma línea).** Sean *A* y *B* los
  centros de los rectángulos de `from` y `to`, y *W₁ … Wₖ* los puntos de quiebre **tal como están
  guardados** (k puede ser 0). Un rectángulo incluye su borde.
  1. El enlace **no se dibuja** cuando el rectángulo de `from` contiene a *B* o el rectángulo de
     `to` contiene a *A* (esto cubre un enlace entre un grupo y un nodo dentro de él).
  2. El inicio *S* es el punto donde la semirrecta desde *A* por el punto siguiente (*W₁*, o *B*
     cuando k = 0) corta el borde del rectángulo de `from`. El final *E* es el punto donde la
     semirrecta desde *B* por el punto anterior (*Wₖ*, o *A* cuando k = 0) corta el borde del
     rectángulo de `to`. Cada uno es único. Cuando el punto siguiente o anterior *es* el centro,
     no hay dirección y el enlace no se dibuja.
  3. La polilínea es *S*, *W₁ … Wₖ*, *E*. Los puntos de quiebre nunca se mueven, se descartan ni
     se recortan, ni siquiera uno que quede dentro de alguno de los rectángulos.
  4. Con k = 0, cuando *S* no está estrictamente más cerca de *A* que *E* (los rectángulos se
     solapan a lo largo de la línea), no queda nada y el enlace no se dibuja.
  Un enlace que no se dibuja por las reglas 1, 2 o 4 se reporta (`W-MAPA-ENLACE`, § 8.2) y se
  conserva en el archivo. Los extremos nunca se guardan; la punta de flecha apunta a lo largo del
  último segmento hacia *E*.
- Un enlace no tiene color propio en la versión 1.

### 2.5 Escritura canónica y campos desconocidos

- Un mapa se escribe como JSON con sangría de dos espacios y salto de línea final, como los
  escenarios y los objetos de catálogo.
- Los campos conocidos van primero, en el orden de las tablas de arriba (en `target`: su único
  miembro, o `type` y `object`; en un punto de quiebre: `x`, `y`). **Los campos que un escritor no conoce se
  conservan**, después de los conocidos, en su orden original — en el mapa, en cada nodo, en cada
  enlace y dentro de `target`.
- `nodes` y `links` se escriben en el orden del arreglo; un escritor nunca los ordena (el orden es
  significado en los nodos, y orden de creación en los enlaces).
- **Los campos desconocidos conservan su orden se llamen como se llamen.** Un campo llamado
  `__proto__` o `constructor`, y las claves con forma de entero (`"10"`, `"2"`), se conservan como
  cualquier otro, en el orden que tenía el archivo. Por eso una implementación **no puede guardar
  un mapa, un nodo, un enlace o un `target` en un objeto plano de JavaScript** para llevar sus
  campos desconocidos: un objeto plano mueve al frente las claves con forma de entero, y asignar
  `__proto__` fija el prototipo en vez de un campo (#762). Los guarda como una lista ordenada de
  nombre y valor (§ 15.2).
- Una reescritura es completa: cuando cambia cualquier parte de un mapa, el archivo se escribe en
  forma canónica de arriba abajo (campos conocidos primero, números redondeados como dice la
  § 2.2).
- **Un mapa que no cambió se escribe con los bytes con los que se leyó**, en el archivo y en la
  carpeta, como los objetos de catálogo (`encodeLila`; `catalogObjectFiles` en `projectIO.ts`). Un
  mapa formateado a mano no se reformatea hasta que alguien lo edita. Los bytes originales viven
  junto al documento, como los de los objetos de catálogo, así que esto también descansa en el
  prerrequisito de la § 9.3.
- **Orden en el archivo.** Después de los adjuntos, los mapas se escriben ordenados por nombre de
  entrada junto con las entradas conservadas (RM-01 § 1.5), de modo que `maps/…` queda donde
  2.0.0-alpha.2 ya lo escribe y un archivo intacto que contiene mapas son los mismos bytes con
  ambas builds. Dos guardados del mismo repositorio siguen dando bytes idénticos.
- **Carpeta.** Un guardado escribe los archivos de mapa que cambiaron, elimina el archivo de un
  mapa borrado en la sesión — solo un archivo que esta build leyó como mapa — y deja intacto
  cualquier otro archivo bajo `maps/`. Las escrituras de mapas van en el mismo
  `commitWithRollback` que los objetos de catálogo, antes del manifiesto (RM-01 § 7).

### 2.6 Colores y temas

- `color` es un **token**, no un valor de color. Los ocho nombres persistidos están en inglés y
  son estables; la tabla es normativa y vive **en el motor**, para que `renderMapSvg` y el editor
  dibujen los mismos colores:

  | Token | Relleno | Trazo, lienzo claro | Trazo, lienzo oscuro | Texto |
  | --- | --- | --- | --- | --- |
  | `blue` | `#BBDEFB` | `#0D4372` | `#64B5F6` | `#0D4372` |
  | `green` | `#C8E6C9` | `#205022` | `#81C784` | `#205022` |
  | `yellow` | `#FFF59D` | `#5F4B00` | `#FFF176` | `#5F4B00` |
  | `orange` | `#FFE0B2` | `#6B3C00` | `#FFB74D` | `#6B3C00` |
  | `red` | `#FFCDD2` | `#831311` | `#E57373` | `#831311` |
  | `purple` | `#E1BEE7` | `#5B176D` | `#CE93D8` | `#5B176D` |
  | `teal` | `#B2DFDB` | `#004D40` | `#4DB6AC` | `#004D40` |
  | `grey` | `#E0E0E0` | `#424242` | `#BDBDBD` | `#424242` |

  Los valores son los de la paleta que ofrece hoy el lienzo BPMN (`COLORES` en
  `apps/web/src/colores.ts`: `azul`, `verde`, `amarillo`, `naranja`, `rojo`, `morado`, `turquesa`,
  `gris`, en ese orden; `fill`, `stroke`, `strokeOscuro`). Esa paleta vive en `apps/web`, tiene ids
  en español y nunca se persiste — BPMN guarda valores hexadecimales en el DI — así que la tabla
  del motor es nueva (§ 15.2). El relleno es el mismo en ambos lienzos; el texto es el trazo del
  lienzo claro en ambos, porque el relleno que tiene detrás no cambia. El aspecto de papel y el
  visor para teléfonos son lienzos claros; a un renderizador se le dice sobre qué lienzo dibuja y
  nunca lo adivina a partir de un color.
- **Un mapa nunca guarda un color del tema**, un valor hexadecimal, una variable CSS o una fuente.
  Un nodo sin `color` se dibuja con los tokens de diagrama del tema (`diagram.fill`,
  `diagram.stroke`, `diagram.label`; `apps/web/src/theme/tokens.ts`), así que sigue al tema. Un
  nodo con `color` se dibuja con el relleno y el trazo de esa entrada de la paleta, como un
  elemento BPMN coloreado hoy.
- Un token que esta build no conoce se conserva y se dibuja como si no estuviera.
- Una exportación en papel (§ 11) usa el aspecto de papel: relleno blanco y trazo y texto negros en
  los nodos sin `color`, la entrada de la paleta en los demás.

### 2.7 Un ejemplo completo

`maps/map-h0t3lm4pr00t.json`, un mapa del repositorio sintético «Hotel»
(`packages/engine/test/project/fixtures/hotel.ts`; [política de ejemplos](EXAMPLES_POLICY.md)):

```json
{
  "formatVersion": 1,
  "id": "map-h0t3lm4pr00t",
  "name": "Hotel",
  "description": "Macroprocesses of the hotel.",
  "revision": 3,
  "nodes": [
    { "id": "node-m4n4g3m3nt01", "kind": "group", "name": "Management", "x": 40, "y": 40,
      "width": 760, "height": 140, "category": "management" },
    { "id": "node-pl4nn1ng0001", "kind": "process", "name": "Plan the season", "x": 80, "y": 80,
      "width": 160, "height": 60, "parent": "node-m4n4g3m3nt01" },
    { "id": "node-c0r3gr0up001", "kind": "group", "name": "Guest stay", "x": 40, "y": 220,
      "width": 760, "height": 160, "category": "core", "color": "blue" },
    { "id": "node-ch3ck1n00001", "kind": "process", "x": 80, "y": 270, "width": 160, "height": 60,
      "parent": "node-c0r3gr0up001", "target": { "process": "process-h1chk1n0a2b3" } },
    { "id": "node-ch3ck0ut0001", "kind": "process", "x": 320, "y": 270, "width": 160,
      "height": 60, "parent": "node-c0r3gr0up001", "target": { "process": "process-h3chk0ut6d7e" } },
    { "id": "node-b4ck0ff1c301", "kind": "process", "name": "Back office", "x": 560, "y": 270,
      "width": 160, "height": 60, "parent": "node-c0r3gr0up001",
      "target": { "map": "map-b4ck0ff1c3x9" } },
    { "id": "node-n0t3l4b3l001", "kind": "label", "name": "Draft for the 2027 season", "x": 40,
      "y": 400, "width": 240, "height": 24 }
  ],
  "links": [
    { "id": "link-1n2out000001", "kind": "flow", "from": "node-ch3ck1n00001",
      "to": "node-ch3ck0ut0001" },
    { "id": "link-out2b4ck0001", "kind": "flow", "from": "node-ch3ck0ut0001",
      "to": "node-b4ck0ff1c301", "name": "invoice", "waypoints": [{ "x": 520, "y": 250 }] }
  ]
}
```

«Plan the season» es un marcador de posición; «Check-in» y «Check-out» muestran los nombres de sus
procesos; «Back office» abre el submapa `maps/map-b4ck0ff1c3x9.json`, cuyos nodos apuntan a
«Billing» (`process-h2b1ll1ng4c5`) y «Archive» (`process-h4arch1v8f9g`). El ejemplo se muestra
plegado para leerlo; un escritor pone cada campo en su propia línea.

## 3. Ids válidos

| Id | Gramática | Se genera como | Ámbito |
| --- | --- | --- | --- |
| Id de mapa | `^[a-z0-9][a-z0-9-]{0,63}$` (RM-01 § 2.3, `isCatalogId`) | `map-<12 caracteres de [0-9a-z]>` | Los mapas del repositorio |
| Id de nodo, id de enlace | la misma gramática | `node-<12…>`, `link-<12…>` | Un mapa; nodos y enlaces comparten el espacio de nombres |
| Id de proceso (en `target.process`) | la misma gramática | `process-<12…>` (RM-01 § 3.2, `newProcessId`) | El manifiesto |

- **Generados, nunca derivados del nombre, nunca cambiados.** Un renombrado cambia solo `name`. Los
  ids salen de `crypto.getRandomValues`, como en `newCatalogId`. Un duplicado de un mapa recibe un
  id de mapa nuevo; sus ids de nodo y de enlace pueden quedarse, porque son locales al mapa.
  Importar un mapa desde otro repositorio queda fuera de alcance (§ 13).
- Los ids de mapa son su propio espacio de nombres: un id de mapa puede coincidir con un id de
  catálogo o de proceso sin ambigüedad, porque cada campo de referencia dice a qué apunta. El
  prefijo `map-` hace que en la práctica no ocurra.
- Los escritores nunca crean un mapa cuyo id sea un nombre reservado de Windows (`con`, `nul`,
  `com1`…; `isAdoptableId`). Un lector que encuentra uno lo lee.
- Un archivo `maps/<nombre>.json` cuyo `<nombre>` no cumple la gramática (`maps/Hotel.json`,
  `maps/__proto__.json`) **no es un mapa**: se excluye, se explica en `problems` (§ 8.1) y se
  conserva byte a byte. Nunca se descarta sin diagnóstico, que es lo que #762 reporta para
  `catalog/unit/__proto__.json`.

**Ids iguales a miembros de `Object.prototype` (#762).** De `constructor`, `__proto__`, `toString`,
`hasOwnProperty` y `valueOf`, la gramática solo admite **`constructor`** (letras minúsculas);
`__proto__` tiene guiones bajos y los otros tres tienen mayúsculas, así que se rechazan como
cualquier id fuera de la gramática. `constructor` es por tanto un id **válido** de mapa, de nodo,
de enlace y de destino, y debe comportarse como cualquier otro:

- `maps/constructor.json` es un mapa; un nodo puede llamarse `constructor`; `{ "process":
  "constructor" }` es un destino bien formado que se resuelve o queda sin resolver como cualquier
  otro.
- **Las implementaciones no deben buscar ids en objetos planos.** Los índices por id de mapa, de
  nodo, de enlace o de proceso son un `Map`, o un objeto sin prototipo leído con `Object.hasOwn`,
  como hacen hoy `usageIndex` y `newExtras`. `maps[id]` sobre un `{}` es un defecto.
- La aceptación de la entrega del motor incluye un fixture con un mapa `constructor`, un nodo
  `constructor` y un destino `{ "process": "constructor" }`, leído, validado, indexado, renderizado
  y vuelto a escribir.

Verificado ejecutando 2.0.0-alpha.2: un archivo con `maps/constructor.json` y
`maps/__proto__.json` se lee, y ambas entradas se vuelven a escribir byte a byte (§ 9.4).

## 4. Reglas de lectura

- Un archivo de mapa que no es JSON, no es un objeto, carece de un campo obligatorio de la § 2.1,
  tiene un campo del tipo equivocado, cuyo `id` difiere del nombre de su archivo, cuyo
  `formatVersion` no es `1`, o que pasa un límite de la § 2.1, se **excluye y se explica** en
  `problems` y se **conserva byte a byte** — nunca se reescribe, nunca lo borra un guardado, en
  ningún camino de guardado (dado el prerrequisito de la § 9.3).
- Un fallo dentro de un nodo o de un enlace **no** excluye el mapa. El elemento lo reporta el lint
  (§ 8.2), no se dibuja y **se conserva en el archivo** en su sitio: un escritor que guarda el mapa
  lo vuelve a escribir sin cambios. Esto cubre un campo ausente o de tipo equivocado, un `kind`
  desconocido, un `target` sin miembro o con los dos, y un id que repite uno anterior del mismo
  mapa (gana el primero).
- Los mapas son pequeños y se cargan enteros al abrir, con el catálogo (RM-01 § 5.1).
- Un symlink bajo `maps/` en una carpeta se excluye y se reporta, como bajo `catalog/`
  (`readCatalog` en `projectIO.ts`).

## 5. Navegación

La aceptación del roadmap para esta capacidad es *navegar macroproceso → proceso → actividad*.

- **Activar** un nodo (doble clic, o Intro sobre el nodo seleccionado) con `target.process` abre
  ese proceso en el lienzo, exactamente como lo haría su pestaña. Con `target.map` abre el submapa.
  Un marcador de posición, un grupo y una etiqueta no hacen nada al activarse.
- **Macroproceso → proceso → actividad**: el mapa (o una cadena de submapas) lleva a un nodo de
  proceso; activarlo abre el diagrama BPMN, donde están las actividades. Un mapa no apunta
  directamente a una actividad en la versión 1 (`element` está reservado, § 2.3).
- **Volver.** Tras llegar desde un mapa, la app ofrece un paso atrás a ese mapa, como hace hoy tras
  seguir una actividad de llamada (`origen` en `apps/web/src/App.tsx`). A través de submapas, el
  camino de vuelta es el rastro de mapas abiertos en esta sesión. El rastro es estado de sesión,
  nunca se guarda.
- **De un proceso a sus mapas.** El «usado en» de un proceso lista los nodos que apuntan a él
  (§ 7), cada uno clicable: abre el mapa y selecciona el nodo.
- Un destino sin resolver (§ 8.2) no navega; el nodo dice qué falta.

## 6. El mapa y el árbol de procesos derivado

`processTree(document)` existe hoy: un árbol **derivado** de las actividades de llamada
(`calledElement`), con las rutas «usado en» de cada proceso, que muestra
`apps/web/src/ProcessTree.tsx`. Nunca se guarda. El mapa **se dibuja y se guarda**. Conviven con
estas reglas:

- **Dicen cosas distintas.** El árbol dice *qué proceso llama a cuál*, un hecho de los modelos. El
  mapa dice *cómo decide la organización presentar sus procesos*, una opinión de su autor. Ninguno
  es fuente del otro.
- **El mapa nunca alimenta al árbol.** `processTree` solo lee modelos. Un enlace en un mapa no crea
  una llamada; el `parent` de un nodo no convierte un proceso en subproceso.
- **El árbol nunca edita el mapa.** Añadir o quitar una actividad de llamada no cambia ningún
  archivo de mapa.
- **Ningún diagnóstico los compara.** Un enlace A → B en un mapa sin una llamada de A a B no es un
  aviso, y tampoco lo es una llamada que ningún mapa dibuja. No pueden contradecirse porque ninguna
  regla los relaciona.
- **Nada se guarda dos veces.** Un mapa no guarda qué proceso llama a cuál, ni el nombre de un
  proceso, ni su slug; el árbol no guarda posiciones. Lo único que un mapa guarda de un proceso es
  su id (decisión 3 del brief: una relación vive en un solo lugar).
- **En la interfaz** ambos están al alcance y ninguno sustituye al otro. El «usado en» de un
  proceso muestra quién lo llama (derivado) y sus nodos de mapa (guardado) como dos listas
  separadas.
- Un mapa puede *crearse a partir* del árbol más adelante (un nodo por proceso, dispuestos
  automáticamente). Eso es un generador, una copia de una sola vez que luego pertenece al usuario,
  y queda fuera de alcance aquí (§ 13).

## 7. El índice de mapas y el borrado seguro

### 7.1 El índice de mapas

Una función pura del motor, `mapIndex(document)`, **derivada y nunca persistida**, como el índice
de uso (RM-01 § 4):

- para cada id de proceso, los nodos que apuntan a él: `{ "map": <id de mapa>, "node": <id de
  nodo> }`, en orden de mapa (por id) y luego de nodo;
- para cada id de mapa, los nodos de otros mapas (o del mismo) que apuntan a él, con la misma
  forma;
- los destinos sin resolver (§ 8.2), los mapas raíz (§ 1.1) y los nodos que cierran un ciclo
  (§ 8.3);
- por cada objeto del catálogo, los nodos que lo muestran ([RM-07](MAP_KINDS.md) § 10.1).

Es una función aparte, no un miembro nuevo de `UsageIndex`: mostrar un objeto en un mapa no es usarlo,
así que `usageIndex` no cambia (§ 10); «dónde se usa» y el borrado seguro leen los dos
([RM-07](MAP_KINDS.md) § 10). El «dónde se usa» a nivel de proceso no existe hoy — `usage.ts` solo indexa
objetos de catálogo, y los llamadores salen de `processTree` — así que este es el primer índice
con clave por id de proceso.

### 7.2 Renombrar

Renombrar un proceso o un mapa escribe la entrada de ese proceso en el manifiesto, o el archivo de
ese mapa. Ningún otro mapa cambia: un nodo con destino guarda un id y muestra el nombre actual
(§ 2.2).

### 7.3 Borrar un proceso que un mapa muestra

Hoy la app borra un proceso tras una confirmación que menciona sus escenarios y corridas
(`borrarProceso` en `App.tsx`, el diálogo de `PestanasProcesos.tsx`) y no comprueba ninguna
referencia; el `deleteLilaProcess` del motor (`packages/engine/src/project-fs/manage.ts`) se niega
cuando otro proceso llama al que se borra.

**Una sola regla, para la app y para los agentes por igual** (RM-01 § 3.4):

- Borrar un proceso al que apunta un mapa legible se **rechaza** con `E-PROCESO-EN-USO` (en el
  motor, `LILA-PROCESS-IN-USE`) y la lista de sus usos, cada uno como `<id de mapa>/<id de nodo>`,
  **salvo que quien llama pase `removeReferences`**. En un rechazo no se escribe nada.
- Con `removeReferences`, el proceso se borra **y se quita `target` de esos nodos en la misma
  escritura**: pasan a ser marcadores de posición que conservan su lugar, tamaño y color, y cada
  uno toma como `name` el último nombre del proceso cuando no tenía uno, para que la caja siga
  siendo legible. No se deja a propósito ningún destino sin resolver.
- `removeReferences` desvincula **solo nodos de mapa**. El rechazo existente cuando otro proceso
  llama al que se borra (actividades de llamada) sigue en pie y esta opción no lo anula.
- **No hay `replaceWith`** para procesos: apuntar todos los nodos a otro proceso no es una
  operación masiva con sentido sobre un dibujo. El usuario vuelve a apuntar los marcadores de
  posición uno por uno.
- **En la app**, la confirmación lista los nodos y *es* esa opción: confirmar llama al borrado con
  `removeReferences`; cancelar no cambia nada (§ 14, decisión 3).
- **`deleteLilaProcess`** — y a través de él `lila process delete` y el `delete_process` del MCP —
  recibe la misma opción y el mismo código. Así un agente siempre puede borrar un proceso que
  muestran los mapas, sin una herramienta que escriba mapas.
- Los usos dentro de un mapa que esta build excluyó (un `formatVersion` más nuevo, un archivo roto)
  no le son visibles. Borrar el proceso deja esos destinos sin resolver, y la build que lee el mapa
  los muestra así. Es la última regla de RM-01 § 3.4, sin cambios.

Dos cosas dichas con honestidad:

- El rechazo de hoy por los llamadores en `deleteLilaProcess` es un **`Error` sin código** con un
  mensaje localizado (`manageProcessCalled`). `E-PROCESO-EN-USO` es el primer código estable en ese
  camino; el rechazo por llamadores conserva su texto y puede tomar el mismo código la próxima vez
  que se toque, cosa que este contrato no exige.
- RM-01 § 3.4 pide «un comando deshacible». **Borrar un proceso en la app no tiene deshacer hoy**
  (`borrarProceso`), así que borrar con `removeReferences` tampoco es deshacible: es una operación
  y un guardado, no un comando deshacible. Este contrato no añade un deshacer al borrado de
  procesos; la confirmación dice que los nodos pasarán a ser marcadores de posición.

### 7.4 Borrar un mapa

- Un mapa al que no apunta ningún nodo se borra tras una confirmación simple.
- Un mapa al que apuntan nodos de otros mapas: la confirmación los lista, y confirmar quita esos
  `target` en la misma operación (los nodos pasan a ser marcadores de posición, como arriba). La
  operación del motor se niega con `E-MAPA-EN-USO` (en el motor, `LILA-MAP-IN-USE`) salvo que quien
  llama pase `removeReferences`, como funciona `E-OBJETO-EN-USO` para los objetos de catálogo.
- Borrar un mapa nunca borra un proceso.

## 8. Ciclos y referencias a cosas que no existen

Los diagnósticos son de dos clases, como en el catálogo: texto a nivel de archivo en `problems`
(se muestra al abrir el repositorio) y avisos de lint con código, de `lintMaps` (§ 12). **Todos son
avisos; ninguno impide abrir un repositorio, simular un proceso o guardar.** #761 reporta una
referencia a un objeto ausente que un escritor aceptó en silencio (`parentRef` a una unidad que no
existe); con este contrato cada campo de referencia tiene un resultado con nombre:

### 8.1 A nivel de archivo (`problems`; el mapa se excluye y se conserva)

Se comprueban en este orden; se reporta la primera que aplica.

| Condición | `message` (tras el nombre del archivo) |
| --- | --- |
| Nombre fuera de la gramática (§ 3) | `the file name is not a map id (a-z, 0-9, -). Not loaded; kept as is.` |
| Archivo de más de 2,097,152 bytes (no se analiza) | `larger than 2097152 bytes. Not loaded; kept as is.` |
| No es JSON, o no es un objeto | `the content is not a JSON object. Not loaded; kept as is.` |
| `formatVersion` ausente o no es un entero positivo | `"formatVersion" must be a positive integer. Not loaded; kept as is.` |
| `formatVersion` mayor que 1 | `map format version <n>; this version understands 1. Not loaded; kept as is.` |
| `id` ausente o fuera de la gramática | `"id" must match ^[a-z0-9][a-z0-9-]{0,63}$. Not loaded; kept as is.` |
| `name` ausente, no es una cadena, o vacío tras recortar | `"name" must be a non-empty string. Not loaded; kept as is.` |
| `description` presente y no es una cadena | `"description" must be a string. Not loaded; kept as is.` |
| `revision` ausente o no es un entero positivo | `"revision" must be a positive integer. Not loaded; kept as is.` |
| `nodes` o `links` ausente o no es un arreglo | `"nodes" must be an array. Not loaded; kept as is.` (o `"links"`) |
| Más de 2,000 nodos, o más de 4,000 enlaces | `more than 2000 nodes. Not loaded; kept as is.` / `more than 4000 links. Not loaded; kept as is.` |
| Una coordenada o un tamaño fuera de los límites de la § 2.1 | `a coordinate or size is outside the limits (1000000). Not loaded; kept as is.` |
| `id` difiere del nombre del archivo | `"id" must equal the file name. Not loaded; kept as is.` |

### 8.2 Avisos de lint (el mapa se carga; el elemento se conserva)

| Código | Condición | Efecto y dónde se muestra |
| --- | --- | --- |
| `W-MAPA-ELEMENTO` | Un nodo o enlace con un campo ausente o de tipo equivocado, un `kind` desconocido, un `target` que no tiene exactamente un miembro (en `object`, que no tiene `type` y `object`), o un id que repite uno anterior | No se dibuja; se conserva en el archivo. Lint y la lista de problemas del mapa. |
| `W-MAPA-PROCESO-AUSENTE` | `target.process` no coincide con ningún proceso del manifiesto, o es una cadena fuera de la gramática de ids | El nodo se dibuja **roto**: su propio `name` o, sin él, **el id del destino ausente** (`process-h2b1ll1ng4c5`), con un marcador. Se conserva como está escrito. Lint, `mapIndex.unresolved`, el nodo, la alternativa en texto. |
| `W-MAPA-SUBMAPA-AUSENTE` | `target.map` no coincide con ningún mapa que esta build cargó (ausente, roto, de un formato más nuevo), o es una cadena fuera de la gramática de ids | Como arriba, con el id del mapa ausente. |
| `W-MAPA-CICLO` | `target.map` lleva, por destinos de submapa, de vuelta al mapa del propio nodo (incluido apuntarse a sí mismo) | § 8.3. |
| `W-MAPA-PADRE` | `parent` no nombra ningún nodo dibujado (un id ausente, un elemento excluido por `W-MAPA-ELEMENTO`, la copia perdedora de un id repetido, un enlace), nombra un nodo que no es un `group`, nombra al propio nodo, o el nodo está **en un ciclo de padres** | Se reporta en ese nodo — en **todos** los nodos de un ciclo. El nodo se dibuja como raíz: su `parent` se ignora y se conserva como está escrito. Un nodo por debajo de un ciclo, que no está en él, conserva su padre y no recibe aviso. |
| `W-MAPA-ENLACE` | `from` o `to` no nombra ningún nodo dibujado (como arriba), nombra un `label` o un `object`, ambos nombran el mismo nodo, o la regla de trazo de la § 2.4 no deja nada que dibujar | El enlace no se dibuja; se conserva en el archivo. |
| `W-MAPA-OBJETO-AUSENTE`, `W-MAPA-OBJETO-TIPO`, `W-MAPA-TIPO` | [RM-07](MAP_KINDS.md) § 9: un objeto que no está en el catálogo, un tipo que no se puede dibujar, un tipo de mapa desconocido | Como dice su § 9. |

- **Los destinos sin resolver se conservan y se muestran, nunca se inventan y un lector nunca los
  limpia** (RM-01 § 3.4). La app ofrece elegir otro proceso o desvincular el nodo — solo cuando el
  usuario lo pide.
- **Un nodo roto muestra el id del destino ausente y nada más legible, por diseño.** Un nodo con
  destino normalmente no guarda `name` (§ 2.2), así que cuando su destino desaparece — borrado por
  2.0.0-alpha.2, por una edición a mano o por un merge — el mapa no tiene copia de cómo se llamaba
  la caja. Guardar una copia traería de vuelta los nombres obsoletos que este formato evita. Es la
  razón por la que un borrado bajo este contrato nunca deja ese estado: desvincula hacia un
  marcador de posición **con nombre** (§ 7.3).
- Un enlace puede llegar a cumplir `W-MAPA-ENLACE` con el uso normal de la app: arrastrar una caja
  enlazada sobre otra deja a la regla de trazo sin nada que dibujar. Eso es un **estado de
  visualización, no un archivo roto** — el enlace está intacto y reaparece al separar las cajas.
- Aparte de eso, los escritores de la propia app nunca crean ninguno de estos estados: un selector solo ofrece
  procesos y mapas que existen; un nodo borrado se lleva sus enlaces y reubica o borra a sus hijos
  en el mismo comando.
- Cada aviso lleva `map`, y `node` o `link`, más el id problemático cuando lo hay, para que una
  interfaz pueda seleccionar el elemento.

### 8.3 Ciclos entre mapas

Un destino de submapa es un hipervínculo, y un ciclo de hipervínculos (A → B → A) no daña nada al
seguirlo. Por eso **se acepta, no se rechaza**, y:

- `lintMaps` reporta `W-MAPA-CICLO` en cada nodo cuyo `target.map` lleva de vuelta al mapa del
  propio nodo;
- toda vista que expanda los mapas en una jerarquía (la alternativa en texto con los submapas
  expandidos, un futuro árbol de mapas) muestra el ciclo **roto en el mapa repetido**, como ya
  hacen el árbol de unidades y el árbol de procesos, y nunca entra en bucle;
- la navegación sigue el vínculo igualmente; el rastro (§ 5) es un historial, no un árbol.

Un ciclo de `parent` dentro de un mapa es `W-MAPA-PADRE` (§ 8.2).

## 9. Compatibilidad al abrir

«Ejecutado» significa comprobado ejecutando los motores compilados de 2.0.0-alpha.2 y de 1.0.2
sobre archivos y carpetas hechos a mano que contienen `maps/<id>.json`; «leído» significa solo
leído en el código.

### 9.1 Qué hace cada build

| Contenedor tal como se encuentra | 1.0.2 abre | 1.0.2 guarda | 2.0.0-alpha.2 abre | 2.0.0-alpha.2 guarda |
| --- | --- | --- | --- | --- |
| `.lila`, manifiesto versión 3 (lo que escribe una build de este contrato) | Rechaza: `LILA-MANIFEST`, «declares version 3; this reader understands versions 1 and 2» (`decodeLila`). **Ejecutado.** | — | Abre. Los mapas se conservan en silencio, sin `problems` (`readOtherEntry`, `RESERVED_DIRS`). **Ejecutado.** | Versión 3; cada entrada de `maps/` byte a byte; dos guardados idénticos. **Ejecutado.** |
| Carpeta, manifiesto versión 3 | Rechaza: `E-MANIFEST` (`readRepositoryManifestOf`). **Ejecutado.** | — | Abre, sin `problems` (`readCatalog` cuenta un `maps/` no vacío). **Ejecutado.** | Versión 3; el archivo del mapa no se toca. **Ejecutado.** |
| `.lila`, versión 1 o 2, con un `maps/` hecho a mano | Abre; reporta cada entrada como «not understood by this version; kept as is.» **Ejecutado.** | Versión 1 o 2, entradas escritas de vuelta byte a byte. **Ejecutado.** | Abre como versión 3, en silencio. **Ejecutado.** | **Versión 3.** **Ejecutado.** |
| Carpeta, versión 1 o 2, con un `maps/` hecho a mano | Abre sin ningún reporte. **Ejecutado.** | Deja intactos los archivos ajenos. **Leído** (RM-01 § 1.4; no ejecutado). | Abre como versión 3. **Ejecutado.** | Manifiesto de versión 3; el archivo del mapa no se toca. **Ejecutado.** |

- Las builds de este contrato siempre escriben la versión 3 cuando existe un mapa (§ 1.2), así que
  las dos primeras filas son las que ocurren. Las dos últimas solo existen a mano; son la razón por
  la que un escritor debe forzar la versión 3 — 1.0.2 abriría un archivo así sin entenderlo.
- Después de que 2.0.0-alpha.2 guarda cualquiera de ellos, 1.0.2 rechaza el resultado
  (`LILA-MANIFEST`, `E-MANIFEST`). **Ejecutado.**
- Las escrituras de agentes de 2.0.0-alpha.2 conservan los mapas: `renameLilaProcess` y
  `deleteLilaProcess` sobre un `.lila` de versión 3 con mapas dejan cada entrada de `maps/` byte a
  byte. **Ejecutado.** Las demás herramientas que escriben comparten el mismo camino
  (`writeLilaProject` → `encodeLila` con las entradas conservadas). **Leído.**

### 9.2 Lo que 2.0.0-alpha.2 no puede saber

- Borra sin decir nada un proceso al que apunta un mapa, en la app y mediante `deleteLilaProcess`;
  el mapa conserva su destino, ahora sin resolver. **Ejecutado** (`deleteLilaProcess`). Una build
  de este contrato lo muestra como `W-MAPA-PROCESO-AUSENTE`. Aceptado, como RM-01 § 3.4 lo acepta
  para toda entrada conservada.
- Un `maps/` hecho a mano en un repositorio de versión 1 o 2 no puede resolverse: esas versiones no
  tienen ids de proceso, y cada apertura asigna unos nuevos (`asVersion3`). **Leído.**
- Nunca cambia un id de proceso de un repositorio de versión 3, así que editar alrededor de un mapa
  no redirige un nodo en silencio. **Leído** (`asVersion3`, `version3ManifestOf`). El revisor de
  este contrato **ejecutó** los casos: un renombrado conserva el id; borrar hasta quedar un proceso
  conserva la versión 3 y el id; un manifiesto de versión 3 sin ids, o con uno repetido, se rechaza
  en ambos contenedores (`LILA-MANIFEST`, `E-MANIFEST`).

### 9.3 Dónde 2.0.0-alpha.2 pierde un mapa, y el prerrequisito

En 2.0.0-alpha.2 un mapa es una *entrada conservada*: bytes guardados junto al documento
(`LilaPreserved`), nunca dentro de él. Todo camino de guardado que no lleva esos bytes escribe el
repositorio **sin sus mapas, en silencio**. Ninguno edita dentro de un mapa. Todos ellos:

| Camino | Qué ocurre | Verificado |
| --- | --- | --- |
| *Guardar como*, carpeta → `.lila` | El archivo no tiene `maps/`. La carpeta no se toca. | **Ejecutado** (`readProjectFolder` → `writeLilaFile`): el lector de carpetas no recoge entradas conservadas. |
| *Guardar como*, `.lila` → carpeta | La carpeta no tiene `maps/`. El archivo no se toca. | **Ejecutado** (`readLilaFile` → `writeProjectFolder`): el escritor de carpetas no recibe entradas conservadas. |
| *Guardar como*, carpeta → otra carpeta | La carpeta nueva no tiene `maps/`. La primera no se toca. | **Ejecutado** (`writeProjectFolder` hacia una segunda carpeta): escribe lo que tiene el documento y no copia nada más. |
| `writeLilaFile(file, document, { saveAs: true })` sin `preserved`, **sobre el mismo `.lila`** | **El original se sobrescribe sin sus mapas.** `writeLilaFileLocked` toma las entradas conservadas del archivo existente solo cuando `saveAs` no está puesto. | **Ejecutado** (antes: manifiesto, modelo, `maps/map-a.json`; después: manifiesto, modelo). |
| …a lo que el escritorio llega tras un reinicio, o tras restaurar `recovery.lila` | Las entradas conservadas se recuerdan en memoria por id de proyecto (`keptEntries.ts`); tras un reinicio o una recuperación no hay ninguna, y un *Guardar como* sobre el archivo del que salió el proyecto **reemplaza el original**. | **Leído** (`writeLilaKeeping`, `main.ts`); la llamada al motor que hace, **ejecutada** (fila anterior). |
| Un guardado del navegador tras recargar | Las entradas conservadas viven solo en memoria (`conservadas` en `apps/web/src/project.ts`); el espejo de `localStorage` solo guarda el documento, y el manejador del archivo (`destino` en `BrowserStore.ts`) también se pierde, así que el guardado pasa por el selector. **Elegir el mismo archivo reemplaza el original sin sus mapas.** La app avisa cuando abre un archivo así (`tomarAvisoRecuperacion`). | **Leído**; la mitad del motor, **ejecutada** (`encodeLila(document, null)` no escribe `maps/`). |

Un guardado en el mismo contenedor sin *Guardar como* conserva cada mapa byte a byte, en ambos
contenedores (§ 9.1, ejecutado).

2.0.0-alpha.2 nunca se publicó. Las únicas builds en uso son las 1.0.x, que rechazan la versión 3
(§ 9.1), así que **nada en uso se ve afectado**. Por eso la versión del repositorio se queda en 3.
Es también la única razón por la que puede: RM-01 § 1.4 exige que «ningún lector que lo descarte
pueda abrir el archivo», y 2.0.0-alpha.2 es un lector de la versión 3 que lo descarta. De ahí tres
reglas normativas:

1. **Prerrequisito: las entradas conservadas sobreviven a todo camino de guardado.** El mecanismo
   — las entradas conservadas, y los bytes originales de los objetos y mapas sin cambios, llevados
   por carpeta ↔ `.lila`, carpeta → carpeta, todo *Guardar como* (misma ruta o nueva), la
   recuperación y una recarga del navegador — lo **especifica [RM-04](ATTACHMENTS.md)**, que
   necesita el mismo mecanismo para los bytes de los adjuntos: su § 9.1 (la regla de copia y su
   tabla de caminos de guardado), § 5.3 (el almacén de bytes del navegador) y § 14 (su superficie
   del motor). Se entrega como las entregas 1–4 de RM-04 (su § 21), **antes de cualquier código de
   mapas**; la entrega E1 depende de él (§ 17).
2. **Una build que implementa RM-02 debe conservar un mapa excluido** (un `formatVersion` más
   nuevo, un archivo roto, un nombre fuera de la gramática, un mapa que pasa los límites) **byte a
   byte en todos los caminos de la tabla de arriba**, y debe escribir un mapa sin cambios con los
   bytes con los que se leyó en cada uno de ellos. **Esto es falso hasta que se entregue el
   prerrequisito**; las §§ 1.3, 2.5, 4 y 10 lo enuncian como requisito, no como el comportamiento
   de hoy.
3. **No se publica ninguna build que lea la versión 3 hasta que se entregue el prerrequisito.**
   Esto obliga a toda la línea 2.0, no solo al código de mapas.

### 9.4 Ids con nombre de miembros de `Object.prototype`

Un archivo que contiene `maps/constructor.json` y `maps/__proto__.json` lo lee 2.0.0-alpha.2 y
ambos se vuelven a escribir byte a byte, en todas las versiones de manifiesto. **Ejecutado.**
(`newExtras` guarda las entradas en un objeto sin prototipo.)

## 10. Salidas idénticas byte a byte

Una vez implementado este contrato, estas deben ser los mismos bytes que antes:

- **Los archivos y carpetas de versión 1, 2 y 3 que no tienen ningún mapa**, tras abrir y guardar
  sin cambios, en la app, la CLI y el servidor MCP. Un repositorio sin mapas no gana una carpeta
  `maps/`, ni un miembro en el manifiesto, ni un cambio de versión. Los archivos congelados de
  `packages/engine/test/fixtures/released-lila/` siguen haciendo el viaje de ida y vuelta.
- **Un repositorio que tiene mapas, tras abrir y guardar sin tocar un mapa**: cada archivo de mapa,
  byte a byte (§ 2.5), y en el archivo el mismo orden de entradas que escribe 2.0.0-alpha.2. Esto
  vale en todo camino de guardado de la § 9.3 una vez entregado su prerrequisito.
- **El documento del proceso** (Word y HTML, `buildProcessDocument` en
  `packages/engine/src/process-document.ts`), para cada proceso, existan o no mapas y apunten o no
  a él. El mapa no forma parte del documento del proceso (§ 11).
- **RACI** en CSV y XLSX, el informe por rol, los resultados (`*.result.json`, las exportaciones de
  resultados), el registro de eventos, las exportaciones de diagrama de un proceso
  (`exportDiagram`, el SVG/PNG/PDF de la app) y el `renderSvg` de un BPMN.
- **`usageIndex`, `lintCatalog` y `processTree`** para el mismo documento con y sin mapas, y
  **`raciMatrix`** para cada uno de sus procesos (toma un proceso, no el repositorio). Los mapas añaden `mapIndex` y `lintMaps`; no cambian la salida de ninguna función
  existente.
- **Todo comando de la CLI y herramienta MCP que escribe** — `patch_scenario`, `run_simulation` con
  `saveRun`, `create_process`, `edit_process`, `annotate_element`, `import_scenario_sheet`,
  `rename_process`, el renombrado y borrado de escenarios, las herramientas de catálogo — debe
  dejar cada entrada de `maps/` byte a byte. El único cambio deliberado: `delete_process` y `lila
  process delete` rechazan un proceso al que apunta un mapa con `E-PROCESO-EN-USO` salvo que se
  pase `removeReferences`, y entonces reescriben los mapas que apuntaban a él (§ 7.3); cuando
  ningún mapa apunta al proceso, su salida y cada entrada de `maps/` no cambian. Borrar un objeto de
  catálogo que un mapa muestra sigue [RM-07](MAP_KINDS.md) § 10.3.
- **`lila validate` y `get_project`** imprimen lo que imprimen hoy para un repositorio sin mapas.

La aceptación de la entrega del motor incluye el viaje de ida y vuelta de un fixture de versión 3
con dos mapas (uno de ellos formateado a mano) por cada herramienta MCP y comando de la CLI que
escribe, comparando cada entrada de `maps/`, como pide RM-01 § 8 para el catálogo.

## 11. Leer un mapa sin el editor, y exportaciones

El mapa debe poder leerse donde el editor no está cargado o no se puede usar.

**Exigido en la versión 1:**

- **Un renderizador puro en el motor**, `renderMapSvg(document, mapId, options)`, que devuelve una
  cadena SVG autónoma sin DOM, como `renderSvg` para BPMN
  (`packages/engine/src/bpmn/render-svg.ts`). Aplica las §§ 2.2–2.6 al pie de la letra: rectángulos
  de esquinas rectas, el orden de pintado de la § 2.2, el trazo de enlace de la § 2.4, nombres resueltos desde
  los destinos, destinos sin resolver dibujados rotos, texto partido según un ancho estimado como
  hace `renderSvg`. Aspecto de papel por defecto; el texto se escapa con el escapado XML del motor.
  El lienzo del editor y este renderizador deben coincidir en cada rectángulo, en cada trazo de
  enlace y en el **orden de pintado** (qué nodo tapa a cuál, § 2.2); pueden diferir en las fuentes y en los adornos de selección.
- **Una alternativa en texto**, `mapOutline(document, mapId)`: el mapa como lista anidada — los
  grupos (con su categoría), luego su contenido en orden de lectura (de arriba abajo, luego de
  izquierda a derecha), cada nodo de proceso con el nombre que muestra, a qué apunta y si se
  resuelve, y después los enlaces como «A → B (nombre)». La app la muestra como una lista real
  junto al lienzo, alcanzable con el teclado, con la misma activación que los nodos. Esta es la
  accesibilidad del mapa: el lienzo BPMN no tiene hoy alternativa en texto, y el mapa no hereda ese
  hueco.
- **Exportación de un mapa como SVG y PNG** desde la app: `renderMapSvg`, y el rasterizador
  existente para PNG (`aPng` en `apps/web/src/exportarDiagrama.ts`), con los aspectos de papel y de
  tema que ofrece la exportación BPMN. Imprimir y PDF van por el mismo camino de impresión
  (`imprimirSvg`).

**Después, no exigido en la versión 1:**

- **El visor para teléfonos** (`apps/web/src/Visor.tsx`) listando mapas y mostrándolos en solo
  lectura con desplazamiento y zoom. Hasta entonces el visor ignora los mapas y sigue funcionando
  en un repositorio que los tiene.
- **Mapas en el documento Word/HTML.** El documento del proceso es por proceso y no cambia (§ 10).
  Un documento a nivel de repositorio (los mapas, luego los procesos a los que llevan) es un
  entregable aparte.
- **Exportación de un mapa por CLI y MCP** (§ 12).

## 12. Superficie del motor (boceto)

Un boceto para que los issues lo implementen, no código que exista. Los tipos de objeto plano de
abajo son ilustrativos: la regla de la § 2.5 sobre los campos desconocidos y su orden es la que
manda sobre cómo una implementación guarda realmente un mapa. Todo es puro y apto para el
navegador, en `packages/engine/src/project/` junto a `catalog.ts`; la mitad de disco está en
`project-fs/`.

```ts
type MapTarget = { readonly process: string } | { readonly map: string };

interface MapNode {
  readonly id: string;
  readonly kind: 'group' | 'process' | 'label';
  readonly name?: string;
  readonly x: number; readonly y: number; readonly width: number; readonly height: number;
  readonly parent?: string;
  readonly color?: string;
  readonly category?: string;           // group
  readonly target?: MapTarget;          // process
  readonly [field: string]: unknown;    // fields this build does not know
}

interface MapLink {
  readonly id: string;
  readonly kind: 'flow';
  readonly from: string; readonly to: string;
  readonly name?: string;
  readonly waypoints?: readonly { readonly x: number; readonly y: number }[];
  readonly [field: string]: unknown;
}

interface MapDocument {
  readonly formatVersion: 1;
  readonly id: string;
  readonly name: string;
  readonly description?: string;
  readonly revision: number;
  /** Valid items and, in place, the raw items `W-MAPA-ELEMENTO` excluded (kept for writing). */
  readonly nodes: readonly (MapNode | unknown)[];
  readonly links: readonly (MapLink | unknown)[];
  readonly [field: string]: unknown;
}

// ProjectDocument gains: readonly maps?: readonly MapDocument[]   (like `catalog`)

newMapId(): string;                      // 'map-…'; newMapItemId('node' | 'link')
readMap(id: string, text: string): { map: MapDocument } | { problem: string };   // § 4, § 8.1
serializeMap(map: MapDocument): string;  // § 2.5
withMaps(document, maps): ProjectDocument;          // a non-empty list makes it version 3

createMap(document, { name }): MapOperationResult;
updateMap(document, map: MapDocument, baseRevision: number): MapOperationResult;  // E-REVISION
deleteMap(document, id, { removeReferences?: boolean }): MapOperationResult;      // E-MAPA-EN-USO
detachProcess(document, processId): ProjectDocument; // § 7.3: targets removed, names filled in
// deleteLilaProcess({ file, process, removeReferences?: boolean }): E-PROCESO-EN-USO without it
MAP_PALETTE: Readonly<Record<string, { fill; stroke; strokeDark; text }>>;        // § 2.6
// MapOperationResult = { document, change: { wouldUpgrade: boolean } }, as CatalogOperationResult

mapIndex(document): MapIndex;            // § 7.1
lintMaps(document, { locale? }): MapWarning[];       // § 8.2; [] when there are no maps
mapOutline(document, mapId): MapOutlineItem[];       // § 11
renderMapSvg(document, mapId, { look?: 'paper' | 'theme'; colors? }): string;     // § 11
```

- **Códec.** `decodeLilaArchive`/`encodeLila` (`lila.ts`) y `readProjectFolder`/
  `writeProjectFolder` (`projectIO.ts`) leen y escriben `maps/<id>.json`; un mapa excluido sigue
  siendo una entrada conservada. `formatVersionOf` responde 3 cuando `maps` no está vacío. El
  vigilante del escritorio cuenta `maps/` como archivos del proyecto (`relevantProjectFile` en
  `apps/desktop/src/projectWatcher.ts`).
- **`deleteLilaProcess`** gana el rechazo y la opción `removeReferences` de la § 7.3
  (`LILA-PROCESS-IN-USE` → `E-PROCESO-EN-USO` en el mapa explícito de `lilaFile.ts`), y la CLI y el
  MCP pasan la opción.
- **`lila validate` y el `validate` del MCP** pueden añadir los avisos de `lintMaps` como añaden hoy
  los del catálogo (`lilaCatalogWarnings` en `cli-shared.ts`). Es de solo lectura y pequeño, y
  opcional para la primera entrega; cuando no está, su salida no cambia (§ 10).
- **Fuera de la superficie del motor por ahora:** comandos de la CLI y herramientas MCP que crean,
  editan o borran mapas (aparte de la desvinculación de la § 7.3), y `lila export map`. Un `list maps`/`export map` de solo lectura es
  trivial una vez que existen `mapIndex` y `renderMapSvg` y puede ir con ellos ([RM-07](MAP_KINDS.md) § 14 los
  especifica); las herramientas de escritura esperan a que el editor haya asentado qué es una edición.

## 13. Fuera de alcance

- Diagramas de cadena de valor, como tipo de diagrama aparte con su propia notación.
- Organigramas (un contrato y una sesión aparte). Los mapas dibujados de documentos y sistemas son
  [RM-07](MAP_KINDS.md).
- Mapas de riesgos dibujados y mapas de calor (lote A4).
- Disposición automática, y generar un mapa a partir del árbol de procesos o del catálogo.
- Colaboración: edición multiusuario, cuentas, permisos, comentarios, un portal, un servidor,
  flujo de liberación y versiones de un mapa. Nada de aquí los bloquea; nada de aquí los diseña
  (decisión 4 del brief).
- Un dueño, un rol o una unidad en un nodo, y objetos de catálogo que apunten a un mapa. RM-03 es dueño
  de los tipos de catálogo; los nodos que representan un objeto son [RM-07](MAP_KINDS.md).
- Archivos en un mapa: imágenes, logos, fondos, iconos. RM-04 es dueño de los adjuntos.
- Formas de nodo distintas del rectángulo; fuentes, tamaños de texto, estilos de línea, colores por
  enlace, clases de enlace distintas de `flow`; dibujo libre; numeración de nodos.
- Un destino que sea un elemento de un proceso (`element`), o una versión liberada (`version`).
- Colorear un mapa por un atributo o por resultados de simulación.
- Atributos de un objeto `Process` distinto del proceso (el objeto Process de ADONIS y su
  sincronización, § 16): en Lila el proceso es el objeto.
- Mapas en el documento Word/HTML del proceso, en el visor para teléfonos, y en la CLI y el MCP más
  allá del lint de solo lectura (§§ 11, 12) — después, no nunca.
- Importar un mapa desde otro repositorio, solo o con sus procesos. RM-01 § 3.5 da a cada proceso
  importado un id de proceso nuevo, así que una importación tendría que reescribir
  `target.process` y `target.map`; hoy no existe tal importación y aquí no se especifica ninguna.
- Importar o exportar un mapa en el formato de otra herramienta (ADONIS, ARIS, Visio, BPMN).
- Un presupuesto de rendimiento propio: se espera que un mapa tenga decenas de nodos; el editor
  debe seguir siendo interactivo con 500 nodos, un objetivo por medir con los fixtures de RM-01
  § 9.

## 14. Decisiones que necesita el dueño

Cada una tiene un valor recomendado, y el contrato está escrito con él, así que nada bloquea.

1. **Forma de los nodos.** ¿Solo rectángulos (recomendado), o también el cheurón que muchos mapas
   de procesos usan para los procesos misionales? Recomendado: rectángulos — una sola forma, se
   cumple la regla de radio cero, y un campo `shape` puede añadirse después sin un `formatVersion`
   nuevo.
2. **Categorías.** ¿Una etiqueta fija opcional en los grupos — `management`, `core`, `support`
   (recomendado) — o texto libre? Recomendado: las tres fijas más grupos libres sin etiqueta; el
   `name` del grupo dice cualquier otra cosa.
3. **Borrar un proceso que un mapa muestra.** ¿Confirmar y desvincular (recomendado) — la
   confirmación lista los nodos y, al aceptar, borra con `removeReferences`, convirtiéndolos en
   marcadores de posición con nombre — o rechazar siempre hasta que el usuario desvincule cada nodo
   a mano? Recomendado: confirmar y desvincular. En ambos casos la regla es la misma para la app y
   para los agentes (§ 7.3); lo único que se elige es si la app ofrece la opción.
4. **Un mapa «de inicio».** ¿Ninguno guardado, y la app abre el primer mapa raíz por nombre
   (recomendado), o un puntero guardado? Recomendado: ninguno — un puntero iría en el manifiesto,
   que toca cada edición.
5. **Publicación.** La versión del repositorio se queda en 3 (resuelto). La consecuencia necesita
   la mirada del dueño: 2.0.0-alpha.2 pierde los mapas en los caminos de guardado de la § 9.3, dos
   de los cuales sobrescriben el archivo original, así que **no se puede publicar ninguna build
   que lea la versión 3 hasta que las entradas conservadas sobrevivan a todo camino de guardado**.
   Recomendado: aceptar esa compuerta para toda la línea 2.0.
6. **Enlaces.** ¿Una sola clase, el `flow` dirigido (recomendado), o también una asociación sin
   dirección? Recomendado: una sola clase.
7. **El visor para teléfonos.** ¿Después (recomendado), o parte de la primera entrega?
   Recomendado: después; el renderizador que necesita está en la primera entrega.

## 15. Qué editor lo dibuja

bpmn-js solo dibuja BPMN. Se compararon cuatro opciones contra este código.

**Hechos leídos en el código** (2.0.0-alpha.2): `apps/web` depende de `bpmn-js` 18.28.0, que trae
`diagram-js` 15.26.0 (MIT, sin cláusula de marca de agua; la licencia propia de bpmn-js añade la
cláusula de la marca de agua de bpmn.io). `diagram-js` es solo una dependencia transitiva, y aun
así la app ya lo importa directamente en tiempo de ejecución (`BaseRenderer` en `colores.ts` y
`BottleneckOverlay.ts`, `RuleProvider` en `ancho.ts`, `KeyboardUtil` en `controlesCarriles.ts`). El
minimapa es `diagram-js-minimap` 5.4.1 tras una subclase que sobrescribe un método privado
(`moduloMinimapa.ts`). Los temas llegan al lienzo BPMN como colores resueltos que se pasan al
renderizador, repintados al cambiar de tema (`coloresDelDiagrama`, `repintar` en `Modeler.tsx`).
Deshacer es el `commandStack` de diagram-js; el teclado es el de diagram-js, sobre el lienzo
enfocado. Las pruebas ejecutan bpmn-js real en jsdom con polyfills de SVG copiados en cada archivo
de prueba (sin configuración compartida); el renderizado no converge con etiquetas externas. React
es la 19. No hay nada instalado de React Flow, elkjs o dagre. Todo el editor es un único fragmento
de carga diferida.

| | (a) diagram-js directamente | (b) SVG + React escrito a mano | (c) React Flow (dependencia nueva) | (d) un diagrama BPMN, forzado |
| --- | --- | --- | --- | --- |
| Dependencia nueva | Ninguna que instalar; dos líneas para declarar `diagram-js` y `diagram-js-direct-editing` en `apps/web/package.json` | Ninguna | `@xyflow/react` y sus propias dependencias; exportar necesita una segunda | Ninguna |
| Licencia | MIT, sin marca de agua | — | MIT | La de bpmn-js, como hoy |
| Paquete | Sin código de biblioteca nuevo relevante: el núcleo ya se entrega | Solo lo que se escriba | Código nuevo, tamaño **no medido aquí** | Ninguno |
| Desplazar, zoom, seleccionar, mover, redimensionar, conectar, puntos de quiebre | Vienen como módulos | Por escribir | Vienen | Vienen |
| Deshacer | `commandStack`, el mecanismo que la app ya conecta | Por escribir | No viene | Viene |
| Teclado | El mismo del lienzo BPMN | Por escribir | Viene, con sus propias convenciones | El mismo |
| Minimapa | El módulo de minimapa de la app es un plugin de diagram-js | Por escribir | Viene, el suyo | El mismo |
| Temas | El patrón de `Modeler.tsx`: tokens resueltos hacia un renderizador propio | Variables CSS directamente | Su propia hoja de estilos por sobrescribir, radios incluidos | Los valores de bpmn-js; las esquinas de las tareas son redondeadas |
| Exportar SVG/PNG | Renderizador del motor (§ 11) | Renderizador del motor | Los nodos son HTML, no SVG: no hay SVG sin otra biblioteca | `saveSVG` |
| Pruebas en jsdom | Los polyfills que ya usan las pruebas de BPMN; aquí no hay etiquetas externas | DOM de React normal | Necesita `ResizeObserver` y sustitutos de matrices | Como hoy |
| Fidelidad a este formato | Total: los elementos se construyen desde el JSON | Total | Total | **Ninguna**: ver abajo |

**(d) se descarta por el fondo, no por el costo.** Un mapa dibujado como actividades de llamada
colapsadas es un proceso BPMN: cae en `processes/`, el motor lo valida y ofrece simularlo, y
`processTree` deriva llamadas de él — exactamente la contradicción que la § 6 prohíbe.
`calledElement` nombra un id de proceso BPMN, que RM-01 § 3.2 descarta como identidad; un marcador
de posición sería una actividad de llamada con destino vacío, que el lint reporta; las categorías
necesitarían carriles; y cualquier otra herramienta que importara el archivo leería un proceso que
no existe.

**(c) se descarta** porque cuesta una dependencia para ganar lo que diagram-js ya da, pierde la
salida SVG (sus nodos son HTML), no trae deshacer y añade un tercer conjunto de convenciones de
interacción y de estilo junto al lienzo BPMN.

**(b) es la alternativa de reserva.** Es la más fácil de probar y la más amigable con los temas, y
la que menos sorpresas da al mantenerla; pero desplazar/zoom, selección, arrastre, redimensionado,
trazado de enlaces, deshacer, teclado y un minimapa son cada uno pequeños y juntos grandes, y el
resultado se sentiría distinto del lienzo BPMN sin una razón que el usuario pudiera ver.

**Decisión: (a), diagram-js directamente, para editar; el `renderMapSvg` del motor para todo uso
de solo lectura.** El editor de mapas se comporta entonces como el lienzo BPMN (mismos gestos,
mismos atajos, mismo deshacer, mismo minimapa) sin biblioteca nueva, y el formato nunca depende del
editor: si (a) resulta más difícil de lo estimado, (b) puede sustituirlo sin tocar un archivo, un
fixture ni una exportación.

### 15.1 Qué cuesta

S: hasta un día; M: unos días; L: una semana o más. Estimaciones, no mediciones.

| Pieza | Tamaño | Notas |
| --- | --- | --- |
| **Prerrequisito: las entradas conservadas sobreviven a todo camino de guardado** (§ 9.3) | L | Lo especifica y dimensiona RM-04; se entrega como sus entregas 1–4 (RM-04 § 21: S–M, M, M, M–L), antes de todo lo de abajo. |
| Motor: formato, leer/serializar (conservando el orden), códec en archivo y carpeta, `formatVersionOf`, vigilante | M | Sin interfaz. `lila.ts`, `projectIO.ts`. |
| Motor: la tabla de la paleta de la § 2.6 | S | Nueva en el motor; el `COLORES` de la app puede leer de ella después. |
| Motor: `mapIndex`, `lintMaps`, operaciones, rechazo en `deleteLilaProcess` | M | |
| Motor: `renderMapSvg`, `mapOutline` | M | La medición de texto es la estimación que `render-svg.ts` ya usa. |
| Declarar `diagram-js` y `diagram-js-direct-editing` como dependencias directas en las versiones que resuelve bpmn-js | S | Dos copias en el paquete si las versiones divergen: fijarlas y probarlo. |
| Ids de proceso asignados en memoria al crear un proceso | S | § 15.2, punto 9. `App.tsx`. |
| Menú nativo del escritorio cuando hay un mapa en el lienzo | S | § 15.2, punto 12. `bridge.ts`, `main.ts`, `menu.ts`. |
| Lienzo de mapa: una instancia de diagram-js con mover, redimensionar, conectar, puntos de quiebre, selección, zoom, teclado, edición directa de nombres, minimapa | M | Sin moddle: los elementos se construyen desde el JSON. |
| Renderizador propio (tres clases, enlaces, tokens del tema, paleta, marcador de roto) y repintado por tema | S–M | Existen tres subclases de `BaseRenderer` de las que copiar. |
| Importar y exportar JSON ↔ lienzo con orden estable y campos desconocidos conservados | M | La pieza sin precedente en la app: bpmn-js lo hace a través de moddle. |
| Reglas y anidamiento (qué se anida dónde, el grupo mueve su contenido, cambio de padre al soltar, los enlaces siguen) | M | |
| Raíl de paleta y un panel de propiedades para nodos de mapa, con los selectores de proceso y de mapa | M | Un panel pequeño aparte, no más ramas en `PropertiesPanel.tsx`. |
| **Carcasa de la app: un mapa como algo que el área del lienzo puede mostrar** | **L** | § 15.2, punto 1. |
| Mapas en el explorador, crear/renombrar/borrar, la confirmación de versión 3 | S–M | |
| Navegación: activación, volver al mapa, «usado en» de un proceso | S–M | § 15.2, punto 3. |
| Lista de alternativa en texto en la app | S | |
| Exportar SVG/PNG/imprimir desde la app | S | Reutiliza `aPng`, `imprimirSvg`. |
| Cadenas en inglés y español | S | Archivos calientes. |

### 15.2 Promesas que el código actual no puede cumplir

Mecanismos que este contrato necesita y que hoy no existen:

1. **Una segunda clase de lienzo en la carcasa de la app (L).** `App.tsx` da por hecho que el área
   del lienzo contiene un `Modelador` BPMN: la vista activa es un índice en la lista de procesos
   (`activo`), y la exportación, la paleta de comandos, los botones de deshacer/rehacer, los
   marcadores de validación y los modos Simular y Resultados hablan todos con ese único objeto.
   Mostrar un mapa necesita un «qué hay en el lienzo: un proceso o un mapa» explícito, con los
   modos que no tienen sentido para un mapa apagados. Es la pieza más grande y más arriesgada, en
   el archivo más caliente.
2. **Un códec de mapas en el motor (M).** Hoy `maps/` son bytes opacos junto al documento. Los
   mapas deben entrar en `ProjectDocument` (un miembro `maps`, como `catalog`), que es también lo
   que los lleva por IPC, por el espejo de `localStorage` y por un *Guardar como* al otro
   contenedor.
3. **Un camino de vuelta a algo que no es un proceso (S).** `origen` en `App.tsx` es el slug de un
   proceso.
4. **Un «dónde se usa» a nivel de proceso (S–M).** `usageIndex` no tiene usos con clave por
   proceso; `borrarProceso` en la app no comprueba nada antes de borrar, ni siquiera los
   llamadores.
5. **Modelado de diagram-js respaldado por JSON (M).** Todo lo que la app sabe de diagram-js pasa
   por bpmn-js y moddle. Un lienzo cuya fuente de verdad es un documento JSON necesita su propio
   importador, su propio actualizador de comandos a JSON y sus propias reglas.
6. **`diagram-js` como dependencia declarada (S).** Hoy se importa sin estar declarada (ver
   también el punto 11).
7. **Las entradas conservadas no sobreviven a todo camino de guardado (L) — un prerrequisito, no
   una nota al pie.** La § 9.3 lista los caminos; dos sobrescriben el original. Este contrato
   necesita que esté cerrado para los mapas excluidos y para los bytes originales de los mapas sin
   cambios. RM-04 especifica y dimensiona el mecanismo (lo necesita para los bytes de los
   adjuntos); se entrega como las entregas 1–4 de RM-04 (su § 21) antes de cualquier código de
   mapas, y no se publica antes que ellas ninguna build que lea la versión 3.
8. **Deshacer entre vistas.** Cada apertura de un proceso crea un modelador nuevo, así que su
   historial de deshacer termina cuando el usuario cambia de pestaña. Un lienzo de mapa se
   comportará igual salvo que se construya algo nuevo; este contrato no pide más. Borrar un proceso
   o un mapa con `removeReferences` (§§ 7.3, 7.4) es exactamente tan deshacible como lo es hoy
   borrar un proceso, es decir: no lo es.
9. **Un proceso creado en la sesión no tiene id de proceso (S).** En 2.0.0-alpha.2 los ids se
   asignan cuando se toma la instantánea del documento para guardar, desde una caché con clave por
   **slug** (`idsDeProceso` en `App.tsx`); hasta entonces un proceso nuevo no tiene `id` en el
   estado de la app. El selector de destino escribe un id, así que no puede ofrecer un proceso
   creado desde el último guardado. Los ids deben asignarse en memoria cuando se crea o importa un
   proceso (`newProcessId`) y guardarse con el proceso, no buscarse por slug.
10. **Una paleta en el motor (S).** La tabla de la § 2.6 no existe fuera de `apps/web`: `COLORES`
    tiene ids en español, nunca se persiste y `renderMapSvg` no puede importarla. El motor recibe
    la tabla; los nombres de los tokens los fija este contrato.
11. **`diagram-js-direct-editing` como dependencia declarada (S).** Editar un nombre en el sitio lo
    necesita. Es una dependencia de bpmn-js (`^3.5.1`), no parte de diagram-js, y está sin declarar
    en `apps/web` igual que diagram-js: dos líneas, no una.
12. **El menú nativo del escritorio no sabe qué hay en el lienzo (S).**
    `apps/desktop/src/menu.ts` habilita sus entradas a partir de un `MenuState` de tres booleanos
    (`catalog`, `loose`, `undoCatalog`) que el renderizador reporta por `lila:setMenuState` (#742).
    Con un mapa en el lienzo, las entradas que actúan sobre un proceso BPMN — exportar el diagrama,
    el documento del proceso, Simular, los comandos de edición de BPMN — deben apagarse o
    redirigirse. **El canal basta; no hace falta un canal IPC nuevo.** Lo que debe cambiar es su
    carga: `MenuState` (`bridge.ts`) gana un miembro que dice que se muestra un mapa, el validador
    estricto del manejador en `main.ts` (que hoy descarta cualquier estado que no sea exactamente
    esos tres booleanos) lo acepta, y `menu.ts` lo lee.
13. **Lectura de campos desconocidos que conserve el orden (S).** La § 2.5 pide que los campos
    desconocidos conserven su orden se llamen como se llamen; el propio `JSON.parse` reordena las
    claves con forma de entero, porque construye objetos planos. Por eso el lector de mapas necesita
    un lector de JSON que conserve el orden, no `JSON.parse`, para los miembros desconocidos. El
    lector del catálogo tiene el mismo hueco latente para RM-01 § 2.1; este contrato solo lo exige
    para los mapas.

**No hace falta:** ningún *canal* IPC nuevo (todo el `ProjectDocument` ya cruza `lila:readProject`
y `lila:writeProject`, `requireProjectDocument` no elimina los miembros desconocidos, y
`lila:setMenuState` lleva el estado del menú — el punto 12 cambia su carga), ni IndexedDB para los
mapas en sí (son JSON pequeño y caben en el espejo; lo que necesite el prerrequisito del punto 7 le
toca decirlo a RM-04), ni un paquete nuevo en el lockfile.

## 16. Evidencia de ADONIS

Páginas del manual de usuario de ADONIS 19.1 abiertas el 2026-12-07 (base
`https://docs.boc-group.com/adonis/en/docs/19.1/user_manual/`). Nada se observó en un ADONIS en
ejecución. **Las páginas del manual leídas no listan los tipos de objeto ni los tipos de conector
de un Process Landscape**; donde este contrato elige clases de nodo y de enlace, es diseño de Lila,
no paridad con ADONIS.

| Capacidad | Fuente | Estado | Lila |
| --- | --- | --- | --- |
| Un Process Landscape es una vista general de procesos de negocio o de otros landscapes, y el punto de entrada a la jerarquía de procesos | [mty-000000](https://docs.boc-group.com/adonis/en/docs/19.1/user_manual/mty-000000/) | Documentado | Lo mismo: un mapa de nodos de proceso y destinos de submapa (§ 2.3). |
| Un objeto Process apunta a un modelo mediante «Referenced business process/process landscape» | [adinf-00000](https://docs.boc-group.com/adonis/en/docs/19.1/user_manual/adinf-00000/) | Documentado | `target` con un miembro, `process` o `map`. **Difiere:** Lila no tiene un objeto Process aparte; el nodo apunta al proceso mismo. |
| Un Process sin modelo referenciado | adinf-00000 (se añade una referencia «if none exists yet») | Inferido | El nodo marcador de posición (§ 2.2), dicho expresamente. |
| Sincronización en un solo sentido de propiedades de un diagrama a su objeto Process; «Process type» y «Key process» en un capítulo *Classification* | [procmap-000000](https://docs.boc-group.com/adonis/en/docs/19.1/user_manual/procmap-000000/) | Documentado (los valores de «Process type» no se encontraron) | **Difiere:** nada se copia, así que nada se sincroniza. `category` en un grupo es de Lila; estratégicos/misionales/de apoyo es la convención común, no una lista documentada de ADONIS. |
| Qué objetos y conectores puede contener un landscape | [objgra-00000](https://docs.boc-group.com/adonis/en/docs/19.1/user_manual/objgra-00000/), mty-000000, [amm-000000](https://docs.boc-group.com/adonis/en/docs/19.1/user_manual/amm-000000/) | **No encontrado** | `group`, `process`, `label`, `flow`: el mínimo propio de Lila. |
| Soltar un objeto dentro de otro crea una relación; los contenedores alinean su contenido | objgra-00000, [edimo-00000](https://docs.boc-group.com/adonis/en/docs/19.1/user_manual/edimo-00000/) | Documentado en general; no para landscapes | `parent` en un nodo; solo los grupos contienen. |
| «Move to front» / «Move to back» | objgra-00000 | Documentado | Orden del arreglo entre hermanos (§ 2.2). |
| Notas y anotaciones de texto con formato | [motoo-00000](https://docs.boc-group.com/adonis/en/docs/19.1/user_manual/motoo-00000/) | Documentado | `label`, texto plano. **Difiere:** sin fuentes ni colores de texto. |
| Colorear objetos por el valor de un atributo (mapa de calor), guardado con el modelo | motoo-00000 | Documentado; no se encontró un color manual por objeto | **Difiere:** un token de paleta manual por nodo; colorear por atributo queda fuera (§ 13). |
| Rejilla, alineación, distribución, numeración de objetos del landscape, dirección de modelado | motoo-00000 (a partir de un resumen de la página), edimo-00000 | Documentado | Comportamiento del editor, no formato; la numeración queda fuera. |
| *View Process Hierarchy*: ruta al modelo de nivel superior, «Also referenced in» | motoo-00000 (a partir de un resumen de la página); el widget de jerarquía en [igh-000000](https://docs.boc-group.com/adonis/en/docs/19.1/user_manual/igh-000000/) | Documentado | El árbol de procesos derivado, que ya existe, junto al mapa (§ 6); «usado en» lista los nodos de mapa (§ 7). |
| Exportación de un modelo como PNG, JPEG o SVG; impresión a PDF; informes que incluyen el gráfico del modelo | [pubwc-000000](https://docs.boc-group.com/adonis/en/docs/19.1/user_manual/pubwc-000000/) | Documentado | SVG, PNG e imprimir (§ 11). **Difiere:** sin JPEG ni elección de ppp; los mapas en un informe van después. |
| Referencias válidas y rotas, mostradas por objeto; modelos que usan un objeto del repositorio | [usa-000000](https://docs.boc-group.com/adonis/en/docs/19.1/user_manual/usa-000000/) | Documentado | `mapIndex`, destinos sin resolver dibujados rotos (§§ 7, 8). |
| Borrar un objeto usado avisa, y se puede forzar | [mamoo-00000](https://docs.boc-group.com/adonis/en/docs/19.1/user_manual/mamoo-00000/) (a partir de un resumen de la página) | Documentado | **Difiere:** se rechaza con `E-PROCESO-EN-USO` salvo que quien llama pida desvincular; desvincular convierte los nodos en marcadores de posición con nombre en la misma escritura y nunca deja a propósito un destino roto (§ 7.3). |
| Flujo de liberación que cubre los Process Landscapes | [investigación de capacidades de ADONIS](research/ADONIS-CAPABILITIES.md) (rwf-000000, leída el 2026-10-15, no reabierta) | Documentado | Fuera (§ 13). |

No encontrado en las páginas leídas, y por tanto no afirmado: la notación de un landscape (formas,
carriles, agregaciones), cómo se activa un objeto Process en el área de dibujo, deshacer y rehacer,
y un navegador o minimapa.

## 17. Entregas sugeridas (no normativo)

Para los issues de la sesión que construya esto. Las entregas del motor no tocan ningún archivo de
`apps/web` y corren en paralelo con toda la serie web.

| Entrega | Contenido | Depende de | En paralelo con |
| --- | --- | --- | --- |
| **E0** Prerrequisito (no es una entrega de mapas) | Las entradas conservadas sobreviven a todo camino de guardado (§ 9.3); lo especifica RM-04 y se entrega como sus entregas 1–4 (RM-04 § 21: motor, escritorio y navegador) | — | W0 |
| **E1** Formato en el motor | Tipos, `readMap`/`serializeMap`, la tabla de la paleta, códec en archivo y carpeta, `formatVersionOf`, vigilante, la aceptación de ida y vuelta de la § 10 en todos los caminos de la § 9.3 | **E0** | W0 |
| **E2** Validación e índice en el motor | `lintMaps`, `mapIndex`, operaciones, `deleteLilaProcess` con `removeReferences` y `E-PROCESO-EN-USO` (motor, CLI, MCP), lint opcional en `validate` | E1 | E3, W1 |
| **E3** Renderizado en el motor | `renderMapSvg`, `mapOutline` | E1 | E2, W1 |
| **W0** Carcasa de la app | «Un proceso o un mapa en el lienzo» en `App.tsx`, con una vista de mapa vacía; ids de proceso asignados al crear; el estado del menú del escritorio; todavía sin editor | — | E0, E1 |
| **W1** Editor | El lienzo de diagram-js, renderizador, importar/exportar, reglas, paleta, panel de nodo, deshacer, minimapa | E1, W0 | E2, E3 |
| **W2** Mapas en el repositorio | Entradas en el explorador, crear/renombrar/borrar, la confirmación de versión 3, borrado con desvinculación | E2, W0 | W1 |
| **W3** Navegación | Activación, volver al mapa, «usado en», alternativa en texto | E2, E3, W1 | W4 |
| **W4** Exportación | SVG, PNG, imprimir desde la app | E3, W0 | W3 |

**Archivos calientes** — cada uno debería tener una sola entrega web dueña a la vez, y W0 debería
mezclarse antes de que las demás se ramifiquen: `apps/web/src/App.tsx` (W0, y luego W2, W3 y W4
añaden un poco cada una), `apps/web/src/strings.en.ts` y `strings.es.ts` (toda entrega web),
`apps/web/src/app.css` (W1, W2, W3). `PropertiesPanel.tsx` **no** debería tocarse: el panel de nodo
es un componente propio. En el motor, `packages/engine/src/project/lila.ts` y
`project-fs/projectIO.ts` pertenecen solo a E1.

## Dónde estará el código

Aún no está construido. El formato, el lint, el índice, el esquema en texto y el renderizador van
en `packages/engine/src/project/` (apto para el navegador, junto a `catalog.ts` y
`process-tree.ts`); la mitad de disco, en `packages/engine/src/project-fs/`; el editor, en
`apps/web/src/` como componentes propios junto a `Modeler.tsx`. El `core/` del motor queda libre de
código de mapas.
