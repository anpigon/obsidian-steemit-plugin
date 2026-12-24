/* A test must never publish: a post on the Steem chain cannot be undone. */
const refuse = () => {
  throw new Error('Tests must not send anything to Steem.');
};
// Assigned directly, so that vi.restoreAllMocks() does not undo it.
// `request` from `obsidian` exists only as each test's own mock.
globalThis.fetch = refuse;
XMLHttpRequest.prototype.send = refuse;
