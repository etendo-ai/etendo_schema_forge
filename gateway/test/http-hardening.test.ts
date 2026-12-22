// @covers gateway/src/http-hardening.ts
import 'reflect-metadata';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { hardenHttpAdapter } from '../src/http-hardening.ts';

@Module({})
class EmptyModule {}

/** Boots a minimal app with a /healthz route, as main.ts wires its own; `harden` applies the module under test. */
async function headersOf(harden: boolean): Promise<Headers> {
  const app = await NestFactory.create<NestExpressApplication>(EmptyModule, { logger: false });
  if (harden) hardenHttpAdapter(app);
  app.getHttpAdapter().get('/healthz', (_req: unknown, res: { json(body: unknown): void }) => res.json({ status: 'ok' }));
  await app.listen(0);
  try {
    const { port } = app.getHttpServer().address() as AddressInfo;
    const res = await fetch(`http://127.0.0.1:${port}/healthz`);
    await res.text();
    return res.headers;
  } finally {
    await app.close();
  }
}

test('without hardenHttpAdapter Express announces itself (the control)', async () => {
  assert.equal((await headersOf(false)).get('x-powered-by'), 'Express');
});

test('hardenHttpAdapter removes X-Powered-By from the answers', async () => {
  assert.equal((await headersOf(true)).get('x-powered-by'), null);
});
