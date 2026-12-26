# Task W1 report: what the page needs from the API

Status: DONE_WITH_CONCERNS. Branch `worktree-agent-af60d9fde7cdbcfc8`, 22 commits from `34bc559` to `9a5fcf6`, on `feat/v1` at 5669eeb. The three branches that come later aren't merged.

The page can be built from `docs/page-api.md` now. Two people work on a post with nothing but that contract on a real Switchboard: `pnpm test:page`, client in `scripts/page-example/page.ts`.

## Concerns, most important first

1. **Test runs of mine have contacted openrouter.ai.** Three runs of the room's first tests went out before I noticed, for the public lists of models, as far as I can tell: no key, and nothing of ours in the request. The cause was a fault in my code, not only in the test: a page of a publication without any AI key made the Switchboard ask for the models. Fixed, with a test. Then I blocked all connections to the outside, and every test run since had that block; the runs on a real Switchboard have the project's own.
2. **The room is as true as what tells it of changes.** It reads a document again only after `write` or `apply` has said so. Whoever changes a post, a publication or a group in another way has to call `beforeChange` and `afterChange`. `docs/development.md` says so, and the random run finds what is forgotten if it takes part. The publisher and the blog write through `write` everywhere today: I looked.
3. **Whether the drive is closed counts for 10 seconds** in `mastheadRoom` and `mastheadLookAt`. All other calls look each time. Who may open the drive is asked each time, and who is a member comes from the copy, so a removed member is out at once.
4. **`from` was my name for `older`'s time**, and `mastheadLookAt` has a `driveId` that the brief didn't have: with `postId: null` nobody could tell which publication is meant.
5. **The very first answer for a publication from before this version takes long:** 39 s with 5,000 posts on Postgres, once. After that a restart costs 0.3 s. Nothing is released, so this meets development databases only.
6. **While the AI's state isn't known,** right after a start or a change of the model, and only if OpenRouter takes more than three seconds, `ai.key` is null for a moment.
7. **Not tested:** Connect itself, WorkOS, a real Renown, two Switchboards on one database (not supported).

## What I built

| Point of the brief          | Where                                                                                                                                                                        |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The table, and the contract | `docs/page-api.md`, kept valid by `scripts/page-example/page-docs.test.ts`                                                                                                   |
| 1. `mastheadRoom`           | `subgraphs/masthead-api/room/`: `copy.ts` (the copy), `rooms.ts` (who gets in), `news.ts` (who tells it), `rows.ts` and `history.ts` (table, authors), `around.ts`, `api.ts` |
| 2. `mastheadReplan`         | `replan.ts`, `replans.ts` (the note, and putting back), `lib/planned.ts` (shared with the app)                                                                               |
| 3. `needsKeys`              | `engine/engine.ts`, `engine/results.ts` (`keysProblem`), `engine/connections.ts`                                                                                             |
| 4. The brief                | `seenBrief` of `mastheadSend`, in `door.ts`                                                                                                                                  |
| 5. Who is here              | `mastheadLookAt`, `room/presence.ts`                                                                                                                                         |
| 6. What else was missing    | below                                                                                                                                                                        |
| For the page                | `lib/page-copy.ts` (types, `withAnswer`), `lib/authors.ts`, `lib/ink.ts` and `lib/words.ts` (moved from the app, which still imports them from the old place)                |

**Found on the way (6):**

- `mastheadChannelUse`, and removing or disconnecting a channel, read every post one after the other, the second one every post on the whole Switchboard, strangers' too. Task 5 measured 3.8 s for 120 posts, so 5,000 would take longer than any action may. They ask the room now: 55 ms.
- A trade of two times is two writes, and an answer in between had both posts at the same time. The random run found it. Such changes are one step for every answer now (`together`).
- The AI's state has what is missing for AI apart from what is missing for a key of one's own. `mastheadAi` mixes both in one list.
- If the engine has lost a secret, people got its raw words with the secret's reference. They get ours now.
- Whoever creates a post is the author of its title and brief, and has made its last change. The store in memory said nobody.

## GraphQL

All need sign-in, enforcement (`NOT_READY`) and membership. Who isn't a member gets the same answers as everywhere: `FORBIDDEN`, the same whether there is such a drive or not, or `NOT_A_MEMBER` with a right to open the drive.

| Field                                     | Arguments                             | Who          | Result, and errors of its own                                                      |
| ----------------------------------------- | ------------------------------------- | ------------ | ---------------------------------------------------------------------------------- |
| `mastheadRoom` (query)                    | `driveId!, since, from`               | every member | `{ mark isAll time from me publication around posts gone here }`                   |
| `mastheadLookAt`                          | `driveId!, postId, isWriting, page`   | every member | `true`. `POST_NOT_FOUND` for a post of another publication                         |
| `mastheadReplan`                          | `driveId!, slot` or `settings, seen!` | admins       | `true`. `REFUSED` with `postId`, `INVALID`, and those of saving a slot or settings |
| `mastheadSend`                            | new: `seenBrief`                      | as before    | `CONFLICT` with `brief: true`. `EDIT_BRIEF` without it is `BAD_ACTION`             |
| `mastheadConnect`, `mastheadCheckChannel` | as before                             | as before    | new: `needsKeys`                                                                   |

