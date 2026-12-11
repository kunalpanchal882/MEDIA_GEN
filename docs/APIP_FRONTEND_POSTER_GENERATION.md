# APIP frontend: poster generation in every Content Studio module

This document is for whoever builds the APIP frontend (a person or an AI). It explains how the six Content Studio
modules create posters through one API, what each module's form sends, how to follow a poster until it is ready, and
how to show errors. The code is plain TypeScript with `fetch`; a React hook is given as an example, so adapt it to the
framework APIP uses.

Live Media Gen API: `https://media-gen-chqb.onrender.com` (Swagger: `/docs`, test page: `/studio`).

---

## 0. Before you start

1. **The frontend never calls Media Gen directly.** Media Gen has no login, and every poster costs money (about
   $0.05–0.15). The browser calls **APIP's own backend**, which checks the user is signed in and calls Media Gen from
   the server (see `docs/APIP_MEDIA_GEN_INTEGRATION.md`). Calling `https://media-gen-chqb.onrender.com` from the
   browser is fine **only on your machine while testing**.
2. **The `purpose` field and the optional photo need the latest Media Gen deploy** (with the `creation_purpose`
   migration applied). Before that, Media Gen ignores `purpose` and rejects a request without a photo.
3. **Posters take 1–2 minutes**, and the first request after Render has been idle can take up to a minute more. The
   UI must show progress and never block the page.
4. **Never send a create request twice automatically.** A retry is a second paid poster. Disable the button while a
   request is in flight; retry only when the user clicks again.

---

## 1. The API the frontend uses (APIP backend)

The APIP backend passes the request through to Media Gen and stores the finished image in APIP's own storage. The
paths below are the recommended contract; if the backend team chose other paths, change them in one place
(`posterApi.ts`, section 5).

| Method and path | Body | Answer |
|---|---|---|
| `POST /api/posters` | `multipart/form-data` (fields in section 2) | `202` `{ id, status }` |
| `GET /api/posters/:id` | | `200` poster record (section 4) |
| `GET /api/posters?module=birthday&take=20&skip=0` | | `200` `{ total, items }` (history list) |
| `POST /api/posters/templates/search` | JSON (section 6) | `200` `{ results }` (optional template picker) |

The fields are the same as Media Gen's `POST /v1/creations`, so the backend can forward them as they are.

---

## 2. Request fields

Send everything as `multipart/form-data` (files and text in one `FormData`). Text values are strings; toggles are
`"yes"` / `"no"`. Leave a field out rather than sending an empty string.

### Files

| Field | Required | Format | Meaning |
|---|---|---|---|
| `character` | no | PNG, JPEG or WebP, max 10 MB | Photo of the person the poster is for. **Without it the poster has no main person**: the template's person is removed and artwork and text fill the space (never a made-up face) |
| `logo` | no | PNG | Party logo. Not together with `logoId` |
| `leaders` | no | PNG, up to 4 (append the field once per file) | Leader photos. Only with `addLeaders=yes` |

### Text fields

| Field | Required | Values | Default | Meaning |
|---|---|---|---|---|
| `prompt` | **yes** | 3–2000 characters, any language | | What the poster says and is for (built per module, section 3) |
| `purpose` | **yes for APIP** | `news`, `festive`, `birthday`, `death_anniversary`, `custom`, `auto` | `auto` | The module. It picks the template category and switches the image prompt |
| `type` | no | `festive`, `birthday`, `death_anniversary`, `news` | | Same as `purpose` for the four main modules (send either). With a type, a request no catalog template fits is drawn from a ready fallback design instead of a poor template match |
| `party` | no | e.g. `BJP`, `INC`, `NCP`, `Shiv Sena` | from prompt | Templates of this party rank first |
| `state` | no | e.g. `Maharashtra` | from prompt | |
| `language` | no | `marathi`, `hindi`, `english`, … | from prompt | Preferred template language |
| `aspectRatio` | no | `1:1`, `4:5`, `9:16`, `16:9`, `3:4` | any | Only templates of this shape |
| `templateId` | no | uuid | | Use this template (from the picker) instead of searching |
| `strict` | no | yes/no | no | Only templates of the same category and party (Generic designs are still allowed) |
| `addLeaders` | no | yes/no | no | Show party leaders |
| `leaderIds` | no | uuids, comma-separated | | Leaders from the Media Gen catalog |
| `leaderCount` | no | 0–4 | 2 | With `addLeaders=yes` and no leaders given: how many of the party's leaders to add |
| `logoMode` | no | `auto`, `own`, `template` | `auto` | `auto`: keep the template's party logo unless the prompt asks for yours; `own`: always yours; `template`: keep the template's |
| `logoId` | no | uuid | | A catalog logo instead of a file |
| `category` | no | | from `purpose` | Leave it out: `purpose` sets it |

