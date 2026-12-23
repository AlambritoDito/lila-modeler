# Objetos del catálogo desde Excel o CSV

> Leer en: [English](../CATALOG_SHEETS.md)

Un catálogo que se lleva en una hoja de cálculo (roles, unidades, sistemas, documentos, puestos,
personas, escalas de riesgo, riesgos, controles, KPI, productos, entidades de datos) se puede
importar de una vez en lugar de escribirlo objeto por objeto. El archivo tiene el formato de la
exportación del catálogo ([CATALOG_TYPES.md](CATALOG_TYPES.md) § 10), así que el recorrido habitual
es: exportar, editar en Excel, LibreOffice, Numbers o Google Sheets, importar.

El diálogo Tablas exporta solo las columnas que muestra, y muestra las columnas de id (`id` y los
ids `*Ref`) solo con **Ajustes → Avanzado** activado. Una exportación hecha con Avanzado desactivado
no tiene columna `id`, así que sus filas no se pueden emparejar con el catálogo: la importación lo
dice para cada hoja así y no aplica nada de ella. Activa Ajustes → Avanzado, vuelve a exportar la
tabla e importa ese archivo.

1. La importación primero arma un **plan** y no cambia nada: para cada fila, si crea un objeto,
   actualiza algunos de sus campos (cuáles) o no hace nada; las filas que rechaza, cada una con su
   hoja, fila, columna y motivo; las columnas y hojas que ignoró; y las celdas compañeras que
   editaste, que no lee.
2. **Aplicar** realiza las filas aceptadas como **un solo** cambio, que se deshace con un solo
   deshacer. Las filas que el plan rechazó no se aplican; las demás sí.

