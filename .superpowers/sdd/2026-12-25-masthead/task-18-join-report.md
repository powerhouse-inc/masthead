# Joining the Composer and all screens

Status: DONE_WITH_CONCERNS. Four merges, both re-reviews of the Composer, and the whole list.

Branch `worktree-agent-a7c29279016e4b525`, on builder A's 1bd128b. All screens are on it. Paths are in `editors/masthead/` unless they say otherwise. Nothing is pushed.

## Concerns, most important first

1. **The wiring has a contract that isn't built yet on the server for one point:** copies of images from other servers (`PostDoc.outside`, `Ready.loadCopy`). I chose the names. See "What the real newsroom has to keep".
2. **Reading before approving holds on the Desk and the Board now, too.** A long first draft takes scrolling or presses there as well: 30 paragraphs are 11 presses at 1440 × 900 and 19 at 390 × 844 in the Composer.
3. **After a colleague's change, a reviewer has to do two things:** press "Seen", and see the new words. The two rules come from the two halves, and I left both. They could become one.
4. **Who can't see and has a short post** gets Approve at once, since all of it is on the screen. The button is described by what is new, and "Read …" and each row of the list read the words out. Whether they do that isn't enforced. I couldn't try a screen reader.
5. **A year is named wherever a day is in another calendar year.** That is one rule for all screens. The Board had its own, so in January its cards say "Tue 22 Dec 2026".
6. Above 300 lines: `lib/actions.ts` (456), `memory-newsroom.ts` (446), `texts.ts` (444), `open-drafts.ts` (361), `what-is-new.ts` (359), `memory-actions.ts` (359), `draft.ts` and `saver.ts` (about 340), and a few that were before. `Composer.tsx` has 295.
7. Not checked: Connect itself (signing out, the theme), Firefox, Safari, a real phone with its keyboard, screen readers.

## The merges

| Merge                              | Conflicts        | How I decided                                                                                                                                                                     |
| ---------------------------------- | ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Builder B, 01e0f64                 | `ReviewPart.tsx` | Both. `NotPart` stands in B's frame                                                                                                                                               |
| `feat/v1`, fce670a                 | 9 files          | `withdraw` had A's number of reviews and the Board's status: now one `SeenStep`. `AskForm` and `ReviewHere` have both sets of props. `clockAfter` uses the Calendar's `clockName` |
| New post, 2b46407                  | 6 files          | The store in memory keeps A's desks and gets `as`, `origins` and lost answers for each desk. `slotOf` has the Calendar's body                                                     |
| Integrations and Settings, 8e8bbd2 | 8 files          | One pretended server for channels and AI, a desk for each person. `stand-ins.tsx` is gone                                                                                         |

**`App.tsx`:** the drafts are outside, by person, and stay while nobody is signed in. Below them everything is made anew for another person, toasts included, so nothing is lost and nothing is shown to the wrong one. New post's own way to drop toasts went for that.

**Found by looking, not by types or tests:** New post's `.mh-new` made every new word in the Composer a block of its own. Classes with two meanings have one now (`mh-tile`, `mh-pick`, `mh-choice`, `mh-meter`, `mh-more`, `mh-new`), and `ui/styles.test.ts` fails for such names between screens.

## Review of half B (`task-18a-rereview-1b.md`)

| Point                | Now                                                                                                                                                                                                                                        | Test                                                                                      |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------- |
| Critical 1           | "the text, 1 new word, 51 taken out" beside Approve at every width and on the button. Below the text, a reviewer sees all removed words in full, and has to. The list opens them in full. On the Desk and the Board they stand in the text | `what-is-new`, `reading`; `taken-out.mjs` at three widths                                 |
| Important 1          | It scrolls to the first line that hasn't been seen, clear of the bars as they are (`ui/in-sight.ts`)                                                                                                                                       | `read-long.mjs`: 1440 × 900 and × 800, 1024 × 768, 390 × 844, 667 × 375, once by keyboard |
| Important 2          | Removed words and the file's id are in the keys                                                                                                                                                                                            | `reading.test.ts`                                                                         |
| Minor 1              | Undo changes the two places only. Words that somebody has written since stay                                                                                                                                                               | `placement.test.ts`                                                                       |
| Minor 2, 3, 5        | A second place is named; boxes are cut to their frame, and in low windows the bars scroll away; "It gets a text of its own."                                                                                                               | `what-is-new`, `placement`; browser                                                       |
| Minor 4              | File kind, description, "No image here" and long posts on X are compared. I put the reviewer's three faults in, one at a time: all noticed                                                                                                 | `as-sent.test.tsx`                                                                        |
| Look 1 to 4          | One row for the review's bar on a phone on its side; "changed" on such tabs; the row begins at the left at 1024 px; removed words in full                                                                                                  | browser                                                                                   |
| From the coordinator | "Read …" puts the focus on what is new and reads it out. Enter leads on from there, and in the end to the sentence beside Approve, not to the button                                                                                       | `reading.test.ts`, `read-long.mjs`                                                        |

`ReadFirst` is part of `Approve` and `Judge` in `Verdict.tsx`. Approve is disabled for any unread news, also in the moment before the list of new things has caught up with a colleague's change.

## Review of half A (`task-18a-rereview-1a.md`)

