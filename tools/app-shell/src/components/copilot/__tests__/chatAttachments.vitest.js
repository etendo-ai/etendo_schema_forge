import { describe, expect, it } from 'vitest';
import {
  ACCEPT, MAX_FILE_BYTES, MAX_FILES, MAX_TURN_BYTES, attachableType, messageFiles, readAttachment, selectAttachable, toFilePart,
  withoutEarlierFileData,
} from '../chatAttachments.js';

const file = (name, type, size = 10) => ({ name, type, size });

describe('attachable types', () => {
  it('accepts images and the documents support can use', () => {
    expect(attachableType(file('a.png', 'image/png'))).toBe('image/png');
    expect(attachableType(file('a.pdf', 'application/pdf'))).toBe('application/pdf');
    expect(attachableType(file('a.csv', 'text/csv'))).toBe('text/csv');
    expect(attachableType(file('a.txt', 'text/plain'))).toBe('text/plain');
  });

  it('reads the extension when the browser gives no type (typical for .csv, .md, .docx)', () => {
    expect(attachableType(file('Contrato.DOCX', ''))).toBe('application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    expect(attachableType(file('datos.xlsx', 'application/octet-stream'))).toBe('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    expect(attachableType(file('notas.md', ''))).toBe('text/markdown');
  });

  it('refuses audio, video, archives, scripts and svg', () => {
    for (const f of [file('a.mp3', 'audio/mpeg'), file('a.mp4', 'video/mp4'), file('a.zip', 'application/zip'),
      file('a.exe', 'application/octet-stream'), file('a.html', 'text/html'), file('a.svg', 'image/svg+xml'), file('x', '')]) {
      expect(attachableType(f)).toBe('');
    }
  });

  it('offers the same types in the file picker', () => {
    expect(ACCEPT).toBe('image/*,.pdf,.docx,.xlsx,.csv,.txt,.md');
  });
});

describe('selectAttachable', () => {
  it('accepts valid files and names the rejected ones with the reason', () => {
    const { accepted, rejected } = selectAttachable([], [
      file('ok.pdf', 'application/pdf'), file('voz.mp3', 'audio/mpeg'), file('grande.pdf', 'application/pdf', MAX_FILE_BYTES + 1),
    ]);
    expect(accepted.map(f => f.name)).toEqual(['ok.pdf']);
    expect(rejected).toEqual([{ name: 'voz.mp3', reason: 'type' }, { name: 'grande.pdf', reason: 'size' }]);
  });

  it('takes 10 files at most, counting the ones already pending', () => {
    const pending = Array.from({ length: MAX_FILES - 2 }, () => ({ size: 1 }));
    const picked = [file('a.txt', 'text/plain'), file('b.txt', 'text/plain'), file('c.txt', 'text/plain')];
    const { accepted, rejected } = selectAttachable(pending, picked);
    expect(accepted).toHaveLength(2);
    expect(rejected).toEqual([{ name: 'c.txt', reason: 'count' }]);
  });

  it('takes 20 MB at most per message', () => {
    const eight = 8 * 1024 * 1024;
    const { accepted, rejected } = selectAttachable([{ size: eight }], [
      file('a.pdf', 'application/pdf', eight), file('b.pdf', 'application/pdf', eight),
    ]);
    expect(accepted.map(f => f.name)).toEqual(['a.pdf']);
    expect(rejected).toEqual([{ name: 'b.pdf', reason: 'total' }]);
    expect(MAX_TURN_BYTES).toBe(20 * 1024 * 1024);
  });
});

describe('readAttachment', () => {
  it('reads a file as a base64 data URL file part with its size, and the part leaves the size out when sent', async () => {
    const part = await readAttachment(new File(['hola'], 'nota.txt', { type: 'text/plain' }));
    expect(part).toEqual({
      type: 'file', mediaType: 'text/plain', filename: 'nota.txt', url: 'data:text/plain;base64,aG9sYQ==', size: 4,
    });
    expect(toFilePart(part)).toEqual({ type: 'file', mediaType: 'text/plain', filename: 'nota.txt', url: 'data:text/plain;base64,aG9sYQ==' });
  });

  it('sends the type it deduced when the browser gave none', async () => {
    const part = await readAttachment(new File(['a,b'], 'datos.csv', { type: '' }));
    expect(part.mediaType).toBe('text/csv');
  });
});

describe('withoutEarlierFileData', () => {
  const withFile = (id, role, name) => ({
    id, role, parts: [{ type: 'text', text: id }, { type: 'file', mediaType: 'image/png', filename: name, url: 'data:image/png;base64,QUJD' }],
  });

  it('keeps the bytes only for the files of the last message, when it is the user\'s', () => {
    const out = withoutEarlierFileData([withFile('m1', 'user', 'viejo.png'), { id: 'm2', role: 'assistant', parts: [{ type: 'text', text: 'ok' }] }, withFile('m3', 'user', 'nuevo.png')]);
    expect(out[0].parts[1]).toEqual({ type: 'file', mediaType: 'image/png', filename: 'viejo.png', url: 'data:image/png;base64,' });
    expect(out[1]).toEqual({ id: 'm2', role: 'assistant', parts: [{ type: 'text', text: 'ok' }] });
    expect(out[2].parts[1].url).toBe('data:image/png;base64,QUJD');
  });

  it('sends no bytes at all when the last message is not the user\'s (a tool step, a regeneration)', () => {
    const out = withoutEarlierFileData([withFile('m1', 'user', 'a.png'), { id: 'm2', role: 'assistant', parts: [{ type: 'text', text: 'ok' }] }]);
    expect(out[0].parts[1].url).toBe('data:image/png;base64,');
  });

  it('leaves messages without files untouched', () => {
    const plain = { id: 'm1', role: 'user', parts: [{ type: 'text', text: 'hola' }] };
    expect(withoutEarlierFileData([plain])[0]).toBe(plain);
  });

  it('lists the names of a message\'s files for the chips', () => {
    expect(messageFiles(withFile('m1', 'user', 'a.png'))).toEqual([{ name: 'a.png' }]);
    expect(messageFiles({ parts: [{ type: 'text', text: 'x' }] })).toEqual([]);
  });
});
