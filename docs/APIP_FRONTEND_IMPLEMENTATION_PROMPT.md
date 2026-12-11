# Prompt: implement poster generation in the APIP frontend

Copy everything below the line into the AI coding agent working in the **APIP frontend** repository. Attach
`APIP_FRONTEND_POSTER_GENERATION.md` (the full reference) with it, or put it in that repo's `docs/` folder.

---

## Task

Add poster generation to all six Content Studio modules of this app:
- News Drafts
- Festive
- Birthdays
- Death Anniversary
- Auto-Generate Pipeline
- Image Generation

Every module uses **one** poster API. Each module sends its own poster `type` (or `purpose`), builds its own prompt from
its form, follows the poster until it is ready, and shows the result. The full contract, field tables, sample code and
error table are in `docs/APIP_FRONTEND_POSTER_GENERATION.md`. Read it first and follow it. This prompt is the summary
and the order of work.

## Rules

1. **Look before you write.** First find:
   - the six module pages and their forms;
   - the router;
   - how the app calls its backend (a fetch wrapper, axios, React Query, RTK Query, …) and how it handles auth;
   - the UI kit (buttons, inputs, file upload, toast, spinner, image card);
   - the test setup.

   Reuse all of these. Do not add a new HTTP library, state library or UI kit.
2. **Call only the APIP backend** (`/api/posters…`), never Media Gen (`media-gen-chqb.onrender.com`) from the browser:
   - Media Gen has no login, and each poster costs money.
   - If the APIP backend's paths differ from `/api/posters`, set them in one place, `posterApi.ts`.
   - If the backend endpoints don't exist yet, build against the contract and say so in your summary.
3. **One click = one paid request.**
   - Disable the Generate button while sending.
   - Never retry a create request automatically, after an error or a timeout either.
   - "Try again" sends a new request only when the user clicks it.
4. **Tests mock fetch.** No test, story or script may create a real poster.
5. Match the codebase's style: language (TS/JS), folder layout, naming, i18n (Marathi, Hindi and English labels if the
   app has translations), lint and format. Run the project's lint, typecheck and tests before you finish.
6. Ask before deleting or renaming existing code you didn't write. Don't commit or push unless told to.

## The API (APIP backend)

| Call | Body | Answer |
|---|---|---|
| `POST /api/posters` | `multipart/form-data` | `202 { id, status }` |
| `GET /api/posters/:id` | | the poster record |
| `GET /api/posters?module=<type>&take=20&skip=0` | | `{ total, items }` for the history list |
| `POST /api/posters/templates/search` | JSON | `{ results }` (optional template picker) |

### Request fields (multipart)

**Files:**
- `character`: optional person photo (PNG, JPEG or WebP, up to 10 MB).
- `logo`: PNG.
- `leaders`: PNG, up to 4, appended once each.

**Text:**
- `prompt` (required, 3–2000 characters)
- `type`: `festive`, `birthday`, `death_anniversary` or `news`. Send it for the four main modules.
- `purpose`: `custom` or `auto`. Send it for Image Generation and Auto-Generate. It's ignored when `type` is sent.
- `party`, `state`, `language`, `aspectRatio` (`1:1` `4:5` `3:4` `9:16` `16:9`)
- `templateId`
- `strict`, `addLeaders`: `yes`/`no`
- `leaderIds`: comma-separated
- `leaderCount`: 0–4
- `logoMode`: `auto`, `own` or `template`
- `logoId`

Leave out empty fields instead of sending `""`. Don't set the `content-type` header; the browser adds the boundary.

### Module mapping

| Module | Send | Photo field | Required form inputs |
|---|---|---|---|
| News Drafts | `type=news` | **optional, never required**, "Person in the news (optional)" | headline (+ summary, place, date) |
| Festive | `type=festive` | optional, "Sender photo" | festival (+ greeting, sender name, designation) |
| Birthdays | `type=birthday` | recommended, "Birthday person" | name exactly as printed (+ designation, wish, sender) |
| Death Anniversary | `type=death_anniversary` | recommended, "Photo of the person" | name exactly as printed (+ tribute line, dates, sender) |
| Auto-Generate Pipeline | `purpose=auto` | whatever the item has | the item's generated text |
| Image Generation | `purpose=custom` | optional | one free-text description |

The photo (`character`) is optional in every module, and the API never requires it. On News Drafts, leave the photo
field empty by default and don't add a "required" mark or check: most news posters have no person, and without a photo
the poster uses a topical graphic and never draws a made-up face.

Shared on every form:
- party, state, language and aspect ratio;
- an "Add leaders" toggle, with a leader picker or uploads;
- a logo mode, with a logo picker or upload;
- optionally "Choose template".

### Prompt building

