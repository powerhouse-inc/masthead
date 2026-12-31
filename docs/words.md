# The app's words

Each thing has one name, one sign and one color, on every screen. New screens use these words. If a thing isn't here, add it before you name it a second time.

Text is plain, short English in sentence case, with curly apostrophes. It says what is, and what to do next. It never promises more than the documents allow, so sentences about a post come from `editors/masthead/lib/`, not from a view.

Nobody reads how the app is built: no Switchboard, server, API, database or number of a failure. A sentence says what couldn’t be done and what one can do now. What only somebody else can put right ends in “Ask whoever looks after your workspace.” The names of settings stand on the page that says what is missing, folded under “Technical details”, and in `install.md`. `editors/masthead/plain-words.test.ts` looks for such words.

## Colors

| Color                          | Means          | Also                                       |
| ------------------------------ | -------------- | ------------------------------------------ |
| Blue                           | Not approved   | A slot that is free has blue dashes        |
| Black, white in the dark theme | Approved       | It goes out by itself                      |
| Red                            | Needs a person | Nothing else is red, and a free slot isn't |

A first draft is black until its first review.

## Posts

| Word              | What it is                                                                           | Not                               |
| ----------------- | ------------------------------------------------------------------------------------ | --------------------------------- |
| Post              | Everything that is written once and goes to one or more places                       | article, story, entry             |
| Idea              | A title without a text                                                               |                                   |
| Draft             | It has some text                                                                     |                                   |
| In review         | Somebody has asked for approval                                                      | submitted, pending                |
| Changes asked for | A reviewer has sent it back                                                          | rejected                          |
| Approved          | Nobody has to say anything any more                                                  |                                   |
| Going out         | On its way, right now                                                                | publishing, sending               |
| Out               | Its main place has it. “Out since today, 10:00”, and “It’s out” in the moment itself | published, posted, live, went out |
| Archived          | Put away. Its text stays as it was                                                   | deleted                           |
| Failed            | It is certain that nothing arrived at a place: it refused it, or it wasn't sent      | not posted                        |

A place on its way has one word and one next step, always these. `lib/place-words.ts` has them.

| Beside its name   | It means                                                                      | As something to do           |
| ----------------- | ----------------------------------------------------------------------------- | ---------------------------- |
| Going out         | It was handed over, and there is no answer yet                                |                              |
| Out               | It is there                                                                   |                              |
| May be out        | Nobody knows whether it arrived. Never “wasn’t sent”                          | Look if it is on LinkedIn    |
| Failed            | Nothing arrived, and the server has a proof                                   | LinkedIn failed              |
| Publish it there  | Somebody publishes it by hand                                                 | Publish it on Substack       |
| Needs its link    | It is there, and gave no link back                                            | Paste the link from LinkedIn |
| Needs an approval | Its text was changed on its way                                               | LinkedIn needs an approval   |
| Left out          | Somebody has given up on it. “Leave LinkedIn out” says before what that means |                              |

## Saved or not

| Word             | What it is                                                                                                                              | Not              |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| Saved            | The server has it                                                                                                                       | synced, stored   |
| Not saved        | It is on this page or this device only. Words that wait for their person are on the desk, with “Yours, not saved” and “In the post now” | draft, pending   |
| Offline          | No connection. “Offline. As of 14:05.” names the last answer of the server                                                              | disconnected     |
| Looking for news | The page was opened or woken up, and the server hasn't answered yet. Until then nothing can be decided                                  | loading, syncing |

## Where it goes

| Word             | What it is                                                             | Not                  |
| ---------------- | ---------------------------------------------------------------------- | -------------------- |
| Integration      | A service that Masthead can publish to, on the screen Integrations     | plugin, connector    |
| Channel          | One connected account of a service                                     | account, destination |
| Place            | A channel that a post goes to                                          | destination, target  |
| Main place       | It gets the full post                                                  | primary              |
| Teaser           | A short text with a link to the main place                             |                      |
| Copy             | The full post once more, with a link to the original                   | crosspost            |
| Address          | The last part of a post's link on the blog. The title makes it         | slug, URL            |
| Your own website | A site of the publication's own that shows the blog. “Links go there.” | site, frontend       |
| Link             | Where a post can be read                                               | URL                  |

