/**
 * The warnings of the quality records as the problem list of the app takes them (RM-10 § 9.1): the
 * engine's, none while the records are off. They are of integrity, not of dates, and none sits on a
 * shape of the diagram, so a click on one selects nothing.
 */
import type { Locale } from '@lila-modeler/engine/messages';
import { processesOf, qualityEnabled, qualityWarnings, recordModels, versionModelReader, type ProjectDocument, type ReadVersionFile } from '@lila-modeler/engine/project';
import { useEffect, useRef, useState } from 'react';
import type { Problema } from '../escenarioModelo';
import { useLocale } from '../i18n';
import type { QualityHost } from './host';

export async function qualityProblems(document: ProjectDocument, read: ReadVersionFile, locale: Locale): Promise<Problema[]> {
  // Off, the engine reads no model and gives none.
  const models = await recordModels(document, versionModelReader(document, read));
  return (await qualityWarnings(document, { locale, models })).map((warning) => ({
    // The path is the record's file, never `elements.…`: no marker and no step of the panel takes it.
    ruta: 'file' in warning ? warning.file : 'records',
    mensaje: warning.message,
    severidad: 'warning' as const,
    codigo: warning.code,
  }));
}

/**
 * What the warnings of `document` are made of, to compare by identity: the records, the catalog, the
 * versions and, of each process, its id and the ids in its diagram. Where a shape stands, or what an
 * element is called, is not among them, so an edit of the drawing computes nothing again.
 */
function madeOf(document: ProjectDocument): readonly unknown[] {
  if (!qualityEnabled(document)) return ['off'];
  const ids = processesOf(document).map((p) => [p.id, ...[...p.model.xml.matchAll(/\sid=(["'])(.*?)\1/g)].map((m) => m[2]!).sort()]);
  return [document.qualityRecords, document.catalog, document.versions, JSON.stringify(ids)];
}

const NONE: readonly Problema[] = [];

/** `qualityProblems` of the project of the host, again on each of its revisions; `[]` when it cannot be read. */
export function useQualityProblems(host: QualityHost): readonly Problema[] {
  const locale = useLocale();
  const [problems, setProblems] = useState(NONE);
  /** The last warnings asked for, and what they were made of. */
  const last = useRef<{ readonly of: readonly unknown[]; readonly given: Promise<readonly Problema[]> } | null>(null);
  useEffect(() => {
    let live = true;
    const show = (next: readonly Problema[]): void => {
      // The same empty list each time: a project without records draws nothing again.
      if (live) setProblems(next.length === 0 ? NONE : next);
    };
    host.current().then((document) => {
      if (!live) return NONE; // A later revision asks.
      const of = [locale, ...madeOf(document)];
      const before = last.current;
      if (before !== null && before.of.length === of.length && of.every((part, i) => part === before.of[i])) return before.given;
      const given = qualityProblems(document, host.read, locale);
      last.current = { of, given };
      given.catch(() => { last.current = null; });
      return given;
    }).then(show, () => show(NONE));
    return () => { live = false; };
  }, [host.revision, locale]); // eslint-disable-line react-hooks/exhaustive-deps
  return problems;
}
