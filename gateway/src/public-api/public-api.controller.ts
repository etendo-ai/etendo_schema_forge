import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  HttpException,
  PreconditionFailedException,
  HttpStatus,
  Inject,
  NotFoundException,
  Optional,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
  Res,
  UseFilters,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import {
  PUBLIC_API_SCHEMA,
  PublicApiKeyGuard,
  type PublicApiKeyRequest,
  type PublicApiEntity,
  type PublicApiField,
  filterOutboundRecord,
  type PublicApiSchema,
} from '@etendo-ai/api-gateway-core';

import { PublicApiThrottlerGuard } from './public-api-throttler.guard.ts';
import {
  JsonApiExceptionFilter,
  JsonApiNegotiationGuard,
  JsonApiResponseInterceptor,
  badGateway,
  parseUpstreamError,
  upstreamException,
  missingFieldsException,
  invalidQueryParameter,
  isRecord,
  type JsonApiError,
} from './json-api-http.ts';
import { MAX_FILTERS, neoListParams, neoLookupParams, pagination, parseListQuery, parseLookupQuery, type ListQuery } from './json-api-query.ts';
import {
  ATTR_VALUES_PARAM,
  CUSTOM_FIELDS_DISABLED_DETAIL,
  CUSTOM_FIELDS_PATH,
  CUSTOM_FIELDS_VERSION_PATH,
  VERSION_PATTERN,
  customFieldRefusal,
  isCustomFieldRefusal,
  customFieldsDisabled,
  definitionsOf,
  hasCustomFields,
  messageKeysOf,
  neoCustomFieldParams,
  rewriteRows,
  splitCustomFieldQuery,
  toCustomFieldResource,
  toNeoCustomFields,
  type CustomFieldDefinition,
  type CustomFieldFilter,
  type CustomFieldSort,
} from './custom-fields.ts';
import { mapAttributes, mapRelationships, resolveResourceObject } from './json-api-request.ts';

/** A public action declared in the manifest's `processes`. */
type PublicApiProcess = { action?: string; method?: string; path: string; body?: Record<string, unknown> };

// Optimistic concurrency. NeoServlet refuses an update unless it carries the
// record's `updated` value as it was read, and refuses a stale one. The public
// contract expresses that with standard HTTP preconditions: reads return an
// opaque `ETag` derived from `updated`, and PUT/PATCH must send it back in
// `If-Match`. `updated` itself stays read-only in the body.
type HeaderSink = { setHeader(name: string, value: string): unknown; getHeader?(name: string): unknown };

const CONCURRENCY_FIELD = 'updated';
const NEO_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:?\d{2})$/;

// Only a canonical NeoServlet timestamp becomes an ETag: any other value could
// never pass versionFromIfMatch, so the client would get a version it can
// never use and every retry would fail with 412.
export function toEtag(version: unknown): string | undefined {
  if (typeof version !== 'string' || !NEO_TIMESTAMP.test(version)) return undefined;
  return `"${Buffer.from(version, 'utf8').toString('base64url')}"`;
}

const STALE_RECORD_HINT = 'Read the record again and retry with its new ETag in If-Match.';

// A 412 whose body carries a stable machine-readable `code`.
function preconditionFailed(message: string, code: 'precondition_failed' | 'stale_record'): PreconditionFailedException {
  return new PreconditionFailedException({
    statusCode: HttpStatus.PRECONDITION_FAILED, error: 'Precondition Failed', code, message,
  });
}

/**
 * The ETag of a record whose resource carries custom fields (ETP-6584): the `updated` ETag plus
 * the custom-fields version, `"<b64url(updated)>.<version>"`, so a write that changes only a
 * custom value changes it too. Without a version it is the plain one.
 */
export function toCompositeEtag(version: unknown, customFieldsVersion: unknown): string | undefined {
  const etag = toEtag(version);
  if (!etag || typeof customFieldsVersion !== 'string' || !VERSION_PATTERN.test(customFieldsVersion)) return etag;
  return `${etag.slice(0, -1)}.${customFieldsVersion}"`;
}

/** Both versions an If-Match stands for; `customFieldsVersion` only for a composite ETag. */
export function parseIfMatch(ifMatch: string | undefined): { updated: string; customFieldsVersion?: string } {
  const value = ifMatch?.trim();
  const composite = value ? /^"([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]{22})"$/.exec(value) : null;
  if (!composite) return { updated: versionFromIfMatch(ifMatch) };
  return { updated: versionFromIfMatch(`"${composite[1]}"`), customFieldsVersion: composite[2] };
}

// Returns the `updated` value an If-Match header stands for. A missing header
// is a 428; anything that is not one of our strong ETags is a 412, because it
// cannot match the current version (NeoServlet would answer a malformed value
// with a 500).
export function versionFromIfMatch(ifMatch: string | undefined): string {
  const value = ifMatch?.trim();
  if (!value || value === '*') {
    throw new HttpException(
      {
        statusCode: HttpStatus.PRECONDITION_REQUIRED,
        error: 'Precondition Required',
        code: 'precondition_required',
        message: value === '*'
          ? 'If-Match: * is not accepted. Send the ETag returned when the record was read.'
          : 'Updates require an If-Match header carrying the ETag returned when the record was read.',
      },
      HttpStatus.PRECONDITION_REQUIRED,
    );
  }
  const match = /^"([A-Za-z0-9_-]+)"$/.exec(value);
  const version = match ? Buffer.from(match[1], 'base64url').toString('utf8') : '';
  if (!NEO_TIMESTAMP.test(version)) {
    throw preconditionFailed('If-Match does not match the current version of the record. Read it again and retry with its ETag.', 'precondition_failed');
  }
  return version;
}

