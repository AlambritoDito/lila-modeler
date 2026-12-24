// Generador y sanitizador de ids BPMN y marca de exportador (política de ids y atributos
// exporter/exporterVersion, ADR-012 / docs/BPMN_EXTENSION.md sección 3). Vive fuera de
// packages/engine/src/core/, así que no hay restricción de dependencias — y solo necesita la
// versión del propio paquete.

import { version } from '../version.js';

/** NCName válido: XML Name sin ":" (empieza por letra/"_", sigue con letras/dígitos/"_"/"-"/"."). */
const NCNAME_START = /^[A-Za-z_]/;
const NCNAME_INVALID_CHAR = /[^A-Za-z0-9_.-]/g;
// Sin la bandera `g`: un regex global guarda `lastIndex` entre llamadas y `test()` se
// vuelve intermitente. El de arriba solo se usa con `replace`, que sí la necesita.
const NCNAME_HAS_INVALID_CHAR = /[^A-Za-z0-9_.-]/;

export function isNCName(id: string): boolean {
  return id.length > 0 && NCNAME_START.test(id) && !NCNAME_HAS_INVALID_CHAR.test(id);
}

/**
 * Genera un id NCName nuevo con prefijo por tipo que no esté en `used`, p. ej.
 * `newId('Task', used)` -> `Task_2` (`Task_3` si `Task_2` ya estaba ocupado). `type` es el
 * prefijo (sin "_"): `Start`, `End`, `Task`, `Gateway`, `Timer`, `Flow`, `SubProcess`, u otro
 * que el IR necesite (lista no exhaustiva, crece con el IR).
 *
 * Es **determinista**: mismo prefijo y mismo conjunto ocupado, mismo id. Antes el sufijo
 * salía de `Math.random`, así que dos parseos del mismo archivo podían dar ids distintos
 * (#326); el contador local, acotado por `used`, da la misma unicidad sin azar.
 *
 * Nunca se regenera un id existente (ver BPMN_EXTENSION.md sección 3); esta función solo
 * produce ids para elementos nuevos.
 */
export function newId(type: string, used: ReadonlySet<string> = new Set()): string {
  for (let attempt = 2; ; attempt += 1) {
    const id = `${type}_${attempt}`;
    if (!used.has(id)) return id;
  }
}

/**
 * Sanitiza a NCName los ids de `ids` que no son NCName válidos (p. ej. ids que empiezan
 * por dígito, como los que puede emitir Bizagi) y devuelve el mapa `idSanitizado ->
 * idOriginal` (solo para los ids que se tocaron; un id ya válido no aparece en el mapa,
 * conserva su valor). La sanitización es determinista: mismo id de entrada, mismo id de
 * salida. Dos ids originales distintos nunca terminan en el mismo id sanitizado — ante
 * colisión se agrega un sufijo numérico (`_2`, `_3`, ...).
 */
export function sanitizeIds(ids: readonly string[]): Map<string, string> {
  const sanitizedToOriginal = new Map<string, string>();
  // Los ids ya válidos reservan su propio nombre: un id sanitizado nunca puede
  // pisar a un id original que no necesitó sanitizarse.
  const used = new Set<string>(ids.filter(isNCName));

  /** The next suffix to try for each candidate, so that equal candidates cost one try each. */
  const next = new Map<string, number>();

  for (const original of ids) {
    if (isNCName(original)) continue;

    let candidate = original.replace(NCNAME_INVALID_CHAR, '_');
    if (candidate.length === 0 || !NCNAME_START.test(candidate)) {
      candidate = `_${candidate}`;
    }

    let sanitized = candidate;
    let attempt = next.get(candidate) ?? 2;
    while (used.has(sanitized)) {
      sanitized = `${candidate}_${attempt}`;
      attempt += 1;
    }
    next.set(candidate, attempt);

    used.add(sanitized);
    sanitizedToOriginal.set(sanitized, original);
  }

  return sanitizedToOriginal;
}

/** Nothing but XML white space. */
const BLANK = /^[ \t\r\n]*$/;
const ID_NAME = /^\sid\s*=/;

/**
 * The XML white space around a reference id (`<flowNodeRef>\n  Task_1\n</flowNodeRef>`,
 * `sourceRef=" Start "`) removed, and a run of it inside made one space, as `xsd:IDREF` and
 * `xsd:QName` collapse it (#1316). Only those four characters: a no-break space stays.
 */
