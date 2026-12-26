# Running Masthead

## Backups

Restore the Switchboard's databases, all of them. Never rebuild a Switchboard of Masthead by syncing its documents from another reactor.

- **There are two, and they belong together.** The documents are in the one that `PH_REACTOR_DATABASE_URL` names, and Masthead's own tables in the one of `DATABASE_URL`. Without these variables they are two folders of the Switchboard. Back up both at the same moment, and restore both from the same moment.
- **Images and videos are in neither of them.** With `PH_ATTACHMENT_STORAGE=s3` they are in your bucket. Without it, and with Postgres, the Switchboard puts them into the system's temporary folder (`reactor-attachments`), where a restart of the computer can delete them. So use a bucket in production, and back it up as well. Without Postgres they are in the folder `attachments` beside the database.
- **Keep the key of the channels' secrets,** `PH_WORKFLOWS_SECRETS_MASTER_KEY`, apart from the backup. If it isn't set, it is in the file `.ph/secrets.key`. Without it, every channel has to be connected again, and a publication's own AI key has to be entered again.
- **Make sure that nothing is published meanwhile.** Nobody can tell from a backup what went out after it. Such posts may look scheduled again, and would go out twice. So follow the steps below.
- **The history would no longer be what it was.** Before a post goes out, Masthead checks that everything in it still counts as it did when it came. A reactor that gets a post before the publication's groups refuses its operations at first and accepts them later. To Masthead that looks like a history that was changed, so it would refuse to publish honest posts, for good.
- **Not everything is in the documents.** Who may open a drive, which posts are Masthead's, the keys of the channels and what was sent are in Masthead's own tables and in those of the Switchboard.

### Restoring, step by step

After a restore, Masthead has forgotten what went out since the backup. Nobody can tell from the inside. Posts that are out look as if they were still to go, and would go out a second time. So you have to look at the channels once, and tell Masthead what is there. Plan an hour, and have an editor with you who knows the posts.

**Before**

1. Write down when the backup was made. Everything that went out after that is what this is about.
2. Stop the Switchboard. If there are several, or your host starts a new one before it stops the old one, make sure that none is left.
3. In the Switchboard's environment, set `MASTHEAD_PUBLISHING=off`, and `PH_WORKFLOWS_ENABLED=false`. The first one keeps Masthead from sending anything. The second one keeps the workflow engine from going on by itself with a post that was in its line at the moment of the backup. Neither is in the database, so the restore can't undo them.

**The restore**

4. Restore both databases, from the same backup.
5. Start the Switchboard. Its log now says "Nothing is published". If it doesn't, stop it again, and look at step 3.

**Tell Masthead what is out**

6. Open each channel, and the blog of your publication, and list every post that went out after the time from step 1.
7. Open each of them in Masthead. What to do depends on how it looks there:

   | The post in Masthead                                   | What you do                                                                                              |
   | ------------------------------------------------------ | -------------------------------------------------------------------------------------------------------- |
   | It isn't there                                         | Nothing. It was written after the backup, and can't go out                                               |
   | It has a time, and hasn't started                      | Take its time away, or archive it                                                                        |
   | It is going out, and a place that is out isn't "Sent"  | Say of that place that it is there, and paste its link. This works for every place now, also if it waits |
   | It is going out, and a changed text waits for approval | Approve the change first. Then say that it is there                                                      |
   | It is going out, and a place isn't on its channel      | Nothing. Masthead sends it, or asks you about it                                                         |

   Start with the teasers, and do the main place last: once that has its link, whatever still waits goes out.

8. Look at the posts whose time is in the last two hours or still to come today. If one of them is out, step 7 has been forgotten for it.

**Turn it on again**

9. Wait until the backup is more than an hour and a half old. What the engine still has in its line can't go out any more by then.
10. Set both back to what they were, and start the Switchboard again.
11. Watch the first minutes. Whatever is due goes out, but nothing that is more than two hours late: a post that hasn't started is marked as missed, and a place of one that has asks an editor.

`MASTHEAD_PUBLISHING` is on if it isn't set, or is `on`, `true`, `yes` or `1`. Anything else counts as off, also a misspelt `off`. While it is off, `mastheadFeatures` says so. A post that was on its way stays as it is, and an article can still be taken off the blog.

## One Switchboard at a time

Two processes on the same databases can send a post twice, as each has locks of its own. A **rolling deployment** is just that: it starts the new one before it stops the old one. So set your host to stop the old one first. On Kubernetes that is the strategy `Recreate`. Masthead looks once more right before it sends, so an overlap of seconds does no harm, but don't rely on that.

A post that is being sent while the Switchboard stops may or may not arrive. Masthead then asks an editor to look.

## The blog's address

- **`PUBLIC_URL` has to be the Switchboard's public address, with https.** Every link to the blog, its pictures and those of channels starts with it. Without it they start with `http://localhost`: articles are out, but teasers don't link to them, and channels can't load a picture.
- **Readers need these paths**, below `/api/@froid1911/masthead`: `blog/` and `media/`. A site of one's own needs `/graphql/masthead-blog`. See [`blog-api.md`](blog-api.md) for a Switchboard that refuses strangers.
- **Limit how often one address may ask, in the proxy in front.** Masthead lets readers work a few at a time, so a crowd doesn't hold up those who write. But the Switchboard reads each request before Masthead sees it, on every address that it has, and only a proxy can turn a flood away before that.
- **A cache in front** that goes by the headers keeps pages, and the pictures and videos on the blog, for a minute. Then it asks again, and what was taken down is gone. What remains: a browser that has loaded a picture keeps it for up to a day, and files that went to other channels stay at their own addresses for good, since the posts there show them. A cache that is told to keep things longer has to be emptied by hand.

## The clock

Keep it right, with NTP. If it was ahead and is put back, posts that were changed meanwhile can't change again until it has caught up. If somebody is added, removed or gets another role by then, that goes for all posts of the publication. Masthead says until when, and nothing is lost.