// Response language. NEO resolves the language of reference names, lookup
// labels, list values and its error messages from `Accept-Language` in
// Etendo format (`es_ES`), ignoring codes that are unknown or inactive, and
// answers the language it used in `Content-Language`. Without the header it
// answers in the API key owner's language.
const BARE_LANGUAGE_DEFAULTS: Record<string, string> = { es: 'es_ES', en: 'en_US' };
const ETENDO_LANGUAGE = /^([A-Za-z]{2,3})[-_]([A-Za-z]{2})$/;
const QUALITY = /^(?:0(?:\.\d{0,3})?|1(?:\.0{0,3})?)$/;

/**
 * The Etendo language code (`es_ES`) for a client's `Accept-Language` (RFC 9110),
 * or undefined when nothing should be forwarded: the header is missing or
 * malformed, its top choice is `*`, or a bare tag other than `es`/`en`.
 *
 * shortcut: only the highest-weighted tag is forwarded (ties: the first one).
 * When that language is not active in Etendo, NEO falls back to the key
 * owner's language, not to the client's second choice.
 */
export function preferredNeoLanguage(header: string | string[] | undefined): string | undefined {
  const value = Array.isArray(header) ? header.join(',') : header;
  if (!value?.trim()) return undefined;
  let best: { tag: string; q: number } | undefined;
  for (const entry of value.split(',')) {
    const [rawTag, ...params] = entry.split(';').map((part) => part.trim());
    if (!rawTag) continue;
    let q = 1;
    for (const param of params) {
      const [name, raw] = param.split('=').map((part) => part.trim());
      if (name?.toLowerCase() !== 'q') continue;
      if (raw === undefined || !QUALITY.test(raw)) return undefined;
      q = Number(raw);
    }
    if (q > 0 && (!best || q > best.q)) best = { tag: rawTag, q };
  }
  if (!best || best.tag === '*') return undefined;
  const regional = ETENDO_LANGUAGE.exec(best.tag);
  if (regional) return `${regional[1].toLowerCase()}_${regional[2].toUpperCase()}`;
  return BARE_LANGUAGE_DEFAULTS[best.tag.toLowerCase()];
}

/** NEO's `Content-Language` (`es_ES`) as a BCP 47 tag (`es-ES`), or undefined when it is not a language code. */
export function toBcp47(code: string | null | undefined): string | undefined {
  const match = code ? ETENDO_LANGUAGE.exec(code.trim()) : null;
  return match ? `${match[1].toLowerCase()}-${match[2].toUpperCase()}` : undefined;
}

/** What the controller reads from the underlying HTTP request beyond the key guard's fields. */
type LanguageAwareRequest = PublicApiKeyRequest & {
  headers?: Record<string, string | string[] | undefined>;
  res?: HeaderSink;
};

/** The `Accept-Language` header to send NEO for this client request, if any. */
function neoLanguageHeaders(req: PublicApiKeyRequest): Record<string, string> {
  const language = preferredNeoLanguage((req as LanguageAwareRequest).headers?.['accept-language']);
  return language ? { 'Accept-Language': language } : {};
}

/** Adds `Accept-Language` to the response's Vary header, keeping whatever it already lists. */
function varyOnAcceptLanguage(res: HeaderSink): void {
  const current = res.getHeader?.('Vary');
  const listed = (Array.isArray(current) ? current.join(',') : typeof current === 'string' ? current : '')
    .split(',').map((value) => value.trim()).filter(Boolean);
  if (listed.some((value) => value === '*' || value.toLowerCase() === 'accept-language')) return;
  res.setHeader('Vary', [...listed, 'Accept-Language'].join(', '));
}

/**
 * Relays the language NEO answered in on the client response (success or NEO error), and marks
 * the response as varying on Accept-Language so a shared cache never serves another language.
 */
function relayContentLanguage(req: PublicApiKeyRequest, response: Response): void {
  const res = (req as LanguageAwareRequest).res;
  if (!res) return;
  varyOnAcceptLanguage(res);
  const language = toBcp47(response.headers?.get?.('content-language'));
  if (language) res.setHeader('Content-Language', language);
}

/** A lookup declared on a manifest field: the NEO selector, the JSON:API type of its values, the fixed context. */
type PublicApiLookup = { selector: string; type: string; context?: Record<string, string> };

/** A lookup that is not declared: 404 without calling Etendo. */
function unknownLookup(entityName: string, field: string): NotFoundException {
  return new NotFoundException({ statusCode: 404, error: 'Not Found', code: 'unknown_lookup', message: `Unknown lookup ${field} for ${entityName}` });
}

/** A validated list query plus the root-relative path its pagination links are built on. */
type ListRequest = { query: ListQuery; basePath: string; custom?: { filters: CustomFieldFilter[]; sort?: CustomFieldSort } };

/** A definition id as Etendo mints them; anything else is no custom field (404 without calling Etendo). */
const DEFINITION_ID = /^[A-Za-z0-9]{1,32}$/;

/** NeoServlet answers a record, a list or nothing: always hand back a list of records. */
function asRecords(data: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(data)) return data as Array<Record<string, unknown>>;
  return data === null || data === undefined ? [] : [data as Record<string, unknown>];
}

@Controller()
// Guard order matters: the throttler reads the key id of a request the key guard already validated.
@UseGuards(PublicApiKeyGuard, PublicApiThrottlerGuard, JsonApiNegotiationGuard)
@UseFilters(JsonApiExceptionFilter)
@UseInterceptors(JsonApiResponseInterceptor)
export class PublicApiController {
  constructor(
    @Inject(PUBLIC_API_SCHEMA) private readonly schema: PublicApiSchema,
    // @Optional(): neither param has a registered provider (they're plain
    // string/function values, not DI tokens) — without it Nest tries to
    // resolve them anyway and throws, since a JS default parameter value only
    // applies when the argument is `undefined`, not merely absent (ETP-5345).
    @Optional() private readonly neoBaseUrl: string = process.env.NEO_BASE_URL ?? 'http://localhost:8080/etendo',
    @Optional() private readonly fetchImpl: typeof fetch = fetch
  ) {}

