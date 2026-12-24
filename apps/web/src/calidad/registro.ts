/** What the form needs to know of a record that the engine does not export: its fields and its states (RM-10 §§ 2.2, 4). */
import type { RecordType } from '@lila-modeler/engine/project';

export type Values = Readonly<Record<string, unknown>>;

/** The fields of § 2.2 that each type has, `formatVersion`, `type` and `id` aside. */
export const FIELDS: Readonly<Record<RecordType, readonly string[]>> = {
  'quality-audit': ['name', 'state', 'description', 'about', 'ownerRef', 'evidenceRefs', 'dueOn', 'doneOn'],
  'quality-finding': ['name', 'state', 'kind', 'description', 'cause', 'about', 'auditRef', 'ownerRef', 'evidenceRefs', 'foundOn', 'dueOn', 'closedOn'],
  'quality-action': ['name', 'state', 'kind', 'description', 'about', 'findingRefs', 'ownerRef', 'evidenceRefs', 'dueOn', 'doneOn', 'verifiedOn', 'effective'],
};
/** Where each state may go (§ 4.1). A test holds it against what the engine accepts. */
export const NEXT: Readonly<Record<RecordType, Readonly<Record<string, readonly string[]>>>> = {
  'quality-audit': { planned: ['done', 'cancelled'], done: ['planned'], cancelled: ['planned'] },
  'quality-finding': { open: ['closed', 'dismissed'], closed: ['open'], dismissed: ['open'] },
  'quality-action': { open: ['done', 'cancelled'], done: ['verified', 'open'], verified: ['open'], cancelled: ['open'] },
};
/** The fields a state requires (§ 4.2). */
export const REQUIRED: Readonly<Record<RecordType, Readonly<Record<string, readonly string[]>>>> = {
  'quality-audit': { done: ['doneOn'] },
  'quality-finding': { closed: ['closedOn'], dismissed: ['closedOn'] },
  'quality-action': { done: ['doneOn'], verified: ['doneOn', 'verifiedOn', 'effective'] },
};
export const STATE_FIELDS: readonly string[] = ['doneOn', 'closedOn', 'verifiedOn', 'effective'];
/** The pairs of dates of § 4.2: the first is not after the second. */
export const PAIRS = [['foundOn', 'closedOn'], ['doneOn', 'verifiedOn']] as const;
/** The fields that are lists: what two people add to one is kept. */
export const LISTS: readonly string[] = ['about', 'findingRefs', 'evidenceRefs'];
