---
name: podcast-mentions
description: Turn a podcast episode into a reviewable mention seed file, then import it into Linestry as draft mentions. Finds the newest episode on the show's YouTube channel, fetches its timestamped transcript, and creates the episode row when it is missing. Use when asked to index an episode, do the new FNRad episode, turn a transcript into mentions, pull the mentions out of an episode, or when a transcript or YouTube link is dropped in alongside a show and episode number.
---

# Podcast mentions: transcript to draft mentions

A mention is an editor-curated pointer from an episode to a subject entity (a
person, place, brand, board or event) with an optional timestamp and a short
transcript excerpt. It surfaces on the episode page, on the mentioned entity's
timeline, and on the public episode page once published.

This skill covers the capture half: episode and transcript in, reviewable seed
file out, then an idempotent import that lands **drafts**. It never publishes
anything. The only database writes are creating a missing episode (private) and
the draft import, each on its own script.

## Step 0: find the episode, get the transcript, make sure the episode exists

All three steps run through `scripts/podcast-episode.mjs` (local checkout only:
it reads `.env.local`). The show is `--show fnrad` by default; other shows go in
the `SHOWS` map at the top of the script (show org id + YouTube channel id).

1. **Which episode.** If the user gave a YouTube link, use it. If they said
   "the new episode" or gave nothing, list the channel:

   ```bash
   node scripts/podcast-episode.mjs latest
   ```

   It reads YouTube's public RSS feed (no key), groups the channel's double
   uploads (every FNRad episode goes up twice: a 16:9 video, which is the one
   the catalog links, and a 4:3 copy) and marks each episode `in catalog` or
   `NOT IN CATALOG`. Take the newest `NOT IN CATALOG` one unless the user named
   another, and use the URL it prints (the 16:9 copy). Mention any other
   episode that is missing from the catalog, so a skipped week gets noticed.

2. **The transcript.** If the user attached or pasted one, use it. Otherwise:

   ```bash
   node scripts/podcast-episode.mjs transcript <youtube url>
   ```

   This calls the ScriptHaul API (`SCRIPTHAUL_API_KEY` in `.env.local`, free
   tier 100 transcripts a month) and writes
   `podcast-seeds/<date> - <title>.txt` as `[mm:ss] text` lines, the same shape
   the scripthaul.com web tool produces. If the key is missing, say so and ask
   the user to add one from api.scripthaul.com, or to drop in a transcript from
   scripthaul.com by hand. Do not scrape captions from YouTube directly
   (yt-dlp caption downloads get rate limited and are not a supported path).

   A transcript the user drops into `~/Downloads` may be unreadable (macOS
   blocks this app from that folder). Ask them to move it into
   `podcast-seeds/`.

3. **The episode row.**

   ```bash
   node scripts/podcast-episode.mjs create <youtube url>            # dry run
   node scripts/podcast-episode.mjs create <youtube url> --apply --actor <profiles.id>
   ```

   Mirrors `POST /api/admin/show-episode`: name from the video title, date
   from the upload date, `episode_number` and `episode_label` from the SxxEyy
   in the title (S12E12 -> 1212, "S12E12"), media URL, community junction.
   It is idempotent (same show + episode number, or the same video, is left
   alone) and the episode is created **private**: making it public stays a
   manual action on the episode page. Creating the episode for the episode the
   user asked to index needs no extra confirmation; creating any other
   (a backfill of a missed week) does. The actor is the user's profile id
   (`MENTIONS_IMPORT_ACTOR_ID`, or pass `--actor`).

If you are not in a checkout, fall back to asking for the transcript, the
episode and the media URL, and point at the in-app authoring flow (Brands -> the
show -> Add episode) for a missing episode.

## Step 1: find the stories, not the names

**Look for stories, not name-drops.** A mention earns its place only when it
sits inside something worth reading or listening to: something happened,
someone was there, a connection got made. A name spoken in passing is not a
mention, no matter how notable the person.

