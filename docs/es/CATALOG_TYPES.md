# Tipos de catálogo (RM-03): puestos, personas, riesgos, controles y KPI

> Leer en: [English](../CATALOG_TYPES.md).

**Estado:** aceptado el 2026-12-08 (ADR-035; propuesto el 2026-12-07); el contrato de los objetos de catálogo de las
sesiones 4 y 6 (tablas, Excel), 7 (organigrama) y 8–9 (riesgos y controles), y de la mitad de
definición de la sesión 11 (KPI). Nada de este documento está implementado salvo lo que dice «hoy».
Amplía [el contrato del repositorio](REPOSITORY_CONTRACT.md) (RM-01), que se queda como está salvo
las frases que enumera el pull request que añade este archivo. Contratos hermanos: los mapas son
RM-02 (`docs/MAPS_FORMAT.md`), los adjuntos son RM-04 (`docs/ATTACHMENTS.md`), las mediciones de KPI
son RM-05 ([KPI_MEASUREMENTS.md](KPI_MEASUREMENTS.md)), y los proveedores, los clientes y
`unit.external` son RM-06 ([SIPOC_AND_IMPACT.md](SIPOC_AND_IMPACT.md)); este documento nunca especifica su parte.
Tampoco la de RM-07 ([MAP_KINDS.md](MAP_KINDS.md)): `system.dependsOnRefs`; ni la de RM-08
([PRODUCTS_AND_DATA.md](PRODUCTS_AND_DATA.md)): los tipos `product` y `data-entity`, que siguen las reglas de los seis tipos
de aquí salvo donde ese dice otra cosa.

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
| `kpi` | La definición de un indicador | `ownerRef`, `unit`, `target`, `tolerance`, `direction`, `frequency`, `source`, `metric`, `scenario` |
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
2. Decidir el estado de cada objeto con la tabla de § 2.6, y con nada más.
3. Conservar en su sitio los campos que no conoce (un miembro `"inherent": { … }` escrito a mano,
   por ejemplo) e ignorarlos. Ningún nombre de campo se adivina como otro.
4. En la primera edición de un objeto editable, escribirlo en forma canónica (§ 4.1), con los
   campos desconocidos después de los conocidos, como dice RM-01 § 2.1.

### 2.6 Excluido, de solo lectura o editable

Esta tabla es la única regla sobre qué hace un lector con lo que encuentra; todas las demás
secciones la siguen. Hay tres estados:

- **Excluido** (RM-01 § 2.4, sin cambios): no se carga, se explica en `problems`, y el archivo se
  conserva byte a byte. Las referencias a él quedan sin resolver.
- **De solo lectura**: se carga con todos sus campos. Aparece en el explorador, las referencias a
  él se resuelven, y sus campos de referencia que son texto cuentan como usos. Toda escritura sobre
  él se rechaza con `LILA-CATALOG` (motivo `read-only`) hasta que el archivo se arregle a mano; sus
  bytes se conservan.
- **Editable**: se carga. Lo que tiene de raro se conserva como está y lo informa un aviso del lint
  (§ 8.2).

| Encontrado en un archivo | `role`, `unit`, `system`, `document` | Los seis tipos de este contrato | Diagnóstico |
| --- | --- | --- | --- |
| El sobre es inválido: no es JSON; faltan o son inválidos `type`, `id`, `name` o `revision`; `description` o `attributes` con la forma equivocada; `type` o `id` no coinciden con la ruta | Excluido | Excluido | `problems`: `<detail> Not loaded; kept as is.` (el texto de hoy) |
| Un campo existente de un tipo de A1 con el tipo JSON equivocado (`unitRef`, `parentRef` u `ownerRef` que no es texto), o un `url` que no es una URL `http`/`https` | Excluido, exactamente como hoy (`catalogObjectProblem`) | — | El mismo |
| `role.poolLinks` mal formado: no es un arreglo; una entrada que no es un objeto con un `process` de texto y un `pool` de texto no vacío; un par repetido | **Editable.** El valor se conserva como está hasta que alguien edite los vínculos; una edición sustituye el campo entero por uno válido | — | Lint `W-ENLACE-POOL` |
| `unit.external` que no es ni `true` ni `false` | **Editable.** Cuenta como no marcada; el valor se conserva como está hasta que alguien ponga el campo ([RM-06](SIPOC_AND_IMPACT.md) § 3.1) | — | Lint `W-UNIDAD-EXTERNA` |
| `system.dependsOnRefs` que no es una lista de textos, o que lista el propio sistema | **Editable.** Se conserva como está hasta que alguien lo edite ([RM-07](MAP_KINDS.md) § 5) | — | Lint `W-SISTEMA-DEPENDENCIA` |
| Un campo del tipo que es inválido por sí solo, tenga lo que tenga el resto del repositorio: el tipo JSON equivocado (una referencia o una entrada de lista que no es texto, una lista que no es un arreglo, un nivel que no es un entero o es menor que 1, `head` o `key` que no es un booleano, `target` que no es un número); un valor de enumeración que no es uno de los nombres; una fecha que no es `YYYY-MM-DD`; un `unit` vacío o de más de 32 caracteres; un `risk-scale` sin `likelihoodLevels` o `impactLevels`, o que incumple una regla de § 4.4 | — | **De solo lectura.** Nunca excluido por un motivo de campo del tipo | Una entrada de `problems` por objeto: `<detail> Loaded read-only; kept as is.`, con el detalle que nombra el primer campo inválido en el orden de § 4 |
| Una referencia cuyo texto está fuera de la gramática de ids (`"ownerRef": "Night manager"`) | Editable; sin resolver (como hoy) | Editable; sin resolver | Lint `W-REF-SIN-CATALOGO` |
| Una referencia a ningún objeto del tipo que espera, incluido un objeto excluido | Editable; sin resolver | Editable; sin resolver | Lint `W-REF-SIN-CATALOGO` |
| Un id repetido en una lista | Editable; cuenta una vez (`dependsOnRefs`) | Editable; cuenta una vez | Lint `W-REF-DUPLICADA` |
| Una lista vacía, o un booleano `false` | Editable; un `dependsOnRefs` vacío significa lo mismo que ausente | Editable; significa lo mismo que ausente | Ninguno |
| Un nivel por encima del número de niveles de la escala del riesgo | — | Editable; no ubicable (§ 6.5) | Lint `W-RIESGO-FUERA-DE-ESCALA` |
| Un valor de un par sin su pareja, o cualquiera de los cuatro valores sin `scaleRef` | — | Editable; no ubicable | Lint `W-RIESGO-EVALUACION-INCOMPLETA` |
| Un `scaleRef` que no coincide con ningún `risk-scale`, con o sin valores | — | Editable; listado en `unresolvedScale` (§ 6.5) | Lint `W-REF-SIN-CATALOGO`, y solo ese |
| Un `scaleRef` a un `risk-scale` de solo lectura | — | Editable; se resuelve. Cuando las dos listas de niveles de la escala no son cada una de 2 a 10 etiquetas no vacías, la escala no tiene cuadrícula y sus riesgos evaluados no son ubicables | Ninguno más allá de la entrada de `problems` de la propia escala |
| Un campo que esta versión no conoce | Se conserva, se ignora | Se conserva, se ignora | Ninguno |

