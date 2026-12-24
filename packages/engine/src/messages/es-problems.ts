/**
 * The Spanish of the reasons a project reader puts in `problems` (#1436). They are stored in English,
 * as the readers write them (`project/lila.ts` and the readers of each kind of file), and worded when
 * shown (`localizedReason`). A reason that is not here, such as one of the platform's JSON parser,
 * stays as it is. Every pattern is anchored and takes linear time: a reason may quote a long file.
 */

import { agentToolMessages } from './agent-tools.js';

/** What is said after the reason of a file that was excluded or loaded read-only. */
const ENDINGS: readonly (readonly [string, string])[] = [
  [' Not loaded; kept as is.', ' No se cargó; se conserva tal cual.'],
  [' Loaded read-only; kept as is.', ' Se cargó como solo lectura; se conserva tal cual.'],
];

const ID_PATTERN = '^[a-z0-9][a-z0-9-]{0,63}$';

/** What follows the quoted name of a field, when it takes no value. */
const FIELD_DETAILS: ReadonlyMap<string, string> = new Map([
  ['must be a type token (a-z, 0-9, -).', 'debe ser un nombre de tipo (a-z, 0-9, -).'],
  [`must match ${ID_PATTERN}.`, `debe cumplir ${ID_PATTERN}.`],
  ['must be text that is not empty.', 'debe ser un texto no vacío.'],
  ['must be a non-empty string.', 'debe ser un texto no vacío.'],
  ['must be text.', 'debe ser un texto.'],
  ['must be a string.', 'debe ser un texto.'],
  ['must be an integer of at least 1.', 'debe ser un entero de al menos 1.'],
  ['must be a positive integer.', 'debe ser un entero positivo.'],
  ['must be a list of { "name", "value" } text pairs.', 'debe ser una lista de pares { "name", "value" } de texto.'],
  ['must be text: the id of an object.', 'debe ser un texto: el id de un objeto.'],
  ['must be an http or https URL.', 'debe ser una URL http o https.'],
  ['must be an array.', 'debe ser una lista.'],
  ['must equal the file name.', 'debe ser igual al nombre del archivo.'],
  ['must be a list of object ids.', 'debe ser una lista de ids de objetos.'],
  ['must be true or false.', 'debe ser true o false.'],
  ['must be a number.', 'debe ser un número.'],
  ['must be a number of 0 or more.', 'debe ser un número de 0 o más.'],
  ['must be a date (YYYY-MM-DD).', 'debe ser una fecha (AAAA-MM-DD).'],
  ['must be a list of 2 to 10 labels, none empty.', 'debe ser una lista de 2 a 10 etiquetas, ninguna vacía.'],
  [
    'must be a list of { "name", "from" } with a name, "from" starting at 1, ascending and at most the largest score.',
    'debe ser una lista de { "name", "from" } con un nombre, con "from" desde 1, en orden ascendente y como máximo la puntuación mayor.',
  ],
  [
    'must be text that is not empty, at most 32 characters.',
    'debe ser un texto no vacío, de 32 caracteres como máximo.',
  ],
  [
    'must be the file name of a scenario, ending in .scenario.json, without "/".',
    'debe ser el nombre de archivo de un escenario, terminado en .scenario.json, sin "/".',
  ],
  [
    'must be a list of 1 to 100 { "name", "description" } entries: one line of text each, at most 80 and 240 characters.',
    'debe ser una lista de 1 a 100 entradas { "name", "description" }: una línea de texto cada una, de 80 y 240 caracteres como máximo.',
  ],
  [
    'must be a list of 1 to 100 { "ref", "label" } entries: an id, and one line of text of at most 80 characters.',
    'debe ser una lista de 1 a 100 entradas { "ref", "label" }: un id y una línea de texto de 80 caracteres como máximo.',
  ],
  ['is not valid.', 'no es válido.'],
  ['is missing.', 'falta.'],
]);

type Rule = readonly [RegExp, (...found: string[]) => string];

