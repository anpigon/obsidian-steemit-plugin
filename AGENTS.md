# AGENTS.md

## Never publish to Steem while testing (required)

Publishing sends a signed post to the public Steem blockchain. It cannot be undone, and every version of a post stays in the chain's history.

- Do not call the real `SteemitClient.send` (`src/helpers/steemit-client.ts`), the only place that sends to Steem. In tests, replace it or Obsidian's `request` with a stub and check the operation that would be sent.
- Do not upload anything to the real image host (`https://steemitimages.com`), not even a test image: it is public and may not be removable. `sendImage` in `src/helpers/image-host.ts` is the only function that sends there. Replace it or Obsidian's `requestUrl` with a stub, or point it to a server on 127.0.0.1 inside the test instance only.
- Do not use a real account or posting key. Never print, commit or screenshot a key.
- Reading public posts, for example with **Import from URL**, is fine.

## Feature testing (required)

Test every new or changed feature in a running Obsidian. Do not report the work as done on the basis of unit tests or a successful build alone.

- Checks: `pnpm lint`, `pnpm test` and `pnpm build`. The build does not run the linter. The plugin files are `main.js`, `manifest.json` and `styles.css`.
- Never touch the user's Obsidian: not the running app, its windows, or the user's vaults. Test only in a separate Obsidian instance with its own data folder and a throwaway vault.
- Do not use the `obsidian` CLI for these tests. It talks to the user's running app.
- Test vault: in a new temporary folder `<tmp>`, create `<tmp>/vault` and copy the three plugin files into `<tmp>/vault/.obsidian/plugins/obsidian-steemit/`. Write `["obsidian-steemit"]` to `<tmp>/vault/.obsidian/community-plugins.json`.
- Data folder: write `{"vaults":{"0123456789abcdef":{"path":"<real path of tmp>/vault","ts":1,"open":true}}}` to `<tmp>/data/obsidian.json`, so that the instance opens the test vault without the folder picker.
- Start it: `open -n -g -a Obsidian --args --user-data-dir=<tmp>/data --remote-debugging-port=<free port>`. Accept the dialog that asks whether to trust the vault's author, which turns the plugin on.
- Drive it through the debugging port (Chrome DevTools Protocol). Exercise the feature, check the console for errors, and report what you checked and the results.
- When done, stop only the process that was started with `--user-data-dir=<tmp>/data`, then delete `<tmp>`.

## Releases

A release that fails the review of the Obsidian Community directory can take the plugin off the official list.

- Before tagging, run a preview scan of the exact commit to release (**Review branch** on the plugin's management page at community.obsidian.md). Release only when it reports no errors.
- Do not hide findings with `eslint-disable` or `@ts-ignore`. Fix the code or add types.
- After the release, open **Check for new releases** on the same page, and check the result and the official list.
- Merging and releasing need the maintainer's approval each time.

## GitHub account (required for maintainer agents)

Post everything on this repository (pull requests, reviews, comments, issues, merges) as `anpigon`. The active `gh` account on the maintainer's machine can be a different one, so a plain `gh` call may post under the wrong name.

- Look up the token first and post only when that worked: `T=$(gh auth token --user anpigon) && [ -n "$T" ] && GH_TOKEN="$T" gh pr create ...`. With an empty `GH_TOKEN`, `gh` falls back to the active account.
- Do not run `gh auth switch`, because it changes the account for every other session. Never print the token.
- After posting, check that the author is `anpigon`.
- If the lookup fails, stop and ask the maintainer instead of posting from another account.
