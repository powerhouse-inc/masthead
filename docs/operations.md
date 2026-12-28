# Running Masthead

## Backups

Restore the Switchboard's databases, all of them. Never rebuild a Switchboard of Masthead by syncing its documents from another reactor.

- **There are two, and they belong together.** The documents are in the one that `PH_REACTOR_DATABASE_URL` names, and Masthead's own tables in the one of `DATABASE_URL`. Without these variables they are two folders of the Switchboard. Back up both at the same moment, and restore both from the same moment. If a post shows an old state in Masthead after a restore all the same, empty the tables `room` and `room_filled` in Masthead's own and restart: they are made again from the documents.
- **Images and videos are in neither of them.** With `PH_ATTACHMENT_STORAGE=s3` they are in your bucket. Without it, and with Postgres, the Switchboard puts them into the system's temporary folder (`reactor-attachments`), where a restart of the computer can delete them. So use a bucket in production, and back it up as well. Without Postgres they are in the folder `attachments` beside the database.
- **Keep the Switchboard's own key,** `.ph/.keypair.json`, or `PH_RENOWN_PRIVATE_KEY` if you set that. All publications belong to it, and no other key can change them. With a new one, Masthead refuses to run and says which key is missing.
- **Keep the key of the channels' secrets,** `PH_WORKFLOWS_SECRETS_MASTER_KEY`, apart from the backup. If it isn't set, it is in the file `.ph/secrets.key`. Without it, every channel has to be connected again, and a publication's own AI key has to be entered again.
- **Make sure that nothing is published meanwhile.** Nobody can tell from a backup what went out after it, or what was corrected or withdrawn. Such posts may look scheduled again, and would go out twice. So follow the steps below.
- **The history would no longer be what it was.** Before a post goes out, Masthead checks that everything in it still counts as it did when it came. A reactor that gets a post before the publication's groups refuses its operations at first and accepts them later. To Masthead that looks like a history that was changed, so it would refuse to publish honest posts, for good.
- **Not everything is in the documents.** Who may open a drive, which posts are Masthead's, the keys of the channels and what was sent are in Masthead's own tables and in those of the Switchboard.

### Restoring, step by step

After a restore, Masthead has forgotten what went out since the backup. Nobody can tell from the inside. Posts that are out look as if they were still to go, and would go out a second time. So you have to look at the channels once, and tell Masthead what is there. It has forgotten as well what people decided since: what they corrected, withdrew or left out. Plan an hour or two, and have an editor with you who knows the posts.

**Before**

1. Write down when the backup was made. Everything that went out after that is what this is about. If your blog still opens, write down which articles came after that time, with their addresses. After the restore they are gone from it.
2. Stop the Switchboard. If there are several, or your host starts a new one before it stops the old one, make sure that none is left.
3. In the Switchboard's environment, set `MASTHEAD_PUBLISHING=off`, and `PH_WORKFLOWS_ENABLED=false`. The first one keeps Masthead from sending anything. The second one keeps the workflow engine from going on by itself with a post that was in its line at the moment of the backup. Neither is in the database, so the restore can't undo them.

**The restore**

4. Restore both databases, from the same backup.
5. Start the Switchboard. Its log now says "Nothing is published". If it doesn't, stop it again, and look at step 3.

**Tell Masthead what is out**

6. Open each channel, such as your page on LinkedIn, and list every post that went out after the time from step 1, with its link. Add the articles from step 1. If you couldn't write them down then, the teasers on the channels link to them.
7. First remove every member again who was removed since the backup, and set changed roles again. They are back, and could approve and publish. That works while publishing is off.

   Then open each post of the list in Masthead. Nobody gives a post a time now: step 8 says when. What to do depends on how it looks there:

   | The post in Masthead                                          | What you do                                                                                                                         |
   | ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
   | It isn't there                                                | Nothing. It was written after the backup, and can't go out                                                                          |
   | It was an article on your own blog, and hasn't started        | Not what the next two rows say. See below                                                                                           |
   | It has a time, and hasn't started                             | Archive it, so that nobody gives it a time again                                                                                    |
   | It has no time: it is an idea, a draft, in review or approved | Archive it, so that nobody gives it a time again. It got its time after the backup                                                  |
   | It is going out, and a place that is out isn't "Sent"         | Say of that place that it is there, and paste its link. This works for every place now, also if it waits, but not for your own blog |
   | It is going out, and your own blog isn't "Sent"               | Nothing now. After step 11 Masthead puts the article there, or asks you: then send it again                                         |
   | It is going out, and a changed text waits for approval        | Approve the change first. Then say that it is there                                                                                 |
   | It is going out, and a place isn't on its channel             | Nothing. Masthead sends it, or asks you about it                                                                                    |

   **A post for several channels that hasn't started, with only some of them out:** don't archive it. Take its time away, and take every place that is out off the post. What is left is reviewed and approved again, and gets a new time as in step 8.

   Start with the teasers, and do the main place last: once that has its link, whatever still waits for it can go. Masthead sends by itself only what isn't more than two hours late. **A main place that people publish by hand, such as Substack, is the exception:** saving its link sends that post's teasers, however late that is, and a second time if they were out already. So say of its teasers first that they are there, or leave them out.

   **An article on your own blog** is different, because it is gone. Its teasers are still out there, and lead to nothing until it is back. If you just gave its post a time again, the teasers would go out a second time. So:

   - Take its time away, and take every place that is out off the post. Only the blog is left, and what hasn't gone out. Don't change its address, so that the teasers find it again.
   - Have it approved. Publish it in step 14.
   - If the post isn't in Masthead at all, write it anew, with the old address, and send it to the blog only.

