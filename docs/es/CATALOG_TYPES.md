# Tipos de catálogo (RM-03): puestos, personas, riesgos, controles y KPI

> Leer en: [English](../CATALOG_TYPES.md).

**Estado:** propuesto el 2026-12-07 (ADR-035); el contrato de los objetos de catálogo de las
sesiones 4 y 6 (tablas, Excel), 7 (organigrama) y 8–9 (riesgos y controles), y de la mitad de
definición de la sesión 11 (KPI). Nada de este documento está implementado salvo lo que dice «hoy».
Amplía [el contrato del repositorio](REPOSITORY_CONTRACT.md) (RM-01), que se queda como está salvo
las frases que enumera el pull request que añade este archivo. Contratos hermanos: los mapas son
RM-02 (`docs/MAPS_FORMAT.md`), los adjuntos son RM-04 (`docs/ATTACHMENTS.md`); este documento nunca
especifica su parte.

**Debe**, **no debe** y **puede** son normativos. «Hoy» y «2.0.0-alpha.2» significan
`origin/lote/a1-v2` en `59db7d91`; «1.0.x» significa 1.0.2 en `origin/main`. Una afirmación marcada
**(ejecutado)** se comprobó ejecutando el motor compilado sobre un archivo o una carpeta hechos a
mano; **(leído)** significa que se leyó el código y no se ejecutó.

## 1. Qué añade este contrato

Cinco tipos cuyos nombres reservó RM-01 § 2.5, un tipo nuevo y un campo en un tipo existente:

| Tipo | Qué es | Campos del tipo |
| --- | --- | --- |
| `position` | Un puesto del organigrama: está en una unidad y desempeña roles | `unitRef`, `roleRefs`, `head` |
| `person` | Una persona con nombre que ocupa puestos. No es una cuenta de usuario | `positionRefs` |
| `risk-scale` | Una escala explícita de probabilidad × impacto (tipo nuevo) | `likelihoodLevels`, `impactLevels`, `bands` |
| `risk` | Algo que puede salir mal | `ownerRef`, `controlRefs`, `scaleRef`, `inherentLikelihood`, `inherentImpact`, `residualLikelihood`, `residualImpact`, `assessedOn` |
| `control` | Una acción que previene, detecta o corrige un riesgo | `ownerRef`, `kind`, `method`, `frequency`, `key`, `evidenceRefs` |
| `kpi` | La definición de un indicador | `ownerRef`, `unit`, `target`, `direction`, `frequency`, `source` |
| `role` (existente) | — | añade `poolLinks` (§ 7) |

Todo es un objeto de catálogo de RM-01 § 2: un archivo `catalog/<type>/<id>.json`, el sobre de
RM-01 § 2.1 (`type`, `id`, `name`, `description`, `revision`, `attributes`), con los campos
desconocidos conservados. **Ningún tipo de archivo nuevo, ningún directorio nuevo, ningún miembro
del manifiesto, ninguna extensión BPMN y ningún campo del escenario.** La versión del repositorio
sigue siendo **3** (§ 2.4).

## 2. Compatibilidad al abrir

### 2.1 1.0.x

- Un repositorio que tiene algún objeto de este contrato es versión 3 (RM-01 § 1.3: cualquier
  objeto de catálogo). 1.0.2 lo rechaza y nunca escribe: `decodeLila` lanza `LILA-MANIFEST`,
  `"lila-project.json" declares version 3; this reader understands versions 1 and 2.`
  **(ejecutado)**, y el lector de carpetas `readRepositoryManifestOf`
  (`packages/engine/src/project-fs/projectIO.ts`) lanza `E-MANIFEST` **(ejecutado)**. Nada de este
  contrato puede perderse a través de 1.0.x.
- Un archivo de versión 1 o 2 nunca tiene estos objetos cuando lo escribió Lila. Si alguien añade a
  mano `catalog/risk/<id>.json` a un archivo de versión 1, 1.0.2 lo informa como
  `not understood by this version; kept as is.` **(ejecutado)** y no lo interpreta. Los escritores
  de este contrato nunca producen ese estado: el primer objeto fuerza un guardado en versión 3.

### 2.2 2.0.0-alpha.2, verificado

Ejecutado sobre un archivo y una carpeta de versión 3 hechos a mano con `catalog/risk/<id>.json`
(con `ownerRef`, `controlRefs` y un miembro anidado, escrito con sangría de cuatro espacios y `id`
antes de `type`), `catalog/control/<id>.json`, `catalog/person/<id>.json` y una tarea con
`lila:riskRef` y `lila:controlRef`. Los scripts y sus salidas están en el `.evidence/` del autor y
no se versionan.

| Pregunta | Qué hace 2.0.0-alpha.2 |
| --- | --- |
| ¿Se carga el objeto? | Sí, con todos sus campos, en `document.catalog` (`decodeLilaArchive`, `readProjectFolder`), en silencio: sin entrada en `problems` **(ejecutado)**. |
| ¿Es de solo lectura? | Sí. `updateCatalogObject`, `deleteCatalogObject` (con o sin `removeReferences`), `createCatalogObject` y `adoptReference` rechazan con `LILA-CATALOG` (`assertEditable`, `isKnownCatalogType` en `packages/engine/src/project/catalog-ops.ts`) **(ejecutado)**. |
| ¿La CLI y el MCP se niegan a editarlo? | `lila catalog update\|delete` salen con 1 y `risk/<id> is of a type this build does not know: it is read-only.`; `lila catalog create --type risk` sale con 1 y `"risk" is not a catalog type this build can create; accepted: role, unit, system, document.` **(ejecutado)**. `lila catalog list\|show\|usages` funcionan **(ejecutado)**. Las herramientas de catálogo del MCP llaman a las mismas funciones de `project-fs` (`packages/mcp/src/agent-tools.ts`) **(leído)**. |
| ¿Se conservan sus bytes al guardar? | Byte a byte, formato incluido, cuando quien lo tiene abierto conserva las entradas preservadas del archivo: `encodeLila(document, preserved)`, la escritura de la CLI `lila catalog update` de otro objeto y `writeProjectFolder` **(ejecutado)**. En el camino sin entradas preservadas (`encodeLila(document, null)`: una recarga del navegador desde el espejo de `localStorage`) el objeto se reescribe **en forma canónica** — mismos campos y valores, `type` e `id` primero, sangría de dos espacios **(ejecutado)**. No se pierde ningún campo en ninguno de los dos caminos. |
| ¿`lila:riskRef` se resuelve contra él? | Sí. `usageIndex` lista el uso bajo `risk/<id>` con la relación `riskRef`; un `lila:riskRef` que no coincide con ningún riesgo queda en `unresolved` y `lintCatalog` informa `W-REF-SIN-CATALOGO` **(ejecutado)**. |
| ¿El índice de usos ve sus campos de referencia? | **No.** `usageIndex` se salta los objetos de tipos desconocidos (`if (!isKnownCatalogType(object.type)) continue`, `packages/engine/src/project/usage.ts`) **(ejecutado)**: el `ownerRef` del riesgo no es un uso del rol, y sus `controlRefs` no son usos del control. |
| Entonces, ¿el borrado seguro pasa por alto un uso desde un riesgo? | **Sí.** Un rol referenciado solo por el `ownerRef` de un riesgo se borra sin rechazo, y el riesgo se queda con el id de un rol que ya no existe. `deleteCatalogObject` con `replaceWith` reescribe el BPMN y deja el `ownerRef` del riesgo apuntando al rol borrado **(ejecutado)**. |
| ¿La app web lo edita? | No: `CatalogPanel.tsx` muestra los tipos desconocidos en su propio grupo sin controles de edición (`isKnownCatalogType`), y el panel de propiedades toma `riskRef`, `controlRef` y `kpiRef` como ids escritos a mano, no con el selector **(leído, no ejecutado)**. |
| Un archivo que no es un objeto bajo `catalog/` (`catalog/settings.json`) | Se conserva byte a byte; se informa como `not understood by this version; kept as is.` en un archivo, y no se informa en una carpeta **(ejecutado)**. |
| Un miembro desconocido del manifiesto | **Se descarta** en el siguiente guardado: `version3ManifestOf` escribe solo los miembros que conoce **(ejecutado)**. Por eso la escala de § 4.4 es un objeto de catálogo y no un miembro del manifiesto. |

### 2.3 Qué significa

- Abrir y guardar un repositorio de este contrato con 2.0.0-alpha.2 no pierde nada.
- Editar el catálogo con 2.0.0-alpha.2 puede dejar **referencias sin resolver** dentro de objetos
  de estos tipos (las dos filas «No/Sí» de arriba). Es el estado que RM-01 § 3.4 ya acepta para las
  entradas que una versión no entiende, y después nunca es silencioso: la primera versión que conoce
  los tipos muestra cada una como sin resolver y la avisa en el lint (§ 8.2). Nada se lee mal y
  ningún byte se daña.
- 2.0.0-alpha.2 nunca se publicó; las versiones que la siguen en la misma rama conocen los tipos.

### 2.4 Versión