- Las dos columnas difieren a propósito. Lo que hacen los cuatro tipos de A1 con sus campos
  existentes es comportamiento publicado y no cambia; `poolLinks` no debe hacer que un rol que hoy
  se carga deje de cargarse. Los seis tipos nuevos no tienen comportamiento publicado, y excluir uno
  convertiría cada `lila:riskRef` que hoy se resuelve en una referencia sin resolver.
- La línea entre solo lectura y editable: un valor que está mal **por sí solo** deja el objeto en
  solo lectura; un valor que solo está mal **frente a otra cosa** (otro objeto, la escala, su campo
  pareja) lo deja editable, porque el arreglo es una edición corriente en la app. Los tres campos
  añadidos a tipos ya publicados, `role.poolLinks`, `unit.external` y `system.dependsOnRefs`, son las
  excepciones: mal por sí
  solos, dejan aun así el objeto editable, como dice la tabla.
- Un nombre de enumeración desconocido queda del lado de solo lectura: lo más probable es que sea
  un nombre de una versión más nueva, y una versión anterior no debe ofrecer un formulario que lo
  sobrescribiría.

## 3. Ids válidos

- Los ids de objeto siguen RM-01 § 2.3 sin cambios: `^[a-z0-9][a-z0-9-]{0,63}$`, generados como
  `<type>-<12 caracteres de [0-9a-z]>` (`newCatalogId`), así que `risk-scale-h5sc4l35x5a1` es un id
  generado. Los nombres de tipo siguen RM-01 § 2.4: `^[a-z][a-z0-9-]{0,31}$`; `risk-scale` es uno.
- Este contrato no usa ninguna otra clave. Los niveles de una escala son posiciones en una lista
  (enteros desde 1), los valores de enumeración son nombres fijos, y `poolLinks` guarda un id de
  proceso (RM-01 § 3.2) y una clave de pool de recursos del escenario, que es cualquier cadena
  (`z.record(z.string(), …)` en `packages/engine/src/scenario.ts`).