A channel that gets nothing is one of these, always in these words. `channelStands` and `channelTrouble` in `lib/places.ts` have them.

| Beside its name           | As a sentence                     | The button for it     |
| ------------------------- | --------------------------------- | --------------------- |
| Needs a new sign-in       | LinkedIn needs a new sign-in      | Sign in to LinkedIn   |
| Has to be connected again | Discord has to be connected again | Connect Discord again |
| Not connected             | X isn’t connected                 | Connect X             |
| Switched off              | X is switched off                 | Switch X on           |

Whoever can't change channels reads whom to ask instead: “Ask Noor”.

## When it goes out

| Word      | What it is                                                              | Not                                          |
| --------- | ----------------------------------------------------------------------- | -------------------------------------------- |
| Slot      | A time that comes back every week. “Add a slot”, also for the first one | time slot, schedule                          |
| Free slot | One without a post                                                      | gap, except in “No gaps in the next 14 days” |
| Preset    | Places that are chosen together                                         | template                                     |
| Run sheet | The line with the countdown                                             | timeline                                     |

The sidebar on the left has the places and two groups. On a phone it is behind the button **Open the menu**.

| Word           | What it is                                                                            | Not              |
| -------------- | ------------------------------------------------------------------------------------- | ---------------- |
| Sidebar        | The bar on the left. As a rail it has only its signs                                  | navigation, menu |
| Going out next | The next five of the run sheet, with the same words                                   | upcoming, queue  |
| Your drafts    | Drafts whose author you are, also those that came back with changes. Ideas aren’t any | my posts         |

## People

| Word                  | What it is                                  | Not                       |
| --------------------- | ------------------------------------------- | ------------------------- |
| Publication           | What one team writes and publishes together | workspace, project        |
| Member                | Whoever can open it. “Add a member”         | colleague, user, somebody |
| Admin, editor, author | The roles                                   |                           |
| Approvals             | Who approved whose words, beside the text   |                           |

## Steps

| Button                             | When                                              |
| ---------------------------------- | ------------------------------------------------- |
| Start writing                      | Makes the post, and the cursor is in it           |
| Ask for review                     | Somebody else has to approve it                   |
| Go on to approval                  | One can approve it oneself                        |
| Approve                            | All that is new has been read                     |
| Ask for changes, then Send it back | With words that say what should change            |
| Take it back to draft              | Ends a review or an approval                      |
| Take it out of the post            | A place, an image or a video                      |
| Undo                               | In the sentence that says what has just been done |

What one can do something about **needs you**. What only somebody else can do **waits for others**, and has no number.

A sentence at the bottom left names the post that it is about: “How to tell a dead battery” is approved. It goes out today at 16:00.

Publishing can be **switched off** by whoever runs the workspace. A post is **held back** if Masthead doesn’t send it although it is due.

## The AI

It says what it does, without sparkles or magic. It only suggests.

| The button          | What it does                                                                      |
| ------------------- | --------------------------------------------------------------------------------- |
| Ask the AI          | Opens it beside the text. “Check with the AI” for whoever can’t write in the post |
| Apply, Discard      | Takes a suggestion into the post, with Undo, or throws it away                    |
| Stop waiting        | Gives up on an answer. It may still be paid for                                   |
| Find ideas for it   | Ideas for a free slot. In the calendar, “Find ideas”                              |
| Write a draft of it | Makes a draft from the idea, with its brief, and offers to write it               |
| Keep as idea        | Keeps the title and the brief, without a text                                     |

Images and videos from it are “made with AI”.
