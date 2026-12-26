# What the page gets from the API

The app talks to a `Newsroom` (`editors/masthead/lib/newsroom.ts`). This page says which call of the API keeps each of its promises. **Missing** marks what the API can't do yet.

## Promises of every newsroom

| Promise                                                        | Kept by                                                                                 |
| -------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| An answer comes only after the snapshot holds the change       | **Missing**: Connect's copy lags behind, and counts operations differently              |
| Once `ready`, it stays so through every passing failure        | The page. The API: a member is never told by mistake that they are none                 |
| Every action ends within a minute or so                        | `BUSY` after a minute. **Missing**: `channelUse` and removing a channel read every post |
| Refusals read as `refusalOf` has them                          | The codes of the API                                                                    |
| `OFFLINE` only while `online` is false                         | The page                                                                                |
| `SIGNED_OUT` only if the snapshot leaves `ready`               | `UNAUTHENTICATED`                                                                       |
| `revision` never goes back, nor in the `newer` of a `CONFLICT` | **Missing**: one copy for both                                                          |
| A text is stored exactly as it was sent                        | `mastheadSend`                                                                          |
| What is wrong with one text is refused with that text          | `mastheadSend`, one call for each text                                                  |
| `authors` covers the whole history                             | **Missing**                                                                             |
| Nobody takes back an approval that wasn't on their screen      | `seenReviews` of `mastheadSend`                                                         |

## `Snapshot`

| State            | Served by                                                 |
| ---------------- | --------------------------------------------------------- |
| `loading`        | The page                                                  |
| `signed-out`     | Connect                                                   |
| `not-ready`      | `mastheadFeatures`: `ready`, `missing`                    |
| `no-publication` | `mastheadMe` without a drive; `mastheadCreatePublication` |
| `not-a-member`   | `mastheadMe`: `reason`. The address is the person's own   |
| `failed`         | The page                                                  |
| `ready`          | See below                                                 |

| Field of `Ready`       | Served by                                                                             |
| ---------------------- | ------------------------------------------------------------------------------------- |
| `publication`, `posts` | **Missing**: one consistent copy, and only what has changed                           |
| `PostDoc.revision`     | **Missing**                                                                           |
| `PostDoc.approved`     | `mastheadApproved`, one call for each post. **Missing**: from the same revision       |
| `PostDoc.authors`      | **Missing**                                                                           |
| `PostDoc.changedBy`    | **Missing**                                                                           |
| `PostDoc.outside`      | **Missing**: `mastheadOutsideImages` comes with the publisher, one call for each post |
| `me`                   | `mastheadMe`                                                                          |
| `rules`                | **Missing** in the same copy                                                          |
| `offset`, `syncTime`   | `mastheadTime`                                                                        |
| `online`               | The page                                                                              |
| `modules`              | `integrations/registry.ts`, in the page                                               |
| `hasAi`, `ai`          | `mastheadAi`. **Missing**: what lacks for AI apart from what lacks for an own key     |
| `workflowsMissing`     | `mastheadFeatures`                                                                    |
| `workflowsNearby`      | **Missing**                                                                           |
| `driveAddress`         | **Missing**: only the answer to creating the publication has it                       |
| `blogAddress`          | **Missing**: `mastheadSite` comes with the blog                                       |
| `warning`              | `mastheadMe`                                                                          |
| `older`                | **Missing**                                                                           |
| `loadMedia`            | The Switchboard's route for files                                                     |
| `loadCopy`             | `mastheadOutsideImage` comes with the publisher                                       |
| `here`, `lookAt`       | **Missing**                                                                           |

## Actions

`send X` is `mastheadSend` with that action, signed by the person.

