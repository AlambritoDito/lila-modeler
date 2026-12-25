// @vitest-environment jsdom
/** #1236: where the files of a saved version go, in the browser and in the desktop app. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { VersionExport } from './versiones/VersionViewer';

const mocks = vi.hoisted(() => ({ desktop: false, descargar: vi.fn(), imprimir: vi.fn() }));
vi.mock('./useMenuNativo', () => ({ get DESKTOP() { return mocks.desktop; } }));
vi.mock('./exportarDiagrama', async (real) => ({ ...(await real<object>()), descargar: mocks.descargar, imprimirSvg: mocks.imprimir }));

const { exportarDeVersion } = await import('./useExportaciones');

afterEach(() => { mocks.desktop = false; vi.unstubAllGlobals(); vi.clearAllMocks(); });

const bytes = new Uint8Array([0xef, 0xbb, 0xbf, 0x3c, 0x0d, 0x0a]);
const file = (type: VersionExport['type'], data: Uint8Array | string): VersionExport => ({ name: 'Check-in 1.0', type, data, mime: `x/${type}` });

describe('in the browser', () => {
  it('prints a PDF and downloads the rest, with its bytes and type', async () => {
    await exportarDeVersion(file('pdf', '<svg/>'));
    expect(mocks.imprimir).toHaveBeenCalledExactlyOnceWith('<svg/>', 'Check-in 1.0');
    expect(mocks.descargar).not.toHaveBeenCalled();
    await exportarDeVersion(file('bpmn', bytes));
    const [blob, name] = mocks.descargar.mock.calls[0]! as [Blob, string];
    expect([name, blob.type]).toEqual(['Check-in 1.0.bpmn', 'x/bpmn']);
    const read = await new Promise<ArrayBuffer>((done) => { const r = new FileReader(); r.onload = () => done(r.result as ArrayBuffer); r.readAsArrayBuffer(blob); });
    expect([...new Uint8Array(read)]).toEqual([...bytes]);
  });

  it('rejects when nothing could be printed', async () => {
    mocks.imprimir.mockImplementationOnce(() => { throw new Error('no printer'); });
    await expect(exportarDeVersion(file('pdf', '<svg/>'))).rejects.toThrow('no printer');
  });
});

describe('in the desktop app', () => {
  it('hands every type to the save dialog; a cancel is not an error and a failed write rejects', async () => {
    const exportar = vi.fn(async (): Promise<string | null> => null);
    mocks.desktop = true;
    vi.stubGlobal('lila', { exportar });
    for (const [type, data] of [['pdf', '<svg/>'], ['bpmn', bytes]] as const) {
      await expect(exportarDeVersion(file(type, data))).resolves.toBeUndefined();
      expect(exportar).toHaveBeenLastCalledWith({ nombre: 'Check-in 1.0', tipo: type, datos: data });
    }
    expect(mocks.imprimir).not.toHaveBeenCalled();
    expect(mocks.descargar).not.toHaveBeenCalled();
    exportar.mockRejectedValueOnce(new Error('EACCES'));
    await expect(exportarDeVersion(file('bpmn', bytes))).rejects.toThrow('EACCES');
  });
});
