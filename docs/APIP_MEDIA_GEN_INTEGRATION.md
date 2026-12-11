# Replace the APIP image pipeline with the Media Gen API

Instructions for an AI coding agent working in the **APIP** project. Read all of it before changing code.

## 0. The task in one paragraph

APIP currently has its own image creation pipeline (prompting, model calls, compositing, storage). Replace it with
calls to the **Media Gen API**, a deployed service that does the whole job: it picks a poster template, places the
person, leaders and party logo, and returns a finished poster. APIP keeps only a thin client: it sends the request,
follows the job until it finishes, and stores the result. Remove the old pipeline code once the new path works.

- Live base URL: `https://media-gen-chqb.onrender.com`
- Interactive docs (OpenAPI): `https://media-gen-chqb.onrender.com/docs` (JSON: `/docs-json`)
- Manual test page: `https://media-gen-chqb.onrender.com/studio`

---

## 1. Rules (follow all of them)

### Working rules

1. **Inventory before deleting.** First list every file, module, queue, env variable, table and dependency of the old
   pipeline, and show the list to the user. Delete nothing until the user confirms the list.
2. **Never make paid calls in tests.** `POST /v1/creations` runs paid image generation (roughly $0.05–$0.15 each). Unit
   and e2e tests mock the HTTP layer. A live call happens only when the user asks for one.
3. **Never retry `POST /v1/creations` automatically.** A retry creates a second paid poster. Retry only the reads
   (`GET`), and only on network errors or 5xx.
4. **Call the API from the server only.** The API has no authentication: its URL must never reach a browser or a mobile
   app. Put it in server config (`MEDIA_GEN_BASE_URL`), never in front-end code.
5. **Keep secrets out of code and logs.** Config comes from validated environment variables. Never log full signed
   URLs (they grant access to private files for an hour).
6. **Do not change the Media Gen API.** It is a separate project. If something is missing, write it down for the user.
7. Keep the change focused: no unrelated refactors, renames or formatting of untouched files.

### NestJS and TypeScript rules

Check the APIP project's own `AGENTS.md`/`CLAUDE.md` and `package.json` first: they win where they differ.

- Follow the existing layout: one feature folder (`src/media-gen/`) with its module, service, types and tests. Register
  the module in `AppModule`; share the client by exporting it from its module.
- ESM projects: relative imports end in `.js`; tests use Vitest (`vi.fn()`), not Jest.
- **Never `import type` a class that is injected** (Nest needs the runtime type). Use `import type` for plain types.
- Validate configuration at startup (`@nestjs/config` with a Zod schema); a missing `MEDIA_GEN_BASE_URL` stops the app.
- Validate request bodies with Zod (`@Body({ schema })` and `StandardSchemaValidationPipe`) or the project's existing
  validation approach. Validate the **responses** from Media Gen with Zod too: treat them as untrusted input.
- Correct status codes: a route that starts a job answers `202 Accepted`; a search answers `200` (`@HttpCode(200)`).
- Errors: map Media Gen `400` to `BadRequestException` with its message; `404` to `NotFoundException`; network
  errors, timeouts and `5xx` to `BadGatewayException` or `ServiceUnavailableException`. Never swallow errors silently.
- Every outbound request has a timeout (`AbortSignal.timeout(...)`). Use `@nestjs/resilience` for retries and timeouts if
  the project has it; otherwise the small helper shown below.
- Strict TypeScript: no `any`, no non-null assertions to silence errors, exhaustive handling of the status union.
- Keep HTTP handlers thin: rules in the service, HTTP in the controller.
- Run the project's type check, linter, formatter and tests before you report the work done.

---

## 2. The Media Gen API

### Behaviour you must design for

| Fact | Consequence for APIP |
|---|---|
| A poster takes about **1–2 minutes**. `POST` returns at once with an `id`. | Never hold an HTTP request open for the whole generation. Follow the job in the background (queue job or scheduled poll). |
| Result links are **signed URLs valid for 1 hour**. | Download the finished image right away and store it in APIP's own storage. Never save the signed URL as the permanent link. Fetch `GET /v1/creations/:id` again for a fresh link if needed. |
| The service runs on Render and **may sleep when idle**. The first request after a pause can take ~50 s. | Use a generous timeout (60 s) on the first call; do not treat one slow answer as an outage. |
| Rate limit: **100 requests per minute per IP**. | Poll every 3–5 s, never faster. |
| No authentication. | Server-to-server only (rule 4). |
| The face check service is off in production. | Results are still produced; no face-similarity scores are returned. |

