/** The versions Hotel of the engine (#1222) as a `VersionsHost` in memory: for the tests of the screens and their demo page. */
import type { ProjectDocument, ReadVersionFile } from '@lila-modeler/engine/project';
import type { Current, VersionsHost } from './host';

export interface MemoryHost extends VersionsHost {
  /** The project as `change` left it. */
  document: ProjectDocument;
  /** How many times a document was put in the app: 0 when nothing was changed. */
  changes: number;
}

export interface MemoryOptions {
  readonly onCanvas: string;
  readonly today?: string;
  readonly showIds?: boolean;
  /** Called after each change, to draw again. */
  readonly onChange?: (host: MemoryHost) => void;
}

export function memoryHost(document: ProjectDocument, read: ReadVersionFile, options: MemoryOptions): MemoryHost {
  const host: MemoryHost = {
    document,
    changes: 0,
    get revision() { return host.document; },
    current: async (): Promise<Current> => ({ document: host.document, onCanvas: options.onCanvas }),
    read,
    change: async (operation) => {
      const result = await operation(host.document, read);
      host.document = result.document;
      host.changes += 1;
      options.onChange?.(host);
      return result;
    },
    today: () => options.today ?? '2027-01-01',
    showIds: options.showIds ?? false,
    theme: 'lila-light',
  };
  return host;
}
