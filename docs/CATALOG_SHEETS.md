# Catalog objects from Excel or CSV

> Read this in: [Español](es/CATALOG_SHEETS.md)

A catalog kept in a spreadsheet (roles, units, systems, documents) can be imported in one step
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

- A workbook has one sheet per type, named exactly by the type: `role`, `unit`, `system`,
  `document`. Any other sheet (`Notes`, `Summary`, a type this build does not know such as `risk`)
  and hidden sheets are ignored and listed. A sheet whose name is a type renamed by the spreadsheet
  (`role (2)`) or a second sheet of one type is refused: rename it to the type it holds.
- A CSV is one table: you say which type it holds when you import it.
- Row 1 holds the column keys, exactly as the export writes them (`id`, `name`, `description`,
  `revision`, the type's columns, `attributes`), in any order. A column the type does not have is
  ignored and listed. A sheet without an `id` or a `name` column is refused.
- Empty rows are skipped. A row missing from the sheet is **not** deleted: an import never deletes.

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
- **References are checked at the end.** A reference you add (`unitRef`, `parentRef`, `ownerRef`)
  must name an object of the right type once the whole import is applied, so a row may point at an
  object another row creates. Otherwise the row is refused (`no-reference`), and so are the rows
  that pointed at the refused one. A new `parentRef` that would close a cycle of units is refused
  (`parent-cycle`). A reference you did not change is never re-checked. A sheet where thousands
  of rows undo the parent of one another is not checked to the end: the rows left are refused
  (`invalid`) and the import applies nothing; import the units in smaller sheets.
- **Companion columns** (`unitRef.name`, `ownerRef.name`…) and **attachment columns**
  (`attachment.name`, `attachment.size`) are never read: if you edit them, the plan says so and
  ignores the edit. An import never adds, changes or removes an attachment.
- A formula without a saved value is refused (`cell-type`): open the file and save it again.
- Line ends do not count as a change: a text whose only difference is `\r\n` against `\n` is
  unchanged.
- Creating the first catalog object of a version 1 or 2 project makes it a version 3 repository,
  which 1.0.x cannot open; the plan says so before you apply.

## Editing in the table

The catalog table uses the same cell rules: cells are matched by `id`, an unchanged cell writes
nothing, an empty cell removes the field, and added references are checked at the end. `id`,
`revision`, the companion and attachment columns and `attributes` are not typed into. Unlike an
import, an edit in the table is all or nothing: if any cell is refused, nothing is applied and
every refused cell is named.

## CSV and the leading `'`

The CSV export puts a `'` before a text that starts with `=`, `+`, `-`, `@`, a tab or a carriage
return, so a spreadsheet does not run it as a formula. On import, a CSV cell that starts with `'`
followed by one of those characters loses that one `'`: `'=SUM(A1)` imports as `=SUM(A1)`. Nothing
else is stripped: `'quoted` and `''=x` import as they are. An Excel workbook is never stripped.

The limit: a value that itself starts with `'=` (or `'+`, `'-`, `'@`) cannot be **set** through a
CSV; use a workbook. If the object already has that value, an unchanged cell leaves it as it is.

## Limits

The same as the scenario import ([SCENARIO_SHEETS.md](SCENARIO_SHEETS.md)): a workbook larger than
50 MB of sheets once uncompressed, with more than 1,000,000 cells laid out, or with cells beyond
Excel's last row or column, is refused, and a file that is not a workbook too.
