# Poster generation pipeline

NestJS 12 + Vercel AI SDK 7 implementation of *Poster Generation Pipeline: Review and Redesign*: a VLM-parsed,
licensed design library retrieved at request time, an art-director LLM, a model router, a QA gate with
targeted fixes, deterministic fallbacks, the ECI compliance label, feedback reranking and an evaluation harness.

## Run it

```bash
docker compose up -d                      # PostgreSQL + pgvector (5432), Redis (6380), InsightFace face-service
cp .env.example .env                      # add GOOGLE_GENERATIVE_AI_API_KEY and OPENAI_API_KEY
pnpm install
DATABASE_URL=postgres://posters:posters@localhost:5432/posters pnpm db:migrate
pnpm start:dev                            # API docs at http://localhost:3000/docs
```

Install the poster font (`POSTER_FONT_FAMILY`, default *Noto Sans Devanagari*) on the machine that runs the app:
the text-compositing fallback renders Devanagari through Pango with it.

## How the design doc maps to the code

| Design doc | Where |
| --- | --- |
| Versioned extraction for comparing prompts | `library/extraction-versions.ts`, `design_extractions` table |
| Dataset hygiene: licence fields, size check, near-duplicate check | `library/library.service.ts` (dHash in a pgvector `bit(64)` column with a Hamming index) |
| Poster analysis (Gemini 4 Carbon) into a fixed JSON schema | `library/poster-analysis.schema.ts`, `library/layout-extractor.service.ts` |
| Image + text embeddings, vector index | `ai/embeddings.service.ts` (Gemini multimodal embeddings), HNSW index in `database/schema/designs.ts` |
| Intent parser with exact text fields | `posters/pipeline/intent-parser.service.ts` (rejects copy not verbatim in the request) |
| Hybrid retrieval, top-k with diversity | `library/design-retrieval.service.ts` (filters, relaxed in steps → cosine → feedback boost → MMR in `library/mmr.ts`) |
| Art director LLM: brief, layout spec, per-model prompt | `posters/pipeline/art-director.service.ts` |
| Asset prep: authorised leader photos, cutouts, logos | `assets/` |
| Reference images instead of JSON only | `posters/pipeline/poster-pipeline.service.ts` sends retrieved posters, leader photos and marks as images |
| Model router (Nano Banana Pro / Nano Banana 2 / GPT Image) | `posters/pipeline/model-router.ts`, `ai/image-models.service.ts` |
| QA gate: OCR exactness, ArcFace similarity, layout IoU, VLM critic | `posters/pipeline/qa.service.ts`, `face-service/` |
| Targeted fix, then text/face compositing fallback | `posters/pipeline/fix-strategy.ts`, `posters/pipeline/compositor.service.ts` |
| Compliance label (≥10% of the area), generation records, 3-hour takedown | `CompositorService.applyComplianceLabel`, `poster_variants` table, `POST /posters/:id/takedown` |
| Feedback loop for reranking | `POST /posters/:id/feedback` → `designs.selected_count` |
| Evaluation harness | `evaluations/` (pass rate, per-check rates, cost per accepted poster, diversity, blind pairwise win rate) |

## Extraction versions

Each extraction is stored in `design_extractions` under its prompt version, one row per design and version, and
older versions are kept. To try a new prompt:

1. Add a version (e.g. `v2`) to `src/library/extraction-versions.ts`. Never edit a published one.
2. `POST /library/extractions` with `{"version": "v2"}` runs it over the library (`designIds` limits it).
3. Compare with `GET /library/extractions/versions` (outcomes, review flags and mean confidence per version) and
   `GET /library/designs/:id` (every version's analysis side by side).

Analyses the model flags with `needs_human_review` are stored but kept out of retrieval.
4. Set `EXTRACTION_VERSION=v2`: new uploads use it and retrieval reads it.

## Import from Google Drive

1. Google Cloud console: enable the **Google Drive API**; create an **OAuth client ID** of type *Web application*
   with the redirect URI `http://localhost:3000/drive/oauth/callback`; on the consent screen add the
   `drive.readonly` scope and, while the app is in testing, your Google account as a test user.
2. Put the client id, secret and redirect URI in `.env`, and `DRIVE_TOKEN_KEY` from `openssl rand -base64 32`.
3. Open `http://localhost:3000/drive/connect`, approve, and keep the `connectionId` it returns.
4. `POST /drive/imports` with the folder link. Every JPEG, PNG and WebP goes through the same checks as an
   upload; rerunning an import skips files already in the library.

## API

| Method | Path | |
| --- | --- | --- |
| POST | `/library/designs` | multipart `image` + `source`, `license`, `rightsHolder`; extraction runs in a queue |
| GET | `/library/designs/:id` | the design and each version's analysis (status, confidence, review flag, model) |
| POST | `/library/extractions` | 202; `version`, optional `designIds`: runs that prompt version, retries failed rows |
| GET | `/library/extractions/versions` | per version: total, pending, ready, failed, needs review, mean confidence |
| GET | `/drive/connect` | open in a browser: Google sign-in, read-only Drive access |
| GET | `/drive/connections/:id/folders?parentId=root` | browse folders to pick one |
| POST | `/drive/imports` | `connectionId`, `folder` (id or link), `license`, `rightsHolder`, `recursive` |
| GET | `/drive/imports/:id` | progress and per-file issues |
| DELETE | `/drive/connections/:id` | revoke the Google grant and delete the stored token |
| POST | `/assets` | multipart `image` (+ `cutout` PNG for leaders), `kind`, `name`, `authorization` |
| POST | `/posters` | 202; poll `GET /posters/:id` |
| GET | `/posters/:id/variants/:index/image` | the labelled poster; 410 after a takedown |
| POST | `/posters/:id/feedback` | chosen variant, edited or not |
| POST | `/posters/:id/takedown` | deletes images now, keeps the generation records |
| POST | `/evaluations` | run a fixed request set through each model |
| GET | `/health`, `/ready` | liveness; readiness checks PostgreSQL and Redis |

## Tests

`pnpm test` (unit), `pnpm test:e2e` (HTTP contract), `pnpm lint`, `pnpm build`.