- **Miembros de `Object.prototype`** (#762). La gramática ya excluye `__proto__` (guion bajo) y
  `toString`, `hasOwnProperty`, `valueOf`, `isPrototypeOf`, `propertyIsEnumerable` y
  `toLocaleString` (mayúsculas). **Admite `constructor`**, que por tanto es un id de objeto válido:
  `catalog/risk/constructor.json` se carga, se lista y se guarda en 2.0.0-alpha.2 **(ejecutado)**, y
  `catalog/risk/__proto__.json` se informa (`the file name is not an object id …`) y se conserva
  **(ejecutado)**. Una clave de pool de recursos puede ser cualquiera de esos nombres.
- Las implementaciones **no deben** buscar ids, nombres de tipo, nombres de campo ni claves de pool de
  recursos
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
  **Los campos de lista** (`roleRefs`, `positionRefs`, `controlRefs`, `evidenceRefs`, `dependsOnRefs`) son arreglos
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
- **Los valores inválidos** se rechazan al escribir con `LILA-CATALOG` (motivo `invalid`, con el
  detalle que nombra el campo) y nunca se convierten. Qué hace un lector con uno encontrado en un
  archivo es la tabla de § 2.6. Una escritura se comprueba para los campos que cambia; las reglas
  que abarcan varios campos (§ 6.3) se comprueban sobre el objeto tal como quedaría después de la
  operación, siempre que la operación cambie uno de los seis campos de evaluación — así que un
  riesgo con una evaluación incompleta todavía puede renombrarse. Del mismo modo, un cambio de
  `likelihoodLevels` o `impactLevels` vuelve a comprobar las `bands` de la escala, también cuando la
  escritura no las nombra. La validez de los campos se comprueba antes que `scale-in-use` (§ 6.2).

### 4.2 `position`

| Campo | Tipo | Obligatorio | Significado | Validación |
| --- | --- | --- | --- | --- |
| `unitRef` | id de unidad | no | La unidad en la que está el puesto. | Texto; un escritor solo escribe un id de la gramática (§ 2.6). |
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
  "roleRefs": [
    "role-h5rc9p4t1n6s",
    "role-h6sh3f8t2s7v"
  ],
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
  "positionRefs": [
    "position-h3fr0ntd3skl"
  ]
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
- Las personas viajan adonde viaja el catálogo: el `.lila`, la carpeta, la copia de recuperación
  del escritorio (`userData/recovery.lila`) y el espejo de `localStorage` del navegador
  (`lila.project.v1`); la salida de `lila catalog list|show` y de las herramientas MCP
  `list_catalog` y `get_catalog_object`, que recibe el proveedor del modelo de un agente; la tabla
  de personas y su exportación a Excel y CSV (§ 10); y el organigrama (§ 11) con todo lo que se
  exporte de él. Ninguna exportación de este contrato las quita; una opción «compartir sin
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
inválido — se rechaza al escribir, y queda en solo lectura cuando se encuentra en un archivo
(§ 2.6), nunca excluido. La escala por defecto, que la app ofrece cuando un repositorio no tiene ninguna (§ 6.2):

```json
{
  "type": "risk-scale",
  "id": "risk-scale-h5sc4l35x5a1",
  "name": "5 × 5",
  "revision": 1,
  "likelihoodLevels": [
    "Rare",
    "Unlikely",
    "Possible",
    "Likely",
    "Almost certain"
  ],
  "impactLevels": [
    "Insignificant",
    "Minor",
    "Moderate",
    "Major",
    "Severe"
  ],
  "bands": [
    {
      "name": "Low",
      "from": 1
    },
    {
      "name": "Medium",
      "from": 5
    },
    {
      "name": "High",
      "from": 12
    },
    {
      "name": "Critical",
      "from": 20
    }
  ]
}
```

Los colores no se guardan: una vista colorea las franjas por su orden, con la rampa del tema. Un
repositorio puede tener varias escalas; cada riesgo nombra aquella en la que están sus números.

### 4.5 `risk`

| Campo | Tipo | Obligatorio | Significado | Validación |
| --- | --- | --- | --- | --- |
| `ownerRef` | id de rol | no | El rol que responde por el riesgo. | Texto; un escritor solo escribe un id de la gramática (§ 2.6). |
| `controlRefs` | arreglo de ids de control | no | Los controles que atienden el riesgo (§ 5.4). | Reglas de lista de § 4.1. |
| `scaleRef` | id de risk-scale | cuando hay alguno de los cuatro valores | La escala en la que están los valores. | Texto; un escritor solo escribe un id de la gramática (§ 2.6). |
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
  "controlRefs": [
    "control-h0d41lyr3c0n"
  ],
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
| `ownerRef` | id de rol | no | El rol que ejecuta el control o responde por él. | Texto; un escritor solo escribe un id de la gramática (§ 2.6). |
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
  "evidenceRefs": [
    "document-h6n1ght4ud1t"
  ]
}
```

**Reservados, no se escriben:** `objectiveRefs` y `requirementRefs` (objetivos de control y
requisitos, tipos de RM-01 § 2.5 de un contrato posterior), `effectiveness`, `testedOn` y
`testResult` (pruebas de control). Un control no tiene ningún campo que diga que funciona: su
presencia no prueba nada (§ 6.4).

**La evidencia se guarda aquí y en ningún otro sitio.** Un `risk` no tiene campo de evidencia; la
evidencia de un riesgo es la de sus controles, derivada.

### 4.7 `kpi`

La **definición** de un indicador. Las mediciones no forman parte de ella: son
[RM-05](KPI_MEASUREMENTS.md), que además define los campos `tolerance`, `metric` y `scenario`.

| Campo | Tipo | Obligatorio | Significado | Validación |
| --- | --- | --- | --- | --- |
| `ownerRef` | id de rol | no | El rol que responde por el indicador. | Texto; un escritor solo escribe un id de la gramática (§ 2.6). |
| `unit` | cadena | no | La unidad del valor, como texto: `min`, `%`, `bookings`. | No vacía tras recortar; 32 caracteres como máximo. |
| `target` | número | no | El valor al que se aspira, en `unit`. | Un número JSON finito. |
| `tolerance` | número | no | A qué distancia de la meta se sigue estando cerca, en `unit` (RM-05 § 6.1). | Un número JSON finito, 0 o más. |
| `direction` | enumeración | no | `higher` (más alto es mejor), `lower`, o `target` (lo más cercano a `target` es mejor). | Uno de los nombres. |
| `frequency` | enumeración | no | Cada cuánto se mide: los nombres de § 4.6. | Uno de los nombres. |
| `source` | enumeración | no | De dónde obtiene el indicador sus valores: `manual` (evaluado por una persona), `simulated` (leído de una corrida de simulación) u `observed` (medido en la operación). Cada medición guarda el suyo (RM-05 § 3). | Uno de los nombres. |
| `metric` | enumeración | no | El resultado que lee un indicador `simulated`. | Uno de los nombres de RM-05 § 5.1. |
| `scenario` | cadena | no | El escenario cuya corrida lee: el nombre de la entrada (RM-05 § 5.2). | No vacío, termina en `.scenario.json`, sin `/`. |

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
- **Las mediciones son RM-05**, en `records/kpi-observation/<id>.json` (bajo `records/`, un nombre que
  RM-01 § 1.1 ya reserva, así que toda versión que lee la versión 3 las conserva en silencio). Los
  nombres de campo `thresholds` y `current` siguen reservados y ninguna versión los escribe.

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
| un sistema depende de otro ([RM-07](MAP_KINDS.md) § 5) | `system` | `dependsOnRefs` | `system` |
| responsable de un producto o una entidad de datos; un producto contiene otro; una entidad se relaciona con otra | `product`, `data-entity` | [RM-08](PRODUCTS_AND_DATA.md) §§ 2 y 3 | `role`; `product`; `data-entity` |
| un elemento o proceso produce o usa un producto o una entidad de datos | el BPMN | `lilaobjects:makes`, `lilaobjects:uses` ([RM-08](PRODUCTS_AND_DATA.md) § 5) | `product`, `data-entity` |
| rol ↔ pool de recursos de simulación | `role` | `poolLinks` | un id de proceso y una clave de pool de recursos (§ 7) |

### 5.2 Desde el BPMN: elementos y procesos enteros

La extensión `lila:` no cambia (decisión 3 del orquestador; RM-01 § 3.1). `lila:riskRef`,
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
- En una colaboración, el proceso de cada participante lleva los suyos. Lila no pone estas referencias en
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
- Un par está entero o ausente. Un escritor nunca escribe medio par; uno encontrado en un archivo
  se conserva, no se ubica y se informa (`W-RIESGO-EVALUACION-INCOMPLETA`).
- Residual sin inherente es válido (un equipo puede juzgar solo el residual). Residual por encima
  del inherente es válido y no se informa: es un juicio, y el archivo lo registra.
- Cualquiera de los cuatro valores exige `scaleRef`: un escritor nunca escribe valores sin él, y
  los valores encontrados sin él se conservan, no se ubican y se informan
  (`W-RIESGO-EVALUACION-INCOMPLETA`). `scaleRef` sin valores es válido (la escala elegida, aún sin
  evaluar).
- Un nivel por encima del número de niveles de la escala se conserva como está, **no ubicable**, y
  se informa (`W-RIESGO-FUERA-DE-ESCALA`). Nunca se recorta al rango.
- Los valores cuyo `scaleRef` no coincide con ninguna escala se conservan como están y se listan en
  `unresolvedScale` (§ 6.5); el único aviso es la referencia sin resolver (`W-REF-SIN-CATALOGO`).
- En los cuatro casos el riesgo sigue editable (§ 2.6): el arreglo es una edición corriente.
- `assessedOn` ausente se muestra como «sin fecha». Todo valor de este contrato es de clase
  **evaluado manualmente** por construcción (roadmap § 3, regla de Insights).

### 6.4 Los controles nunca reducen la exposición por sí solos

- `residualLikelihood` y `residualImpact` cambian **solo** cuando alguien los escribe. Ninguna
  operación, importación, vista ni lint deriva, sugiere dentro del archivo ni ajusta un valor
  residual.
- **La única excepción quita, y nunca ajusta:** borrar un `risk-scale` con `removeReferences` quita
  la evaluación de los riesgos que están en ella (§ 8.4), tras un rechazo que los lista. Ninguna
  operación escribe jamás un número de probabilidad o de impacto que no haya dado una persona.
- Añadir, quitar, sustituir o borrar un control (o cambiar su `kind`, su `key` o cualquier otra
  cosa) nunca cambia ningún campo de evaluación. `replaceWith` y `removeReferences` sobre un control
  editan solo `controlRefs`.
- Un riesgo con controles y sin par residual es «residual sin evaluar». **No** se muestra en su
  posición inherente, ni en una reducida.
- Ninguna vista puede presentar «tiene controles» como «mitigado». Los conteos de controles son
  conteos.

### 6.5 De qué se calcula el mapa de calor

Para una escala y una **base** (`inherent` o `residual`), el mapa de calor de las sesiones 8–9 es
una función pura del catálogo. Devuelve cuatro conjuntos:

- **`cells`**: una cuadrícula `likelihoodLevels.length × impactLevels.length`; la celda (*l*, *i*)
  lista los ids de los riesgos con `scaleRef` = esa escala cuyo par para la base está entero y es
  (*l*, *i*), con su puntuación y su franja;
- **`notAssessed`**: los riesgos de esa escala sin ninguno de los dos valores del par para la base,
  y los riesgos sin `scaleRef` que no tienen ningún valor para la base (mostrados en la vista de
  cada escala como sin asignar);
- **`notPlaceable`**: los riesgos de esa escala cuyo par para la base está a medias o fuera de la
  cuadrícula, todo riesgo evaluado de una escala que no tiene cuadrícula (§ 2.6), y los riesgos sin
  `scaleRef` que tienen algún valor para la base;
- **`unresolvedScale`**: los riesgos cuyo `scaleRef` no coincide con ningún `risk-scale`. Este
  conjunto **no** depende de la escala pedida: toda llamada devuelve el mismo, así que un riesgo
  que apunta a una escala que no existe está en toda vista de riesgos y nunca desaparece.

En cualquier llamada, cada riesgo del catálogo está exactamente en uno de los cuatro conjuntos, o
su `scaleRef` se resuelve a otra escala — y entonces está exactamente en uno de los tres primeros en
la llamada de esa escala. Nada más entra: ni los controles, ni los usos en BPMN, ni los resultados
de simulación. Los filtros (por responsable, unidad, proceso) restringen primero el conjunto de
riesgos y luego aplican la misma regla.

Una llamada con un id de escala que no nombra ningún `risk-scale` del catálogo se rechaza
(`LILA-CATALOG`, motivo `no-reference`). Una escala de solo lectura (§ 2.6) cuyas dos listas de
niveles son válidas pero cuyas `bands` están rotas tiene cuadrícula y no tiene bandas.

## 7. Rol ↔ pool de recursos de simulación (#96, LILA-096)

Los roles de RACI y los pools de recursos de simulación siguen siendo cosas distintas (roadmap § 3,
«Resource linkage»). «Pool de recursos» aquí significa siempre una entrada de `resources` de un
escenario, nunca un participante de BPMN. El vínculo explícito se guarda **del lado del catálogo**,
en el rol:

| Campo | Tipo | Obligatorio | Significado | Validación |
| --- | --- | --- | --- | --- |
| `poolLinks` | arreglo de `{ "process": id de proceso, "pool": string }` | no | Los pools de recursos del escenario de un proceso que representan a este rol en la simulación. | `process` texto; `pool` una cadena no vacía; ningún par repetido; una lista vacía no se escribe. |

```json
{
  "type": "role",
  "id": "role-h5rc9p4t1n6s",
  "name": "Receptionist",
  "revision": 3,
  "unitRef": "unit-h3rc6p1d5k8e",
  "poolLinks": [
    {
      "process": "process-h1chk1n0a2b3",
      "pool": "receptionist"
    }
  ]
}
```

- `process` es el id de proceso de RM-01 § 3.2; `pool` es una clave de `resources`
  (`docs/SCENARIO_FORMAT.md` § 2.4). El vínculo no nombra un escenario: vale para todo escenario
  del proceso que tenga un recurso con esa clave **una vez resuelto `extends`** — el escenario que
  corre el simulador, no el miembro `resources` del propio archivo —, que es como los escenarios
  AS-IS y TO-BE comparten pools de recursos.
- **Se puede vincular cualquier clase de recurso.** No se mira `ResourceSchema.type` (`role` o
  `equipment`): el vínculo es lo que afirma quien modela, y ningún diagnóstico depende de la clase.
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
  ningún pool de recursos, y no cambia `capacity`, `costPerHour`, `fixedCost` ni `calendar`. Crear
  un rol, asignar RACI, añadir un puesto (`head` o no) o una persona, o contar las personas de un
  rol nunca crea ni cambia un pool de recursos. Ningún campo de `position` ni de `person` expresa
  capacidad, y no se reserva ninguno.
- El vínculo es para **leer**: mostrar la utilización y el coste de un pool de recursos junto a su
  rol, y mostrar qué roles de un RACI no tienen ninguno. Cualquier comando que copie en una u otra
  dirección (un pool de recursos a partir de un rol, un rol a partir de un pool de recursos) es
  explícito, deshacible y pertenece a su propio issue.
- **Los vínculos sin resolver** se conservan y se informan (§ 8.2, `W-ENLACE-POOL`): el proceso no
  existe, o ningún escenario resuelto suyo tiene ese recurso. Renombrar una clave de recurso en un
  escenario no reescribe vínculos.
- **Importar** (RM-01 § 3.5). Un proceso importado de otro repositorio recibe un id de proceso
  nuevo. Cuando un rol viene con él, los vínculos del rol que nombran el proceso importado se
  reescriben al id nuevo **antes** de comparar el rol con el rol de este repositorio que tiene el
  mismo id, así que un vínculo por sí solo nunca los hace diferir. Los vínculos a procesos que no se
  importaron se conservan y se informan como sin resolver. Cuando el rol no viene con él (se
  conserva el objeto de este repositorio), los vínculos entrantes no se fusionan: la importación lo
  dice.
- **Borrar un proceso** quita las entradas de `poolLinks` que lo nombran en el mismo comando, con
  cada uno de esos roles una revisión arriba. Un rol nunca es de solo lectura (§ 2.6); un archivo de
  rol excluido al leer no se carga y nunca se reescribe, así que sus vínculos se quedan en el
  archivo y se ven como sin resolver cuando el archivo se arregle.
- Un valor de `poolLinks` mal formado nunca impide que el rol se cargue ni que se edite (§ 2.6).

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

`system.dependsOnRefs`, que añade [RM-07](MAP_KINDS.md) § 5, sí apunta a su propio tipo. No es una
jerarquía: sus ciclos se aceptan, y solo se rechaza al escribir que un sistema dependa de sí mismo.
Otros dos campos de [RM-08](PRODUCTS_AND_DATA.md) apuntan a su propio tipo: un ciclo de `product.componentRefs` se
**rechaza** al escribir, y uno de `data-entity.relatesTo` se acepta (§§ 2 y 3.3 de ese).

### 8.2 Referencias a objetos que no existen (#761)

Para cada campo de referencia de § 5.1 y para `poolLinks`:

| Situación | Al leer | Añadido por una escritura comprobada (abajo) | Dónde se ve |
| --- | --- | --- | --- |
| El id no coincide con ningún objeto del tipo esperado, o es un texto fuera de la gramática de ids | Se acepta, se conserva como está, se muestra sin resolver con el texto (RM-01 § 3.4); el objeto sigue editable | **Se rechaza**: `LILA-CATALOG`, motivo `no-reference` (`field`, `type`, `id`); un texto fuera de la gramática de ids se rechaza con el motivo `invalid`, como hoy (§ 4.1) | `usageIndex().unresolved`; lint `W-REF-SIN-CATALOGO`; el formulario y la celda de la tabla muestran el id marcado como sin resolver |
| El id existe bajo otro tipo | Lo mismo: sin resolver para este campo (RM-01 § 2.3: una referencia se resuelve por el tipo que espera) | Se rechaza, mismo motivo, con `found: <type>` | El mismo aviso, cuyo mensaje nombra el tipo encontrado |
| Un id repetido en una lista | Se acepta; cuenta como un uso | Se rechaza: motivo `duplicate-reference` | Lint `W-REF-DUPLICADA` |
| Un nivel por encima de la escala | Se acepta, se conserva, no ubicable (§ 6.3) | Se rechaza: motivo `scale-range` | Lint `W-RIESGO-FUERA-DE-ESCALA`; `notPlaceable` del mapa de calor |
| Medio par, o valores sin `scaleRef` | Se acepta, se conserva, no ubicable | Se rechaza: motivo `invalid` | Lint `W-RIESGO-EVALUACION-INCOMPLETA`; `notPlaceable` del mapa de calor |
| Un `scaleRef` que no coincide con ninguna escala | Se acepta, se conserva | Se rechaza: `no-reference` | Solo lint `W-REF-SIN-CATALOGO`; `unresolvedScale` del mapa de calor |
| Una entrada de `poolLinks` cuyo proceso o recurso no existe | Se acepta, se conserva | Falta el proceso: se rechaza (`no-reference`). Falta el recurso en todos los escenarios resueltos del proceso: **se acepta** (los escenarios se editan aparte) | Lint `W-ENLACE-POOL` |
| `lila:riskRef`/`controlRef`/`kpiRef` del BPMN a un objeto que falta | Como hoy: se conserva, `W-REF-SIN-CATALOGO` | Como hoy: `annotate_element` escribe los ids tal como se dan (RM-01 § 8) | Como hoy |

**Qué escrituras se comprueban, y qué comprueban.** La comprobación se aplica a
`createCatalogObject`, `updateCatalogObject`, el lote de § 10 y `assessRisk`, y a **los ids que la
operación añade a un campo**: los ids que no están en el valor guardado de ese campo (para un objeto
nuevo, todo id que se le da). Un id añadido debe ser de la gramática de ids y nombrar un objeto del
tipo esperado en el documento **tal como queda después de la operación**, así que un lote puede
crear un objeto y referenciarlo en un solo comando. Los ids que ya están en el valor guardado del
campo nunca se vuelven a comprobar: una lista que tiene un id sin resolver todavía puede crecer,
encogerse y reordenarse, y un objeto con un `ownerRef` sin resolver todavía puede renombrarse.
`poolLinks` sigue la misma regla: solo se comprueba un par `{ process, pool }` que no está en el
valor guardado. **No se comprueban en absoluto**, porque llevan referencias por diseño: la lectura;
la importación o la copia de un proceso, un objeto o un repositorio (RM-01 § 3.5), que conserva toda
referencia de su origen e informa de las que quedan sin resolver; `adoptReference`; las reescrituras
de un borrado seguro (`replaceWith`, `removeReferences`); y la restauración de una instantánea de
deshacer o rehacer. Las referencias del BPMN siguen libres: el catálogo puede llenarse después del
diagrama.

- Esto es nuevo. Hoy `applyFields` comprueba la gramática de `unitRef`, `parentRef` y `ownerRef` y
  no que el objeto exista **(leído)**, que es el punto de #761 «a `parentRef` to a missing unit is
  accepted by `updateCatalogObject`». El párrafo de arriba lo fija para todo campo de referencia del
  catálogo, viejo y nuevo.
- **Hoy el lint informa solo de las referencias sin resolver del BPMN** (`lintCatalog` se salta los
  usos que no son de proceso) **(leído)**. Bajo este contrato toda referencia sin resolver del
  índice de usos es un aviso. Todos son avisos, nunca errores, y solo en un repositorio de versión 3.
- **Un aviso por causa.** Un riesgo cuyo `scaleRef` está sin resolver recibe `W-REF-SIN-CATALOGO` y
  ningún aviso de evaluación por la misma causa.

Diagnósticos, todos de gravedad **aviso**, en `catalogWarnings` de `lila validate` y
`validate_bpmn` y en la lista de problemas de la app. Los dos textos son normativos, como en
`docs/SEMANTICS.md` § 17:

| Código | Inglés | Español |
| --- | --- | --- |
| `W-REF-SIN-CATALOGO` (existente, ampliado a campos de objetos) | `<type>/<id>: the <field> reference "<ref>" matches no <expected> object in the catalog; it is kept as it is.` | `<type>/<id>: la referencia <field> "<ref>" no coincide con ningún objeto <expected> del catálogo; se conserva tal cual.` |
| — el mismo, cuando otro tipo tiene el id | `<type>/<id>: the <field> reference "<ref>" matches no <expected> object in the catalog (a <found> has that id); it is kept as it is.` | `<type>/<id>: la referencia <field> "<ref>" no coincide con ningún objeto <expected> del catálogo (un <found> tiene ese id); se conserva tal cual.` |
| `W-REF-DUPLICADA` | `<type>/<id>: <field> lists "<ref>" more than once; it counts once.` | `<type>/<id>: <field> lista "<ref>" más de una vez; cuenta una vez.` |
| `W-RIESGO-FUERA-DE-ESCALA` | `risk/<id>: the <inherent\|residual> assessment (<l>, <i>) is outside the scale <scale>; it is kept as it is and not placed.` | `risk/<id>: la evaluación <inherent\|residual> (<l>, <i>) está fuera de la escala <scale>; se conserva tal cual y no se ubica.` |
| `W-RIESGO-EVALUACION-INCOMPLETA`, medio par | `risk/<id>: the <inherent\|residual> assessment has <field> without <partner>; it is kept as it is and not placed.` | `risk/<id>: la evaluación <inherent\|residual> tiene <field> sin <partner>; se conserva tal cual y no se ubica.` |
| `W-RIESGO-EVALUACION-INCOMPLETA`, sin escala | `risk/<id>: the assessment has values and no scaleRef; it is kept as it is and not placed.` | `risk/<id>: la evaluación tiene valores y no tiene scaleRef; se conserva tal cual y no se ubica.` |
| `W-ENLACE-POOL`, proceso | `role/<id>: the resource pool link "<pool>" names process <process>, which is not in the repository; it is kept as it is.` | `role/<id>: el vínculo con el pool de recursos "<pool>" nombra el proceso <process>, que no está en el repositorio; se conserva tal cual.` |
| `W-ENLACE-POOL`, recurso | `role/<id>: no scenario of process <process> has a resource "<pool>"; the link is kept as it is.` | `role/<id>: ningún escenario del proceso <process> tiene un recurso "<pool>"; el vínculo se conserva tal cual.` |
| `W-ENLACE-POOL`, mal formado | `role/<id>: poolLinks is not a list of { "process", "pool" } pairs without repeats; it is kept as it is.` | `role/<id>: poolLinks no es una lista de pares { "process", "pool" } sin repetidos; se conserva tal cual.` |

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
- Los objetos cargados en solo lectura (§ 2.6) aportan sus campos de referencia que son texto.

### 8.4 Borrado seguro

RM-01 § 3.4 se aplica a los seis tipos: borrar un objeto en uso se rechaza (`E-OBJETO-EN-USO`, en
el motor `LILA-OBJECT-IN-USE`) con sus usos, salvo que se dé `replaceWith` o `removeReferences`. Un
solo comando deshacible; cada objeto que cambia sube una revisión, una vez.

| Campo | `removeReferences` | `replaceWith` |
| --- | --- | --- |
| Escalar (`unitRef`, `ownerRef`) | El campo se quita. | El campo toma el id nuevo. |
| Lista (`roleRefs`, `positionRefs`, `controlRefs`, `evidenceRefs`, `dependsOnRefs`; la última también [RM-07](MAP_KINDS.md) § 10.3) | El id se quita de la lista; una lista que queda vacía se quita. | El id se sustituye **en su sitio**. Si el sustituto ya está en la lista, la entrada sustituida se descarta y la existente se queda donde está: nunca se escribe un duplicado. |
| `scaleRef` | El campo se quita **junto con** los cuatro valores de evaluación y `assessedOn` de cada riesgo: unos números sin escala no significan nada. El rechazo que lo precede lista esos riesgos. | Solo se permite cuando el sustituto tiene el mismo número de niveles de probabilidad y de impacto; si no, se rechaza (`LILA-CATALOG`, motivo `replace-scale`). Los valores no se tocan. |
| `lila:riskRef`, `controlRef`, `kpiRef` del BPMN | Como hoy (`rewriteCatalogReferences`): se quitan. | Como hoy: se reescriben; una referencia que repetiría una que el elemento ya tiene se descarta. |

- Borrar un `risk` o un `control` nunca cambia un campo de evaluación de ningún otro objeto (§ 6.4).
- Borrar una `person` nunca se rechaza por uso: nada referencia a una persona.
- Los nodos de mapa que muestran un objeto también son usos al borrarlo ([RM-07](MAP_KINDS.md) § 10.3).
- `product.componentRefs` y `data-entity.relatesTo`: [RM-08](PRODUCTS_AND_DATA.md) § 6.
- Borrar un `kpi` que tiene mediciones se rechaza salvo que quien llama las borre también
  ([RM-05](KPI_MEASUREMENTS.md) § 10.4). `replaceWith` nunca las mueve.
- Borrar un `document` que un control lista en `evidenceRefs` se rechaza como cualquier otro uso;
  qué pasa con sus bytes es de RM-04. Uno que es, o puede ser, evidencia de un registro de calidad se
  rechaza salvo que quien llama diga `dropEvidence`; un registro de calidad no hace rechazar ningún otro
  borrado ([RM-10](QUALITY_RECORDS.md) § 5.3).
- Los usos en objetos cargados en solo lectura (§ 2.6) cuentan para el rechazo. `replaceWith` y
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
editor en la tabla. Esta sección es normativa para que una exportación se importe de vuelta sin
efecto; el flujo de importación (vista previa, conflictos, qué pasa con las demás filas cuando una
se rechaza) pertenece a su issue.

**Hojas.** Una hoja por tipo conocido, con el nombre del tipo, que es fijo y de 31 caracteres como
mucho para todos, incluidos los dos de [RM-08](PRODUCTS_AND_DATA.md) § 11 (`role`, `unit`, `system`, `document`, `position`, `person`, `risk-scale`,
`risk`, `control`, `kpi`). Los objetos de tipos que la versión no conoce y los archivos excluidos no
se exportan; el informe de la exportación dice cuántos. La fila 1 tiene las claves de columna de
abajo, exactas; un encabezado localizado puede ir en un comentario de celda o en una segunda fila de
encabezado, nunca en lugar de la clave.

**Columnas**, en este orden: `id`, `name`, `description`, `revision`, las columnas del tipo de la
tabla de abajo, luego `attributes`. A cada columna de referencia o de lista de ids la sigue su
acompañante `<field>.name`.

| Hoja | Columnas del tipo, en orden |
| --- | --- |
| `role` | `unitRef`, `unitRef.name`, `poolLinks` |
| `unit` | `parentRef`, `parentRef.name`, `external` ([RM-06](SIPOC_AND_IMPACT.md) § 3.4) |
| `system` | `ownerRef`, `ownerRef.name`, `url`, `dependsOnRefs`, `dependsOnRefs.name` ([RM-07](MAP_KINDS.md) § 12) |
| `document` | `ownerRef`, `ownerRef.name`, `url`, `attachment.name`, `attachment.size` |
| `position` | `unitRef`, `unitRef.name`, `roleRefs`, `roleRefs.name`, `head` |
| `person` | `positionRefs`, `positionRefs.name` |
| `risk-scale` | `likelihoodLevels`, `impactLevels`, `bands` |
| `risk` | `ownerRef`, `ownerRef.name`, `controlRefs`, `controlRefs.name`, `scaleRef`, `scaleRef.name`, `inherentLikelihood`, `inherentImpact`, `residualLikelihood`, `residualImpact`, `assessedOn` |
| `control` | `ownerRef`, `ownerRef.name`, `kind`, `method`, `frequency`, `key`, `evidenceRefs`, `evidenceRefs.name` |
| `kpi` | `ownerRef`, `ownerRef.name`, `unit`, `target`, `tolerance`, `direction`, `frequency`, `source`, `metric`, `scenario` |
| `product`, `data-entity` | [RM-08](PRODUCTS_AND_DATA.md) § 11 |

**Celdas.**

| Clase de campo | Columna | Celda | Importación |
| --- | --- | --- | --- |
| `id` | `id` | Texto. | La clave de la fila. Vacía: un objeto nuevo, con id generado. Nunca se empareja por nombre. Un id que el repositorio no tiene: ver abajo. |
| `revision` | `revision` | Número. | Se lee como `baseRevision` (RM-01 § 5.4) para una fila que cambia algo; una desfasada rechaza la fila (`E-REVISION`), nunca se fusiona. Nunca se escribe desde la hoja. |
| Texto (`name`, `description`, `unit`, `url`, `scenario`) | el campo | Texto. | Celda vacía: el campo está ausente (`name` no puede estarlo). Una celda numérica o booleana se toma como su texto canónico (`7`, `0.5`, `TRUE`). Una celda con tipo de fecha rechaza la fila (`cell-type`). |
| Enumeración (`kind`, `method`, `frequency`, `direction`, `source`, `metric`) | el campo | El nombre (`detective`), no una etiqueta traducida. | Un nombre desconocido rechaza la fila. |
| Booleano (`head`, `key`, `external`) | el campo | `TRUE`, o vacía. Un `external` mal formado: su texto JSON compacto ([RM-06](SIPOC_AND_IMPACT.md) § 3.4). | `TRUE`/`true`/`1` es verdadero; vacía, `FALSE`/`false`/`0` es falso. |
| Entero, número (`inherentLikelihood`…, `target`, `tolerance`) | el campo | Celda numérica. | Vacía: ausente. Un texto que no es un número rechaza la fila. Nunca se redondea. |
| Fecha (`assessedOn`) | el campo | **Texto** `YYYY-MM-DD`, nunca una fecha de hoja de cálculo. | Un texto que no es `YYYY-MM-DD`, y una celda con tipo de fecha, rechazan la fila (`cell-type`): una fecha de hoja de cálculo es un número de serie cuyo día depende del sistema de fechas del libro. |
| Referencia (`unitRef`, `parentRef`, `ownerRef`, `scaleRef`) | el campo | El texto guardado: el id. | Vacía: ausente. |
| Lista de ids (`roleRefs`, `positionRefs`, `controlRefs`, `evidenceRefs`, `dependsOnRefs`) | el campo | Cuando toda entrada es de la gramática de ids: los ids unidos por `; ` (punto y coma, espacio); los ids no pueden contener `;` ni espacios, así que **no hay escape**. Cuando alguna entrada no lo es (§ 2.6): el texto JSON del arreglo. | Una celda que empieza por `[` se interpreta como JSON; cualquier otra se parte por `;`, cada parte se recorta, las partes vacías se descartan. Celda vacía: ausente. |
| Acompañante de una referencia o lista | `<field>.name` | Los nombres de los objetos referenciados, en el mismo orden, unidos por `; `; una referencia sin resolver se muestra como su texto entre corchetes. | **Solo lectura: nunca se interpreta.** Un acompañante cambiado se ignora y la importación lo dice. |
| Adjunto (`attachment.name`, `attachment.size`) | tal cual | El nombre original del archivo y el tamaño en bytes, o vacía. Son de RM-04. | **Solo lectura: nunca se interpreta.** Una importación nunca crea, cambia ni quita `attachment`. |
| Listas que no son de ids (`likelihoodLevels`, `impactLevels`, `bands`, `poolLinks`, `attributes`) | el campo | El texto JSON del valor guardado, compacto (`["Rare","Unlikely"]`). Las etiquetas, las claves de recurso y los valores de atributos pueden contener cualquier carácter, así que ningún separador es seguro. | Se interpreta como JSON; un texto que no es válido para el campo rechaza la fila. Vacía: ausente. |
| Listas de entradas (`dataFields`, `relatesTo`) | el campo | Una línea por entrada, o JSON: [RM-08](PRODUCTS_AND_DATA.md) § 4. | La misma sección. |

**Reglas.**

- **Una exportación sin modificar no tiene efecto.** Para cada columna la importación interpreta la
  celda y la compara con la interpretación de la celda que la exportación escribe para el valor
  guardado. Iguales: el campo no se toca, sea cual sea su forma guardada. Una fila sin ningún campo
  tocado no escribe nada: el objeto conserva sus bytes y su revisión, y su celda `revision` ni
  siquiera se comprueba.
- **La normalización ocurre solo en un campo que cambia por otro motivo.** `"head": false`, una
  lista vacía y un id repetido son formas guardadas que un lector acepta (§ 2.6); cada una es igual
  a su propia exportación, así que la importación la deja en paz. Cuando el usuario sí cambia ese
  campo, el valor nuevo se escribe en forma canónica (§ 4.1) y se comprueba como cualquier
  escritura (§ 8.2).
- **Texto que la hoja no puede llevar.** El escritor de XLSX quita los caracteres de control
  (U+0000–U+0008, U+000B, U+000C, U+000E–U+001F), U+FFFE, U+FFFF y los sustitutos sueltos
  (`escapeXml`, `packages/engine/src/xlsx.ts`). La exportación de un valor así pierde caracteres y
  el informe de la exportación nombra el objeto y la columna. Al importar, la regla de arriba ya lo
  cubre: una celda igual a la forma exportada, con pérdida, del valor guardado no ha cambiado, y los
  caracteres guardados se conservan.
- **Una celda de más de 32.767 caracteres** (el límite de una celda de hoja de cálculo): la fila de
  ese objeto no se exporta, y el informe de la exportación la lista. No se trunca.
- **Un `id` no vacío que el repositorio no tiene** rechaza la fila (`unknown-id`). Con la opción
  explícita de la importación «crear con los ids dados», una fila cuyo id es adoptable (RM-01
  § 2.3: `isAdoptableId`) y no lo usa ningún objeto de ningún tipo crea el objeto con ese id y
  revisión 1, ignorando su celda `revision`; cualquier otro id sigue rechazando la fila. Esto es lo
  que permite mover una hoja entre repositorios sin emparejar nunca por nombre.
- **Celdas numéricas y booleanas en columnas de ids.** A diferencia de la fila de texto, una celda
  numérica o booleana en las columnas `id`, de referencia y de listas de ids se toma con su texto tal
  como se muestra cuando el libro lo tiene y, si no, con su texto numérico canónico (ids como `007`
  o `2024` son válidos).
- **Un objeto de solo lectura** (§ 2.6) se exporta como cualquier otro, y una importación nunca
  escribe su fila: una fila sin cambios no hace nada, y una que lo cambiaría se rechaza (motivo
  `read-only`).
- **Las columnas que la lista no tiene** se ignoran, y la importación dice cuáles.
- Una fila rechazada no cambia nada y se informa con su hoja, fila, columna y motivo: los motivos
  de § 12, más `cell-type` (una celda de una clase que la columna no admite) y `unknown-id`, ambos
  `LILA-CATALOG`. **Una importación es un solo comando deshacible.**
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
| `unit` | `parentRef`, `external` ([RM-06](SIPOC_AND_IMPACT.md) § 3) |
| `position` | `unitRef`, `roleRefs`, `head` |
| `person` | `positionRefs` |
| `risk-scale` | `likelihoodLevels`, `impactLevels`, `bands` |
| `risk` | `ownerRef`, `controlRefs`, `scaleRef`, `inherentLikelihood`, `inherentImpact`, `residualLikelihood`, `residualImpact`, `assessedOn` |
| `control` | `ownerRef`, `kind`, `method`, `frequency`, `key`, `evidenceRefs` |
| `kpi` | `ownerRef`, `unit`, `target`, `tolerance`, `direction`, `frequency`, `source`, `metric`, `scenario` |

`CatalogFields` pasa a ser un mapa de nombre de campo a valor (`null` quita), comprobado contra la
tabla; un campo de lista se sustituye entero, como los arreglos del escenario. Motivos nuevos de
`CatalogProblem`, todos `LILA-CATALOG`: `no-reference`, `duplicate-reference`, `scale-range`,
`scale-in-use`, `replace-scale`, y para la importación de § 10 `cell-type` y `unknown-id`. `read-only`
cubre también un objeto de los seis tipos con un campo del tipo inválido (§ 2.6).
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
  { cells: HeatmapCell[][]; notAssessed: string[]; notPlaceable: string[]; unresolvedScale: string[] };
// The risks, controls and KPIs of a process, from the usage index: process-level and per element.
function processRegister(document, index, processId: string): ProcessRegister;
// RM-06 § 3.2. Id de unidad -> la unidad marcada `external` más cercana, ella incluida.
function externalUnits(catalog): ReadonlyMap<string, string>;
// § 7. For each link, the resource pool as each scenario of the process resolves it (capacity, costs), read-only.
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
| Lectura: sobre inválido, o un campo existente de A1 inválido | `problems` | `<file>: <detail> Not loaded; kept as is.` (sin cambios) |
| Lectura: un campo del tipo de los seis tipos inválido por sí solo (§ 2.6) | `problems` | `<file>: <detail> Loaded read-only; kept as is.` |
| Escritura: valor inválido, medio par, valores sin `scaleRef` | `LILA-CATALOG` | `invalid` |
| Escritura: una referencia añadida a nada, o a otro tipo | `LILA-CATALOG` | `no-reference` |
| Escritura: id repetido en una lista | `LILA-CATALOG` | `duplicate-reference` |
| Escritura: nivel por encima de la escala | `LILA-CATALOG` | `scale-range` |
| Escritura: escala reducida por debajo de valores en uso | `LILA-CATALOG` | `scale-in-use` |
| Borrado: escala sustituida por una de otro tamaño | `LILA-CATALOG` | `replace-scale` |
| Escritura sobre un objeto de solo lectura, o un borrado que tendría que reescribir uno | `LILA-CATALOG` | `read-only` |
| Importación: una celda de una clase que su columna no admite; un id que el repositorio no tiene | `LILA-CATALOG` | `cell-type`; `unknown-id` |
| Borrado en uso | `LILA-OBJECT-IN-USE` (`E-OBJETO-EN-USO`) | como RM-01 § 3.4 |
| Revisión desfasada | `LILA-REVISION` (`E-REVISION`) | como RM-01 § 5.4 |
| Lint | `W-REF-SIN-CATALOGO`, `W-REF-DUPLICADA`, `W-RIESGO-FUERA-DE-ESCALA`, `W-RIESGO-EVALUACION-INCOMPLETA`, `W-ENLACE-POOL` | § 8.2 |

No se introduce ningún código público `E-` nuevo: todo rechazo es un motivo del `LILA-CATALOG`
existente, que cada interfaz redacta. El motivo `read-only` tiene hoy una redacción, para un tipo
que la versión no conoce (`… is of a type this build does not know; it is read-only.`). Gana una
segunda, para un objeto de un tipo conocido con un campo inválido: `<type>/<id> has a field this
build cannot read (see the project's problems); it is read-only until the file is fixed.` /
`<type>/<id> tiene un campo que esta versión no puede leer (mira los problemas del proyecto); es de
solo lectura hasta que se arregle el archivo.`

## 13. Evidencia de ADONIS

Páginas del manual de usuario de ADONIS 19.1 abiertas el 2026-12-07 mediante un agente de descarga
(todas respondieron). Dos eran largas y solo su primera parte se leyó literalmente; los hechos
tomados del resto resumido se marcan **resumen**. Nada se observó en un ADONIS en ejecución.

| Capacidad | ADONIS 19.1 | Fuente | Lila |
| --- | --- | --- | --- |
| Organigrama | «Working Environment Models describe the structure of an organisation (organisation chart)»; se anidan mediante modelos subordinados. **Documentado.** | [mty-000000](https://docs.boc-group.com/adonis/en/docs/19.1/user_manual/mty-000000/) | El organigrama se deriva de objetos de catálogo (§ 11); un organigrama dibujado también queda fuera del alcance de RM-02. |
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
| Comprobar que existen los ids que una escritura añade (§ 8.2) | `applyFields` comprueba solo la gramática (#761) | S |
| Objetos de solo lectura de un tipo **conocido** (los seis tipos nuevos con un campo del tipo inválido, § 2.6; los cuatro de A1 siguen excluyendo) | `catalogObjectProblem` excluye un objeto de tipo conocido con un campo malo («Not loaded; kept as is»); la solo lectura se decide solo por el tipo | S–M: una segunda comprobación, y todo el que usa `isKnownCatalogType` como «editable» (motor, `CatalogPanel.tsx`, `catalogo.ts`) |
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
- Pruebas y eficacia de los controles, registros de incidentes; las auditorías, los hallazgos,
  las no conformidades y las CAPA son [RM-10](QUALITY_RECORDS.md).
- Mediciones de KPI, valores actuales y estados, y leer un KPI de un resultado de simulación
  ([RM-05](KPI_MEASUREMENTS.md)); umbrales libres y tableros de KPI.
- Permisos, cuentas de usuario e inicio de sesión: una `person` no es un usuario y no posee nada en
  la app. Edición multiusuario, servidor, portal, comentarios, flujo de aprobación y de publicación
  (fuera de todo el plan ADONIS; nada de aquí los bloquea).
- Un organigrama o un mapa de riesgos dibujado como tipo de diagrama (también fuera del alcance de
  RM-02; aquí los dos son vistas derivadas, § 11 y § 6.5), y los bytes de los adjuntos (RM-04).
- Plantilla, FTE, coste, disponibilidad o calendarios de puestos y personas, y cualquier creación o
  dimensionamiento automático de pools de recursos de simulación.
- Atributos extendidos con tipo y un registro de tipos y relaciones (fase 6 del roadmap).
- El flujo de importación de Excel y la interfaz de tabla en sí (sesiones 4 y 6); aquí solo se fija
  la representación de las celdas.
- Cambiar los cuatro tipos de A1. Sus campos existentes se leen exactamente como hoy (§ 2.6); lo que
  este contrato les añade es `role.poolLinks`, que nunca cambia si un rol se carga o se puede
  editar, y la comprobación de los ids que una escritura añade (§ 8.2).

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
| 12 | Vínculo con el pool de recursos en el formulario de rol y en Resultados | `CatalogPanel.tsx`, `ResultsView.tsx` | `strings.*` |

Las porciones 1–6 pueden ir en paralelo con cualquier trabajo web. Las porciones 7–12 editan cada
una los catálogos de textos y deberían ir en serie entre sí o recibir de antemano bloques de claves
disjuntos. La porción 1 precede a todas.
