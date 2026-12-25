# Obsidian Steemit Plugin

Post directly to your Steemit from Obsidian.

## Instructions

- From the plugin settings page, enter your username, then your private **posting** key and select **Save**
- Make sure your Steemit user has the ability to create posts
- Verify your settings are working from the plugin settings page
- Use the "Publish current note" command to upload the current page to your Steemit website

## Account and network use

Publishing requires a Steemit account and its private posting key. Importing a post from a URL does not. The plugin connects to https://api.steemit.com (the Steemit API) to load the user's community list when the publish dialog opens, to publish the post (signed locally with the posting key, the key itself is not sent), to fetch a post when importing from a URL, and to read your account's public keys so that a key you enter (or one stored by an older version) can be checked to be your posting key (only the username is sent). No telemetry is collected. A footer linking to the plugin is appended to published posts.

## Where your posting key is kept

The plugin needs Obsidian 1.11.4 or later. The key is kept in Obsidian's Keychain (secret storage), outside the vault folder, and `data.json` holds only the name of the secret.

- On a desktop, Obsidian encrypts it with the protection of the operating system when that is available, and stores it unencrypted when it is not.
- Other plugins in the same vault can read it.
- It is kept on this device. Add it on each device you publish from. To remove it, use Keychain in Obsidian's settings.
- Only a posting key is accepted. Do not use your master password, active key or owner key.

If you used an older version, the key in `data.json` is checked and copied to the Keychain, and removed from `data.json` after Obsidian has been restarted and still returns it. Copies of the old `data.json` may remain in backups, sync history or git. If your vault was ever in a public repository or shared with someone, change your posting key. If you go back to an older version after the old value was removed, you have to enter the key again.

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
