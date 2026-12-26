# The AI calls of the API

All are on the Switchboard's GraphQL API, take `driveId: String!`, and need a signed-in member. Everything is a suggestion: **no call writes into a post**. Applying one is an ordinary edit by the person.

## Request ids

Every call marked **paid** takes `request: String!`: 16 to 200 letters, digits, `-` or `_`, random, one for each new call (`crypto.randomUUID()`). Sending the same one again gives the first answer, or the first error, and costs nothing. So after a lost answer, or a closed page, keep the id and either send the call again unchanged or ask `mastheadAiAnswer`. A new attempt needs a new id.

## Who may call what

| Role                  | Calls                                                     |
| --------------------- | --------------------------------------------------------- |
| Every member          | `mastheadAi`, `mastheadAiAnswer`                          |
| Author, editor, admin | the text calls, `…PlanImages`, `…Images`, `…File`         |
| Editor, admin         | `…PlanVideo`, `…Video`, `…Videos`                         |
| Admin                 | `…Models`, `…Budget`, `…Correct`, `…SetKey`, `…RemoveKey` |

## Is AI there

`mastheadFeatures { ai aiMissing }`: whether the Switchboard has a key of its own, and what its operator can still set. No sign-in.

`mastheadAi { available key ownKeySet canSaveOwnKey missing text image video }`

- `key`: `OWN`, `SERVER` or null. `missing`: sentences to show.
- `text`, `image`, `video`: `{ model privacy privacySource providerMayKeep problem }`, or null if the role may not. Show `privacy` where the person uses AI. With `problem`, the model can't be used.

## Text (all paid)

| Mutation            | Input besides `request`                                                     | Answer                                                                             |
| ------------------- | --------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `mastheadAiIdeas`   | `theme!`, `recentTitles: [String!]!`, `count!` (1–10)                       | `{ ideas { title brief newLinks } notes }`                                         |
| `mastheadAiDraft`   | `brief!`                                                                    | `{ title text excerpt tags gaps newLinks notes }`                                  |
| `mastheadAiRewrite` | `text!`, `selection`, `instruction!`                                        | `{ text gaps newLinks notes }`: `text` takes the place of the selection, or of all |
| `mastheadAiTeasers` | `title!`, `excerpt!`, `text!`, `channelIds: [String!]!` (1–25), `withMedia` | `{ teasers { channelId text gaps newLinks } notes }`. A channel may be missing     |
| `mastheadAiCheck`   | `title!`, `excerpt!`, `text!`                                               | `{ remarks { quote remark } notes }`                                               |

The text is the page's, saved or not. Name, tagline, language and style guide come from the publication. Show `notes`, `gaps` and `newLinks` beside Apply.

Longest: title 300, excerpt 2,000, text 100,000, brief 10,000, theme 2,000, instruction 2,000 characters, 100 recent titles of 300. A rewrite takes up to 20,000 characters.

## Images

`mastheadAiPlanImages(count!, shape, channelId, resolution, withImage)`, free:
`{ model maxUsd usualUsd limitUsd leftUsd serverLimitReached aspectRatio resolution note }`. `usualUsd` may be null. Round `maxUsd` up to the cent. A prompt drafted from a post comes on top.

`mastheadAiImages` (paid): `count!` (1–4), `prompt` or else `title`/`excerpt`/`text` to draft it from, `shape` (such as `"4:5"`) or `channelId`, `resolution`, `fromRef` (an image to start from) with `fromPostId` if it is a post's and not one's own.
Answer: `{ images { ref mimeType bytes width height } prompt problem notes }`. `problem` says why there are fewer than asked for.

## Videos

`mastheadAiPlanVideo(seconds!, shape, channelId, resolution, audio, withImage)`, free: as for images, with `seconds`, `audio` and `keyNote`. **Always ask the person before a video.**

`mastheadAiVideo` (paid): `postId!`, `prompt!`, `seconds!`, `shape`/`channelId`, `resolution`, `audio`, `firstFrameRef` (one's own image, or one of this post's), `acceptedMaxUsd!` (the `maxUsd` that the person saw, or more).
Answer: a video, `{ id postId state message file { ref mimeType bytes seconds } createdAt }`. `state`: `RUNNING`, `READY`, `FAILED` or `UNCLEAR`; `message` says more. One video at a time for each person and publication.

