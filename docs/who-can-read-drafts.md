# Who can read drafts

Every member of a publication can read all of its drafts, comments and settings. Nobody else can open them in Masthead or in Connect.

There is one way around that, and Masthead can't close it. If the workflow engine runs on the same Switchboard, everybody who can sign in there and create workflows can also create one with the trigger `document-event`. The engine then hands it every change to every document, without asking what its owner may read. This was shown on Powerhouse 6.3.9.

- **They can read** what changes in a publication: drafts, comments, settings and the names of its members.
- **They can't publish.** Masthead seals every post that it sends, and its pieces refuse one without a valid seal.
- **They can't read keys.** The keys of channels and of the AI are never part of a document.

So run Masthead only on a Switchboard where everybody who can create workflows may read the drafts. If that isn't so, ask whoever runs the Switchboard to let fewer people sign in, or give Masthead a Switchboard of its own.