### Endpoints

#### `POST /v1/creations`: start a poster (multipart/form-data) → `202`

Files:

| Field | Required | Format | Notes |
|---|---|---|---|
| `character` | no | PNG, JPEG or WebP | Photo of the person on the poster. Without it the poster has **no main person**: the template's person is removed and artwork and text fill the space (never a made-up face) |
| `logo` | no | PNG | Party logo. Do not send it together with `logoId` |
| `leaders` | no | PNG, up to 4 (repeat the field) | Leader cut-outs. Only with `addLeaders=yes` |

Text fields (all strings; toggles accept `yes`/`no`, `true`/`false`, `1`/`0`):

| Field | Required | Values | Default | Meaning |
|---|---|---|---|---|
| `prompt` | **yes** | 3–2000 chars, any language | | What the poster is for |
| `purpose` | no | `news`, `festive`, `birthday`, `death_anniversary`, `custom`, `auto` | `auto` | The APIP module the poster is for. It picks the template category searched and switches the image prompt (tone, text, what fills a poster with no photo). `auto` reads it from the prompt; `custom` follows the prompt for anything else |
| `type` | no | `festive`, `birthday`, `death_anniversary`, `news` | | The poster type. Same as `purpose` for these four and wins over it. With a type, a request that no catalog template fits is made from one of that type's fallback designs (see below) |
| `templateId` | no | uuid | | Use this template; skip the search |
| `party` | no | e.g. `BJP`, `INC`, `भाजप` | read from prompt | Party (ranked first in the search) |
| `state` | no | e.g. `Maharashtra` | read from prompt | State |
| `category` | no | `Festive`, `Birthday`, `Death Anniversary`, other | read from prompt | Poster category |
| `language` | no | `marathi`, `hindi`, `english`, … | read from prompt | Preferred template language |
| `aspectRatio` | no | `4:5`, `1:1`, `9:16`, … | any | Only templates of this shape |
| `strict` | no | yes/no | no | Only templates of the same category and party |
| `addLeaders` | no | yes/no | no | Show party leaders |
| `leaderIds` | no | uuids, comma-separated or repeated | | Leaders from the Media Gen catalog |
| `leaderCount` | no | 0–4 | 2 | With `addLeaders=yes` and no leaders given: how many of the party's leaders to use |
| `logoMode` | no | `auto`, `own`, `template` | `auto` | `auto`: keep the template's party logo unless the prompt asks for yours. `own`: always use yours. `template`: keep the template unchanged |
| `logoId` | no | uuid | | A catalog logo instead of a file |
| `version` | no | `v2`, `v1` | `v2` | Engine version (use `v2`) |

Logo source order: uploaded `logo`, else `logoId`, else the party's default catalog logo. Leader order: `leaderIds`,
then uploaded `leaders`, else the party's top `leaderCount` leaders.

Response `202`:

```json
{ "id": "7c1e…", "status": "pending", "statusUrl": "/v1/creations/7c1e…" }
```

#### `GET /v1/creations/:id`: follow a creation → `200`

`status` is `pending` → `processing` → `done` | `failed`. Fields APIP needs:

```json
{
  "id": "7c1e…",
  "status": "done",
  "error": null,
  "prompt": "…",
  "party": "BJP", "state": "Maharashtra", "category": "Festive", "language": null,
  "resultUrl": "https://…signed…/creations/7c1e…/final.png?token=…",
  "resultPath": "creations/7c1e…/final.png",
  "draftUrl": "https://…",
  "characterUrl": "https://…",
  "template": { "id": "…", "sourceName": "…", "category": "Festive", "occasion": "Ganesh Chaturthi", "party": "BJP", "state": "Maharashtra", "imageUrl": "https://…" },
  "templateChosen": false,
  "logoDecision": { "mode": "keep", "reason": "…" },
  "costUsd": 0.0841,
  "durationMs": 74210,
  "createdAt": "2026-12-06T07:40:09.357Z",
  "finishedAt": "2026-12-06T07:41:23.567Z"
}
```

