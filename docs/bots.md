# Bots in Power Chat

Masthead works with AI bots in Power Chat when both run on the same Switchboard. A bot reads the publication in the name of its owner, and only answers when everybody reading the chat is a member of the publication.

## What a bot can do

**Read**

- **Overview** — channels and their limits, team roles (names only, never addresses), presets, weekly slots, what waits for review or changes, what goes out next, and upcoming free slots.
- **List and search posts** — filter by status, channel, member, date range, or text across titles, briefs and bodies.
- **Read a post** — its text, brief, places, scheduled time, status, approvals, comments, and what is still missing before it can go out.

**Propose changes** (every change shows a before-and-after card in chat and waits for a member with the right role to say yes)

- **Add an idea or draft** (one, or several at once on one card) with a title, a text, a brief, places, and an optional time or free slot. A post with a text starts as a draft that nobody has approved, and is marked as written with AI’s help.
- **Schedule or move a post** to a free weekly slot or a chosen time (editors and admins only; always requires approval on the card).
- **Take a post’s time away** without changing its text or status (editors and admins only; always requires approval on the card).
- **Swap two posts’ times** at once (editors and admins only; always requires approval on the card).

## What a bot can’t do, and why

- **Edit the text, brief or places of a post that is already there, comment, submit or withdraw review, or archive and restore.** Masthead requires these actions to be signed cryptographically by the member’s own browser key, never by the Switchboard. Every card has a button that opens the post in Masthead.
- **Approve, publish now, retry or confirm deliveries, or take an article off the blog.** Publishing decisions always belong to a person in Masthead.
- **Manage members, roles, channel connections, keys, or AI budgets.** Admins do these in Masthead’s Settings and Integrations. Keys, addresses, channel settings and AI budgets are never exposed to a bot.

## How an admin turns it on

1. Write a first post in Masthead, an idea is enough. Power Chat lists **posts** only when there is one.
2. Open **Power Chat** and go to the bot’s **Settings**.
3. Open **Connected apps** and connect your Masthead publication’s drive.
4. Choose which reading and change permissions the bot may use. Changes marked careful (setting, moving, swapping or taking away a time) always ask a member to confirm on the card.
