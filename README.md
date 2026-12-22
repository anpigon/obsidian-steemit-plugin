# Obsidian Steemit Plugin

Post directly to your Steemit from Obsidian.

## Instructions

- From the plugin settings page, add your credentials
- Make sure your Steemit user has the ability to create posts
- Verify your settings are working from the plugin settings page
- Use the "Publish current note" command to upload the current page to your Steemit website

## Account and network use

Publishing requires a Steemit account and its private posting key. Importing a post from a URL does not. The plugin connects to https://api.steemit.com (the Steemit API) to load the user's community list when the publish dialog opens, to publish the post (signed locally with the posting key, the key itself is not sent), and to fetch a post when importing from a URL. No telemetry is collected. A footer linking to the plugin is appended to published posts.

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