Desde la terminal: `lila catalog export|import` ([CLI.md](CLI.md#catalog-exportimport-y-process-elements-823)); para agentes: las tools MCP `export_catalog_sheet` e `import_catalog_sheet` ([MCP.md](MCP.md#el-catálogo)).

## Formato

- Un libro tiene una hoja por tipo, con el nombre exacto del tipo: `role`, `unit`, `system`, `document`, `position`, `person`, `risk-scale`, `risk`, `control`, `kpi`, `product`, `data-entity`. Cualquier otra hoja (`Notes`, `Summary`, un tipo que esta versión no conoce) y las hojas ocultas se ignoran y se listan. Una hoja cuyo nombre es un tipo renombrado por
  la hoja de cálculo (`role (2)`) o una segunda hoja del mismo tipo se rechaza: renómbrala al tipo
  que contiene.
- Un CSV es una sola tabla: al importarlo dices qué tipo contiene.
- La fila 1 lleva las claves de columna tal como las escribe la exportación (`id`, `name`,
  `description`, `revision`, las columnas del tipo, `attributes`), en cualquier orden. Una columna
  que el tipo no tiene se ignora y se lista. Una hoja sin columna `id` o `name` se rechaza.
- Las filas vacías se saltan. Una fila que falta en la hoja **no** se borra: una importación nunca
  borra.

Las columnas de cada tipo, en el orden de la exportación ([CATALOG_TYPES.md](../CATALOG_TYPES.md) § 10):

| Hoja | Columnas entre `revision` y `attributes` |
| --- | --- |
| `role` | `unitRef`, `unitRef.name`, `poolLinks` |
| `unit` | `parentRef`, `parentRef.name`, `external` |
| `system` | `ownerRef`, `ownerRef.name`, `url`, `dependsOnRefs`, `dependsOnRefs.name` |
| `document` | `ownerRef`, `ownerRef.name`, `url`, `attachment.name`, `attachment.size` |
| `position` | `unitRef`, `unitRef.name`, `roleRefs`, `roleRefs.name`, `head` |
| `person` | `positionRefs`, `positionRefs.name` |
| `risk-scale` | `likelihoodLevels`, `impactLevels`, `bands` |
| `risk` | `ownerRef`, `ownerRef.name`, `controlRefs`, `controlRefs.name`, `scaleRef`, `scaleRef.name`, `inherentLikelihood`, `inherentImpact`, `residualLikelihood`, `residualImpact`, `assessedOn` |
| `control` | `ownerRef`, `ownerRef.name`, `kind`, `method`, `frequency`, `key`, `evidenceRefs`, `evidenceRefs.name` |
| `kpi` | `ownerRef`, `ownerRef.name`, `unit`, `target`, `tolerance`, `direction`, `frequency`, `source`, `metric`, `scenario` |
| `product` | `ownerRef`, `ownerRef.name`, `componentRefs`, `componentRefs.name` |
| `data-entity` | `ownerRef`, `ownerRef.name`, `dataFields`, `relatesTo`, `relatesTo.name` |

Las hojas `risk`, `control` y `risk-scale` del libro del registro de riesgos tienen las mismas
columnas y se importan igual; su hoja de resumen se ignora.

**Las personas son datos personales.** La hoja `person` lleva nombres y los puestos que ocupan, y
viaja con cada copia del archivo ([CATALOG_TYPES.md](../CATALOG_TYPES.md) § 4.3).

## Celdas

- **Listas de ids** (`roleRefs`, `positionRefs`, `controlRefs`, `evidenceRefs`, `dependsOnRefs`, `componentRefs`): los ids separados
  por `; `, o el texto JSON de la lista (una celda que empieza por `[`). Un id repetido se rechaza
  (`duplicate-reference`).
  Un `dependsOnRefs` que no es una lista de textos ([MAP_KINDS.md](MAP_KINDS.md) § 5) se exporta como
  su texto JSON (`"x"`, comillas incluidas, o `["a",3]`): ese mismo texto de vuelta no cambia nada y
  cualquier otro se lee como una lista de ids. Un sistema añadido a su propia lista se rechaza
  (`self-reference`). Una hoja sin la columna no cambia ningún `dependsOnRefs`.
- **`dataFields`**: una línea por campo, `nombre: descripción`, en la única celda (Alt+Enter en una hoja de cálculo y en la
  tabla de la aplicación). Una línea se corta en sus primeros dos puntos seguidos de un espacio o del final, las dos partes
  se recortan y las líneas vacías se descartan. Una celda que empieza por `[` se lee como JSON, una lista de
  `{ "name", "description" }`; la exportación la escribe así cuando las líneas no devolverían el valor guardado (un nombre
  como `Address: street`, un espacio inicial, un miembro que esta versión no conoce), así que una exportación sin tocar no
  cambia nada. Un primer nombre como `[VIP] flag` se rechaza (`invalid`): escribe la lista como JSON o pon antes otra
  entrada. Un número es su texto; una celda con formato de fecha se rechaza (`cell-type`); una celda vacía quita la lista.
  Un campo guardado con el mismo nombre y descripción conserva sus otros miembros
  ([PRODUCTS_AND_DATA.md](PRODUCTS_AND_DATA.md) §§ 3.4, 4).
- **`relatesTo`**: una línea por relación, `id: etiqueta`, o solo el id, con las reglas de `dataFields`
  (`{ "ref", "label" }` en JSON). `relatesTo.name` tiene un nombre por cada una de sus líneas, en orden, sin las etiquetas.
  El mismo id con otra etiqueta es otra relación; el mismo id y etiqueta dos veces se rechaza (`duplicate-reference`).
- **`head`, `key`, `external`**: `TRUE`, `true` o `1`; vacía, `FALSE`, `false` o `0` significan que no.
  Un `external` que otra herramienta guardó como algo que no es verdadero ni falso se exporta como
  su texto JSON (`"yes"`, comillas incluidas): ese mismo texto de vuelta no cambia nada, un valor de
  la lista anterior lo sustituye y cualquier otro texto se rechaza (`cell-type`). Una hoja sin la
  columna no cambia ningún `external`.
- **`kind`, `method`, `frequency`**: el token (`detective`), no una etiqueta traducida.
- **Niveles** (`inherentLikelihood`…): un número. **`assessedOn`**: el texto `AAAA-MM-DD`, nunca una
  fecha de la hoja de cálculo.
- **`poolLinks`, `likelihoodLevels`, `impactLevels`, `bands`**: el texto JSON de la lista. Un vínculo
  nuevo de un rol con un grupo de recursos debe nombrar un proceso del repositorio.

## Evaluaciones y escalas

Las celdas de evaluación de una fila `risk` se comprueban juntas, contra el catálogo tal como lo
deja toda la importación: cada par está completo, los valores necesitan un `scaleRef` que nombre una
escala y caben en sus niveles. Una escala no cambia su número de niveles mientras un riesgo que la
usa conserve un valor **guardado** mayor; una importación que baja o mueve esos valores en el mismo
archivo sí puede reducirla. Un valor nuevo por encima del nuevo número de niveles se rechaza en su
propia fila y no retiene la escala. Las escalas de un mismo archivo que se pasan
riesgos en círculo pueden rechazarse donde dos importaciones no lo harían. Una importación nunca crea la escala por
defecto.

Una banda o un vínculo de recursos nuevo se escribe como `{ name, from }` o `{ process, pool }`:
cualquier otro miembro de su JSON se omite sin aviso. Uno ya guardado conserva sus miembros.

## Reglas

- **Las filas se emparejan por `id`, nunca por nombre.** Un `id` vacío crea un objeto con un id
  generado. Un `id` que el repositorio no tiene se rechaza (`unknown-id`), salvo que importes con
  **crear con los ids dados**: entonces una fila cuyo id es un id de objeto válido, que no usa ningún
  objeto de ningún tipo (ni un archivo del catálogo que no se pudo leer), crea el objeto con ese id.
  Un id que pertenece a un objeto de otro tipo se rechaza, y también el mismo id en dos filas del
  archivo (la segunda).
- **Una exportación sin modificar no cambia nada.** Cada celda se compara con lo que la exportación
  escribe para el valor guardado; una celda igual deja el campo como está, y una fila con todas sus
  celdas iguales no escribe nada: mismo archivo, misma revisión. Solo se escribe un campo que
  cambiaste.
- **`revision`** es la revisión con la que se exportó la fila. Una fila que cambia algo se rechaza
  si el objeto cambió desde entonces (`revision`); nunca se mezcla.
- **Una celda vacía** quita el campo (nunca lo deja como texto vacío); `name` no puede estar vacío.
- Los números y `TRUE`/`FALSE` en columnas de texto pasan a ser su texto (`7`, `0.5`, `TRUE`). Una
  celda con formato de fecha en la hoja de cálculo se rechaza (`cell-type`): escríbela como texto.
- `attributes` es texto JSON, una lista de pares `{ "name", "value" }`.
- **Las referencias se comprueban al final.** Una referencia que añades (sola o en una lista) debe nombrar un objeto del tipo correcto una vez aplicada toda la importación, así que
  una fila puede apuntar a un objeto que crea otra fila. Si no, la fila se rechaza (`no-reference`),
  y también las filas que apuntaban a la rechazada. Un `parentRef` nuevo que cerraría un ciclo de
  unidades se rechaza (`parent-cycle`), y también un `componentRefs` con un id nuevo que haría que un producto se contuviera a sí mismo, directamente o a través de otros (`component-cycle`). Una referencia que no cambiaste nunca se vuelve a comprobar. Una hoja
  en la que miles de filas deshacen el padre, o los componentes, unas de otras no se comprueba hasta el final: las filas
  que quedan se rechazan (`invalid`) y la importación no aplica nada; importa las unidades, o los productos, en hojas
  más pequeñas.
- **Los objetos de solo lectura** (con un campo que esta versión no puede leer) se exportan como
  los demás; una fila que cambiaría uno se rechaza (`read-only`). En una columna compañera, una
  entrada de su lista que no se puede escribir como texto (como `{"toString": 1}`) es su JSON entre
  corchetes.
- **Las columnas compañeras** (`unitRef.name`, `roleRefs.name`…) y **las de adjunto**
  (`attachment.name`, `attachment.size`) nunca se leen: si las editas, el plan lo dice e ignora la
  edición. Una importación nunca añade, cambia ni quita un adjunto.
- Una fórmula sin valor guardado se rechaza (`cell-type`): abre el archivo y guárdalo de nuevo.
- Los finales de línea no cuentan como cambio: un texto que solo difiere en `\r\n` frente a `\n`
  queda sin cambios.
- Crear el primer objeto del catálogo de un proyecto de versión 1 o 2 lo convierte en un repositorio
  de versión 3, que 1.0.x no puede abrir; el plan lo dice antes de aplicar.

## Edición en la tabla

La tabla del catálogo usa las mismas reglas de celda: las celdas se emparejan por `id`, una celda
sin cambios no escribe nada, una celda vacía quita el campo y las referencias añadidas se comprueban
al final. Una referencia se elige por nombre, una lista de ids de una lista de nombres, un `kind`,
`method` o `frequency` por sus etiquetas traducidas, y `head`, `key` o `external` con una casilla; `dataFields` y `relatesTo` se escriben en varias líneas. En `id`,
`revision`, las columnas compañeras de una exportación, las de adjunto y `attributes` no se escribe.
Dos grupos que una hoja sí admite son de solo lectura en la tabla y se fijan en el panel del
catálogo: la evaluación de un riesgo (`scaleRef`, los cuatro niveles y `assessedOn`: una sola celda
escrita no puede ser una evaluación completa) y las listas JSON (`poolLinks`, `likelihoodLevels`,
`impactLevels`, `bands`). A diferencia de una importación, una edición en la tabla es todo o nada:
si se rechaza alguna celda, no se aplica nada y se nombra cada celda rechazada.

## CSV y el `'` inicial

La exportación CSV pone un `'` antes de un texto que empieza por `=`, `+`, `-`, `@`, un tabulador o
un retorno de carro, para que la hoja de cálculo no lo ejecute como fórmula. Un texto que ya tiene
apóstrofos propios antes de uno de esos caracteres recibe uno más: `'=1` se escribe `''=1`. Al
importar, una celda CSV que empieza por uno o más `'` seguidos de uno de esos caracteres pierde un
`'`: `'=SUM(A1)` se importa como `=SUM(A1)` y `''=1` como `'=1`. No se quita nada más: `'quoted` se
importa tal cual. Un libro de Excel nunca se modifica así. Si escribes un CSV a mano, un valor que
empieza a su vez por `'=` necesita ese `'` de más.

## Límites

Los mismos que en la importación del escenario ([SCENARIO_SHEETS.md](SCENARIO_SHEETS.md)): se
rechaza un libro de más de 50 MB de hojas descomprimidas, con más de 1.000.000 de celdas dispuestas o
con celdas más allá de la última fila o columna de Excel, y también un archivo que no es un libro.