**Bring back what people have decided since**

8. Masthead has also forgotten every decision from after the backup. A post that was corrected has its old text again, with its old approval and its old time, and **would go out like that**. A post that was withdrawn is planned again. Masthead can't know any of this, so nothing that is planned may stay planned unless somebody has looked at it:

   - Ask everybody who works with the publication what they have changed since the backup.
   - **Go through every post that is approved or has a time, in the list as well as in the calendar, whatever its day.** Take its time away at once, also if you aren't sure. A post without a time never goes out. If there are few, do that with all of them first, and then read them in peace.
   - Give a post its time back only after somebody who plans it has said that its text, its places, its images and its time are right. If the text was corrected, correct it again, and have it approved again. If it was withdrawn, archive it.
   - **A post that is already going out** has no time to take away. Look at each of its places that isn't "Sent". If its text was corrected or the place was left out since, leave it out now. While publishing is off, that works also if it says "on its way". But if you see it on its channel, say that it is there instead.

   Then the rest, which goes wrong more quietly:

   - **Articles that were taken off the blog** are on it again since step 5. Take them off again now. That works while publishing is off.
   - **Members** who are new since the backup are missing. Add them again.
   - **Channels** that were switched off or disconnected are on again. Switch them off. **One that was connected anew has its old sign-in, and may post to the old account. Switch it off, too, and don't connect it yet.** Connecting and disconnecting need the workflow engine. If you try it now, the page says that `PH_WORKFLOWS_ENABLED=true` has to be set. Don't do that before step 11, or a post from the moment of the backup can go out a second time.
   - **Posts for a channel that is off** can't be sent to review or approved, and the page asks you to switch the channel on. Leave it off, and leave these posts without a time until step 13.
   - Look at the rules for approvals and at the slots, too.

9. Look at the whole list once more. Every post that still has a time has been read by somebody since the restore. If one of them is out already, step 7 has been forgotten for it. If you can't say that of all of them, publishing stays off.

**Turn it on again**

10. Wait until the backup is more than two hours old. The workflow engine may still have a post in its line from the moment of the backup, and by then that can't go out any more. And Masthead sends nothing by itself that was on its way then, but asks an editor.
11. Set both back to what they were, and start the Switchboard again.
12. Watch the first minutes. Whatever is due goes out, but nothing that is more than two hours late, also if it was on its way at the moment of the backup: a post that hasn't started is marked as missed, and a place of one that has asks an editor. Before anybody answers "send it again", they look at the channel. **If a main post is there, look for its teasers as well,** before you say so: they may be out, too. After "it is there" Masthead sends them by itself only if the main post can't be out for more than two hours and their delay. Otherwise it asks, and for a teaser that is out, say that it is there.
13. Now see to the channels that you have switched off in step 8. Connect each one that was connected anew, and check the account that the page shows. Then switch it on, and have its posts reviewed, and give them their times. If the page says that a post to this channel is still on its way, try again a few minutes later. Disconnect each one that was disconnected.
14. Publish the articles from step 7 that are to come back.

`MASTHEAD_PUBLISHING` is on if it isn't set, or is `on`, `true`, `yes` or `1`. Anything else counts as off, also a misspelt `off`. While it is off, `mastheadFeatures` says so. A post that was on its way stays as it is, and an article can still be taken off the blog.

**Alone, it doesn't stop everything:** if the Switchboard was stopped at the moment in which the workflow engine had just taken over a post, the engine sends that one after the next start. To be sure that nothing goes out, set `PH_WORKFLOWS_ENABLED=false` as well.

## One Switchboard at a time

Two processes on the same databases can send a post twice, as each has locks of its own. A **rolling deployment** is just that: it starts the new one before it stops the old one. So set your host to stop the old one first. On Kubernetes that is the strategy `Recreate`. Masthead looks once more right before it sends, so an overlap of seconds does no harm, but don't rely on that.

