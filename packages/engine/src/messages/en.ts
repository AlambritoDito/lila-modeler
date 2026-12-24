/**
 * English message catalog of the engine outside `core/` (LILA-211). This is the default locale.
 */
import { coreEn } from '../core/messages/en.js';
import { CATALOG_TYPES } from '../project/catalog.js';
import type { RefKind } from '../bpmn/annotate.js';
import type { Catalog, ManualColumn, ManualType } from './types.js';

/** zod type names in English, for `invalid_type`. */
const TYPES: Record<string, string> = {
  array: 'a list',
  bigint: 'an integer',
  boolean: 'a boolean',
  int: 'an integer',
  null: 'null',
  number: 'a number',
  object: 'an object',
  record: 'an object',
  string: 'a string',
  undefined: 'nothing',
};

/** The words the app shows for each element type (`apps/web`, `tipos`), for the manual (#985). */
const ELEMENT_TYPES: Record<string, string> = {
  Task: 'Task',
  UserTask: 'User task',
  ManualTask: 'Manual task',
  ServiceTask: 'Service task',
  ScriptTask: 'Script task',
  SendTask: 'Send task',
  ReceiveTask: 'Receive task',
  BusinessRuleTask: 'Business rule task',
  CallActivity: 'Call activity',
  SubProcess: 'Sub-process',
  Transaction: 'Transaction',
  AdHocSubProcess: 'Ad hoc sub-process',
  StartEvent: 'Start event',
  EndEvent: 'End event',
  IntermediateCatchEvent: 'Intermediate catch event',
  IntermediateThrowEvent: 'Intermediate throw event',
  BoundaryEvent: 'Boundary event',
  ExclusiveGateway: 'Exclusive gateway (XOR)',
  ParallelGateway: 'Parallel gateway (AND)',
  InclusiveGateway: 'Inclusive gateway (OR)',
  EventBasedGateway: 'Event-based gateway',
  ComplexGateway: 'Complex gateway',
  Participant: 'Pool',
  Lane: 'Lane',
  Process: 'Process',
  Collaboration: 'Collaboration',
  SequenceFlow: 'Sequence flow',
  MessageFlow: 'Message flow',
  Association: 'Association',
  DataObject: 'Data object',
  DataObjectReference: 'Data object',
  DataStoreReference: 'Data store',
  TextAnnotation: 'Text annotation',
  Group: 'Group',
};

/** #986: an annex heading, one object's type and its counts, by catalog type. */
const MANUAL_TYPES: Record<ManualType, readonly [annex: string, one: string, many: string]> = {
  role: ['Roles', 'role', 'roles'],
  unit: ['Units', 'unit', 'units'],
  position: ['Positions', 'position', 'positions'],
  system: ['Systems', 'system', 'systems'],
  document: ['Documents', 'document', 'documents'],
  risk: ['Risks', 'risk', 'risks'],
  control: ['Controls', 'control', 'controls'],
  kpi: ['KPIs', 'KPI', 'KPIs'],
  person: ['People', 'person', 'people'],
};
const MANUAL_OBJECT_TYPES: Record<ManualType, string> = {
  role: 'Role', unit: 'Unit', position: 'Position', system: 'System', document: 'Document', risk: 'Risk', control: 'Control', kpi: 'KPI', person: 'Person',
};
const MANUAL_COLUMNS: Record<ManualColumn, string> = {
  name: 'Name', description: 'Description', parent: 'Parent unit', roles: 'Roles', head: 'Heads its unit', heldBy: 'Held by', url: 'URL',
  file: 'File', assessedOn: 'Assessed on', evidence: 'Evidence', measuredIn: 'Unit', target: 'Target', direction: 'Direction',
  source: 'Source', attributes: 'Attributes', usedIn: 'Used in', positions: 'Positions',
  where: 'Where', value: 'Value', status: 'Status', date: 'Date',
};

/** Typed by `RefKind`: a new kind does not compile until it has its word. */
const REF_KINDS_WORDS: Record<RefKind, string> = {
  systemRef: 'Systems',
  documentRef: 'Documents',
  riskRef: 'Risks',
  controlRef: 'Controls',
  kpiRef: 'KPIs',
  input: 'Inputs',
  output: 'Outputs',
};

/** Node types of the IR in prose, for the summary of `describe_process`. */
const NODE_TYPES: Record<string, string> = {
  start: 'start',
  end: 'end',
  terminate: 'terminate',
  task: 'task',
  xor: 'XOR gateway',
  or: 'OR gateway',
  and: 'AND gateway',
  timer: 'timer',
  throw: 'intermediate throw event',
  errorBoundary: 'error boundary event',
  eventGateway: 'event-based gateway',
};