`mastheadAiVideos(postId!)`: the caller's own videos of the post, newest first. Poll every 15 seconds while one is `RUNNING`.

## Looking at a file

A new image or video is in no post, so the Switchboard's attachment routes show it to nobody. `mastheadAiFile(ref!, offset: Int!)` gives it to whoever asked for it, and to nobody else:
`{ mimeType size offset data next }`. `data` is base64, at most 8 MB of the file. Ask again with `offset: next` until `next` is null, join the bytes, and show them with `URL.createObjectURL`.

To use it, send `ADD_MEDIA` with `ref`, `mimeType`, `bytes`, `width`, `height` and `aiGenerated: true`. From then on the attachment routes serve it as any other. Alt text is still to be written; a video's size and real length are for the app to measure.

## Coming back for an answer

`mastheadAiAnswer(request!)`, for the caller's own requests:
`{ state action code error ideas draft rewrite teasers check images video }`. `state`: `RUNNING`, `DONE` (the field named by `action` is filled), `FAILED` (`code`, `error`) or `UNKNOWN`. Answers are kept for a day.

## For admins

- `mastheadAiModels(kind: TEXT | IMAGE | VIDEO)`: `[{ id name maxUsd priceFor privacy privacySource providerMayKeep isDefault isChosen }]`, those that keep nothing first. Choose with `mastheadSetAiSettings`.
- `mastheadAiBudget`: `{ month usedUsd reservedUsd limitUsd leftUsd serverLimitReached failedVideos { reservationId postId countedUsd correctedUsd createdAt } }`. The month is UTC.
- `mastheadAiCorrect(reservationId!, actualUsd!)`: what a failed video really cost. Gives `true`.
- `mastheadAiSetKey(key!)`: the publication's own OpenRouter key. It is tried once at no cost, stored encrypted and never given back. `mastheadAiRemoveKey` removes it. Both give `true`.
- Where a key is changed, say: "If the AI key is changed while a video is being made, the video can't be fetched any more, and somebody has to look for it in the old key's account."

## Errors

Each has `extensions.code` and a message that says what to do. Show the message.

| Code                                                                                                   | Meaning                                                   |
| ------------------------------------------------------------------------------------------------------ | --------------------------------------------------------- |
| `UNAUTHENTICATED`, `FORBIDDEN`, `NOT_A_MEMBER`, `NOT_READY` and the drive's codes                      | as everywhere                                             |
| `AI_NO_KEY`, `AI_KEY_REFUSED`, `AI_NO_CREDIT`                                                          | no key, a key that isn't taken, an account without credit |
| `AI_NO_MASTER_KEY`, `AI_KEY_UNREADABLE`, `AI_OWN_KEY_UNUSED`                                           | the publication's own key                                 |
| `AI_BUDGET`                                                                                            | the budget doesn't cover it; the message says whose       |
| `AI_TOO_MANY`                                                                                          | 40 text calls in an hour                                  |
| `AI_PRICE_NOT_ACCEPTED`                                                                                | `acceptedMaxUsd` is below the highest price               |
| `AI_VIDEO_RUNNING`                                                                                     | wait for the one that is being made                       |
| `AI_MODEL_GONE`, `AI_MODEL_TOO_DEAR`, `AI_NO_LIST`                                                     | the model                                                 |
| `AI_BUSY`, `AI_UNREACHABLE`, `AI_UNCLEAR`                                                              | the service; `UNCLEAR` may have been charged              |
| `AI_REFUSED`                                                                                           | refused for its content                                   |
| `AI_TOO_LONG`, `AI_BAD_INPUT`, `AI_NOT_TAKEN`, `AI_BAD_ADDRESS`, `CHANNEL_NOT_FOUND`, `POST_NOT_FOUND` | what was sent, or a setting                               |
| `AI_UNREADABLE`, `AI_CUT_OFF`, `AI_NO_IMAGE`, `AI_NOT_SAVED`                                           | paid for, but nothing usable                              |
| `AI_REQUEST_REUSED`, `AI_LOST`, `AI_ANSWER_GONE`                                                       | start again with a new `request`                          |
| `AI_FILE_NOT_FOUND`, `AI_FILE_UNAVAILABLE`, `AI_NOT_READY`                                             | files, or AI can't start                                  |
| `INTERNAL_SERVER_ERROR`                                                                                | try again                                                 |
