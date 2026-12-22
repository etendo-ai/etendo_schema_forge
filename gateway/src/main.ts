import 'reflect-metadata';
import { readFileSync } from 'node:fs';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { PUBLIC_API_SCHEMA, type PublicApiSchema } from '@etendo-ai/api-gateway-core';
import { AppModule } from './app.module.ts';
import { buildPerEntityOpenApiPaths } from './openapi/build-per-entity-paths.ts';
import { registerOpenApiRoutes } from './openapi/register-openapi-routes.ts';
import { configureJsonApiBodyParser } from './public-api/json-api-http.ts';
import { JsonLogger } from './logging/json-logger.ts';
import { requestLoggingMiddleware } from './logging/request-logging.middleware.ts';
import { gettingStartedDescription } from './openapi/getting-started-description.ts';
import { hardenHttpAdapter } from './http-hardening.ts';

// The docs page shares the app's origin, so its renderer is pinned and checked by
// hash: a new or tampered CDN release cannot run there. Upgrade both together.
const SCALAR_SCRIPT_URL = 'https://cdn.jsdelivr.net/npm/@scalar/api-reference@1.74.0/dist/browser/standalone.js';
const SCALAR_SCRIPT_INTEGRITY = 'sha384-VXnKAz61Xwc3tbw1P+KKrUP7YbcsSl1Ik4is5UnogJyw9XEYZ5Ay/T1i0zPYtSZH';

async function bootstrap() {
  // The body parser is registered by hand so JSON:API bodies (application/vnd.api+json)
  // are read like application/json. Anything else is refused with 415 by the
  // public controller's negotiation guard before the body is used.
  // bufferLogs keeps the startup lines until useLogger installs the JSON logger,
  // so they come out as JSON too. Nest flushes the buffer with the default logger
  // if bootstrap fails before that point.
  const app = await NestFactory.create(AppModule, { bodyParser: false, bufferLogs: true });
  app.useLogger(new JsonLogger());
  hardenHttpAdapter(app as unknown as NestExpressApplication);
  // First middleware: it also measures the 400/413 of the body parser and the
  // 415/406 of the negotiation.
  app.use(requestLoggingMiddleware);
  configureJsonApiBodyParser(app as unknown as NestExpressApplication);
  app.setGlobalPrefix('api/v1');
  // Versions are announced only through the explicit ETag of a single record
  // (see PublicApiController). Express would otherwise add its own weak ETags
  // to every other response, which clients could mistake for one.
  app.getHttpAdapter().getInstance().set('etag', false);

  const config = new DocumentBuilder()
    .setTitle('Etendo Public API')
    .setVersion('v1')
    // Named 'bearerAuth' because every operation built by buildPerEntityOpenApiPaths
    // references it; the credential is `<clientId>:<clientSecret>`, not a JWT.
    .addBearerAuth(
      {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'clientId:clientSecret',
        description: 'API key credential: `<clientId>:<clientSecret>`.',
      },
      'bearerAuth',
    )
    .build();
  const document = SwaggerModule.createDocument(app, config);
  // The real HTTP routing stays ONE dynamic @Get(':entityName') handler (no
  // generated code per entity, per the plan's Global Constraints) — but that
  // leaves Swagger auto-generating a single generic '/api/v1/{entityName}' path
  // with no real schema. Post-process the document instead: replace it with an
  // explicit path per curated entity, each carrying its actual public field
  // names, built from the same PublicApiSchema the app already loaded.
  const schema = app.get<PublicApiSchema>(PUBLIC_API_SCHEMA);
  document.info.description = gettingStartedDescription;
  document.paths = buildPerEntityOpenApiPaths(schema);
  const usedTags = new Set(
    Object.values(document.paths).flatMap((path) =>
      Object.values(path).flatMap((operation) => operation.tags ?? []),
    ),
  );
  document.tags = Object.entries(schema.entities).map(([entityName, entity]) => {
    const functional = (entity as PublicApiSchema['entities'][string] & {
      functional?: { functionalName?: string; functionalSummary?: string; functionalCapabilities?: string[]; functionalDoc?: string | null };
    }).functional;
    return {
      name: functional?.functionalName ?? entityName,
      description: [
        functional?.functionalName,
        functional?.functionalSummary,
        functional?.functionalCapabilities?.length
          ? `Key capabilities:\n${functional.functionalCapabilities.map((capability) => `- ${capability}`).join('\n')}`
          : undefined,
        `CRUD operations for the public ${entityName} resource.`,
      ].filter(Boolean).join('\n\n'),
    };
  }).filter((tag) => usedTags.has(tag.name));
  registerOpenApiRoutes(app.getHttpAdapter(), document);

  const docsPage = (_req: unknown, res: { type: (contentType: string) => { send: (body: string) => void } }) => {
    const logoDataUri = `data:image/png;base64,${readFileSync(new URL('../public/logo-etendo.png', import.meta.url)).toString('base64')}`;
    res.type('html').send(`<!doctype html>
<html lang="en"><head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Etendo Public API · Beta</title>
  <style>
    :root { color-scheme: light; font-family: Inter, ui-sans-serif, system-ui, sans-serif; }
    body { margin: 0; background: #f7f8fa; color: #20232a; }
    .etendo-shell { position: static; }
    .etendo-header { align-items: center; background: #fff; border-bottom: 1px solid #e5e7eb; display: flex; gap: 18px; min-height: 68px; padding: 0 32px; }
    .etendo-header img { height: 32px; width: auto; }
    .etendo-title { border-left: 1px solid #d9dde3; font-size: 16px; font-weight: 600; padding-left: 18px; }
    .etendo-beta { background: #fff3cd; border: 1px solid #f0c36d; border-radius: 999px; color: #7a4b00; font-size: 11px; font-weight: 700; letter-spacing: .08em; padding: 4px 9px; }
    .etendo-notice { background: #eef6ff; border-bottom: 1px solid #cfe3f8; color: #244767; font-size: 14px; padding: 11px 32px; }
    @media (max-width: 640px) { .etendo-header { padding: 0 18px; } .etendo-title { font-size: 14px; } .etendo-notice { padding: 11px 18px; } }
  </style>
</head><body>
  <div class="etendo-shell">
    <header class="etendo-header">
      <img src="${logoDataUri}" alt="Etendo">
      <span class="etendo-title">Go Public API</span>
      <span class="etendo-beta">BETA</span>
    </header>
    <div class="etendo-notice">This API is in beta. The contract and limits may change while the public API is being validated.</div>
  </div>
  <script id="api-reference" data-url="/api/openapi.json" data-configuration='{"theme":"default","darkMode":false}'></script>
  <script src="${SCALAR_SCRIPT_URL}" integrity="${SCALAR_SCRIPT_INTEGRITY}" crossorigin="anonymous"></script>
</body></html>`);
  };
  // /api is the public production documentation entrypoint. It intentionally
  // has no app-session guard; data operations under /api/v1 still require an
  // API key through PublicApiKeyGuard.
  app.getHttpAdapter().get('/api', docsPage);
  app.getHttpAdapter().get('/docs', docsPage);
  app.getHttpAdapter().get('/healthz', (_req, res) => res.json({ status: 'ok' }));

  await app.listen(process.env.GATEWAY_PORT ?? 4300);
}
bootstrap();
