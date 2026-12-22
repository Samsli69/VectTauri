/**
 * The words of a chat message, without its markup: what EventBase's message hashes (eventbase-message-hash.js) and
 * Story State's anchors (story-state-history.js) are made of, so a picture or a background another extension rewrites
 * in a message already read does not count as a change of the story.
 */

/** An HTML comment, as <!-- a note -->. */
const COMMENT = /<!--[\s\S]*?-->/g;
/**
 * An HTML tag, opening, closing or self-closing, with its attributes, a quoted value holding ">" included: "<" then a
 * letter, so "<3" or "a < b" are words.
 */
const TAG = /<\/?[A-Za-z][^>"']*(?:(?:"[^"]*"|'[^']*')[^>"']*)*>/g;

/**
 * A message's words: its text without its comments and tags, each run of white space as one space, trimmed.
 * @param {string} text
 * @returns {string}
 */
export function wordsOf(text) {
    return String(text ?? '').replace(COMMENT, ' ').replace(TAG, ' ').replace(/\s+/g, ' ').trim();
}
