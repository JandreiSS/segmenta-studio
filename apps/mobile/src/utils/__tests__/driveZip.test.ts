import { parseDriveFolderId } from '@/utils/drive';
import { buildEvaluatorZip, evaluatorFolders } from '@/utils/exportZip';
import { buildZip, crc32 } from '@/utils/zip';
import { DEFAULT_LABELS } from '@/utils/classes';

const PASTA = '1AbCdEfGhIjKlMnOpQrStUvWxYz';

describe('link da pasta do Drive', () => {
  it('aceita o link de compartilhamento, o ?id= e o id puro', () => {
    expect(parseDriveFolderId(`https://drive.google.com/drive/folders/${PASTA}?usp=sharing`)).toBe(PASTA);
    expect(parseDriveFolderId(`https://drive.google.com/open?id=${PASTA}`)).toBe(PASTA);
    expect(parseDriveFolderId(`  ${PASTA}  `)).toBe(PASTA);
    expect(parseDriveFolderId('https://exemplo.com')).toBeNull();
  });
});

describe('ZIP', () => {
  it('calcula o CRC-32 padrão', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
  });

  it('monta o arquivo com assinatura, entradas e diretório central', () => {
    const zip = buildZip([{ path: 'a/b.txt', content: 'olá' }]);
    const view = new DataView(zip.buffer);
    expect(view.getUint32(0, true)).toBe(0x04034b50);
    expect(view.getUint32(zip.length - 22, true)).toBe(0x06054b50);
    expect(view.getUint16(zip.length - 12, true)).toBe(1); // entradas
  });

  it('separa as análises numa pasta por avaliador, sem o nome', () => {
    const analysis = (id: string, evaluatorId: string) => ({ id, evaluatorId, marks: [] }) as never;
    const image = (code: string) => ({ code, width: 10, height: 10 }) as never;
    const rows = [
      { analysis: analysis('a1', 'u-b'), image: image('LT01-0001') },
      { analysis: analysis('a2', 'u-a'), image: image('LT01-0001') },
      { analysis: analysis('a3', 'u-a'), image: image('LT01-0002') },
    ];
    expect([...evaluatorFolders(rows).entries()]).toEqual([['u-a', 'avaliador-01'], ['u-b', 'avaliador-02']]);
    const text = new TextDecoder().decode(buildEvaluatorZip('P', rows, DEFAULT_LABELS, 'csv'));
    expect(text).toContain('avaliador-01/LT01-0002.json');
    expect(text).toContain('avaliador-02/LT01-0001.json');
    expect(text).toContain('LEIA-ME.txt');
  });
});
