/** The part of moddle-xml that `moddle.ts` uses; the package ships no types. */
declare module 'moddle-xml' {
  export class Reader {
    constructor(options: { model: object; lax?: boolean });
    handler(typeName: string): object;
    fromXML(xml: string, rootHandler: object): Promise<unknown>;
  }
}
