/**
 * The error of the map functions (RM-02). Created by #783 with `LILA-NO-MAP`; the map operations
 * (#778) add their codes to `MapErrorCode`.
 */

export type MapErrorCode = 'LILA-NO-MAP';

/** What an error is about: the map, and the node or link when there is one. */
export interface MapErrorDetails {
  readonly map?: string;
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