Use the `buildPrompt()` function from the guide (section 3):
- the occasion first;
- then each exact text to print, in quotes, on its own line (`Name: "Rahul Patil"`);
- leave out empty fields;
- never add facts the user didn't type.

### The poster record

```ts
interface PosterRecord {
  id: string;
  status: 'pending' | 'processing' | 'done' | 'failed';
  purpose: string;              // the resolved type
  prompt: string;
  imageUrl: string | null;      // APIP's stored copy (not a Media Gen link: those expire in 1 hour)
  error: string | null;
  mode: 'template' | 'fallback';
  template: { id: string; name: string; category: string | null; imageUrl: string | null } | null;
  fallbackPrompt: { id: string; name: string; type: string } | null;
  createdAt: string;
  finishedAt: string | null;
}
```

`mode` is new:
- `template`: the poster was made from a catalog poster that an AI check found matching.
- `fallback`: no catalog poster matched (for example "Indian cricket team won"), so a ready design for the type was
  used. `template` is then `null`.

Under a finished poster, show a small muted line: "Design: <template name>" or "Made from a ready design".

## What to build, in order

1. **`features/posters/` module** (or wherever this codebase keeps features):
   - `types.ts`
   - `buildPrompt.ts`
   - `posterApi.ts`, with `createPoster`, `getPoster`, `listPosters` and an error class that keeps `message` as a
     string array
   - a polling hook or store (`usePosterJob`), adapted to the app's data library
2. **Polling:**
   - Poll every 4 s until `done` or `failed`.
   - A failed status read is not a failed poster: keep polling.
   - Stop on unmount or when the user leaves the page.
   - Stop after 6 minutes and show "Still working: check History later".
   - Keep the id in the URL (`?poster=<id>`) and resume on reload.
3. **Shared `PosterGenerator` component:**
   - Inputs: the module config (`type`/`purpose`, the module's own fields, photo label).
   - Contains the shared fields, the photo upload with preview, the client-side checks (guide section 7), the
     Generate button with the "Each poster is a paid generation" hint, and the progress UI:
     - `pending`: "Queued…"
     - `processing`: "Designing your poster… (1–2 minutes)" with elapsed time
     - `done`: the image with Download, Share and "Make another" buttons
     - `failed`: the error and "Try again"
   - With no photo attached, show "No photo: the poster is made without a person."
4. **Wire the six modules:**
   - Each passes its config and its own fields to `PosterGenerator`.
   - Death Anniversary stays sober: no emoji and no celebration wording.
   - Auto-Generate passes the item's text with `purpose=auto`, from its existing item view.
5. **History:**
   - In each module, a list of that module's past posters from `listPosters`: a thumbnail, its status, and a click that
     opens the result.
   - Paginate with `take`/`skip`.
6. **Optional template picker:**
   - A "Choose template" grid from the search endpoint (guide section 6).
   - Send `category` (`News`, `Festive`, `Birthday`, `Death Anniversary`; none for custom/auto) and `person` (photo
     attached or not).
   - The chosen `id` goes into the request as `templateId`.
   - Badge templates whose `category` is `Generic` or differs from the module with "Adapted design".
   - Don't cache result image links: they expire.
7. **Errors** (guide section 8):
   - `400`: show the messages by the form.
   - `401`: sign-in. `403`: "No access". `404`: "Poster not found".
   - `429`: "Too many requests: wait a minute".
   - `502`, `503` or a network error: "The poster service is waking up. Try again in a minute." No automatic retry.
8. **Tests** (with the project's runner, fetch mocked):
   - `buildPrompt` for all six modules, including empty optional fields.
   - `createPoster` sends `type` for the four types and `purpose` for custom/auto. It leaves out empty fields, and sends
     no logo with `logoMode=template` and no leaders with `addLeaders` off.
   - The polling hook: stops on `done`, stops on `failed`, keeps going after a failed read, stops after 6 minutes, and
     stops on unmount (use fake timers).
   - The generator: the button is disabled while sending, so a double click makes one request; the checks block
     sending; and a `400` shows its messages.

## Done when

- [ ] All six modules generate posters: the four main ones send `type`, and Auto and Image Generation send `purpose`.
- [ ] Each form works with and without a photo.
- [ ] One click makes exactly one request, and nothing retries a create automatically.
- [ ] Polling and resume-on-reload work, and polling stops on leave, finish and timeout.
- [ ] Finished posters show APIP's `imageUrl` and the "Design" / "Made from a ready design" line.
- [ ] Each module has its own history list.
- [ ] Every error in the table shows a clear message.
- [ ] No Media Gen URL is called from the browser in a production build.
- [ ] Lint, typecheck and tests pass, and no test makes a real poster.

When you finish, reply with:
- the files you added or changed;
- how each module is wired;
- anything you assumed about the APIP backend (paths, record shape) that the backend team must confirm;
- the commands you ran and their results.
