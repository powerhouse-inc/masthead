# Running Masthead

## Backups

Restore the Switchboard's databases, all of them. Never rebuild a Switchboard of Masthead by syncing its documents from another reactor.

- **There are two, and they belong together.** The documents are in the one that `PH_REACTOR_DATABASE_URL` names, and Masthead's own tables in the one of `DATABASE_URL`. Without these variables they are two folders of the Switchboard. Back up both at the same moment, and restore both from the same moment.
- **Images and videos are in neither of them.** With `PH_ATTACHMENT_STORAGE=s3` they are in your bucket. Without it, and with Postgres, the Switchboard puts them into the system's temporary folder (`reactor-attachments`), where a restart of the computer can delete them. So use a bucket in production, and back it up as well. Without Postgres they are in the folder `attachments` beside the database.
- **Keep the Switchboard's own key,** `.ph/.keypair.json`, or `PH_RENOWN_PRIVATE_KEY` if you set that. All publications belong to it, and no other key can change them. With a new one, Masthead refuses to run and says which key is missing.
- **Keep the key of the channels' secrets,** `PH_WORKFLOWS_SECRETS_MASTER_KEY`, apart from the backup. If it isn't set, it is in the file `.ph/secrets.key`. Without it, every channel has to be connected again, and a publication's own AI key has to be entered again.
- **Make sure that nothing is published meanwhile.** Nobody can tell from a backup what went out after it. Such posts may look scheduled again, and would go out twice. So turn publishing off before you restore, and look at the channels before you turn it on again.
- **The history would no longer be what it was.** Before a post goes out, Masthead checks that everything in it still counts as it did when it came. A reactor that gets a post before the publication's groups refuses its operations at first and accepts them later. To Masthead that looks like a history that was changed, so it would refuse to publish honest posts, for good.
- **Not everything is in the documents.** Who may open a drive, which posts are Masthead's, the keys of the channels and what was sent are in Masthead's own tables and in those of the Switchboard.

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
