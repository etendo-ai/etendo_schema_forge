// @covers infra/cloudfront-functions/etendo-path-rewrite.js
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const SOURCE = readFileSync(
  new URL('../../infra/cloudfront-functions/etendo-path-rewrite.js', import.meta.url),
  'utf8',
);
const handler = vm.runInNewContext(`${SOURCE}\nhandler;`);

const run = (uri) => handler({ request: { method: 'POST', uri, headers: {} } });

const BLOCKED = {
  'plain paths': [
    '/etendo/security/Login',
    '/etendo/security/Login_FS.html',
    '/etendo/security/SessionActive',
    '/etendo/security',
    '/etendo/security/',
    '/etendo/sws/login',
    '/etendo/sws/login/',
  ],
  'case variants': ['/etendo/Security/LOGIN', '/etendo/SWS/Login', '/ETENDO/sws/login'],
  'percent encoding': [
    '/etendo/%73ws/login',
    '/etendo/sws/log%69n',
    '/etendo/%73ecurity/Login',
    '/etendo/%53ECURITY/Login',
    '/etendo%2Fsws%2Flogin',
    '/etendo/%2573ws/login',
    '/etendo/sws%252Flogin',
  ],
  'extra slashes and backslashes': [
    '//etendo/sws/login',
    '/etendo//sws//login',
    '/etendo///security/Login',
    '/etendo\\sws\\login',
    '/etendo/sws%5Clogin',
  ],
  'dot segments': [
    '/etendo/./sws/login',
    '/etendo/sws/go/../login',
    '/etendo/sws/go/%2e%2e/login',
    '/etendo/sws/neo/%2E%2E/%2E%2E/security/Login',
  ],
  'path parameters': [
    '/etendo/sws/login;jsessionid=ABC',
    '/etendo/sws;x=1/login',
    '/etendo/sws/go/..;/login',
    // Tomcat drops the whole raw ";..." segment before it decodes, so this is /etendo/sws/login.
    '/etendo/sws/login;%2F..%2F..',
    // Here the ";" only appears after decoding once, and the next ".." removes that segment.
    '/etendo/x%3B/../security/Login',
  ],
  'escapes through the rewritten behaviors': [
    '/oauth2/..;/security/Login',
    '/oauth2/..;/sws/login',
    '/oauth2/%2e%2e/security/Login',
    '/oauth2/../sws/login',
    '/oauth2/../../etendo/sws/login',
    '/mcp/../../security/Login',
    '/mcp/%2e%2e/login',
  ],
};

const UNCHANGED = [
  '/etendo/sws/go/login',
  '/etendo/sws/go/session',
  '/etendo/sws/neo/sales-order/header',
  '/etendo/sws/neo/security/roles',
  '/etendo/sws/mcp',
  '/etendo/sws/mcp/.well-known/oauth-protected-resource',
  '/etendo/oauth2/token',
  '/etendo/meta/Window/123',
  '/etendo/org.openbravo.service.json.jsonrest/Organization',
  '/etendo/webhooks/test',
  '/etendo/web/js/app.js',
  '/etendo/sws/loginx',
  '/etendo/securityfoo',
  '/etendo/sws/neo/product/A%2FB%20100%25',
  '/security/Login',
  '/sales-order',
  '/authorize',
];

const REWRITTEN = {
  '/mcp': '/etendo/sws/mcp',
  '/mcp/messages': '/etendo/sws/mcp/messages',
  '/oauth2/token': '/etendo/oauth2/token',
  '/oauth2/register': '/etendo/oauth2/register',
};

describe('etendo-path-rewrite CloudFront function', () => {
  for (const [group, uris] of Object.entries(BLOCKED)) {
    it(`answers 404 to backoffice login paths: ${group}`, () => {
      for (const uri of uris) {
        const result = run(uri);
        assert.equal(result.statusCode, 404, uri);
        assert.equal(result.uri, undefined, `${uri} must not be forwarded`);
      }
    });
  }

  it('forwards SPA, session, OAuth and MCP paths unchanged', () => {
    for (const uri of UNCHANGED) {
      const result = run(uri);
      assert.equal(result.statusCode, undefined, uri);
      assert.equal(result.uri, uri);
    }
  });

  it('keeps the MCP and OAuth2 rewrites', () => {
    for (const [from, to] of Object.entries(REWRITTEN)) {
      assert.equal(run(from).uri, to, from);
    }
  });

  it('fits the CloudFront Functions size limit', () => {
    assert.ok(Buffer.byteLength(SOURCE, 'utf8') <= 10240);
  });
});
