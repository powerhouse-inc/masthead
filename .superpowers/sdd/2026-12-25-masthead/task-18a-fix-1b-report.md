# Fix round 1, builder B

Status: DONE_WITH_CONCERNS. Branch `worktree-agent-a919d501122ffc033` at `81a064d`, 22 commits on `18fb2e4`. Builder A's branch isn't merged. Paths are in `editors/masthead/` unless they start with `lib/`, `pieces/` or `integrations/`.

Every point of review B that falls to this half is fixed, except two that wait for somebody else:

- **"Add a place"** still uses `addable`. I wasn't told that New post is merged.
- **M6, second half:** once an article is sealed, the preview still doesn't use Masthead's own copy of an image. The app has no way to ask for that copy (`Newsroom` only has `loadMedia`). Until then, images from other servers load on request there, too.

## Two requests reached a real platform

While I built the pretended platforms, two of my test runs sent a video upload to Bluesky's real video service. That piece has a fixed `https` address, and I hadn't redirected it. Each request had a made-up token, a made-up account and a few dummy bytes, and nothing of the project. Bluesky answered "invalid token", and nothing was posted.

Now `sendTo` in `pieces/shared/platforms-testing.ts` redirects every `https` request, and `platforms.test.ts` fails if a piece connects to anything but `127.0.0.1`.

## What whoever joins the halves has to know

**In builder A's files, two things are left to do.** I didn't touch those files.

1. **`Verdict.tsx`, `Judge`:** as long as something new hasn't been on the screen, `ReadFirst.tsx` stands in its place, in `ReviewPart` and in `NextStep`. `ReadFirst` repeats the sentence and the "Ask for changes" form of `Judge`. It would be tidier as a part of `Judge`. **The rule to keep:** nobody gets the Approve button while `useToRead(reading)` isn't null.
2. **`Verdict.tsx`, `Submit`:** `Obstacle.channelId` is no longer always a channel. It is a goal, such as `x`, `x#media` or `#slug` (`goal.ts`), and `onGo` takes it. `Submit` works unchanged, but the name should become `goal` in `step.ts` and `Verdict.tsx`.

**What my half relies on in A's files.** If A changed one of these, reading breaks without a type error:

- `InkField` draws one `div` per line in `.mh-mirror`, with `.mh-new` and `.mh-cut` on the marks. `on-screen.ts` finds new words by that.
- `MediaShown` has the image as `.mh-media`, and its description is an `InkField`.
- `Composer.tsx` wraps the parts in `data-read`, with `data-channel` and `data-field`. These have to survive the merge. `Details.tsx` and `TextParts.tsx` have some as well.

**Where the halves meet:**

- `Composer.tsx` (415 lines, over the limit of about 300) will conflict: `onFiles`, `goTo`, the wrappers and `useReading` are mine.
- `ReviewPartProps` has a new required `reading`.
- If A keeps a line in view on top or at the bottom, look at `ReviewBar` (sticky, 12 px from the lower edge) and at `UNDER_THE_BARS` in `NextStep.tsx`, which has the height of today's bars. Words below such a line rightly don't count as read.
- `useAdvice` finds no problems any more once a post is on its way, out or archived.
- `use-reading.ts` keeps in memory what each person has read, with the lines themselves, until a reload. Signing out doesn't clear it (`allMarks`). It is kept per person and shown to nobody.
- `random-newsroom.ts` draws more delays, so its seeds give other newsrooms than on A's branch.

**For the real API and the publisher:**

- The previews are true only if the publisher builds what a piece gets with `publishInput` (`lib/publish-input.ts`). It fills `{link}` before the Markdown is rendered.
- `publishNow` has to decide by `whyNotNowIn` (`lib/now.ts`), as the store in memory does.
- The preview reads WordPress's `firstPublishedLine` (`false` or `no`) from the channel's settings, as `x` does with `longPosts`. Nothing puts it there yet.

## Points

"Saw" is what I checked in headless Chromium, with the scripts in `task-18a-checks-b/`.

### Critical

**C1, approving words that were never shown.**

- `lib/what-is-new.ts` names every new part with its tab, and what was taken out, from `coverageOf`. The review lists them, new tabs are blue with their count ("12 new"), and arrows step through all of them.
- The button leads to what hasn't been on the screen: "Read Mastodon, 12 new words". A line counts once all of it has been in view for a quarter of a second, with nothing on top of it. Scrolling past doesn't count.
- "Noor's words" opens the first tab that has some. Below 1281 px a bar keeps button and sentence in view.
- Tests: `what-is-new.test.ts`, `reading.test.ts`, and `same-rules.test.ts`: every word that nobody approved is in a part that the review names.
- Saw: the review's case at all three widths and both themes; a new word 2,000 px down; a paragraph gone at the end; a new place; a text that no tab shows; a first review by keyboard; 14 and 30 quick presses, which don't approve; a colleague's change after everything was read.

**C2, C4 and I5, previews against pieces.**