---

## 3. The six modules

Every module sends its own `purpose`. The photo is optional everywhere; the table says what is usual.

| Module (sidebar) | `purpose` | Photo field shown | Main inputs on the form |
|---|---|---|---|
| News Drafts | `news` | optional, never required ("Person in the news (optional)") | Headline, short summary, place, date |
| Festive | `festive` | optional ("Sender photo") | Festival, greeting message, sender name, designation |
| Birthdays | `birthday` | recommended ("Birthday person") | Name (exactly as printed), designation, wish message, sender name |
| Death Anniversary | `death_anniversary` | recommended ("Photo of the person") | Name (exactly as printed), tribute line, dates (optional), sender name |
| Auto-Generate Pipeline | `auto` | whatever the item has | The generated text of the item (Media Gen reads the occasion from it) |
| Image Generation | `custom` | optional | One free-text description of the poster |

Shared on every form: party, state, language, aspect ratio, "Add leaders" toggle (+ leader picker or uploads), logo
mode (+ logo picker or upload), and optionally "Choose template" (section 6).

### Building the prompt

The backend writes the poster text from the prompt. **Put the exact words to print in quotes**, and the facts on their
own lines. Do not add facts the user did not give (Media Gen is told never to invent numbers, dates or quotes, and
blocks that need missing facts are left out).

```ts
// src/features/posters/buildPrompt.ts
export type Purpose = 'news' | 'festive' | 'birthday' | 'death_anniversary' | 'custom' | 'auto';

export type ModuleInput =
  | { purpose: 'news'; headline: string; summary?: string; place?: string; date?: string }
  | { purpose: 'festive'; festival: string; message?: string; senderName?: string; designation?: string }
  | { purpose: 'birthday'; name: string; designation?: string; message?: string; senderName?: string }
  | { purpose: 'death_anniversary'; name: string; tribute?: string; dates?: string; senderName?: string }
  | { purpose: 'auto'; text: string }
  | { purpose: 'custom'; description: string };

const line = (label: string, value?: string) => (value?.trim() ? `${label}: "${value.trim()}"` : null);

/** The prompt sent with each module: the occasion, then the exact texts to print, in quotes. */
export function buildPrompt(input: ModuleInput): string {
  const parts: (string | null)[] = (() => {
    switch (input.purpose) {
      case 'news':
        return ['News post.', line('Headline', input.headline), line('Summary', input.summary),
          line('Place', input.place), line('Date', input.date)];
      case 'festive':
        return [`${input.festival} greetings.`, line('Greeting', input.message),
          line('From', input.senderName), line('Designation', input.designation)];
      case 'birthday':
        return ['Birthday wishes.', line('Name', input.name), line('Designation', input.designation),
          line('Wish', input.message), line('From', input.senderName)];
      case 'death_anniversary':
        return ['Death anniversary tribute.', line('Name', input.name), line('Tribute', input.tribute),
          line('Dates', input.dates), line('From', input.senderName)];
      case 'auto':
        return [input.text.trim()];
      case 'custom':
        return [input.description.trim()];
    }
  })();
  return parts.filter(Boolean).join('\n').slice(0, 2000);
}
```

Validate before sending: the prompt must be at least 3 characters; Birthdays and Death Anniversary need a name; News
needs a headline; Festive needs a festival.

---

## 4. Following a poster

`POST` answers `202` with an id. Then ask `GET /api/posters/:id` every **4 seconds** until `status` is `done` or
`failed`. Stop after **6 minutes** and show "Still working: check History later" (the poster keeps going on the
server). Stop polling when the user leaves the page.

Statuses and what to show:

| `status` | Show |
|---|---|
| `pending` | "Queued…" (spinner) |
| `processing` | "Designing your poster… (1–2 minutes)" with elapsed time |
| `done` | The image, with Download, Share and "Make another" buttons |
| `failed` | `error` text in plain words, and a "Try again" button (a new paid request: only on click) |