**La versión del repositorio sigue siendo 3.** RM-01 § 1.4 toma una versión nueva solo cuando un
lector anterior, al editar alrededor de una entrada, la corrompería. Lo peor que hace aquí un lector
de versión 3 es dejar una referencia sin resolver, algo que el formato representa e informa. Todo
objeto de este contrato es un objeto de catálogo, y `poolLinks` vive dentro de uno, así que cada uno
ya fuerza un guardado en versión 3 (RM-01 § 1.3).

### 2.5 Archivos escritos con estos nombres antes de este contrato

Puede existir ya un archivo `catalog/risk/…`, `control`, `kpi`, `position` o `person`, escrito a
mano o por una herramienta, con cualquier campo. La primera versión que conoce los tipos **debe**:

1. Cargar todo archivo cuyo sobre sea válido, como hoy. **No debe** reescribir, reordenar ni
   «migrar» ningún archivo al abrir; un objeto sin tocar conserva sus bytes (RM-01 § 2.4).
2. Comprobar los campos del tipo de § 4. Un objeto con un campo del tipo inválido se **carga en
   solo lectura**: aparece en el explorador, las referencias a él se resuelven, sus campos de
   referencia válidos cuentan como usos, y `problems` recibe
   `<file>: <detail> Loaded read-only; kept as is.` Toda escritura sobre él se rechaza con
   `LILA-CATALOG` (motivo `read-only`) hasta que el archivo se arregle a mano. No se excluye:
   excluirlo convertiría cada `lila:riskRef` que hoy se resuelve en una referencia sin resolver.
3. Conservar en su sitio los campos que no conoce (un miembro `"inherent": { … }` escrito a mano,
   por ejemplo) e ignorarlos. Ningún nombre de campo se adivina como otro.
4. En la primera edición de un objeto válido, escribirlo en forma canónica (§ 4.1), con los campos
   desconocidos después de los conocidos, como dice RM-01 § 2.1.

## 3. Ids válidos

- Los ids de objeto siguen RM-01 § 2.3 sin cambios: `^[a-z0-9][a-z0-9-]{0,63}$`, generados como
  `<type>-<12 caracteres de [0-9a-z]>` (`newCatalogId`), así que `risk-scale-h5sc4l35x5a1` es un id
  generado. Los nombres de tipo siguen RM-01 § 2.4: `^[a-z][a-z0-9-]{0,31}$`; `risk-scale` es uno.
- Este contrato no usa ninguna otra clave. Los niveles de una escala son posiciones en una lista
  (enteros desde 1), los valores de enumeración son nombres fijos, y `poolLinks` guarda un id de
  proceso (RM-01 § 3.2) y una clave de pool del escenario, que es cualquier cadena
  (`z.record(z.string(), …)` en `packages/engine/src/scenario.ts`).