| Point                                       | Now                                                                                                                                                                                                                        | Test                                                             |
| ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| Critical 1                                  | The Desk and the sign-out dialog say that a full device keeps nothing, and "Sign out and lose it". Notes and half-written requests say it at their field                                                                   | `open-drafts.test.ts`, `joined.mjs`                              |
| `uploads.ts`                                | A description never overwrites a colleague's                                                                                                                                                                               | `media.test.ts`; fails with the old line                         |
| Important 1                                 | Undo of "Took X out" asks if an approval has come in, and leaves a place that somebody has added again. The text stays in sight either way                                                                                 | `joined.mjs` for the second                                      |
| Important 2                                 | A rewrite whose form is gone stands above the text, with Copy                                                                                                                                                              | `points.mjs`                                                     |
| Important 3                                 | Held or unsaved words of one's own don't stop taking a place or file out, and stay in sight                                                                                                                                | `draft.test.ts`                                                  |
| Minor 1 to 6                                | The question stays; toasts stand above the state line; "Make it the cover" says if it failed; a refused note always comes back; notes for a post that is gone are shown; the right sentence for words that are "too close" | `draft`, `media`, `small`, `open-drafts`; toasts in `points.mjs` |
| "Outside" 2, 3, and a paragraph saved twice | News of a place that went meanwhile; saved after about 4 seconds while a word is composed; what was sent counts as arrived if putting it in changes nothing                                                                | `draft.test.ts`                                                  |

## The list

1. **One rule for approving** (`lib/verdicts.ts`): the Composer, the Desk and the Board share `whyNotMine`, `mayAsk` and `whyNotReady`. Whoever reviews can ask for changes at any time, without having read all of it. The form stays when the post moves on, and offers to keep the words as a comment. `ui/use-seen.ts` brings the reading rule to the Desk and the Board. **New:** what couldn't go out can't be approved, as `door.ts` has it, and the reason stands there.
2. **Newsletters** (`lib/audience.ts`, `ui/Sure.tsx`): one question on every way that sends an email without anybody else: approving in the Composer, on the Desk and in the Board's panel, a drop in the Calendar or on "Out", a slot from the Desk.
3. **"Add a place"** is New post's choice, with what isn't ready. `addable` is gone. All delays come from one list.
4. **On a device:** one keeper for texts, notes, requests, rewrites and what is begun on New post, which now outlives its tab. Signing out asks about all of it. `lib/kept.ts` and `use-kept-note.ts` are gone. Blocked storage no longer leaves the page blank through the later screens.
5. **Doubles:** done as listed.
6. **Undos in `use-places.ts`:** see above. "Trade places" in the Composer names the times that were seen now, as in the Calendar.
7. **Small points:** all done. The Board's old position comes back only if the post was opened from the Board (`opener` in `lib/use-place.tsx`). `afterConflict` compares words.
8. **`Composer.tsx`:** `TextColumn.tsx` and `use-ways.ts` are out of it.

New post's four points are done; `createOnce` failed its test first. The double click is in `joined.mjs`, the other two are in `points.mjs`.

## What the real newsroom has to keep

`lib/newsroom.ts` and `lib/actions.ts` have every promise. New or changed:

- `setDestinations` names `seenPlaces`, `withdraw` and `resubmit` the revision and reviews that were on the screen, and the decisions about a delivery its `at`. `status` in `SeenStep` is a check of the page's own; the server has none.
- Codes `LINK`, `LINK_UNSURE` (then `hasOpened`), `LINK_NEEDED`, `ONLY_SKIP`, `PUBLISHING_OFF`, each with its answer on the page.
- `addMedia` is called again with the same `File` after a `CONFLICT`, and must not upload it again.
- `outside` on a post: each outside image `COPYING`, `COPIED` or `FAILED` with a reason. It can change without a new `revision`. `loadCopy(postId, url)` gives the copy. `approve` is refused until all are there.

The store in memory does all of this. `docs/development.md` says how to bring it about on the dev page.

## Checks

- The whole suite in 4 shards with 2 workers each: 253 files, 6,096 tests, all pass (1,415 + 1,515 + 1,934 + 1,232).
- `pnpm tsc`, `pnpm format:check` and `pnpm build` pass. Lint has four warnings, all in `subgraphs/`, which I didn't touch.
- **A's random check** found a fault of mine that the suite's 60 seeds had missed: taking a place out in a clash took the colleague's version along. Fixed, with a test. Then 1,500 and 4,000 other seeds passed. The suite runs 200 now.
- **The guard** (`same-rules.test.ts`) covers the Composer, too: whose turn it is, a no, what stands in the way, the question before an email, another main place and its way back. It passes with 700 newsrooms as well.
- **Browser**, on built snapshots: the scripts of the four builders and mine all pass, some 460 checks. All screens at 12 widths from 320 to 1920 px in both themes: nothing too wide, no console errors, contrast at least 4.5:1 but for the known mistake about the delays on the line.
- `whole-way.mjs` is the way that the brief asks for, with Noor and Dario side by side: idea, slot, writing together, request for changes, approval, Calendar and Board, going out, a refused place, its repair. On the Board, I only picked the idea up and put it back in this one; moves are in the Board's scripts.
- **Typing** in 10,900 characters, production build, load 5: median 11 ms, 95% 18 ms, as before.

**Test first?** For the names of what is new, the reading, `createOnce`, the guard and the year: yes, seen failing. For most of half A's points and the contract I wrote tests and code together, and put the old line back only for the upload.

**Scripts:** several older ones had to learn new words, and to let a colleague act at their own desk: "Continue as" makes the page anew now. `task-18a-checks-b/` is replaced by `task-18-join-checks/`; it is still on B's branch.

Screenshots: `task-18-join-screenshots/`. All screens at three sizes in both themes, `way-*` from the whole way, `j-*` and `taken-*` for single points.