A post that is being sent while the Switchboard stops may or may not arrive. Masthead then asks an editor to look.

If a channel never answers, no other post goes to it until the Switchboard is restarted. The post says so after an hour, and asks for that. Until then it can't be sent to that channel again either, also not after it was left out and approved anew, because the first try can still arrive.

## The blog's address

- **`PUBLIC_URL` has to be the Switchboard's public address, with https.** Every link to the blog, its pictures and those of channels starts with it. Without it they start with `http://localhost`: articles are out, but teasers don't link to them, and channels can't load a picture. `mastheadFeatures.publicAddressMissing` says so.
- **Readers need these paths**, below `/api/@froid1911/masthead`: `blog/` and `media/`. A site of one's own needs `/graphql/masthead-blog`. See [`blog-api.md`](blog-api.md) for a Switchboard that refuses strangers.
- **Limit how often one address may ask, in the proxy in front.** Masthead lets readers work a few at a time, so a crowd doesn't hold up those who write. But the Switchboard reads each request before Masthead sees it, on every address that it has, and only a proxy can turn a flood away before that.
- **A cache in front** that goes by the headers keeps pages, and the pictures and videos on the blog, for a minute. Then it asks again, and what was taken down is gone. What remains: a browser that has loaded a picture keeps it for up to a day, and files that went to other channels stay at their own addresses for good, since the posts there show them. A cache that is told to keep things longer has to be emptied by hand.

## The clock

Keep it right, with NTP. If it was ahead and is put back, posts that were changed meanwhile can't change again until it has caught up. If somebody is added, removed or gets another role by then, that goes for all posts of the publication. Masthead says until when, and nothing is lost.

## A new key of the Switchboard

All publications belong to the Switchboard's key. It has a new one if `.ph/` was lost or left behind, for example when a container starts without its volume, and nobody set `PH_RENOWN_PRIVATE_KEY`. Masthead notices this at the start. It then refuses to work, makes nothing with the new key, and names the old one, in the log and in `mastheadFeatures`.

- **Put the old key back** and restart. Everything is as before.
- **If it is lost,** nobody can work on the old publications again. To go on without them, set `MASTHEAD_LOST_KEYS` to the key that the message names, or to several with commas between them, and restart. Their slugs are free then. Their documents stay, since only the old key could delete them.

## Somebody who claims Masthead's ids

Powerhouse 6.3.9 lets everybody who is signed in give a document of theirs any slug, also the id of one of Masthead's documents. The id then names two documents. Masthead takes such a slug away again and changes nothing else of that document. The log says so, and names the document:

```
[masthead] Document … : document … had its id as a slug, so that nobody could tell the two apart. Masthead has taken the slug away from it, and changed nothing else there.
```

Once is nothing to worry about. If somebody does it in a loop, the log says so the 10th time, the 100th, and so on. People go on working in Masthead meanwhile, as fast as the load on the Switchboard allows. If a change doesn't get through within 25 seconds, Masthead says so and nothing was changed. A post that can't be checked because of it isn't refused, it is checked again later. Connect may not find the drive by its address until ten seconds after the loop has ended. To end it, find out whose document it is and take away their access to the Switchboard.

## A document that can't be found

After a restore, or while the reactor reads its documents in again, it may not find some of them for a while. Masthead deletes and replaces nothing because of that. Whoever needs such a document is told to try again in a minute, and the log names it:

```
[masthead] Document …: the reactor can't find it, and doesn't say that it was deleted. Until it does either, Masthead leaves alone whatever belongs to it
```

If it lasts, look at the reactor's own messages in the log, and restart the Switchboard. The same goes for a document that was erased with the Switchboard's privacy requests: nothing says of it any more that it was deleted. So if a publication is to be erased, delete its drive first, and restart the Switchboard, before you have the rest erased.

## A publication that is gone from the list

Masthead finds its publications by a right that nobody can use, `masthead:publications`. If somebody takes it away from a publication by hand, nobody finds that publication any more. Its documents stay. The log says so at each start, with what to put back into the table `DocumentPermission`. If another publication has got the same address in the meantime, that one keeps it: see below.

## Two publications with one address

Each address belongs to one publication, by a table of Masthead's own. An address stays taken while its publication can't be found, and is free once the publication or its drive is deleted. Two can only share one if they did before the table, or if a publication came back into the list. Then the one that was entered first keeps the address, the admins of the other see a note in Masthead, and the log says:

```
[masthead] Publication …: publication … has its address "…" as well, and had it first. So the address leads there. An admin of this one has to choose another in its settings
```
