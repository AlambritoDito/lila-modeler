/**
 * The status of a KPI value (#968, RM-05 § 6.3): a shape of its own and a word, never colour alone;
 * "old" and "no value" are words too. Also used by the views of #969 and #972.
 */
import type { KpiReading } from '@lila-modeler/engine/project';
import { useStrings } from './i18n';

interface Props {
  readonly status: KpiReading['status'];
  /** Whether there is a value at all: without one there is nothing to judge. */
  readonly hasValue?: boolean;
  readonly old?: KpiReading['old'];
  /** The date of the value, said with an old age. */
  readonly date?: string;
}

/** Circle, triangle, square; an empty ring for no status. */
const SHAPES = {
  met: <circle cx="6" cy="6" r="5" />,
  near: <path d="M6 1 11.5 11H.5Z" />,
  missed: <rect x="1" y="1" width="10" height="10" />,
  none: <circle cx="6" cy="6" r="4.25" fill="none" stroke="currentColor" strokeWidth="1.5" />,
} as const;

/** `said` with `date` kept on one line: it would break at its hyphens. */
function enUnaPieza(said: string, date: string): React.ReactNode {
  const at = date === '' ? -1 : said.indexOf(date);
  return at < 0 ? said : <>{said.slice(0, at)}<span className="kpi-fecha">{date}</span>{said.slice(at + date.length)}</>;
}

export function KpiStatusMark({ status, hasValue = true, old = null, date = '' }: Props): React.JSX.Element {
  const K = useStrings().tableroKpi;
  const word = status !== null ? K.estado[status] : hasValue ? K.sinEstado : K.sinValor;
  return (
    <span className={`kpi-marca kpi-${status ?? 'none'}`}>
      <svg viewBox="0 0 12 12" width="12" height="12" fill="currentColor" aria-hidden="true" focusable="false">{SHAPES[status ?? 'none']}</svg>
      <span>{old === null ? word : <>{word}, {enUnaPieza(K.antiguo[old](date), date)}</>}</span>
    </span>
  );
}
