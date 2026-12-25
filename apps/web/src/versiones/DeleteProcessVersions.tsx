/**
 * What the confirmation of deleting a process says about its versions (#1238, VERSIONS § 3.4): how
 * many they are and a box, not ticked, to delete them too. The dialog is the app's: it holds the box,
 * asks again when `processVersionIds` changes, and on confirm runs the engine's `deleteProcessVersions`
 * after every refusal.
 */
import type { ProjectDocument } from '@lila-modeler/engine/project';
import { useLocale, useStrings } from '../i18n';
import { versionTexts } from './comun';
import { versionsOfProcess } from './comunVersiones';
import './versiones.css';

/** The ids of the versions of the process with id `process`; a version 1 process has no id and none. */
export const processVersionIds = (document: ProjectDocument, process: string | undefined): readonly string[] =>
  versionsOfProcess(document, process).map((card) => card.id);

export function DeleteProcessVersions({ count, checked, onChange }: {
  readonly count: number;
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
}): React.JSX.Element | null {
  const D = useStrings().versiones.deleteProcess;
  const texts = versionTexts(useLocale());
  if (count === 0) return null;
  return (
    <div className="versiones-proceso">
      <p>{D.has(count)}</p>
      <label><input type="checkbox" checked={checked} onChange={(e) => onChange(e.currentTarget.checked)} /><span>{D.too(count)}</span></label>
      <p role="status">{checked ? `${D.released} ${texts.deleteConfirm()} ${texts.deleteSave()}` : D.kept(count)}</p>
    </div>
  );
}
