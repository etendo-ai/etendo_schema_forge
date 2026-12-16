/**
 * @covers tools/app-shell/src/components/copilot/chatAttachments.js
 */
import { describe, expect, it } from 'vitest';
import {
  ACCEPT, MAX_FILE_BYTES, MAX_FILES, MAX_TURN_BYTES, attachableType, filesFromClipboard, pastedFilesToAttach, readAttachment, selectAttachable, toFilePart,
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
});

// A clipboard as the browser gives it: file items (getAsFile) and optional text.
const clip = (files = [], text = '') => ({
  items: [
    ...files.map(f => ({ kind: 'file', type: f.type, getAsFile: () => f })),
    ...(text ? [{ kind: 'string', type: 'text/plain', getAsFile: () => null }] : []),
  ],
  getData: type => (type === 'text/plain' ? text : ''),
});
const realFile = (name, type = 'image/png') => new File(['x'], name, { type });
const NOW = new Date(2026, 11, 16, 10, 15, 30);
const OPTIONS = { baseName: 'screenshot', now: NOW };

describe('filesFromClipboard', () => {
  it('names a generic image.png and keeps its type', () => {
    const [out] = filesFromClipboard(clip([realFile('image.png')]), OPTIONS);
    expect(out.name).toBe('screenshot-20261216-101530.png');
    expect(out.type).toBe('image/png');
  });

  it('returns [] for text only items', () => {
    expect(filesFromClipboard(clip([], 'hello'), OPTIONS)).toEqual([]);
  });

  it('gives distinct names to several nameless images', () => {
    const out = filesFromClipboard(clip([realFile('image.png'), realFile('', 'image/jpeg')]), OPTIONS);
    expect(out.map(f => f.name)).toEqual(['screenshot-20261216-101530-1.png', 'screenshot-20261216-101530-2.jpg']);
  });

  it('handles null clipboardData and the files fallback', () => {
    const f = realFile('a.png');
    expect(filesFromClipboard(null, OPTIONS)).toEqual([]);
    expect(filesFromClipboard({ files: [f] }, OPTIONS)).toEqual([f]);
  });

  it('keeps a file that has its own name', () => {
    const [out] = filesFromClipboard(clip([realFile('report.pdf', 'application/pdf')]), OPTIONS);
    expect(out.name).toBe('report.pdf');
    expect(out.type).toBe('application/pdf');
  });

  it('drops items whose getAsFile is null', () => {
    const data = { items: [{ kind: 'file', type: 'image/png', getAsFile: () => null }] };
    expect(filesFromClipboard(data, OPTIONS)).toEqual([]);
  });
});

describe('pastedFilesToAttach', () => {
  it('lets spreadsheet text win over its rendered image', () => {
    expect(pastedFilesToAttach(clip([realFile('image.png')], 'A\tB\n1\t2'), OPTIONS)).toEqual([]);
  });

  it('lets text win over a nameless image', () => {
    expect(pastedFilesToAttach(clip([realFile('')], 'text'), OPTIONS)).toEqual([]);
  });

  it('attaches a screenshot with no text', () => {
    const out = pastedFilesToAttach(clip([realFile('image.png')]), OPTIONS);
    expect(out.map(f => f.name)).toEqual(['screenshot-20261216-101530.png']);
  });

  it('treats whitespace-only text as no text', () => {
    expect(pastedFilesToAttach(clip([realFile('image.png')], '  \n'), OPTIONS)).toHaveLength(1);
  });

  it('attaches a named file even with text on the clipboard', () => {
    const out = pastedFilesToAttach(clip([realFile('invoice.pdf', 'application/pdf')], '/tmp/invoice.pdf'), OPTIONS);
    expect(out.map(f => f.name)).toEqual(['invoice.pdf']);
  });

  it('attaches all files when one has its own name', () => {
    const out = pastedFilesToAttach(clip([realFile('image.png'), realFile('diagram.png')], 'x'), OPTIONS);
    expect(out).toHaveLength(2);
    expect(out[1].name).toBe('diagram.png');
  });

  it('returns [] with text only', () => {
    expect(pastedFilesToAttach(clip([], 'just text'), OPTIONS)).toEqual([]);
  });
});
