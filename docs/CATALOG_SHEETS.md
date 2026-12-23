# Catalog objects from Excel or CSV

> Read this in: [Español](es/CATALOG_SHEETS.md)

A catalog kept in a spreadsheet (roles, units, systems, documents, positions, persons, risk scales,
risks, controls, KPIs, products, data entities) can be imported in one step
instead of typing it object by object. The file has the layout of the catalog export
([CATALOG_TYPES.md](CATALOG_TYPES.md) § 10), so the usual round trip is: export, edit in Excel,
LibreOffice, Numbers or Google Sheets, import.

The Tables dialog exports only the columns it shows, and it shows the id columns (`id` and the
`*Ref` ids) only with **Settings → Advanced** on. An export made with Advanced off has no `id`
column, so its rows cannot be matched to the catalog: the import says so for each such sheet and
applies nothing from it. Turn on Settings → Advanced, export the table again and import that file.

1. The import first makes a **plan** and changes nothing: for each row, whether it creates an
   object, updates some of its fields (which ones) or does nothing; the rows it refuses, each with
   its sheet, row, column and reason; the columns and sheets it ignored; and the companion cells you
   edited, which it does not read.
2. **Apply** performs the accepted rows as **one** change, undone with one undo. Rows the plan
   refused are not applied; the other rows are.

