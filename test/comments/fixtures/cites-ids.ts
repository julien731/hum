// What test/comments/citations.test.ts must catch. Plan M1-4, as the spec's BR-5 says.

/**
 * Settled by TD-9 and OQ-1,
 * and by M2/AC-3.
 */
export const pattern = /["'`](?:\/\/)?/;

export const total = 1; // See #25.

/* Allowed: M1/BR-4, M2/TD-1, the item SL-2, and an entry of a document, `- [ ] **AC-1.** Text`. */
export const strings = ["// M1-4", '/* BR-5 */ isn\'t "a comment"', `https://example.com/#25 ${total} // AC-3`];

export const last = total / 2; // M1/BR-1 to BR-3.
