# Who can read drafts

Every member of a publication can read all of its drafts, comments and settings. Nobody else can open them in Masthead or in Connect.

In a drive that somebody made, whoever has a right to the drive can read them, too: see "The reactor flags are optional" in [Install](install.md).

There is one way around that, and Masthead can't close it. If the workflow engine runs on the same Switchboard, everybody who can sign in there and create workflows can also create one with the trigger `document-event`. The engine then hands it every change to every document, without asking what its owner may read. This was shown on Powerhouse 6.3.9.

Without the reactor's flags, such a workflow can also change or delete documents. Masthead doesn't publish a post that was changed that way.

- **They can read** what changes in a publication: drafts, comments, settings and the names of its members.
- **They can't publish.** Masthead seals every post that it sends, and its pieces refuse one without a valid seal.
- **They can't read keys.** The keys of channels and of the AI are never part of a document.

So run Masthead only on a Switchboard where everybody who can create workflows may read the drafts. If that isn't so, ask whoever runs the Switchboard to let fewer people sign in, or give Masthead a Switchboard of its own.

Masthead warns admins of this wherever the workflow engine runs, because it can't tell who can sign in. If everybody who can sign in there and create workflows may read all drafts, whoever runs the Switchboard can say so with `MASTHEAD_TEAM_ONLY=true`. The warning ends then. Nothing else changes: it opens nothing, and closes nothing either.