From the terminal: `lila catalog export|import` ([CLI.md](CLI.md#catalog-exportimport-and-process-elements-823)); for agents: the MCP tools `export_catalog_sheet` and `import_catalog_sheet` ([MCP.md](MCP.md#the-catalog)).

## Layout

- A workbook has one sheet per type, named exactly by the type: `role`, `unit`, `system`, `document`, `position`, `person`, `risk-scale`, `risk`, `control`, `kpi`, `product`, `data-entity`. Any other sheet (`Notes`, `Summary`, a type this build does not know)
  and hidden sheets are ignored and listed. A sheet whose name is a type renamed by the spreadsheet
  (`role (2)`) or a second sheet of one type is refused: rename it to the type it holds.
- A CSV is one table: you say which type it holds when you import it.
- Row 1 holds the column keys, exactly as the export writes them (`id`, `name`, `description`,
  `revision`, the type's columns, `attributes`), in any order. A column the type does not have is
  ignored and listed. A sheet without an `id` or a `name` column is refused.
- Empty rows are skipped. A row missing from the sheet is **not** deleted: an import never deletes.

The type columns, in the export's order ([CATALOG_TYPES.md](CATALOG_TYPES.md) § 10):

| Sheet | Columns between `revision` and `attributes` |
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

The `risk`, `control` and `risk-scale` sheets of the risk register workbook have the same columns
and import the same way; its summary sheet is ignored.

**Persons are personal data.** The `person` sheet holds names and the positions held, and travels
with every copy of the file ([CATALOG_TYPES.md](CATALOG_TYPES.md) § 4.3).

## Cells

- **Lists of ids** (`roleRefs`, `positionRefs`, `controlRefs`, `evidenceRefs`, `dependsOnRefs`, `componentRefs`): the ids separated by
  `; `, or the JSON text of the list (a cell that starts with `[`). An id listed twice is refused
  (`duplicate-reference`).
  A `dependsOnRefs` that is not a list of text ([MAP_KINDS.md](MAP_KINDS.md) § 5) is exported as its
  JSON text (`"x"`, quotes included, or `["a",3]`): that same text back changes nothing, and any other
  text is read as a list of ids. A system added to its own list is refused (`self-reference`). A sheet
  without the column changes no `dependsOnRefs`.
- **`dataFields`**: one line per field, `name: description`, in the one cell (Alt+Enter in a spreadsheet and in the app's
  table). A line is cut at its first colon that a space or the end of the line follows, both parts are trimmed and empty
  lines dropped. A cell that starts with `[` is read as JSON, a list of `{ "name", "description" }`; the export writes it
  so when lines would not give the stored value back (a name such as `Address: street`, a leading space, a member this
  build does not know), so an untouched export changes nothing. A first name such as `[VIP] flag` is refused (`invalid`):
  write the list as JSON, or put another entry first. A number is its text; a date-typed cell is refused (`cell-type`); an
  empty cell removes the list. A stored field with the same name and description keeps its other members
  ([PRODUCTS_AND_DATA.md](PRODUCTS_AND_DATA.md) §§ 3.4, 4).
- **`relatesTo`**: one line per relation, `id: label`, or only the id, by the rules of `dataFields`
  (`{ "ref", "label" }` in JSON). `relatesTo.name` has one name per line of it, in order, without the labels. The same
  id with another label is another relation; the same id and label twice is refused (`duplicate-reference`).
- **`head`, `key`, `external`**: `TRUE`, `true` or `1`; empty, `FALSE`, `false` or `0` mean no.
  An `external` stored by another tool as something that is not true or false is exported as its
  JSON text (`"yes"`, quotes included): that same text back changes nothing, a value of the list
  above replaces it, and any other text is refused (`cell-type`). A sheet without the column changes
  no `external`.
- **`kind`, `method`, `frequency`**: the token (`detective`), not a translated label.
- **Levels** (`inherentLikelihood`…): a number. **`assessedOn`**: the text `YYYY-MM-DD`, never a
  spreadsheet date.
- **`poolLinks`, `likelihoodLevels`, `impactLevels`, `bands`**: the JSON text of the list. A role's
  new pool link must name a process of the repository.

## Assessments and scales

The assessment cells of a `risk` row are checked together, against the catalog as the whole import
leaves it: each pair is complete, the values need a `scaleRef` that names a scale, and they are
inside its levels. A scale does not change its number of levels while a risk on it keeps a higher
**stored** value; an import that lowers or moves those values in the same file may shrink it. A new
value above the new number of levels is refused on its own row and does not hold the scale. Scales of
one file that pass risks among themselves in a circle may be refused where two imports would not. An
import never creates the default scale.

A new band or pool link is written as `{ name, from }` or `{ process, pool }`: any other member of
its JSON is left out without notice. A stored one keeps its members.

## Rules

- **Rows are matched by `id`, never by name.** An empty `id` creates an object with a generated id.
  An `id` the repository does not have is refused (`unknown-id`), unless you import with **create
  with given ids**: then a row whose id is a valid object id, used by no object of any type (nor by
  a catalog file that could not be read), creates the object with that id. An id that belongs to an
  object of another type is refused, and so is the same id in two rows of the file (the second).
- **An unmodified export changes nothing.** Each cell is compared with what the export writes for
  the stored value; an equal cell leaves the field as it is, and a row where every cell is equal
  writes nothing: same file, same revision. Only a field you changed is written.
- **`revision`** is the revision the row was exported at. A row that changes something is refused
  when the object has changed since (`revision`); it is never merged.
- **An empty cell** removes the field (it is never set to empty text); `name` cannot be empty.
- Numbers and `TRUE`/`FALSE` in text columns become their text (`7`, `0.5`, `TRUE`). A cell the
  spreadsheet formats as a date is refused (`cell-type`): type it as text.
- `attributes` is JSON text, a list of `{ "name", "value" }` pairs.
- **References are checked at the end.** A reference you add (in a single reference or in a list)
  must name an object of the right type once the whole import is applied, so a row may point at an
  object another row creates. Otherwise the row is refused (`no-reference`), and so are the rows
  that pointed at the refused one. A new `parentRef` that would close a cycle of units is refused
  (`parent-cycle`), and so is a `componentRefs` with a new id that would make a product contain itself,
  directly or through others (`component-cycle`). A reference you did not change is never re-checked. A sheet where thousands
  of rows undo the parent, or the components, of one another is not checked to the end: the rows left are refused
  (`invalid`) and the import applies nothing; import the units, or the products, in smaller sheets.
- **Read-only objects** (a field this build cannot read) are exported like any other; a row that
  would change one is refused (`read-only`). In a companion column, an entry of its list that cannot be
  worded as text (such as `{"toString": 1}`) is its JSON in brackets.
- **Companion columns** (`unitRef.name`, `roleRefs.name`…) and **attachment columns**
  (`attachment.name`, `attachment.size`) are never read: if you edit them, the plan says so and
  ignores the edit. An import never adds, changes or removes an attachment.
- A formula without a saved value is refused (`cell-type`): open the file and save it again.
- Line ends do not count as a change: a text whose only difference is `\r\n` against `\n` is
  unchanged.
- Creating the first catalog object of a version 1 or 2 project makes it a version 3 repository,
  which 1.0.x cannot open; the plan says so before you apply.

## Editing in the table

The catalog table uses the same cell rules: cells are matched by `id`, an unchanged cell writes
nothing, an empty cell removes the field, and added references are checked at the end. A reference is
picked by name, a list of ids from a list of names, a `kind`, `method` or `frequency` from its
translated labels, and `head`, `key` or `external` with a checkbox; `dataFields` and `relatesTo` are typed as several lines. `id`, `revision`, the companion columns of
an export, the attachment columns and `attributes` are not typed into. Two groups a sheet does take
are read-only in the table and set in the catalog panel: the assessment of a risk (`scaleRef`, the
four levels and `assessedOn`: one typed cell cannot be a complete assessment) and the JSON lists
(`poolLinks`, `likelihoodLevels`, `impactLevels`, `bands`). Unlike an import, an edit in the table is
all or nothing: if any cell is refused, nothing is applied and every refused cell is named.

## CSV and the leading `'`

The CSV export puts a `'` before a text that starts with `=`, `+`, `-`, `@`, a tab or a carriage
return, so a spreadsheet does not run it as a formula. A text that has apostrophes of its own before
such a character gets one more: `'=1` is written `''=1`. On import, a CSV cell that starts with one
or more `'` followed by one of those characters loses one `'`: `'=SUM(A1)` imports as `=SUM(A1)` and
`''=1` as `'=1`. Nothing else is stripped: `'quoted` imports as it is. An Excel workbook is never
stripped. When you write a CSV by hand, a value that itself starts with `'=` needs that extra `'`.

## Limits

The same as the scenario import ([SCENARIO_SHEETS.md](SCENARIO_SHEETS.md)): a workbook larger than
50 MB of sheets once uncompressed, with more than 1,000,000 cells laid out, or with cells beyond
Excel's last row or column, is refused, and a file that is not a workbook too.