Only admins see `around.warning`, `videosLost…`, and settings of a channel other than `address` and `longPosts`.

## How the room works

- One copy for each publication, in memory. Each change marks what it has changed, and the next question reads that again, all in one step. If something changes while it reads, it looks once more, so an answer never has a change without those that came before it.
- `mark` names the copy, its version, how far back it goes, and a hash of what surrounds the publication. After a restart the copy is another one, and everybody gets everything once.
- A small table has, for each post, since when it rests and whose words it holds. "It rests" is taken back before each change, so a crash can't hide a post.
- In the middle of a change of their role somebody is in no group. Before anybody is told that they are out, it looks again while nobody changes the publication.

## Measurements

5,000 posts of 6,000 characters, 300 of them unfinished; 20 members. In one process with the reactor, without HTTP. Others used the computer at the same time.

|                                                     | Postgres 16 in Docker                           | PGlite                    |
| --------------------------------------------------- | ----------------------------------------------- | ------------------------- |
| **Asking when nothing has changed**                 | 1.8 ms, 95 % under 3.9 ms, 5 queries, 279 bytes | 3.8 ms, 95 % under 5.8 ms |
| 20 people who ask every 3 s, share of one core      | 6 %                                             | 6 %                       |
| First answer after a restart, 300 posts, 2.2 MB     | 0.26 s                                          | 1.7 s                     |
| Everything for the next person                      | 6 ms                                            | 12 ms                     |
| A change of a post while nobody asks                | 90 ms                                           | 274 ms                    |
| The same while 20 ask                               | 131 ms, 95 % under 172 ms                       | 251 ms, 95 % under 503 ms |
| Their questions meanwhile, each with the news in it | 5 ms, 95 % under 25 ms                          | 6 ms, 95 % under 49 ms    |
| 500 older posts, 7 MB                               | 0.5 s                                           | 4.3 s                     |
| `mastheadChannelUse`                                | 55 ms                                           | 161 ms                    |
| Memory of the process                               | 224 MB                                          | 279 MB                    |
| Once, for a publication from before the table       | 39 s                                            | 317 s                     |

The times are medians. "A change" includes what the door did before this task. The difference with and without people who ask is about as big as that between two runs.

## Tests

**First failing, then passing:**

| What                                        | Red                                                  | Now                                                       |
| ------------------------------------------- | ---------------------------------------------------- | --------------------------------------------------------- |
| `seenBrief`                                 | 2 of 3 failed; a later brief overwrote the other one | `door.test.ts`                                            |
| `needsKeys`                                 | 16 failed                                            | `connections.test.ts`                                     |
| `mastheadReplan`                            | 11 of 11 failed; there was no such field             | `replan.test.ts`, with a stop before and after each write |
| A trade of two times, seen half             | The random run: both posts at one time               | `random-run.test.ts`                                      |
| A room that begins in the middle of a trade | `expected [0, 2] to deeply equal [0, 1]`             | `room.test.ts`                                            |
| `MASTHEAD_TEAM_ONLY`                        | 1 failed                                             | `room.test.ts`                                            |

**Not test first: `mastheadRoom` and `mastheadLookAt`.** I wrote the code, and then its tests. So I broke the code on purpose afterwards, in 28 places over the whole task, one at a time. Seven went unnoticed at first. One of them was superfluous code, now gone. The other six have tests now, and I repeated each: noticed.

**The random run:** six at once change texts, briefs, reviews, roles, members, settings, rules, slots, times, and move a slot with its posts, while three pages only ask for changes. After each round these have to have the same as somebody who asks for everything, the same as the documents say, and the same authors as a reading of the whole history. 80 rounds from two other seeds passed, with 437 changes and 12,053 questions. The suite runs 8.

**The whole suite,** 4 shards at the same time, 2 workers each, with every connection to the outside blocked. It ran at `e35e6b2`; after that only a paragraph of `docs/page-api.md` changed, and its test ran again:

```
shard1  Tests 1426 passed (1426)
shard2  Tests 1524 passed (1524)
shard3  Tests 1974 passed (1974)
shard4  Tests 1249 passed (1249)
lint=0 (the four warnings of before)  tsc=0  format=0  build=0
```

## On a real local Switchboard

`pnpm test:page`: built package, all flags, PGlite, the stand-in for Renown, own ports from 20600 on, with the project's guard against connections to the outside. 10 of 10, last at `9a5fcf6`.