The poster record (APIP backend, built from Media Gen's answer):

```ts
// src/features/posters/types.ts
export type PosterStatus = 'pending' | 'processing' | 'done' | 'failed';

export interface PosterRecord {
  id: string;
  status: PosterStatus;
  purpose: Purpose;
  prompt: string;
  /** APIP's copy of the finished image (do not use Media Gen's signed link: it expires after 1 hour). */
  imageUrl: string | null;
  error: string | null;
  template: { id: string; name: string; category: string | null; imageUrl: string | null } | null;
  createdAt: string;
  finishedAt: string | null;
}
```

---

## 5. Client code

```ts
// src/features/posters/posterApi.ts
import type { PosterRecord, PosterStatus } from './types';
import type { Purpose } from './buildPrompt';

const BASE = '/api/posters'; // APIP backend; change here if its paths differ

export interface CreatePosterForm {
  purpose: Purpose;
  prompt: string;
  photo?: File;
  logo?: File;
  leaders?: File[];
  party?: string;
  state?: string;
  language?: string;
  aspectRatio?: string;
  templateId?: string;
  strict?: boolean;
  addLeaders?: boolean;
  leaderIds?: string[];
  leaderCount?: number;
  logoMode?: 'auto' | 'own' | 'template';
  logoId?: string;
}

export class PosterApiError extends Error {
  constructor(readonly status: number, readonly messages: string[]) {
    super(messages.join('\n'));
  }
}

const yesNo = (value?: boolean) => (value === undefined ? undefined : value ? 'yes' : 'no');

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${BASE}${path}`, { credentials: 'include', ...init });
  if (!response.ok) {
    // Error shape: { statusCode, error, message: string | string[] }
    const body = await response.json().catch(() => null);
    const message = body?.message ?? response.statusText;
    throw new PosterApiError(response.status, Array.isArray(message) ? message : [String(message)]);
  }
  return response.json() as Promise<T>;
}

export function createPoster(form: CreatePosterForm): Promise<{ id: string; status: PosterStatus }> {
  const data = new FormData();
  if (form.photo) data.append('character', form.photo);
  if (form.logo && form.logoMode !== 'template') data.append('logo', form.logo);
  if (form.addLeaders) for (const leader of form.leaders ?? []) data.append('leaders', leader);

  const text: Record<string, string | undefined> = {
    purpose: form.purpose,
    prompt: form.prompt,
    party: form.party,
    state: form.state,
    language: form.language,
    aspectRatio: form.aspectRatio,
    templateId: form.templateId,
    strict: yesNo(form.strict),
    addLeaders: yesNo(form.addLeaders),
    leaderIds: form.addLeaders && form.leaderIds?.length ? form.leaderIds.join(',') : undefined,
    leaderCount: form.addLeaders ? form.leaderCount?.toString() : undefined,
    logoMode: form.logoMode,
    logoId: form.logoMode === 'template' || form.logo ? undefined : form.logoId,
  };
  for (const [key, value] of Object.entries(text)) if (value?.trim()) data.append(key, value.trim());

  // Do not set content-type: the browser adds the multipart boundary.
  return call('', { method: 'POST', body: data });
}

export const getPoster = (id: string) => call<PosterRecord>(`/${id}`);

export const listPosters = (purpose: Purpose, take = 20, skip = 0) =>
  call<{ total: number; items: PosterRecord[] }>(`?module=${purpose}&take=${take}&skip=${skip}`);
```

### React hook (example)

```tsx
// src/features/posters/usePosterJob.ts
import { useCallback, useEffect, useRef, useState } from 'react';
import { createPoster, getPoster, PosterApiError, type CreatePosterForm } from './posterApi';
import type { PosterRecord } from './types';

const POLL_MS = 4000;
const GIVE_UP_MS = 6 * 60_000;

