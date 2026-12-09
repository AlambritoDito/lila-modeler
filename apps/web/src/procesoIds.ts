import { newProcessId, type ProcessDocument } from '@lila-modeler/engine/project';

/**
 * RM-02 § 15.2 item 9 (#788): in a version 3 document every process holds its id from the moment
 * it exists. `lista` with a new id given to each process without one when `v3`; the same list,
 * untouched, otherwise or when every process already has one.
 */
export function conIds<T extends Pick<ProcessDocument, 'id'>>(lista: T[], v3: boolean): T[] {
  if (!v3 || lista.every((p) => p.id !== undefined)) return lista;
  return lista.map((p) => (p.id !== undefined ? p : { ...p, id: newProcessId() }));
}