/** Every other reason, by pattern; the first one that matches. */
const RULES: readonly Rule[] = [
  [/^the content is not a JSON object\.$/, () => 'el contenido no es un objeto JSON.'],
  [/^The encoded data was not valid for encoding utf-8$/, () => 'el archivo no es UTF-8 válido.'],
  [/^the file name is not an object id \(([^)]*)\)\.$/, (pattern) => `el nombre del archivo no es un id de objeto (${pattern}).`],
  [/^the file name is not a map id \(a-z, 0-9, -\)\.$/, () => 'el nombre del archivo no es un id de mapa (a-z, 0-9, -).'],
  [/^"type" and "id" must match the entry path \(([\s\S]*)\)\.$/, (path) => `"type" e "id" deben coincidir con la ruta de la entrada (${path}).`],
  [/^larger than (\d+) bytes\.$/, (bytes) => `ocupa más de ${bytes} bytes.`],
  [/^map format version (\d+(?:\.\d+)?(?:e\+\d+)?); this version understands 1\.$/, (version) => `versión ${version} del formato de mapa; esta versión entiende la 1.`],
  [/^more than (\d+) nodes\.$/, (most) => `más de ${most} nodos.`],
  [/^more than (\d+) links\.$/, (most) => `más de ${most} enlaces.`],
  [/^a coordinate or size is outside the limits \((\d+)\)\.$/, (limit) => `una coordenada o un tamaño está fuera de los límites (${limit}).`],
  [/^the file is larger than 1 MiB\.$/, () => 'el archivo ocupa más de 1 MiB.'],
  [/^the content is nested more than (\d+) levels deep\.$/, (levels) => `el contenido está anidado a más de ${levels} niveles.`],
  // A write refused for what the next open would not read (#1414, #1440).
  [/^"([\s\S]*)" is nested more than (\d+) levels deep, so the next open would leave it out\. Nothing was written\.$/, (file, levels) =>
    agentToolMessages('es').jsonTooDeepToWrite(file!, Number(levels))],
  [/^"([\s\S]*)" would be written with too many values for its length, so the next open would leave it out\. Nothing was written\.$/, (file) =>
    agentToolMessages('es').jsonTooManyValuesToWrite(file!)],
  [/^"formatVersion" ([\s\S]*) is not understood by this version\.$/, (value) => `esta versión no entiende "formatVersion" ${value}.`],
  [/^a stored run has an invalid shape \(id\/scenarioName\/inputs\/result\)\.$/, () => 'una corrida guardada no tiene la forma esperada (id/scenarioName/inputs/result).'],
  [/^a stored run keeps inputs that no longer describe a runnable scenario\.$/, () => 'una corrida guardada conserva entradas que ya no describen un escenario que se pueda ejecutar.'],
  [/^measurements\[(\d+)\]: "([^"]*)" is not valid\.$/, (at, field) => `measurements[${at}]: "${field}" no es válido.`],
  [/^"(limits\.[A-Za-z]+)" must be a positive integer no larger than (\d+); the default applies\.$/, (member, most) =>
    `"${member}" debe ser un entero positivo no mayor que ${most}; se usa el valor por defecto.`],
  [/^"limits" is not an object; the default limits apply\.$/, () => '"limits" no es un objeto; se usan los límites por defecto.'],
  [/^"([^"]*)" must be one of ([^"]*)\.$/, (field, tokens) => `"${field}" debe ser uno de ${tokens}.`],
  [/^"attachment" is not valid: ([\s\S]*) The document is loaded without a usable attachment; the field is kept as is\.$/, (why) =>
    `"attachment" no es válido: ${esReason(why)} El documento se carga sin un adjunto utilizable; el campo se conserva tal cual.`],
  [/^it is not an object\.$/, () => 'no es un objeto.'],
  [/^"sha256" must be 64 lowercase hexadecimal characters\.$/, () => '"sha256" debe tener 64 caracteres hexadecimales en minúscula.'],
  [/^"file" must be "([\s\S]*)"\.$/, (path) => `"file" debe ser "${path}".`],
  [/^holds (\d+) bytes, not the (\d+) that document ([\s\S]*) declares; kept as is, not opened\.$/, (held, declared, id) =>
    `tiene ${held} bytes, no los ${declared} que declara el documento ${id}; se conserva tal cual y no se abre.`],
  [/^no document refers to this attachment; kept as is\.$/, () => 'ningún documento usa este adjunto; se conserva tal cual.'],
  [/^not an attachment entry \(([^)]*)\); kept as is\.$/, (shape) => `no es una entrada de adjunto (${shape}); se conserva tal cual.`],
  [/^not understood by this version; kept as is\.$/, () => 'esta versión no lo entiende; se conserva tal cual.'],
  [/^is a folder name that holds (\d+) bytes; ignored and not written\.$/, (bytes) =>
    `es un nombre de carpeta con ${bytes} bytes; se ignora y no se escribe.`],
  [/^is not UTF-8, as a \.lila requires; unreadable characters were replaced\. Check names before saving\.$/, () =>
    'no está en UTF-8, como exige un .lila; los caracteres ilegibles se reemplazaron. Revisa los nombres antes de guardar.'],
  [/^only one of the two headers of this entry marks its name as UTF-8, so the name may be wrong; read as the directory of the archive says\.$/, () =>
    'solo una de las dos cabeceras de esta entrada marca su nombre como UTF-8, así que el nombre puede estar mal; se lee como dice el directorio del archivo.'],
  [/^does not match its checksum: the attachment is damaged; kept as is\.$/, () =>
    'no coincide con su suma de comprobación: el adjunto está dañado; se conserva tal cual.'],
  [/^does not match its checksum: the file is damaged; not loaded, kept as is\.$/, () =>
    'no coincide con su suma de comprobación: el archivo está dañado; no se cargó y se conserva tal cual.'],
  [/^no version file ([\s\S]*)\.json; its files are kept as they are\.$/, (id) => `no hay un archivo de versión ${id}.json; sus archivos se conservan tal cual.`],
  // Neither part holds what ends it: two open ones would take the square of a long reason.
  [/^the id "([^"]*)" is also used by (catalog\/[^;]*); references resolve by the type they expect\.$/, (id, path) =>
    `el id "${id}" también lo usa ${path}; cada referencia se resuelve por el tipo que espera.`],
];

