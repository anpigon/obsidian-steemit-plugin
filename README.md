# Obsidian Steemit Plugin

Post directly to your Steemit from Obsidian.

## Instructions

- From the plugin settings page, enter your username, then your private **posting** key and select **Save**
- Make sure your Steemit user has the ability to create posts
- Select **Check key** on the plugin settings page to check that the stored key is a posting key of your username
- To publish from more than one account, see [Several accounts](#several-accounts)
- To share the rewards of a post, for example with a co-author, see [Sharing rewards](#sharing-rewards)
- Use the "Publish current note" command to upload the current page to your Steemit website
- Use the "Import post into a new note" command to copy a post into your vault, see [Importing a post](#importing-a-post)
- Use the "Back up all posts of an account" command to save every post of an account as notes, see [Backing up all posts](#backing-up-all-posts)
- Use the "Open published post" command to open the post of the current note in your browser

## Account and network use

Publishing requires a Steemit account and its private posting key. Importing a post and backing up an account do not. The plugin connects to https://api.steemit.com (the Steemit API) to load the community list of the account in the publish window, to look up whether that account already has a post with the permlink in that window (only the username and the permlink are sent), to check that each beneficiary account exists when you publish with beneficiaries (only their names are sent), to publish the post (signed locally with the posting key, the key itself is not sent), to fetch a post when you import it, to list the posts of an account when you back it up (only the account name and the permlink of the last listed post are sent, and nothing before you press the button), and to read an account's public keys so that its posting key can be checked (only the username is sent). That check runs when you enter a key, when you select **Check key**, before the publish window opens, when you choose an account in it, when a key stored by an older version is moved, and when the Keychain has a secret that may hold the key of an account without one, which is looked for when Obsidian starts, when you add an account and before you publish from it. An account that is not in your settings is not looked up in the publish window.

If the note shows images from your vault, the plugin also connects to https://steemitimages.com (the image host of Steemit) when you publish. It sends copies of the images that the publish window lists, without their hidden metadata, your username and a signature made with the posting key, but not the key itself. Nothing is sent there before you press the button, or when you turn off **Upload images**. See [Images](#images).

No telemetry is collected. A footer linking to the plugin is appended to published posts.

## Where your posting key is kept

The plugin needs Obsidian 1.11.4 or later. The key is kept in Obsidian's Keychain (secret storage), outside the vault folder, and `data.json` holds only the names of your accounts and their secrets.

- On a desktop, Obsidian encrypts it with the protection of the operating system when that is available, and stores it unencrypted when it is not.
- Other plugins in the same vault can read it.
- It is kept on this device. Add it on each device you publish from. To remove it, use Keychain in Obsidian's settings. The name of the secret is `steemit-posting-key-` and the username, or `steemit-posting-key` for a key from an older version. A number is added when that name is taken.
- Only a posting key is accepted. Do not use your master password, active key or owner key.

### Checking the key

**Check key** in the settings compares the stored key with its username and tells you what is wrong, if anything. Use it after you change the username or change your keys on Steemit.

The key is also checked before you can publish. With one account, the publish window does not open when there is no such account, or when the key does not belong to the account or is not a posting key. With several accounts, the window opens and tells you what is wrong, and you can choose another account there. When Steem cannot be reached, the plugin says that the key could not be checked, and you can still publish. A valid result is used again for up to 10 minutes, as long as the username and the key stay the same. The plugin never removes a key because of a check.

### Keys from older versions

If you used an older version, the key in `data.json` is checked and copied to the Keychain, and removed from `data.json` after Obsidian has been restarted and still returns it. Copies of the old `data.json` may remain in backups, sync history or git. If your vault was ever in a public repository or shared with someone, change your posting key. If you go back to version 0.4 or earlier after the old value was removed, you have to enter the key again.

## Several accounts

Enter another username under **Add another account** in the settings. The page then lists your accounts. Each has its own posting key, and its row shows whether that key is on this device. One of them is the default account, which you choose with **Set as default**. Category, tags and rewards are the same for all accounts.

The publish window shows the account that will publish, and you can choose another one there. What you typed is kept. The window starts with the account of the note:

1. The account in `steemit-record`, which the plugin saves in the note's properties after publishing.
2. Without a `steemit-record`, the account in `url`, if that is a post on Steemit with the note's `permlink` and the account is in your settings.
3. Otherwise the default account.

If the account of the note is not in your settings, or has no usable key on this device, the window says so and cannot publish until you choose another account. If you choose an account other than that of the note, the window warns you: this creates or changes a post of the chosen account, and the post of the other account stays as it is. Afterwards the note belongs to the account that published it. If the account is removed or its key changes while the window is open, nothing is sent. The same applies when the account or the `steemit-record` of the note changes, for example because the note was published on another device and synced. Then close the window and run the command again.

A link to another note that has a `permlink` but no `url` points to the account of that note, or to the default account if that is unknown. The publish window lists the links that become plain text, the embedded notes whose content is not published, and the links to other files, also images that are not embedded, which are not published. These are hints and do not stop publishing. This covers links written with double brackets, `[[...]]`. Markdown links to files, such as `[text](paper.pdf)`, are not checked.

The list of accounts is in `data.json`, so it can be synced, but the keys are not. An account can say "No key on this device" until you enter its key there.

Removing an account does not delete its key, because the plugin cannot delete a secret. The plugin shows the name of the secret, so that you can remove it under Keychain in Obsidian's settings. If you leave it there and add the account again on the same device, the key is used again. The same applies when you change the username of your only account.

A device with an older version of the plugin (0.6.0 or earlier) knows only the default account. If you change the username there, that username becomes the default account on your other devices too. The other accounts and all keys are kept. If such a device saves its settings before it has received a removal, the removed account can come back in the list. Remove it again; that is enough.

You can go back to one of these versions yourself. It uses the default account and its key once the old value has left `data.json` (see [Keys from older versions](#keys-from-older-versions)). Before that, it may ask you for the key again.

## Sharing rewards

Steem can pay part of the author rewards of a post to other accounts, its beneficiaries. In the publish window, under **Rewards**, select **Add beneficiary** and enter an account and a percentage from 0.01 to 100, with at most two decimals. You can add up to 8. Nobody is added by default, and the rows are not saved in the settings or in the note, so you enter them for each post.

**This cannot be changed after publishing.** Above the buttons, and in **Preview**, the window shows the whole split with your own share, for example `@you 64.5% · @bob 10% · @carol 25.5%`. Read the names: the plugin can tell that an account exists, but not that it is the one you meant.

- The percentages are parts of the author rewards. Curators are paid first.
- Each account must exist. It is looked up when you publish, and nothing is sent when one is missing or cannot be looked up.
- Your own account cannot be a beneficiary, an account can be listed only once, and the total cannot be more than 100%.
- A post that declines its payout cannot have beneficiaries.
- An update neither adds nor changes beneficiaries. The window shows those that the post already has.

## Preview

**Preview** in the publish window shows the title, the tags, where the post goes, and its text as it will be sent, with the footer. Opening it sends nothing to Steem and uploads nothing.

- **Source** is the exact text. An image that is not uploaded yet has no address, so the text shows `⟨address of photo.png⟩` in its place. The name of the file is not sent.
- **Rendered** shows the post with Obsidian's renderer, with the images of your vault in place of those that are not uploaded yet. Steemit can show it differently. **Images from the web are loaded when you select Rendered**, as they are when you read the note, also those that were uploaded to steemitimages.com before.
- Nothing in the post is run: queries and scripts of other plugins, diagrams and formulas are shown as plain text, and so are embedded notes and pages.

## Callouts and highlights

Steemit does not know callouts and `==highlights==`, so the plugin writes them as Markdown that it does. Your note is not changed, and **Preview** shows the result.

- A callout is published as a quote with its title in bold on a line of its own. A callout without a title gets the name of its type, such as `Warning`. The fold sign (`+` or `-`) is left out, and the whole content is published.
- A highlight such as `==text==` is published in bold, because Steemit removes highlights.

Only what Obsidian shows as a callout or a highlight is changed. Code, link addresses, HTML attributes and formulas stay as written, and so does `a == b`. In unusual cases, such as a highlight next to HTML or a formula that is not closed, the plugin can leave the characters as they are.

## Images

Images that a note shows from the vault, such as `![[photo.png]]` or `![My cat](folder/photo.png)`, are uploaded when you publish, and the post gets their addresses. The note keeps its embeds. PNG, JPEG, GIF and WebP images are uploaded.

**Uploaded images are public, and it may not be possible to remove them**, also when the post is not published in the end.

The plugin uploads a copy without the location and other hidden metadata, such as the camera, the date, comments and embedded previews. Your file is not changed, and the picture is not compressed again. The copy keeps what is needed to show it: the colours with the colour profile (without its texts, which can name a person or a computer), the orientation and the animation. What can be seen in the picture stays in it.

- The publish window lists each image that will be uploaded, and nothing is uploaded before you press the button. Images that a Dataview query shows are listed too. Images inside comments and code are left alone.
- Turn off **Upload images** in that window to publish without uploading. The post then has the text of the embeds, and the images do not show.
- Images of other types, such as SVG, and images that cannot be found are listed as not uploaded. So are damaged or incomplete files, and those with an unusual colour profile, because the plugin cannot remove their hidden metadata. These images do not stop the post.
- The name of an uploaded file is not sent, and is not in the post. An image that is not uploaded keeps its embed in the text of the post, with the name. The alt text is the one in the note, as in `![[photo.png|My cat]]`. A size, such as `300`, is left out, and so is a label that is only the name of the file.
- If an upload is tried and fails, the post is not published. A notice names the image and the reason, and tells which images are already public. If the image host may have stored the image all the same, for example after a server error, the notice says that it may already be public. The same applies when the note, one of the images, the post on Steemit, the account or its key changes during the upload.
- The plugin remembers the address of each uploaded image on this device, by its content. When you publish the note again, only new and changed images are uploaded.

Images written as HTML or as a reference, such as `![My cat][cat]`, are not uploaded or listed.

## Importing a post

There are two commands. Neither needs a posting key, and both take the address of a post, such as `https://steemit.com/@author/permlink`.

- **Import post into a new note** asks for the address and creates a note. It works without an open note. The note goes to the folder that Obsidian uses for new notes, and opens in the current tab, or in a new one if that tab is pinned.
- **Import from URL** replaces the text of the open note with the post that its `url` property points to.

In both, the note gets the text of the post and its `category`, `title`, `permlink` and `tags`. A new note also gets its `url`. If the post is one of your accounts, it gets `steemit-record` too, so that publishing the note again updates the post.

The name of a new note is the title of the post, without the characters that file names and links do not allow (`\ / : * ? " < > | # ^ [ ]`), and shortened if it is very long. A post without a usable title gets its permlink as the name. No file is replaced: when the name is taken, a number is added, as in `Title 1`.

## Backing up all posts

**Back up all posts of an account** saves the posts of an account as notes. It needs no posting key and no open note, and it works for any account, also one of another person. The window starts with your default account; enter another name (a leading `@` is fine) if you like. The folder is `Steemit backup` unless you change it, and it is created when needed. `/` is the whole vault.

Each note is made like a new note of [Importing a post](#importing-a-post): the text of the post with its `category`, `title`, `permlink`, `tags` and `url`, and `steemit-record` for your own accounts. No file is replaced or changed.

- **Skipped:** a post that a note in the folder or its subfolders already has in its `url` property, also when you renamed, moved or edited that note. Skipped notes are **not updated**, so later changes of the post on Steem are not in them. To get the current text, use **Import from URL** in the note, which replaces its text.
- A post whose address cannot be written as a `url` gets a `steemit-backup` property instead, so that it is not saved twice. Keep that property.
- **Not included:** comments, reposts, votes and rewards. Images stay as links to where they are now.
- The window shows how many posts are saved, skipped and failed. How many there are in all is not known before the end. At the end it lists the posts that could not be saved.
- **Stop**, closing the window and turning off the plugin end the backup after the post in progress. What is saved stays, and the next run continues from there. Only one backup runs at a time.
- The backup is complete only when the window says so. A list request that fails is tried 3 more times. After that, or after 5 posts in a row that cannot be saved, the backup ends and says that it is not complete.
- The posts are listed 100 at a time, one request after the other, with a second between them.

## Updating a post

The publish window looks up the permlink and tells you what will happen. The check runs again when you press the button, and nothing is sent if its result has changed.

The window looks for a post of the account that it shows.

- **Publish**: you have no post with this permlink, so a new one is created. You can choose its community, also when the note or the settings already have a category.
- **Update**: you already have a post with this permlink. The window links to it, and its title, text and tags are replaced. The community or main tag, the rewards and the [beneficiaries](#sharing-rewards) of the post stay as they are, and so does metadata that other apps have set, such as the thumbnail.
- **Publish anyway** or **Update anyway**: the window shows a warning. For example, the note was published from another account, the check failed, so it is not known whether the post exists, the post may include private text, or the post that was published from this note was not found. That post may have been removed, or published only moments ago, so publishing creates a new post or replaces it. Because Steem does not let an update change the community, the window then keeps the `category` of the note, if it has one.

After publishing, the plugin saves a short fingerprint of the post in the note's `steemit-record` property. If the post on Steemit was changed since then, for example on the website, the window warns you that those changes will be lost. Without the property there is no such warning. Importing a post of one of your accounts renews it, and **Import from URL** removes it when you import a post of someone else. If the properties cannot be saved after publishing, a notice names the account that published and links to the post. It stays until you click it, so that you can correct the note.

## The address of a post

After publishing, the notice links to the post, and its address is saved as `url` in the note's properties. If you publish the note again under a new permlink, a `url` that points to its previous post changes to the new address. The plugin finds the previous post in `steemit-record`. Any other `url` stays as it is, for example the address of another site. If it points to another Steemit post, a notice tells you.

**Open published post** opens the `url` of the note if it is a Steemit post, and otherwise the post with the note's `permlink` in the account of the note, or in the default account if that is unknown (see [Several accounts](#several-accounts)).

## Plugin Options

- In the front matter you can specify various meta-data for your post:
  - Categories and tags can be slugs or IDs.
  - Specify the "permlink" if you want a specific URL for your post.

### Example Front Matter:

```yml
---
title: this-is-a-title
permlink: this-is-a-permlink
category: hive-137029
tags: kr-dev steemit
---
```

### Commenting

Text surrounded by HTML comment tags (see below), will be ignored and not published to Steemit. Handy if there are bits you want to exclude from Steemit but keep in the same Obsidian markdown file.

```plaintext
%%
This is a multi-line
comment, cool!
%%
```

```plaintext
%% This is an in-line comment. %%
```

Dataview also reads the fields, tags and links inside comments. If a Dataview query in your post may show one of them, the publish window tells you which field and note it is before you publish. The check goes by name, so it can also warn about text that is not private.

For this check, the plugin reads all notes in your vault, but only when you publish a note that has a Dataview query. The check runs on your device, and the names it finds are not sent anywhere.
