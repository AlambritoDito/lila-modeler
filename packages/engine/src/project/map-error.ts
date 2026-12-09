/**
 * The error of the map functions (RM-02). Created by #783 with `LILA-NO-MAP`; the map operations
 * (#778, `map-ops.ts`) add the in-use refusals (§ 7.3, § 7.4), a stale revision, and
 * `LILA-MAP-INVALID` for a map an operation will not write (a bad field, or beyond § 2.1).
 */

export type MapErrorCode = 'LILA-NO-MAP' | 'LILA-MAP-IN-USE' | 'LILA-PROCESS-IN-USE' | 'LILA-REVISION' | 'LILA-MAP-INVALID';

/** What an error is about: the map, and the node or link when there is one. */
export interface MapErrorDetails {
  readonly map?: string;
  /** In-use refusals: the nodes that target the map or process, as `<map id>/<node id>`. */
  readonly uses?: readonly string[];
  /** `LILA-REVISION`: the revision the caller read, and the one stored. */
  readonly expected?: number;
  readonly actual?: number;
}

export class MapError extends Error {
  constructor(
    readonly code: MapErrorCode,
    message: string,
    readonly details: MapErrorDetails = {},
  ) {
    super(message);
    this.name = 'MapError';
  }
}
