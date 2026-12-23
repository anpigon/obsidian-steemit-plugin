/* A test must never publish: a post on the Steem chain cannot be undone. */
const { BroadcastAPI } = require('dsteem/lib/helpers/broadcast');

const refuse = () => {
  throw new Error('Tests must not send anything to Steem.');
};
// Assigned directly, so that jest.restoreAllMocks() does not undo it.
BroadcastAPI.prototype.sendOperations = refuse;
global.fetch = refuse;