| Action                                                                | Served by                                                                                              |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `createPost`                                                          | `mastheadCreatePost`                                                                                   |
| `editPost`, `setDestinations`, `editDestination`, `removeDestination` | send `EDIT_CONTENT`, `SET_DESTINATIONS`, `EDIT_DESTINATION`, `REMOVE_DESTINATION`                      |
| `editBrief`                                                           | send `EDIT_BRIEF`. **Missing**: `CONFLICT` if somebody has changed it since                            |
| `addMedia`                                                            | The Switchboard's route, then send `ADD_MEDIA`                                                         |
| `describeMedia`, `removeMedia`, `setCover`                            | send `UPDATE_MEDIA`, `REMOVE_MEDIA`, `SET_COVER`                                                       |
| `submit`, `withdraw`, `archive`, `restore`                            | send the same                                                                                          |
| `resubmit`                                                            | send `WITHDRAW` and `SUBMIT` in one call                                                               |
| `comment`, `removeComment`                                            | send `ADD_COMMENT`; `REMOVE_COMMENT` or `REMOVE_OWN_COMMENT`                                           |
| `approve`, `requestChanges`                                           | send `REVIEW`                                                                                          |
| `approveDestination`, `requestDestinationChanges`                     | send `REVIEW_DESTINATION`                                                                              |
| `schedule`, `unschedule`, `swapSlots`, `publishNow`                   | `mastheadSchedule`, `mastheadUnschedule`, `mastheadSwapSlots`, `mastheadPublishNow`                    |
| `confirmSent`, `sendAgain`, `saveLink`, `skip`, `takeOffBlog`         | come with the publisher                                                                                |
| `changeRefused`                                                       | send `REOPEN_DESTINATION`                                                                              |
| `replan`                                                              | **Missing**                                                                                            |
| `updateSettings`, `setReviewRules`, `setAiSettings`                   | `mastheadUpdateSettings`, `mastheadSetReviewRules`, `mastheadSetAiSettings`                            |
| `saveSlot`, `removeSlot`, `savePreset`, `removePreset`                | `mastheadSaveSlot`, `mastheadRemoveSlot`, `mastheadSavePreset`, `mastheadRemovePreset`                 |
| `addChannel`, `renameChannel`, `setChannelEnabled`, `removeChannel`   | `mastheadAddChannel`, `mastheadRenameChannel`, `mastheadSetChannelEnabled`, `mastheadRemoveChannel`    |
| `channelUse`                                                          | `mastheadChannelUse`. **Missing**: it reads every post, which takes minutes with thousands             |
| `connectForm`, `connectChannel`, `signInToChannel`                    | `mastheadConnectForm`, `mastheadConnect`, `mastheadStartSignIn`                                        |
| `testChannel`, `disconnectChannel`                                    | `mastheadCheckChannel`, `mastheadDisconnect`. **Missing**: `needsKeys` in the answers                  |
| `addMember`, `setMemberRole`, `renameMember`, `removeMember`          | `mastheadAddMember`, `mastheadSetMemberRole`, `mastheadRenameMember`, `mastheadRemoveMember`           |
| `findIdeas`                                                           | `mastheadAiIdeas`                                                                                      |
| `aiModels`, `aiSpending`, `correctVideo`, `saveAiKey`, `removeAiKey`  | `mastheadAiModels`, `mastheadAiBudget`, `mastheadAiCorrect`, `mastheadAiSetKey`, `mastheadAiRemoveKey` |

## What comes with other branches

Not in the schema yet. What stands here is what those branches have by now.

### The blog

**An address that another publication had before.** `mastheadUpdateSettings` with a `slug` can answer `SLUG_USED_BEFORE`: another publication on this Switchboard used to have it, and once an article is out here, old links to that one lead to this blog.

1. Show the message, and ask the person whether they want the address all the same.
2. If so, send the same call again with `takeOver: true`. Never send that without having asked.

`SLUG_TAKEN` is something else: another publication has the address now, and nobody can take it over. `mastheadCreatePublication` chooses an address by itself, one that nobody has or had, so the page asks nothing there. Should it answer `SLUG_USED_BEFORE` one day, the same two steps count.

**A site of the publication's own.** `mastheadSite` gives every member the addresses. To editors and admins, `lastCall` says what became of the last call to that site: `{ event at tries ok problem }`. `ok` is null while Masthead still tries, and `problem` says why the last try failed. Show it where the site is set, and where an article is taken off the blog: until the site has heard, it may still show the article. `refreshUrl` and `hasSecret` are for admins only.

**A missing public address.** `mastheadFeatures` will say so if the Switchboard has no public address, which is `PUBLIC_URL` with https. Without one, links to the blog lead nowhere, and teasers of blog posts don't go out. Show it to admins, with what whoever runs the Switchboard has to do.