On `failed`, `error` holds the reason. Extra fields (`search`, `plan`, `attempts`, `log`) are for debugging; do not
depend on them.

#### `GET /v1/creations?status=&take=20&skip=0` → `{ total, items[] }`

#### `POST /v1/templates/search` (JSON) → `200`

Optional preview before creating: lets a user pick a template.

```json
{ "prompt": "Diwali wishes", "party": "BJP", "state": "Maharashtra", "category": "Festive",
  "language": "marathi", "aspectRatio": "4:5", "addLeaders": true, "strict": false, "limit": 12 }
```

Response: `{ query, total, results: [{ id, score, sourceName, category, occasion, party, state, aspectRatio, imageUrl, fit, breakdown }] }`.
Pass a chosen `results[i].id` as `templateId` to `POST /v1/creations`.

#### `GET /v1/templates/:id`, `GET /health` (`{"status":"ok"}`)

### Errors

All errors share one shape:

```json
{ "statusCode": 400, "error": "Bad Request", "message": ["prompt: Too small: expected string to have >=3 characters"], "path": "/v1/creations", "timestamp": "…" }
```

`message` is a string or an array of strings. Common `400` reasons: logo or leader not PNG; leaders
with `addLeaders=no`; more than 4 leaders; both `logo` and `logoId`; `logoMode=own` with no logo and no party; unknown
`templateId`, `leaderIds` or `logoId`. `404`: unknown creation id. `429`: rate limit. `5xx`/`503`: service problem.

### Which `purpose` each APIP module sends

| APIP module | `purpose` | Person photo | Notes |
|---|---|---|---|
| News Drafts | `news` | when the news is about a person | Headline-first, facts only from the prompt; no festive decoration |
| Festive | `festive` | optional (the sender) | Festival named in the prompt; its own motifs only |
| Birthdays | `birthday` | usually (the birthday person) | Put the person's name in the prompt exactly as it must be printed |
| Death Anniversary | `death_anniversary` | usually (the person remembered) | Sober and respectful; dates only if the prompt gives them |
| Auto-Generate Pipeline | `auto` | whatever the item has | The purpose is read from the prompt's occasion |
| Image Generation | `custom` | optional | Any other poster the user describes |

### Template fit check and fallback designs

After the embedding search, an AI check reads the request and the top 3 templates (their category, occasion, summary
and keywords) and says which of them really fit. "Team India won the World Cup" with no cricket poster in the catalog
still gets a closest match from the embeddings; the check rejects it.

- A fitting template is used as before (`mode: "template"`).
- When none fits and the type is `festive`, `birthday`, `death_anniversary` or `news`, the poster is made from one of
  that type's 5 fallback designs in the `catalog.fallback_prompts` table (`mode: "fallback"`). A model picks the design
  and fills its placeholders (occasion, headline, name, subline, date, sender, language) from the prompt. The image model
  gets the filled prompt plus the photo, logo and leaders that were given.
- A `custom` request has no fallback designs, so the closest template is adapted.
- If the check itself fails (a model error), the top search result is used as before.
- A chosen `templateId` is never checked.

The status response has `mode`, `alignment` (each template's verdict and reason) and `fallbackPrompt` (`id`, `name`,
`type`). The `log` lines say what was decided. The check uses `ALIGNMENT_MODEL`, which defaults to `LLM_MODEL`.

When no template of the wanted category exists, the search falls back to templates marked **Generic** in the Media Gen
catalog. They keep their layout and style, and their imagery is redone for the request. Any other template used for a
different occasion is adapted the same way.

---

## 3. Implementation plan

### Phase 1: Inventory (no code changes)

1. Find the old pipeline: search for image model SDKs and calls (`openai`, `@google/genai`, `ai`, `generateImage`,
   `images.generate`, `sharp` compositing, prompt builders), image queues/processors, storage of generated images,
   related controllers, DTOs, env variables, database tables/columns and tests.
