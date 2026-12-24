/** The quality Hotel of the engine (#1291) as a `QualityHost` in memory: for the tests of the screens and their demo page. */
import type { ProjectDocument, ReadVersionFile } from '@lila-modeler/engine/project';
import type { QualityFiles, QualityHost } from './host';

export interface MemoryQualityHost extends QualityHost {
  /** The project as `change` left it. */
  document: ProjectDocument;
  /** The document before each change, for a test that takes one back. */
  readonly before: ProjectDocument[];
}

export interface MemoryQualityOptions {
  readonly today?: string;
  readonly showIds?: boolean;
  readonly files?: QualityFiles;
  readonly attachments?: QualityHost['attachments'];
  /** Called after each change, to draw again. */
  readonly onChange?: (host: MemoryQualityHost) => void;
}

/** The day the criteria of #919 are read on. */
export const TODAY = '2027-01-05';

export function memoryQualityHost(document: ProjectDocument, read: ReadVersionFile, options: MemoryQualityOptions = {}): MemoryQualityHost {
  const host: MemoryQualityHost = {
    document,
    before: [],
    get revision() { return host.document; },
    current: async () => host.document,
    read,
    change: async (operation) => {
      const result = await operation(host.document);
      if (result.document !== host.document) {
        host.before.push(host.document);
        host.document = result.document;
        options.onChange?.(host);
      }
      return result;
    },
    today: () => options.today ?? TODAY,
    showIds: options.showIds ?? false,
    files: options.files,
    attachments: options.attachments,
  };
  return host;
}
