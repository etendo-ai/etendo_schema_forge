# Extending NEO Headless: NeoHandler and Webhook Bridge Patterns (com.etendoerp.go)

Reference moved out of `CLAUDE.md`. Read it before adding or changing any NEO Headless customization or Etendo GO webhook.

## Extending NEO Headless — NeoHandler Pattern (com.etendoerp.go)

**Never add window-specific logic to shared Java code.** Any behavior belonging to a specific entity must live in that entity's own customization. This applies to **every channel** — REST single (`/sws/neo/*`), REST batch (`/sws/neo/batch`) and MCP — because all three resolve customizations through the one `NeoExtensionDispatcher`. A fix made on the REST side is subject to this rule exactly as an MCP fix is.

**The criterion: structure yes, identity no.**
- Shared code MAY branch on **structure** — generic AD metadata that means the same on every entity and names none: `column.isMandatory()`, `!column.isUpdatable()`.
- Shared code MUST NOT branch on **identity** — a spec name (`"sales-order"`), a table name (`"C_OrderLine"`), or any comparison that names one entity. An identity literal in shared code is a review BLOCKER whatever it is guarding.
- **A business property name is identity in disguise.** `dalEntity.hasProperty("unitPrice")` or "does the entity declare a `uOM`" looks structural but is an indirect way of naming a group of entities. That behaviour belongs in the customization of each entity that has the property (calling a shared util explicitly if several do the same — T12). The existing guards of this kind in the compensations below are tolerated until migration M4; do not write a new one.

**What counts as shared code** (longer than the obvious services — being outside this list is not a licence; ask "would another entity want this exact behaviour?" and if the honest answer is no, it is a customization):
- services: `NeoSelectorService`, `NeoDefaultsService`, `NeoCrudHandler`, `NeoServlet`, `NeoSubEndpointDispatcher`, `NeoHookDispatcher`, `McpToolRouter(Support)`;
- the batch path: `BatchService` and its `OperationPreprocessor` hook;
- the write-path compensations and policies: `McpLinePriceInjector`, `McpBillToInjector`, `McpWriteRequestSupport`, `NeoCommercialLinePolicy`, `DocTypeResolver`. These already hold behaviour selected by a property-name guard, pending migration M4. **Do not add a new one there, and do not add an entity name to an existing one.**

**A divergence between paths must be declared, not discovered.** If two channels must genuinely behave differently, record it in `{etendo_root}/modules/com.etendoerp.go/docs/neo-headless.md` §4.12.9 in the same change. Precedent: `etendo_batch` persisted order lines at price 0 while `etendo_create` priced them correctly, for months — the injection was present and simply ran too early to see the parent, and nothing in any response or log said so.

**Two binding mechanisms, but only one is for new code.**
- **`@NeoExtension(spec = "<spec>", entity = "<entity>")`** on the customization class, resolved by `NeoExtensionIndex`. **Use this for anything new.** Proxy-safe, annotation-first, the binding is visible in the file, splitting a handler needs no data change, and it covers every surface (CRUD, DEFAULTS, ACTION, SELECTOR, CALLOUT, READ) on every channel.
- **`ETGO_SF_ENTITY.Java_Qualifier` + `@Named`** — the original binding. **On its way out.** Still resolved as the fallback, so existing handlers keep working, but **do not add a new one**, and **if you touch a qualifier-bound handler for any reason, migrate its pair to `@NeoExtension` in the same PR** (ETP-5588: "migrate when convenient" let the legacy keep growing, because every fix lands on the binding that exists). Recipe, reader inventory, audit catalog and traps: the `neo-extension-migration` skill. CI enforces it in com.etendoerp.go (`.github/workflows/extension-guardrails.yml`: `make extension-parity` ratchet + `scripts/check-extension-guardrails.py`). Code that needs an entity's customization outside a hook dispatch uses `NeoHandlerLookup.forEntity` / `hasCustomization`, never `SFEntity.getJavaQualifier()`. Full rule: `{etendo_root}/modules/com.etendoerp.go/docs/neo-headless.md` §5.3.a.

**How the qualifier binding works:**
1. Set `Java_Qualifier` on the `ETGO_SF_ENTITY` record (e.g. `"internal-consumption-line"`).
2. `NeoServlet` reads it and routes through `handleWithHooks(qualifier, context)`.
3. Discovers handlers via `WeldUtils.getInstances(NeoHandler.class)`, matched by `@Named(qualifier)`.

**Minimal implementation:**
```java
@Named("internal-consumption-line")   // matches ETGO_SF_ENTITY.Java_Qualifier
public class InternalConsumptionLineHandler implements NeoHandler {
    @Override public NeoResponse handle(NeoContext context) { return null; }      // pre-hook
    @Override public NeoResponse afterHandle(NeoContext context) { return null; } // post-hook
}
```
**⚠️ `@Named` only — NEVER `@ApplicationScoped` (or any normal scope).** `lookupHandler()` reads `@Named` off `handler.getClass()`; a normal-scoped bean resolves to a Weld client proxy whose subclass does not carry the (non-`@Inherited`) `@Named`, so it is silently skipped. `@Named`-only defaults to `@Dependent` (no proxy). This trap is one of the reasons `@NeoExtension` exists: it binds by annotation index, not by reading `@Named` off the instance class. See `docs/neo-headless-extensibility.md` §2.2.

- `handle()` → `null` continues to default CRUD; `NeoResponse` short-circuits.
- `afterHandle()` → `null` keeps default result; `NeoResponse` replaces it.
- Place handlers in: `{etendo_root}/modules/com.etendoerp.go/src/com/etendoerp/go/schemaforge/handlers/`

Full reference: `{etendo_root}/modules/com.etendoerp.go/docs/neo-headless.md` §5.3.a — **start there**, it is
the one that covers `@NeoExtension`. `docs/neo-headless-extensibility.md` documents the hook
lifecycle (`handle`/`afterHandle`, contexts, examples) but predates the annotation, so its
registration steps still describe the legacy binding only.

## Adding a New Etendo GO Webhook — NEO Pseudo-Spec Bridge Pattern (com.etendoerp.go)

**A different extension point from `NeoHandler` above** — for a brand-new, standalone
Etendo-GO-authored webhook (e.g. `SFListMenu`, `SFWindowAccessMap`, `SFRolesOverview`), default to
routing it through the **NEO pseudo-spec bridge** (`NeoGoWebhookBridge`, wired in `NeoServlet`)
instead of exposing it only via the Webhooks module's `/webhooks/*` + `SMFWHE_DEFINEDWEBHOOK_ROLE`
grant. That grant table is reset to its XML-only baseline by `update.database`, silently wiping any
tenant-specific grant — the NEO bridge needs only a valid NEO bearer token, no per-role grant. No
security is weakened: each webhook's own access rule inside `get()` is unchanged either way.

Full reference: `{etendo_root}/modules/com.etendoerp.go/docs/neo-headless.md` §4.10–4.11.