- The steps of the pieces moved to `lib/sent/`, and the previews are made from them. Mailchimp and Buttondown, DEV, Medium and WordPress, tags, `{link}`, cards and the AI mark are right now.
- Two more untruths are gone: the summary that Medium never gets, and an author's name that no piece sends.
- Kept test `previews/as-sent.test.tsx`: for all 15 modules with a piece, 60 random posts go through the real piece to a pretended platform and into the preview, and both have to say the same. I ran it once with 1,500 posts each. Of six faults that I put in, five failed the comparison. The sixth made the file fail to load, so it shows nothing.
- **The pieces send the same as before:** 2,250 random posts, recorded at `18fb2e4` and at `81a064d`, are identical but for the expiry time in one token.
- Each built bundle loads from an empty folder and imports nothing from outside. The browser build has no `node:` import, and `imports.test.ts` watches the source for it.

**C3, the wrong day.** `routeOf` names the day as soon as it isn't that of the main post. The band and the Desk had the same fault and are fixed as well. Tests: `route.test.ts`, `live.test.ts`, `same-rules.test.ts` with days worked out by the browser.

### Important

| Point | Now                                                                                                               | Test                                                 | Saw             |
| ----- | ----------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- | --------------- |
| I1    | A chosen slot stays chosen on the way to the button                                                               | browser only                                         | by keyboard     |
| I2    | "Now" is disabled by the check that decides afterwards: "LinkedIn isn't connected."                               | `now.test.ts`, every sample post under five settings | yes             |
| I3    | Summary, tags and address get the keyboard on the first tab. The place's own tab shows the note, with a way there | `step.test.ts`, `goal.test.ts`                       | 1440 and 390 px |

### Minor, look and wishes

| Point          | Now                                                                                                                | Test                               |
| -------------- | ------------------------------------------------------------------------------------------------------------------ | ---------------------------------- |
| M1             | Each problem is said once                                                                                          | `placement.test.ts` (`grouped`)    |
| M2, my part    | Nobody is told to remove a place from a post that is out                                                           | browser                            |
| M3             | Off the blog, only the blog's link goes                                                                            | `page-address.test.ts`             |
| M4             | A taken time names the other post, a passed slot is let go, and other years are named                              | `planning.test.ts`, `time.test.ts` |
| M5, first line | Every unsuitable file is named                                                                                     | `media.test.ts`                    |
| M6             | "Load image from example.com". Not one request before the press, one after it                                      | `images.test.ts`                   |
| M7             | Names, `www.`, full stops and spaces as on each platform. "Show more" on X. A note says whom X and Mastodon notify | `lib/sent/sent.test.ts`            |
| M8, M9         | The address hint is true for Substack. The phone's views name a panel that exists                                  | browser                            |
| Look 2         | Consequence and button stay in view in the slot menu                                                               | browser                            |
| Look 3, 4, 6   | Underlines and arrows; "Main place ▾"; "Switch X on"                                                               | `after-refusal.test.ts` for 6      |
| Main place     | Changed in one go. Teasers and copies keep their texts, the old main place gets a copy                             | `placement.test.ts`, on the store  |
| Hand-off       | Summary, image and description as well. A copy has the main post's link                                            | `hand-over.test.ts`                |

## Checks on `81a064d`

- `pnpm vitest run --maxWorkers=3 editors lib document-models/post pieces integrations`: 127 files, 3,670 tests, all pass.
- `pnpm tsc`, `format:check` and `build` pass. `pnpm lint` has no error and one warning, in `subgraphs/masthead-api/publications.test.ts`, which I didn't touch.
- Browser: 75 checks of mine and of the earlier builder, all pass. I adapted two of the earlier scripts, as Approve now comes after reading and "Change" is a pill.
- Six widths from 320 to 1440 px, 12 posts, both themes: nothing too wide, no console errors. The eight contrast hits are the script's known mistake about the delays on the line.
- Typing in 10,800 characters, production builds of both versions side by side at a load of 7 to 8: median 11.0 to 11.6 ms, and 10.8 to 11.7 ms before. As a reviewer it is the same.

## Concerns

1. **A fault in the Hashnode piece, not changed:** an address directly followed by `<` arrives as `…&lt;`, and readers may see that. The pieces had to stay as they are.
2. What the previews make of links, names and hashtags on X, Mastodon and Telegram follows their published rules and `twitter-text`. It isn't compared with the platforms. The cards that X, Mastodon and Discord make themselves are still a guess, and the preview says so.
3. **Not everything was test first.** For `what-is-new`, `reading`, `planning`, `whyNotFiles` and most of `lib/sent`, I wrote test and code together. Reading on the screen, `Plan`'s keys and the look are covered by the browser scripts only.
4. A reviewer has to see all of a long first draft before approving it. That is the rule as I understood it, and it means several presses or some scrolling.
5. Chromium only. Not checked: Firefox, Safari, Connect, screen readers, a real phone.

Screenshots: `task-18a-screenshots-b/`, 34 files. `review-*` and `first-review-*` are at 1440, 1024 and 390 px in both themes.