const EN_USAGE = `Usage: lila validate <file.bpmn|project.lila> [--process slug] [--json]
       lila run <model.bpmn|project.lila> <scenario> [--process slug] [--seed n]
                [--replications n] [--json result.json] [--csv directory] [--xlsx book.xlsx]
                [--save]
       lila compare <model.bpmn|project.lila> <a> <b> [...] [--process slug] [--seed n]
                    [--replications n] [--json result.json] [--xlsx book.xlsx] [--all]
       lila export diagram <model.bpmn|project.lila|folder> [--process slug] [--out file.svg] [--force]
                           [--overlay bottlenecks|heatmap] [--run id|latest] [--scenario name]
                           [--version id]
       lila export doc <project.lila|folder> --out file.docx|file.html [--format docx|html]
                       [--process slug] [--run id|latest] [--scenario name] [--force]
                       [--version id]
       lila export results <project.lila|folder> --out book.xlsx|directory [--format xlsx|csv]
                           [--process slug] [--run id|latest] [--scenario name] [--force]
       lila export map <project.lila|folder> <map id> [--out file.svg] [--force] [--locale en|es]
       lila export manual <project.lila> --out file.docx|file.html [--format docx|html]
                          [--process slug ...] [--persons] [--force] [--locale en|es]
       lila export risk-report <project.lila> --out file.docx|file.html [--format docx|html]
                               [--persons] [--force] [--locale en|es]
       lila process create --outline <outline.json> -p <project.lila> [--name name]
                           [--process slug] [--dry-run] [--json]
       lila process show -p <project.lila> [--process slug] [--json]
       lila process edit -p <project.lila> --ops <ops.json> [--process slug]
                         [--dry-run] [--no-layout] [--json]
       lila process annotate <project.lila> <elementId> [--process slug] [--documentation text]
                             [--responsibility R|A|C|I:role ...] [--clear-responsibilities]
                             [--ref kind=id ...] [--attribute id=value ...]
                             [--supplier unit=id|role=id ...|--clear-suppliers]
                             [--customer unit=id|role=id ...|--clear-customers]
                             [--uses product=id|data-entity=id ...|--clear-uses]
                             [--makes product=id|data-entity=id ...|--clear-makes] [--dry-run] [--json]
       lila process raci <project.lila> [--process slug] [--json|--csv]
       lila process export-bpmn -p <project.lila> [--process slug] [--version id] [--out file.bpmn] [--force]
       lila process import -p <project.lila> --bpmn <file.bpmn> [--replace] [--process slug]
                           [--name name] [--no-layout] [--allow-unsimulatable] [--dry-run] [--json]
       lila process attribute define <project.lila> --name name --type text|number|list|date
                                     --applies-to task|gateway|event|subProcess|lane|process
                                     [--option value ...] [--default value] [--id id]
                                     [--process slug] [--dry-run] [--json]
       lila process attribute define <project.lila> --remove --id id|--name name --applies-to type
       lila process attribute list <project.lila> [--process slug] [--json]
       lila process rename <project.lila> <slug> --name name [--dry-run] [--json]
       lila process delete <project.lila> <slug> [--remove-references] [--delete-versions] [--dry-run] [--json]
       lila process elements <project.lila> [--process slug] [--out file.csv|file.xlsx] [--force]
                             [--json]
       lila process version list <project.lila> [--process slug] [--today YYYY-MM-DD] [--check] [--json]
       lila process version show <project.lila> <id> [--today YYYY-MM-DD] [--json]
       lila process version create <project.lila> --name name [--process slug] [--note text] [--dry-run] [--json]
       lila process version set <project.lila> <id> [--name name] [--note text] [--state draft|in-review|released|archived]
                             [--released-on date] [--valid-until date|--clear-valid-until] [--archive-previous]
                             [--today YYYY-MM-DD] [--dry-run] [--json]
       lila process version delete <project.lila> <id> [--dry-run] [--json]
       lila process version recover <project.lila> <id> --as draft|process [--save-draft-as name|--discard-draft]
                             [--dry-run] [--json]
       lila process version compare <project.lila> <before|draft> <after|draft> [--visual] [--results]
                             [--persons] [--json]
       lila scenario import <project.lila> <scenario> <sheet.xlsx|sheet.csv> [--process slug]
                            [--dry-run] [--json]
       lila scenario template <project.lila> <scenario> --out sheet.xlsx [--process slug] [--force]
       lila scenario show <project.lila> <scenario> [--process slug] [--resolved] [--json]
       lila scenario patch <project.lila> <scenario> --patch <ops.json> [--process slug]
                           [--save-to name] [--extends-from name] [--name n] [--description d]
                           [--dry-run] [--json]
       lila scenario rename <project.lila> <scenario> --name name [--process slug] [--dry-run] [--json]
       lila scenario delete <project.lila> <scenario> [--process slug] [--dry-run] [--json]
       lila project show <project.lila> [--json]
       lila project create <path.lila> --name name --bpmn <file.bpmn> [--scenario name=file.json ...]
                           [--force] [--allow-unsimulatable] [--json]
       lila project copy <project.lila> --out copy.lila [--without-attachments]
                         [--without-records [--without-evidence]] [--force] [--json]
       lila project limits <project.lila> [--attachment-bytes n] [--repository-bytes n] [--dry-run]
                           [--json]
       lila catalog list <project.lila> [--type type] [--json]
       lila catalog show <project.lila> <id> [--type type] [--json]
       lila catalog create <project.lila> --type ${CATALOG_TYPES.join('|')}
                           --name name [--description text] [--attribute name=value ...]
                           [--unit-ref id] [--parent-ref id] [--external|--no-external] [--owner-ref id] [--url url]
                           [--depends-on-ref id ...]
                           [--role-ref id ...] [--head|--no-head] [--position-ref id ...]
                           [--component-ref id ...]
                           [--data-field "name: description" ...]
                           [--relation "id: label" ...]
                           [--control-ref id ...] [--evidence-ref id ...] [--kind kind] [--method method]
                           [--unit text] [--target number] [--tolerance number] [--direction token]
                           [--source token] [--metric token] [--scenario file]
                           [--frequency frequency] [--key|--no-key] [--likelihood-level label ...]
                           [--impact-level label ...] [--band from=name ...]
                           [--pool-link process=pool ...] [--dry-run] [--json]
       lila catalog update <project.lila> <id> --base-revision n [--type type] [--name name]
                           [--description text] [--attribute name=value ...]
                           [--clear-attributes] [--unit-ref id] [--parent-ref id] [--external|--no-external]
                           [--owner-ref id] [--url url] [--role-ref id ...|--clear-role-refs]
                           [--depends-on-ref id ...|--clear-depends-on-refs]
                           [--head|--no-head] [--position-ref id ...|--clear-position-refs]
                           [--component-ref id ...|--clear-component-refs]
                           [--data-field "name: description" ...|--clear-data-fields]
                           [--relation "id: label" ...|--clear-relations]
                           [--control-ref id ...|--clear-control-refs] [--evidence-ref id ...|--clear-evidence-refs]
                           [--kind kind] [--method method] [--frequency frequency] [--key|--no-key]
                           [--unit text] [--target number] [--tolerance number] [--direction token]
                           [--source token] [--metric token] [--scenario file]
                           [--likelihood-level label ...] [--impact-level label ...]
                           [--band from=name ...|--clear-bands]
                           [--pool-link process=pool ...|--clear-pool-links] [--dry-run] [--json]
       lila catalog delete <project.lila> <id> [--type type] [--base-revision n]
                           [--replace-with id|--remove-references] [--delete-measurements] [--drop-evidence]
                           [--dry-run] [--json]
       lila catalog usages <project.lila> [<id>] [--type type] [--versions] [--json]
       lila catalog adopt <project.lila> <ref> --type type [--name name] [--dry-run] [--json]
       lila catalog assess <project.lila> <risk id> --base-revision n [--type risk] [--scale id]
                           [--inherent L,I|--clear-inherent] [--residual L,I|--clear-residual]
                           [--assessed-on YYYY-MM-DD|--clear-assessed-on] [--dry-run] [--json]
       lila catalog export <project.lila> --out file.xlsx|file.csv [--type type] [--force]
       lila catalog import <project.lila> <sheet.xlsx|sheet.csv> [--type type] [--create-with-ids]
                           [--dry-run] [--json]
       lila catalog attach <project.lila> <id> --file <path> --base-revision n [--drop-evidence] [--dry-run] [--json]
       lila catalog detach <project.lila> <id> --base-revision n [--drop-evidence] [--dry-run] [--json]
       lila catalog extract <project.lila> <id> --out <path> [--force] [--json]
       lila catalog attachments <project.lila> [--verify] [--prune] [--json]
                          (every lila catalog subcommand also takes --locale en|es)
       lila risk heatmap <project.lila> [--scale id] [--basis inherent|residual] [--json|--csv]
       lila risk matrix <project.lila> [--json|--csv]
       lila risk register <project.lila> [--process slug] [--json]
       lila risk register <project.lila> --xlsx book.xlsx [--force]
                          (every lila risk subcommand also takes --locale en|es)
       lila insights process <project.lila> [--process slug]
       lila insights object <project.lila> --id id [--type type]
       lila insights summary <project.lila>
       lila insights sipoc <project.lila> [--process slug] [--csv out.csv]
       lila insights impact <project.lila> --id id [--type type] [--csv out.csv]
                          (every lila insights subcommand also takes [--json] [--xlsx out.xlsx
                          [--force]] [--locale en|es] and, but for impact, [--persons])
       lila map list <project.lila|folder> [--json] [--locale en|es]
       lila map show <project.lila|folder> <map id> [--json] [--locale en|es]
       lila quality list <project.lila> [--type t] [--kind k] [--state s] [--overdue]
                          [--process slug [--element id] [--version id]] [--object type/id]
                          [--audit id] [--finding id]
       lila quality show <project.lila> <record id | type/id>
       lila quality export <project.lila> --out file.xlsx [--force]
                          (every lila quality subcommand also takes [--today YYYY-MM-DD]
                          [--json] [--persons] [--locale en|es])
       lila kpi status <project.lila> [--process slug] [--today YYYY-MM-DD]
       lila kpi export <project.lila> --out file.xlsx|file.csv [--force]
       lila kpi import <project.lila> <sheet.xlsx|sheet.csv> [--replace] [--dry-run]
       lila kpi measurements <project.lila> <kpi id>
       lila kpi measure <project.lila> <kpi id> --date YYYY-MM-DD --value n [--process slug
                          [--element id]] [--unit text] [--source manual|observed] [--origin text]
                          [--replace] [--dry-run]
       lila kpi unmeasure <project.lila> <kpi id> --date YYYY-MM-DD ... [--process slug
                          [--element id]] [--dry-run]
                          (every lila kpi subcommand also takes [--json] [--persons] [--locale en|es];
                          write a negative value as --value=-5)
       lila mcp

Commands:
  validate   Parses the BPMN, prints its IR and validates the model.
  run        Validates model and scenario, simulates and shows the result tables.
  compare    Simulates two or more scenarios on the same model and compares them side by side.
  export     Exports without the app: the diagram as SVG, the process document as Word or
             HTML, or the results of a run saved in the .lila as .xlsx or CSV.
  process    create: builds a laid-out process from an outline (a step list) into a .lila.
             show: prints one process of a .lila as an outline.
             edit: applies a list of operations to a process, all or none. See docs/CLI.md.
             annotate: writes an element's description, RACI, catalog references and extended
             attributes into the .lila. raci: prints the RACI matrix of the process document.
             export-bpmn: prints or writes the BPMN of a process. import: adds a .bpmn as a new
             process of a .lila, or --replace the model of one.
             attribute: defines (or removes) an extended attribute, or lists them.
             rename: renames a process (its slug stays). delete: deletes a process with its
             scenarios and saved runs. elements: the element table of one process or all, as
             CSV (stdout or --out) or .xlsx.
  scenario   import: applies a scenario sheet (.xlsx/.csv) to a scenario of the .lila, like the
             app's Import Excel/CSV. template: writes that sheet, filled in, for a person.
             show: prints a scenario as stored (or --resolved) with the validator's notes.
             patch: applies a JSON Patch to a scenario, in place or as a new scenario that
             extends it (--save-to); written only if the result validates.
             rename: renames a scenario (its file stays). delete: deletes a scenario with its
             saved runs.
  project    show: lists the processes of a .lila, their scenarios and saved runs. Read only.
             create: makes a new .lila from a .bpmn and optional scenarios.
             copy: copies a .lila, with or without its attached files. limits: shows or sets
             the size limits of attached files.
  catalog    list, show, create, update, delete, usages and adopt the roles, units, systems
             and documents of a .lila's catalog (the MCP catalog tools). assess: rates a risk
             on a scale (assess_risk). export: the catalog as
             .xlsx (or one type as .csv). import: applies such a sheet (dry run with --dry-run).
             attach, detach, extract and attachments: the file of a document. See docs/CLI.md.
  risk       Read only: heatmap (of one scale; inherent basis by default), matrix (risks by
             controls, and what is not covered) and register (every risk, or the risks and
             controls of one process; --xlsx writes the whole register). See docs/CLI.md.
  insights   Read only: process (the card of one process), object (the card of a role, unit,
             system, document, risk, control, product or data entity: where it is used),
             summary (what is missing in the repository), sipoc (suppliers, inputs, tasks,
             outputs and customers of a process) and impact (what a change to an object or a
             process reaches, step by step). Names and ids of persons are left out unless
             --persons; they are
             personal data, which an agent's model provider receives. See docs/CLI.md.
  map        Read only: list the maps of a .lila or a project folder, or show one: its nodes,
             links, relations and warnings. export map draws it as SVG. See docs/CLI.md.
  quality    The project is only read: list the quality records of a .lila (audits, findings and
             actions), show one, or export them all as a workbook. They are notes of your own work.
             They do not show that a standard is met. See docs/CLI.md.
  mcp        Starts the MCP server over stdio (for Claude Code / Desktop). See docs/MCP.md.

A model can be a .bpmn or a .lila project. With a .lila, a scenario is a .json path or, when no
such file exists, the name of a scenario of that process (its file name, with or without
.scenario.json, or its "name"). A .lila with several processes needs --process.

Options of validate, run and compare:
  --process slug    The process of a .lila with several processes (implicit with one).

validate options:
  --json     Prints the IR and the problems on stdout.

run options:
  --seed n          Overrides run.seed with an integer.
  --replications n  Overrides run.replications with an integer >= 1.
  --json file       Writes the deterministic RunResult as JSON.
  --csv directory   Writes elements, flows, resources, process and log as RFC 4180 CSV.
                    log.csv is written streaming and carries ISO timestamps from run.start.
  --xlsx file       Writes one .xlsx workbook with the Summary, Elements, Flows, Resources
                    and Parameters sheets. The event log is only in --csv.
  --save            Stores the run in the .lila (a scenario of the archive), as the app does:
                    the app shows it as the current run, and lila export uses it.

compare options:
  --seed n          Overrides run.seed in every compared scenario.
  --replications n  Overrides run.replications in every compared scenario.
  --json file       Writes the deterministic CompareResult as JSON.
  --xlsx file       Writes one .xlsx workbook with a Summary sheet per scenario plus a
                    Comparison sheet (value, 95% CI, delta and CI overlap per KPI).
  --all             Prints every KPI of compare(), not just the curated subset.
                    The first scenario listed is the base: the rest are compared against it.

export options:
  --out path        Where to write. Without it, export diagram prints the SVG on stdout.
  --format f        docx|html (doc) or xlsx|csv (results); by default from the --out extension
                    (.docx, .html, .xlsx). csv writes elements, flows, resources and process
                    .csv into the --out directory.
  --run id|latest   The stored run: latest (default) is the run of the current model and scenario;
                    the document only takes a current run and goes without results when there is
                    none.
  --scenario name   With latest, the run of that scenario (needed when several have one).
  --version id      diagram, doc: the saved version with that id, as it was frozen, instead of the
                    working draft; not with --run, --scenario or --overlay. --process is not
                    needed, and one that is not the version's own is refused.
  --overlay o       diagram: colours it with a stored run of the project, as the app does:
                    bottlenecks (the canvas's bottleneck cut) or heatmap (Results' heat map).
  --force           Replaces existing files; without it nothing existing is overwritten.
  The Word document has no diagram and no charts of the run: the engine has no rasteriser. The
  HTML document has both, except the cycle time histogram (a stored run keeps no per-case times).
  manual, risk-report: the reports of the whole repository, from a .lila (risk-report needs format
  version 3). --process (manual, repeatable) chooses chapters. The Word file has no diagrams here;
  the HTML has them. Names and ids of persons kept in the catalog are left out unless --persons.
  Text written by users (names, descriptions, notes, attributes) is printed as written.
process options:
  --outline file    create: the outline JSON (lanes plus steps; docs/MCP.md).
  -p, --project f   The .lila; create makes it when it does not exist.
  --ops file        edit: the JSON list of operations (docs/CLI.md).
  --process slug    create: slug of the new process (default: from the name). show, edit: which one.
  --name name       create: name of the process (default: the outline's).
  --dry-run         create, edit: build and check everything, write nothing.
  --no-layout       edit: keep every position; place only the new shapes.
  --json            Prints the result (create, edit) or the outline (show) as JSON.

process annotate options:
  --documentation t Replaces the description ("" removes it).
  --responsibility  TYPE:role, repeatable; replaces the element's whole RACI list.
  --clear-responsibilities  Removes every responsibility.
  --ref kind=id     systemRef, documentRef, riskRef, controlRef, kpiRef, input or output;
                    repeatable; replaces the lists of the kinds given (kind= empties one).
  --attribute k=v   An extended attribute by id or name; repeatable; "k=" removes its value.
  --supplier t=id   unit=<id> or role=<id>, repeatable; replaces the suppliers of the process
                    (name the process or its pool). --clear-suppliers removes them.
  --customer t=id   The same for its customers; --clear-customers removes them.
  --uses t=id       product=<id> or data-entity=<id>, repeatable; replaces what the element uses.
                    --clear-uses removes them.
  --makes t=id      The same for what it makes; --clear-makes removes them.
  --dry-run         Shows the result without writing.

process import options:
  --bpmn file       The BPMN 2.0 file (a Bizagi export, say).
  --replace         Replaces the model of the process (--process) instead of adding one.
  --process slug    Without --replace: slug of the new process (default: from its name).
  --name name       Without --replace: name of the new process (default: its pool's, its
                    process's or the file's).
  --no-layout       Keeps a model without a diagram as it is (default: laid out).
  --allow-unsimulatable  Saves a model with validation errors, as a diagram that does not
                    simulate; the errors are printed as notes.
  --dry-run         Checks everything and writes nothing.

process attribute define options:
  --name, --type, --applies-to  The whole definition, every time; found by --id, else by name
                    (any case) and --applies-to, else created with a new id.
  --option v        A list's option; repeatable. --default v: what an element without a value shows.
  --remove          Removes the definition and its values. Retyping, --applies-to or fewer
                    options also remove the values that no longer fit; both list them.
  --dry-run         Shows the result without writing.

scenario import options:
  --dry-run         Shows the planned changes and the rows not applied without writing.

scenario patch options:
  --patch file      The JSON list of operations (RFC 6902 add/replace/remove/test).
  --save-to name    Creates this scenario with extends and only the keys the patch touched,
                    instead of patching the scenario in place.
  --extends-from n  With --save-to: the parent of extends (default: the patched scenario).
  --name, --description  Of the resulting scenario.
  --dry-run         Validates everything and writes nothing.

project create options:
  --name name       Name of the project.
  --bpmn file       The model; a model with validation errors is refused.
  --scenario n=f    A scenario JSON saved as n.scenario.json; repeatable. Drafts are kept
                    and listed with what they lack.
  --force           Replaces an existing file.
  --allow-unsimulatable  Keeps a model with validation errors, as a diagram that does not
                    simulate; the errors are printed as notes.

project copy options:
  --out file.lila   The copy. It takes every entry as it is, never merging into a file that exists.
  --without-attachments  Leaves out every attached file; the documents keep their fields.
  --without-records  Leaves out the quality records and their switch.
  --without-evidence  With --without-records, leaves out the documents that are only evidence, with
                    the files no other document refers to.
  --force           Replaces an existing file (never the project itself).

project limits options:
  --attachment-bytes n, --repository-bytes n
                    Writes the limit of one attached file, or of all of them, in bytes (1 to
                    1073741824). Without them the limits are only printed. A limit removes nothing.
  --dry-run         Shows the result without writing.

mcp options:
  None. It speaks MCP over stdin/stdout; the paths of the tools resolve against the
  directory it was launched from. Not run by hand: the MCP client launches it.

General options:
  --lang en|es     Language of the output. Default: LILA_LANG, then LANG; English if neither.
  -h, --help       Shows this help.
  -v, --version    Prints the installed version.`;

/** `count` with its noun, singular for one: «1 step», «2 steps». */
const n = (count: number, one: string, many: string): string => `${count} ${count === 1 ? one : many}`;

const VERSION_STATES = { draft: 'Draft', 'in-review': 'In review', released: 'Released', archived: 'Archived' };

