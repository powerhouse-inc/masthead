# Running Masthead

## Backups

Restore the Switchboard's database, all of it. Never rebuild a Switchboard of Masthead by syncing its documents from another reactor.

- **The history would no longer be what it was.** Before a post goes out, Masthead checks that everything in it still counts as it did when it came. A reactor that gets a post before the publication's groups refuses its operations at first and accepts them later. To Masthead that looks like a history that was changed, so it would refuse to publish honest posts, for good.
- **Not everything is in the documents.** Who may open a drive, which posts are Masthead's, the keys of the channels and what was sent are in tables of the same database.

## The clock

Keep it right, with NTP. If it was ahead and is put back, posts that were changed meanwhile can't change again until it has caught up. Masthead says until when. Nothing is lost.