  /**
   * The custom fields of a resource (ETP-6584), read-only in v1: `filter[resource]` is required
   * and names a resource that carries `custom_fields`. Inactive fields are listed with
   * `active: false`. Declared before `:entityName`, which would capture the path.
   */
  @Get('custom-fields')
  async listCustomFields(@Req() req: PublicApiKeyRequest, @Query() query: Record<string, unknown> = {}) {
    for (const key of Object.keys(query)) {
      if (key !== 'filter') throw invalidQueryParameter(key, `Unknown query parameter "${key}". Supported: filter[resource].`);
    }
    const filter = query.filter;
    if (!isRecord(filter) || typeof filter.resource !== 'string' || Object.keys(filter).length !== 1) {
      throw invalidQueryParameter('filter[resource]', 'filter[resource] is required: the resource whose custom fields to list.');
    }
    const resource = filter.resource;
    const entity = Object.hasOwn(this.schema.entities, resource) ? this.schema.entities[resource] as PublicApiEntity & { parent?: unknown } : undefined;
    if (!entity || entity.parent || !hasCustomFields(entity)) {
      throw invalidQueryParameter('filter[resource]', `"${resource}" carries no custom fields. Resources that do: ${this.customFieldResources().join(', ')}.`);
    }
    const definitions = (await this.customFieldDefinitions(resource, req)) ?? [];
    return { data: this.sortedDefinitions(definitions).map((definition) => toCustomFieldResource(definition, resource)) };
  }

  /** One custom field by id: looked up among the resources that carry custom fields the key can read. */
  @Get('custom-fields/:id')
  async getCustomField(@Param('id') id: string, @Req() req: PublicApiKeyRequest) {
    if (!DEFINITION_ID.test(id)) throw new NotFoundException('The custom field does not exist');
    for (const resource of this.customFieldResources()) {
      let definitions: CustomFieldDefinition[] | undefined;
      try {
        definitions = await this.customFieldDefinitions(resource, req);
      } catch (error) {
        // A resource the key cannot read hides its custom fields; an outage still fails the request.
        if (error instanceof HttpException && [403, 404].includes(error.getStatus())) continue;
        throw error;
      }
      const definition = definitions?.find((candidate) => candidate.id === id);
      if (definition) return { data: toCustomFieldResource(definition, resource) };
    }
    throw new NotFoundException('The custom field does not exist');
  }

  @Get(':entityName')
  async list(
    @Param('entityName') entityName: string,
    @Req() req: PublicApiKeyRequest,
    @Query() query: Record<string, unknown> = {},
  ) {
    this.assertTopLevel(entityName);
    this.assertOperation(entityName, 'GET');
    return this.forward(entityName, req, 'GET', undefined, undefined, undefined, undefined, this.listRequest(entityName, `/api/v1/${entityName}`, query));
  }

  /**
   * Lists the valid values of a reference field declared as a lookup in the manifest
   * (`fields.<field>.lookup`), through the NEO selector the application uses. Top-level
   * resources only. Declared BEFORE listChild: Nest matches routes in declaration order and
   * `:parentName/:parentId/:childName` would otherwise capture `{resource}/lookups/{field}`.
   */
  @Get(':entityName/lookups/:field')
  async lookup(
    @Param('entityName') entityName: string,
    @Param('field') field: string,
    @Req() req: PublicApiKeyRequest,
    @Query() query: Record<string, unknown> = {},
  ) {
    this.assertTopLevel(entityName);
    const entity = this.entityOrThrow(entityName);
    const published = Object.hasOwn(entity.fields, field)
      ? (entity.fields[field] as PublicApiField & { lookup?: PublicApiLookup })
      : undefined;
    const lookup = published?.lookup;
    if (!lookup?.selector || !lookup.type) throw unknownLookup(entityName, field);
    const parsed = parseLookupQuery(query);
    const params = neoLookupParams(parsed, lookup.context ?? {});
    const url = `${this.neoBaseUrl}/sws/neo/${entity.specName}/${entity.entityName ?? entityName}/selectors/${encodeURIComponent(lookup.selector)}?${params.join('&')}`;
    let response: Response;
    try {
      response = await this.fetchImpl(url, { method: 'GET', headers: { Authorization: `Bearer ${req.neoJwt}`, ...neoLanguageHeaders(req) } });
    } catch {
      throw badGateway('Etendo did not answer the lookup request. Retry later.');
    }
    if (!response.ok) {
      if (response.status === 401) req.evictNeoJwt?.();
      // The manifest declares a lookup Etendo does not know: a configuration drift, not the caller's fault.
      if (response.status === 404) throw badGateway('Etendo does not serve this lookup.');
      relayContentLanguage(req, response);
      throw upstreamException(response.status, await response.json().catch(() => null));
    }
    const answer = (await response.json().catch(() => null)) as { items?: unknown; totalCount?: unknown } | null;
    if (!Array.isArray(answer?.items)) throw badGateway('Etendo answered the lookup without items.');
    relayContentLanguage(req, response);
    const items = (answer.items as Array<Record<string, unknown> | null>)
      .filter((item): item is Record<string, unknown> => item !== null && typeof item === 'object' && item.id !== undefined && item.id !== null)
      .slice(0, parsed.pageSize);
    const reported = answer.totalCount;
    // A totalCount below what this page already shows (or not a count) cannot be trusted: omit meta.page.total and links.last rather than publish a wrong one.
    const total = typeof reported === 'number' && Number.isSafeInteger(reported) && reported >= (items.length ? parsed.startRow + items.length : 0)
      ? reported
      : undefined;
    return {
      data: items.map((item) => ({
        type: lookup.type,
        id: String(item.id),
        attributes: { label: typeof item.label === 'string' ? item.label : null },
      })),
      ...pagination(`/api/v1/${entityName}/lookups/${encodeURIComponent(field)}`, parsed, items.length, total),
    };
  }