The test: read the excerpt on its own, with no other context. Does it tell you
something about who was there, what they did, or how they were connected? If
not, it does not belong in the seed.

- "I talked to Chip" is a name-drop. Discard it.
- "I went to Chip and said I want to make the West Beach Classic better" is a
  story. Keep it.

A good episode yields roughly 15 to 40 stories. If you are producing eighty,
you are indexing names instead of finding stories.

### Stories have a cast

One passage often establishes several entities at once: a road trip names the
people in the van, the mountain they drove to, and the contest they drove for.
That is **one story with several subjects**, not several unrelated mentions.

Capture each story with:

- `timestamp`: the time marker where the story starts, as `mm:ss` or `h:mm:ss`.
- `title`: name the story in the plainest words that fit it, like a caption.
  Stay as close to the actual story as you can. No colon stacking a second
  clause on the end, no listing the cast, no editorializing, no cleverness.
  "The first snowboard in the family", not "The first snowboard in the family:
  a Chuck Barfoot from Achenbach's shop". This is for the person reviewing the
  seed, not for the database.
- `excerpt`: the story itself, two to six sentences, close to verbatim. Light
  cleanup of transcription noise is fine (stutters, repeated words, mangled
  proper nouns, filler) as long as you never add a fact, a name, or a claim
  that is not in the transcript. This is what a reader sees on the subject's
  timeline, so it has to read well on its own.
- `subjects`: every entity the story establishes, each with a `subject_name`, a
  `subject_type` (`person`, `place`, `org`, `board`, `event`), and optional
  `ghost` fields. A shop or a brand is `org`; a resort, a zone, a city or a
  venue is `place`.

The importer expands a story into one mention per subject, all sharing the
moment and the excerpt, so the whole story lands on every participant's
timeline rather than the fragment that happens to name them.

`subject_name` is the surface name as spoken, cleaned up to the form a catalog
entry would use. "Achenbach" alone becomes "Ken Achenbach" only if the
transcript establishes it elsewhere.

Hard rules:

- **Never invent a timestamp, a fact, or a name.** Everything must be grounded
  in the transcript as given. If someone is only ever called "Dad", write "Dad"
  and raise it at review rather than guessing who that is.
- **One story per moment.** The same person appearing in four stories across an
  episode is four rows, one per story. That is what makes an episode navigable,
  and it is why the dedupe index keys on the timestamp.
- Do not pad a thin moment into a story to get more coverage. Fewer, better.
- No em dashes in anything you write.

### Scope: snowboarding history, by default

These episodes range far beyond snowboarding. Import only what belongs to
snowboarding history: riders, shops, brands, resorts, terrain parks, contests,
associations, boards, and the people and places behind them.

Everything else is **trimmed, not dropped**. A trimmed candidate stays in the
seed with `"resolution": "skip"` plus two fields recording why:

- `activity`: the world it belongs to (`skateboarding`, `surfing`, `music`,
  `business`, `general`, and so on). Use `general` for biographical or
  incidental references that belong to no activity.
- `skip_reason`: one short line, so the call is legible later.

This matters because the seed is the permanent record of the transcript pass.
An episode should never need re-transcribing to pull its skate history out
later: when another activity or community goes live, its mentions are already
captured, timestamped and excerpted, waiting in the seed. Deleting a candidate
throws that away. Never delete one.

Things that are usually out of scope for snowboarding: skateparks, skate
contests and skate organizations; general-interest people and companies named
in passing; hometowns and biographical detail with no riding attached.

Things that stay in scope even though they look adjacent: a skate shop that
also sold snowboards, an indoor park that sponsored a mountain's terrain park,
a person who crossed over. If a mention is load-bearing for the snowboarding
story, keep it.

## Step 2: write the seed

Write `podcast-seeds/<show-slug>-ep<N>.json` as a `stories` array, in the format documented in
`podcast-seeds/README.md`, with `EXAMPLE.json` beside it as the reference. Set
every row's `resolution` to `new_ghost` and `subject_id` to null for now: the
next step fills them in.