export function usePosterJob() {
  const [poster, setPoster] = useState<PosterRecord | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string[] | null>(null);
  const [timedOut, setTimedOut] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>();

  useEffect(() => () => clearTimeout(timer.current), []); // stop polling on unmount

  const follow = useCallback((id: string, started = Date.now()) => {
    const tick = async () => {
      try {
        const record = await getPoster(id);
        setPoster(record);
        if (record.status === 'done' || record.status === 'failed') return;
      } catch {
        // A failed status read is not a failed poster: keep asking.
      }
      if (Date.now() - started > GIVE_UP_MS) return setTimedOut(true);
      timer.current = setTimeout(tick, POLL_MS);
    };
    void tick();
  }, []);

  const submit = useCallback(async (form: CreatePosterForm) => {
    if (submitting) return; // never two paid requests from one click
    setSubmitting(true);
    setError(null);
    setTimedOut(false);
    setPoster(null);
    try {
      const { id } = await createPoster(form);
      follow(id);
    } catch (e) {
      setError(e instanceof PosterApiError ? e.messages : ['Could not start the poster. Try again.']);
    } finally {
      setSubmitting(false);
    }
  }, [submitting, follow]);

  return { poster, submitting, error, timedOut, submit, follow };
}
```

Store the poster id in the URL (`?poster=<id>`) and call `follow(id)` on load, so a refresh does not lose the poster.

---

## 6. Optional: template picker

To let the user choose the design, add a "Choose template" step that calls the search and shows the results as a grid.
Send the chosen `id` as `templateId`; with no choice, the best match is used automatically.

```ts
// POST /api/posters/templates/search  (JSON)
{
  "prompt": "<the built prompt>",
  "category": "Birthday",          // News | Festive | Birthday | Death Anniversary; leave out for custom/auto
  "party": "BJP", "state": "Maharashtra", "language": "marathi", "aspectRatio": "4:5",
  "addLeaders": true,
  "person": true,                  // true when a photo is attached, false when not
  "limit": 12
}
// → { total, results: [{ id, score, sourceName, category, occasion, party, state, aspectRatio, imageUrl, fit }] }
```

| `purpose` | `category` to send |
|---|---|
| `news` | `News` |
| `festive` | `Festive` |
| `birthday` | `Birthday` |
| `death_anniversary` | `Death Anniversary` |
| `custom`, `auto` | leave out |

Show a small badge when `category` is `Generic` or differs from the module ("Adapted design"): such a template keeps
its layout and style, and its imagery is redone for the occasion. Template `imageUrl` links expire after 1 hour, so
search again rather than caching them.

---

## 7. Form behaviour and checks (before sending)

| Check | Message |
|---|---|
| Prompt under 3 characters (after building) | "Add a few words about the poster" |
| Birthday or Death Anniversary without a name | "Enter the name exactly as it should be printed" |
| News without a headline | "Enter the headline" |
| Photo not PNG/JPEG/WebP or over 10 MB | "Use a PNG, JPEG or WebP photo under 10 MB" |
| Logo or leader not PNG | "Logos and leader photos must be PNG" |
| More than 4 leaders (catalog + uploads) | "At most 4 leaders" |
| Leaders chosen but "Add leaders" is off | Hide the leader pickers when the toggle is off, and clear them |
| Both a logo file and a catalog logo | Picking one clears the other |
| `logoMode=own` with no logo, no catalog logo and no party | "Choose a logo or a party" |

UI rules:
- When no photo is attached, say under the photo field: "No photo: the poster is made without a person."
- For Death Anniversary, keep the form plain (no emoji or "celebration" wording in labels and previews).
- Show the cost hint "Each poster is a paid generation" next to the Generate button.

---

## 8. Errors from the API

The error body is always `{ statusCode, error, message, path, timestamp }`; `message` is a string or an array.

| Status | What it means | What the UI does |
|---|---|---|
| `400` | The form is wrong (message says what) | Show the messages next to the form; let the user fix and resend |
| `401` / `403` | Not signed in / not allowed (APIP backend) | Send to sign-in / show "No access" |
| `404` | Unknown poster id | "This poster was not found" |
| `429` | Too many requests (100 a minute) | "Too many requests: wait a minute" |
| `502` / `503` / network error | Media Gen asleep or down | "The poster service is waking up. Try again in a minute." Do **not** retry the POST automatically |

A `failed` poster (status, not HTTP error) carries `error`, e.g. "No template matches this request" (suggest turning
off "Only same category and party" or choosing a template).

---

## 9. Done when

- [ ] All six modules send their `purpose` and build their prompt with `buildPrompt`.
- [ ] Each form works with and without a photo.
- [ ] One click makes exactly one request; the button is disabled while sending.
- [ ] Polling every 4 s, stops on `done`/`failed`, on leaving the page, and after 6 minutes.
- [ ] A refresh with `?poster=<id>` resumes the poster.
- [ ] The finished image comes from APIP's `imageUrl`, not from a Media Gen signed link.
- [ ] Every error in section 8 shows a clear message.
- [ ] No Media Gen URL is called from the browser in production builds.
- [ ] Tests mock `fetch`: no test creates a real (paid) poster.

## Template fit check and fallback (backend behaviour)

You don't need to do anything for this. It explains results you may see.

- After the search, Media Gen asks a model whether the top templates really match the request. If none does, festive,
  birthday, death anniversary and news posters are made from one of 5 ready designs per type instead.
- The status response has `mode`: `"template"` or `"fallback"`. In fallback mode `template` is `null` and
  `fallbackPrompt.name` names the design. Show "Made from a ready design" under the poster when you want to.
- A fallback poster is quicker and cheaper than a template one (no draft and no checks): about 50 s and $0.05 in
  the first test, against about 2 minutes and $0.10.