  @Get(':parentName/:parentId/:childName')
  async listChild(
    @Param('parentName') parentName: string,
    @Param('parentId') parentId: string,
    @Param('childName') childName: string,
    @Req() req: PublicApiKeyRequest,
    @Query() query: Record<string, unknown> = {},
  ) {
    const child = this.childOrThrow(parentName, childName);
    this.assertOperation(child.publicName, 'GET');
    const basePath = `/api/v1/${parentName}/${encodeURIComponent(parentId)}/${childName}`;
    return this.forward(child.publicName, req, 'GET', undefined, undefined, parentId, undefined, this.listRequest(child.publicName, basePath, query));
  }

  @Get(':parentName/:parentId/:childName/:id')
  async getChild(
    @Param('parentName') parentName: string,
    @Param('parentId') parentId: string,
    @Param('childName') childName: string,
    @Param('id') id: string,
    @Req() req: PublicApiKeyRequest,
    @Res({ passthrough: true }) res?: HeaderSink,
  ) {
    const child = this.childOrThrow(parentName, childName);
    this.assertOperation(child.publicName, 'GET');
    return this.forward(child.publicName, req, 'GET', undefined, id, parentId, res);
  }

  @Post(':parentName/:parentId/:childName')
  async createChild(
    @Param('parentName') parentName: string,
    @Param('parentId') parentId: string,
    @Param('childName') childName: string,
    @Body() body: Record<string, unknown>,
    @Req() req: PublicApiKeyRequest,
    @Res({ passthrough: true }) res?: HeaderSink,
  ) {
    const child = this.childOrThrow(parentName, childName);
    this.assertOperation(child.publicName, 'POST');
    return this.forward(child.publicName, req, 'POST', { ...this.filterWritable(child.publicName, body), parentId }, undefined, parentId, res);
  }

  @Put(':parentName/:parentId/:childName/:id')
  async updateChild(
    @Param('parentName') parentName: string,
    @Param('parentId') parentId: string,
    @Param('childName') childName: string,
    @Param('id') id: string,
    @Body() body: Record<string, unknown>,
    @Req() req: PublicApiKeyRequest,
    @Headers('if-match') ifMatch?: string,
    @Res({ passthrough: true }) res?: HeaderSink,
  ) {
    const child = this.childOrThrow(parentName, childName);
    this.assertOperation(child.publicName, 'PUT');
    const writable = this.withVersion(child.publicName, this.filterWritable(child.publicName, body, id), ifMatch);
    return this.forward(child.publicName, req, 'PUT', writable, id, parentId, res);
  }

  @Patch(':parentName/:parentId/:childName/:id')
  async patchChild(
    @Param('parentName') parentName: string,
    @Param('parentId') parentId: string,
    @Param('childName') childName: string,
    @Param('id') id: string,
    @Body() body: Record<string, unknown>,
    @Req() req: PublicApiKeyRequest,
    @Headers('if-match') ifMatch?: string,
    @Res({ passthrough: true }) res?: HeaderSink,
  ) {
    const child = this.childOrThrow(parentName, childName);
    this.assertOperation(child.publicName, 'PATCH');
    const writable = this.withVersion(child.publicName, this.filterWritable(child.publicName, body, id), ifMatch);
    return this.forward(child.publicName, req, 'PATCH', writable, id, parentId, res);
  }

  @Delete(':parentName/:parentId/:childName/:id')
  @HttpCode(204)
  async removeChild(
    @Param('parentName') parentName: string,
    @Param('parentId') parentId: string,
    @Param('childName') childName: string,
    @Param('id') id: string,
    @Req() req: PublicApiKeyRequest,
  ) {
    const child = this.childOrThrow(parentName, childName);
    this.assertOperation(child.publicName, 'DELETE');
    return this.forward(child.publicName, req, 'DELETE', undefined, id, parentId);
  }

  @Get(':entityName/:id')
  async get(
    @Param('entityName') entityName: string,
    @Param('id') id: string,
    @Req() req: PublicApiKeyRequest,
    @Res({ passthrough: true }) res?: HeaderSink,
  ) {
    this.assertTopLevel(entityName);
    this.assertOperation(entityName, 'GET');
    return this.forward(entityName, req, 'GET', undefined, id, undefined, res);
  }

  @Post(':entityName')
  async create(
    @Param('entityName') entityName: string,
    @Body() body: Record<string, unknown>,
    @Req() req: PublicApiKeyRequest,
    @Res({ passthrough: true }) res?: HeaderSink,
  ) {
    this.assertTopLevel(entityName);
    this.assertOperation(entityName, 'POST');
    return this.forward(entityName, req, 'POST', this.filterWritable(entityName, body), undefined, undefined, res);
  }

  @Put(':entityName/:id')
  async update(
    @Param('entityName') entityName: string,
    @Param('id') id: string,
    @Body() body: Record<string, unknown>,
    @Req() req: PublicApiKeyRequest,
    @Headers('if-match') ifMatch?: string,
    @Res({ passthrough: true }) res?: HeaderSink,
  ) {
    this.assertTopLevel(entityName);
    this.assertOperation(entityName, 'PUT');
    const writable = this.withVersion(entityName, this.filterWritable(entityName, body, id), ifMatch);
    return this.forward(entityName, req, 'PUT', writable, id, undefined, res);
  }