export function collapseSpace(text: string): string {
  if (!/[ \t\r\n]/.test(text)) return text;
  // No array of the words: an attribute of many megabytes must not cost gigabytes.
  const single = text.replace(/[ \t\r\n]+/g, ' ');
  return single.slice(single.startsWith(' ') ? 1 : 0, single.endsWith(' ') ? -1 : undefined);
}

/** `text` without the XML white space at its ends; what is inside stays, a Lila reference may be free text (#1426). */
export function trimSpace(text: string): string {
  const space = ' \t\r\n';
  let start = 0;
  let end = text.length;
  while (start < end && space.includes(text[start]!)) start++;
  while (end > start && space.includes(text[end - 1]!)) end--;
  return text.slice(start, end);
}

/** Declaración de id XML con comillas dobles o simples. */
const ID_ATTR = /\sid\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

/**
 * Atributo XML completo. Los dos grupos de valor permiten conservar el tipo de comilla que
 * traía cada atributo al sustituir una definición o referencia.
 */
const XML_ATTR = /(\s[A-Za-z_][A-Za-z0-9_.:-]*\s*=\s*)(?:"([^"]*)"|'([^']*)')/g;

/**
 * Sanitiza los ids no-NCName directamente en el texto del XML, antes de dárselo a
 * bpmn-moddle.
 *
 * bpmn-moddle (vía `moddle-xml`) valida el atributo `id` contra la gramática XML Name en el
 * momento de leer cada elemento y, si no es válido, descarta el elemento entero como
 * "unparsable content" (queda como warning, no como excepción — pero el elemento y todo su
 * contenido, incluidas sus `bizagi:*` de `extensionElements`, desaparecen del árbol). Un id
 * inválido nunca llega a existir como `ModdleElement.id`, así que sanitizar después de
 * `fromXML` no tiene nada que sanitizar: hay que reescribir el XML primero.
 *
 * Devuelve el XML con cada id no-NCName reemplazado por su versión sanitizada (determinista,
 * vía `sanitizeIds`) en toda posición donde aparece como valor completo de atributo, con
 * comillas simples o dobles (`id`, `sourceRef`, `targetRef`, `default`, `bpmnElement`, etc.),
 * o como contenido de texto de un elemento (`<bpmn:flowNodeRef>...</bpmn:flowNodeRef>`),
 * junto con el mapa `idSanitizado -> idOriginal` (vacío si no había nada que sanitizar).
 *
 * A blank id (`id=""`) is rewritten only where it is declared: it is also the value of every other
 * empty attribute and the text between two tags (#1316). A reference this text pass misses (white
 * space, a comment or CDATA around the id) is renamed by the reader, `renameReferences`, never here:
 * the text cannot tell a reference from a note or from another tool's content.
 *
 * ponytail: reemplazo de texto con regex, no un recorrido XML real. Techo: no reescribe un id
 * dentro de una lista separada por espacios (p. ej. `dataInputRefs="a b c"` con `b` inválido);
 * no aparece en los fixtures de Bizagi conocidos. Camino: si aparece un caso real, tokenizar
 * esos atributos por espacio antes de reemplazar.
 */
export function sanitizeXmlIds(xml: string): {
  xml: string;
  sanitizedToOriginal: Map<string, string>;
} {
  const ids = new Set<string>();
  for (const match of xml.matchAll(ID_ATTR)) ids.add((match[1] ?? match[2]) as string);

  const sanitizedToOriginal = sanitizeIds([...ids]);
  if (sanitizedToOriginal.size === 0) return { xml, sanitizedToOriginal };

  const originalToSanitized = new Map(
    [...sanitizedToOriginal].map(([sanitized, original]) => [original, sanitized]),
  );
  let out = xml.replace(XML_ATTR, (attribute, prefix, doubleQuoted, singleQuoted) => {
    const original = (doubleQuoted ?? singleQuoted) as string;
    if (BLANK.test(original) && !ID_NAME.test(prefix)) return attribute;
    const sanitized = originalToSanitized.get(original);
    if (sanitized === undefined) return attribute;

    const quote = doubleQuoted === undefined ? "'" : '"';
    return `${prefix}${quote}${sanitized}${quote}`;
  });

  const replaceOne = (candidate: string, original: string): void => {
    const escaped = original.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    out = out.replace(new RegExp(`>${escaped}<`, 'g'), `>${candidate}<`);
  };
  if ([...originalToSanitized.keys()].some((original) => /[<>]/.test(original))) {
    // Only an id with `<` or `>` needs a pass of its own, and then the order of the passes counts.
    for (const [candidate, original] of sanitizedToOriginal) if (!BLANK.test(original)) replaceOne(candidate, original);
  } else {
    // All text contents in one pass: one pass per id took minutes with thousands of them.
    out = out.replace(/(?<=>)[^<>]*(?=<)/g, (text) => (BLANK.test(text) ? text : (originalToSanitized.get(text) ?? text)));
  }

  return { xml: out, sanitizedToOriginal };
}