/** The reasons of the folder reader (`project-fs/projectIO.ts`) that it writes in English. */
const FOLDER_RULES: readonly Rule[] = [
  [/^(E-[A-Z-]+: )?"([\s\S]*)" is not a regular file \(a folder, a device, a pipe or a socket\), so it was not opened\.$/, (code, path) =>
    `${code ?? ''}"${path}" no es un archivo normal (es una carpeta, un dispositivo, una tubería o un socket), así que no se abrió.`],
  [/^a save of this project was cut short, so some files may be from before it and some from after\. The previous ones are still beside them: ([\s\S]*)\. Compare them with the current files, keep what you need, then delete these copies\.$/, (shown) =>
    `un guardado de este proyecto se cortó, así que algunos archivos pueden ser de antes y otros de después. Los anteriores siguen al lado: ${shown!.replace(/ and (\d+) more$/, ' y $1 más')}. Compáralos con los archivos actuales, conserva lo que necesites y borra esas copias.`],
  [/^another program was still saving this project when it was opened, so some files may be from before that save and some from after\. Open it again when that save has ended\.$/, () =>
    'otro programa seguía guardando este proyecto cuando se abrió, así que algunos archivos pueden ser de antes de ese guardado y otros de después. Ábrelo de nuevo cuando termine ese guardado.'],
  [/^A copy cannot carry this file: its name holds "\\"\. Kept as is; rename it to save a copy\.$/, () =>
    'una copia no puede llevar este archivo: su nombre contiene "\\". Se conserva tal cual; cámbiale el nombre para guardar una copia.'],
  [/^not UTF-8 as expected; read as ([^;]*)\. Check accented names before saving\.$/, (readAs) =>
    `no está en UTF-8 como se esperaba; se leyó como ${readAs}. Revisa los nombres con acentos antes de guardar.`],
];

/** One reason, without its ending. */
function esReason(reason: string): string {
  for (const [pattern, words] of [...RULES, ...FOLDER_RULES]) {
    const found = pattern.exec(reason);
    if (found !== null) return words(...found.slice(1));
  }
  // `"<field>" <what it must be>`: the field names are the files' own and stay.
  const end = reason.startsWith('"') ? reason.indexOf('" ') : -1;
  const detail = end < 0 ? undefined : FIELD_DETAILS.get(reason.slice(end + 2));
  return detail === undefined ? reason : `${reason.slice(0, end + 2)}${detail}`;
}

/** `message`, a reason of `problems`, in Spanish; what is not known stays as it is. */
export function esProblem(message: string): string {
  const ending = ENDINGS.find(([english]) => message.endsWith(english));
  if (ending === undefined) return esReason(message);
  const [english, spanish] = ending;
  return `${esReason(message.slice(0, -english.length))}${spanish}`;
}
