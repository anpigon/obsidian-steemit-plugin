# Changelog

All notable changes to this project will be documented in this file. See [standard-version](https://github.com/conventional-changelog/standard-version) for commit guidelines.

## [0.10.0](https://github.com/anpigon/obsidian-steemit-plugin/compare/0.9.3...0.10.0) (2026-12-31)


### Features

* callouts are published as quotes with a bold title, and `==highlights==` as bold text ([#93](https://github.com/anpigon/obsidian-steemit-plugin/pull/93)). Before, Steemit showed the raw characters, such as `[!note]` and `==`. A folded callout is published with its whole content. The note is not changed.
* the publish window lists what a post loses from the links of its note ([#94](https://github.com/anpigon/obsidian-steemit-plugin/pull/94)): links that become plain text, embedded notes whose content is not published, and links to other files. These are hints and do not stop publishing.

### Bug Fixes

* a link to a note with an empty `permlink` and no `url` is published as plain text ([#94](https://github.com/anpigon/obsidian-steemit-plugin/pull/94)). Before, it became a broken link.

### Known limits

* in unusual places, such as next to HTML or a formula that is not closed, a callout or highlight can stay as written
* for some lines that mix quotes, lists and indentation, Obsidian shows code but the plugin does not recognise it. Double brackets and `==` there are still converted, and an embedded image can be uploaded. Look at the preview before you publish.
* in a list, a line with `$$` that is not closed directly below a callout title can turn the text after it into a formula
* links in Markdown form, such as `[text](Other%20note.md)`, are not converted, and the publish window does not list them

## [0.9.3](https://github.com/anpigon/obsidian-steemit-plugin/compare/0.9.2...0.9.3) (2026-12-29)


### Bug Fixes

* a `dataview` query in a quote or callout is run, and its result stays in the quote ([#88](https://github.com/anpigon/obsidian-steemit-plugin/pull/88)). Before, it failed with a notice.
* the whole result of a `dataview` query in a list keeps the indent of its block ([#88](https://github.com/anpigon/obsidian-steemit-plugin/pull/88)). Before, only the first line did, so the rest could leave the list item.
* a `dataview` block indented by four spaces or a tab directly below a paragraph stays as written, as in Obsidian ([#88](https://github.com/anpigon/obsidian-steemit-plugin/pull/88)). Before, it was run.

### Known limits

* a `dataview` block that is not closed inside its quote stays as written, although Obsidian runs it
* a `dataview` block below a paragraph is still run when it contains `%%`, so that a comment in it is not published
* when a comment is not closed in the quote or list where it opened, text after it that Obsidian shows can be left out as well. Look at the preview when the notice about an unclosed comment appears.
* hidden text can still be published when a quote directly below a list item opens a `%%` comment and a line with a space and a tab closes it
* for some lines that mix quotes, lists and indentation, Obsidian shows code but the plugin does not recognise it. Double brackets there are still converted, and an embedded image can be uploaded.

## [0.9.2](https://github.com/anpigon/obsidian-steemit-plugin/compare/0.9.1...0.9.2) (2026-12-29)


### Bug Fixes

* a `%%` comment on a line indented with one to three spaces and a tab is no longer published ([#81](https://github.com/anpigon/obsidian-steemit-plugin/pull/81))
* text that Obsidian hides after some `%%` comments over several lines is no longer published ([#85](https://github.com/anpigon/obsidian-steemit-plugin/pull/85)). This happened when a comment opened in a quote or list ended outside it, or seemed to open on an indented line directly below a paragraph. The rest of the note is now left out, with a notice.
* a `dataview` example inside indented code stays as written ([#82](https://github.com/anpigon/obsidian-steemit-plugin/pull/82)). Before, it was run as a query. Images in indented code after a query result are no longer uploaded.
* indented code with a `%%` comment at the start of a note stays code ([#77](https://github.com/anpigon/obsidian-steemit-plugin/pull/77)). The publish window warns that the comment will be public.
* a note with only a `%%` comment and a line break is refused with "Content is empty." ([#82](https://github.com/anpigon/obsidian-steemit-plugin/pull/82))

### Known limits

* when a comment is not closed in the quote or list where it opened, text after it that Obsidian shows can be left out as well. Look at the preview when the notice about an unclosed comment appears.
* hidden text can still be published when a quote directly below a list item opens a `%%` comment and a line with a space and a tab closes it
* a `dataview` query in a quote is not run and shows a notice ([#84](https://github.com/anpigon/obsidian-steemit-plugin/issues/84))
* for some lines that mix quotes, lists and indentation, Obsidian shows code but the plugin does not recognise it. Double brackets there are still converted, and an embedded image can be uploaded.

## [0.9.1](https://github.com/anpigon/obsidian-steemit-plugin/compare/0.9.0...0.9.1) (2026-12-28)


### Bug Fixes

* a note without properties that starts with indented code keeps the indent of its first line ([#74](https://github.com/anpigon/obsidian-steemit-plugin/pull/74)). Before, that line was published as normal text, and an image embedded in it could be uploaded.
* more code in and next to quotes is recognised ([#70](https://github.com/anpigon/obsidian-steemit-plugin/pull/70)), ([#72](https://github.com/anpigon/obsidian-steemit-plugin/pull/72)). Double brackets there are published as written, and images there are not uploaded.
* the display text of a link keeps everything after the first pipe ([#70](https://github.com/anpigon/obsidian-steemit-plugin/pull/70)). Before, `[[Note|a | b]]` lost the part after the second pipe.

### Known limits

* for some lines that mix quotes, lists and indentation, Obsidian shows code but the plugin does not recognise it. Double brackets there are still converted, and an embedded image can be uploaded. Look at the preview before you publish such a note.
* when the indented code at the start of a note contains a `%%` comment, its first line is still published as normal text

## [0.9.0](https://github.com/anpigon/obsidian-steemit-plugin/compare/0.8.0...0.9.0) (2026-12-27)


### Features

* **Import post into a new note** creates a note from the address of a post ([#51](https://github.com/anpigon/obsidian-steemit-plugin/pull/51)). No open note is needed, and no file is replaced: a name that is taken gets a number.
* **Back up all posts of an account** saves every post of an account as notes in a folder ([#52](https://github.com/anpigon/obsidian-steemit-plugin/pull/52)). It needs no posting key. You can stop it, and the next run continues.
* you can share the rewards of a post with up to 8 other accounts ([#54](https://github.com/anpigon/obsidian-steemit-plugin/pull/54)). Select **Add beneficiary** in the publish window. This cannot be changed after publishing, so the window and the preview show the final split first.

### Bug Fixes

* double brackets in code blocks and inline code are published as written ([#64](https://github.com/anpigon/obsidian-steemit-plugin/pull/64)). Before, shell code such as `if [[ -f notes.txt ]]` lost its brackets.
* only `dataview` blocks are run as Dataview queries ([#61](https://github.com/anpigon/obsidian-steemit-plugin/pull/61)). A `dataviewjs` block stays in the post as it is.
* **Import from URL** works for a post with broken metadata ([#51](https://github.com/anpigon/obsidian-steemit-plugin/pull/51)), and keeps tags that are a single number ([#61](https://github.com/anpigon/obsidian-steemit-plugin/pull/61))
* after a server error during an image upload, the message says that the image may already be public ([#64](https://github.com/anpigon/obsidian-steemit-plugin/pull/64))

### Known limits

* a backup leaves out comments and reposts, and images stay as links. A post that is already saved is skipped, so later changes of it are not in the backup.
* beneficiaries are not saved in the note or the settings, and an update of a post does not change them
* for some lines that mix quotes and indentation, Obsidian shows code but the plugin does not recognise it. Double brackets there are still converted.

## [0.8.0](https://github.com/anpigon/obsidian-steemit-plugin/compare/0.7.0...0.8.0) (2026-12-26)


### Features

* images from your vault are uploaded to steemitimages.com when you publish, and the post shows them ([#48](https://github.com/anpigon/obsidian-steemit-plugin/pull/48)). PNG, JPEG, GIF and WebP images are supported. The publish window lists the images first, and you can turn off **Upload images** there. Your note is not changed. **Uploaded images are public, and it may not be possible to remove them.**
* the uploaded copy of an image has no location, camera data or other hidden metadata, and the name of the file is not sent ([#48](https://github.com/anpigon/obsidian-steemit-plugin/pull/48))
* **Preview** in the publish window shows the text exactly as it will be sent, and how the post will look ([#49](https://github.com/anpigon/obsidian-steemit-plugin/pull/49)). It sends and uploads nothing.

### Changes

* **Upload images** is on by default. Earlier versions published embeds such as `![[photo.png]]` as text.
* nothing is published if an upload fails, or if the note or one of its images changes during the upload. The message names the images that are already public.

### Known limits

* images written as HTML or as a reference, such as `![My cat][cat]`, are not uploaded or listed
* SVG and other types, damaged files, and images with an unusual colour profile are not uploaded. The publish window shows the reason.
* the plugin remembers the address of an uploaded image on this device. If the image disappears from steemitimages.com, it is not uploaded again unless the file changes.
* the preview uses Obsidian's renderer, so Steemit can show the post differently. Queries, scripts, diagrams and formulas are shown as text.
* a preview that you open while the plugin still checks for an existing post is not updated when the check ends

## [0.7.0](https://github.com/anpigon/obsidian-steemit-plugin/compare/0.6.0...0.7.0) (2026-12-26)


### Features

* you can keep several accounts in the settings, each with its own posting key, and choose a default account ([#42](https://github.com/anpigon/obsidian-steemit-plugin/pull/42)). Your current account and its key are carried over.
* the publish window shows the account that will publish, and you can choose another one there ([#43](https://github.com/anpigon/obsidian-steemit-plugin/pull/43)). It starts with the account that the note was published from, and warns you before you publish the note from another account. If the account of the note is not in the settings, or has no usable key on this device, you cannot publish until you choose another one.

### Changes

* links to other notes and **Open published post** use the account of the note instead of always the default account ([#43](https://github.com/anpigon/obsidian-steemit-plugin/pull/43))
* **Import from URL** treats a post of any account in your settings as your own. Importing a post of someone else removes the `steemit-record` property from the note, because it no longer describes the note.
* nothing is sent if the account, its key or the published state of the note changes while the publish window is open
* the publish window opens without waiting for your communities, and adds them when they arrive

### Bug Fixes

* you can choose the community of a new post in the publish window, also when the note or the settings already have a category ([#44](https://github.com/anpigon/obsidian-steemit-plugin/pull/44)). The community of a published post still cannot be changed.

### Known limits

* category, tags and rewards in the settings are the same for all accounts
* keys in the Keychain are not synced, so enter the key of each account on each device you publish from. A key that a version before 0.5.0 stored in `data.json` stays there, and is synced with that file, until it has been moved to the Keychain.
* removing an account does not delete its key. The plugin shows the name of the secret, so that you can remove it under Keychain in Obsidian's settings.
* a device with version 0.6.0 or earlier knows only the default account

## [0.6.0](https://github.com/anpigon/obsidian-steemit-plugin/compare/0.5.3...0.6.0) (2026-12-26)


### Features

* the publish window tells you whether you are about to create a new post or update one that you already have ([#40](https://github.com/anpigon/obsidian-steemit-plugin/pull/40)). It warns you when the post was changed on Steemit since you last published the note, and when it could not check. Earlier versions replaced an existing post with the same permlink without telling you.
* the message after publishing links to the post, its address is saved in the note as `url`, and the new command **Open published post** opens it ([#40](https://github.com/anpigon/obsidian-steemit-plugin/pull/40)). If you publish the note again under a new permlink, a `url` that points to the previous post changes with it. Any other `url` is kept.
* **Check key** in the settings tells you whether the stored key is a valid posting key of your account, and what is wrong if it is not ([#39](https://github.com/anpigon/obsidian-steemit-plugin/pull/39))

### Changes

* the key is checked before the publish window opens ([#39](https://github.com/anpigon/obsidian-steemit-plugin/pull/39)). The window does not open with an active or owner key, or with a key of another account. If Steem cannot be reached, you can still publish.
* an update keeps the community or main tag and the rewards of the post, and metadata that other apps have set
* a note cannot be published a second time while the first request is still running
* publishing adds a `steemit-record` property to the note. It holds the address and a short fingerprint of the post, and is needed for the warning about changes on Steemit.

### Known limits

* the thumbnail of a post may stay the same after an update that changes the first picture
* if Steem never answers a publish request, that note cannot be published again until you reload the plugin
* a change made on Steemit in the moment between the last check and the update is not noticed

## [0.5.3](https://github.com/anpigon/obsidian-steemit-plugin/compare/0.5.2...0.5.3) (2026-12-25)


### Bug Fixes

* the publish window warns you when a Dataview query in your post may show a field, tag or link that is written inside a private `%%` comment ([#25](https://github.com/anpigon/obsidian-steemit-plugin/pull/25)). It names the field and the note, and you can cancel or choose **Publish anyway**. Earlier versions published such text without a warning, so check your earlier posts if you publish notes with Dataview queries.

### Known limits

* the check goes by name, so it can also warn about text that is not private
* `FROM #tag` and `file.inlinks` can reveal that a note has a hidden tag or link. There is no warning for that.

## [0.5.2](https://github.com/anpigon/obsidian-steemit-plugin/compare/0.5.1...0.5.2) (2026-12-24)


### Changes

* the unmaintained `dsteem` library is replaced with a small signer of the plugin's own, built on the `@noble` cryptography packages ([#21](https://github.com/anpigon/obsidian-steemit-plugin/pull/21)). This removes the `elliptic` package, which has a security advisory without a fix, and makes the plugin about 80% smaller. Your settings, stored key and posts do not change.
* a post is sent once and is never resent automatically. If the result is unknown, the message says that the post may already have been published, so check your blog before you try again.
* when Steem refuses a post, or a post or your account cannot be read, the error is shown right away instead of after repeated attempts

## [0.5.1](https://github.com/anpigon/obsidian-steemit-plugin/compare/0.5.0...0.5.1) (2026-12-23)


### Bug Fixes

* private `%%` comments that a Dataview query pulls in from your notes are no longer published ([#19](https://github.com/anpigon/obsidian-steemit-plugin/pull/19)). If you publish notes with Dataview queries, check your earlier posts.
* `$$`, `$&` and similar text in Dataview results and link titles is published as written
* the publish window always shows where the post goes, including a category from the note that is not in your community list
* the community list follows the username after it is changed
* errors from the Steem API show their message instead of `[object Object]`

### Features

* the plugin's settings appear in Obsidian's settings search (Obsidian 1.13 or later) ([#18](https://github.com/anpigon/obsidian-steemit-plugin/pull/18))

### Known limits

* Dataview gives no sign that a field such as `key:: value` was written inside a comment block. If a query asks for that field, its value is published.

## [0.5.0](https://github.com/anpigon/obsidian-steemit-plugin/compare/0.4.6...0.5.0) (2026-12-23)


### ⚠ Action required

* Obsidian 1.11.4 or later is required. Older versions of Obsidian stay on 0.4.6.
* The posting key moves from `data.json` to Obsidian's Keychain, which is kept on each device. Enter the key again on your other devices.
* If your vault was ever in a public repository or shared with someone, change your posting key. Copies of the old `data.json` may remain in backups, sync history or git.

### Features

* keep the posting key in Obsidian's Keychain, outside the vault, and remove the old value from `data.json` once the key is read back after a restart ([#14](https://github.com/anpigon/obsidian-steemit-plugin/pull/14))
* check that a new key is the account's posting key before it is saved, and warn when the stored key is an active or owner key

### Bug Fixes

* a stored key is no longer broken by editing the key box in the settings

### Documentation

* describe where the posting key is kept and the added account lookup in the README

### [0.4.6](https://github.com/anpigon/obsidian-steemit-plugin/compare/0.4.5...0.4.6) (2026-12-23)


### Bug Fixes

* keep `%%` comments out of the published post wherever they are in the note, and leave `%%` inside code as it is ([#12](https://github.com/anpigon/obsidian-steemit-plugin/pull/12))
* show a notice before the publish window when a `%%` comment is never closed; everything after it is left out of the post
* keep the note as it is when the post to import does not exist or its URL cannot be read
* import from URLs without a category, such as `https://steemit.com/@author/permlink`
* remove the properties block from the post in notes with Windows line endings
* ignore empty tags

### Documentation

* name anpigon as the copyright holder in the license ([#11](https://github.com/anpigon/obsidian-steemit-plugin/pull/11))

### [0.4.5](https://github.com/anpigon/obsidian-steemit-plugin/compare/0.4.4...0.4.5) (2026-12-23)


### ⚠ Action required

* The ids of both commands changed, so custom hotkeys for "Publish current note" and "Import from URL" must be assigned again.

### Bug Fixes

* follow current Obsidian plugin guidelines ([#8](https://github.com/anpigon/obsidian-steemit-plugin/pull/8))
* keep unrelated and empty properties, and list-style tags, when a published note is updated
* report a failed note update separately from a failed publish
* cancel an import instead of overwriting a note that was edited in the meantime

### Documentation

* describe account requirements and network use in the README

### [0.4.4](https://github.com/anpigon/obsidian-steemit-plugin/compare/0.4.3...0.4.4) (2024-06-27)


### Features

* **constants.ts:** add new 'tags' property to DEFAULT_SETTINGS object in constants file ([e4afc90](https://github.com/anpigon/obsidian-steemit-plugin/commit/e4afc901110b345d0164315885f27326fba1d62a))

### [0.4.3](https://github.com/anpigon/obsidian-steemit-plugin/compare/0.4.2...0.4.3) (2024-06-27)


### Features

* **encrypt:** add isEncrypted method to check if a string is encrypted ([a5dcbe1](https://github.com/anpigon/obsidian-steemit-plugin/commit/a5dcbe1720df11f27a2a149fc479e8dc6cf25af3))
* **settings:** add defaultTags setting to SteemitPluginSettings and corresponding UI component ([f7822f7](https://github.com/anpigon/obsidian-steemit-plugin/commit/f7822f7162d773fe03d1bf47ef1558a9aeed219d))
* **SubmitConfirmModal:** add default tags and placeholder to dropdown for better user experience ([7048069](https://github.com/anpigon/obsidian-steemit-plugin/commit/704806901ada24deb9f16b55d6f8ac117f1711a1))


### Bug Fixes

* **encrypt.ts:** update crypto.scryptSync to use Buffer.from for key encryption ([486d1f1](https://github.com/anpigon/obsidian-steemit-plugin/commit/486d1f1f053d623a9621a71606bc67eed06c44d6))
* **encrypt.ts:** update encryption key retrieval to use process.env.ENCRYPTION_KEY and add error handling ([9deafee](https://github.com/anpigon/obsidian-steemit-plugin/commit/9deafee09580cde41bb6babb3b5a7b889767405b))
* **settings.ts:** rename setting key from appName to category for consistency and accuracy ([ab76b61](https://github.com/anpigon/obsidian-steemit-plugin/commit/ab76b61867015daebd72f596afee4e33b0f31d9f))
* **SubmitConfirmModal:** fix default tags initialization to use plugin settings ([b9a5dd7](https://github.com/anpigon/obsidian-steemit-plugin/commit/b9a5dd7704fd56314ee4be1c254ee120d3063a7a))
* **SubmitConfirmModal:** fix typo in Record type parameter name from 'a' to 'acc' ([dd580e3](https://github.com/anpigon/obsidian-steemit-plugin/commit/dd580e34720568375bdda51b17382d14e13b1cb3))
* **SubmitConfirmModal:** handle errors when fetching community categories and publishing posts ([95b038c](https://github.com/anpigon/obsidian-steemit-plugin/commit/95b038c56e7c630e7e37c6b45f9a0df7ea21b187))

### [0.4.2](https://github.com/anpigon/obsidian-steemit-plugin/compare/0.4.1...0.4.2) (2024-03-29)


### Bug Fixes

* query parameter in publisher.ts ([aee9d72](https://github.com/anpigon/obsidian-steemit-plugin/commit/aee9d725eaf5452e4f31f2960de1de01869eb380))

### [0.4.1](https://github.com/anpigon/obsidian-steemit-plugin/compare/0.4.0...0.4.1) (2024-03-29)

## [0.4.0](https://github.com/anpigon/obsidian-steemit-plugin/compare/0.1.8...0.4.0) (2024-03-29)


### Features

* 보상옵션 ([32dbc92](https://github.com/anpigon/obsidian-steemit-plugin/commit/32dbc92bf2c3e93684abaa31783f723d80f777aa))
* Added Dataview Rendering Feature ([#2](https://github.com/anpigon/obsidian-steemit-plugin/issues/2)) ([28ff0a7](https://github.com/anpigon/obsidian-steemit-plugin/commit/28ff0a77c8446dbf67bf37e7333773c9a5b1459d))
* **constants.ts:** add DEFAULT_FOOTER constant to store default footer text for posts ([fff04fe](https://github.com/anpigon/obsidian-steemit-plugin/commit/fff04fe3773a1925a220ee60e7e8f0b60474cfef))
* **manifest-beta.json:** add manifest file for beta version of the Steemit plugin ([c2f8ebe](https://github.com/anpigon/obsidian-steemit-plugin/commit/c2f8ebeccfc7e42c68dfd685126066e9686e26d7))


### Bug Fixes

* **main.ts:** change method name from newPost to publishPost in SteemitPlugin class to improve clarity and semantics ([c06ad57](https://github.com/anpigon/obsidian-steemit-plugin/commit/c06ad574298099957a5c8332bf52bb9b97a7b70f))
* **main.ts:** change private variable name from #settings to _settings for consistency and improve readability ([7ad0a6a](https://github.com/anpigon/obsidian-steemit-plugin/commit/7ad0a6ad1ff825c713db013bb3c95caf1715dcc2))
* **main.ts:** import FrontMatterCache from 'obsidian' to resolve compilation error ([2d94c08](https://github.com/anpigon/obsidian-steemit-plugin/commit/2d94c0815d0eac425e1bf81f6cdd4e3e2fa3902b))
* **main.ts:** import missing functions from utils file to avoid undefined errors ([1cd7391](https://github.com/anpigon/obsidian-steemit-plugin/commit/1cd73914c414d87355ac760b310e3bad43b3e714))
* **main.ts:** import safeStorage from window.electron.remote.safeStorage to fix undefined error ([51859b1](https://github.com/anpigon/obsidian-steemit-plugin/commit/51859b12c1aa6f543db063899c2a674be4f17f18))
* **main.ts:** import SteemitPostOptions from types to fix missing type error ([b2490cc](https://github.com/anpigon/obsidian-steemit-plugin/commit/b2490cc32b5ce1480d87c5349616c0003ac58ce3))
* **main.ts:** remove unused import and variable declaration to improve code readability and maintainability ([2ef9d4d](https://github.com/anpigon/obsidian-steemit-plugin/commit/2ef9d4d8f3ea5d486b238ee2fe5d38b1aa0c0fd1))
* **settings.ts:** change nullish coalescing operator (??) to logical OR operator (||) for setting default values in text inputs ([652626a](https://github.com/anpigon/obsidian-steemit-plugin/commit/652626a4f12212fb6b162abf1b3776a106ea2d45))
* **settings.ts:** fix saveSettings method to correctly handle saving settings and only save if the value has changed ([34dcb83](https://github.com/anpigon/obsidian-steemit-plugin/commit/34dcb83f8eab72cc7fc0b7dec5e0f538a3827d62))
* **settings.ts:** refactor createSetting method to improve readability and maintainability ([e312158](https://github.com/anpigon/obsidian-steemit-plugin/commit/e312158290f32f44f1f0c22587f8c3ded119a463))
* **settings.ts:** remove 'password' type from CreateSettingArgs interface and replace it with 'text' type with isSecret flag to improve semantics and security ([37ea005](https://github.com/anpigon/obsidian-steemit-plugin/commit/37ea005902d3d0b462bd0bfc26851626fe4c0c00))
* **settings.ts:** remove unused defaultAppName variable ([6325e78](https://github.com/anpigon/obsidian-steemit-plugin/commit/6325e7880d808517ee99d5139833b8212a16f26d))
* **steemit-client.ts:** fix createPrivateKey method to correctly decrypt the password before creating the private key ([0273626](https://github.com/anpigon/obsidian-steemit-plugin/commit/027362673c4dbf75d8d6194a3265d85f659b75b0))
* **steemit-client.ts:** fix import order to follow convention and improve readability ([d64fc52](https://github.com/anpigon/obsidian-steemit-plugin/commit/d64fc52296841a876d70006e301e5a8536bb2ec0))
* **steemit-client.ts:** handle case where post tags are undefined in createTags method ([236c198](https://github.com/anpigon/obsidian-steemit-plugin/commit/236c19883590cc3f4b283311bc859a7965734b7b))
* **steemit-client.ts:** refactor setRewardTypeOptions method to improve readability and maintainability ([1393c19](https://github.com/anpigon/obsidian-steemit-plugin/commit/1393c199b8ac62117d18a3b2464cc603ddea2131))
* **steemit-client.ts:** remove unnecessary line break in constructor parameters for better code readability ([375ee4e](https://github.com/anpigon/obsidian-steemit-plugin/commit/375ee4ef3f7f726d29a055132858ae0a32075204))
* **steemit-client.ts:** replace hardcoded Steem RPC server URL with a constant array of server URLs for flexibility and future expansion ([2131189](https://github.com/anpigon/obsidian-steemit-plugin/commit/2131189ef528c0097d5b1c60dd3dd7cf65688b9a))
* **submit_confirm_modal.ts:** add optional parameter 'category' to the 'getCommunityCategories' method to allow filtering by category ([10e0de9](https://github.com/anpigon/obsidian-steemit-plugin/commit/10e0de91665b7f5cdedaeb4542f0de8f4a11a2c9))
* **submit_confirm_modal.ts:** add validation checks for required fields before submitting the form ([6a17931](https://github.com/anpigon/obsidian-steemit-plugin/commit/6a179317cea6a4cf560fd881b55636579d8fa675))
* **submit_confirm_modal.ts:** fix default category value to be an empty string instead of '0' to improve semantics ([63fa69b](https://github.com/anpigon/obsidian-steemit-plugin/commit/63fa69b88bc212604397007e565b11a499ca46a9))
* **submit_confirm_modal.ts:** fix handleSubmit() method to correctly validate required fields before submitting ([587b04c](https://github.com/anpigon/obsidian-steemit-plugin/commit/587b04c135a9be76cc858867355e5b4cfd7e16f7))
* **submit_confirm_modal.ts:** fix reference to plugin variable to use this.plugin for consistency ([eb49253](https://github.com/anpigon/obsidian-steemit-plugin/commit/eb492537c06d2e3cb4017b1d318472abed498689))
* **submit_confirm_modal.ts:** refactor handleSubmit() method to use a separate validateRequiredFields() method for better code organization and reusability ([42e1608](https://github.com/anpigon/obsidian-steemit-plugin/commit/42e16082e22a4a86ca9cb094dfac30b87e3a81f4))
* **submit_confirm_modal.ts:** refactor initializePostOptions method to simplify code and improve readability ([92c3d4b](https://github.com/anpigon/obsidian-steemit-plugin/commit/92c3d4b18d27468b2c5c888742b93f8711119f7c))

### [0.3.7](https://github.com/anpigon/obsidian-steemit-plugin/compare/0.3.6...0.3.7) (2024-01-24)

### [0.3.6](https://github.com/anpigon/obsidian-steemit-plugin/compare/0.3.5...0.3.6) (2024-01-17)

### [0.3.5](https://github.com/anpigon/obsidian-steemit-plugin/compare/0.3.4...0.3.5) (2023-12-29)


### Bug Fixes

* **main.ts:** import missing functions from utils file to avoid undefined errors ([69e98e3](https://github.com/anpigon/obsidian-steemit-plugin/commit/69e98e3acd2d6c6d82a1a0e50f793bd0851d7ba4))
* **main.ts:** import SteemitPostOptions from types to fix missing type error ([32edcfe](https://github.com/anpigon/obsidian-steemit-plugin/commit/32edcfe11072f1873a905af4e14e215994a1d921))
* **steemit-client.ts:** fix createPrivateKey method to correctly decrypt the password before creating the private key ([9ee652d](https://github.com/anpigon/obsidian-steemit-plugin/commit/9ee652d972b5d50d0504bbf2a91bb02ec87340e9))
* **steemit-client.ts:** handle case where post tags are undefined in createTags method ([2f10356](https://github.com/anpigon/obsidian-steemit-plugin/commit/2f1035674c9143b3dc220798020a143ae88695fd))
* **steemit-client.ts:** refactor setRewardTypeOptions method to improve readability and maintainability ([2efbc5c](https://github.com/anpigon/obsidian-steemit-plugin/commit/2efbc5cd8fe2093d98270b16f2155adbdd0efeae))

### [0.3.4](https://github.com/anpigon/obsidian-steemit-plugin/compare/0.3.3...0.3.4) (2023-12-29)


### Bug Fixes

* **main.ts:** change method name from newPost to publishPost in SteemitPlugin class to improve clarity and semantics ([b735db1](https://github.com/anpigon/obsidian-steemit-plugin/commit/b735db198f495869858cd4f02439fcbfff87d12a))
* **main.ts:** change private variable name from #settings to _settings for consistency and improve readability ([70ff017](https://github.com/anpigon/obsidian-steemit-plugin/commit/70ff017e5966d4e812ee3c467a0c44f95f925061))
* **steemit-client.ts:** fix import order to follow convention and improve readability ([c92bce3](https://github.com/anpigon/obsidian-steemit-plugin/commit/c92bce330a66a79ad3f258adb47f6922bfd6ce47))

### [0.3.3](https://github.com/anpigon/obsidian-steemit-plugin/compare/0.3.2...0.3.3) (2023-12-29)


### Bug Fixes

* **settings.ts:** fix saveSettings method to correctly handle saving settings and only save if the value has changed ([546ed3e](https://github.com/anpigon/obsidian-steemit-plugin/commit/546ed3efe65ac33e935743b0004d00afa0798589))
* **settings.ts:** refactor createSetting method to improve readability and maintainability ([d1c8c8a](https://github.com/anpigon/obsidian-steemit-plugin/commit/d1c8c8a178e5f5a9e98d21b8e27cf9ca0a83abb8))
* **settings.ts:** remove 'password' type from CreateSettingArgs interface and replace it with 'text' type with isSecret flag to improve semantics and security ([699ca46](https://github.com/anpigon/obsidian-steemit-plugin/commit/699ca46777e1173e1fd1b8afaaf9a9a94345fc71))
* **submit_confirm_modal.ts:** add validation checks for required fields before submitting the form ([ef1b405](https://github.com/anpigon/obsidian-steemit-plugin/commit/ef1b405c5587df7350df605d7568f8d5243ecfcd))
* **submit_confirm_modal.ts:** fix default category value to be an empty string instead of '0' to improve semantics ([97203b9](https://github.com/anpigon/obsidian-steemit-plugin/commit/97203b9e07fabd6423c36c04303420fdbb3df4ae))
* **submit_confirm_modal.ts:** fix handleSubmit() method to correctly validate required fields before submitting ([d4874f5](https://github.com/anpigon/obsidian-steemit-plugin/commit/d4874f5ff2c71028c3446dcdea708b54bd01d44d))
* **submit_confirm_modal.ts:** fix reference to plugin variable to use this.plugin for consistency ([4a2a562](https://github.com/anpigon/obsidian-steemit-plugin/commit/4a2a56247d9af3ebb51199e528cd33594b89fb33))
* **submit_confirm_modal.ts:** refactor handleSubmit() method to use a separate validateRequiredFields() method for better code organization and reusability ([c305e1d](https://github.com/anpigon/obsidian-steemit-plugin/commit/c305e1d9f8486df1d04054ed84d51b583c9b3bc1))
* **submit_confirm_modal.ts:** refactor initializePostOptions method to simplify code and improve readability ([40f3b45](https://github.com/anpigon/obsidian-steemit-plugin/commit/40f3b45b0c5fabe5020a0d908ba9d543ddd6fd6d))

### [0.3.2](https://github.com/anpigon/obsidian-steemit-plugin/compare/0.3.1...0.3.2) (2023-12-29)


### Bug Fixes

* **settings.ts:** change nullish coalescing operator (??) to logical OR operator (||) for setting default values in text inputs ([7158f1a](https://github.com/anpigon/obsidian-steemit-plugin/commit/7158f1a5acda0499172c85f237b6f925f3edd545))

### [0.3.1](https://github.com/anpigon/obsidian-steemit-plugin/compare/0.3.0...0.3.1) (2023-12-29)


### Features

* **constants.ts:** add DEFAULT_FOOTER constant to store default footer text for posts ([b06e826](https://github.com/anpigon/obsidian-steemit-plugin/commit/b06e826bfe08dd689f9dfc84718cebdea69ba1a1))

## [0.3.0](https://github.com/anpigon/obsidian-steemit-plugin/compare/0.3.0-beta-2...0.3.0) (2023-12-20)

## [0.2.0](https://github.com/anpigon/obsidian-steemit-plugin/compare/0.1.7...0.2.0) (2023-01-10)


### Features

* 보상 옵션 추가 ([f7fddc0](https://github.com/anpigon/obsidian-steemit-plugin/commit/f7fddc03828bd6b0a915b7b9509d1f849b42a534))
* 보상옵션 ([a14567e](https://github.com/anpigon/obsidian-steemit-plugin/commit/a14567eb8b268be468e0445a4c4ef9a67a86a5cb))
* cached AllSubscriptions API ([33990df](https://github.com/anpigon/obsidian-steemit-plugin/commit/33990df55138630c47fd90230c225c743c9689c8))


### Bug Fixes

* memcached 타입 정의 ([e5bd5c3](https://github.com/anpigon/obsidian-steemit-plugin/commit/e5bd5c303f9c3c86bd11327ae3ccc32b8d210761))

### [0.1.8](https://github.com/anpigon/obsidian-steemit-plugin/compare/0.1.7...0.1.8) (2022-11-27)


### Features

* cached AllSubscriptions API ([33990df](https://github.com/anpigon/obsidian-steemit-plugin/commit/33990df55138630c47fd90230c225c743c9689c8))


### Bug Fixes

* memcached 타입 정의 ([e5bd5c3](https://github.com/anpigon/obsidian-steemit-plugin/commit/e5bd5c303f9c3c86bd11327ae3ccc32b8d210761))

### [0.1.7](https://github.com/anpigon/obsidian-steemit-plugin/compare/0.1.6...0.1.7) (2022-09-25)


### Features

* removeObsidianComments function ([f7e156b](https://github.com/anpigon/obsidian-steemit-plugin/commit/f7e156bec245a4dfde1e63b942376d83afc9b130))

### [0.1.6](https://github.com/anpigon/obsidian-steemit-plugin/compare/0.1.5...0.1.6) (2022-09-20)


### Bug Fixes

* Issue of erasing existing Yaml data after posting ([70118f5](https://github.com/anpigon/obsidian-steemit-plugin/commit/70118f5311600251e143e8b650ed5e1889032608))

### [0.1.5](https://github.com/anpigon/obsidian-steemit-plugin/compare/0.1.4...0.1.5) (2022-07-27)

### [0.1.4](https://github.com/anpigon/obsidian-steemit-plugin/compare/0.1.3...0.1.4) (2022-07-27)

### [0.1.3](https://github.com/anpigon/obsidian-steemit-plugin/compare/0.1.2...0.1.3) (2022-07-27)


### Features

* add function parseFrontMatter in utils ([bcda72d](https://github.com/anpigon/obsidian-steemit-plugin/commit/bcda72df1436eb6ae6c4b159ef6b588c98acf097))

### [0.1.2](https://github.com/anpigon/obsidian-steemit-plugin/compare/0.1.1...0.1.2) (2022-07-11)


### Bug Fixes

* remove ribbon icon button ([7e5e4bb](https://github.com/anpigon/obsidian-steemit-plugin/commit/7e5e4bb8dc6d5f8dfb738849eb384d76e2932778))

### [0.1.1](https://github.com/anpigon/obsidian-steemit-plugin/compare/0.1.0...0.1.1) (2022-07-10)


### Features

* add addDataToFrontMater and frontMaterToString in utils ([b0f3198](https://github.com/anpigon/obsidian-steemit-plugin/commit/b0f3198f666917fcfaa3db1d584cbd050c546984))
* add function frontMaterToString in utils ([2761771](https://github.com/anpigon/obsidian-steemit-plugin/commit/27617711fe18cc7ef51b584276ccecbadcb4a547))


### Bug Fixes

* trim when parsing tag information in the newPost function of the SteemitClient class ([b97b84d](https://github.com/anpigon/obsidian-steemit-plugin/commit/b97b84dc171fb7f081f42e775e2f08a42decfe41))

## [0.1.0](https://github.com/anpigon/obsidian-steemit-plugin/compare/0.0.9...0.1.0) (2022-06-19)

### [0.0.9](https://github.com/anpigon/obsidian-steemit-plugin/compare/0.0.8...0.0.9) (2022-06-19)

### [0.0.8](https://github.com/anpigon/obsidian-steemit-plugin/compare/0.0.7...0.0.8) (2022-06-19)


### Features

* add post confirmation popup modal ([9b4e1cb](https://github.com/anpigon/obsidian-steemit-plugin/commit/9b4e1cb6adb8358e838dec93764b8349f61478c4))
* add posting confirm modal ([2c2f133](https://github.com/anpigon/obsidian-steemit-plugin/commit/2c2f13347230d722fd71b8c56f21122265d93af2))
* util function getPostDataFromActiveView ([bb87c09](https://github.com/anpigon/obsidian-steemit-plugin/commit/bb87c09980d97ccd0b53afd854c2d46a2796c183))


### Bug Fixes

* isDesktopOnly=true ([48d85d9](https://github.com/anpigon/obsidian-steemit-plugin/commit/48d85d9979d93ebde6607617e3cebef4791c21cd))

### [0.0.7](https://github.dev/anpigon/obsidian-steemit-plugin/compare/0.0.6...0.0.7) (2022-04-05)
- Fix bug

### [0.0.6](https://github.dev/anpigon/obsidian-steemit-plugin/compare/0.0.5...0.0.6) (2022-04-05)
- Added "Import from url" command.

### [0.0.5](https://github.dev/anpigon/obsidian-steemit-plugin/compare/0.0.4...0.0.5) (2022-03-28)
- Added option to change appname of meatadata

### [0.0.4](https://github.dev/anpigon/obsidian-steemit-plugin/compare/0.0.3...0.0.4) (2022-03-13)

- Change the steemjs package to dsteem.
- Reduced bundle size.
- Update permlink after publish.

### [0.0.3](https://github.dev/anpigon/obsidian-steemit-plugin/compare/0.0.2...0.0.3) (2022-03-09)

- Using cachedRead for better performance.
- Using metadataCache.getFileCache(file) and using the resulting frontmatter instead of bringing your own frontmatter+yaml parser, which is bloating your plugin to over 1MB.

### [0.0.2](https://github.dev/anpigon/obsidian-steemit-plugin/compare/0.0.1...0.0.2) (2022-03-05)

- Fixed content being cut off
