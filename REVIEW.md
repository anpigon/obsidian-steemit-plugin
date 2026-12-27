# Review instructions

## What Important means here

A published post is signed with the user's posting key and stays in the chain's history. Reserve Important for:

- a posting key that reaches disk, `data.json`, a log, an error message or the network
- a wrong or non-canonical signature, or an operation that differs from what the publish window showed
- private text reaching Steem (comments, front matter, Dataview results) or image metadata reaching the image host
- overwriting or duplicating a post on the chain, or publishing without the user pressing the button
- overwriting or deleting a note or losing settings and stored keys
- a crash on load, or something the Obsidian Community directory review rejects

Naming, structure, wording and refactoring ideas are Nit at most.

## Cap the nits

Report at most five Nits per review. Give the rest as a count in the summary.

## Do not report

- The contents of `pnpm-lock.yaml`
- Failures that `.github/workflows/ci.yml` already shows on the pull request: `pnpm run lint`, `pnpm test`, `pnpm run build`, and a lockfile that does not match `package.json`

CI lint is `eslint src` with the general TypeScript rules only. It has no Obsidian-specific rules, so report the directory review problems below even when CI is green.

## Always check

- **Signing.** A change to `src/helpers/steem-crypto.ts` or to how an operation is serialized must keep the vectors in `src/__tests__/fixtures/dsteem-golden.json` unchanged. Editing those vectors to make a test pass is Important. Text must be well-formed (no lone surrogates) before it is signed.
- **Posting key.** Keys stay in Obsidian's Keychain (`secretStorage`). Look at every new log, notice, error and request body for a path from the key or WIF to the outside.
- **Account and target.** With several accounts, the key, author, permlink and community must all belong to the account shown in the publish window. A post that exists, or may exist, keeps its community locked.
- **Uncertain results.** After an image upload with an unknown outcome, the message must say that the image may already be public; the post is not sent then. After a broadcast with an unknown outcome, it must say that the post may already be published. Nothing may retry either by itself.
- **Comment leaks.** `%%` comments, including unclosed ones, ones around code, CRLF front matter and values rendered by Dataview, must not reach the post. This has broken more than once.
- **Network disclosure.** A new request, host or field sent has to be described under "Account and network use" in `README.md`, and nothing is sent to publish or upload before the button.
- **Directory review.** No `eslint-disable` or `@ts-ignore` to silence a finding, no `innerHTML` with note or chain content, no `console.log`, Obsidian's `requestUrl`/`request` instead of `fetch`, and no API newer than `minAppVersion` in `manifest.json`.
- **Release files.** `manifest.json`, `versions.json` and `package.json` versions stay consistent, and a raised `minAppVersion` gets its `versions.json` entry.

## Verification bar

Claims about behavior need a `file:line` citation from the source, not an inference from a name. Without one, do not mark the finding Important.