Real seed files are gitignored. Do not commit one.

### Two ways to finish

Steps 3 to 5 resolve, review and import. They need a live catalog connection and
the service-role key, so they only run in a checkout with `.env.local`.

**If you are not in one** (claude.ai, Claude Code on the web, a phone), stop
after this step. Hand the reviewer the seed JSON and tell them to paste it into
`/admin/podcast/import` in the app. That page does steps 3 to 5 in the browser
under their normal editor login: it resolves against the catalog, renders the
same review surface, holds near misses open until they are decided, and imports
drafts. Never ask for a service-role key to work around this.

**If you are in a checkout**, the local path below is faster. It is the same
logic: `src/lib/mention-import.ts` and the script are mirrors of each other.

## Step 3: resolve against the catalog

```bash
node scripts/import-mentions.mjs podcast-seeds/<file>.json --resolve-only
```

This writes resolutions back into the seed and touches no database rows. Each
row comes back as:

- `matched_existing` with a `subject_id`: the name matched exactly one catalog
  entity.
- `new_ghost`: no match. The importer will create an unclaimed entity on apply.
- `ambiguous` with a `candidates` list: the name matched more than one exactly.
  It is never auto-picked.
- `review` with a `candidates` list: nothing matched exactly, but something in
  the catalog is close enough that creating a node would probably mint a
  duplicate ("Mount Baker" against an existing "Mt. Baker Ski Area"). The
  importer refuses these until someone sets `subject_id`, or adds
  `"confirm_new": true` to say it really is a different entity.

## Step 4: build the review page and hand it over

```bash
node .claude/skills/podcast-mentions/scripts/build-review.mjs podcast-seeds/<file>.json
```

This writes `<seed>-review.html` beside the seed: every story in episode order
with its cast, a timecode on each that opens the video at that second, filters,
and a checkbox per story with a "Copy trim list" button. Publish it as an
artifact and give the reviewer the link. **Do this instead of pasting a table
into chat.** A seed file is JSON and a chat table is a wall of rows; neither is
something a person can work through against the audio.

The reviewer ticks the stories to trim and pastes the list back. Apply those by
setting `"resolution": "skip"` on each named story, then rebuild the page.

Alongside the link, call out explicitly:

- every `ambiguous` and `review` row, with its candidates, because import
  refuses them until a `subject_id` is set by hand or `confirm_new` is added.
  A `review` row is the one most likely to become a duplicate catalog node, so
  never wave it through;
- every `new_ghost` of type `board` or `event`, because those need extra `ghost`
  fields before they can be created (`brand` + `model` + `model_year` for a
  board, `start_date` for an event) and are otherwise refused;
- every name you had to infer from context rather than read in the transcript,
  because a wrong inference mints a wrong catalog node;
- the count of new entities the import would create, since each one is a
  permanent catalog node;
- what you trimmed and under which `activity`, so the scope call is visible;
- anything you were unsure about typing.

Apply the review edits to the seed: fix names, set `"resolution": "skip"` with
an `activity` and `skip_reason` on rows to trim, pick `subject_id` on ambiguous
rows, add `ghost` fields.

Then dry-run to confirm the plan:

```bash
node scripts/import-mentions.mjs podcast-seeds/<file>.json
```

## Step 5: import, on an explicit go-ahead

```bash
node scripts/import-mentions.mjs podcast-seeds/<file>.json --apply
```

This creates the ghosts and inserts the mentions as **drafts**. Drafts are
editor-only: they do not reach the public episode page or anyone's public
timeline. Re-running is a no-op.

Report the summary counts and finish by saying the mentions are drafts and that
publishing them is a manual action on the episode page. Do not offer to publish
them: this workflow deliberately stops at draft.

## What this skill does not do

- It does not write to the database except through
  `scripts/podcast-episode.mjs create --apply` (a private episode row) and
  `scripts/import-mentions.mjs --apply` (draft mentions), each only when asked
  or as described above.
- It does not publish mentions or make episodes public.
- It does not create shows.
