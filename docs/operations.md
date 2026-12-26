# Running Masthead

## Backups

Restore the Switchboard's databases, all of them. Never rebuild a Switchboard of Masthead by syncing its documents from another reactor.

- **There are two, and they belong together.** The documents are in the one that `PH_REACTOR_DATABASE_URL` names, and Masthead's own tables in the one of `DATABASE_URL`. Without these variables they are two folders of the Switchboard. Back up both at the same moment, and restore both from the same moment.
- **Make sure that nothing is published meanwhile.** Nobody can tell from a backup what went out after it. Such posts may look scheduled again, and would go out twice. So turn publishing off before you restore, and look at the channels before you turn it on again.
- **The history would no longer be what it was.** Before a post goes out, Masthead checks that everything in it still counts as it did when it came. A reactor that gets a post before the publication's groups refuses its operations at first and accepts them later. To Masthead that looks like a history that was changed, so it would refuse to publish honest posts, for good.
- **Not everything is in the documents.** Who may open a drive, which posts are Masthead's, the keys of the channels and what was sent are in Masthead's own tables and in those of the Switchboard.

### Turn publishing off before you restore

After a restore, Masthead has forgotten what went out since the backup, and nobody can tell from the inside. Posts that are out look scheduled again, and would go out a second time.

1. Set `MASTHEAD_PUBLISHING=off` in the Switchboard's environment. It isn't in the database on purpose: a restored one can't turn publishing on again.
2. Restore, and start the Switchboard. While publishing is off, nothing is started, sent, sent again or taken off the blog, and a post that was on its way stays as it is. The log says so once, and `mastheadFeatures` as long as it lasts.
3. Look at the channels. For each post that went out since the backup, take its time away, or archive it. For a delivery that is already waiting for a decision, say that it is there.
4. Take the setting away, and restart. Everything that is due by then goes out, up to two hours late. What is older is marked as missed.

`MASTHEAD_PUBLISHING` is on if it isn't set, or is `on`, `true`, `yes` or `1`. Anything else counts as off, also a misspelt `off`.

## The blog's address

- **`PUBLIC_URL` has to be the Switchboard's public address, with https.** Every link to the blog, its pictures and those of channels starts with it. Without it they start with `http://localhost`: articles are out, but teasers don't link to them, and channels can't load a picture.
- **Readers need these paths**, below `/api/@froid1911/masthead`: `blog/` and `media/`. A site of one's own needs `/graphql/masthead-blog`. See [`blog-api.md`](blog-api.md) for a Switchboard that refuses strangers.
- **Limit how often one address may ask, in the proxy in front.** Masthead lets readers work a few at a time, so a crowd doesn't hold up those who write. But the Switchboard reads each request before Masthead sees it, on every address that it has, and only a proxy can turn a flood away before that.
- **A cache in front** that goes by the headers keeps pages, and the pictures and videos on the blog, for a minute. Then it asks again, and what was taken down is gone. What remains: a browser that has loaded a picture keeps it for up to a day, and files that went to other channels stay at their own addresses for good, since the posts there show them. A cache that is told to keep things longer has to be emptied by hand.

## The clock

Keep it right, with NTP. If it was ahead and is put back, posts that were changed meanwhile can't change again until it has caught up. If somebody is added, removed or gets another role by then, that goes for all posts of the publication. Masthead says until when, and nothing is lost.