  @Patch(':entityName/:id')
  async patch(
    @Param('entityName') entityName: string,
    @Param('id') id: string,
    @Body() body: Record<string, unknown>,
    @Req() req: PublicApiKeyRequest,
    @Headers('if-match') ifMatch?: string,
    @Res({ passthrough: true }) res?: HeaderSink,
  ) {
    this.assertTopLevel(entityName);
    this.assertOperation(entityName, 'PATCH');
    const writable = this.withVersion(entityName, this.filterWritable(entityName, body, id), ifMatch);
    return this.forward(entityName, req, 'PATCH', writable, id, undefined, res);
  }

  @Delete(':entityName/:id')
  @HttpCode(204)
  async remove(@Param('entityName') entityName: string, @Param('id') id: string, @Req() req: PublicApiKeyRequest) {
    this.assertTopLevel(entityName);
    this.assertOperation(entityName, 'DELETE');
    return this.forward(entityName, req, 'DELETE', undefined, id);
  }

  /**
   * Runs a declared business action (for example `complete`) on a top-level
   * record. The action list is the manifest's `processes`; the request body is
   * ignored in v1. Answers the record re-read after the action plus NEO's message.
   */
  @Post(':entityName/:id/actions/:action')
  @HttpCode(200)
  async runAction(
    @Param('entityName') entityName: string,
    @Param('id') id: string,
    @Param('action') action: string,
    @Req() req: PublicApiKeyRequest,
    @Res({ passthrough: true }) res?: HeaderSink,
  ) {
    this.assertTopLevel(entityName);
    const entity = this.entityOrThrow(entityName);
    const declared = (entity as { processes?: PublicApiProcess[] }).processes?.find(
      (process) => process.action === action && process.method?.toUpperCase() === 'POST',
    );
    if (!declared) {
      throw new NotFoundException({ statusCode: 404, error: 'Not Found', code: 'unknown_action', message: `Unknown action ${action} for ${entityName}` });
    }
    this.assertRecordId(id);
    const url = `${this.neoBaseUrl}/sws/neo/${entity.specName}${declared.path.replace(':id', encodeURIComponent(id))}`;
    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${req.neoJwt}`, 'Content-Type': 'application/json', ...neoLanguageHeaders(req) },
        body: JSON.stringify(declared.body ?? {}),
      });
    } catch {
      // No answer at all: the action may or may not have been applied.
      throw badGateway('Etendo did not answer the action request. Check meta.hint before retrying.', {
        hint: 'The action may have been applied. Read the record before retrying.',
      });
    }
    relayContentLanguage(req, response);
    if (!response.ok) {
      if (response.status === 401) req.evictNeoJwt?.();
      const upstream = await response.json().catch(() => null);
      throw await this.actionRefusal(entityName, req, response.status, upstream);
    }
    const answer = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    const meta: Record<string, unknown> = {};
    if (typeof answer?.message === 'string') meta.message = answer.message;
    if (answer?.alreadyApplied === true) meta.alreadyApplied = true;
    // The action is already committed: a failed re-read must not turn it into an error.
    try {
      const document = (await this.forward(entityName, req, 'GET', undefined, id, undefined, res)) as Record<string, unknown>;
      return { ...document, meta: { ...(document.meta as Record<string, unknown> | undefined), ...meta } };
    } catch {
      return {
        meta: { ...meta, hint: 'The action succeeded but the record could not be read back. Read the record to see its current state.' },
      };
    }
  }

  /**
   * The error of a refused action. One refused over a custom field (a mandatory one left empty)
   * points at its code, as a write refusal does; without the definitions it still points at the
   * container and never shows the definition id.
   */
  private async actionRefusal(entityName: string, req: PublicApiKeyRequest, status: number, upstream: unknown): Promise<HttpException> {
    if (hasCustomFields(this.entityOrThrow(entityName)) && isCustomFieldRefusal(upstream)) {
      const definitions = await this.customFieldDefinitions(entityName, req).catch(() => undefined);
      const refusal = customFieldRefusal(status, upstream, definitions, true);
      if (refusal) return refusal;
    }
    return upstreamException(status, upstream);
  }

  /** Validates a list request's query before anything is sent to Etendo. */
  private listRequest(entityName: string, basePath: string, query: Record<string, unknown>): ListRequest {
    const entity = this.entityOrThrow(entityName);
    if (!hasCustomFields(entity)) return { query: parseListQuery(entity, query), basePath };
    const split = splitCustomFieldQuery(query, MAX_FILTERS);
    const parsed = parseListQuery(entity, split.rest);
    if (!split.filters.length && !split.sort) return { query: parsed, basePath };
    // Pagination links repeat the client's own parameters: the custom filters, and the whole sort.
    const linkParams = parsed.linkParams.filter(([name]) => name !== 'sort');
    linkParams.push(...split.linkParams);
    if (typeof query.sort === 'string') linkParams.push(['sort', query.sort]);
    return { query: { ...parsed, linkParams }, basePath, custom: { filters: split.filters, ...(split.sort ? { sort: split.sort } : {}) } };
  }

  /** The top-level resources that carry custom fields, in manifest order. */
  private customFieldResources(): string[] {
    return Object.entries(this.schema.entities)
      .filter(([, entity]) => !(entity as { parent?: unknown }).parent && hasCustomFields(entity))
      .map(([name]) => name);
  }

  private sortedDefinitions(definitions: CustomFieldDefinition[]): CustomFieldDefinition[] {
    return [...definitions].sort((a, b) => (a.sequenceNumber ?? Number.MAX_SAFE_INTEGER) - (b.sequenceNumber ?? Number.MAX_SAFE_INTEGER)
      || a.code.localeCompare(b.code));
  }

  /**
   * The custom-field definitions of a resource, read from its own window (an empty page with
   * `attrValues=true`), so what the key can see follows the resource; `undefined` when the
   * tenant has none (the `custom-fields` flag is off). `_endRow` is inclusive, so `_endRow=0`
   * would load one row; `_startRow=0&_endRow=-1` asks for none (core sets max results 0, which
   * Hibernate answers without running the query).
   */
  private async customFieldDefinitions(entityName: string, req: PublicApiKeyRequest): Promise<CustomFieldDefinition[] | undefined> {
    const entity = this.entityOrThrow(entityName);
    const url = `${this.neoBaseUrl}/sws/neo/${entity.specName}/${entity.entityName ?? entityName}?_startRow=0&_endRow=-1&_noCount=true&${ATTR_VALUES_PARAM}`;
    let response: Response;
    try {
      response = await this.fetchImpl(url, { method: 'GET', headers: { Authorization: `Bearer ${req.neoJwt}`, ...neoLanguageHeaders(req) } });
    } catch {
      throw badGateway('Etendo did not answer the request. Retry later.');
    }
    if (!response.ok) {
      if (response.status === 401) req.evictNeoJwt?.();
      throw upstreamException(response.status, await response.json().catch(() => null));
    }
    const json = (await response.json().catch(() => null)) as { response?: unknown } | null;
    return definitionsOf(json?.response);
  }

  private entityOrThrow(entityName: string): PublicApiEntity & { entityName?: string } {
    // Own keys only: a name such as `constructor` or `__proto__` is inherited by every object.
    const entity = Object.hasOwn(this.schema.entities, entityName)
      ? this.schema.entities[entityName] as PublicApiEntity & { entityName?: string }
      : undefined;
    if (!entity) throw new NotFoundException(`Unknown public entity: ${entityName}`);
    return entity;
  }

  private childOrThrow(parentName: string, childPath: string) {
    this.entityOrThrow(parentName);
    const child = Object.values(this.schema.entities).find((candidate) => {
      const parent = (candidate as PublicApiEntity & { parent?: { resource: string; pathSegment: string } }).parent;
      return parent?.resource === parentName && parent.pathSegment === childPath;
    }) as (PublicApiEntity & { publicName: string; parent: { resource: string; pathSegment: string } }) | undefined;
    if (!child) throw new NotFoundException(`Unknown child resource: ${parentName}/${childPath}`);
    return child;
  }

  /** A path-segment id (`.`/`..` would be normalised by URL resolution into another NEO route) must be a real id. */
  private assertRecordId(id: string | undefined) {
    if (id !== undefined && (id.trim() === '' || id === '.' || id === '..')) {
      throw new NotFoundException('The record does not exist');
    }
  }

  private assertTopLevel(entityName: string) {
    const entity = this.entityOrThrow(entityName) as PublicApiEntity & { parent?: unknown };
    if (entity.parent) {
      throw new NotFoundException(`Child resource must be addressed through its master: ${entityName}`);
    }
  }

  private assertOperation(entityName: string, operation: string) {
    const entity = this.entityOrThrow(entityName);
    const allowed = entity.operations.map((value) => value.toUpperCase());
    if (!allowed.includes(operation) && !(operation === 'GET' && allowed.includes('LIST'))) {
      throw new NotFoundException(`Operation ${operation} is not exposed for ${entityName}`);
    }
  }

  /** Maps a write body (JSON:API or flat) to NeoServlet's internal field paths ([json-api-request.ts]). */
  private filterWritable(entityName: string, body: Record<string, unknown>, urlId?: string) {
    const entity = this.entityOrThrow(entityName);
    const { attributes, relationships } = resolveResourceObject(body, entityName, urlId);
    return { ...mapAttributes(entity, attributes), ...mapRelationships(entity, relationships) };
  }

  // Internal path of the field NeoServlet uses for optimistic concurrency, when
  // the resource publishes it. The gateway does not require If-Match for
  // resources without it.
  private concurrencyPath(entityName: string): string | undefined {
    return (this.entityOrThrow(entityName).fields[CONCURRENCY_FIELD] as PublicApiField | undefined)?.internalPath;
  }

  private withVersion(entityName: string, mapped: Record<string, unknown>, ifMatch: string | undefined) {
    const path = this.concurrencyPath(entityName);
    if (!path) return mapped;
    const { updated, customFieldsVersion } = parseIfMatch(ifMatch);
    const custom = hasCustomFields(this.entityOrThrow(entityName));
    // A composite ETag is only ever issued for a resource with custom fields (ETP-6584). A write of
    // custom fields with a plain ETag is refused in forward(), once it is known whether the account
    // has custom fields at all (flag off: 400 custom_fields_disabled, not a 412).
    if (customFieldsVersion && !custom) {
      throw preconditionFailed('If-Match does not match the current version of the record. Read it again and retry with its ETag.', 'precondition_failed');
    }
    return { ...mapped, [path]: updated, ...(customFieldsVersion ? { [CUSTOM_FIELDS_VERSION_PATH]: customFieldsVersion } : {}) };
  }

  private etagOf(entityName: string, record: Record<string, unknown> | undefined): string | undefined {
    const path = this.concurrencyPath(entityName);
    return path && record ? toCompositeEtag(record[path], record[CUSTOM_FIELDS_VERSION_PATH]) : undefined;
  }

  /**
   * Where a record is served: `/api/v1/{resource}/{id}`, or for a child resource its nested route
   * `/api/v1/{parent}/{parentId}/{pathSegment}/{id}` — the child's own name is no route (ETP-6012).
   */
  private selfLink(entityName: string, resourceId: string, parentId?: string): string {
    const parent = (this.entityOrThrow(entityName) as PublicApiEntity & { parent?: { resource: string; pathSegment: string } }).parent;
    const id = encodeURIComponent(resourceId);
    return parent && parentId
      ? `/api/v1/${parent.resource}/${encodeURIComponent(parentId)}/${parent.pathSegment}/${id}`
      : `/api/v1/${entityName}/${id}`;
  }

  private toJsonApiResource(entityName: string, record: Record<string, unknown>, id?: string, parentId?: string) {
    const entity = this.entityOrThrow(entityName);
    const etag = this.etagOf(entityName, record);
    const filtered = filterOutboundRecord(entity, record);
    const resourceId = filtered.id ?? id;
    const attributes: Record<string, unknown> = { ...filtered };
    delete attributes.id;
    const relationships: Record<string, unknown> = {};
    for (const [name, field] of Object.entries(entity.fields) as Array<[string, PublicApiField & { relationship?: { resource: string } }]>) {
      if (!field.relationship || !(name in attributes)) continue;
      const value = attributes[name];
      delete attributes[name];
      if (value === null || value === undefined) {
        relationships[name] = { data: null };
        continue;
      }
      const relatedId = typeof value === 'object' && value !== null
        ? (value as Record<string, unknown>).id ?? (value as Record<string, unknown>).identifier ?? (value as Record<string, unknown>)._id
        : value;
      relationships[name] = {
        data: relatedId === undefined || relatedId === null ? null : { type: field.relationship.resource, id: String(relatedId) },
        links: relatedId === undefined || relatedId === null ? undefined : { related: `/api/v1/${field.relationship.resource}/${encodeURIComponent(String(relatedId))}` },
      };
    }
    return {
      type: entityName,
      ...(resourceId === undefined || resourceId === null ? {} : { id: String(resourceId) }),
      attributes,
      ...(Object.keys(relationships).length ? { relationships } : {}),
      ...(resourceId === undefined || resourceId === null ? {} : { links: { self: this.selfLink(entityName, String(resourceId), parentId) } }),
      ...(etag ? { meta: { etag } } : {}),
    };
  }

  /**
   * Builds the top-level document. A collection read is an array; any other
   * response is a single resource object, even though NeoServlet wraps a
   * single record in a one-element array.
   */
  private toJsonApi(entityName: string, data: unknown, id: string | undefined, single: boolean, method: string, parentId?: string) {
    if (!single) return { data: asRecords(data).map((record) => this.toJsonApiResource(entityName, record, undefined, parentId)) };
    const records = asRecords(data);
    if (records.length > 1) throw badGateway('Etendo answered several records for a single-record request.');
    if (records.length === 0) {
      // An empty read is a missing record; an empty write answer says nothing about the write.
      if (method === 'GET') throw new NotFoundException('The record does not exist');
      throw badGateway('Etendo answered without the written record.');
    }
    return { data: this.toJsonApiResource(entityName, records[0], id, parentId) };
  }

  /**
   * A page of a collection with `meta.page` and `links`. NEO's `totalRows` comes
   * from a count query (we send `_noCount=false`), so it is exact; it is still
   * checked for plausibility and left out when it is not. When the page asked
   * for lies past the end, the datasource rewinds and answers the FIRST page
   * (its `startRow` is then not the one requested): that is an empty page here.
   */
  private toListDocument(entityName: string, data: unknown, envelope: { startRow?: unknown; totalRows?: unknown } | undefined, list: ListRequest, parentId?: string) {
    const { query, basePath } = list;
    let records = asRecords(data);
    const answeredStart = typeof envelope?.startRow === 'number' ? envelope.startRow : query.startRow;
    if (answeredStart !== query.startRow) records = [];
    records = records.slice(0, query.pageSize);
    const reported = envelope?.totalRows;
    const total = typeof reported === 'number' && Number.isSafeInteger(reported) && reported >= (records.length ? query.startRow + records.length : 0)
      ? reported
      : undefined;
    return {
      data: records.map((record) => this.toJsonApiResource(entityName, record, undefined, parentId)),
      ...pagination(basePath, query, records.length, total),
    };
  }

  /** The document for a successful NeoServlet answer (status already known to be 2xx). */
  private async toSuccessDocument(response: Response, entityName: string, method: string, id?: string, res?: HeaderSink, list?: ListRequest, parentId?: string) {
    // DELETE answers 204 without a body whatever Etendo returned on success.
    if (method === 'DELETE') return undefined;
    if (response.status === 204) {
      // JSON:API: a successful update with nothing to show answers 200 with only top-level meta.
      if (method === 'PUT' || method === 'PATCH') return { meta: { status: 'updated' } };
      throw badGateway('Etendo answered without content.');
    }
    const json = (await response.json()) as { response?: { data?: unknown; startRow?: unknown; totalRows?: unknown } };
    const data = json.response && 'data' in json.response ? json.response.data : json;
    // Values by definition id become values by code; without definitions (flag off) they are dropped.
    if (hasCustomFields(this.entityOrThrow(entityName))) rewriteRows(asRecords(data), definitionsOf(json.response));
    if (list && method === 'GET' && id === undefined) return this.toListDocument(entityName, data, json.response, list, parentId);
    const document = this.toJsonApi(entityName, data, id, !(method === 'GET' && id === undefined), method, parentId);
    // A single-record answer (read, create, update) carries the new version in the ETag header.
    const single = document.data;
    const etag = !Array.isArray(single) ? (single as { meta?: { etag?: string } }).meta?.etag : undefined;
    if (etag && res) res.setHeader('ETag', etag);
    return document;
  }

  /**
   * The custom-fields side of a forwarded request: the body with its values keyed by definition id,
   * the NEO parameters (custom filters and sort, `attrValues`) and the definitions it was resolved
   * against, which a refusal needs to name the code.
   */
  private async customFieldsRequest(
    entityName: string,
    req: PublicApiKeyRequest,
    method: string,
    body: Record<string, unknown> | undefined,
    id: string | undefined,
    list: ListRequest | undefined,
  ): Promise<{ enabled: boolean; body?: Record<string, unknown>; params: string[]; definitions?: CustomFieldDefinition[] }> {
    if (!hasCustomFields(this.entityOrThrow(entityName)) || method === 'DELETE') return { enabled: false, body, params: [] };
    let definitions: CustomFieldDefinition[] | undefined;
    const params: string[] = [];
    if (body && CUSTOM_FIELDS_PATH in body) {
      definitions = await this.customFieldDefinitions(entityName, req);
      if (!definitions) throw customFieldsDisabled();
      // An update of custom fields needs the ETag that covers them, or it could overwrite values changed since the read.
      if (id !== undefined && this.concurrencyPath(entityName) && !(CUSTOM_FIELDS_VERSION_PATH in body)) {
        throw preconditionFailed('This ETag predates the custom fields of the record. Read it again and retry with its ETag.', 'precondition_failed');
      }
      body = { ...body, [CUSTOM_FIELDS_PATH]: toNeoCustomFields(body[CUSTOM_FIELDS_PATH], definitions) };
    }
    if (list?.custom) {
      definitions = await this.customFieldDefinitions(entityName, req);
      if (!definitions) {
        throw invalidQueryParameter(list.custom.filters[0]?.parameter ?? 'sort', CUSTOM_FIELDS_DISABLED_DETAIL);
      }
      params.push(...neoCustomFieldParams(list.custom.filters, list.custom.sort, definitions));
    }
    params.push(ATTR_VALUES_PARAM);
    return { enabled: true, body, params, definitions };
  }

  private async forward(
    entityName: string,
    req: PublicApiKeyRequest,
    method: string,
    body?: Record<string, unknown>,
    id?: string,
    parentId?: string,
    res?: HeaderSink,
    list?: ListRequest,
  ) {
    this.assertRecordId(id);
    const entity = this.entityOrThrow(entityName);
    const internalEntityName = entity.entityName ?? entityName;
    const custom = await this.customFieldsRequest(entityName, req, method, body, id, list);
    body = custom.body;
    const params = [
      ...(parentId ? [`parentId=${encodeURIComponent(parentId)}`] : []),
      ...(list ? neoListParams(list.query) : []),
      ...custom.params,
    ];
    const query = params.length ? `?${params.join('&')}` : '';
    const path = `${this.neoBaseUrl}/sws/neo/${entity.specName}/${internalEntityName}${id ? `/${encodeURIComponent(id)}` : ''}${query}`;
    const response = await this.fetchImpl(path, {
      method,
      headers: {
        Authorization: `Bearer ${req.neoJwt}`,
        ...neoLanguageHeaders(req),
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (!response.ok) {
      relayContentLanguage(req, response);
      const upstream = await response.json().catch(() => null);
      throwCustomFieldRefusal(custom, method, body, response.status, upstream);
      // NeoServlet refuses a write whose `updated` is no longer current with
      // 409 `stale_record`: for a versioned resource that is a failed If-Match (412).
      // Any other 409 keeps its status (standard conflict), as does a stale_record
      // on a resource that publishes no `updated` (no If-Match applies to it).
      if (response.status === 409 && parseUpstreamError(upstream).code === 'stale_record' && this.concurrencyPath(entityName)) {
        const conflict = upstreamException(409, upstream).getResponse() as { errors: JsonApiError[] };
        throw new HttpException(
          {
            errors: conflict.errors.map((error) => ({
              ...error, status: '412', title: 'Precondition Failed',
              meta: { ...error.meta, hint: STALE_RECORD_HINT },
            })),
          },
          HttpStatus.PRECONDITION_FAILED,
        );
      }
      // Etendo refused the token (key rotated, revoked, deactivated or deleted): drop it from
      // the cache so the next request re-exchanges the key instead of replaying it.
      if (response.status === 401) req.evictNeoJwt?.();
      throw (response.status === 400 ? missingFieldsException(entity, upstream) : undefined) ?? upstreamException(response.status, upstream);
    }
    const document = await this.toSuccessDocument(response, entityName, method, id, res, list, parentId);
    relayContentLanguage(req, response);
    return document;
  }
}

/** Throws a NEO refusal of a forwarded request on a resource with custom fields, adapted for the public API. */
function throwCustomFieldRefusal(
  custom: { enabled: boolean; definitions?: CustomFieldDefinition[] },
  method: string,
  body: Record<string, unknown> | undefined,
  status: number,
  upstream: unknown,
): void {
  if (!custom.enabled) return;
  const onWrite = method !== 'GET';
  // The flag went off after the read: the composite ETag no longer matches the record.
  if (onWrite && body && !(CUSTOM_FIELDS_PATH in body) && CUSTOM_FIELDS_VERSION_PATH in body
    && messageKeysOf(upstream).includes('ETGO_CustomFieldsDisabled')) {
    throw preconditionFailed('If-Match does not match the current version of the record. Read it again and retry with its ETag.', 'precondition_failed');
  }
  const refusal = customFieldRefusal(status, upstream, custom.definitions, onWrite);
  if (refusal) throw refusal;
}
