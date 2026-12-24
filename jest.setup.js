/* A test must never publish: a post on the Steem chain cannot be undone. */
const { TextDecoder, TextEncoder } = require('util');

const refuse = () => {
  throw new Error('Tests must not send anything to Steem.');
};
// Assigned directly, so that jest.restoreAllMocks() does not undo it.
// The `obsidian` package ships types only, so `request` exists only as each test's own mock.
global.fetch = refuse;
global.XMLHttpRequest.prototype.send = refuse;

// jsdom has no TextEncoder, and Node's returns arrays of Node's realm, not of the test's.
global.TextEncoder = class {
  encode(text) {
    return Uint8Array.from(new TextEncoder().encode(text));
  }
};
global.TextDecoder = TextDecoder;
