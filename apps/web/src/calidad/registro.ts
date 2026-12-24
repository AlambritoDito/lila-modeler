/** What the form needs to know of a record that the engine does not export: its fields and its states (RM-10 §§ 2.2, 4). */
import type { RecordType } from '@lila-modeler/engine/project';

export type Values = Readonly<Record<string, unknown>>;

/** The fields of § 2.2 that each type has, `formatVersion`, `type` and `id` aside. */
export const FIELDS: Readonly<Record<RecordType, readonly string[]>> = {
  'quality-audit': ['name', 'state', 'description', 'about', 'ownerRef', 'evidenceRefs', 'dueOn', 'doneOn'],
  'quality-finding': ['name', 'state', 'kind', 'description', 'cause', 'about', 'auditRef', 'ownerRef', 'evidenceRefs', 'foundOn', 'dueOn', 'closedOn'],
  'quality-action': ['name', 'state', 'kind', 'description', 'about', 'findingRefs', 'ownerRef', 'evidenceRefs', 'dueOn', 'doneOn', 'verifiedOn', 'effective'],
};
/** The states of each type; the first is the pending one (§ 4.1). */
export const STATES: Readonly<Record<RecordType, readonly string[]>> = {
  'quality-audit': ['planned', 'done', 'cancelled'],
  'quality-finding': ['open', 'closed', 'dismissed'],
  'quality-action': ['open', 'done', 'verified', 'cancelled'],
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
export const KINDS = { 'quality-finding': ['nonconformity', 'observation'], 'quality-action': ['corrective', 'preventive'] } as const;