- **Miembros de `Object.prototype`** (#762). La gramática ya excluye `__proto__` (guion bajo) y
  `toString`, `hasOwnProperty`, `valueOf`, `isPrototypeOf`, `propertyIsEnumerable` y
  `toLocaleString` (mayúsculas). **Admite `constructor`**, que por tanto es un id de objeto válido:
  `catalog/risk/constructor.json` se carga, se lista y se guarda en 2.0.0-alpha.2 **(ejecutado)**, y
  `catalog/risk/__proto__.json` se informa (`the file name is not an object id …`) y se conserva
  **(ejecutado)**. Una clave de pool puede ser cualquiera de esos nombres.
- Las implementaciones **no deben** buscar ids, nombres de tipo, nombres de campo ni claves de pool
  en un objeto plano. Usan `Map`/`Set`, `Object.create(null)` con `Object.hasOwn`, o arreglos, como
  hacen hoy `usageIndex` y `canonicalCatalogObject`. La aceptación de cada porción de § 17 incluye
  un objeto con el id `constructor` en cada tipo nuevo y en cada campo de lista.

## 4. Los tipos

### 4.1 Reglas comunes a todos

- **Orden canónico de escritura:** el sobre en el orden de RM-01 § 2.1, luego los campos del tipo
  en el orden de las tablas de abajo, luego los campos desconocidos en su orden original. Sangría de
  dos espacios y salto de línea final.
- **Todo campo del tipo es opcional.** Un objeto con solo el sobre es válido.
- **Los campos de referencia** guardan un id sin más del tipo que el campo espera (RM-01 § 3.1).
  **Los campos de lista** (`roleRefs`, `positionRefs`, `controlRefs`, `evidenceRefs`) son arreglos
  JSON de ids: el orden se conserva y no significa nada, un id aparece como mucho una vez, y **una
  lista vacía no se escribe** (el campo se quita). Un lector acepta una lista vacía y un id
  repetido (§ 8.2).
- **Los campos de enumeración** guardan uno de los nombres en minúsculas listados. La interfaz los
  traduce; el archivo nunca guarda una etiqueta traducida.
- **Booleanos:** solo se escribe `true`; `false` y ausente significan lo mismo, y un escritor quita
  el campo en vez de escribir `false`. Un lector acepta `false`.
- **Las fechas** son texto `YYYY-MM-DD`, una fecha de calendario sin hora ni zona. El motor nunca
  rellena una desde un reloj: las operaciones siguen siendo puras y dos ediciones iguales producen
  bytes iguales.
- **Los valores inválidos** (tipo JSON equivocado, nombre de enumeración desconocido, un número
  fuera de su rango) se rechazan al escribir con `LILA-CATALOG` (motivo `invalid`, con el detalle
  que nombra el campo) y, cuando se encuentran en un archivo, dejan el objeto en solo lectura como
  dice § 2.5. Nunca se convierten.

### 4.2 `position`

| Campo | Tipo | Obligatorio | Significado | Validación |
| --- | --- | --- | --- | --- |
| `unitRef` | id de unidad | no | La unidad en la que está el puesto. | Texto de la gramática de ids. |
| `roleRefs` | arreglo de ids de rol | no | Los roles que desempeña quien ocupa el puesto. | Reglas de lista de § 4.1. |
| `head` | booleano | no | `true`: el puesto dirige su unidad. | `true` o `false`. |

```json
{
  "type": "position",
  "id": "position-h3fr0ntd3skl",
  "name": "Front desk lead",
  "description": "Runs the reception desk on the day shift.",
  "revision": 1,
  "unitRef": "unit-h3rc6p1d5k8e",
  "roleRefs": ["role-h5rc9p4t1n6s", "role-h6sh3f8t2s7v"],
  "head": true
}
```

Un puesto no lleva plantilla, FTE, coste ni calendario (§ 7). No hay `reportsTo`: la línea de
reporte se deriva del árbol de unidades y de `head` (§ 5.3), así que los puestos no añaden ninguna
regla de ciclos. Varios puestos de una unidad pueden ser `head` (dirección compartida); no se
informa.

### 4.3 `person`

| Campo | Tipo | Obligatorio | Significado | Validación |
| --- | --- | --- | --- | --- |
| `positionRefs` | arreglo de ids de puesto | no | Los puestos que ocupa la persona. | Reglas de lista de § 4.1. |

```json
{
  "type": "person",
  "id": "person-h4an4r1v3r4s",
  "name": "Ana Rivera",
  "revision": 1,
  "positionRefs": ["position-h3fr0ntd3skl"]
}
```

**Son datos personales en un archivo que la gente comparte** (decisión del dueño 1, § 15). El tipo
guarda un nombre y los puestos ocupados, nada más:

- **No se guarda a propósito:** correo, teléfono, número de empleado o de identidad, foto, fecha de
  nacimiento, dirección, salario o categoría, fechas de contrato, usuario o cuenta, ni
  disponibilidad o capacidad alguna. No se reserva ningún campo para ello, y un escritor nunca crea
  uno.
- Una persona **no es un usuario**: no concede nada y no identifica a nadie ante la app (§ 16).
- Los `attributes` libres del sobre pueden guardar lo que un usuario escriba. La app **debe**
  mostrar, en el formulario de persona y en la tabla de personas, una línea que diga que esta
  información viaja con cada copia del archivo.
- Las personas viajan adonde hoy viaja el catálogo: el `.lila`, la carpeta, la copia de
  recuperación del escritorio (`userData/recovery.lila`) y el espejo de `localStorage` del navegador
  (`lila.project.v1`). Ninguna exportación de este contrato las quita; una opción «compartir sin
  personas» es la decisión del dueño 2.

### 4.4 `risk-scale`

Un nombre de tipo nuevo, que no está en RM-01 § 2.5. Hace de la escala de una evaluación un dato
explícito en vez de una constante de la versión de la app.

| Campo | Tipo | Obligatorio | Significado | Validación |
| --- | --- | --- | --- | --- |
| `likelihoodLevels` | arreglo de cadenas | sí | Las etiquetas de los niveles de probabilidad, del menor al mayor. El nivel *n* es la *n*-ésima etiqueta, contando desde 1. | De 2 a 10 etiquetas, ninguna vacía tras recortar. |
| `impactLevels` | arreglo de cadenas | sí | Lo mismo para el impacto. | Como arriba. |
| `bands` | arreglo de `{ "name": string, "from": integer }` | no | Franjas de la puntuación `probabilidad × impacto`: una puntuación pertenece a la última franja cuyo `from` es ≤ ella. | `from` estrictamente ascendente; el primero es 1; cada uno ≤ la puntuación máxima; `name` no vacío. |

Estos dos campos son la excepción a «todo campo del tipo es opcional»: un `risk-scale` sin ellos es
inválido. La escala por defecto, que la app ofrece cuando un repositorio no tiene ninguna (§ 6.2):

```json
{
  "type": "risk-scale",
  "id": "risk-scale-h5sc4l35x5a1",
  "name": "5 × 5",
  "revision": 1,
  "likelihoodLevels": ["Rare", "Unlikely", "Possible", "Likely", "Almost certain"],
  "impactLevels": ["Insignificant", "Minor", "Moderate", "Major", "Severe"],
  "bands": [
    { "name": "Low", "from": 1 },
    { "name": "Medium", "from": 5 },
    { "name": "High", "from": 12 },
    { "name": "Critical", "from": 20 }
  ]
}
```

Los colores no se guardan: una vista colorea las franjas por su orden, con la rampa del tema. Un
repositorio puede tener varias escalas; cada riesgo nombra aquella en la que están sus números.

### 4.5 `risk`

| Campo | Tipo | Obligatorio | Significado | Validación |
| --- | --- | --- | --- | --- |
| `ownerRef` | id de rol | no | El rol que responde por el riesgo. | Texto de la gramática de ids. |
| `controlRefs` | arreglo de ids de control | no | Los controles que atienden el riesgo (§ 5.4). | Reglas de lista de § 4.1. |
| `scaleRef` | id de risk-scale | cuando hay alguno de los cuatro valores | La escala en la que están los valores. | Texto de la gramática de ids. |
| `inherentLikelihood` | entero ≥ 1 | no | Probabilidad antes de los controles. | Con `inherentImpact` o ninguno; ≤ los niveles de la escala (§ 6.3). |
| `inherentImpact` | entero ≥ 1 | no | Impacto antes de los controles. | Con `inherentLikelihood`. |
| `residualLikelihood` | entero ≥ 1 | no | Probabilidad con los controles tal como funcionan hoy. | Con `residualImpact`. |
| `residualImpact` | entero ≥ 1 | no | Impacto con los controles tal como funcionan hoy. | Con `residualLikelihood`. |
| `assessedOn` | fecha | no | El día en que se juzgaron los valores por última vez. | `YYYY-MM-DD`. |

```json
{
  "type": "risk",
  "id": "risk-h9ov3rb00k1n",
  "name": "Overbooking",
  "description": "More bookings are confirmed than rooms are free.",
  "revision": 4,
  "ownerRef": "role-h6sh3f8t2s7v",
  "controlRefs": ["control-h0d41lyr3c0n"],
  "scaleRef": "risk-scale-h5sc4l35x5a1",
  "inherentLikelihood": 4,
  "inherentImpact": 3,
  "residualLikelihood": 2,
  "residualImpact": 3,
  "assessedOn": "2026-11-30"
}
```

Los valores son campos planos, no un objeto anidado, para que una celda de tabla, una columna de
Excel y un `null` en una actualización (`CatalogFields`) se dirijan cada uno exactamente a uno de
ellos. La categoría, la causa, la consecuencia y el tratamiento del riesgo no son campos (§ 16);
mientras tanto `attributes` guarda lo que un equipo quiera.

### 4.6 `control`

| Campo | Tipo | Obligatorio | Significado | Validación |
| --- | --- | --- | --- | --- |
| `ownerRef` | id de rol | no | El rol que ejecuta el control o responde por él. | Texto de la gramática de ids. |
| `kind` | enumeración | no | `preventive`, `detective` o `corrective`. | Uno de los nombres. |
| `method` | enumeración | no | `manual`, `semi-automated` o `automated`. | Uno de los nombres. |
| `frequency` | enumeración | no | Cada cuánto se ejecuta: `continuous`, `per-event`, `daily`, `weekly`, `monthly`, `quarterly`, `yearly`, `ad-hoc`. | Uno de los nombres. |
| `key` | booleano | no | `true`: un control clave. | `true` o `false`. |
| `evidenceRefs` | arreglo de ids de documento | no | Los objetos `document` que evidencian el control. Sus bytes son de RM-04. | Reglas de lista de § 4.1. |

```json
{
  "type": "control",
  "id": "control-h0d41lyr3c0n",
  "name": "Daily booking reconciliation",
  "revision": 2,
  "ownerRef": "role-h8ad7t0r3x5q",
  "kind": "detective",
  "method": "manual",
  "frequency": "daily",
  "key": true,
  "evidenceRefs": ["document-h6n1ght4ud1t"]
}
```

**Reservados, no se escriben:** `objectiveRefs` y `requirementRefs` (objetivos de control y
requisitos, tipos de RM-01 § 2.5 de un contrato posterior), `effectiveness`, `testedOn` y
`testResult` (pruebas de control). Un control no tiene ningún campo que diga que funciona: su
presencia no prueba nada (§ 6.4).

### 4.7 `kpi`

La **definición** de un indicador. Las mediciones no forman parte de ella.

| Campo | Tipo | Obligatorio | Significado | Validación |
| --- | --- | --- | --- | --- |
| `ownerRef` | id de rol | no | El rol que responde por el indicador. | Texto de la gramática de ids. |
| `unit` | cadena | no | La unidad del valor, como texto: `min`, `%`, `bookings`. | No vacía tras recortar; 32 caracteres como máximo. |
| `target` | número | no | El valor al que se aspira, en `unit`. | Un número JSON finito. |
| `direction` | enumeración | no | `higher` (más alto es mejor), `lower`, o `target` (lo más cercano a `target` es mejor). | Uno de los nombres. |
| `frequency` | enumeración | no | Cada cuánto se mide: los nombres de § 4.6. | Uno de los nombres. |
| `source` | enumeración | no | La clase de todo valor de este indicador: `manual` (evaluado por una persona), `simulated` (de una corrida de simulación) u `observed` (medido en la operación). | Uno de los nombres. |

```json
{
  "type": "kpi",
  "id": "kpi-h2ch3ck1nt1m",
  "name": "Check-in time",
  "description": "From the guest's arrival at the desk to the key handover.",
  "revision": 1,
  "ownerRef": "role-h6sh3f8t2s7v",
  "unit": "min",
  "target": 4,
  "direction": "lower",
  "frequency": "monthly",
  "source": "observed"
}
```

- **Sin valor actual, sin estado.** Un objeto `kpi` nunca guarda una medición, así que nada puede
  leerse como «0» o «en objetivo» cuando nadie lo midió. Faltante no es cero
  ([roadmap](ROADMAP.md) § 3).
- **Las mediciones se difieren al contrato de KPI (sesión 11).** Se le reservan: las entradas
  `records/kpi-observation/…` (bajo `records/`, un nombre que RM-01 § 1.1 ya reserva, así que toda
  versión que lee la versión 3 las conserva en silencio) y los campos de `kpi` `metric` (qué métrica
  de simulación lee un indicador `simulated`), `thresholds` y `current`. Ninguna versión bajo este
  contrato los escribe.

### 4.8 `role`: `poolLinks`

Se añade un campo al tipo `role` existente, después de `unitRef`. Se especifica en § 7.

## 5. Referencias

### 5.1 Dónde se guarda cada relación

Cada relación se guarda **en un solo lado**; el otro lado se deriva del índice de usos.

| Relación | Se guarda en | Campo | Espera |
| --- | --- | --- | --- |
| una persona ocupa un puesto | `person` | `positionRefs` | `position` |
| un puesto está en una unidad | `position` | `unitRef` | `unit` |
| un puesto desempeña un rol | `position` | `roleRefs` | `role` |
| un rol pertenece a una unidad (RM-01) | `role` | `unitRef` | `unit` |
| una unidad bajo otra (RM-01) | `unit` | `parentRef` | `unit` |
| responsable de un riesgo, control o KPI | `risk`, `control`, `kpi` | `ownerRef` | `role` |
| un riesgo atendido por un control | `risk` | `controlRefs` | `control` |
| un riesgo evaluado en una escala | `risk` | `scaleRef` | `risk-scale` |
| un control evidenciado por un documento | `control` | `evidenceRefs` | `document` |
| un elemento o un proceso tiene riesgo, control, KPI | el BPMN | `lila:riskRef`, `lila:controlRef`, `lila:kpiRef` | `risk`, `control`, `kpi` |
| rol ↔ pool de simulación | `role` | `poolLinks` | un id de proceso y una clave de pool (§ 7) |

### 5.2 Desde el BPMN: elementos y procesos enteros

La extensión BPMN no cambia (decisión 3 del orquestador; RM-01 § 3.1). `lila:riskRef`,
`lila:controlRef` y `lila:kpiRef` en un elemento guardan el id de un `risk`, `control` o `kpi`.

**Un riesgo, control o KPI de un proceso entero** es el mismo elemento en el propio `bpmn:process`.
`annotateElement(xml, <id BPMN del proceso>, { refs: { riskRef: [...] } })` lo escribe ahí hoy,
`readCatalogReferences` lo lee, y `usageIndex` lo lista con `element` igual al id BPMN del proceso
**(ejecutado)**. Consecuencias:

- Ningún archivo de riesgo, control o KPI guarda una referencia a un proceso o a un elemento, así
  que la relación no puede guardarse dos veces. «Los riesgos de un proceso» es el índice de usos
  filtrado por proceso (§ 11).
- Un uso cuyo `element` es el id de un `bpmn:process` de ese modelo es un uso **a nivel de
  proceso**; las vistas dicen «el proceso», no el id.
- En una colaboración, el proceso de cada pool lleva los suyos. Lila no pone estas referencias en
  `bpmn:collaboration` ni en `bpmn:participant`.

`lila:controlRef` en un elemento dice dónde se ejecuta el control; `risk.controlRefs` dice qué
riesgos atiende. Son relaciones distintas y ninguna implica la otra.

### 5.3 Organización: persona → puesto → unidad y roles

El organigrama de ADONIS (§ 13) tiene unidades organizativas, roles y ejecutores. Lila mantiene el
rol como aquello a lo que hablan los procesos, y añade el puesto como la articulación entre el
organigrama y los roles:

- Una **persona** ocupa cero o más **puestos**. Una persona nunca referencia un rol ni una unidad
  directamente: un solo camino, para que «quién desempeña este rol» tenga una sola respuesta.
- Un **puesto** está como mucho en una **unidad** y desempeña cero o más **roles**.
- Un **rol** conserva su propio `unitRef` (RM-01 § 2.2): la unidad dueña de la responsabilidad.
  Puede diferir de la unidad de un puesto que lo desempeña (un rol Billing clerk de Finance,
  desempeñado por un puesto de Reception desk). Eso no se informa.
- **Línea de reporte (derivada, nunca guardada):** un puesto reporta a los puestos `head` de su
  unidad; un puesto `head` reporta a los puestos `head` de la unidad ancestra más cercana que tenga
  alguno. Un puesto sin unidad se lista aparte.
- **Quiénes tienen un rol (derivado):** las personas cuyos puestos lo listan.

**La responsabilidad sigue apuntando a un rol.** La regla de RM-01 § 2.2 se mantiene y se extiende:
el `ownerRef` de un `system`, `document`, `risk`, `control` y `kpi` es un id de rol, nunca un
puesto, una persona ni una unidad. Las personas detrás de un responsable se derivan (rol → puestos →
personas), así que un cambio de personal edita un archivo `person` y ningún campo de responsable.

### 5.4 Riesgo ↔ control

Se guarda en el riesgo (`controlRefs`), como lo muestra ADONIS («Required controls» es un atributo
del riesgo, § 13). Los riesgos de un control son los usos del control con `field: "controlRefs"`.
Un control puede atender varios riesgos y un riesgo puede tener varios controles. El vínculo dice
que el control está pensado para el riesgo; no dice nada sobre si funciona (§ 6.4).

## 6. Evaluación del riesgo

### 6.1 Valores

Una evaluación son hasta dos pares en una escala: **inherente** (antes de los controles) y
**residual** (con los controles tal como funcionan hoy). Cada par es un nivel de probabilidad y un
nivel de impacto, enteros de 1 al número de niveles de la escala. La **puntuación** de un par es
`probabilidad × impacto`; se deriva y nunca se guarda.

### 6.2 La escala

- La escala vive en el repositorio como un objeto `risk-scale` (§ 4.4) y el riesgo la nombra
  (`scaleRef`). **No hay una escala incorporada que se aplique en silencio**: un número en un
  archivo siempre dice en qué escala está, así que un cambio posterior del valor por defecto de la
  app nunca reinterpreta un valor guardado.
- Cuando un usuario evalúa por primera vez un riesgo en un repositorio sin escala, la app crea la
  escala 5 × 5 por defecto de § 4.4 (etiquetas en el idioma de la interfaz en ese momento; después
  son datos) **en el mismo comando deshacible** que la evaluación. Los agentes tienen lo mismo como
  una sola operación (§ 11).
- Con exactamente una escala la interfaz no pregunta cuál; con varias, sí.
- **Editar una escala.** Renombrar un nivel o una franja, o cambiar las franjas, es una
  actualización normal. Cambiar el **número** de niveles se rechaza mientras un riesgo de la escala
  tenga un valor por encima del número nuevo (`LILA-CATALOG`, motivo `scale-in-use`, con los
  riesgos). Insertar o reordenar niveles cambia lo que significan los números guardados; la app
  avisa antes, y nada se renumera automáticamente.

### 6.3 Sin evaluar

- **Faltante no es cero.** Un riesgo sin `inherentLikelihood`/`inherentImpact` no tiene evaluación
  inherente; lo mismo para la residual. En un archivo no hay `0`, ni `null`, ni un nivel «N/A».
- Un par está entero o ausente: un valor sin su pareja es inválido (§ 4.1).
- Residual sin inherente es válido (un equipo puede juzgar solo el residual). Residual por encima
  del inherente es válido y no se informa: es un juicio, y el archivo lo registra.
- Cualquiera de los cuatro valores exige `scaleRef`; `scaleRef` sin valores es válido (la escala
  elegida, aún sin evaluar).
- Un valor por encima del número de niveles de la escala, o valores cuyo `scaleRef` está sin
  resolver, se conservan como están y se muestran como **no ubicables** (§ 8.2,
  `W-RIESGO-FUERA-DE-ESCALA`). Nunca se recortan al rango.
- `assessedOn` ausente se muestra como «sin fecha». Todo valor de este contrato es de clase
  **evaluado manualmente** por construcción (roadmap § 3, regla de Insights).

### 6.4 Los controles nunca reducen la exposición por sí solos

- `residualLikelihood` y `residualImpact` cambian **solo** cuando alguien los escribe. Ninguna
  operación, importación, vista ni lint deriva, sugiere dentro del archivo ni ajusta un valor
  residual.
- Añadir, quitar, sustituir o borrar un control (o cambiar su `kind`, su `key` o cualquier otra
  cosa) nunca cambia ningún campo de evaluación. `replaceWith` y `removeReferences` sobre un control
  editan solo `controlRefs`.
- Un riesgo con controles y sin par residual es «residual sin evaluar». **No** se muestra en su
  posición inherente, ni en una reducida.
- Ninguna vista puede presentar «tiene controles» como «mitigado». Los conteos de controles son
  conteos.

### 6.5 De qué se calcula el mapa de calor

Para una escala y una **base** (`inherent` o `residual`), el mapa de calor de las sesiones 8–9 es
una función pura del catálogo:

- una cuadrícula `likelihoodLevels.length × impactLevels.length`; la celda (*l*, *i*) lista los ids
  de los riesgos con `scaleRef` = esa escala cuyo par para la base es (*l*, *i*), con su puntuación
  y su franja;
- **`notAssessed`**: los riesgos de esa escala sin par para la base, y los riesgos sin `scaleRef`
  (listados en la vista de cada escala como sin asignar);
- **`notPlaceable`**: los riesgos cuyo par está fuera de la cuadrícula.

Cada riesgo del catálogo aparece exactamente en uno de los tres para una escala y una base dadas, o
pertenece a otra escala. Nada más entra: ni los controles, ni los usos en BPMN, ni los resultados de
simulación. Los filtros (por responsable, unidad, proceso) restringen primero el conjunto de riesgos
y luego aplican la misma regla.

## 7. Rol ↔ pool de simulación (#96, LILA-096)

Los roles de RACI y los pools de simulación siguen siendo cosas distintas (roadmap § 3, «Resource
linkage»). El vínculo explícito se guarda **del lado del catálogo**, en el rol:

| Campo | Tipo | Obligatorio | Significado | Validación |
| --- | --- | --- | --- | --- |
| `poolLinks` | arreglo de `{ "process": id de proceso, "pool": string }` | no | Los pools de recursos del escenario de un proceso que representan a este rol en la simulación. | `process` de la gramática de ids de proceso; `pool` una cadena no vacía; ningún par repetido; una lista vacía no se escribe. |

```json
{
  "type": "role",
  "id": "role-h5rc9p4t1n6s",
  "name": "Receptionist",
  "revision": 3,
  "unitRef": "unit-h3rc6p1d5k8e",
  "poolLinks": [{ "process": "process-h1chk1n0a2b3", "pool": "receptionist" }]
}
```

- `process` es el id de proceso de RM-01 § 3.2; `pool` es una clave de `resources` en los
  escenarios de ese proceso (`docs/SCENARIO_FORMAT.md` § 2.4). El vínculo no nombra un escenario:
  vale para todo escenario del proceso que tenga un pool con esa clave, que es como los escenarios
  AS-IS y TO-BE comparten pools mediante `extends`.
- **Por qué del lado del catálogo.** El `ResourceSchema` del escenario es un objeto estricto
  (`packages/engine/src/scenario.ts`): un miembro nuevo lo rechazaría todo motor que no lo conozca
  y cambiaría los bytes del escenario, su revisión en el manifiesto (`scenarioRevisions`) y con ella
  la vigencia de sus corridas (`isCurrentRun`). Un campo en el rol no toca nada de eso.
- **Los resultados siguen idénticos byte a byte.** Añadir, cambiar o quitar una entrada de
  `poolLinks` escribe el archivo del rol y nada más: ningún archivo de escenario, ningún
  `scenarioRevisions`, ninguna revisión de modelo, ninguna corrida guardada. `lila run` y
  `run_simulation` sobre el mismo modelo, escenario y semilla dan los mismos bytes antes y después.
  La aceptación de la porción que lo añade los compara.
- **Nunca capacidad automática.** El `core/` del motor no lee el catálogo. Un vínculo no crea
  ningún pool, y no cambia `capacity`, `costPerHour`, `fixedCost` ni `calendar`. Crear un rol,
  asignar RACI, añadir un puesto (`head` o no) o una persona, o contar las personas de un rol nunca
  crea ni cambia un pool. Ningún campo de `position` ni de `person` expresa capacidad, y no se
  reserva ninguno.
- El vínculo es para **leer**: mostrar la utilización y el coste de un pool junto a su rol, y
  mostrar qué roles de un RACI no tienen pool. Cualquier comando que copie en una u otra dirección
  (un pool a partir de un rol, un rol a partir de un pool) es explícito, deshacible y pertenece a su
  propio issue.
- **Los vínculos sin resolver** se conservan y se informan (§ 8.2, `W-ENLACE-POOL`): el proceso no
  existe, o ningún escenario suyo tiene ese pool. Renombrar una clave de pool en un escenario no
  reescribe vínculos. Borrar un proceso quita las entradas de `poolLinks` que lo nombran en el mismo
  comando, con cada uno de esos roles una revisión arriba.

## 8. Ciclos y referencias a objetos que no existen

### 8.1 Ciclos

Ninguna relación de este contrato es jerárquica sobre un mismo tipo: no hay `reportsTo`, los riesgos
y los controles no se anidan, y todo campo de referencia apunta a un tipo distinto del propio. **No
puede escribirse ningún ciclo nuevo, y no existe ninguna regla de ciclos nueva.** La única jerarquía
existente, `unit.parentRef`, conserva su regla sin cambios: una escritura que cerraría un ciclo se
rechaza (`LILA-CATALOG`, motivo `parent-cycle`, `updateCatalogObject` y `deleteCatalogObject`), y un
ciclo encontrado en un archivo se muestra roto en la unidad repetida, que `unitTree` lista como raíz
marcada `cycle: true` (`packages/engine/src/project/raci-view.ts`). El organigrama (§ 11) se
construye sobre `unitTree` y hereda esa presentación. La línea de reporte derivada de § 5.3 sube por
`parentRef` y **debe** detenerse en una unidad que ya visitó.

### 8.2 Referencias a objetos que no existen (#761)

Para cada campo de referencia de § 5.1 y para `poolLinks`:

| Situación | Al leer | Al escribir a través del motor | Dónde se ve |
| --- | --- | --- | --- |
| El id no coincide con ningún objeto del tipo esperado | Se acepta, se conserva como está, se muestra sin resolver con el id (RM-01 § 3.4) | **Se rechaza**: `LILA-CATALOG`, motivo `no-reference` (`field`, `type`, `id`) | `usageIndex().unresolved`; lint `W-REF-SIN-CATALOGO`; el formulario y la celda de la tabla muestran el id marcado como sin resolver |
| El id existe bajo otro tipo | Lo mismo: sin resolver para este campo (RM-01 § 2.3: una referencia se resuelve por el tipo que espera) | Se rechaza, mismo motivo, con `found: <type>` | El mismo aviso, cuyo mensaje nombra el tipo encontrado |
| Un id repetido en una lista | Se acepta; cuenta como un uso | Se rechaza: motivo `duplicate-reference` | Lint `W-REF-DUPLICADA` |
| Un valor fuera de la escala, o valores con un `scaleRef` sin resolver | Se acepta, se conserva, no ubicable (§ 6.3) | Se rechaza: motivo `scale-range` | Lint `W-RIESGO-FUERA-DE-ESCALA`; `notPlaceable` del mapa de calor |
| Una entrada de `poolLinks` cuyo proceso o pool no existe | Se acepta, se conserva | Falta el proceso: se rechaza (`no-reference`). Falta el pool en todos los escenarios del proceso: **se acepta** (los escenarios se editan aparte) | Lint `W-ENLACE-POOL` |
| `lila:riskRef`/`controlRef`/`kpiRef` del BPMN a un objeto que falta | Como hoy: se conserva, `W-REF-SIN-CATALOGO` | Como hoy: `annotate_element` escribe los ids tal como se dan (RM-01 § 8) | Como hoy |

- **El rechazo al escribir es nuevo y se aplica solo a los campos de referencia del catálogo.** Hoy
  `applyFields` comprueba la gramática de `unitRef`, `parentRef` y `ownerRef` y no que el objeto
  exista **(leído)**, que es el punto de #761 «a `parentRef` to a missing unit is accepted by
  `updateCatalogObject`». Este contrato lo fija para todo campo de referencia del catálogo, viejo y
  nuevo: un campo se comprueba contra el documento **tal como queda después de la operación**, así
  que un lote (una importación de Excel, § 10) puede crear un objeto y referenciarlo en un solo
  comando. Las referencias del BPMN siguen libres: el catálogo puede llenarse después del diagrama.
- Un campo sin cambios nunca se vuelve a comprobar: un objeto cuyo `ownerRef` ya está sin resolver
  todavía puede renombrarse.
- **Hoy el lint informa solo de las referencias sin resolver del BPMN** (`lintCatalog` se salta los
  usos que no son de proceso) **(leído)**. Bajo este contrato toda referencia sin resolver del
  índice de usos es un aviso. Todos son avisos, nunca errores, y solo en un repositorio de versión 3.

Diagnósticos, todos de gravedad **aviso**, en `catalogWarnings` de `lila validate` y
`validate_bpmn` y en la lista de problemas de la app. Los mensajes se localizan como los existentes;
el texto en inglés es:

| Código | Texto |
| --- | --- |
| `W-REF-SIN-CATALOGO` (existente, ampliado) | `<type>/<id>: the <field> reference "<ref>" matches no <expected> object in the catalog; it is kept as it is.` Con otro tipo encontrado: `… matches no <expected> object in the catalog (a <found> has that id); it is kept as it is.` |
| `W-REF-DUPLICADA` | `<type>/<id>: <field> lists "<ref>" more than once; it counts once.` |
| `W-RIESGO-FUERA-DE-ESCALA` | `risk/<id>: the <inherent\|residual> assessment (<l>, <i>) is outside the scale <scale>; it is kept as it is and not placed.` |
| `W-ENLACE-POOL` | `role/<id>: the pool link "<pool>" of process <process> matches no <process\|resource pool of its scenarios>; it is kept as it is.` |

### 8.3 El índice de usos

Las formas de RM-01 § 4 se mantienen; crecen las listas de nombres.

- Usos en procesos: **ningún nombre de relación nuevo**. `riskRef`, `controlRef` y `kpiRef` ya
  existen; `element` puede ser el id BPMN del proceso (§ 5.2).
- Usos en objetos, `{ "object": <type>/<id>, "field": … }`: `field` gana `roleRefs`,
  `positionRefs`, `controlRefs`, `evidenceRefs` y `scaleRef`; `unitRef` y `ownerRef` ahora vienen
  también de `position`, `risk`, `control` y `kpi`. Un campo de lista da **un uso por id
  distinto**; la posición en la lista no forma parte de un uso.
- `unresolved` gana los mismos campos, más `found: <type>` cuando el id existe bajo otro tipo.
- Los `poolLinks` no son usos de catálogo (un proceso y un pool no son objetos de catálogo). El
  índice gana `poolLinks`: `{ "role": <id>, "process": <id de proceso>, "pool": <clave>,
  "resolved": boolean }`, en orden de catálogo.
- Los objetos cargados en solo lectura (§ 2.5) aportan sus campos de referencia válidos.

### 8.4 Borrado seguro

RM-01 § 3.4 se aplica a los seis tipos: borrar un objeto en uso se rechaza (`E-OBJETO-EN-USO`, en
el motor `LILA-OBJECT-IN-USE`) con sus usos, salvo que se dé `replaceWith` o `removeReferences`. Un
solo comando deshacible; cada objeto que cambia sube una revisión, una vez.

| Campo | `removeReferences` | `replaceWith` |
| --- | --- | --- |
| Escalar (`unitRef`, `ownerRef`) | El campo se quita. | El campo toma el id nuevo. |
| Lista (`roleRefs`, `positionRefs`, `controlRefs`, `evidenceRefs`) | El id se quita de la lista; una lista que queda vacía se quita. | El id se sustituye **en su sitio**. Si el sustituto ya está en la lista, la entrada sustituida se descarta y la existente se queda donde está: nunca se escribe un duplicado. |
| `scaleRef` | El campo se quita **junto con** los cuatro valores de evaluación y `assessedOn` de cada riesgo: unos números sin escala no significan nada. El rechazo que lo precede lista esos riesgos. | Solo se permite cuando el sustituto tiene el mismo número de niveles de probabilidad y de impacto; si no, se rechaza (`LILA-CATALOG`, motivo `replace-scale`). Los valores no se tocan. |
| `lila:riskRef`, `controlRef`, `kpiRef` del BPMN | Como hoy (`rewriteCatalogReferences`): se quitan. | Como hoy: se reescriben; una referencia que repetiría una que el elemento ya tiene se descarta. |

- Borrar un `risk` o un `control` nunca cambia un campo de evaluación de ningún otro objeto (§ 6.4).
- Borrar una `person` nunca se rechaza por uso: nada referencia a una persona.
- Borrar un `document` que un control lista en `evidenceRefs` se rechaza como cualquier otro uso;
  qué pasa con sus bytes es de RM-04.
- Los usos en objetos cargados en solo lectura (§ 2.5) cuentan para el rechazo. `replaceWith` y
  `removeReferences` se rechazan mientras un objeto así tenga un uso (`LILA-CATALOG`, motivo
  `read-only`, nombrándolo): el comando no puede reescribir un archivo que no debe tocar, y nunca
  deja una referencia atrás a propósito.

## 9. Salidas idénticas byte a byte

Una vez implementado este contrato, esto **debe** seguir idéntico byte a byte:

- **Archivos y carpetas de versión 1 y 2** sin estos objetos, tras abrir y guardar: sin cambios
  respecto de RM-01 § 8.
- **Archivos y carpetas de versión 3 que no tienen ninguno de los seis tipos ni `poolLinks`**, tras
  abrir y guardar, y tras cualquier operación de catálogo sobre `role`, `unit`, `system` o
  `document`: los mismos bytes que escribe 2.0.0-alpha.2. El orden canónico de los cuatro tipos
  existentes no cambia; `poolLinks` se escribe solo cuando está presente.
- **Un objeto que nadie cambió** conserva los bytes con los que se leyó (RM-01 § 2.4), sea cual sea
  su formato, para los seis tipos, incluido uno cargado en solo lectura.
- **Simulación**: `lila run`, `run_simulation`, las corridas guardadas y toda exportación de
  resultados (CSV, XLSX, registro de eventos, gráficas) para el mismo modelo, escenario y semilla,
  antes y después de añadir, cambiar o quitar cualquier objeto de este contrato o cualquier entrada
  de `poolLinks` (§ 7).
- **Archivos de escenario y `scenarioRevisions`**: nunca los escribe una operación de catálogo.
- **Exportaciones existentes**: el documento del proceso (Word y HTML), la matriz RACI por proceso y
  el CSV y el XLSX de la vista RACI, y el informe por rol, para un repositorio sin objetos de los
  seis tipos. Con esos objetos presentes también siguen idénticas **hasta** que un issue añada
  explícitamente una sección para ellos; una exportación nunca gana una sección como efecto
  secundario de una porción de catálogo.
- **Escrituras de la CLI y del MCP que no conocen estos tipos** (`patch_scenario`,
  `run_simulation` con `saveRun`, `create_process`, `edit_process`, `import_scenario_sheet`,
  renombrar un proceso): todo archivo de objeto de los seis tipos byte a byte, como exige RM-01 § 8
  para el catálogo. `annotate_element` escribe los ids de `riskRef`/`controlRef`/`kpiRef`
  exactamente como se dan.
- **Borrar un proceso** es la única escritura a nivel de proceso que toca el catálogo: reescribe
  los roles cuyo `poolLinks` nombraba el proceso (§ 7) y nada más.

## 10. Representación en tabla y en Excel

Las sesiones 4 y 6 construyen tablas, exportación a Excel, importación del catálogo desde Excel y un
editor en la tabla. Esta tabla es normativa para que una exportación se importe de vuelta sin
cambios; el flujo de importación (vista previa, conflictos, creación de filas nuevas) pertenece a
su issue.

**Una hoja por tipo**, con el nombre del tipo. La fila 1 tiene las claves de columna de abajo,
exactas; un encabezado localizado puede ir en un comentario de celda o en una segunda fila de
encabezado, nunca en lugar de la clave. Columnas en este orden: `id`, `name`, `description`,
`revision`, los campos del tipo en el orden de § 4, luego `attributes`. A cada columna de referencia
la sigue su acompañante.

| Clase de campo | Columna | Celda | Importación |
| --- | --- | --- | --- |
| `id` | `id` | Texto. | La clave de la fila. Vacía: un objeto nuevo, con id generado. Nunca se empareja por nombre. |
| `revision` | `revision` | Número. | Se lee como `baseRevision` (RM-01 § 5.4); una fila cuya revisión está desfasada se rechaza (`E-REVISION`), no se fusiona. Nunca se escribe desde la hoja. |
| Texto (`name`, `description`, `unit`) | el campo | Texto. | Celda vacía: el campo se quita (`name` no puede quedar vacío). |
| Enumeración (`kind`, `method`, `frequency`, `direction`, `source`) | el campo | El nombre (`detective`), no una etiqueta traducida. | Un nombre desconocido rechaza la fila. |
| Booleano (`head`, `key`) | el campo | `TRUE`, o vacía. | `TRUE`/`true`/`1` es verdadero; vacía, `FALSE`/`false`/`0` es falso. |
| Entero, número (`inherentLikelihood`…, `target`) | el campo | Celda numérica. | Vacía: se quita. Un texto que no es un número rechaza la fila. Nunca se redondea. |
| Fecha (`assessedOn`) | el campo | **Texto** `YYYY-MM-DD`, no una fecha de hoja de cálculo. | Una celda de fecha de hoja de cálculo se acepta y se lee como su fecha de calendario; cualquier otra cosa rechaza la fila. |
| Referencia (`unitRef`, `ownerRef`, `scaleRef`) | el campo | El id. | Vacía: se quita. |
| Lista de ids (`roleRefs`, `positionRefs`, `controlRefs`, `evidenceRefs`) | el campo | Los ids unidos por `; ` (punto y coma, espacio). Los ids no pueden contener `;` ni espacios, así que **no hay escape**. | Se parte por `;`, cada parte se recorta, las partes vacías se descartan. Celda vacía: se quita. |
| Acompañante de una referencia o lista | `<field>.name` | Los nombres de los objetos referenciados, en el mismo orden, unidos por `; `; un id sin resolver se muestra como el id entre corchetes. | **Solo lectura: nunca se interpreta.** Un acompañante cambiado se ignora y la importación lo dice. |
| Listas que no son de ids (`likelihoodLevels`, `impactLevels`, `bands`, `poolLinks`, `attributes`) | el campo | El texto JSON del arreglo, compacto (`["Rare","Unlikely"]`). Las etiquetas, las claves de pool y los valores de atributos pueden contener cualquier carácter, así que ningún separador es seguro. | Se interpreta como JSON; un texto que no es válido para el campo rechaza la fila. Vacía: se quita. |

- Una fila rechazada no cambia nada y se informa con su hoja, su fila y el diagnóstico del campo de
  § 4.1 o § 8.2; si las demás filas se aplican lo decide el issue, pero **una importación es un solo
  comando deshacible**.
- La exportación a CSV de la misma tabla usa las mismas celdas; la regla contra la inyección de
  fórmulas del escritor de CSV existente (#743) se le aplica sin cambios.
- El editor en la tabla escribe con las mismas operaciones de catálogo que los formularios (roadmap
  § 3, «Shared editing»): editar una celda es un `updateCatalogObject` con la `revision` de la fila.

## 11. Esbozo de la superficie del motor

Un esbozo: nombres y formas para que los issues enuncien su aceptación, no código que exista. Todo
puro, en `packages/engine/src/project/`, sin `node:*`; `core/` sigue libre de código de catálogo.

**`catalog.ts`**

```ts
const CATALOG_TYPES = ['role', 'unit', 'system', 'document',
  'position', 'person', 'risk-scale', 'risk', 'control', 'kpi'] as const;
// TYPE_FIELDS gains the six types in the order of § 4, and role: ['unitRef', 'poolLinks'].
// catalogObjectProblem(value) keeps checking the envelope; new:
function catalogFieldProblems(object: CatalogObject): string[]; // § 4 rules; [] when valid
```

**`catalog-ops.ts`** — hoy `SETTABLE` admite `role: ['unitRef']`, `unit: ['parentRef']`,
`system: ['ownerRef', 'url']`, `document: ['ownerRef', 'url']`, y `CatalogFields` tipa esos cuatro
nombres. Debe aceptar, por tipo:

| Tipo | Campos que se pueden fijar |
| --- | --- |
| `role` | `unitRef`, `poolLinks` |
| `position` | `unitRef`, `roleRefs`, `head` |
| `person` | `positionRefs` |
| `risk-scale` | `likelihoodLevels`, `impactLevels`, `bands` |
| `risk` | `ownerRef`, `controlRefs`, `scaleRef`, `inherentLikelihood`, `inherentImpact`, `residualLikelihood`, `residualImpact`, `assessedOn` |
| `control` | `ownerRef`, `kind`, `method`, `frequency`, `key`, `evidenceRefs` |
| `kpi` | `ownerRef`, `unit`, `target`, `direction`, `frequency`, `source` |

`CatalogFields` pasa a ser un mapa de nombre de campo a valor (`null` quita), comprobado contra la
tabla; un campo de lista se sustituye entero, como los arreglos del escenario. Motivos nuevos de
`CatalogProblem`, todos `LILA-CATALOG`: `no-reference`, `duplicate-reference`, `scale-range`,
`scale-in-use`, `replace-scale`. `read-only` cubre también un objeto con campos del tipo inválidos.
Operaciones nuevas:

```ts
// § 6.2: sets the assessment; creates the default scale first when the repository has none.
function assessRisk(document, request: { id: string; baseRevision: number; scaleRef?: string;
  inherent?: { likelihood: number; impact: number } | null;
  residual?: { likelihood: number; impact: number } | null;
  assessedOn?: string | null; defaultScaleLabels?: DefaultScaleLabels }): CatalogOperationResult;
// § 10: several creates and updates as one operation, references checked at the end.
function applyCatalogBatch(document, rows: readonly CatalogBatchRow[]): CatalogBatchResult;
```

**`usage.ts`**

```ts
const REFERENCE_FIELDS: Record<string, Record<string, { type: string; many?: true }>>;
interface UsageIndex { /* as today, plus */ poolLinks: readonly PoolLinkUse[]; }
```

**Vistas derivadas** (cada una `readonly`, en orden determinista: por nombre con la colación `en`,
luego por id, como hace `unitTree`):

```ts
// Session 7. unitTree plus, per unit, its positions (head first) with their roles and persons;
// positions without a unit and persons without a position are listed apart.
function orgChart(catalog): { units: OrgUnitNode[]; unplacedPositions: OrgPosition[]; unplacedPersons: CatalogObject[] };
// The positions and persons behind a role (§ 5.3).
function roleHolders(catalog, roleId: string): { positions: CatalogObject[]; persons: CatalogObject[] };
// Sessions 8–9. Rows = risks, columns = controls, a cell is true when the risk lists the control;
// plus risks without controls and controls without risks. Unresolved ids are listed, not dropped.
function riskControlMatrix(catalog): RiskControlMatrix;
// § 6.5.
function riskHeatmap(catalog, options: { scale: string; basis: 'inherent' | 'residual'; risks?: readonly string[] }):
  { cells: HeatmapCell[][]; notAssessed: string[]; notPlaceable: string[] };
// The risks, controls and KPIs of a process, from the usage index: process-level and per element.
function processRegister(document, index, processId: string): ProcessRegister;
// § 7. For each link, the pool as each scenario of the process resolves it (capacity, costs), read-only.
function rolePools(document, roleId: string): RolePool[];
// § 10. Header keys and cells of one type's sheet; the import is its inverse.
function catalogTable(document, type: string): { columns: string[]; rows: CellValue[][] };
```

**`catalog-lint.ts`** — `CatalogWarning` hoy exige `slug` y `element`. Pasa a ser una unión: la
forma de proceso existente, y `{ code, object: <type>/<id>, field?, ref?, message }` para los avisos
de § 8.2.

**CLI y MCP** — `lila catalog create|update` y `create_catalog_object`/`update_catalog_object`
aceptan los campos de la tabla de arriba; sus nombres y la forma de sus opciones pertenecen a los
issues.

## 12. Diagnósticos, en un solo lugar

| Cuándo | Código | Motivo / texto |
| --- | --- | --- |
| Lectura: campo del tipo inválido | `problems` | `<file>: <detail> Loaded read-only; kept as is.` |
| Escritura: valor inválido | `LILA-CATALOG` | `invalid` |
| Escritura: referencia a nada, o a otro tipo | `LILA-CATALOG` | `no-reference` |
| Escritura: id repetido en una lista | `LILA-CATALOG` | `duplicate-reference` |
| Escritura: valor fuera de la escala | `LILA-CATALOG` | `scale-range` |
| Escritura: escala reducida por debajo de valores en uso | `LILA-CATALOG` | `scale-in-use` |
| Borrado: escala sustituida por una de otro tamaño | `LILA-CATALOG` | `replace-scale` |
| Escritura sobre un objeto de solo lectura, o un borrado que tendría que reescribir uno | `LILA-CATALOG` | `read-only` |
| Borrado en uso | `LILA-OBJECT-IN-USE` (`E-OBJETO-EN-USO`) | como RM-01 § 3.4 |
| Revisión desfasada | `LILA-REVISION` (`E-REVISION`) | como RM-01 § 5.4 |
| Lint | `W-REF-SIN-CATALOGO`, `W-REF-DUPLICADA`, `W-RIESGO-FUERA-DE-ESCALA`, `W-ENLACE-POOL` | § 8.2 |

No se introduce ningún código público `E-` nuevo: todo rechazo es un motivo del `LILA-CATALOG`
existente, que cada interfaz redacta.

## 13. Evidencia de ADONIS

Páginas del manual de usuario de ADONIS 19.1 abiertas el 2026-12-07 mediante un agente de descarga
(todas respondieron). Dos eran largas y solo su primera parte se leyó literalmente; los hechos
tomados del resto resumido se marcan **resumen**. Nada se observó en un ADONIS en ejecución.

| Capacidad | ADONIS 19.1 | Fuente | Lila |
| --- | --- | --- | --- |
| Organigrama | «Working Environment Models describe the structure of an organisation (organisation chart)»; se anidan mediante modelos subordinados. **Documentado.** | [mty-000000](https://docs.boc-group.com/adonis/en/docs/19.1/user_manual/mty-000000/) | El organigrama se deriva de objetos de catálogo (§ 11); un organigrama dibujado es de RM-02. |
| Unidades, roles, ejecutores | El tema de búsqueda «Organisation» lista «Working Environment Models, Performers, Users, Organisational Units and Roles». **Documentado.** Un objeto «Position» **no** está en ninguna página leída. | [searc-000000](https://docs.boc-group.com/adonis/en/docs/19.1/user_manual/searc-000000/) | **Difiere a propósito:** Lila añade `position` entre la persona y el rol (§ 5.3). `person` es el ejecutor; no hay objeto de usuario. |
| Relaciones de rol y unidad | Insights muestra «Belongs to» para un rol y una unidad, un responsable (manager), «Assigned Roles» y el número de ejecutores/usuarios asignados (**resumen**). Qué lado guarda la relación no se dice: **inferido**. | [igh-000000](https://docs.boc-group.com/adonis/en/docs/19.1/user_manual/igh-000000/) | `role.unitRef` (RM-01); el responsable como `position.head`; conteos derivados. |
| Atributos del riesgo | El «Risk and Control Overview» muestra «Likelihood», «Impact», «Detection», «Value at risk», «Responsible person», «Required controls». **Documentado.** Inherente frente a residual, tamaños y etiquetas de escala: **no están en las páginas leídas**. | [igh-000000](https://docs.boc-group.com/adonis/en/docs/19.1/user_manual/igh-000000/) | **Difiere a propósito:** pares inherente y residual en una escala explícita (roadmap § 3). Sin nivel de detección y sin valor monetario en riesgo (§ 16). |
| Riesgo → control | «Required controls» es un atributo del riesgo. **Documentado.** | la misma | `risk.controlRefs`: el mismo lado. |
| Riesgo en un proceso o tarea | Hay widgets que listan los riesgos de un proceso y de sus tareas (**resumen**); el nombre de la relación no se da: **inferido**. | la misma | `lila:riskRef` en el elemento o en el `bpmn:process` (§ 5.2). |
| Matriz de riesgos | Un gráfico de burbujas con dos atributos como ejes, y «evaluation of Risks» como caso de uso. **Documentado** como gráfico; un mapa de calor con ese nombre **no** está en las páginas leídas. | [modwv-00000](https://docs.boc-group.com/adonis/en/docs/19.1/user_manual/modwv-00000/) | Una cuadrícula definida en § 6.5, con conjuntos explícitos de sin evaluar y no ubicables. |
| Atributos del control | «Control Pools describe the actions that have to be carried out to avoid or prevent the occurrence of risks»; un atributo «Control method» con el valor «Automatically». **Documentado.** Clase, frecuencia, control clave, evidencia: **no están en las páginas leídas** — campos propios de Lila, práctica común de GRC, no paridad con el proveedor. | [mty-000000](https://docs.boc-group.com/adonis/en/docs/19.1/user_manual/mty-000000/), [searc-000000](https://docs.boc-group.com/adonis/en/docs/19.1/user_manual/searc-000000/) | `method` coincide; el resto es de Lila. |
| Objetivos de control | «Assigned control objectives» con madurez actual y objetivo. **Documentado.** | [igh-000000](https://docs.boc-group.com/adonis/en/docs/19.1/user_manual/igh-000000/) | Fuera de alcance; nombres reservados (§ 4.6). |
| Atributos del KPI | El widget de KPI muestra «State», «Current value», «Target value», «Unit», «Periodicity». **Documentado.** Dirección, umbrales, historial de mediciones: **no están en las páginas leídas**. | la misma | `target`, `unit`, `frequency`. **Difiere a propósito:** sin valor actual ni estado en la definición; `source` es de Lila (roadmap § 3). |
| Importación desde Excel | «you can import or update objects and their attributes from an Excel spreadsheet», mediante una configuración XML que importa un administrador, con vista previa de la importación. **Documentado.** Celdas multivalor: **no documentado**. | [impexpobj-00000](https://docs.boc-group.com/adonis/en/docs/19.1/user_manual/impexpobj-00000/) | Sin archivo de configuración: claves de columna fijas (§ 10). |
| Exportar la tabla, pegar | El editor tabular exporta las propiedades visibles como XLSX; pegar desde Excel es «best effort» e ignora lo que no encaja. **Documentado.** | [tab-000000](https://docs.boc-group.com/adonis/en/docs/19.1/user_manual/tab-000000/) | **Difiere a propósito:** una fila que no encaja se rechaza y se informa, nunca se aplica a medias (§ 10). |

## 14. Promesas que el código actual no puede cumplir

Ningún canal IPC nuevo, ningún IndexedDB y ninguna dependencia nueva: el catálogo es parte de
`ProjectDocument` y ya cruza entero el IPC, el autoguardado y el espejo del navegador. Lo que no
existe:

| Hace falta | Hoy | Tamaño |
| --- | --- | --- |
| Campos de referencia de lista en el índice de usos y en el borrado seguro | `REFERENCE_FIELDS` asocia un campo a un tipo y `usageIndex`/`rewriteObjectFields` manejan una sola cadena | M (motor) |
| Comprobar al escribir que la referencia existe | `applyFields` comprueba solo la gramática (#761) | S |
| Objetos de solo lectura de un tipo **conocido** (campos del tipo inválidos) | `catalogObjectProblem` excluye un objeto de tipo conocido con un campo malo («Not loaded; kept as is»); la solo lectura se decide solo por el tipo | S–M: una segunda comprobación, y todo el que usa `isKnownCatalogType` como «editable» (motor, `CatalogPanel.tsx`, `catalogo.ts`) |
| Avisos de lint a nivel de objeto | `CatalogWarning` exige `slug` y `element`; la CLI y el MCP imprimen esa forma | S |
| Una operación compuesta (escala + evaluación) y un lote | Las operaciones son de un objeto cada vez | M |
| Campos por tipo en la CLI y el MCP | `FIELDS` en `cli-catalog.ts` y los esquemas zod del MCP tienen fijos `unit-ref`, `parent-ref`, `owner-ref`, `url` | M |
| Formularios para seis tipos, con selectores de lista | `CatalogPanel.tsx` tiene un formulario con `unitRef`/`parentRef`/`ownerRef`/`url` | M por grupo de tipos (archivos calientes) |
| Selectores para `riskRef`, `controlRef`, `kpiRef`, y en el propio proceso | El panel de propiedades los toma como ids escritos; **no se verificó** si muestra referencias para el `bpmn:process` | M (archivos calientes) |
| Quitar `poolLinks` al borrar un proceso | `deleteLilaProcess` (`project-fs/manage.ts`) y el borrado de la app no tocan el catálogo | S |
| **Lectura** de Excel de hojas de catálogo | `xlsx-read.ts` lee libros para las hojas de escenario (`scenario-sheets.ts`); **no se verificó** si devuelve lo que § 10 necesita (celdas de fecha, booleanos, tipos de celda) | S–M: medirlo en el issue de la sesión 6 |

## 15. Decisiones del dueño pendientes

El contrato está escrito con cada valor recomendado, así que nada bloquea.

1. **Qué guarda una `person`.** Recomendado y escrito: el nombre y los puestos ocupados, nada más
   (§ 4.3). La alternativa es un `email` opcional; convierte cada copia compartida en una lista de
   contactos.
2. **Compartir sin personas.** Recomendado: ahora no. Una copia compartida incluye a las personas,
   y la app lo dice en el formulario de persona. Una opción «excluir personas» al compartir puede
   añadirse después sin cambio de formato (escribe una copia sin `catalog/person/` y sin
   `positionRefs`).
3. **La escala de riesgo.** Recomendado y escrito: una o más escalas explícitas por repositorio, la
   5 × 5 por defecto de § 4.4 creada en el primer uso, puntuación = probabilidad × impacto, franjas
   por puntuación. La alternativa es una 5 × 5 fija incorporada en la app: más simple, pero toda
   organización con una matriz 3 × 3 o 4 × 4 tendría que traducir.
4. **Hacen falta puestos para vincular personas con roles.** Recomendado y escrito: sí, un solo
   camino (§ 5.3). La alternativa, `person.roleRefs`, es más rápida para un equipo de cinco personas
   y da dos respuestas a «quién desempeña este rol».
5. **Vocabulario de los controles.** Recomendado y escrito: los nombres fijos de § 4.6. La
   alternativa es texto libre, que no se puede filtrar ni traducir.
6. **`assessedOn` opcional.** Recomendado y escrito: opcional, mostrado como «sin fecha». Hacerlo
   obligatorio rechazaría la mayoría de las primeras importaciones desde hojas de cálculo.

## 16. Fuera de alcance

- Objetivos de control y requisitos (tipos reservados en RM-01 § 2.5; `objectiveRefs` y
  `requirementRefs` reservados aquí), y la cobertura de cumplimiento.
- Tratamientos del riesgo y planes de acción, categorías y taxonomías de riesgo, causas y
  consecuencias, niveles de detección, valor monetario en riesgo, apetito de riesgo.
- Pruebas y eficacia de los controles, hallazgos de auditoría, registros de incidentes, no
  conformidades y CAPA.
- Mediciones de KPI, valores actuales, umbrales y estados, tableros de KPI, y leer un KPI de un
  resultado de simulación (contrato de la sesión 11).
- Permisos, cuentas de usuario e inicio de sesión: una `person` no es un usuario y no posee nada en
  la app. Edición multiusuario, servidor, portal, comentarios, flujo de aprobación y de publicación
  (fuera de todo el plan ADONIS; nada de aquí los bloquea).
- Un organigrama o un mapa de riesgos dibujado como tipo de diagrama (RM-02), y los bytes de los
  adjuntos (RM-04).
- Plantilla, FTE, coste, disponibilidad o calendarios de puestos y personas, y cualquier creación o
  dimensionamiento automático de pools de simulación.
- Atributos extendidos con tipo y un registro de tipos y relaciones (fase 6 del roadmap).
- El flujo de importación de Excel y la interfaz de tabla en sí (sesiones 4 y 6); aquí solo se fija
  la representación de las celdas.
- Cambiar los cuatro tipos de A1 más allá de `role.poolLinks` y de la comprobación de existencia de
  § 8.2.

## 17. Porciones de entrega sugeridas (no normativo)

Archivos calientes: `App.tsx`, `PropertiesPanel.tsx`, `strings.en.ts`, `strings.es.ts`, `app.css`.

| # | Porción | Toca | Archivos calientes |
| --- | --- | --- | --- |
| 1 | Tipos, reglas de campos, orden canónico, solo lectura con campos inválidos; referencias de lista en el índice de usos y el borrado seguro; comprobación de existencia; lint a nivel de objeto | Solo motor | No — en paralelo a la serie web |
| 2 | Campos de la CLI y del MCP para los seis tipos; `docs/CLI.md`, `docs/MCP.md` | Motor, `packages/mcp` | No |
| 3 | `catalogTable` y la operación por lotes (sesiones 4 y 6, mitad de motor) | Solo motor | No |
| 4 | `orgChart`, `roleHolders` (sesión 7, mitad de motor) | Solo motor | No |
| 5 | Escalas, `assessRisk`, `riskControlMatrix`, `riskHeatmap`, `processRegister` (sesiones 8–9, mitad de motor) | Solo motor | No |
| 6 | `role.poolLinks`, `rolePools`, limpieza al borrar un proceso, prueba de identidad de bytes (#96) | Motor; `project-fs/manage.ts` | No |
| 7 | Panel de catálogo: formularios de `position` y `person`, selectores de lista, la línea de datos personales | `CatalogPanel.tsx`, `catalogo.ts` | `strings.*`, `app.css` |
| 8 | Panel de catálogo: formularios de `risk-scale`, `risk`, `control`, `kpi` | `CatalogPanel.tsx` | `strings.*`, `app.css` |
| 9 | Selectores de `riskRef`/`controlRef`/`kpiRef` en elementos y en el proceso | `SelectorCatalogo.tsx`, `catalogLive.ts` | `PropertiesPanel.tsx`, `strings.*` |
| 10 | Vista de organigrama (sesión 7) | Vista nueva | `App.tsx`, `strings.*`, `app.css` |
| 11 | Vistas de matriz riesgo–control y mapa de calor (sesiones 8–9) | Vistas nuevas | `App.tsx`, `strings.*`, `app.css` |
| 12 | Vínculo con el pool en el formulario de rol y en Resultados | `CatalogPanel.tsx`, `ResultsView.tsx` | `strings.*` |

Las porciones 1–6 pueden ir en paralelo con cualquier trabajo web. Las porciones 7–12 editan cada
una los catálogos de textos y deberían ir en serie entre sí o recibir de antemano bloques de claves
disjuntos. La porción 1 precede a todas.
