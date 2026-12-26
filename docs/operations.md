# Running Masthead

## Backups

Restore the Switchboard's database, all of it. Never rebuild a Switchboard of Masthead by syncing its documents from another reactor.

- **The history would no longer be what it was.** Before a post goes out, Masthead checks that everything in it still counts as it did when it came. A reactor that gets a post before the publication's groups refuses its operations at first and accepts them later. To Masthead that looks like a history that was changed, so it would refuse to publish honest posts, for good.
- **Not everything is in the documents.** Who may open a drive, which posts are Masthead's, the keys of the channels and what was sent are in tables of the same database.

### Turn publishing off before you restore

After a restore, Masthead has forgotten what went out since the backup, and nobody can tell from the inside. Posts that are out look scheduled again, and would go out a second time.

1. Set `MASTHEAD_PUBLISHING=off` in the Switchboard's environment. It isn't in the database on purpose: a restored one can't turn publishing on again.
2. Restore, and start the Switchboard. While publishing is off, nothing is started, sent, sent again or taken off the blog, and a post that was on its way stays as it is. The log says so once, and `mastheadFeatures` as long as it lasts.
3. Look at the channels. For each post that went out since the backup, take its time away, or archive it. For a delivery that is already waiting for a decision, say that it is there.
4. Take the setting away, and restart. Everything that is due by then goes out, up to two hours late. What is older is marked as missed.

`MASTHEAD_PUBLISHING` is on if it isn't set, or is `on`, `true`, `yes` or `1`. Anything else counts as off, also a misspelt `off`.

## The clock

Keep it right, with NTP. If it was ahead and is put back, posts that were changed meanwhile can't change again until it has caught up. Masthead says until when. Nothing is lost.
