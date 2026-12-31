// @covers gateway/src/openapi/getting-started-description.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gettingStartedDescription } from '../../src/openapi/getting-started-description.ts';

test('the getting-started text is a non-empty string', () => {
  assert.equal(typeof gettingStartedDescription, 'string');
  assert.ok(gettingStartedDescription.trim().length > 0);
});

test('the public OpenAPI text references no internal host (ETP-6783)', () => {
  assert.doesNotMatch(gettingStartedDescription, /localhost|127\.0\.0\.1/);
});

test('the API key example uses the public origin', () => {
  assert.ok(gettingStartedDescription.includes('https://app.etendo.ai/oauth2/api-keys'));
});
