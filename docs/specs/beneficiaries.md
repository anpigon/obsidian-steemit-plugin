# Spec: share the rewards of a post (beneficiaries)

Issue [#36](https://github.com/anpigon/obsidian-steemit-plugin/issues/36).

## Problem

The plugin cannot share the rewards of a post, for example with a co-author. Steem can pay part of the author reward to other accounts. That cannot be corrected later, so the user must see the exact split before publishing.

## Decisions

| Decision | Reason |
| --- | --- |
| Entered in the publish window, under **Rewards**: rows of account and percentage. None at first: nobody is added by default, the plugin's author included. | The choice belongs to one post and to the user. |
| Not read from or written to the note, and not saved in the settings. | A note from another person cannot bring beneficiaries with it. |
| A percentage is 0.01 to 100, parsed from text into an integer weight (`12.5` → 1250) without floating point. | One weight step is 0.01%. |
| Refuse: a malformed or missing account, the author, the same account twice, zero, a total over 100%, more than 8 rows, and Decline payout with any row. Drop spaces and a leading `@`; do not change case. Recheck when the window's account changes. | The chain accepts the author, zero and Decline payout, but they are likely mistakes. |
| Look up every account before sending; send nothing if one is missing or the lookup fails. | They must exist. A wrong name that exists cannot be detected, so the split shows each name. |
| Above the button, show the final split, for example `@you 64.5% · @bob 10% · @carol 25.5%`, "of the author rewards (curators are paid first)". **Preview** shows it too. | Required: the split, with the author's rest, is seen before publishing. |
| An update shows the post's beneficiaries from `get_content`, read-only, and sends none. Typed rows are marked as not sent. | An update sends only `comment` today. The chain allows adding once before the first vote, but not changing. |
| If it is unknown whether the post exists, send the rows with the post, like the rewards today. | A post with beneficiaries or votes makes the node refuse the whole edit. An existing post with neither gets them added, as shown. |
| Send `comment_options` when there are rows, also with 50/50. | Today it is sent only for the other two choices. |
| The signer accepts `[]` or one `[0, {beneficiaries}]`: 1 to 8 routes, valid names, integer weights 1 to 10000, total at most 10000, already sorted. It throws on anything else and never sorts. `noExtensions` stays for the transaction. | The signed bytes match what is sent. The caller sorts. |

Sort names with `<`, **not** `localeCompare`.

## Scope

In: the above, and the README. Out: adding beneficiaries to a published post, saved lists, note properties, comments.

## Chain rules

Node code: [steemit/steem@b2f8567](https://github.com/steemit/steem/tree/b2f8567887b100996f44605dfa96343ee84136d6/libraries).

| Rule | Value | Source |
| --- | --- | --- |
| Binary form | `extensions`: varint count; each entry is a varint variant number (0 = beneficiaries), then a varint count of routes; each route is the name (varint length, bytes), then `weight` (uint16, little-endian) | [types][ops-ext], [variant][raw-sv], [list][raw-vec], [route][ops-route], [uint16][ds], [name][fs] |
| JSON form | `"extensions":[[0,{"beneficiaries":[{"account":"bob-example","weight":1000}]}]]` | [converter][legacy] |
| Order | Strictly ascending by name, so no duplicates. Names compare byte by byte, a prefix first | [validate][val], [compare][fs-cmp] |
| Names | 3 to 16 bytes, lowercase. Each part between dots has at least 3: a letter first, a letter or digit last, hyphens inside | [check][names] |
| Number | Protocol: 1 to 127. The witness plugin allows 8, when a node takes in a transaction or produces a block | [protocol][val], [plugin][wit], [producing][push] |
| Weight | 10000 = 100%. Each 0 to 10000, total at most 10000. Zero is accepted | [validate][val] |
| Accounts | Must exist, or `Beneficiary "x" must exist.` The author is not excluded | [evaluator][eval-ben] |
| When | Once: `Comment already has beneficiaries specified.` Before the first vote: `Comment must not have been voted on before specifying beneficiaries.` No code removes them | [evaluator][eval-ben] |
| After payout | Votes no longer count, so the chain can accept them, to no effect | [reset][reset], [vote][vote] |
| Update | `comment_options` without extensions keeps them. A failed operation rejects the whole transaction | [evaluator][eval], [transaction][atomic] |
| Paid from | The author part only, not the curators'. Each share is rounded down; the author gets the rest | [payout][pay] |
| Payout choices | Paid in the post's mix: 50/50 or Power up. With Decline payout nothing is paid to anyone | [payout][pay], [cap][cap] |
| Reading | `get_content` returns `beneficiaries: [{account, weight}]` | [node][api], [Hivemind][hive] |

Unlike the code, the [developer docs][dev8] say beneficiaries are paid in Steem Power. They give the limit as [8][dev8] or [127, of which witnesses allow 8][dev127].

### Worked example

A `comment_options` operation with made-up values, 50/50 rewards:

```text
13                                             operation 19
0e 7772697465722d6578616d706c65                author
07 6d792d706f7374                              permlink
00ca9a3b00000000 03 53424400000000             1000000.000 SBD
1027 01 01                                     10000, votes, curation
01 00 02                                       1 extension, variant 0, 2 routes
0b 626f622d6578616d706c65 e803                 bob-example, 1000
0d 6361726f6c2d6578616d706c65 f609             carol-example, 2550
```

```text
130e7772697465722d6578616d706c65076d792d706f737400ca9a3b000000000353424400000000102701010100020b626f622d6578616d706c65e8030d6361726f6c2d6578616d706c65f609
```

These hand-worked bytes agree with [dsteem][ds-lib] 0.11.3 and [steem-js][sj-lib] 0.7.11. Only steem-js [sorts the routes][sj-sort].

## Verification

Without publishing:
- Compare the signer's bytes with the example.
- Test refused inputs, the percentage parser and the order of `abc`, `abc-d`, `abcd`.
- With `send` stubbed: no beneficiaries by default or in an update, sorted when given.
- In an isolated Obsidian with `request` stubbed: split, Preview, account change, failed lookup, read-only update, untouched note properties.

Only a real post can show (the maintainer decides; agents never publish):
- That the node takes the signature and the JSON. Smallest test: one new post with two beneficiaries at 1% each, then read it with `get_content`.
- What each account is paid, only if the post earns something.

Not settled: which node version and witness plugin the live network and the plugin's API node run.

## Open questions

1. Allow adding beneficiaries in an update, to a post without votes or beneficiaries? **Recommended: no.** It is a second flow that a vote can break at any moment.
2. Remember beneficiaries in the settings or the note? **Recommended: no.** Retyping is rare: they are set once per post.
3. Should a failed account lookup block publishing? **Recommended: yes.**

[ops-route]: https://github.com/steemit/steem/blob/b2f8567887b100996f44605dfa96343ee84136d6/libraries/protocol/include/steem/protocol/steem_operations.hpp#L107-L124
[ops-ext]: https://github.com/steemit/steem/blob/b2f8567887b100996f44605dfa96343ee84136d6/libraries/protocol/include/steem/protocol/steem_operations.hpp#L196-L204
[raw-sv]: https://github.com/steemit/steem/blob/b2f8567887b100996f44605dfa96343ee84136d6/libraries/fc/include/fc/io/raw.hpp#L773-L777
[raw-vec]: https://github.com/steemit/steem/blob/b2f8567887b100996f44605dfa96343ee84136d6/libraries/fc/include/fc/io/raw.hpp#L537-L545
[ds]: https://github.com/steemit/steem/blob/b2f8567887b100996f44605dfa96343ee84136d6/libraries/fc/include/fc/io/datastream.hpp#L147
[fs]: https://github.com/steemit/steem/blob/b2f8567887b100996f44605dfa96343ee84136d6/libraries/protocol/include/steem/protocol/fixed_string.hpp#L194-L197
[fs-cmp]: https://github.com/steemit/steem/blob/b2f8567887b100996f44605dfa96343ee84136d6/libraries/protocol/include/steem/protocol/fixed_string.hpp#L77-L126
[legacy]: https://github.com/steemit/steem/blob/b2f8567887b100996f44605dfa96343ee84136d6/libraries/plugins/apis/condenser_api/include/steem/plugins/condenser_api/condenser_api_legacy_operations.hpp#L1666-L1673
[val]: https://github.com/steemit/steem/blob/b2f8567887b100996f44605dfa96343ee84136d6/libraries/protocol/steem_operations.cpp#L125-L146
[names]: https://github.com/steemit/steem/blob/b2f8567887b100996f44605dfa96343ee84136d6/libraries/protocol/authority.cpp#L46-L110
[wit]: https://github.com/steemit/steem/blob/b2f8567887b100996f44605dfa96343ee84136d6/libraries/plugins/witness/witness_plugin.cpp#L105-L110
[push]: https://github.com/steemit/steem/blob/b2f8567887b100996f44605dfa96343ee84136d6/libraries/chain/database.cpp#L891-L906
[atomic]: https://github.com/steemit/steem/blob/b2f8567887b100996f44605dfa96343ee84136d6/libraries/chain/database.cpp#L918-L937
[eval-ben]: https://github.com/steemit/steem/blob/b2f8567887b100996f44605dfa96343ee84136d6/libraries/chain/steem_evaluator.cpp#L723-L737
[eval]: https://github.com/steemit/steem/blob/b2f8567887b100996f44605dfa96343ee84136d6/libraries/chain/steem_evaluator.cpp#L740-L762
[vote]: https://github.com/steemit/steem/blob/b2f8567887b100996f44605dfa96343ee84136d6/libraries/chain/steem_evaluator.cpp#L1865-L1885
[reset]: https://github.com/steemit/steem/blob/b2f8567887b100996f44605dfa96343ee84136d6/libraries/chain/database.cpp#L2191-L2218
[pay]: https://github.com/steemit/steem/blob/b2f8567887b100996f44605dfa96343ee84136d6/libraries/chain/database.cpp#L2112-L2153
[cap]: https://github.com/steemit/steem/blob/b2f8567887b100996f44605dfa96343ee84136d6/libraries/chain/util/reward.cpp#L60-L62
[api]: https://github.com/steemit/steem/blob/b2f8567887b100996f44605dfa96343ee84136d6/libraries/plugins/apis/condenser_api/include/steem/plugins/condenser_api/condenser_api.hpp#L296-L299
[hive]: https://github.com/steemit/hivemind/blob/a22d629385fd5ebedb017b5b279d5f26ae608063/hive/server/condenser_api/objects.py#L185
[dev8]: https://github.com/steemit/devportal/blob/78bffd6aa73a4bb0f5f278ca9f003c7b890a398f/_tutorials-javascript/get_post_details.md?plain=1#L174
[dev127]: https://github.com/steemit/devportal/blob/78bffd6aa73a4bb0f5f278ca9f003c7b890a398f/_data/apidefinitions/broadcast_ops.yml#L578
[ds-lib]: https://github.com/jnordberg/dsteem/blob/cf1ded7f96468361ada5195a710350867a306adb/src/steem/serializer.ts#L302-L314
[sj-lib]: https://github.com/steemit/steem-js/blob/1b77799a08a14273aafebe2e73ffa0953477b61a/src/auth/serializer/src/operations.js#L405-L418
[sj-sort]: https://github.com/steemit/steem-js/blob/1b77799a08a14273aafebe2e73ffa0953477b61a/src/auth/serializer/src/serializer.js#L140-L163