/** Nombre con el que Lila se identifica en `bpmn:definitions` (BPMN_EXTENSION.md sección 3). */
const EXPORTER = 'Lila Modeler';

/** Comienzo de la etiqueta de apertura de `definitions`, con o sin prefijo de namespace. */
const DEFINITIONS = /<(?:[A-Za-z_][A-Za-z0-9_.-]*:)?definitions\b/;
/** Un valor entrecomillado entero, o el `>` que cierra la etiqueta: el de dentro de un valor no la cierra. */
const QUOTED_OR_END = /"[^"]*"|'[^']*'|>/g;

/** Cada atributo de una etiqueta: lo anterior a su valor, y su nombre. */
const ATTRIBUTE = /(\s([^\s=<>/"']+)\s*=\s*)(?:"[^"]*"|'[^']*')/g;

/** Fija `name="value"` en una etiqueta de apertura, reemplazando el atributo si ya estaba. */
function escribirAtributo(tag: string, name: string, value: string): string {
  // Attribute by attribute: `exporter='…'` inside the value of another one is not this one.
  let found = false;
  const replaced = tag.replace(ATTRIBUTE, (whole, start: string, written: string) => {
    if (written !== name) return whole;
    found = true;
    return `${start}"${value}"`;
  });
  if (found) return replaced;
  // La etiqueta puede venir autocerrada (`<definitions ... />`, un modelo sin contenido):
  // insertar antes de `>` a secas dejaría `... / exporter="…">`, que ya no es XML.
  const cierre = tag.endsWith('/>') ? ' />' : '>';
  return tag.replace(/\s*\/?>$/, ` ${name}="${value}"${cierre}`);
}

/**
 * Marca el XML como escrito por Lila: `exporter="Lila Modeler"` y `exporterVersion` con la
 * versión de `@lila-modeler/engine`, tal y como exige `docs/BPMN_EXTENSION.md` sección 3. Es el único
 * sitio del repo que escribe esos atributos: toda escritura de `.bpmn` (la app web al exportar,
 * y cualquier camino futuro de la CLI) pasa por aquí. `exporter` sustituye al del archivo de
 * origen; `parseBpmn` sigue leyendo el que trae el archivo de entrada y lo conserva en
 * `ir.source` para el diagnóstico.
 *
 * ponytail: sustitución de texto sobre la etiqueta `definitions`, no reserialización con
 * bpmn-moddle. Es lo que permite marcar un XML ya serializado sin reformatearlo ni arriesgar
 * pérdida de contenido. Techo: se marca la primera `definitions` del texto, así que un comentario XML que contenga
 * `<definitions` antes de la raíz, desviarían la marca; no es XML que bpmn-moddle produzca
 * (serializa sin comentarios), y es lo que se le pasa aquí en todos los caminos de escritura.
 */
export function marcarExportador(xml: string): string {
  const opening = DEFINITIONS.exec(xml);
  if (opening === null) return xml;
  QUOTED_OR_END.lastIndex = opening.index;
  for (let match = QUOTED_OR_END.exec(xml); match !== null; match = QUOTED_OR_END.exec(xml)) {
    if (match[0] !== '>') continue;
    const end = match.index + 1;
    const tag = escribirAtributo(escribirAtributo(xml.slice(opening.index, end), 'exporter', EXPORTER), 'exporterVersion', version);
    return xml.slice(0, opening.index) + tag + xml.slice(end);
  }
  return xml;
}

const NAMED_ENTITIES: Readonly<Record<string, string>> = { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' };

/** An attribute value with its entity and character references decoded (`&amp;`, `&#38;`, `&#x26;`). */
export function unescapeXml(text: string): string {
  return text.replace(/&(?:#(\d+)|#x([0-9a-fA-F]+)|(lt|gt|quot|apos|amp));/g, (whole, dec?: string, hex?: string, named?: string) => {
    if (named !== undefined) return NAMED_ENTITIES[named]!;
    const code = dec !== undefined ? Number(dec) : Number.parseInt(hex!, 16);
    return code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });
}
