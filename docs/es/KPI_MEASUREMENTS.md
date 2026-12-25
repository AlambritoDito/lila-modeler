# Mediciones de KPI (RM-05): valores, estado y de dónde salen

> Leer en: [English](../KPI_MEASUREMENTS.md).

**Estado:** propuesto el 2026-12-22 (ADR-037); el contrato de la épica de KPI (#911, sesión 11).
Nada de este documento está implementado salvo lo que dice «hoy». Se apoya en
[el contrato del repositorio](REPOSITORY_CONTRACT.md) (RM-01) y completa el tipo `kpi` de
[los tipos de catálogo](CATALOG_TYPES.md) (RM-03 § 4.7), cuya definición sigue allí.

**Debe**, **no debe** y **puede** son normativos. «La app» es la app web y la de escritorio por
igual; «el motor» es `@lila-modeler/engine` (y, a través de él, la CLI y el servidor MCP). «Hoy»
significa `origin/lote/a1-v2` en `7ee7ff80` (2.0.0-alpha.8); «1.0.x» significa 1.0.2 en
`origin/main`. Una afirmación marcada **(ejecutado)** se comprobó ejecutando un motor compilado sobre
archivos hechos a mano; **(leído)** significa que se leyó el código y no se ejecutó.

## 1. Qué añade este contrato

- **Una medición**: un número de un KPI en una fecha, con su unidad, su fuente y, cuando trata de un
  solo lugar, el proceso o el elemento que mide. Se escribe a mano o se importa de Excel o CSV.
- **Un archivo por KPI**, `records/kpi-observation/<id del KPI>.json` (§ 2).
- **Tres campos en el objeto `kpi`**: `tolerance`, `metric` y `scenario` (§ 3).
- **Valores simulados**, leídos de una corrida guardada y nunca almacenados (§ 5). Su fecha es el
  `savedAt` opcional de la corrida guardada (#924).
- **Un estado** de tres niveles a partir de una meta y una sola tolerancia (§ 6), y una regla para
  saber cuándo un valor es **antiguo** (§ 7).

Cuatro reglas valen en todas partes, en cada vista, exportación y respuesta de herramienta:

1. **Lo que falta no es cero.** Un KPI sin valor lo dice, y dice por qué (§ 6.4). Nunca se dibuja en 0,
   nunca cuenta como incumplido y nunca cuenta como cumplido.
2. **Cada valor dice** si es manual, observado o simulado, con su fecha, su unidad y, cuando se
   conoce, su origen.
3. **Un valor antiguo se muestra como antiguo**, junto a su estado, y se cuenta aparte.
4. **Nada se combina.** Lila nunca suma, promedia ni pondera mediciones, lugares ni KPI.

## 2. Dónde viven las mediciones

### 2.1 Un archivo por KPI

```
records/kpi-observation/<id del KPI>.json      todas las mediciones de ese KPI
```

- El nombre del archivo es el id del KPI, así que nada enumera los archivos ni asocia ids con rutas:
  se descubren listando la carpeta, como los objetos de catálogo y los mapas. El manifiesto no cambia.
- Solo un archivo `.json` directamente bajo `records/kpi-observation/` es un archivo de mediciones.
  Una ruta más profunda u otra extensión se conserva en silencio, como hoy toda entrada bajo un nombre
  reservado.
- Un KPI sin mediciones no tiene archivo. Quitar la última medición quita el archivo.

**Por qué un archivo por KPI.** Medido ejecutando la biblioteca ZIP del motor compilado con mediciones
sintéticas de unos 130 bytes cada una, en una máquina con Apple silicon (orientativo; no es el
hardware de referencia de RM-01 § 9.2):

| Mediciones | Una lista por archivo: texto JSON | Comprimido | Lectura del JSON | Un archivo por medición, comprimido | Escribir el ZIP |
| --- | --- | --- | --- | --- | --- |
| 1.000 | 133 KB | 7 KB | menos de 1 ms | 298 KB | 21 ms |
| 5.000 | 664 KB | 35 KB | 1 ms | 1,5 MB | 94 ms |
| 20.000 | 2,7 MB | 138 KB | 4 ms | 6,0 MB | 449 ms |
| 50.000 | 6,6 MB | 345 KB | 11 ms | 15 MB | 1.533 ms |

- Un archivo por medición ocupa unas 40 veces más, y un `.lila` debe tener menos de 65.535 entradas
  ([RM-04](ATTACHMENTS.md) § 10.1), así que un historial largo impediría guardar el repositorio.
- Un archivo por KPI y período (un año, por ejemplo) acota el archivo, pero parte un historial en
  trozos, exige una regla para el período y ahorra poco: 13 años de valores diarios son 5.000 líneas.
- Un solo archivo para todos los KPI haría que cada edición de cualquiera tocara el mismo archivo.

### 2.2 El archivo

| Campo | Tipo | Obligatorio | Significado |
| --- | --- | --- | --- |
| `formatVersion` | entero | sí | `1`. |
| `type` | texto | sí | `kpi-observation`; debe coincidir con la carpeta. |
| `id` | texto | sí | El id del KPI; debe coincidir con el nombre del archivo sin `.json`. |
| `measurements` | lista (§ 2.3) | sí | Puede estar vacía al leer; un escritor quita el archivo en su lugar. |

**No hay `revision`**: dos copias que añaden cada una un valor cambiarían ambas esa línea y entrarían en
conflicto por nada. Lo que protege una escritura es la regla de identidad de § 4.1 y la comprobación
de cambios externos del propio contenedor (`E-CAMBIO-EXTERNO`), que existe hoy.

### 2.3 Una medición

| Campo | Tipo | Obligatorio | Significado | Validación |
| --- | --- | --- | --- | --- |
| `process` | id de proceso | no | El proceso medido. Ausente: el KPI en su conjunto. | Texto de la gramática de ids (RM-01 § 2.3). |
| `element` | id BPMN | no | El elemento de ese proceso que se midió. | Texto no vacío; solo con `process`. |
| `date` | fecha | sí | El día que el valor representa: el último del período que cubre (§ 4.2). | `YYYY-MM-DD`, una fecha real. |
| `value` | número | sí | El valor, en `unit`. El cero y los negativos son valores normales. | Un número JSON finito. |
| `unit` | texto | no | La unidad en que se tomó el valor (§ 4.4). | Como `kpi.unit`: no vacía tras recortar espacios, 32 caracteres como máximo. |
| `source` | enumeración | sí | `manual` (lo evaluó una persona) u `observed` (medido en la operación). | Uno de los dos. `simulated` nunca se almacena (§ 5). |
| `origin` | texto | no | De dónde sale el número: un informe, un sistema, una encuesta. | No vacío tras recortar espacios; 200 caracteres como máximo; sin saltos de línea. |

`{ process, element }` es la referencia de RM-01 § 3.3, como dos campos planos para que cada uno sea
una columna de la hoja.

Una medición del proceso mismo **no tiene `element`**, tampoco cuando el índice de usos nombra el
`bpmn:process` (RM-01 § 3.3); una escritura cuyo `element` es un `bpmn:process` de ese modelo no guarda
ninguno. Los varios `bpmn:process` de una colaboración son un solo lugar. Encontrado en un archivo, un
`element` así no es un elemento del modelo: se conserva y se informa (`W-MEDICION-AMBITO`).

**Sin nombres de personas.** No hay campo de autor, de responsable ni de «medido por», y no se reserva
ninguno. El rol que responde por el indicador es `kpi.ownerRef`, un **rol** del catálogo y nunca una
persona (RM-03 § 5.3). `origin` es texto libre, así que el formulario y la pantalla de importación
**deben** decir junto a él que viaja con cada copia del archivo y que no es el lugar para el nombre de
una persona.

```json
{
  "formatVersion": 1,
  "type": "kpi-observation",
  "id": "kpi-h2ch3ck1nt1m",
  "measurements": [
    {"date":"2026-10-31","value":5.2,"unit":"min","source":"observed","origin":"Front desk log"},
    {"date":"2026-11-30","value":4.6,"unit":"min","source":"observed","origin":"Front desk log"},
    {"process":"process-h1chk1n0a2b3","element":"Task_Verify","date":"2026-11-30","value":1.5,"unit":"min","source":"manual"}
  ]
}
```

### 2.4 Escritura canónica

- Los miembros en el orden de § 2.2, sangría de dos espacios, un salto de línea final y **una medición
  por línea** en JSON compacto, con sus campos en el orden de § 2.3. Una línea por valor es lo que
  permite a git mostrar y mezclar las mediciones una a una.
- Las mediciones se ordenan por `process` (primero las que no lo tienen), luego por `element` (primero
  las que no lo tienen) y luego por `date`, cada uno por unidad de código; las entradas con la
  misma identidad mantienen su orden. El orden no significa nada; un lector acepta cualquiera.
- Los números se escriben como los escribe `JSON.stringify`: `-0` queda `0`, y `1e21` queda `1e+21`.
- Los campos que la versión no conoce se conservan después de los conocidos, en una medición y en el
  archivo.
- Un archivo que nadie cambió conserva los bytes con que se leyó, sea cual sea su formato, como hoy los
  objetos de catálogo y los mapas.
- En un `.lila`, los archivos de mediciones se escriben entre las entradas conservadas, por nombre,
  exactamente donde se escriben hoy. Un archivo intacto que ya los tenía queda, por tanto, con los
  mismos bytes.

### 2.5 Dos copias editadas por separado

Lila no tiene servidor: dos personas pueden trabajar cada una en una copia del archivo. Este contrato
no lo resuelve; mantiene el daño pequeño y visible.

- **Carpetas en git.** KPI distintos son archivos distintos. Dentro de un KPI, cada valor es una línea,
  y los valores que no se tocan entre sí se mezclan. Dos valores añadidos en el mismo sitio chocan en
  git como cualquier texto. Un archivo que queda con marcas de conflicto no es JSON: se excluye y se
  conserva (§ 9), nunca se lee a medias.
- **Dos copias `.lila`.** Exporta las mediciones de una (§ 8) e impórtalas en la otra. La importación es
  idempotente (§ 4.1): los valores iguales se saltan, los nuevos se añaden y los distintos se enumeran
  para que decida el usuario.
- Una mezcla que deja dos valores para la misma fecha se muestra como conflicto y no da valor (§ 4.1).
- El formulario de medición y la pantalla de importación **deben** decir, en una línea, que los valores
  viven en este archivo y que dos copias editadas por separado no se juntan solas. Es la advertencia de
  ADR-029 sobre los registros en un archivo, y aquí también vale.

### 2.6 `records/`, y lo que este contrato no toma

[ADR-029](DECISIONS.md) describe `records/` como registros de calidad opcionales, apagados hasta que el
usuario los active. **Las mediciones de KPI viven bajo `records/` y no están detrás de ese
interruptor.** El interruptor es solo de los registros de calidad (épica #919).

- **Por qué.** ADR-029 pide el interruptor porque auditorías, hallazgos y acciones correctivas son flujo
  de trabajo: asignación, fechas límite, avisos, historial. Una medición es un número con fecha que el
  usuario escribió o importó a propósito; no tiene estado ni a quién avisar. Quien define un KPI espera
  escribir su valor sin activar antes algo que la app no recomienda.
- **Lo que queda de ADR-029** es la advertencia sobre dos personas editando dos copias (§ 2.5).
- Este contrato posee **solo `records/kpi-observation/`**. Cualquier otro nombre bajo `records/` sigue
  reservado para contratos posteriores y se conserva en silencio, como hoy.
- Una operación sobre los registros de calidad (desactivarlos, «guardar una copia sin registros», un
  filtro) **debe** nombrar los tipos que abarca y **no debe** actuar sobre toda la carpeta `records/`.

## 3. El objeto `kpi`

RM-03 § 4.7 define el objeto. Este contrato añade tres campos, en el orden `ownerRef`, `unit`,
`target`, `tolerance`, `direction`, `frequency`, `source`, `metric`, `scenario`:

| Campo | Tipo | Obligatorio | Significado | Validación |
| --- | --- | --- | --- | --- |
| `tolerance` | número | no | A qué distancia de la meta se sigue estando cerca, en `unit`; una cantidad, no un porcentaje (§ 6.1). | Un número finito, 0 o más. |
| `metric` | enumeración | no | El resultado que lee un KPI `simulated` (§ 5.1). | Uno de los valores de § 5.1. |
| `scenario` | texto | no | El escenario cuya corrida lee: el nombre de la entrada, `as-is.scenario.json` (§ 5.2). | Texto no vacío que termina en `.scenario.json`, sin `/`. |

- Un campo que incumple su validación deja el objeto en solo lectura, por RM-03 § 2.6. Un `metric`
  desconocido es, con toda probabilidad, un valor de una versión más nueva.
- `metric` y `scenario` se conservan y se ignoran mientras `source` no sea `simulated`.
- `current` y `thresholds`, reservados por RM-03, **siguen reservados y sin usar**: el valor actual se
  deriva, nunca se escribe en la definición, y los umbrales libres quedan fuera (§ 15).

```json
{
  "type": "kpi",
  "id": "kpi-h5s1mch3ck1n",
  "name": "Check-in time, simulated",
  "revision": 1,
  "ownerRef": "role-h6sh3f8t2s7v",
  "unit": "min",
  "target": 4,
  "tolerance": 1,
  "direction": "lower",
  "source": "simulated",
  "metric": "process.cycleTime.mean",
  "scenario": "as-is.scenario.json"
}
```

**Qué significa ahora `source`.** `simulated` significa que el valor se lee de una corrida y no se mide
nada. `manual` u `observed` es lo que toma una medición nueva si no dice otra cosa. Cada medición
guarda su propio `source`, así que cambiar el del KPI nunca reetiqueta el pasado. Para comparar lo
medido con lo simulado, define dos KPI.

## 4. Identidad, fechas, correcciones y unidades

### 4.1 Identidad y duplicados

**Una medición se identifica por su KPI, su lugar (`process`, `element`) y su `date`.** Hay como máximo
un valor por KPI, lugar y día. No tiene id generado: un id convertiría la misma fila importada dos
veces en dos mediciones.

| Una escritura trae | El archivo tiene | Qué pasa |
| --- | --- | --- |
| Una identidad nueva | — | Se añade. |
| Una identidad que ya tiene, y todo campo dado es igual al almacenado | Lo mismo | No se escribe nada: `unchanged`. Importar la misma hoja las veces que sea no cambia nada (un conflicto: § 8.2). |
| Una identidad que ya tiene, con otro valor, unidad, fuente u origen | Otra cosa | **Se rechaza**, motivo `exists`, mostrando ambos, salvo que quien llama pida **reemplazar**. |

- **`unit` sin dar significa `kpi.unit`**, siempre: el valor se lee en la unidad que el KPI tiene hoy,
  así que frente a un valor almacenado en otra unidad es una medición distinta. `source` u `origin` sin
  dar no se comparan y, al reemplazar, mantienen su valor almacenado; en una identidad nueva, `source`
  es el del KPI. En una hoja, una columna ausente y una celda vacía significan las dos «sin dar», salvo
  una celda `origin` vacía en una columna presente, que lo quita.
- Varios valores al día quedan fuera (§ 15): resúmelos antes de escribir.

**Encontradas en un archivo** (una mezcla, una edición a mano), más de una entrada con la misma
identidad:

- las entradas idénticas cuentan una vez (`W-MEDICION-DUPLICADA`), y la siguiente escritura del archivo
  deja una;
- las entradas que difieren son un **conflicto**: esa fecha no tiene valor, y cuando es la más reciente
  el KPI no tiene ninguno (motivo `conflict`). Lila no elige. Se enumeran todas; reemplazar o borrar esa
  fecha lo resuelve, y hasta entonces las demás escrituras las conservan todas.

### 4.2 Fechas y zonas horarias

- `date` es una **fecha de calendario sin hora ni zona**: el día tal como lo llaman quienes midieron.
  Nunca se convierte, así que se lee igual en todas partes.
- Para un valor que cubre un período es el **último día** del período: el promedio de noviembre es
  `2026-11-30`. El período no se almacena; `kpi.frequency` dice cuánto dura.
- «Hoy» es la fecha de calendario de donde está quien lee. El motor nunca lee un reloj: toda función que
  necesita el día de hoy lo recibe como argumento (`today: 'YYYY-MM-DD'`). La app pasa la fecha del
  dispositivo; la CLI y el servidor MCP pasan la de la máquina donde corren, y aceptan otra.
- **Una fecha posterior a hoy** se acepta y se conserva (un plan, una zona horaria adelantada, una
  errata). Nunca es el último valor ni se dibuja en la línea hasta que llegue su día; se enumera como
  `future`, y el formulario y la vista previa de la importación la señalan.

### 4.3 Correcciones y borrado

- Una corrección **reemplaza** el valor almacenado. Un borrado lo quita. Ambos son explícitos, nombran
  la identidad y son un comando que se puede deshacer.
- **El archivo no guarda historial de correcciones** y no es un registro de auditoría. Quien lo
  necesite, que mantenga la carpeta en git.
- Una importación nunca borra: un valor que falta en una hoja se queda.

### 4.4 Unidades, y cambiar la unidad de un KPI

- Una medición toma `kpi.unit` al escribirse. Una unidad distinta se rechaza (motivo `unit-mismatch`);
  nada se convierte. Un KPI sin unidad admite mediciones sin unidad.
- **Cambiar `kpi.unit` cuando hay mediciones está permitido y no cambia ninguna.** El formulario dice
  cuántas están en la unidad anterior, y que `target` y `tolerance` se leen ahora en la nueva.
- Dos unidades son la misma cuando su texto, sin espacios en los extremos, es idéntico; `min` y `mins`
  no lo son. Ausentes las dos es la misma; ausente una, no.
- Una medición en otra unidad se conserva, se enumera con su propia unidad, queda fuera de la línea y
  allí se cuenta. Cuando es la **última**, se muestra tal cual y **no hay estado** (motivo
  `other-unit`): no se usa en su lugar el valor anterior, porque parecería el actual.
- **Reetiquetar** es la única operación masiva: cambia el texto de una unidad en todas las mediciones
  del KPI que la tienen, y ningún número. Sirve para corregir la escritura (`mins` → `min`), o para dar
  unidad a valores que no la tenían, y la confirmación dice que los números no se convierten. Para
  cambiar de escala, exporta, convierte en la hoja de cálculo e importa con *reemplazar*.

### 4.5 El lugar de una medición

Un KPI puede estar vinculado desde varios lugares: `lila:kpiRef` en un proceso o en elementos, en un
modelo o en varios (RM-03 § 5.2). El vínculo dice **dónde aplica el indicador** y se queda en el BPMN.
El lugar de una medición dice **qué midió ese número**. Es un dato del número, no una segunda copia del
vínculo.

- Las mediciones de un KPI con el mismo lugar son una **serie**. Cada serie tiene su último valor, su
  estado y su línea; la meta, la tolerancia y la unidad son las del KPI para todas. Los lugares que
  necesitan metas distintas son KPI distintos.
- **En un lugar** (la ficha del proceso, un elemento), un KPI muestra la serie de exactamente ese lugar.
  Cuando no la hay, o solo tiene valores posteriores a hoy, muestra la serie sin lugar, marcada
  **«indicador completo»**. Cuando tampoco la hay, no tiene valor. Nunca muestra la serie de otro lugar, ni suma los elementos para su proceso.
- **En la lista de KPI** cada KPI tiene una fila por serie, y una fila sin valor cuando no tiene
  ninguna.
- Una medición de un lugar desde el que el KPI no está vinculado se acepta y se muestra en la lista del
  KPI.

## 5. Valores simulados

### 5.1 Qué métricas

`metric` es uno de estos valores. Cada uno es un campo de `RunResult`
([formato de resultados](RESULTS_FORMAT.md) § 2 y § 5); `element.` representa
`elements[<el elemento vinculado>]`.

| Valor | Dimensión | Tiene valor cuando `process.started` > 0 y |
| --- | --- | --- |
| `process.cycleTime.mean`, `.p50`, `.p90`, `.p95`, `.max` | tiempo | `process.completed` > 0, y el escenario **tiene una duración** |
| `process.waitTime.mean`, `.p50`, `.p90`, `.p95`, `.max` | tiempo | `process.completed` > 0, y el escenario **tiene una espera** |
| `process.completed` | cantidad de casos | — |
| `process.throughputPerHour` | casos por hora | — |
| `process.costPerCase` | dinero | `process.completed` > 0, y el escenario **tiene un costo** |
| `process.totalCost` | dinero | el escenario **tiene un costo** |
| `process.withinServiceLevel` | fracción | `process.completed` > 0, el escenario declara `run.serviceLevel` y **tiene una duración** |
| `element.completed` | cantidad | — |
| `element.processing.mean`, `.max` | tiempo | `completed` del elemento > 0, y tiene un `processingTime` |
| `element.resourceWait.mean`, `.max` | tiempo | `completed` del elemento > 0, y tiene `resources` |
| `element.offHoursWait.mean`, `.max` | tiempo | `completed` del elemento > 0, y **tiene un calendario** |
| `element.queueLength.mean`, `.max` | cantidad | tiene `resources` o **tiene un calendario** |
| `element.fixedCostTotal` | dinero | tiene un `fixedCost` |

Un modelo guardado (`inputs.xml`) que no se puede leer no da valor a las métricas que lo necesitan
(`not-in-run`).

Las condiciones se leen en el escenario que usó la corrida, `inputs.scenario`; una lista `resources`
vacía cuenta como ninguna:

- Una **actividad** es aquí una tarea, una actividad de llamada o un evento intermedio de captura que el
  motor simula como una demora (un temporizador, o un mensaje tras una compuerta basada en eventos);
  nunca un evento de borde. En el modelo analizado: un nodo de tipo `task`, o de tipo `timer` sin
  `attachedTo`. Las clases se leen del modelo que usó la corrida, `inputs.xml`, nunca del actual.
- **Tiene un costo** cuando algún `resources[].costPerHour`, `resources[].fixedCost` o
  `elements[].fixedCost` es mayor que 0. Un escenario resuelto rellena con 0 los costos de los recursos,
  así que ahí un costo que nadie escribió no se distingue de uno escrito como 0.
- Un elemento **tiene un calendario** cuando él, o un pool de sus `resources`, tiene un `calendar`; cuando
  un pool así tiene su capacidad por calendario; o cuando tiene `resources` y existe un calendario llamado
  `default`.
- **Tiene una duración** cuando alguna actividad tiene un `processingTime`. **Tiene una espera** cuando
  alguna actividad tiene `resources` o tiene un calendario.

**Por qué.** El motor escribe 0 tanto para lo que ningún caso observó (el formato de resultados, § 2, «El
conjunto vacío») como para lo que nadie escribió: el mismo modelo sin costos, sin recursos o sin
duraciones da un costo, una espera o un tiempo de ciclo de exactamente 0 **(ejecutado)**. «Costo por
caso, `lower`, meta 50» se leería entonces como cumplido. En su lugar, el KPI **no tiene valor**:

- `no-cost`: el escenario de la corrida no tiene ningún costo para la métrica.
- `not-entered`: falta una duración, unos recursos, un calendario o el nivel de servicio que la métrica
  necesita.
- `no-observation`: no empezó ningún caso, o no terminó ninguno donde la métrica lo necesita.

Cuando se cumplen estas condiciones, un 0 es un 0 real.

- Las métricas de tiempo de `element.` y `queueLength` aplican a las actividades. En cualquier otro
  elemento son siempre 0, y eso no es una medición (motivo `not-in-run`). Un subproceso embebido no tiene
  entrada en una corrida (también `not-in-run`).
- Con varias réplicas, el valor es el del nivel superior, la media entre réplicas.
- Las métricas de pools de recursos, flujos y resultados finales (`byEndEvent`) no están en la lista:
  ningún `lila:kpiRef` apunta a un pool, y las otras pueden añadirse después. Los prefijos `resource.` y
  `outcome.` quedan reservados.

**Unidades.** El motor informa segundos, fracciones y la moneda de la corrida. `kpi.unit` decide la
conversión, y solo se entienden estas unidades:

| Dimensión | `unit` aceptada | Conversión |
| --- | --- | --- |
| tiempo | `s`, `min`, `h`, `d` | ÷ 1, 60, 3.600 u 86.400. `d` son 24 horas, no una jornada laboral. |
| fracción | `%` | × 100 |
| dinero | La `run.currency` de la corrida (`MXN`) | Ninguna. Una corrida sin moneda nunca coincide. |
| cantidad, casos por hora | Cualquiera, o ninguna | Ninguna: `unit` es una etiqueta. El caudal es siempre por hora. |

Cualquier otra unidad **no da valor** (motivo `unit-mismatch`). Un valor nunca se muestra bajo una
unidad en la que no está.

### 5.2 Qué corrida

Un KPI simulado tiene **un valor por cada lugar desde el que está vinculado**, y ninguno cuando no está
vinculado desde ninguno (`not-linked`).

1. **Nivel.** Una métrica `process.` necesita un vínculo en el `bpmn:process`; una métrica `element.`
   necesita un vínculo en un elemento. Si no: `wrong-level`. En una colaboración una corrida cubre
   el modelo entero, así que sus procesos vinculados dan una sola lectura `process.`.
2. **Escenario.** El escenario que nombra `scenario` en ese proceso; cuando no tiene ninguno con ese
   nombre, `no-scenario`. Cuando el campo falta y el proceso tiene exactamente un escenario, ese; si no,
   `scenario-not-chosen`.
3. **Corrida.** `lastSavedRun` (#924, `project/runs.ts`) es la única regla que ordena las corridas
   guardadas; este contrato no añade ninguna. Recibe las corridas **vigentes** de ese escenario
   (`isCurrentRun`), exactamente como hace Resultados.
4. **Ninguna vigente, pero sí anteriores:** `lastSavedRun` sobre todas las corridas de ese escenario. El
   valor se muestra como **antiguo** (§ 7): `model-changed` cuando informa `modelChanged`, si no
   `scenario-changed`.
5. **Ninguna corrida:** sin valor (`no-run`).

Una corrida detenida (`cancelled` en su resultado) solo tiene parte de lo que iba a simular: nunca se
lee, como si no estuviera.

### 5.3 Derivado, nunca almacenado

Un valor simulado se calcula de la corrida cada vez y no se escribe en ninguna parte: ni en el KPI ni
como medición. Una copia seguiría diciendo un número después de desaparecer la corrida que lo explica.

- **Se borra la corrida**, o su escenario, o una copia compartida se guardó sin corridas: el KPI pasa a
  otra corrida según § 5.2, o no tiene valor. El número anterior no se recuerda.
- **Cambió el modelo o el escenario:** el valor se queda, marcado como antiguo, hasta que se vuelva a
  simular. Leer un KPI nunca inicia una simulación.
- **Sin historial y sin línea.** Las corridas de versiones distintas de un modelo no son mediciones de
  una misma cosa en el tiempo; comparar escenarios es lo que hace Resultados.
- Escribir una medición en un KPI cuyo `source` es `simulated` se rechaza (motivo `simulated`). Las
  mediciones que tenía antes de cambiar de fuente se conservan y se enumeran como valores pasados; nunca
  dan el estado.

### 5.4 La fecha de un valor simulado: `savedAt`

Una corrida guardada no tiene fecha hoy: `StoredRun` es `id`, `scenarioName`, `result` e `inputs`
**(leído)**, `inputs.scenario.run.start` es el calendario simulado y no cuándo se ejecutó, y un archivo
escribe las corridas ordenadas por su id aleatorio, así que su orden tampoco dice nada **(ejecutado)**.
La regla 2 de § 1 necesita el `savedAt` opcional de #924. Su forma, y cuándo una corrida cuenta como sin
fecha, se definen solo en [el formato del proyecto](PROJECT_FORMAT.md), «Cuándo se guardó una corrida».
`storedRun` lo recibe como argumento; quienes lo llaman (la app, `lila run --save`, `run_simulation` con
`saveRun`) leen el reloj. A las corridas ya guardadas nunca se les pone.

- 1.0.0, 1.0.2 y 2.0.0-alpha.8 abren una corrida que lo tiene, no informan nada y lo vuelven a escribir
  **(ejecutado)**.
- **En pantalla**, la app muestra la fecha de calendario de ese instante donde está quien lee.
- **En archivos y respuestas** (JSON, MCP, el texto de la CLI, cualquier exportación), la fecha es
  `savedAt` exactamente como está guardado, un instante en UTC. El mismo archivo y el mismo `today` dan
  la misma salida en cualquier máquina.
- Cuando la corrida no tiene fecha, el valor dice **«fecha no registrada»** (`null` en JSON), y no se
  adivina nada.

## 6. Estado

### 6.1 La fórmula

El estado compara el valor *v* con `target` *T* y `tolerance` *t*, todos en la unidad del KPI. Hay tres
niveles: **`met`** (cumple), **`near`** (cerca) y **`missed`** (no cumple).

| `direction` | `met` | `near` | `missed` |
| --- | --- | --- | --- |
| `higher` | *v* ≥ *T* | *T* − *t* ≤ *v* < *T* | *v* < *T* − *t* |
| `lower` | *v* ≤ *T* | *T* < *v* ≤ *T* + *t* | *v* > *T* + *t* |
| `target` | *T* − *t* ≤ *v* ≤ *T* + *t* | no es `met`, y *T* − 2*t* ≤ *v* ≤ *T* + 2*t* | en otro caso |

- **`tolerance` es una cantidad en la unidad, no un porcentaje**, así que funciona con una meta de cero
  y con metas negativas, donde un porcentaje no.
- Con `higher` y `lower`, la meta es un límite y la tolerancia es la franja de su lado malo. Con
  `target`, dar en el número exacto es suerte, así que la tolerancia es lo que cuenta como en la meta y
  otra franja igual es cerca.
- **Tolerancia ausente o cero.** Con `higher` y `lower` ambas significan lo mismo: no hay `near`. Con
  `target`, 0 significa que solo el valor exacto es `met` y no hay `near`; ausente significa que no hay
  estado (`no-tolerance`), porque nadie dijo cuánto es lo bastante cerca.
- **Meta, dirección o valor ausentes:** sin estado, con el motivo. Una meta de 0 es una meta.
- **Comparación decimal.** Se usa el *v* almacenado, no el redondeado en pantalla. *v*, *T*, *T* ± *t* y
  *T* ± 2*t* se redondean cada uno a 12 cifras significativas antes de compararse
  (`Number(x.toPrecision(12))`). Sin eso, 0,7 contra una meta de 0,8 y una tolerancia de 0,1 sería
  `missed`, ya que 0,8 − 0,1 es 0,7000000000000001 en binario. Una diferencia *v* − *T* nunca se compara:
  restar números cercanos pierde las cifras que el redondeo necesita.

### 6.2 Ejemplos resueltos

Cada fila se calculó con la fórmula de arriba **(ejecutado)**. «—» es un campo ausente.

| Indicador | `direction` | `target` | `tolerance` | Valor | Estado |
| --- | --- | --- | --- | --- | --- |
| Tiempo de check-in, min | `lower` | 4 | 1 | 3,8 | `met` |
| | `lower` | 4 | 1 | 4 | `met` |
| | `lower` | 4 | 1 | 4,6 | `near` |
| | `lower` | 4 | 1 | 5 | `near` |
| | `lower` | 4 | 1 | 5,1 | `missed` |
| | `lower` | 4 | — | 4,6 | `missed` |
| Quejas | `lower` | 0 | 2 | 0 | `met` |
| | `lower` | 0 | 2 | 2 | `near` |
| Ocupación, % | `higher` | 95 | 5 | 92 | `near` |
| | `higher` | 95 | 5 | 0 | `missed` (un 0 medido) |
| | `higher` | 95 | 5 | — | ninguno: `no-measurement` |
| Proporción de reservas directas | `higher` | 0,8 | 0,1 | 0,7 | `near` |
| Cambio de margen, puntos | `higher` | −5 | 1 | −3 | `met` |
| | `higher` | −5 | 1 | −5,5 | `near` |
| | `higher` | −5 | 1 | −7 | `missed` |
| Temperatura de la habitación, °C | `target` | 21 | 1 | 21,5 | `met` |
| | `target` | 21 | 1 | 19 | `near` |
| | `target` | 21 | 1 | 24 | `missed` |
| | `target` | 21 | 0 | 21,1 | `missed` |
| | `target` | 21 | — | 21 | ninguno: `no-tolerance` |
| Peso de llenado, g | `target` | 10000 | 0,01 | 10000,01 | `met` |
| | `target` | 10000 | 0,01 | 9999,98 | `near` |
| Cualquiera | `higher` | — | 1 | 5 | ninguno: `no-target` |
| | — | 4 | 1 | 5 | ninguno: `no-direction` |

### 6.3 El último valor y la línea

- El **último valor** de una serie es el de mayor `date` que no sea posterior a hoy.
- La **línea** dibuja los valores de una serie, en la unidad del KPI, hasta hoy, situados por fecha y
  unidos en orden. Los conflictos y los valores en otra unidad quedan fuera, y la vista dice cuántos
  son. Muestra la meta, y como máximo los 500 valores más recientes, diciendo cuántos son anteriores. Un
  hueco nunca se dibuja como 0 y no se inventa ningún valor entre dos fechas. Con un solo valor hay un
  punto y ninguna línea.
- **Nunca solo por color.** Un estado lleva siempre su palabra (Met, Near, Missed; Cumple, Cerca, No
  cumple) y una forma propia; «antiguo» y «sin valor» también son palabras. La línea tiene una
  alternativa de texto con el último valor y su fecha, y sus valores están disponibles como tabla.
- El estado es solo el del último valor. La línea no da ninguno a los valores pasados: la meta pudo ser
  otra entonces, y nada lo registra.

### 6.4 Por qué no hay valor o no hay estado

`kpiReadings` (§ 12) da un motivo estable; cada front end lo redacta. Gana el primero que aplica.
Un objeto `kpi` es de solo lectura cuando un campo incumple su validación (§ 3); para el estado y las
lecturas ese campo cuenta como ausente (un `metric` desconocido responde `no-metric`, `target: "4"`
`no-target`), así que nunca se calcula un estado a partir de algo que no es un número. Un `scenario`
roto es la excepción: responde `no-scenario`, para que no se lea el único escenario de un proceso en
lugar del que se quería.

En un lugar, una serie con solo valores posteriores a hoy no cuenta: responde el indicador completo
cuando tiene un valor, marcado como tal. La lectura de un lugar sin valor tiene ese lugar en `place`.

| Motivo | Aplica a | Significado |
| --- | --- | --- |
| `unreadable` | medidos | El archivo de mediciones está excluido (§ 9.1). |
| `no-measurement` | medidos | Ninguna medición hasta hoy. |
| `conflict` | medidos | La última fecha tiene valores que difieren (§ 4.1). |
| `no-metric` | simulados | Falta `metric`. |
| `process-unreadable` | simulados | Ningún proceso ni elemento que se pueda leer tiene este KPI, y un proceso no se pudo leer: puede estar vinculado ahí. |
| `not-linked` | simulados | Ningún proceso ni elemento tiene este KPI. |
| `wrong-level` | simulados | § 5.2, regla 1. |
| `no-scenario`, `scenario-not-chosen` | simulados | § 5.2, regla 2. |
| `no-run` | simulados | § 5.2, regla 5. |
| `not-in-run` | simulados | La corrida no tiene ese elemento, o la métrica no aplica a su clase (§ 5.1). |
| `no-cost` | simulados | El escenario de la corrida no tiene costos, o el elemento no tiene `fixedCost` para `element.fixedCostTotal` (§ 5.1). |
| `not-entered` | simulados | Al escenario le falta lo que la métrica mide (§ 5.1). |
| `no-observation` | simulados | Ningún caso lo observó (§ 5.1). |
| `unit-mismatch` | simulados | `unit` no corresponde a la métrica (§ 5.1). |
| `other-unit` | solo el estado | El último valor está en otra unidad (§ 4.4). |
| `no-target`, `no-direction`, `no-tolerance` | solo el estado | § 6.1. |

## 7. Cuándo un valor es antiguo

**Los valores medidos** son antiguos por edad: cuando los días de `date` a hoy son **más que** estos. Los
días son días de calendario enteros, la diferencia de las dos fechas como medianoches UTC; no entra
ninguna zona horaria ni cambio de hora.

| `frequency` | Días | Ejemplo |
| --- | --- | --- |
| `continuous`, `daily` | 4 | El valor del viernes 18 de diciembre es antiguo el miércoles 23: un fin de semana no lo hace antiguo. |
| `weekly` | 14 | |
| `monthly` | 62 | `2026-10-31` es actual el `2027-01-01` y antiguo el `2027-01-02`: faltó noviembre. |
| `quarterly` | 184 | |
| `yearly` | 731 | |
| `per-event`, `ad-hoc`, ausente | nunca | No hay un siguiente valor que esperar. La fecha se muestra siempre. |

Salvo la primera fila, son dos de los períodos más largos: un valor es antiguo cuando pasó un período
entero sin uno nuevo, no a los pocos días de terminar, mientras se prepara el siguiente.

**Los valores simulados** son antiguos cuando su corrida no es vigente (§ 5.2, regla 4), tengan la edad
que tengan. No tienen frecuencia esperada.

- Antiguo es **una marca junto al estado, no un cuarto nivel**: «Cumple, antiguo (2026-08-31)». El estado
  sigue siendo el de ese valor.
- Todo conteo o resumen de estados **debe** contar aparte los valores antiguos y los KPI sin estado. «12
  cumplen» nunca incluye uno antiguo.

## 8. Excel y CSV

### 8.1 La hoja

Una hoja llamada `kpi-observation`, para exportar e importar por igual; un CSV es la misma tabla. La
fila 1 lleva estas claves, exactamente:

| Columna | Celda | Importación |
| --- | --- | --- |
| `kpi` | El id del KPI. | Obligatoria. Nunca se busca por nombre. |
| `kpi.name` | Su nombre. | Nunca se lee. |
| `process` | El id del proceso, o vacía. | |
| `process.name` | Su nombre. | Nunca se lee. |
| `element` | El id BPMN, o vacía. | Solo con `process`. |
| `element.name` | Su nombre. | Nunca se lee. |
| `date` | **Texto** `YYYY-MM-DD`. | Obligatoria. También una celda de fecha (abajo). |
| `value` | Número. | Obligatoria. Una celda que se muestra como porcentaje, fecha u hora se rechaza (`cell-type`): su número almacenado no es el de la pantalla. Se acepta texto cuando es un número con punto decimal; `4,6` se rechaza, no se adivina. |
| `unit` | Texto. | Vacía o ausente: la del KPI. |
| `source` | `manual` u `observed`. | Vacía o ausente: sin dar (§ 4.1). |
| `origin` | Texto. | Opcional. |

- La hoja más pequeña que se importa tiene `kpi`, `date` y `value`. Las columnas desconocidas se ignoran
  y la importación dice cuáles. Un libro se lee de la hoja llamada `kpi-observation` o, cuando no la
  tiene y solo hay una hoja visible, de esa.
- **Aquí se aceptan celdas de fecha**, a diferencia de las hojas del catálogo (RM-03 § 10): la gente
  lleva sus mediciones en hojas de cálculo con fechas de verdad, y rechazarlas sería rechazar casi todos
  los archivos. Una celda numérica de fecha se convierte en el día de calendario que muestra la hoja,
  según el sistema de fechas del propio libro (1900 o 1904), sin su hora. Un número de serie menor que
  61 en el sistema 1900 se rechaza (`cell-type`): Excel cuenta ahí un día que nunca existió. Un número
  sin formato de fecha en `date` se rechaza: nada dice que sea una fecha.
- **Las filas en blanco son la plantilla.** La exportación añade, por cada KPI que no es simulado, una
  fila con `date` y `value` vacías por cada lugar desde el que está vinculado y que no tiene mediciones,
  y una sin lugar cuando no tiene ni vínculos ni mediciones. La importación se salta una fila cuyas
  `date` y `value` están ambas vacías. Una persona puede rellenar la exportación e importarla de vuelta.

### 8.2 La importación

- Primero planifica y después escribe, como la importación del catálogo: cada fila es `add`, `replace`,
  `unchanged` o rechazada con su fila, columna y motivo. La vista previa muestra cuántas hay de cada una
  y el valor anterior junto al nuevo.
- **Reemplazar es una elección que se hace una vez por importación**, desactivada por defecto. Mientras
  lo está, una fila con otro valor se rechaza con `exists`. Las demás filas aceptadas se escriben igual.
- La exportación escribe una vez las entradas iguales y todas las entradas de un conflicto. Al importar,
  sin *reemplazar*, una fila igual a **cualquier** entrada almacenada de su identidad es `unchanged`;
  entre las filas restantes, dos con la misma identidad se rechazan las dos (`duplicate-row`).
- Con *reemplazar*, una identidad con como máximo un valor almacenado admite una fila, o varias filas
  que son todas iguales a ese valor, que son `unchanged`. Cualquier otro conjunto de varias filas se
  rechaza entero, también sus filas iguales al valor almacenado (`duplicate-row`, o lo que falle en la
  propia fila), y no se escribe nada de esa identidad. Así, dos filas no difieren porque una omita un
  `source`, `origin` o `unit` que la otra da, cuando ambas son iguales al valor almacenado; en una
  identidad nueva, dos filas cualesquiera se rechazan. De este modo *reemplazar* nunca escribe un valor
  que la siguiente importación de la misma hoja desharía.
- Un conflicto se resuelve con una escritura con *reemplazar* que trae **una** fila para su identidad:
  ese valor queda como el único, también cuando es igual a una de las entradas almacenadas. `source` u
  `origin` sin dar se toman entonces de la entrada a la que es igual, si es exactamente una, y si no
  como en una identidad nueva. La vista previa y la respuesta enumeran **todos** los valores que se
  descartan. Sin *reemplazar* no se descarta nada, y una hoja que trae de vuelta todas las entradas
  del conflicto es `unchanged`. Con *reemplazar*, varias filas para la identidad de un conflicto se
  rechazan todas (`duplicate-row`), iguales o no, y no se escribe nada de ese conflicto; la única
  excepción es una hoja que trae cada una de sus entradas distintas exactamente una vez y ninguna otra
  fila para él, que es `unchanged`.
- Dos elementos almacenados que una hoja escribe igual (solo difieren en lo que una celda descarta, como
  los espacios de alrededor) no se pueden distinguir. Una fila igual a un valor almacenado de cualquiera
  de ellos es `unchanged` y no resuelve ningún conflicto, tampoco con *reemplazar*; cualquier otra fila
  para ellos se rechaza (`invalid`).
- «Igual» compara cada celda dada con la que la exportación escribiría para esa entrada, como hace la
  importación del catálogo, y va antes de cualquier otra comprobación. Así que **una exportación sin
  modificar no cambia nada**: tampoco con mediciones en una unidad anterior o sin ella, de un KPI que
  ahora es simulado o cuyo proceso ya no está, ni con texto que una hoja altera por el camino.
- Una importación es un solo comando que se puede deshacer. Aplicada a un documento que cambió desde el
  plan, se vuelve a planificar.
- El CSV usa el escritor CSV del motor, con su regla contra la inyección de fórmulas (#743), deshecha al
  importar.

### 8.3 Otras exportaciones

Las mediciones **no** son parte de `lila catalog export`, que mantiene sus hojas; su hoja `kpi` tiene la
definición, con las tres columnas nuevas (RM-03 § 10). Ningún documento ni exportación existente gana
una sección de KPI como efecto secundario.

## 9. Reglas de lectura y diagnósticos

Abrir nunca rechaza un repositorio por una medición.

### 9.1 Un archivo se carga entero o no se carga

Un archivo con algo inválido queda **excluido, explicado en `problems` y conservado byte a byte**, como
un mapa roto. Cargar la parte válida mostraría un historial con huecos de los que nadie avisa. El texto
es `<detail> Not loaded; kept as is.`, con el primer detalle que aplica:

| Situación | `<detail>` |
| --- | --- |
| No es JSON | El mensaje del analizador. |
| El nombre del archivo no es un id | `the file name is not an object id (^[a-z0-9][a-z0-9-]{0,63}$).` |
| Un `formatVersion` distinto de 1 | `"formatVersion" <n> is not understood by this version.` |
| `type`, `id` o `measurements` ausente o incorrecto | `"<field>" is not valid.` |
| Una entrada incumple § 2.3 | `measurements[<n>]: "<field>" is not valid.`, `<n>` desde 0 |

Mientras está excluido, el KPI dice que sus mediciones no se pueden leer (`unreadable`), nunca que no
tiene, y toda escritura se rechaza: la app no debe sobrescribir un archivo que alguien tiene que
arreglar.

Una versión posterior que añada un campo opcional no necesita un `formatVersion` nuevo; una que cambie
lo que significa un campo, sí.

### 9.2 Avisos

En `catalogWarnings` de `lila validate` y `validate_bpmn` y en el tablero de KPI de la app. El
archivo se carga y la entrada se conserva. Ambos textos son normativos:

| Código | Inglés | Español |
| --- | --- | --- |
| `W-MEDICION-SIN-KPI` | `<file>: no KPI <id> in the catalog; its <n> measurements are kept as they are.` | `<file>: no hay ningún KPI <id> en el catálogo; sus <n> mediciones se conservan tal cual.` |
| `W-MEDICION-DUPLICADA` | `<file>: <n> equal entries for <date>; they count once.` | `<file>: <n> entradas iguales para <date>; cuentan una vez.` |
| `W-MEDICION-CONFLICTO` | `<file>: <n> different values for <date>; none is used until one is chosen.` | `<file>: <n> valores distintos para <date>; no se usa ninguno hasta que se elija uno.` |
| `W-MEDICION-AMBITO` | `<file>: <n> measurements are of <place>, which is not in the repository; they are kept as they are.` | `<file>: <n> mediciones son de <place>, que no está en el repositorio; se conservan tal cual.` |
| `W-KPI-METRICA`, unidad | `kpi/<id>: the unit "<unit>" does not fit the metric <metric>; it has no value.` | `kpi/<id>: la unidad "<unit>" no corresponde a la métrica <metric>; no tiene valor.` |
| `W-KPI-METRICA`, nivel | `kpi/<id>: the metric <metric> does not apply to <place>, where it is linked.` | `kpi/<id>: la métrica <metric> no aplica a <place>, donde está vinculado.` |

`W-MEDICION-AMBITO` es un aviso por archivo y lugar. Una moneda nunca da un aviso: depende de la corrida.

### 9.3 Escrituras rechazadas

Código del motor `LILA-MEASUREMENT`, mostrado como **`E-MEDICION`**, con un `reason` estable:

| Motivo | Cuándo |
| --- | --- |
| `no-kpi` | El KPI no existe. |
| `read-only` | El objeto KPI es de solo lectura (RM-03 § 2.6). |
| `unreadable` | Su archivo de mediciones está excluido (§ 9.1). |
| `simulated` | El `source` del KPI es `simulated`. |
| `invalid`, `cell-type` | Un campo incumple § 2.3; una celda es de una clase que su columna no admite. |
| `no-source` | Ni la escritura ni el KPI dicen `manual` u `observed`. |
| `no-process` | `process` no nombra ningún proceso del repositorio. |
| `unit-mismatch` | § 4.4. |
| `exists` | § 4.1. |
| `duplicate-row` | § 8.2. |
| `not-found` | Un borrado nombra una medición que no existe. |
| `limit` | § 13. |

Borrar mediciones y reetiquetar solo necesitan un archivo legible: funcionan también con un KPI
simulado, de solo lectura o ausente, ya que así se limpian sus valores pasados.

## 10. Ids válidos, ciclos y referencias a lo que no existe

### 10.1 Ids

- Este contrato **no introduce ningún id nuevo**. El archivo se identifica con un id de KPI (RM-01
  § 2.3) y una medición guarda un id de proceso (RM-01 § 3.2) y un id de elemento BPMN.
- **Miembros de `Object.prototype`** (#762). La gramática del KPI excluye `__proto__`, `toString`,
  `hasOwnProperty` y `valueOf` y **admite `constructor`**: `records/kpi-observation/constructor.json` es
  un archivo válido, y 2.0.0-alpha.8 lo conserva byte a byte **(ejecutado)**. Un id de elemento BPMN
  puede ser cualquiera de ellos.
- Las implementaciones **no deben** buscar un KPI, un proceso, un elemento, un nombre de escenario, una
  fecha, una métrica ni una unidad en un objeto plano. Usa `Map` y `Set`, y `Object.hasOwn` para leer
  `elements[id]` de una corrida. La clave de identidad une sus partes sin ambigüedad
  (`JSON.stringify([kpi, process, element, date])`), nunca con un separador que un id pueda contener. La
  aceptación incluye un KPI, un proceso y un elemento llamados `constructor`.

### 10.2 Ciclos

Ninguno es posible: una medición apunta a un KPI y a un lugar, y nada apunta a una medición.

### 10.3 Referencias (#761)

| Referencia | Al leer, a algo que falta | Añadida por una escritura |
| --- | --- | --- |
| El `id` del archivo → un KPI | Se acepta, se conserva y se enumera aparte como mediciones sin KPI. `W-MEDICION-SIN-KPI` | Se rechaza: `no-kpi` |
| `process` | Se acepta, se conserva y se muestra con el id marcado como no resuelto. `W-MEDICION-AMBITO` | Se rechaza: `no-process` |
| `element` | Lo mismo | **Se acepta**, con el aviso: comprobarlo necesita el modelo analizado, y el diagrama puede llegar después |
| `kpi.scenario` | Se acepta; sin valor, `no-scenario` | Se acepta: el mismo KPI puede estar vinculado desde procesos que aún no lo tienen |

Las mediciones no son usos en el índice de usos de RM-01 § 4.

### 10.4 Borrado seguro

- **Borrar un KPI que tiene mediciones se rechaza**, `LILA-CATALOG` con el motivo `has-measurements` y su
  número, salvo que quien llama pase `deleteMeasurements`. Entonces el objeto y su archivo se van en un
  solo comando que se puede deshacer. En la app, la confirmación dice cuántas son y es esa opción. Un
  archivo excluido nunca se borra, así que con uno el borrado se rechaza (`unreadable`), también cuando
  el documento tiene mediciones de ese KPI, como puede pasar con una copia de recuperación (#1191). La
  app de escritorio vuelve a mirar el archivo en cada borrado. Un archivo sin mediciones (`[]`) se va con su KPI y no impide nada.
- La regla de RM-01 § 3.4 sobre los vínculos va primero y no cambia (`E-OBJETO-EN-USO`). `replaceWith` y
  `removeReferences` reescriben el BPMN y **nunca pasan mediciones** al sustituto: medían otro indicador.
- **Borrar un proceso o un elemento conserva sus mediciones**, que se muestran entonces como no
  resueltas. Son hechos del pasado, no vínculos, así que no son lo que RM-01 § 3.4 entiende por
  referencias que quedan atrás. La confirmación de borrar un proceso dice cuántas se conservan y dónde
  borrarlas. Borrar un elemento en el lienzo no pregunta nada. En ambos casos siguen en la lista, como no
  resueltas, en el tablero de KPI y en el detalle del KPI, donde el usuario puede borrarlas. Las corridas
  de un proceso borrado se van con él, como hoy, y con ellas sus valores simulados.
- Renombrar algo no escribe ningún archivo de mediciones: nada aquí guarda un nombre.
- **Importar un proceso o un KPI desde otro repositorio** no trae mediciones, ya que pertenecen al lugar
  donde se tomaron; la importación lo dice. La hoja de § 8 las mueve.

## 11. Compatibilidad al abrir

### 11.1 Qué hace cada versión

| Contenedor | 1.0.x | 2.0.0-alpha.8 |
| --- | --- | --- |
| `.lila` de versión 3 | Lo rechaza, `LILA-MANIFEST`, «declares version 3» **(ejecutado)**. Nunca escribe. | Lo abre. El `kpi` es un objeto de solo lectura de un tipo desconocido; los archivos de mediciones se conservan en silencio, sin `problems` **(ejecutado)**. Guarda ambos byte a byte, y dos guardados son idénticos **(ejecutado)**. |
| Carpeta de versión 3 | La rechaza, `E-MANIFEST` **(ejecutado)**. | La abre sin `problems`; un guardado no toca el archivo de mediciones **(ejecutado)**. |
| `.lila` de versión 1 con un `records/` añadido a mano | Lo abre e informa la entrada; 1.0.0 no la vuelve a escribir, 1.0.2 la conserva **(ejecutado)**. | Lo abre como versión 3 **(ejecutado)** y guarda versión 3. |

- 2.0.0-alpha.8 se niega a editar o borrar un `kpi`, con o sin `removeReferences` **(ejecutado)**. Puede
  borrar un proceso que nombran unas mediciones; se muestran como no resueltas en la primera versión que
  las lea.
- La regla de RM-04 § 9.1 (las entradas conservadas sobreviven a todas las rutas de guardado) cubre hoy
  estos archivos. Cuando una versión los lee, son parte del documento, como los mapas, y viajan con él.

### 11.2 Versión

**La versión del repositorio se queda en la 3.** RM-01 § 1.4 solo toma una nueva cuando un lector más
antiguo corrompería un archivo al editar a su alrededor, y 2.0.0-alpha.8 no lo hace. **Un archivo de
mediciones obliga a la versión 3**, como hoy toda entrada bajo `records/`; `formatVersionOf` debe
responder 3 para un documento que tenga uno, y el primero hace la pregunta que hace el primer objeto de
catálogo.

Un archivo `kpi` escrito a mano antes de este contrato puede tener `tolerance`, `metric` o `scenario`
con otro significado. Aplica RM-03 § 2.5: nada se migra al abrir, y un valor que incumple § 3 deja el
objeto en solo lectura.

## 12. Superficie del motor (boceto)

Un boceto: nombres y formas para que los issues redacten su aceptación, no código que exista. Funciones
puras en `packages/engine/src/project/`, sin `node:*` y sin reloj; `core/` no cambia.

```ts
interface Measurement { readonly process?: string; readonly element?: string; readonly date: string;
  readonly value: number; readonly unit?: string; readonly source: 'manual' | 'observed';
  readonly origin?: string; readonly [field: string]: unknown }
interface MeasurementFile { readonly formatVersion: 1; readonly type: 'kpi-observation';
  readonly id: string; readonly measurements: readonly Measurement[]; readonly [field: string]: unknown }
interface ProjectDocument { /* como hoy, más */ readonly measurements?: readonly MeasurementFile[] }

// La corrida: lastSavedRun de project/runs.ts (#924), llamada como dice § 5.2.

type KpiStatus = 'met' | 'near' | 'missed';
function kpiStatus(kpi: CatalogObject, value: number): { status: KpiStatus } | { reason: string }; // § 6.1
interface KpiReading {
  readonly kpi: string;
  readonly place: { readonly process: string; readonly element?: string } | null; // null: indicador completo
  // Solo con `process`: el lugar vinculado o medido de ese proceso por el que responde la lectura, para
  // que una recaída en el indicador completo (`place: null`) siga diciendo para qué elemento se muestra.
  // Sin valor, `place` también es ese lugar.
  readonly at?: { readonly process: string; readonly element?: string };
  // date — medido: la fecha de calendario. Simulado: `savedAt` como está guardado (un instante), o null
  // sin fecha; solo una pantalla lo convierte en fecha local.
  readonly value: { readonly value: number; readonly unit?: string; readonly date: string | null;
    readonly source: 'manual' | 'observed' | 'simulated'; readonly origin?: string;
    readonly run?: { readonly id: string; readonly scenario: string } } | null;
  readonly status: KpiStatus | null;
  readonly reason?: string;                                   // § 6.4
  readonly old: 'age' | 'model-changed' | 'scenario-changed' | null;
}
// Asíncrona: analiza el `inputs.xml` de las corridas que muestra (§ 5.1).
function kpiReadings(document, index: UsageIndex, options: { today: string; process?: string; kpi?: string }): Promise<KpiReading[]>;
function kpiSeries(document, request: { kpi: string; process?: string; element?: string; today: string }):
  { points: Measurement[]; older: number; otherUnit: number; conflicts: string[]; future: Measurement[];
    reason?: 'unreadable';   // el archivo está excluido: listas vacías no significan que no haya valores
    // cada entrada distinta, de la más antigua a la más nueva, con por qué no está en la línea
    entries: { measurement: Measurement; leftOut?: 'conflict' | 'other-unit' | 'future' }[] };
// La serie que muestra un lugar de un proceso (§ 4.5): la suya, o la del indicador completo (null).
function kpiSeriesPlace(document, request: { kpi: string; process: string; element?: string; today: string }): KpiPlace | null;

// Escrituras: una operación cada una, todo o nada. No reciben el índice de usos: `processIds(model.xml)`,
// que existe y es síncrona, basta para quitar un `bpmn:process` de `element` (§ 2.3).
function recordMeasurements(document, kpi: string, rows: readonly MeasurementInput[], options?: { replace?: boolean }): MeasurementResult;
function deleteMeasurements(document, kpi: string, keys: readonly MeasurementKey[] | 'all'): MeasurementResult;
function relabelMeasurements(document, kpi: string, from: string | null, to: string | null): MeasurementResult;

// Asíncrona: `element.name` se lee de los modelos analizados.
function measurementTable(document, index: UsageIndex): Promise<{ type: 'kpi-observation'; columns: string[]; rows: CellValue[][] }>; // § 8.1
// Recibe todas las hojas del archivo: cuál se lee es parte del plan (§ 8.1).
function planMeasurementImport(document, sheets: readonly ReadSheet[], options?: { replace?: boolean }): MeasurementPlan;   // § 8.2
function applyMeasurementImport(document, plan: MeasurementPlan): MeasurementResult & { plan: MeasurementPlan };
```

`kpiReadings` devuelve, en el orden de § 4.5 y por nombre de KPI y luego id, las lecturas de un proceso y
sus elementos cuando se da `process` (la ficha del proceso), o las de todos los KPI.

**CLI y MCP.** La CLI toma el slug en `--process`, como en todas partes. Los nombres definitivos son de
los issues:

| CLI | MCP | |
| --- | --- | --- |
| `lila kpi status <file> [--process slug] [--today date] [--json]` | `get_kpi_status` | `kpiReadings` |
| `lila kpi measurements <file> <kpi>` | `list_kpi_measurements` | Las mediciones de un KPI, de la más reciente a la más antigua; MCP devuelve 200 como máximo salvo que se pidan más, y dice cuántas hay |
| `lila kpi measure <file> <kpi> --date --value …` | `record_kpi_measurements` | Un valor, o una lista en MCP; `replace`, `dryRun` |
| `lila kpi unmeasure <file> <kpi> --date …` | `delete_kpi_measurements` | Por identidad; `dryRun` |
| `lila kpi export`, `lila kpi import` | `export_kpi_sheet`, `import_kpi_sheet` | § 8 |

- Una respuesta lleva siempre `source`, `date`, `unit`, `old` y `reason`; un valor ausente es `null`,
  nunca 0 y nunca omitido. También dice el `today` que usó.
- Lo que devuelven las herramientas MCP llega al proveedor del modelo del agente. Eso incluye `origin`,
  una razón más para no poner nombres en él.

## 13. Límites

- **Límites de escritura: 5.000 mediciones por KPI y 20.000 por repositorio** (`limit`). 5.000 son 13
  años de valores diarios. 20.000 son unos 2,6 millones de caracteres (§ 2.1), la mitad de lo que cabe
  en el espejo de `localStorage` del navegador (unos 5 MB); más allá, el espejo deja de funcionar y una
  recarga pierde la sesión.
- **Un archivo por encima de los límites se abre, se guarda y se puede reducir.** Los límites solo
  impiden añadir.
- Presupuestos con 20.000 mediciones en 100 KPI, en el hardware de referencia A de RM-01 § 9.2 (metas por
  medir, no resultados): 50 ms más al abrir; `kpiReadings` del repositorio en 100 ms con el índice de
  usos construido, y en 1 s cuando 50 de los KPI son simulados en 50 procesos de `synthetic-org-l-1`
  con una corrida guardada cada uno, incluido el análisis de sus modelos (medido con `npm run bench:kpi`:
  142 ms, y 546 ms con 200 procesos, en un Apple M4 Pro con carga, no el hardware de referencia); la vista previa de una importación de 5.000 filas en 1 s; el detalle de un KPI con su
  línea en 100 ms.

## 14. Salidas idénticas byte a byte

Esto **debe** quedar idéntico, byte a byte:

- Los archivos y carpetas de versión 1, 2 y 3 sin mediciones, tras abrir y guardar.
- Los archivos y carpetas de versión 3 **con** archivos de mediciones, tras cualquier operación que no
  cambie uno: toda otra escritura de catálogo, mapa, proceso y escenario, en la app, la CLI y el servidor
  MCP.
- `lila run`, `run_simulation`, `compare` y toda exportación de resultados: nada de este contrato llega a
  `core/` del motor, y el `RunResult` del motor no cambia. Un KPI nunca cambia un escenario ni su
  revisión.
- El documento del proceso (Word, HTML), las exportaciones RACI y de riesgos, y las hojas del catálogo de
  todo tipo que no sea `kpi`.
- Las corridas ya guardadas. Las nuevas ganan `savedAt` por #924, no por este contrato.

## 15. Fuera de alcance

- Objetivos estratégicos, iniciativas, cuadros de mando y madurez.
- Una API de ingesta, conectores, importaciones programadas o cualquier lectura de un sistema externo.
- Cualquier agregación: sumas, promedios o pesos sobre fechas, lugares o KPI; metas que cambian con el
  tiempo; conversión entre unidades de valores medidos.
- Umbrales libres por KPI, más de tres niveles y colores elegidos por el usuario.
- Varios valores al día, horas del día y períodos con su propia fecha de inicio.
- Métricas simuladas de pools de recursos, flujos y resultados finales, intervalos de confianza en un KPI
  y un historial de valores simulados.
- Un historial de correcciones, la aprobación de valores o un autor.
- Alertas y avisos, pronósticos y análisis de tendencia.
- Los registros de calidad (épica #919) y su interruptor; los demás nombres bajo `records/`.
- Varios usuarios, cuentas, permisos, un servidor, un portal, comentarios y un flujo de liberación: fuera
  de todo el plan. Nada de aquí los impide.

## 16. Evidencia de ADONIS

Páginas del manual de usuario de ADONIS 19.1 abiertas el 2026-12-22 (HTTP 200) y revisadas en busca de
indicadores. Nada se observó en un ADONIS en funcionamiento.

| Capacidad | ADONIS 19.1 | Fuente | Lila |
| --- | --- | --- | --- |
| Los KPI de un proceso | Un widget lista los «Performance Indicators contained in the Business Process Diagram» con «State», «Current value», «Target value», «Unit» y «Periodicity». **Documentado.** | [igh-000000](https://docs.boc-group.com/adonis/en/docs/19.1/user_manual/igh-000000/) | Lo mismo en la ficha del proceso, más fuente, fecha y «antiguo». |
| Cómo se calcula el estado | **No está en las páginas abiertas.** | — | Una fórmula explícita (§ 6). Propio de Lila, no paridad. |
| Historial de valores, su fuente y fecha, antigüedad | **No está en las páginas abiertas.** | — | Propio de Lila (§ 4, § 7). |
| Un KPI alimentado por una simulación | **No está en las páginas abiertas.** | — | Propio de Lila (§ 5). |
| Vistas generales de indicadores | El tema de búsqueda «KPIs & Initiatives» abarca «Initiatives», «Performance Indicator Overviews» y «Performance Indicators». **Documentado** solo como nombres. | [searc-000000](https://docs.boc-group.com/adonis/en/docs/19.1/user_manual/searc-000000/) | Una lista de KPI. Las iniciativas y las vistas generales como modelos quedan fuera (§ 15). |
| Importar valores | Los objetos y sus atributos se pueden importar o actualizar desde Excel (RM-03 § 13). Que se use para valores de indicadores es **inferido**. | [impexpobj-00000](https://docs.boc-group.com/adonis/en/docs/19.1/user_manual/impexpobj-00000/) | Una hoja de mediciones con fecha (§ 8). |

## 17. Promesas que el código actual no puede cumplir

Ningún canal IPC, almacén IndexedDB ni dependencia nuevos. Lo que no existe:

| Hace falta | Hoy | Tamaño |
| --- | --- | --- |
| `kpi` como tipo conocido, con formularios, tabla y selectores | Un tipo desconocido y de solo lectura (`CATALOG_TYPES`, `packages/engine/src/project/catalog.ts`) | M; va primero |
| Los archivos de mediciones como parte del documento | Entradas conservadas. Los mapas muestran cada sitio que hay que tocar: `lila.ts`, `projectIO.ts`, `document.ts`, `upgrade.ts`, `projectWatcher.ts`, la marca de cambios sin guardar y el deshacer de la app | M |
| Un archivo con una medición por línea | Todo escritor usa JSON con dos espacios | S |
| El sistema de fechas y las celdas de porcentaje de un libro | `readWorkbook` enumera las celdas de fecha y no dice si el libro cuenta desde 1904, ni qué celdas se muestran como porcentaje | S |
| Tipos de elemento para § 5.1 | `kpiReadings` analiza el `inputs.xml` de cada corrida elegida con `parseBpmn`; hoy nada lo hace para un KPI | S |

## 18. Decisiones del dueño pendientes

El contrato está escrito con cada opción recomendada por defecto, así que nada bloquea.

1. **La tolerancia es una cantidad en la unidad del KPI, no un porcentaje.** Recomendado y escrito. Un
   porcentaje es habitual en los tableros y no significa nada cuando la meta es 0.
2. **Con `direction: target`, «cerca» llega al doble de la tolerancia.** Recomendado y escrito. La
   alternativa, una tolerancia donde solo cumple el número exacto, casi nunca se cumpliría.
3. **Cuándo un valor pasa a ser antiguo** (§ 7). Recomendado y escrito: tras un período entero sin uno
   nuevo. La alternativa es marcarlo en cuanto termina el período, lo que marca casi todos los valores
   mensuales cada mes.
4. **Borrar un proceso conserva sus mediciones** (§ 10.4). Recomendado y escrito. La alternativa las borra
   con él, como sus corridas.

Ya decidido: las mediciones no están detrás del interruptor de los registros de calidad (§ 2.6), y el
responsable de un KPI es un rol.

## 19. Cortes de entrega sugeridos (no normativo)

| # | Corte | Toca |
| --- | --- | --- |
| 1 | El tipo `kpi` en el motor, con § 3; su CLI, MCP y columnas de hoja | Motor, `packages/mcp` |
| 2 | Los archivos de mediciones en el documento: lectura, escritura, diagnósticos, borrado seguro | Motor, vigilante de escritorio |
| 3 | Hecho por #924: `savedAt` y `lastSavedRun`, usados por Resultados | — |
| 4 | `kpiStatus`, `kpiReadings`, `kpiSeries` | Motor |
| 5 | La hoja: tabla, plan y aplicación | Motor |
| 6 | `lila kpi` y las herramientas MCP | Motor, `packages/mcp` |
| 7 | El formulario de KPI y el selector de `lila:kpiRef` | `CatalogPanel.tsx`, `PropertiesPanel.tsx`, `strings.*` |
| 8 | Las mediciones de un KPI: formulario, lista, línea, vista previa de importación | Vista nueva, `strings.*`, `app.css` |
| 9 | La lista de KPI, y los KPI en la ficha del proceso (sesión 10) | Vista nueva, `strings.*`, `app.css` |

Los cortes 1–6 no necesitan trabajo web. El 2, el 4 y el 5 dependen del 1; del 7 al 9 editan los catálogos de
textos y van uno tras otro.