| Step                                                                 | Result                                                                                                                         |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Ada creates a publication and adds Bo and Eli. Sam, a stranger, asks | Each change is in the very next answer. Sam gets the same no for this drive and for one that isn't there, also with Ada's mark |
| Bo and Eli write in one post, Bo on an older text                    | `CONFLICT`, the newer text from the same copy, and whose words are whose                                                       |
| Both change the brief                                                | `CONFLICT` with `brief: true`                                                                                                  |
| Who has it open                                                      | Each sees the other                                                                                                            |
| Bo puts an image in by the routes                                    | Eli sees it, Sam gets 404                                                                                                      |
| Ada approves what she has read, after Bo has changed it              | Refused (`OtherText`). Then the new text, approved. Bo's edit of before would take that back: `CONFLICT`                       |
| Ada moves a slot, while Eli's page asks all the time                 | Eli sees two states, before and after                                                                                          |
| `kill -9` right after a comment was sent                             | The copies stay on the screen. After the start everything comes again, with the same authors and approved version              |
| Bo is removed                                                        | Out with the next question                                                                                                     |
| The log, and the outside                                             | No word of the post. Nobody was asked about AI; the workflow engine's two calls to its own catalogue were stopped              |

`pnpm test:engine` as well, since a failed check says something else now: 25 of 25.

Everything is stopped, and the copies, the database in Docker and my ports are gone.

## Decisions

- **The API reads once for all members, as the Switchboard,** and then checks who asks against the list of members and the reactor's groups. `access.ts` said that no place reads like that to show something; it names this one now.
- **Rests:** a post that is published or archived counts from its last change on, not from when it went out. So `posts` can hold a little more than the interface promises, and never less, and whoever asks for changes and whoever asks for everything get the same.
- **`mastheadReplan` puts back** what a crash has left, and doesn't finish it. The person never got an answer, and new times may have passed by then. The publication is written last, and once it is, all is done.
- **`seenBrief` is the brief itself** and not a hash: nothing to agree on, and it has 20,000 characters at most.
- **`workflowsNearby`** is true wherever the engine runs. Powerhouse lets everybody who is signed in create documents (`canCreate`), and who can sign in nobody can tell. With `MASTHEAD_TEAM_ONLY=true`, and only with exactly that word, it is false: the coordinator's addition. It is in the manifest, and changes nothing else.
- **`outside` and the own site have a socket** (`room/outside.ts`, `room/site.ts`) and are empty until the publisher and the blog fill them.

## Merging

By `git merge-tree` against my last commit. Nothing is merged.

| Branch             | Conflicts                                                                                    | What to do                                                                                                                                                                                                                                      |
| ------------------ | -------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Publisher, 170509b | `writes.ts`                                                                                  | Keep both: `lookAgain(documentId)` after `readable`, inside my `try`                                                                                                                                                                            |
|                    | `posts.ts`                                                                                   | Keep both: `lookAgain(postId)` beside `hasPost(drive.id, postId)`                                                                                                                                                                               |
|                    | `index.ts`, `schema.ts`, `enforcement.test.ts`, `powerhouse.manifest.json`                   | Keep both                                                                                                                                                                                                                                       |
|                    | None, but needed                                                                             | `setOutsideImages` with what `imagesOf` in `image-api.ts` gives (`address` is `url`, `reason` is `why`), and `afterChange(postId)` wherever the copier changes the state of an image. Finishing a broken trade in `swaps.ts` goes in `together` |
| Blog, 74cfb6f      | `writes.ts`, `posts.ts`, `index.ts`, `schema.ts`, `powerhouse.manifest.json`                 | As above                                                                                                                                                                                                                                        |
|                    | `settings.ts`                                                                                | `savingSettings` has the check of the address now. `requireUnused` and `names.leave` go in there, `takeOver` into `SettingsArgs`, `MastheadSettingsInput` and `mastheadUpdateSettings`. Then `mastheadReplan` has it, too                       |
|                    | None, but needed                                                                             | `setSiteAddress` with the address from `sites.of`, and `blogUrl` with `blogBaseOf` in `around.ts` in place of the address that it builds itself                                                                                                 |
|                    | `factory.ts`, `status.ts`                                                                    | Its own with `feat/v1`, not mine                                                                                                                                                                                                                |
| Security, 1042486  | `access.ts`, `writes.ts`, `testing-reactor.ts`, `development.md`, `powerhouse.manifest.json` | Keep both                                                                                                                                                                                                                                       |
|                    | `engine/connections.ts` and its test                                                         | Mine has no search for posts any more (`isPosting`)                                                                                                                                                                                             |
|                    | None, but to look at                                                                         | The room reads posts with `getMany`, by id only, and the publication and its groups through `findPublication` and `peopleIn`, so it gets their fixes. `postIdsIn` in `rows.ts` goes by what hangs under the drive, as `postsOf` does            |

In `docs/page-api.md`, examples marked `graphql later` have to become `graphql` once their fields are there. A test fails until then.

**Two differences between the coordinator's additions and the blog's branch at 74cfb6f:** creating a publication doesn't answer `SLUG_USED_BEFORE` there, since the API chooses an address that nobody had. And `lastCall` of `mastheadSite` is for editors and admins, not for all members. The contract says what the branch does. `mastheadFeatures` doesn't name the missing public address yet, so the contract names no field.