export const en: Catalog = {
  versions: {
    states: VERSION_STATES,
    savedVersion: (name, state, date) => `Saved version "${name}". State: ${VERSION_STATES[state]}. Created on ${date} (UTC).`,
    releasedOn: (date) => `Released on ${date}.`,
    validUntil: (date) => `Valid until ${date}.`,
    workingDraft: () => 'Working draft, not a saved version.',
    releasedVersion: (name) => `Released version: "${name}".`,
    fromDrafts: () => 'Made from the working drafts, not from saved versions.',
    stateNote: () => 'The state is a label that anyone with this file can change. It does not prove an approval.',
    textNote: () => 'This text travels with every copy of the file. Leave out the names of people.',
    listNote: () => 'Versions live in this file. Two copies edited apart are not brought together on their own.',
    beforeCreate: (bytes, packed) =>
      `It will add ${bytes} to the project (${packed} in a .lila). Every copy of the file will carry what the process says now, even if you delete it later.`,
    created: (name, bytes, packed) => `Version "${name}" created: ${bytes} (${packed} in a .lila).`,
    createdSave: () => 'Save the project to keep it.',
    expired: (date) => `Expired: it was valid until ${date}.`,
    changed: () => 'The content changed after the version was created.',
    missing: () => 'The content of this version is not in this copy.',
    deleteConfirm: () => 'This cannot be undone.',
    deleteSave: () => 'The version leaves the file when you save; until then, restoring a recovery copy brings it back.',
    namesToday: () => "The names of roles, systems and documents are today's.",
    errors: {
      'no-version': (id) => `there is no version ${id}.`,
      'unreadable-card': (file) => `the version file ${file} could not be read; fix it by hand first.`,
      'no-process': (id) => `there is no process ${id} in the project.`,
      invalid: (field) => `"${field}" is not valid.`,
      'scenario-name': (name, other) =>
        `the scenario "${name}" cannot be saved in a version: ${other === undefined ? 'its name is too long for a folder' : `it is equal to "${other}" on many systems`}. Rename it first.`,
      'no-changes': (name, id) => `nothing changed since the version "${name}" (${id}).`,
      transition: (from, to) => `a version cannot go from ${VERSION_STATES[from]} to ${VERSION_STATES[to]}.`,
      'content-changed': () => 'the content changed after the version was created, so it cannot be released.',
      'content-missing': () => 'the content of this version is not in this copy.',
      'released-exists': (name, id) => `"${name}" (${id}) is released; archive it in the same step or first.`,
      released: () => 'a released version cannot be deleted; archive it first.',
      'draft-not-saved': () => 'the current draft is not saved in any version; save it as one or say that it can be discarded.',
      'unreadable-scenario': (file) => `${file} could not be read and would be overwritten; fix or remove it by hand first.`,
      'other-process': () => 'the two versions are of different processes.',
      limit: (count, scope) => `${count} versions at most ${scope === 'process' ? 'in this process' : 'in this repository'}.`,
      frozen: (repository) => `this file belongs to a saved version of ${repository}; open the repository instead.`,
    },
  },
  codes: {
    ...coreEn.codes,

    'E-NOSOP': (id, qname, name, construction) =>
      `${name === '' ? `${id} (${qname})` : `${id} (${qname}, "${name}")`}: ${construction} not supported by the simulator.`,
    'E-PARSE-INCOMPLETO': (id, notice) =>
      `${id}: the XML reader discarded model content, which was left incomplete: ${notice}.`,
    'W-PARSE/otro-proceso': (id, processId, notice) =>
      `${id}: XML reader notice in ${processId}, another process of the file that Lila does not simulate: ${notice}.`,
    'W-PARSE/flujo-ausente': (id, notice) =>
      `${id}: the XML reader did not find a flow this element declares; the graph is built without it: ${notice}.`,
    'W-PARSE/inofensivo': (id, notice) =>
      `${id}: XML reader notice, with no loss of nodes or flows: ${notice}.`,
    'W-XOR-DEFAULT-ROTO': (id, notice) =>
      `${id}: the declared default flow does not exist; the default-flow mark (\`isDefault\`) is ignored and the split follows the rules of a XOR without a default flow: ${notice}.`,
    'W-MSGFLOW': (processId, count) =>
      `${processId}: ${n(count, 'message flow', 'message flows')} (bpmn:messageFlow) ${count === 1 ? 'was' : 'were'} ignored.`,
    'W-COND': (flowId) => `${flowId}: the flow's condition (\`conditionExpression\`) is ignored; branching is probabilistic.`,
    'E-GATEWAY-SIN-ARISTAS/sin-entradas': (node) => `${node}: the gateway has no incoming flows.`,
    'E-GATEWAY-SIN-ARISTAS/sin-salidas': (node) => `${node}: the gateway has no outgoing flows.`,
    'E-SIN-START': (process) => `${process}: the process has no start event.`,
    'E-SIN-END': (process) => `${process}: the process has no end event and no terminate.`,
    'E-INALCANZABLE': (node) => `${node}: the node is not reachable from any start event.`,

    'E-RESERVADO': (path) => `reserved field, not supported by the simulator in v1 (${path}).`,
    'E-REF-DESCONOCIDA': (path, calendar) =>
      `the calendar ${calendar} does not exist in the list of calendars (${path}).`,
    'E-REF-DESCONOCIDA/flujo': (path, flowId) =>
      `the sequence flow ${flowId} does not exist in the model (${path}).`,
    'E-SUBPROC-PARAMETRO': (path, id) =>
      `${id} is an embedded subprocess and has no processing time, resources or cost of its own; its time is the sum of what happens inside (${path}).`,
    'E-ELEMENTO-DESCONOCIDO': (path, id) => `the id ${id} does not exist in the model (${path}).`,
    'E-ELEMENTO-DESCONOCIDO/otro-proceso': (path, id, ownerId, ownerName, simulatedId, simulatedName) => {
      const label = (pid: string, name: string) => (name === '' ? pid : `"${name}" (${pid})`);
      return `the id ${id} belongs to the process ${label(ownerId, ownerName)}, but the simulated process is ${label(simulatedId, simulatedName)}. The simulated process is the one that holds most of the elements the process's scenarios configure, and on a tie the first one in the file: remove from the scenarios the entries of the process you do not want to simulate (${path}).`;
    },
    'E-PROB-EN-NODO': (path) => `a probability is only accepted on a sequence flow (${path}).`,
    'E-PROB-RANGO': (path, value) => `${value} is outside [0, 1] (${path}).`,
    'E-CAMPO-NO-APLICA/solo-inicio': (path) => `only accepted on a start event (${path}).`,
    'E-CAMPO-NO-APLICA/solo-tarea': (path) => `only a task can consume resources (${path}).`,
    'E-CAMPO-NO-APLICA/selection': (path) =>
      `the resource selection only makes sense together with the task's resources (${path}).`,
    'E-CAMPO-NO-APLICA/solo-flujo-xor': (path) =>
      `only accepted on a sequence flow leaving a diverging exclusive gateway (${path}).`,
    'E-CAMPO-NO-APLICA/solo-bucle': (path) =>
      `only accepted on a task with a loop marker (${path}).`,
    'E-CAMPO-NO-APLICA/solo-multi': (path) => `only accepted on a multi-instance task (${path}).`,
    'E-TIMER-RECURSO': (path) => `a timer is a delay and consumes no resources (${path}).`,
    'E-REC-DESCONOCIDO/recurso': (path, ref) =>
      `the resource ${ref} does not exist in the list of resources (${path}).`,
    'E-REC-DUPLICADO/ref': (path, ref) =>
      `${ref} appears more than once; use the quantity instead of repeating it (${path}).`,
    'E-REC-CANTIDAD/excede-ruta': (path, quantity, capacity, ref) =>
      `the quantity ${quantity} exceeds the capacity ${capacity} of ${ref} (${path}).`,
    'E-XOR-SUMA-CERO': (path) =>
      `the probabilities of the XOR add up to 0; there is no possible route (${path}).`,
    'E-BUCLE-SIN-SALIDA': (path) =>
      `a loop with probability 1 and no loopMaximum never ends (${path}).`,
    'E-SIN-PARADA': (path) =>
      `a stopping condition is missing; declare the run duration or a maximum number of arrivals (${path}).`,
    'W-SIN-SEED': (path) =>
      `the scenario declares no seed; the run uses seed 1 (${path}).`,
    'W-ELEMENTO-SIN-PARAMETROS': (path) =>
      `the element exists in the model and has no parameters; it takes its default values (${path}).`,
    'W-COND-INALCANZABLE': (path, flowId, gatewayId) =>
      `${flowId} cannot be reached before ${gatewayId} on any sequential path; the condition only applies if a parallel branch traverses it (${path}).`,
    'W-OR-PROB-PARCIAL': (path, flowId, gatewayId) =>
      `${flowId} declares no probability, but ${gatewayId} has other outgoing flows that do; the undeclared flow is always taken, because a missing probability counts as 1 (${path}).`,

    'E-PROB-ERROR-SUMA/lint': (path, hostId, sum) =>
      `the error probabilities of the boundary events on ${hostId} add up to ${sum}, more than 1 (${path}).`,
    'E-CAMPO-NO-APLICA/solo-error': (path) => `only accepted on an error boundary event (${path}).`,

    'E-CLAVE-DESCONOCIDA': (keys) => `key not recognised by the schema: ${keys}.`,

    'W-REF-SIN-CATALOGO': (process, element, relation, ref, type) =>
      `${element} (process ${process}): the ${relation} reference "${ref}" matches no ${type} object in the catalog; it is kept as it is.`,
    'W-REF-SIN-CATALOGO/tipo': (process, element, relation, ref) =>
      `${element} (process ${process}): the type of the ${relation} reference "${ref}" is neither role nor unit, so it points at no object; it is kept as it is.`,
    'W-REF-SIN-CATALOGO/tipo-objeto': (process, element, relation, ref) =>
      `${element} (process ${process}): the type of the ${relation} reference "${ref}" is neither product nor data-entity, so it points at no object; it is kept as it is.`,
    'W-ACTIVIDAD-SIN-RESPONSABLE': (process, element) =>
      `${element} (process ${process}): the activity has no Responsible role (lila:responsibility type="R").`,
    'W-REF-SIN-CATALOGO/objeto': (object, field, ref, expected, found) =>
      `${object}: the ${field} reference "${ref}" matches no ${expected} object in the catalog${found === undefined ? '' : ` (a ${found} has that id)`}; it is kept as it is.`,
    'W-REF-DUPLICADA': (object, field, ref) => `${object}: ${field} lists "${ref}" more than once; it counts once.`,
    'W-RIESGO-FUERA-DE-ESCALA': (object, pair, likelihood, impact, scale) =>
      `${object}: the ${pair} assessment (${likelihood}, ${impact}) is outside the scale ${scale}; it is kept as it is and not placed.`,
    'W-RIESGO-EVALUACION-INCOMPLETA': (object, pair, field, partner) =>
      `${object}: the ${pair} assessment has ${field} without ${partner}; it is kept as it is and not placed.`,
    'W-RIESGO-EVALUACION-INCOMPLETA/sin-escala': (object) => `${object}: the assessment has values and no scaleRef; it is kept as it is and not placed.`,
    'W-UNIDAD-EXTERNA': (object) => `${object}: "external" is not true or false; it counts as not marked and is kept as it is.`,
    'W-SISTEMA-DEPENDENCIA': (object) => `${object}: dependsOnRefs is not a list of system ids; it is kept as it is.`,
    'W-SISTEMA-DEPENDENCIA/propio': (object) => `${object}: dependsOnRefs lists the system itself; it is kept as it is and not drawn.`,
    'W-PRODUCTO-CICLO': (object) => `${object}: it contains itself, directly or through its components; componentRefs is kept as it is.`,
    'W-ENLACE-POOL/proceso': (object, pool, process) =>
      `${object}: the resource pool link "${pool}" names process ${process}, which is not in the repository; it is kept as it is.`,
    'W-ENLACE-POOL/recurso': (object, process, pool) =>
      `${object}: no scenario of process ${process} has a resource "${pool}"; the link is kept as it is.`,
    'W-ENLACE-POOL/formato': (object) => `${object}: poolLinks is not a list of { "process", "pool" } pairs without repeats; it is kept as it is.`,
    'W-MEDICION-SIN-KPI': (file, kpi, count) => `${file}: no KPI ${kpi} in the catalog; its ${count} measurements are kept as they are.`,
    'W-MEDICION-DUPLICADA': (file, count, date) => `${file}: ${count} equal entries for ${date}; they count once.`,
    'W-MEDICION-CONFLICTO': (file, count, date) => `${file}: ${count} different values for ${date}; none is used until one is chosen.`,
    'W-MEDICION-AMBITO': (file, count, process, element) =>
      `${file}: ${count} measurements are of ${element === undefined ? process : `${element} (process ${process})`}, which is not in the repository; they are kept as they are.`,
    'W-REGISTRO-AUSENTE': (file, field, target) => `${file}: ${field} names ${target}, which is not in the repository; it is kept as it is.`,
    'W-REGISTRO-ESTADO': (file, field, state) => `${file}: "${field}" does not fit the state ${state}; it is kept as it is.`,
    'W-REGISTRO-ESTADO/accion': (file, state, action) => `${file}: the finding is ${state} and the action ${action} is still open.`,
    'W-REGISTRO-FECHAS': (file, field, other) => `${file}: "${field}" is before "${other}"; it is kept as it is.`,
    'W-REGISTRO-LIMITE': (count) => `${count} more warnings about quality records are left out (limit 1,000).`,
    'W-KPI-METRICA/unidad': (kpi, unit, metric) => `kpi/${kpi}: the unit "${unit}" does not fit the metric ${metric}; it has no value.`,
    'W-KPI-METRICA/nivel': (kpi, metric, process, element) =>
      `kpi/${kpi}: the metric ${metric} does not apply to ${element === undefined ? process : `${element} (process ${process})`}, where it is linked.`,

    'W-VERSION-CAMBIADA': (file, name) => `${file}: ${name} changed after the version was created.`,
    'W-VERSION-INCOMPLETA': (file, name) => `${file}: ${name} is missing; the version cannot be opened.`,
    'W-VERSION-LIBERADAS': (count, process, ids) =>
      `${count} versions of ${process} are released: ${ids}. None counts as the released one until the others are archived.`,

    'W-MAPA-ELEMENTO/nodo': (map, item) =>
      `node ${item} (map ${map}): the node is not valid (a missing or mistyped field, an unknown kind, a target without exactly one member, or an id that repeats an earlier one); it is not drawn and is kept in the file.`,
    'W-MAPA-ELEMENTO/enlace': (map, item) =>
      `link ${item} (map ${map}): the link is not valid (a missing or mistyped field, an unknown kind, or an id that repeats an earlier one); it is not drawn and is kept in the file.`,
    'W-MAPA-PROCESO-AUSENTE': (map, node, process) =>
      `node ${node} (map ${map}): the target process "${process}" matches no process of the repository; the node is drawn broken and kept as it is.`,
    'W-MAPA-SUBMAPA-AUSENTE': (map, node, target) =>
      `node ${node} (map ${map}): the target map "${target}" matches no loaded map; the node is drawn broken and kept as it is.`,
    'W-MAPA-CICLO': (map, node, target) =>
      `node ${node} (map ${map}): the target map "${target}" leads back to this map through sub-maps (a cycle); it is accepted.`,
    'W-MAPA-PADRE': (map, node, parent) =>
      `node ${node} (map ${map}): the parent "${parent}" is not a group of this map that can contain it (missing, not valid, not a group, the node itself, or a parent cycle); the node is drawn at the top level and its parent is kept.`,
    'W-MAPA-ENLACE': (map, link) =>
      `link ${link} (map ${map}): the link leaves nothing to draw (an end that names no drawn process or group, both ends on the same node, or boxes that contain or overlap each other); it is kept in the file.`,
    'W-MAPA-TIPO': (map, value) =>
      `map ${map}: the kind ${value} is not one this version knows; the map is shown as a process map and the kind is kept.`,
    'W-MAPA-OBJETO-TIPO': (map, node, type) =>
      `node ${node} (map ${map}): objects of type "${type}" cannot be shown on a map by this version; the node is drawn as a plain box and its target is kept.`,
    'W-MAPA-OBJETO-AUSENTE': (map, node, type, object) =>
      `node ${node} (map ${map}): the target ${type} "${object}" matches no object of the catalog; the node is drawn broken and kept as it is.`,
  },
  chrome: coreEn.chrome,
  constructions: {
    boundaryEvent: 'event attached to an activity (boundary event)',
    messageEvent: 'message event',
    signalEvent: 'signal event',
    linkEvent: 'link event',
    errorEvent: 'error event',
    escalationEvent: 'escalation event',
    compensationEvent: 'compensation event',
    conditionalEvent: 'conditional event',
    cancelEvent: 'cancel event',
    multipleTriggerEvent: 'event with multiple triggers',
    intermediateThrowEvent: 'intermediate throw event',
    eventBasedGateway: 'event-based gateway',
    complexGateway: 'complex gateway',
    multiInstanceMarker: 'multi-instance marker',
    loopMarker: 'loop marker on the activity',
    transactionSubProcess: 'transaction subprocess',
    adHocSubProcess: 'ad-hoc subprocess',
    eventSubProcess: 'event subprocess',
    choreographyDiagram: 'choreography diagram',
    conversationDiagram: 'conversation diagram',
    startQuantity: 'startQuantity attribute other than 1',
    completionQuantity: 'completionQuantity attribute other than 1',
    endEventTrigger: 'end event with that trigger',
    startEventTrigger: 'start event with that trigger',
    outOfProfile: 'element outside the v1 profile',
  },
  zod: {
    typeName: (name) => TYPES[name] ?? name,
    units: (origin, amount) => {
      const one = amount === 1 || amount === 1n;
      if (origin === 'string') return one ? 'character' : 'characters';
      return one ? 'element' : 'elements';
    },
    required: (expected) => `is required and must be ${expected}`,
    wrongType: (expected, received) => `must be ${expected}, not ${received}`,
    tooBigNumber: (operator, maximum) => `must be ${operator} ${maximum}`,
    tooBigSize: (maximum, units) => `must have at most ${maximum} ${units}`,
    tooSmallNumber: (operator, minimum) => `must be ${operator} ${minimum}`,
    tooSmallSize: (minimum, units) => `must have at least ${minimum} ${units}`,
    invalidValue: (value) => `must be ${value}`,
    invalidValues: (values) => `must be one of: ${values}`,
    unrecognizedKey: (key) => `unknown key: ${key}`,
    unrecognizedKeys: (keys) => `unknown keys: ${keys}`,
    invalidUnion: () => 'does not match any of the accepted shapes',

    distributionMinMax: (type) => `${type}: minimum ≤ maximum is required`,
    distributionMinModeMax: (type) => `${type}: minimum ≤ mode ≤ maximum is required`,
    startIso: () => 'the start date must be ISO 8601 with an explicit offset',
    startInvalidDate: (start, monthDay) =>
      `the start date ${start} is not a valid date; ${monthDay} does not exist in the civil calendar.`,
    startInvalidTime: (start, clock) =>
      `the start date ${start} does not have a valid time; ${clock} does not exist on the civil clock.`,
    startInvalidOffset: (start, offset) =>
      `the start date ${start} does not have a valid offset; ${offset} is not a time offset.`,
    currencyIso: () => 'the currency must be an ISO 4217 code',
    loopExactlyOne: () => 'declare exactly one of count or probability',
    intervalFrom: () => 'the start time of the interval must be "HH:MM"',
    intervalTo: () => 'the end time of the interval must be "HH:MM" ("24:00" is accepted)',
    intervalOrder: () =>
      'R13: the end time must be later than the start time; a night window is declared as two intervals',
    monthDay: () =>
      'days of the month: 0 is not a day; use 1…31, or -1…-31 counted from the end of the month',
    monthWeekdayNth: () =>
      'week of the month: 0 is not a week; use 1…5, or -1…-5 counted from the end of the month',
    annualDate: () =>
      'annual dates: an annual date is "MM-DD" and must exist in some year ("02-29" is accepted)',
    holidayDate: () =>
      'holidays: a holiday is "YYYY-MM-DD" (once) or "MM-DD" (every year) and must be a real date',
    intervalSelector: () =>
      'each interval declares exactly one of: days of the week, days of the month, weekdays of the month or annual dates',
  },
  cli: {
    usage: () => EN_USAGE,

    process: (subject) => `Process ${subject}`,
    exportedBy: (exporter, version) => `Exported by ${exporter} ${version}`,
    nodes: (count, byType) => `Nodes (${count}): ${byType}`,
    flows: (count) => `Flows (${count}):`,
    defaultFlow: () => '(default)',
    otherProcesses: (ids) => `Other processes in the file, not simulated: ${ids}`,
    problemCounts: (errors, warnings) => `${errors} errors, ${warnings} warnings.`,
    catalogWarnings: (count) => `Catalog warnings (${count}):`,
    errorLabel: () => 'error',
    warningLabel: () => 'warning',

    scenario: (name) => `Scenario ${name}`,
    runHeader: (seed, replications, unit) =>
      `Seed ${seed} · Replications ${replications} · Time unit ${unit}`,
    currency: (currency) => `Currency ${currency}`,
    bottlenecks: () => 'Bottlenecks',
    outcomes: () => 'Outcomes',
    noResourceWait: () => 'No wait for a resource detected.',
    warnings: () => 'Warnings:',

    comparedScenarios: () => 'Compared scenarios',
    timeUnitHeader: (unit) => `Time unit ${unit} (base scenario) · Utilization in %`,
    columnName: () => 'Name',
    columnFile: () => 'File',
    columnSeed: () => 'Seed',
    columnReplications: () => 'Replications',
    baseColumn: (name) => `${name} (base)`,
    significantMark: () => '* significant difference (95% CI without overlap)',

    xlsxSheetSummary: () => 'Summary',
    xlsxSheetElements: () => 'Elements',
    xlsxSheetFlows: () => 'Flows',
    xlsxSheetResources: () => 'Resources',
    xlsxSheetParameters: () => 'Parameters',
    xlsxSheetPercentiles: () => 'Percentiles',
    xlsxSheetComparison: () => 'Comparison',
    xlsxColumnSection: () => 'Section',
    xlsxColumnParameter: () => 'Parameter',
    xlsxColumnValue: () => 'Value',
    xlsxSectionProcess: () => 'Process',
    xlsxSectionOutcomes: () => 'Outcomes',
    xlsxSectionPayroll: () => 'Payroll',
    xlsxSectionRun: () => 'Run',
    xlsxSectionArrivals: () => 'Arrivals',
    xlsxSectionTasks: () => 'Tasks',
    xlsxSectionGateways: () => 'Gateways',
    xlsxSectionCalendars: () => 'Calendars',
    xlsxCapacity: () => 'Capacity',
    xlsxWorkingHours: () => 'Working hours',
    xlsxPayrollCost: () => 'Payroll cost',
    xlsxTotal: () => 'Total',
    xlsxSectionNotes: () => 'Notes',
    xlsxNoteDurations: () => 'Durations',
    xlsxNoteSeconds: () =>
      'Every duration in the Elements and Resources sheets is in seconds, the Busy time column ' +
      'of Resources included, whatever base time unit the scenario declares; the app converts ' +
      'them for display, this workbook does not.',
    xlsxCostPerCase: () => 'Cost per case',
    xlsxNoteCostPerCase: () =>
      'Cost per case is the mean cost of the cases that completed, not Total cost divided by ' +
      'Instances completed: the cost of the cases still in flight is part of Total cost and not ' +
      'of this mean.',
    xlsxNotePayroll: () =>
      'Payroll cost charges availability (capacity x cost per hour x the open hours of the run, ' +
      'busy or idle); the Unit cost of the Resources sheet charges only the hours actually ' +
      'occupied. They are two different questions, not two estimates of one.',
    xlsxDelta: (scenario) => `Delta ${scenario}`,
    xlsxDeltaRelative: (scenario) => `Delta % ${scenario}`,
    xlsxCi95Low: (scenario) => `CI95 low ${scenario}`,
    xlsxCi95High: (scenario) => `CI95 high ${scenario}`,
    xlsxOverlap: (scenario) => `CI95 overlap ${scenario}`,

    docVersion: (version) => `Version ${version}`,
    docDate: (date) => `Date: ${date}`,
    docGeneratedBy: (version) => `Generated by Lila Modeler ${version}`,
    docDescription: () => 'Process description',
    docNoDescription: () => 'The process has no description.',
    docAttributeNoRef: () => 'Attribute without a reference',
    docElements: () => 'Elements',
    docNoLane: () => 'No lane',
    docType: () => 'Type',
    docId: () => 'Id',
    docLane: () => 'Lane',
    docSubprocess: () => 'Sub-process',
    docAttachedTo: () => 'Attached to',
    docDocumentation: () => 'Description',
    docNote: () => 'Note',
    docResponsibilities: () => 'Responsibilities (RACI)',
    docScenario: (name) => `Scenario: ${name}`,
    docResults: () => 'Results',
    docDiagramAlt: () => 'Process diagram',
    docNotInCatalog: (id) => `${id} (not in catalog)`,
    docContents: () => 'Contents',
    docPersonOmitted: () => 'a person (name left out)',
    mapUsedBy: (count, partial) =>
      partial ? `Used by at least ${n(count, 'process', 'processes')}` : count === 0 ? 'Used by no process' : `Used by ${n(count, 'process', 'processes')}`,
    mapMadeBy: (count, partial) =>
      partial ? `Made by at least ${n(count, 'process', 'processes')}` : count === 0 ? 'Made by no process' : `Made by ${n(count, 'process', 'processes')}`,
    mapMadeAndUsedBy: (made, used, partial) => `Made by: ${made}${partial ? '+' : ''} · Used by: ${used}${partial ? '+' : ''}`,
    mapRelationsLeftOut: (count) => `${n(count, 'relation is', 'relations are')} left out (limit 4,000).`,
    docUnknownValue: () => 'a value Lila does not know',

    riskReportTitle: () => 'Risk and control report',
    riskReportNeedsCatalog: () =>
      'The risk and control report needs a repository catalog (a version 3 repository). Nothing was written.',
    riskReportRepository: () => 'Repository',
    riskReportFreeText: () =>
      'Names of persons kept in the catalog are left out. Text written by users (names, descriptions, notes, attributes, diagram labels) is printed as written.',
    riskReportSection: (section) =>
      ({
        summary: 'Summary',
        register: 'Risk register',
        matrix: 'Risk–control matrix',
        controls: 'Controls',
        gaps: 'Coverage gaps',
        unassessed: 'Risks without assessment',
        holders: 'Who holds the owner roles',
      })[section] ?? section,
    riskReportGap: (gap) =>
      ({
        risks: 'Risks without a control',
        elements: 'Elements with a risk and no control',
        controls: 'Controls on no risk',
        references: 'References to a risk or control that does not exist',
      })[gap] ?? gap,
    riskReportColumn: (column) =>
      ({
        measure: 'Measure', value: 'Value', counted: 'What is counted, and from where', number: 'No.', name: 'Name', id: 'Id',
        method: 'Method', risks: 'Risks that list it', missing: 'Missing id', writtenIn: 'Written in', element: 'Element',
        reason: 'Reason', role: 'Role', persons: 'Persons',
      })[column] ?? column,
    riskReportMeasure: (measure) =>
      ({
        risks: 'Risks',
        controls: 'Controls',
        uncontrolled: 'Risks without a control',
        elements: 'Elements with a risk and no control on that element',
        unassessed: 'Risks without assessment',
      })[measure] ?? measure,
    riskReportCounted: (measure) =>
      ({
        risks: 'Risks of the catalog.',
        controls: 'Controls of the catalog.',
        uncontrolled: 'Risks of the catalog that list no control of the catalog.',
        elements: 'Of the elements and processes with a risk reference in the process models, those with no control on the same element.',
        unassessed: 'Of the risks of the catalog, those whose inherent assessment is not placed on a scale.',
      })[measure] ?? measure,
    riskReportOf: (count, examined) => `${count} of ${examined}`,
    riskReportIncomplete: (processes) =>
      `The figures taken from the process models may be incomplete: these processes could not be read: ${processes}.`,
    riskReportNone: () => 'None',
    riskReportNotSet: () => 'Not set',
    riskReportMethod: (token) => {
      const names = new Map([['manual', 'Manual'], ['semi-automated', 'Semi-automated'], ['automated', 'Automated']]);
      return names.get(token) ?? token;
    },
    riskReportReason: (reason) =>
      ({
        outside: 'a value is outside the scale',
        incomplete: 'likelihood or impact is missing',
        'no-scale': 'no scale is set',
        'no-grid': 'the scale has no readable levels',
      })[reason] ?? reason,
    riskReportMatrixKey: () =>
      'An x means that the risk lists the control. The key above each table names the numbered controls; the Controls section describes them.',
    riskReportMatrixTooLarge: (risks, controls) =>
      `The matrix is not drawn: ${risks} risks by ${controls} controls is more than 20,000 cells. The risk register lists the controls of each risk.`,
    riskReportCatalog: (name) => `Catalog: ${name}`,
    riskReportIsPerson: (name) => `${name} (a person)`,
    riskReportUnreadable: (name, slug, message) =>
      `Process "${name}" (${slug}) cannot be read; the figures taken from the process models may be incomplete: ${message}`,
    docUnit: () => 'Unit',
    docExternal: (from) => (from === undefined ? 'external' : `external (from ${from})`),
    docElement: () => 'Element',
    docRoleTotals: () => 'Totals',
    docRoleNoResponsibilities: () => 'This role has no responsibilities in any process.',

    docRisks: () => 'Risks and controls',
    docRiskProcess: () => 'The process',
    docRisk: () => 'Risk',
    docRiskControl: () => 'Control',
    docRiskOwner: () => 'Owner',
    docRiskInherent: () => 'Inherent',
    docRiskResidual: () => 'Residual',
    docRiskControls: () => 'Controls',
    docRiskKind: () => 'Kind',
    docRiskFrequencyHeader: () => 'Frequency',
    docRiskKey: () => 'Key',
    docRiskNotAssessed: () => 'not assessed',
    docRiskNotPlaceable: () => 'not placeable',
    docRiskScaleNotInCatalog: () => 'scale not in catalog',
    docRiskControlKind: (token) => {
      const names = new Map([['preventive', 'Preventive'], ['detective', 'Detective'], ['corrective', 'Corrective']]);
      return names.get(token) ?? token;
    },
    docRiskFrequency: (token) => {
      const names = new Map([
        ['continuous', 'Continuous'], ['per-event', 'Per event'], ['daily', 'Daily'], ['weekly', 'Weekly'],
        ['monthly', 'Monthly'], ['quarterly', 'Quarterly'], ['yearly', 'Yearly'], ['ad-hoc', 'Ad hoc'],
      ]);
      return names.get(token) ?? token;
    },
    docRiskMore: (count) => `and ${count} more`,
    docRiskTruncated: (count) =>
      `Truncated: ${count} more risk and control ${count === 1 ? 'row is' : 'rows are'} not listed.`,

    manualProcessCount: (included, total) => `Processes included: ${included} of ${total} in the repository.`,
    manualPersonsLeftOut: () =>
      'Names of persons kept in the catalog are left out. Text written by users (names, descriptions, notes, attributes, diagram labels) is printed as written.',
    manualNoRasterizer: () => 'This Word manual has no diagrams. The HTML manual and the app include them.',
    manualDiagramAlt: (process) => `Diagram of ${process}`,
    manualScale: (percent) => `The diagram is printed at ${percent} % of its size.`,
    manualNoDiagram: () => 'This process has no diagram.',
    manualNotDrawable: () => 'The diagram of this process could not be drawn.',
    manualRasterFailed: () => 'The diagram of this process could not be turned into a picture.',
    manualTooLarge: () => 'The diagram of this process was left out: the pictures of the manual would be too large.',
    manualUnreadable: () => 'This process could not be read.',
    manualNoDescriptions: () => 'The descriptions and references of this process could not be read.',
    manualNotSimulated: (count) =>
      `${count === 1 ? '1 element of this model is' : `${count} elements of this model are`} not described: Lila does not simulate ${count === 1 ? 'it' : 'them'}.`,
    manualOtherProcesses: () => 'This model holds more than one process: only the simulated one is described.',
    manualNote: (process, note) => `${process}: ${note}`,
    manualRelation: () => 'Relation',
    manualProcess: () => 'Process',
    manualCalls: () => 'Calls',
    manualCalledBy: () => 'Called by',
    manualOutside: (activity) => `${activity}: no process of this repository`,
    manualCallsHeading: () => 'Calls between processes',
    manualElementType: (local) => (Object.hasOwn(ELEMENT_TYPES, local) ? ELEMENT_TYPES[local]! : 'Element'),
    manualRefKind: (kind) => (Object.hasOwn(REF_KINDS_WORDS, kind) ? REF_KINDS_WORDS[kind] : kind),
    manualUnlisted: (count) => (count === 1 ? '1 element without a name or details is not listed.' : `${count} elements without a name or details are not listed.`),
    manualUnnamed: (type) => `an unnamed element (${type})`,
    manualUnnamedAttribute: () => 'Attribute without a name',
    manualUnnamedProcess: () => 'Process without a name',
    manualTitle: () => 'Repository manual',
    manualUnknownProcess: (slug) => `The repository has no process "${slug}".`,
    manualNoProcess: () => 'No process was chosen.',
    manualAnnex: (type) => (Object.hasOwn(MANUAL_TYPES, type) ? MANUAL_TYPES[type][0] : type),
    manualObjectType: (type) => (Object.hasOwn(MANUAL_OBJECT_TYPES, type) ? MANUAL_OBJECT_TYPES[type] : type),
    manualCount: (type, count) => `${count} ${Object.hasOwn(MANUAL_TYPES, type) ? MANUAL_TYPES[type][count === 1 ? 1 : 2] : type}`,
    manualColumn: (column) => (Object.hasOwn(MANUAL_COLUMNS, column) ? MANUAL_COLUMNS[column] : column),
    manualObjectsHeading: () => 'Catalog objects of this process',
    manualOmitted: (counts) => `Left out because no included process reaches them: ${counts}.`,
    manualNothingOmitted: () => 'No catalog object was left out.',
    manualNoCatalog: () => 'This project has no catalog objects, so the manual has no annexes.',
    manualIncomplete: (processes) => `These lists may be incomplete: the catalog references of these processes could not be read: ${processes}.`,
    manualOtherUses: (count) => (count === 1 ? '1 other process' : `${count} other processes`),
    manualUncounted: (processes) => `The counts of other processes may be too low: these processes could not be read: ${processes}.`,
    manualAttached: (mediaType, size) => `Attached file: ${mediaType}, ${size}`,
    manualBytes: (size) => `${size} bytes`,
    manualKpiHeading: () => 'KPIs of this process',
    manualKpiValues: (date) => `KPI values on ${date}`,
    manualKpiRun: (scenario, replications) => `scenario ${scenario}, ${replications === 1 ? '1 replication' : `${replications} replications`}`,
    manualKpiUndated: () => 'date not recorded',
    manualKpiNoElement: () => 'an element that is not in the model',
    manualKpiOnlyElsewhere: () => 'its only entries are at places outside the processes of this manual',
    manualKpiElsewhere: (count) =>
      `${count === 1 ? '1 row is' : `${count} rows are`} not listed: of places in processes this manual does not include.`,
    manualKpiDirection: (token) => {
      const names = new Map([['higher', 'Higher is better'], ['lower', 'Lower is better'], ['target', 'On target']]);
      return names.get(token) ?? token;
    },
    manualKpiSource: (token) => {
      const names = new Map([['manual', 'Manual'], ['simulated', 'Simulated'], ['observed', 'Observed']]);
      return names.get(token) ?? token;
    },

    chartUtilization: () => 'Utilization by resource (%)',
    chartInstances: () => 'Instances started by task',
    chartPercentiles: (unit) => `Cycle and wait time percentiles (${unit})`,
    chartCycle: () => 'Cycle time',
    chartWait: () => 'Wait time',
    chartHistogram: (unit) => `Cycle time per case (${unit})`,
    chartHistogramSub: (cases, replications) =>
      replications > 1 ? `${cases} completed cases of replication 1 of ${replications}` : `${cases} completed cases`,
    chartValue: (label, text) => `${label}: ${text}`,
    chartNoValue: () => '-',
    chartCases: (n) => (n === 1 ? '1 case' : `${n} cases`),
    chartCasesAxis: () => 'Cases',
    chartUnit: (unit) => (unit === 'day' ? 'd' : unit),

    mixedTimeUnit: (unit, others) =>
      `the scenarios do not share baseTimeUnit; the whole table uses ${unit}, the one of the base ` +
      `scenario. Declaring another one: ${others}.`,
    differentSeeds: (seeds) =>
      `the scenarios run with different seeds (${seeds}): the common random numbers (R-DET-3) are ` +
      'lost and the deltas mix the effect of the change with the one of the sampling. ' +
      'Use --seed to force the same seed on all of them.',
    fewReplications: (label) =>
      `${label} ran without at least two complete replications; without a 95% CI there is no ` +
      'significance mark possible for that scenario.',
    moreWarnings: (count) =>
      count === 1
        ? '(+1 more warning with the same code)'
        : `(+${n(count, 'more warning', 'more warnings')} with the same code)`,

    invalidJson: (file, detail) => `${file}: invalid JSON: ${detail}`,
    invalidScenarioLabel: () => 'invalid scenario:',
    missingModel: (file) => `${file}: the resolved scenario does not declare model.`,
    missingRun: (file) => `${file}: the resolved scenario does not declare run.`,
    temporaryFileClosed: (file) => `temporary file already closed: ${file}`,
    cannotWrite: (target) => `cannot write ${target}: a directory with that name exists.`,

    commandError: (command, body) => `lila ${command}: ${body}`,
    unknownCommand: (command) => `lila: unknown command "${command}".`,
    integerRequired: (option, raw) => `--${option} requires an integer; got "${raw}".`,
    safeIntegerRequired: (option, raw) => `--${option} requires a safe integer; got "${raw}".`,
    minimumIntegerRequired: (option, minimum, raw) =>
      `--${option} requires an integer >= ${minimum}; got "${raw}".`,
    expectedPositionals: (expected) => `expected ${expected}.`,
    bpmnPath: () => 'one .bpmn or .lila path',
    runPaths: () => 'a <model.bpmn|project.lila> and a <scenario>',
    comparePaths: () => 'a <model.bpmn|project.lila> and at least two scenarios <a> <b>',
    missingBpmnPath: () => 'the path of the .bpmn or .lila file is missing.',
    modelMismatch: (modelPath, scenarioModel) =>
      `the positional model (${modelPath}) does not match scenario.model (${scenarioModel}).`,
    modelMismatchIn: (modelPath, scenarioModel, file) =>
      `the positional model (${modelPath}) does not match scenario.model (${scenarioModel}) in ${file}.`,
    mcpNoArguments: () => 'it takes no arguments.',
    mcpMissingPackage: (packageName) =>
      `the package ${packageName} is missing. Install it next to the engine, or run \`npx -y ${packageName}\`; in the repo, \`npm ci && npm run build\` from the root.`,
    invalidLang: (value, accepted) => `lila: --lang only accepts: ${accepted}; got "${value}".`,
    missingLangValue: (accepted) => `lila: --lang requires a value: ${accepted}.`,

    lilaProcessRequired: (file, slugs) =>
      `${file} holds several processes (${slugs}): choose one with --process <slug> (\`process\` in MCP).`,
    lilaUnknownProcess: (file, slug, slugs) => `${file} has no process "${slug}"; its processes are: ${slugs}.`,
    processOnlyForLila: () => 'a process slug only applies when the model is a .lila file.',
    encodingAssumed: (file: string) =>
      `warning: "${file}" is not UTF-8 and declares no encoding; it was read as Windows-1252. Check the accented names.`,
    encodingMismatch: (file: string, declared: string, readAs: string) =>
      `warning: "${file}" declares the encoding ${declared}, which does not match its bytes; it was read as ${readAs}. Check the accented names.`,
    encodingReplaced: (file: string, readAs: string) =>
      `warning: "${file}" has bytes that are not valid ${readAs}; they were replaced by U+FFFD. Check the names.`,
    lilaChecksum: (entry) => `the .lila archive is damaged: ${entry} does not match its checksum. Nothing was changed. Open a backup or a recovery copy, or ask for the file again. To rescue the other files: unzip a copy, remove from the folder that file and any other that unzip reports as damaged, and open the folder as a project (if it does not open, try each folder inside "processes").`,
    lilaInflated: () => 'the file says it would take 2 GiB or more once unpacked, which is the limit of a .lila. It was not changed. It can be unzipped with any ZIP tool and the folder opened as a project, which has no such limit.',
    lilaNewerVersion: (file, version) =>
      `nothing was written: ${file} declares format version ${version}, which this version of Lila Modeler cannot read (a newer one may have written it). Choose another name.`,
    lilaUnreadable: (file, detail) => `${file} cannot be opened as a .lila project: ${detail}`,
    lilaScenarioNotFound: (name, slug, file, available) =>
      `there is no file "${name}" and no scenario of that name in process "${slug}" of ${file}; ` +
      (available === '' ? 'that process has no scenarios.' : `its scenarios are: ${available}.`),
    lilaScenarioUnknown: (name, slug, file, available) =>
      `there is no scenario "${name}" in process "${slug}" of ${file}; ` +
      (available === '' ? 'that process has no scenarios.' : `its scenarios are: ${available}.`),
    lilaScenarioAmbiguous: (name, matches) =>
      `several scenarios are named "${name}": ${matches}. Use the file name instead.`,
    lilaScenarioEntryName: (name) =>
      `"${name}" is not a scenario name inside a .lila: use a flat <name>.scenario.json, without folders.`,
    lilaBusy: (file) =>
      `another program is saving ${file} right now; nothing was written. Try again in a moment.`,
    lilaScenarioNotUtf8: (file, entry) =>
      `"${entry}" in ${file} is not UTF-8, so this change would replace its original characters with unreadable ones; nothing was written. Replace every unreadable character in the same change, or unzip the .lila, convert that file to UTF-8 and zip it again.`,
    scenarioNotUtf8: (file) =>
      `"${file}" is not UTF-8, so this change would replace its original characters with unreadable ones; nothing was written. Convert that file to UTF-8, or replace every unreadable character in the same change.`,
    manifestNotUtf8: (file) =>
      `"${file}" is not UTF-8, so this change would replace its original characters with unreadable ones; nothing was written. Convert that file to UTF-8.`,
    lilaManifestNotUtf8: (file) =>
      `"lila-project.json" in ${file} is not UTF-8, so this change would replace its original characters with unreadable ones; nothing was written. Unzip the .lila, convert that file to UTF-8 and zip it again.`,
    scenarioHoldsUnreadable: (file) =>
      `"${file}" holds unreadable characters (U+FFFD): what it was made from has them in place of the original ones, which are not in this file. Correct them by hand.`,
    lilaModelNotUtf8: (file, entry) =>
      `"${entry}" in ${file} is not UTF-8, so this change would replace its original characters with unreadable ones; nothing was written. Convert that model to UTF-8 and import it again with "lila process import --replace", or open the project in the app, correct the names and save.`,
    lilaReadOnly: (file) =>
      `${file} is read-only; nothing was written. Make it writable, or save to another file.`,
    lilaLeftover: (file, path, kind, reason) =>
      `nothing was written to ${file}: an earlier save was interrupted and ` +
      (kind === 'folder'
        ? `the folder ${path} cannot be listed (${reason}) to look for what it left. Give yourself permission to read it, or save somewhere else, `
        : `the temporary file it left cannot be removed: ${path} (${reason}). Close any program that has it open or delete it by hand, `) +
      'then try again after 10 seconds.',
    lilaBrokenLink: (file) =>
      `${file} is a symbolic link that leads to no file; nothing was written. Point it at an existing file, or remove the link.`,
    lilaChangedOnDisk: (file) =>
      `${file} changed on disk while this call was working on it; nothing was written. Try again.`,

    exportNeedsLila: (file) => `${file} is not a .lila project or a project folder (one with lila-project.json): an export is read from one of them.`,
    reportNeedsLila: (file) => `${file} is not a .lila project: the manual and the risk report are exported from one.`,
    exportVersionUnknown: (id, slug, file, versions) =>
      `process "${slug}" of ${file} has no version "${id}"; ` + (versions === '' ? 'it has no versions.' : `its versions are: ${versions}.`),
    exportVersionWithRun: () =>
      'a saved version holds no run: pass --version without --run, --scenario or --overlay (`version` without `run`, `scenario` or `overlay` in MCP).',
    exportVersionNeedsProject: () => 'a version only applies to a .lila project or a project folder.',
    exportVersionNeedsKind: () => '--version only applies to export diagram and export doc.',
    exportRunUnknown: (id, slug, file, runs) =>
      `process "${slug}" of ${file} has no run "${id}"; ` + (runs === '' ? 'it has no stored runs.' : `its runs are: ${runs}.`),
    exportNoRun: (file, slug, scenario) =>
      `process "${slug}" of ${file} has no stored run${scenario === '' ? '' : ` of ${scenario}`}. ` +
      'Simulate it with `lila run <file> <scenario> --save` (`saveRun` in MCP), or in Lila Modeler and save the project.',
    exportNoCurrentRun: (file, slug, runs) =>
      `process "${slug}" of ${file} has no run of its current model and scenario; older runs: ${runs}. ` +
      'Pass one by id (--run, `run` in MCP) or simulate again (`lila run … --save`).',
    exportRunAmbiguous: (file, slug, scenarios) =>
      `process "${slug}" of ${file} has current runs of several scenarios (${scenarios}): ` +
      'choose one with --scenario (`scenario` in MCP) or pass a run id.',
    exportRunStale: (id, slug, file) =>
      `run "${id}" of process "${slug}" of ${file} is of an older model or scenario: the document would ` +
      'mix today\'s model with old results. Export its results instead, or simulate again.',
    exportNoDiagram: () => 'The model has no diagram (BPMN DI): the document goes without one.',
    reservedModelId: (element) => `The ${element} has the id "__proto__", which is reserved: rename it in the tool that wrote the file.`,
    exportDiagramNone: () =>
      'the model has no diagram (BPMN DI) to draw. Lay it out with edit_process (layout: true, lila process edit), or draw it in a BPMN editor; put_process_bpmn and create_project lay out a model they receive without one.',
    exportDiagramUnreadable: (detail) =>
      `the model has no diagram (BPMN DI) to draw, and none can be laid out for it: bpmn-moddle cannot read the model whole (${detail}), so laying it out would lose that content. Add the diagram in a BPMN editor.`,
    exportDocxNoDiagram: () =>
      'The Word document has no diagram: Word needs a PNG and the engine has no rasteriser. The HTML document has it.',
    exportDocumentNoRun: () => 'No current run: the document has the model and no results.',
    exportDocxNoCharts: () =>
      'The Word document has no charts: Word needs a PNG and the engine has no rasteriser. The HTML document has them.',
    exportNoHistogram: () => 'The cycle time histogram is left out: a stored run keeps no per-case times.',
    exportPercentilesNotReproduced: () =>
      'The per-element wait percentiles are left out: the run\'s stored inputs do not reproduce its stored results (a cancelled run, or another engine version or platform, which can change the last digit).',
    exportPercentilesFailed: (reason) =>
      `The per-element wait percentiles are left out: simulating the run's stored inputs again failed: ${reason}`,
    exportSameTarget: (target) => `two of the outputs name the same file, ${target}; nothing was written.`,
    exportWriteFailed: (target, code) =>
      `cannot write ${target}: ${code === 'ENAMETOOLONG' ? 'the name is too long' : `the system refused it (${code})`}.`,
    exportAlreadyWritten: (files) => `Already written: ${files}.`,
    exportTargetExists: (target) => `${target} already exists; nothing was written. Pass --force (\`overwrite\` in MCP) to replace it.`,
    exportNotDirectory: (path) => `cannot write into ${path}: it is a file, not a directory.`,
    exportNotRegular: (target) => `cannot write ${target}: it is not a regular file (a device, a pipe or a socket); nothing was written.`,
    exportUnknownKind: (kind) => `unknown export "${kind}": expected diagram, doc, results, map, manual or risk-report.`,
    exportPaths: () => 'diagram|doc|results|map|manual|risk-report and a <model.bpmn|project.lila>',
    exportInvalidFormat: (value, accepted) =>
      value === '' ? `choose a format with --format: ${accepted}.` : `--format only accepts: ${accepted}; got "${value}".`,
    exportOutRequired: (kind) => `lila export ${kind} needs --out <path>.`,
    exportTargetIsSource: (target) =>
      `${target} is the file being exported; nothing was written. Choose another destination.`,
    exportTargetInProject: (target) =>
      `${target} is a file of the project being exported; nothing was written. Choose another destination.`,
    exportFolderUnreadable: (folder, code, reason) =>
      `${folder} cannot be read as a project folder (${code}): ` +
      (reason === 'model'
        ? 'a model.bpmn is missing.'
        : reason === 'link'
          ? 'a model or a process folder is a symbolic link, which is not followed.'
          : 'lila-project.json is broken, a symbolic link or of a version this build does not read.'),
    exportFileNeeded: (path) => `"${path}" ends with a slash; name the file to write.`,
    exportRunAndScenario: () =>
      'a run id already says which scenario: pass --run <id> or --scenario (`run` or `scenario` in MCP), not both.',
    exportProcessNeedsProject: () => 'a process slug only applies to the diagram of a .lila project or a project folder.',
    exportOverlayNeedsLila: (file) =>
      `${file} is not a .lila project or a project folder: an overlay colours the diagram with a stored run, and is drawn only from one of them.`,
    exportOverlayNoRun: (overlay, detail) => `overlay "${overlay}" needs a stored run: ${detail}`,
    exportRunNeedsOverlay: () =>
      'a run (--run or --scenario, `run` or `scenario` in MCP) only applies to the diagram with an overlay: pass --overlay bottlenecks|heatmap.',
    exportInvalidOverlay: (value) => `--overlay only accepts: bottlenecks, heatmap; got "${value}".`,
    exportOverlayWait: (wait) => `Wait ${wait}`,
    exportOverlayBottleneck: () => 'BOTTLENECK',
    saveRunNeedsLila: () => 'saving the run (--save, `saveRun` in MCP) needs a .lila model.',
    saveRunNeedsArchiveScenario: (scenario) =>
      `saving the run needs a scenario of the .lila, and "${scenario}" is not one: name a scenario of the process.`,
    lilaRunStale: (file, scenario) =>
      `the model or the scenario ${scenario} of ${file} changed while the simulation ran; the run was not saved. Run it again.`,
    runSaved: (id, file, slug) => `Run ${id} saved in ${file} (process ${slug}).`,
    outlineInvalid: (detail) => `the outline is invalid:\n${detail}`,
    outlineDuplicateId: (id) => `id "${id}" is used more than once (steps, starts and boundary events share one set of ids).`,
    outlineBadId: (id) => `id "${id}" is not a valid BPMN id (letters, digits, "_", "-" and ".", not starting with a digit).`,
    outlineProtoId: (id) => `id "${id}" is reserved and cannot be used.`,
    outlineReservedId: (id) => `step id "${id}" clashes with an id Lila generates (start, end, flows, lanes, diagram); rename the step.`,
    outlineDuplicateLane: (lane) => `lane "${lane}" is listed more than once.`,
    outlineUnknownLane: (step, lane) => `step "${step}": lane "${lane}" is not in "lanes".`,
    outlineStartUnknownLane: (start, lane) => `start "${start}": lane "${lane}" is not in "lanes".`,
    outlineFromWithoutStarts: (step) => `step "${step}": "from" names start events, so it needs "starts".`,
    outlineUnknownStart: (step, start) => `step "${step}": "${start}" is not the id of a start in "starts".`,
    outlineStartUnused: (start) => `start "${start}" leads nowhere: name it in the "from" of the step it leads to.`,
    outlineStartManySteps: (start, steps) =>
      `start "${start}" is in the "from" of several steps (${steps}); a start leads to one step. Put a gateway after it, or add a start.`,
    outlineUnknownTarget: (step, target) => `step "${step}": "${target}" is not the id of a step.`,
    outlineBranchesNeedGateway: (step, type) => `step "${step}": "branches" needs a gateway (xor, or, and, eventGateway), not ${type}.`,
    outlineBranchTarget: (step) => `step "${step}": each branch needs either "to" (a step id) or "end": true.`,
    outlineBoundaryTarget: (boundary) => `boundary "${boundary}" needs exactly one of "to" (a step id) and "end".`,
    outlineManyDefaults: (step) => `gateway "${step}": only one branch can be the default ("default": true).`,
    outlineEventGatewayTarget: (step, target) =>
      `event gateway "${step}": every way out goes to a timer or message step, and "${target}" is not one (an end, a task or a gateway cannot follow it).`,
    outlineEventTargetWaysIn: (target, gateway, waysIn) =>
      `step "${target}" follows the event gateway "${gateway}", so that must be its only way in; it has ${waysIn}. Check "next", "to", "from" and the step before it in the list.`,
    outlineMessageNeedsEventGateway: (step) => `step "${step}": a message step only goes after an event gateway, as one of its branches.`,
    outlineDuplicateData: (step, name, direction) => `step "${step}": data "${name}" (${direction}) is listed more than once.`,
    outlineDuplicateNote: (step, text) => `step "${step}": the note "${text}" is listed more than once.`,
    outlineManyNextNeedGateway: (step) => `step "${step}": several "next" steps need a gateway (xor, or, and); add one.`,
    outlineEndWithNext: (step) => `step "${step}": "end" cannot be combined with "next" or "branches".`,
    outlineFieldNotApplicable: (step, field, type) => `step "${step}": "${field}" does not apply to a${/^[aeioux]/i.test(type) ? 'n' : ''} ${type}.`,
    outlineProbabilityOnAnd: (step) => `step "${step}": a parallel gateway (and) takes every branch; "probability" does not apply.`,
    outlineProbabilitySum: (step, sum) => `step "${step}": the branch probabilities add up to ${sum}, more than 1.`,
    outlineBadDuration: (step, text) =>
      `step "${step}": duration "${text}" is not a distribution. Write a number of seconds, "20m", "normal(20m, 5m)", "triangular(1m, 2m, 5m)", "exponential(mean=4m)" or a scenario distribution object.`,
    outlineBpmnInvalid: (detail) => `the process built from the outline does not validate:\n${detail}`,
    outlineNoProcess: () => 'the BPMN has no process.',
    outlineUnsupported: (id, type) => `${id} (${type}) has no outline equivalent and was left out.`,
    outlineLostFlow: (id) => `${id}: a flow to or from an element the outline left out was dropped.`,
    outlineStartManyFlows: (start, flows) =>
      `start event ${start} has several outgoing flows; an outline start leads to one step, so these were left out: ${flows}.`,
    outlineDroppedTrigger: (id, definitions) => `${id}: the outline has no ${definitions}; it is read as a plain event.`,
    outlineUnknownKey: (key) => `unknown field "${key}".`,
    outlineNotObject: () => 'must be an object.',
    outlineNotText: () => 'must be a non-empty text.',
    outlineNotTextList: () => 'must be a list of non-empty texts.',
    outlineNotList: () => 'must be a non-empty list.',
    outlineNotBoolean: () => 'must be true or false.',
    outlineNotProbability: () => 'must be a number between 0 and 1.',
    outlineNotQuantity: () => 'must be a whole number of at least 1.',
    outlineNoSteps: () => 'must be a non-empty list of steps.',
    outlineBadType: (value, accepted) => `"${value}" is not a step type; use one of ${accepted}.`,
    outlineBadNext: () => 'must be a step id or a list of step ids.',
    outlineBadFrom: () => 'must be a start id or a list of start ids.',
    outlineBadEnd: () => 'must be true, false or "terminate".',
    outlineBadChoice: (accepted) => `must be one of ${accepted}.`,
    outlineBadResource: () => 'must be a resource name or {"name", "quantity"}.',
    outlineBadSelection: () => 'must be "and" (every resource) or "or" (any one of them).',
    outlineNoWayOut: (step) => `from step "${step}" no path reaches an end: a case that gets here would loop forever. Give the loop an exit.`,
    outlineLayoutFailed: (detail) => `the automatic layout failed on this outline (${detail}). Try listing the branches in the order their steps appear.`,
    outlineXorAndJoin: (join, split) =>
      `parallel join "${join}" waits for branches of the exclusive gateway "${split}", which only ever takes one: cases would wait there forever. Use an xor (or or) join.`,
    outlineDroppedPools: (names) => `other pools are not part of the outline and were left out: ${names}.`,
    outlineDroppedMessageFlows: (count) => `${n(count, 'message flow is', 'message flows are')} not part of the outline and ${count === 1 ? 'was' : 'were'} left out.`,
    outlineDroppedEventNames: (events) => `end events are implicit in an outline; their names were left out: ${events}.`,
    outlineDroppedArtifacts: (count) => `${n(count, 'annotation, group or association is', 'annotations, groups or associations are')} not part of the outline and ${count === 1 ? 'was' : 'were'} left out.`,
    outlineDroppedDefaults: (ids) => `default-flow marks out of anything but an xor or an or, and broken ones, are not part of the outline and were left out: ${ids}.`,
    outlineDroppedFlowNames: (flows) => `the names of flows out of a start event are not part of the outline and were left out: ${flows}.`,
    outlineMergedNotes: (notes) => `text annotations that repeat a note of the same step were read once: ${notes}.`,
    outlineDroppedTimerExpressions: (ids) =>
      `timer expressions in the BPMN are not part of the outline (durations live in the scenario) and were left out: ${ids}.`,
    outlineDroppedProbabilities: (flows) =>
      `branch probabilities the outline cannot carry (not out of an xor or an or, or an xor's adding up to more than 1) were left out: ${flows}.`,
    outlineScenarioOutside: (kinds) =>
      `the scenario's ${kinds.split(',').map((k) => ({ arrivals: 'arrivals', calendars: 'calendars', costs: 'costs', capacities: 'resource capacities and types', conditions: 'conditional routing' } as Record<string, string>)[k] ?? k).join(', ')} are not part of the outline; they stay in the scenario, which this reading does not change.`,
    processSlugNewFile: (slug, derived) =>
      `a new .lila holds one process, whose slug comes from its name ("${derived}"), so it cannot be "${slug}". Leave the slug out, or set a name that gives it.`,
    outlineFileUnreadable: (file, detail) => `cannot read the outline ${file}: ${detail}`,
    processNotLila: (file) => `${file} is not a .lila file.`,
    processBadSlug: (slug) => `"${slug}" is not a valid process slug (lowercase letters, digits and hyphens).`,
    processExists: (slug, file) => `${file} already has a process "${slug}"; nothing was written. Choose another name or slug.`,
    processCreated: (name, slug, file, steps, lanes, newFile) =>
      `Created process "${name}" (${slug}) in ${newFile ? 'the new file ' : ''}${file}: ${n(steps, 'step', 'steps')}, ${n(lanes, 'lane', 'lanes')}, base scenario as-is.scenario.json.`,
    processDryRun: (name, slug, file, steps, lanes, newFile) =>
      `Dry run: would create process "${name}" (${slug}) in ${newFile ? 'the new file ' : ''}${file}: ${n(steps, 'step', 'steps')}, ${n(lanes, 'lane', 'lanes')}. Nothing was written.`,
    processUnknownSubcommand: (sub) => `unknown subcommand "${sub}"; use create, show, edit, annotate, raci, export-bpmn, import, attribute or version.`,
    processMissingOption: (option) => `missing ${option}.`,
    processShowHeader: (name, slug) => `Process "${name}" (${slug})`,
    processShowLanes: (lanes) => `Lanes: ${lanes}`,
    editInvalid: (detail) => `the edit was refused; nothing was changed:\n${detail}`,
    editBpmnInvalid: (detail) => `the edited process would not validate; nothing was changed:\n${detail}`,
    editContentLoss: (detail) => `the model has content the BPMN reader cannot write back, so editing it would lose it: ${detail}`,
    lossDuplicateId: (id, tag, line) =>
      `line ${line}: <${tag}> repeats the id "${id}" of an earlier element, and the id is the only key of an element; give one of the two an id of its own (and point at it the references meant for it)`,
    lossReservedId: (id, tag, line) =>
      `line ${line}: the id "${id}" of <${tag}> is reserved and cannot be used; rename it, and the references to it`,
    lossIllegalId: (id, tag, line) =>
      `line ${line}: the id "${id}" of <${tag}> is not an XML name; rename it, and the references to it, to start with a letter or "_" and use only letters, digits, "_", "-" and "."`,
    lossStrayText: (text, line) =>
      `line ${line}: the text "${text}" stands where BPMN has no text; remove it, or move it into a <documentation> element`,
    lossMisplaced: (tag, line, anchor) =>
      `<${tag}> (line ${line}) is not BPMN and was kept as it is inside ${anchor === '' ? 'the document' : `"${anchor}"`}, which this change rebuilds; leave ${anchor === '' ? 'it' : `"${anchor}"`} out of the change, or remove <${tag}> from the model first`,
    lossMixedContent: (tag, parent, line) =>
      `line ${line}: <${tag}> stands in the middle of the text of <${parent}>, where BPMN has text only, and its place in that text cannot be kept; write it as text (&lt;${tag}&gt;…) or put the text in a CDATA section`,
    lossTwinAttribute: (attributes, tag, line) =>
      `line ${line}: <${tag}> has two attributes that differ only in their prefix (${attributes}), and the BPMN reader keeps one of them; rename or remove one`,
    lossPrefixedAttribute: (attribute, element) =>
      `the attribute ${attribute} of "${element}" is not BPMN and would be written without its prefix; remove it, write it without the prefix, or give it a namespace of its own`,
    lossDanglingRef: (property, ref, element) =>
      `"${element}" refers to "${ref}" (${property}), an id no element has, and what this change makes of "${element}" has no place for that reference; remove the reference from the model first, or leave "${element}" out of the change`,
    lossListAttribute: (tag, id, line) =>
      `line ${line}: <${tag}>${id === '' ? '' : ` "${id}"`} writes its list "options" as an XML attribute, which cannot be kept; put one <lila:option value="…"/> element inside it for each option`,
    lossIriEntity: (entity, line) =>
      `line ${line}: a namespace IRI uses the entity "${entity}", which is not one of XML's own and a write does not keep; put the IRI in full in that declaration`,
    lossName: (name) =>
      `"${name}" would be lost when the file is written; see whether it stands where BPMN does not allow it, or twice where it allows one`,
    lossNamespaces: (name, iri) =>
      `${name === undefined ? 'the namespaces of this file cannot be kept by a write' : `"${name}" (${iri || 'no namespace'}) would not keep its namespace in a write`}; declare each namespace once, with its own prefix, on the root element`,
    lossOther: (detail) => `${detail} (the BPMN reader would drop this content; remove or correct it in the file)`,
    prefixInUse: (prefix, iri) => `this file uses the prefix "${prefix}" for ${iri}, so it cannot be written.`,
    unreadableContentMissing: () => 'the content of this version is not in this copy.',
    unreadableNotXml: () => 'the diagram is not XML, or is cut short.',
    unreadableNoDefinitions: () => 'the file is XML but not a BPMN diagram.',
    unreadableTooDeep: () => 'the diagram has content nested more than 200 levels deep.',
    editUnknownId: (id) => `"${id}" is not the id of an element of the model.`,
    editNotAStep: (id, type) => `"${id}" is a ${type}, not a step (task, gateway, event or sub-process).`,
    editOtherProcess: (id, process) => `"${id}" is not in the process being edited (${process}).`,
    editBadId: (id) => `"${id}" is not a valid BPMN id (letters, digits, "_", "-" and ".", not starting with a digit).`,
    editIdTaken: (id) => `id "${id}" is already used in the model.`,
    editAfterAndBetween: () => 'use either "after" or "between", not both.',
    editAfterAndBefore: () => 'use either "after" or "before", not both.',
    editBeforeOrAfter: () => 'give "before" or "after": the lane it goes next to.',
    editAfterEnd: (id) => `"${id}" is an end event: nothing can follow it. Use "between" with the step before it.`,
    editAfterAmbiguous: (id, count) =>
      `"${id}" has ${count} outgoing flows, so "after" is ambiguous; use "between": ["${id}", "<next step id>"].`,
    editNoFlowBetween: (from, to) => `there is no flow from "${from}" to "${to}".`,
    editOtherContainer: (from, to) => `"${from}" and "${to}" are not in the same process or sub-process.`,
    editFromEnd: (id) => `"${id}" is an end event: no flow can leave it.`,
    editToStart: (id) => `"${id}" is a start or boundary event: no flow can arrive at it.`,
    editProbabilityNeedsChoice: (id) =>
      `"probability" only applies to a flow out of an exclusive (xor) or inclusive (or) gateway; "${id}" is not one.`,
    editNeedsScenario: (field, scenario) =>
      `"${field}" goes into the base scenario ${scenario}, and this process has none; set it with patch_scenario instead.`,
    editRemoveAmbiguous: (id, incoming, outgoing) =>
      `cannot remove "${id}": with ${n(incoming, 'incoming flow', 'incoming flows')} and ${n(outgoing, 'outgoing flow', 'outgoing flows')} it is not clear how to reconnect them. Remove or reconnect its flows first.`,
    editRemoveBoundary: (id, boundaries) => `cannot remove "${id}": boundary events are attached to it (${boundaries}); remove them first.`,
    editCannotRemove: (id, type) =>
      `"${id}" is a ${type}; only steps, sequence flows, boundary events and artifacts (text annotations, data objects and stores, groups, associations) can be removed.`,
    editLaneHasSubLanes: (lane, children) => `lane "${lane}" has sub-lanes (${children}); remove them first.`,
    editLaneNotEmpty: (lane, nodes) => `lane "${lane}" holds ${nodes}; give "moveStepsTo": the lane that takes them.`,
    editLaneTargetNotLeaf: (lane, children) => `lane "${lane}" has sub-lanes (${children}); nodes go to a lane without sub-lanes.`,
    editLaneSameTarget: (lane) => `"moveStepsTo" is the lane being removed ("${lane}"); name another lane.`,
    editLaneNotSibling: (lane, other) => `lanes "${lane}" and "${other}" are not in the same lane set; a lane moves only among its siblings.`,
    editLaneSelf: (lane) => `lane "${lane}" cannot go next to itself.`,
    editNoNote: (step, text, notes) =>
      `"${step}" has no text annotation "${text}"${notes === '' ? '' : `; its annotations are: ${notes}`}.`,
    editNoDataObject: (name, names) =>
      `the process has no data object named "${name}"${names === '' ? '' : `; its data objects are: ${names}`}.`,
    editDataNotConnected: (name, step) => `data object "${name}" is not connected to "${step}".`,
    editBoundaryNeedsActivity: (id, boundaries) =>
      `"${id}" has boundary events attached (${boundaries}); only a task, call activity or sub-process can hold them.`,
    editNotOneEnd: (id, ends) =>
      `"${id}" is neither an end event nor a step that leads to exactly one (${ends === '' ? 'it leads to none' : `it leads to ${ends}`}); give the id of the end event.`,
    editLaneUnknown: (lane, lanes) =>
      lanes === '' ? `there is no lane "${lane}": the process has no lanes; add one with addLane.` : `there is no lane "${lane}"; the lanes are: ${lanes}.`,
    editLaneAmbiguous: (lane, ids) => `several lanes are named "${lane}" (${ids}); use the lane id.`,
    editLaneOutsideProcess: (id) => `"${id}" is inside a sub-process, which has no lanes.`,
    editProbabilityNote: (gateway, scenario, sum, flows) =>
      `gateway "${gateway}": the probabilities of its outgoing flows in ${scenario} now add up to ${sum}; adjust them with patch_scenario, one {"op": "replace", "path": "/elements/<flow>/probability", "value": …} per flow of ${flows}.`,
    editScenarioRemoved: (scenario, id, removed) =>
      `${scenario}: removed elements.${id} ${removed}, which no longer applies to the model; patch_scenario can put it back on another element.`,
    editScenarioBroken: (detail) => `the edit would leave a scenario that does not simulate; nothing was changed:\n${detail}`,
    editPositionAfter: (id) => `after "${id}"`,
    editPositionBetween: (from, to) => `between "${from}" and "${to}"`,
    editPositionAlone: () => 'unconnected',
    editPositionLane: (lane) => `in lane "${lane}"`,
    editAdded: (id, type, position) => `added ${type} "${id}" ${position}`,
    editConnected: (from, to, flow) => `connected "${from}" → "${to}" (${flow})`,
    editBoundaryAdded: (id, host, interrupting, target) =>
      `attached the ${interrupting ? 'interrupting' : 'non-interrupting'} boundary timer "${id}" to "${host}" → ${target}`,
    editRemovedFlow: (id) => `removed flow "${id}"`,
    editRemovedStep: (id, reconnected, also) =>
      `removed "${id}"${reconnected === '' ? '' : `; reconnected ${reconnected}`}${also === '' ? '' : `; also removed ${also}`}`,
    editAlsoRemoved: (ids) => `; also removed ${ids}`,
    editRenamed: (id, before, after) => `renamed "${id}": "${before}" → "${after}"`,
    editRetyped: (id, from, to) => `"${id}": ${from} → ${to}`,
    editMoved: (id, lane) => `moved "${id}" to lane "${lane}"`,
    editLaneAdded: (name, id) => `added lane "${name}" (${id})`,
    editLaneRemoved: (lane, id, to, nodes) => `removed lane "${lane}" (${id})${nodes === '' ? '' : `; ${nodes} moved to lane "${to}"`}`,
    editLastLaneRemoved: (lane, id) => `removed lane "${lane}" (${id}), the last one: the process has no lanes now and its nodes stay in the pool`,
    editLaneMoved: (lane, where, other) => `moved lane "${lane}" ${where === 'before' ? 'above' : 'below'} "${other}"`,
    editNoteAdded: (step, text, id) => `annotated "${step}": "${text}" (${id})`,
    editNoteExists: (step, text) => `"${step}" already has the text annotation "${text}"; nothing changed`,
    editNoteNotStep: (id, type) =>
      `"${id}" is a${/^[aeiou]/i.test(type) ? 'n' : ''} ${type}; a text annotation goes on a step (a task, gateway, timer, message or sub-process), the only place the outline reads it back as \`notes\`.`,
    editNoteRemoved: (step, text, ids) => `removed the text annotation "${text}" from "${step}" (${ids})`,
    editDataAdded: (name, step, direction, id, created) =>
      `"${step}" ${direction === 'in' ? 'reads' : 'writes'} data object "${name}" (${id}${created ? ', new' : ''})`,
    editDataExists: (name, step, direction) =>
      `"${step}" already ${direction === 'in' ? 'reads' : 'writes'} data object "${name}"; nothing changed`,
    editDataRemoved: (name, step, ids) => `disconnected data object "${name}"${step === undefined ? '' : ` from "${step}"`} (${ids})`,
    editRemovedElement: (id, type, also) => `removed ${type} "${id}"${also === '' ? '' : `; also removed ${also}`}`,
    processEdited: (name, slug, file, operations, removed) =>
      `Edited process "${name}" (${slug}) in ${file}: ${n(operations, 'operation', 'operations')}, ${n(removed, 'element', 'elements')} removed.`,
    processEditDryRun: (name, slug, file, operations, removed) =>
      `Dry run: would edit process "${name}" (${slug}) in ${file}: ${n(operations, 'operation', 'operations')}, ${n(removed, 'element', 'elements')} removed. Nothing was written.`,
    editOpsUnreadable: (file, detail) => `cannot read the operations ${file}: ${detail}`,
    editNotList: () => 'must be a non-empty list of operations.',
    editUnknownOp: (op, accepted) => `"${op}" is not an operation; use one of ${accepted}.`,
    editBadBetween: () => 'must be two step ids: [from, to].',
    editDuplicateLane: (lane) => `there is already a lane named "${lane}"; choose another name.`,
    editLayoutFailed: (detail) => `the automatic layout failed on the edited process (${detail}); nothing was changed. Try again with layout: false (--no-layout).`,
    editNotACallActivity: (id, type) => `"${id}" is a ${type}, not a call activity (callActivity); only a call activity calls a process.`,
    editCallNeedsLila: () =>
      'setCalledProcess needs a .lila: the called process is named by its slug among the processes of the project (edit_process, lila process edit).',
    editCallUnknownProcess: (slug, slugs) =>
      slugs === '' ? `the project has no process "${slug}", and no other process to call.` : `the project has no process "${slug}"; the processes a call activity can call are: ${slugs}.`,
    editCallSelf: (slug, processId) =>
      `"${slug}" has the BPMN process id ${processId}, that of the process being edited: a call activity cannot call its own process.`,
    editCallShared: (slug, processId, others, count) =>
      `"${slug}" has the BPMN process id ${processId}, which ${others} ${count === 1 ? 'declares' : 'declare'} too: a call activity cannot tell them apart; give one of them another id (put_process_bpmn with mode "replace").`,
    editCallUnresolved: (slug, declared) =>
      declared === ''
        ? `the model of "${slug}" declares no BPMN process, so a call activity cannot name it.`
        : `cannot tell which BPMN process of "${slug}" to call: its model declares ${declared}, and none of them is its model id or the process it simulates.`,
    editBadCalledProcess: () => 'must be the slug of a process of the project, or null to remove the called process.',
    editCalled: (id, name, slug) => `"${id}" now calls ${name} (${slug})`,
    editCallCleared: (id) => `"${id}" no longer calls a process`,

    extendsCycle: (chain) => `extends: cycle in the inheritance chain: ${chain}`,
    scenarioNotObject: (file) => `${file}: the scenario must be a JSON object.`,
    extendsNotPath: (file) => `${file}: extends must be a path to another scenario.`,
    scenarioReservedId: (path) => `${path}: "__proto__" cannot be used as a calendar, resource or element id; rename it.`,
    patchRoot: () => 'json patch: the document root cannot be patched.',
    patchBadPointer: (pointer) => `json patch: invalid pointer: ${pointer}`,
    patchForbiddenSegment: (key, pointer) =>
      `json patch: forbidden segment "${key}" in ${pointer}: it would write to the object's prototype.`,
    patchForbiddenKey: (key, path) =>
      `json patch: forbidden key "${key}" in the value of ${path}: it would write to the object's prototype.`,
    patchMissingSegment: (segment) => `json patch: the path up to "${segment}" does not exist.`,
    patchNotContainer: () => 'json patch: the path does not reach an object or array.',
    patchUnsupportedOp: (op) =>
      `json patch: unsupported operation: "${op}" (only add/replace/remove/test; move/copy are not implemented).`,
    patchNeedsValue: (op, path) => `json patch: the "${op}" operation requires "value" (${path}).`,
    patchTestFailed: (path) => `json patch: test failed at ${path}.`,
    patchBadIndex: (path) => `json patch: invalid index at ${path}.`,
    patchMissingPath: (path) => `json patch: the path ${path} does not exist.`,
  },
  mcp: {
    nodeType: (type) => NODE_TYPES[type] ?? type,
    nodes: (count) => `Nodes (${count}):`,
    gateways: () => 'Gateways and their outgoing flows:',
    lanes: () => 'Lanes:',
    embeddedSubprocesses: () => 'Embedded subprocesses (flattened):',
    validation: (counts) => `Validation: ${counts}.`,
    validationWithErrors: (counts) =>
      `Validation: ${counts}. The model CANNOT be simulated; use validate_bpmn for the detail.`,
    errorCount: (count) => `${count} ${count === 1 ? 'error' : 'errors'}`,
    warningCount: (count) => `${count} ${count === 1 ? 'warning' : 'warnings'}`,
    referencedResources: () => 'Referenced resources:',
    referencedResourcesNone: () =>
      'Referenced resources: (no scenario, or the scenario references no resources)',
    referencedResourcesUnreadable: (detail) =>
      `Referenced resources: the scenario could not be read: ${detail}`,

    fileMissing: (file) => `the file ${file} does not exist.`,
    bothPathAndXml: () => 'pass `path` or `xml`, not both.',
    pathOrXml: () => 'pass `path` or `xml`.',
    projectOrPath: () => 'pass `project` or `path`.',
    bothProjectAndPath: () => 'pass `project` or `path`, not both.',
    modelMismatch: (modelPath, scenarioModel) =>
      `the model (${modelPath}) does not match scenario.model (${scenarioModel}).`,
    modelInvalid: (detail) => `the model does not pass validation: ${detail}`,
    scenarioInvalid: (detail) => `invalid scenario: ${detail}`,
    atLeastTwoScenarios: () => 'at least two scenarios are needed.',
    xlsxNeedsSaveTo: () => '`format: "xlsx"` needs `saveTo`: the workbook is written to a file, not returned.',
    allWithSummary: () => '`all: true` asks for every row and `detail: "summary"` for a summary: pass one of them.',
    logToTaken: (target) => `\`logTo\` (${target}) is a file this call already reads or writes: pick another path.`,
    patchNotAnObject: () => 'the patch did not produce a scenario object.',
    invalidAfterPatchLabel: () => 'invalid scenario after the patch:',
    patchedMissingModel: () => 'the resulting scenario does not declare model.',
    patchedMissingRun: () => 'the resulting scenario does not declare run.',
    patchedName: (name) => `${name} (patched)`,
    inlineScenario: () => 'inline scenario',
    answerTooLarge: (narrower, written) =>
      `the answer is too large for MCP (over 9 MB) and is not returned. ${
        written === null ? '' : written ? 'The write HAPPENED: do not repeat it. ' : 'Nothing was written. '
      }${narrower === null ? 'Use' : `Ask for less with ${narrower}, or use`} the lila CLI, which has no such limit.`,
    errorTooLarge: (beginning) => `${beginning}… (the rest of this error is left out: it is too large for MCP)`,
    projectNotLila: (file) => `\`project\` must be a .lila file; got ${file}.`,
    patchNoChange: () =>
      'the patch changes nothing, so nothing was written: the scenario keeps its revision and its runs stay current.',
    patchSameTarget: (target) =>
      `${target} already holds this scenario, so nothing was written: it keeps its revision and its runs stay current.`,
    patchTargetFileUnreadable: (target) =>
      `${target} could not be read; it is kept as is, so saveTo will not replace it. Choose another name, or fix or remove the file by hand.`,
    patchTargetUnreadable: (target) =>
      `${target} is an entry of the file that could not be read (see the project's problems); it is kept as is, so saveTo will not replace it. Choose another name, or fix or remove the entry by hand.`,
  },
};
