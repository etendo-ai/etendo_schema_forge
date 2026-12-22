import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { PUBLIC_API_SCHEMA, type PublicApiSchema } from '@etendo-ai/api-gateway-core';
import { AppModule } from './app.module.ts';
import { registerDocsRoutes } from './docs/docs-page.ts';
import { buildPerEntityOpenApiPaths } from './openapi/build-per-entity-paths.ts';
import { registerOpenApiRoutes } from './openapi/register-openapi-routes.ts';
import { configureJsonApiBodyParser } from './public-api/json-api-http.ts';
import { JsonLogger } from './logging/json-logger.ts';
import { requestLoggingMiddleware } from './logging/request-logging.middleware.ts';
import { gettingStartedDescription } from './openapi/getting-started-description.ts';
import { hardenHttpAdapter } from './http-hardening.ts';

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
  registerDocsRoutes(app.getHttpAdapter());
  app.getHttpAdapter().get('/healthz', (_req, res) => res.json({ status: 'ok' }));

  await app.listen(process.env.GATEWAY_PORT ?? 4300);
}
bootstrap();
