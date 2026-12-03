import { memoryStore, setLocalStore } from '@/data/local/db';
import { createLocalLabel, createLocalProject, exportProjectCsv, importLocalImages, loadLocalData } from '@/data/local/localData';
import * as localRepo from '@/data/local/localRepo';
import type { AnnotationMark } from '@/types';

// PNG 1×1 mínimo (assinatura + IHDR); basta para inspectImage ler formato e tamanho.
function png(w: number, h: number, extra = 0): Uint8Array {
  const b = new Uint8Array(33 + extra);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(b.buffer).setUint32(16, w);
  new DataView(b.buffer).setUint32(20, h);
  b[24] = 8;
  b[25] = 6;
  return b;
}

const asset = (name: string) => ({ name, size: 33, uri: name, mimeType: 'image/png' });
const mark = (label: string): AnnotationMark => ({ id: Math.random().toString(36), type: 'point', label, isAutoSuggested: false, x: 10, y: 10, createdAt: '' });

describe('modo local (sem login)', () => {
  let projectId: string;
  let imageId: string;

  beforeEach(async () => {
    setLocalStore(memoryStore());
    projectId = await createLocalProject('Teste', '');
    const bytes: Record<string, Uint8Array> = { 'a.png': png(10, 20), 'b.png': png(10, 20, 1), 'c.png': png(10, 20) };
    const report = await importLocalImages(projectId, [asset('a.png'), asset('b.png'), asset('c.png')], undefined, async (a) => bytes[a.name]);
    expect(report.imported).toEqual(['IMG-0001', 'IMG-0002']);
    expect(report.duplicates).toHaveLength(1); // c.png é igual a a.png (mesmo SHA-256)
    const data = await loadLocalData();
    imageId = data.images[0].id;
    expect(data.images).toHaveLength(2);
    expect(data.images[0]).toMatchObject({ width: 10, height: 20, assignedEvaluatorIds: ['local'] });
  });

  it('salva versões com a versão base e recusa conflito', async () => {
    const first = await localRepo.saveVersion(imageId, 0, [mark('reagente'), mark('reagente')], 'obs');
    expect(first).toMatchObject({ ok: true, version_number: 1, class_counts: { reagente: 2 } });
    const stale = await localRepo.saveVersion(imageId, 0, [], '');
    expect(stale).toMatchObject({ ok: false, error: 'VERSION_CONFLICT', current_version: 1 });
    const opened = await localRepo.openAnalysis(imageId);
    expect(opened.ok && opened.latest_version?.marks).toHaveLength(2);
  });

  it('finaliza (só leitura), reabre e restaura sem apagar o histórico', async () => {
    await localRepo.saveVersion(imageId, 0, [mark('reagente')], '');
    await localRepo.finalizeVersion(imageId, 1, [mark('reagente'), mark('nao_reagente')], '');
    expect(await localRepo.saveVersion(imageId, 2, [], '')).toMatchObject({ ok: false, error: 'FORBIDDEN' });
    const opened = await localRepo.openAnalysis(imageId);
    expect(opened.ok && opened.analysis.read_only).toBe(true);

    expect(await localRepo.reopenAnalysis(imageId)).toMatchObject({ ok: true, version_number: 3 });
    expect(await localRepo.restoreVersion(imageId, 1, 3)).toMatchObject({ ok: true, version_number: 4, class_counts: { reagente: 1 } });
    const history = await localRepo.loadHistory(imageId);
    expect(history.map((h) => h.kind)).toEqual(['restauracao', 'reabertura', 'finalizacao', 'manual']);
  });

  it('cria classe e exporta CSV com a coluna dela', async () => {
    await createLocalLabel(projectId, { name: 'Mitose', color: '#22aa55', symbol: 'quadrado' });
    await localRepo.saveVersion(imageId, 0, [mark('mitose')], '');
    const csv = (await exportProjectCsv(projectId)).content.split('\n');
    expect(csv[0]).toContain('Mitose');
    expect(csv[1]).toContain('IMG-0001');
  });
});