2. Find every **caller** of that pipeline (controllers, jobs, other services) and what each expects back.
3. Report to the user: the files to delete, the callers to rewire, the env variables and dependencies that become
   unused, and any data (tables, stored images) that stays. **Wait for confirmation.**

### Phase 2: Media Gen client module

Create `src/media-gen/`:

```
src/media-gen/
  media-gen.module.ts        registers and exports MediaGenClient
  media-gen.client.ts        HTTP calls to the API (no business rules)
  media-gen.schemas.ts       Zod schemas for requests and responses, exported types
  media-gen.client.spec.ts   unit tests with a mocked fetch
```

Config (add to the project's env schema):

```ts
MEDIA_GEN_BASE_URL: z.url().default('https://media-gen-chqb.onrender.com'),
MEDIA_GEN_TIMEOUT_MS: z.coerce.number().int().positive().default(60_000),
MEDIA_GEN_POLL_INTERVAL_MS: z.coerce.number().int().min(3_000).default(4_000),
MEDIA_GEN_MAX_WAIT_MS: z.coerce.number().int().positive().default(600_000),
```

Response schemas (validate everything that comes back):

```ts
import { z } from 'zod';

export const creationStatus = z.enum(['pending', 'processing', 'done', 'failed']);

export const creationStarted = z.object({
  id: z.uuid(),
  status: creationStatus,
  statusUrl: z.string(),
});

export const creation = z.object({
  id: z.uuid(),
  status: creationStatus,
  error: z.string().nullable(),
  prompt: z.string(),
  party: z.string().nullable(),
  state: z.string().nullable(),
  category: z.string().nullable(),
  resultUrl: z.url().nullable(),
  resultPath: z.string().nullable(),
  template: z
    .object({ id: z.uuid(), sourceName: z.string(), category: z.string().nullable(), occasion: z.string().nullable() })
    .nullable(),
  costUsd: z.number().nullable(),
  durationMs: z.number().nullable(),
  createdAt: z.string(),
  finishedAt: z.string().nullable(),
});

export const apiError = z.object({
  statusCode: z.number(),
  message: z.union([z.string(), z.array(z.string())]),
});

export type CreationStarted = z.infer<typeof creationStarted>;
export type Creation = z.infer<typeof creation>;

/** What APIP sends; files as Buffers with their content types. */
export interface CreatePosterInput {
  prompt: string;
  purpose?: 'news' | 'festive' | 'birthday' | 'death_anniversary' | 'custom' | 'auto';
  /** Optional: without it the poster has no main person. */
  character?: { data: Buffer; contentType: 'image/png' | 'image/jpeg' | 'image/webp'; filename?: string };
  logo?: { data: Buffer; filename?: string };          // PNG
  leaders?: { data: Buffer; filename?: string }[];     // PNG, at most 4
  templateId?: string;
  party?: string;
  state?: string;
  category?: string;
  language?: string;
  aspectRatio?: string;
  strict?: boolean;
  addLeaders?: boolean;
  leaderIds?: string[];
  leaderCount?: number;
  logoMode?: 'auto' | 'own' | 'template';
  logoId?: string;
}
```

Client (shape to follow; adapt names to the project):

```ts
import {
  BadGatewayException, BadRequestException, Injectable, Logger, NotFoundException, ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { z } from 'zod';
import type { Env } from '../config/env.schema.js';
import {
  apiError, creation, creationStarted, type CreatePosterInput, type Creation, type CreationStarted,
} from './media-gen.schemas.js';

@Injectable()
export class MediaGenClient {
  private readonly logger = new Logger(MediaGenClient.name);
  private readonly base: string;
  private readonly timeoutMs: number;

  constructor(config: ConfigService<Env, true>) {
    this.base = config.get('MEDIA_GEN_BASE_URL', { infer: true });
    this.timeoutMs = config.get('MEDIA_GEN_TIMEOUT_MS', { infer: true });
  }

  /** Starts a paid poster creation. Never retried automatically. */
  async createPoster(input: CreatePosterInput): Promise<CreationStarted> {
    if ((input.leaders?.length ?? 0) > 4) throw new BadRequestException('At most 4 leaders');
    if (input.logo && input.logoId) throw new BadRequestException('Give a logo file or a logoId, not both');

    const form = new FormData();
    if (input.character)
      form.append('character', new Blob([input.character.data], { type: input.character.contentType }),
        input.character.filename ?? 'character');
    if (input.logo) form.append('logo', new Blob([input.logo.data], { type: 'image/png' }), input.logo.filename ?? 'logo.png');
    for (const [i, leader] of (input.leaders ?? []).entries())
      form.append('leaders', new Blob([leader.data], { type: 'image/png' }), leader.filename ?? `leader-${i + 1}.png`);

    const text: Record<string, string | undefined> = {
      prompt: input.prompt,
      purpose: input.purpose,
      templateId: input.templateId,
      party: input.party,
      state: input.state,
      category: input.category,
      language: input.language,
      aspectRatio: input.aspectRatio,
      strict: input.strict === undefined ? undefined : input.strict ? 'yes' : 'no',
      addLeaders: input.addLeaders === undefined ? undefined : input.addLeaders ? 'yes' : 'no',
      leaderIds: input.leaderIds?.length ? input.leaderIds.join(',') : undefined,
      leaderCount: input.leaderCount?.toString(),
      logoMode: input.logoMode,
      logoId: input.logoId,
      version: 'v2',
    };
    for (const [key, value] of Object.entries(text)) if (value) form.append(key, value);

    return this.request('/v1/creations', { method: 'POST', body: form }, creationStarted);
  }

  /** Reads a creation; safe to retry. */
  getCreation(id: string): Promise<Creation> {
    return this.withReadRetry(() => this.request(`/v1/creations/${encodeURIComponent(id)}`, { method: 'GET' }, creation));
  }

  /** Downloads the finished image (the signed URL is valid for one hour). */
  async downloadResult(url: string): Promise<Buffer> {
    const response = await fetch(url, { signal: AbortSignal.timeout(this.timeoutMs) });
    if (!response.ok) throw new BadGatewayException(`Result download failed (${response.status})`);
    return Buffer.from(await response.arrayBuffer());
  }

  private async request<T>(path: string, init: RequestInit, schema: z.ZodType<T>): Promise<T> {
    let response: Response;
    try {
      response = await fetch(new URL(path, this.base), { ...init, signal: AbortSignal.timeout(this.timeoutMs) });
    } catch (error) {
      throw new ServiceUnavailableException(
        `Media Gen unreachable: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    const body: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      const parsed = apiError.safeParse(body);
      const message = parsed.success
        ? [parsed.data.message].flat().join('; ')
        : `Media Gen answered ${response.status}`;
      if (response.status === 400) throw new BadRequestException(message);
      if (response.status === 404) throw new NotFoundException(message);
      if (response.status === 429) throw new ServiceUnavailableException('Media Gen rate limit reached');
      throw new BadGatewayException(message);
    }
    const parsed = schema.safeParse(body);
    if (!parsed.success) throw new BadGatewayException('Media Gen returned an unexpected response');
    return parsed.data;
  }

  /** Retries reads on network errors and 5xx: 3 tries, 1 s then 3 s apart. */
  private async withReadRetry<T>(run: () => Promise<T>): Promise<T> {
    const delays = [1_000, 3_000];
    for (let attempt = 0; ; attempt++) {
      try {
        return await run();
      } catch (error) {
        const retryable = error instanceof ServiceUnavailableException || error instanceof BadGatewayException;
        if (!retryable || attempt >= delays.length) throw error;
        this.logger.warn('Media Gen read failed, retrying', { attempt: attempt + 1 });
        await new Promise((resolve) => setTimeout(resolve, delays[attempt]));
      }
    }
  }
}
```

### Phase 3: Follow jobs in the background and store results

Do not poll inside an HTTP request. Pick what the project already uses:

- **BullMQ in the project:** after `createPoster`, add a job `follow-creation` with the Media Gen id (`jobId` =
  `media-gen-<id>` so it is not added twice). The processor calls `getCreation`; while `pending`/`processing` it
  re-queues itself with a delay of `MEDIA_GEN_POLL_INTERVAL_MS` until `MEDIA_GEN_MAX_WAIT_MS` has passed.
- **No queue:** a `@nestjs/schedule` interval that checks APIP's unfinished posters every few seconds.

When the status is `done`: download `resultUrl` at once with `downloadResult`, store the image in APIP's storage, and
save in APIP's database: the Media Gen id, status, template id/name, cost, duration and APIP's own image path. When it is
`failed`: save `error` and mark the APIP record failed. Past `MEDIA_GEN_MAX_WAIT_MS`: mark it failed with "timed out"
(the poster may still finish; the id lets you fetch it later).

Suggested APIP record (adapt to the project's ORM):

| Column | Type | Note |
|---|---|---|
| `id` | uuid | APIP's own id |
| `media_gen_id` | uuid, unique | The Media Gen creation id |
| `status` | `pending`/`processing`/`done`/`failed` | |
| `error` | text, null | |
| `image_path` | text, null | APIP's stored copy, never the signed URL |
| `template_id`, `template_name` | text, null | For reporting |
| `cost_usd` | numeric(10,5), null | |
| `duration_ms` | int, null | |
| `request` | jsonb | What was sent (prompt, toggles), without the image bytes |
| `created_at`, `finished_at` | timestamptz | |

### Phase 4: Rewire the callers

1. Replace each call into the old pipeline with: validate input, `createPoster`, save the APIP record, queue the follow
   job, return `202` with APIP's id.
2. Add or update APIP's own status route (for example `GET /posters/:id`) to read APIP's record and give a fresh link
   to APIP's stored image. Do not expose Media Gen URLs or ids to clients unless the user wants that.
3. Map the old request fields to the new ones (section 2). Where the old pipeline had options with no equivalent, list
   them for the user instead of inventing behaviour.

### Phase 5: Remove the old pipeline

Only after Phases 2–4 pass their tests and the user has confirmed the Phase 1 list:

1. Delete the old pipeline's services, processors, prompt builders, compositing code, DTOs and tests.
2. Remove their module registrations, queues and unused env variables (from the schema, `.env.example` and docs).
3. Remove dependencies that nothing uses any more (`pnpm remove …` / `npm uninstall …`).
4. Leave existing data alone (tables, stored images) unless the user asks: write a separate migration if columns go.

### Phase 6: Tests and checks

- Unit tests for `MediaGenClient` with `vi.spyOn(globalThis, 'fetch')`:
  - the form has the right fields (`yes`/`no` toggles, comma-joined `leaderIds`, no empty values);
  - a `400` with an array `message` becomes `BadRequestException` with the joined text;
  - a network error becomes `ServiceUnavailableException`;
  - `getCreation` retries a `502` and then succeeds; `createPoster` is **never** retried;
  - an unexpected response shape becomes `BadGatewayException`.
- Unit tests for the follow job: `pending` re-queues; `done` downloads and stores; `failed` saves the error; time-out.
- Run the type check, linter, formatter and the full test suite. Report results honestly, with output if anything fails.
- One live run only when the user asks: create one poster, follow it to `done`, check the stored image opens.

---

## 4. Done when

- [ ] The user confirmed the Phase 1 inventory.
- [ ] `src/media-gen/` exists, is registered, and its config is validated at startup.
- [ ] Every former caller uses the Media Gen client; no route waits for generation in the request.
- [ ] Finished images are copied into APIP storage; no signed URL is stored as a permanent link.
- [ ] `POST /v1/creations` is never retried automatically; reads retry with backoff.
- [ ] The Media Gen URL is used only on the server.
- [ ] The old pipeline code, queues, env variables and unused dependencies are removed.
- [ ] Type check, lint, format and all tests pass; no test makes a paid call.

## 5. Quick manual check (only when the user asks: it is a paid run)

```bash
curl -s https://media-gen-chqb.onrender.com/health

curl -s -X POST https://media-gen-chqb.onrender.com/v1/creations \
  -F "character=@person.jpg" \
  --form-string "prompt=Ganesh Chaturthi wishes" \
  --form-string "party=BJP" \
  --form-string "addLeaders=no" \
  --form-string "logoMode=auto"
# → {"id":"…","status":"pending","statusUrl":"/v1/creations/…"}

curl -s https://media-gen-chqb.onrender.com/v1/creations/<id>   # repeat every 4 s until "done"
```
