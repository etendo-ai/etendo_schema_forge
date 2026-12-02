/**
 * @covers tools/ai-bff/src/supportAttachments.js
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_FILES, MAX_FILE_BYTES, MAX_TURN_BYTES, allowedMimeType, attachmentNote, base64Bytes, createAttachmentStore,
  extractFiles, parseDataUrl, toWireAttachments, turnFiles, withAttachmentNotes,
} from '../src/supportAttachments.js';

const url = (mime, text) => `data:${mime};base64,${Buffer.from(text).toString('base64')}`;
const file = (filename, mediaType, text) => ({ type: 'file', filename, mediaType, url: url(mediaType, text) });
const user = (...parts) => ({ id: 'm', role: 'user', parts });

test('the allowed types are the images and documents ValerIA accepts; anything else is not', () => {
  for (const [mime, name] of [
    ['image/png', 'a.png'], ['image/jpeg', 'a.jpg'], ['application/pdf', 'a.pdf'],
    ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'a.docx'],
    ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'a.xlsx'],
    ['text/csv', 'a.csv'], ['text/plain', 'a.txt'], ['text/markdown', 'a.md'],
  ]) assert.equal(allowedMimeType(mime, name), mime);
  for (const [mime, name] of [
    ['audio/mpeg', 'a.mp3'], ['video/mp4', 'a.mp4'], ['application/zip', 'a.zip'], ['text/html', 'a.html'],
    ['image/svg+xml', 'a.svg'], ['application/octet-stream', 'a.exe'], ['', 'sin_extension'],
  ]) assert.equal(allowedMimeType(mime, name), null, `${mime} ${name}`);
});

test('a browser that sends no type is read by the extension', () => {
  assert.equal(allowedMimeType('', 'Contrato.DOCX'), 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  assert.equal(allowedMimeType('application/octet-stream', 'datos.csv'), 'text/csv');
  assert.equal(allowedMimeType('text/csv; charset=utf-8', 'x'), 'text/csv');
});

test('data URLs: base64 only, bytes counted without decoding', () => {
  assert.deepEqual(parseDataUrl(url('image/png', 'PNG')), { mimeType: 'image/png', data: Buffer.from('PNG').toString('base64') });
  assert.equal(parseDataUrl('data:text/plain,hola'), null);
  assert.equal(parseDataUrl('data:image/png;base64,'), null);
  assert.equal(parseDataUrl('https://x/y.png'), null);
  assert.equal(parseDataUrl(undefined), null);
  assert.equal(base64Bytes(Buffer.from('abcd').toString('base64')), 4);
  assert.equal(base64Bytes(Buffer.from('abcde').toString('base64')), 5);
  assert.equal(base64Bytes(Buffer.from('abcdef').toString('base64')), 6);
});

test('extractFiles reads the file parts of a message, in order, with the type it is sent as', () => {
  const { files, skipped } = extractFiles(user(
    { type: 'text', text: 'mira' }, file('a.png', 'image/png', 'PNG'), file('b.pdf', 'application/pdf', '%PDF')));
  assert.deepEqual(skipped, []);
  assert.deepEqual(files.map(f => [f.name, f.mimeType, f.size]), [['a.png', 'image/png', 3], ['b.pdf', 'application/pdf', 4]]);
  assert.equal(Buffer.from(files[0].data, 'base64').toString(), 'PNG');
});

test('extractFiles skips (and says why, never the content) the types that are not allowed, big files, and beyond the caps', () => {
  const big = Buffer.alloc(MAX_FILE_BYTES + 1).toString('base64');
  const message = user(
    file('voz.mp3', 'audio/mpeg', 'x'),
    { type: 'file', filename: 'grande.pdf', mediaType: 'application/pdf', url: `data:application/pdf;base64,${big}` },
    file('ok.txt', 'text/plain', 'ok'));
  const { files, skipped } = extractFiles(message);
  assert.deepEqual(files.map(f => f.name), ['ok.txt']);
  assert.deepEqual(skipped, [{ name: 'voz.mp3', reason: 'type' }, { name: 'grande.pdf', reason: 'size' }]);
  assert.equal(JSON.stringify(skipped).includes('base64'), false);

  const many = extractFiles(user(...Array.from({ length: MAX_FILES + 3 }, (_, i) => file(`f${i}.txt`, 'text/plain', `n${i}`))));
  assert.equal(many.files.length, MAX_FILES);
  assert.deepEqual(many.skipped.map(s => s.reason), ['count', 'count', 'count']);

  // Three 8 MB files: the third would pass 20 MB.
  const eight = Buffer.alloc(8 * 1024 * 1024).toString('base64');
  const part = n => ({ type: 'file', filename: `${n}.pdf`, mediaType: 'application/pdf', url: `data:application/pdf;base64,${eight}` });
  const total = extractFiles(user(part(1), part(2), part(3)));
  assert.equal(total.files.length, 2);
  assert.deepEqual(total.skipped, [{ name: '3.pdf', reason: 'total' }]);
  assert.ok(MAX_TURN_BYTES >= 2 * 8 * 1024 * 1024 && MAX_TURN_BYTES < 3 * 8 * 1024 * 1024);
});

test('a 13 MB data URL is read without trouble', () => {
  const data = Buffer.alloc(9 * 1024 * 1024, 7).toString('base64');
  const { files } = extractFiles(user({ type: 'file', filename: 'x.pdf', mediaType: 'application/pdf', url: `data:application/pdf;base64,${data}` }));
  assert.equal(files.length, 1);
  assert.equal(files[0].size, 9 * 1024 * 1024);
});

test('a file part without bytes (the front empties those of earlier turns) is not a file of this turn', () => {
  const emptied = { type: 'file', filename: 'viejo.png', mediaType: 'image/png', url: 'data:image/png;base64,' };
  assert.deepEqual(extractFiles(user(emptied)), { files: [], skipped: [] });
});

test('file names lose paths, quotes and control characters; a nameless file gets one', () => {
  const part = (filename, i = 0) => extractFiles(user({ type: 'file', filename, mediaType: 'text/plain', url: url('text/plain', 'x') })).files[i];
  assert.equal(part('C:\\Users\\ana\\nota.txt').name, 'nota.txt');
  assert.equal(part('../../etc/passwd').name, 'passwd');
  assert.equal(part('a"b\nc.txt').name, 'a_b_c.txt');
  assert.equal(part(undefined).name, 'archivo_1');
});

test('only the files of the last message count, and only when it is the user\'s', () => {
  const old = user(file('viejo.png', 'image/png', 'old'));
  const now = user(file('nuevo.png', 'image/png', 'new'));
  assert.deepEqual(turnFiles([old, { role: 'assistant', parts: [{ type: 'text', text: 'ok' }] }, now]).files.map(f => f.name), ['nuevo.png']);
  assert.deepEqual(turnFiles([now, { role: 'assistant', parts: [{ type: 'text', text: 'ok' }] }]).files, []);
  assert.deepEqual(turnFiles([]).files, []);
  assert.deepEqual(turnFiles(undefined).files, []);
});

test('the model gets a note per file, never the bytes, and the note does not depend on the bytes', () => {
  const message = user({ type: 'text', text: 'mira' }, file('a.png', 'image/png', 'SECRETBYTES'));
  const [noted] = withAttachmentNotes([message]);
  assert.deepEqual(noted.parts, [{ type: 'text', text: 'mira' }, { type: 'text', text: '[Attached file: a.png (image/png)]' }]);
  assert.equal(JSON.stringify(noted).includes('base64'), false);
  // The same file with its bytes emptied (an earlier turn) reads the same.
  const emptied = { ...message, parts: [message.parts[0], { ...message.parts[1], url: 'data:image/png;base64,' }] };
  assert.deepEqual(withAttachmentNotes([emptied])[0].parts, noted.parts);
  assert.equal(attachmentNote(message.parts[1]), '[Attached file: a.png (image/png)]');
  // Messages without files are returned as they are.
  const plain = user({ type: 'text', text: 'hola' });
  assert.equal(withAttachmentNotes([plain])[0], plain);
  assert.deepEqual(withAttachmentNotes(undefined), []);
});

test('the wire format is name, mimeType and data only', () => {
  assert.deepEqual(toWireAttachments([{ name: 'a', mimeType: 'text/plain', data: 'eA==', size: 1, hash: 'h' }]), [{ name: 'a', mimeType: 'text/plain', data: 'eA==' }]);
  assert.deepEqual(toWireAttachments(undefined), []);
});

// --- the store ---

const stored = (name, text) => ({ name, mimeType: 'text/plain', data: Buffer.from(text).toString('base64'), size: Buffer.byteLength(text) });

test('the store keeps a chat\'s files across turns, without duplicates, until cleared', () => {
  const store = createAttachmentStore();
  store.add('chat-1', [stored('a.txt', 'aaa')]);
  store.add('chat-1', [stored('a.txt', 'aaa'), stored('b.txt', 'bbb')]);
  assert.deepEqual(store.list('chat-1').map(f => f.name), ['a.txt', 'b.txt']);
  assert.deepEqual(store.list('chat-2'), []);
  assert.equal('hash' in store.list('chat-1')[0], false);
  store.clear('chat-1');
  assert.deepEqual(store.list('chat-1'), []);
  assert.equal(store.size, 0);
});

test('the store caps files and bytes per chat and says what it left out', () => {
  const store = createAttachmentStore({ maxFilesPerChat: 2, maxBytesPerChat: 10 });
  const skipped = store.add('c', [stored('a', '1234'), stored('b', '5678'), stored('c', 'x')]);
  assert.deepEqual(skipped, [{ name: 'c', reason: 'count' }]);
  const bytes = createAttachmentStore({ maxFilesPerChat: 5, maxBytesPerChat: 10 });
  assert.deepEqual(bytes.add('c', [stored('a', '123456'), stored('b', '78901')]), [{ name: 'b', reason: 'total' }]);
});

test('the store forgets after its time to live and evicts the least recently used chat over the total cap', () => {
  let t = 0;
  const store = createAttachmentStore({ ttlMs: 1000, maxTotalBytes: 8, now: () => t });
  store.add('old', [stored('a', '12345')]);
  t = 500;
  store.add('new', [stored('b', '12345')]); // 10 bytes in total > 8: the oldest goes
  assert.deepEqual(store.list('old'), []);
  assert.equal(store.list('new').length, 1);
  t = 2000;
  assert.deepEqual(store.list('new'), [], 'expired');
});

test('the store with no time to live keeps nothing', () => {
  const store = createAttachmentStore({ ttlMs: 0 });
  store.add('c', [stored('a', 'x')]);
  assert.deepEqual(store.list('c'), []);
});

test('withAttachmentNotes keeps the file parts that keep() claims and notes the rest', () => {
  const csv = file('a.csv', 'text/csv', 'x');
  const png = file('a.png', 'image/png', 'y');
  const out = withAttachmentNotes([user(png, csv), user(png, csv)], (part, index) => index === 1 && part.mediaType === 'text/csv');
  assert.deepEqual(out[0].parts.map(p => p.type), ['text', 'text']);
  assert.deepEqual(out[1].parts.map(p => p.type), ['text', 'file']);
  assert.match(out[1].parts[0].text, /\[Attached file: a\.png \(image\/png\)\]/);
});
