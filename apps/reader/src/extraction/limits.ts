/**
 * Size limits for one extracted candidate. Larger content is reported as `content_too_large`
 * instead of being truncated, so Reader never shows part of a page as if it were all of it.
 * The limits are far above the demo article (about 20 blocks, 2,500 characters).
 */
export const MAX_BLOCKS = 5_000;
export const MAX_BLOCK_TEXT_LENGTH = 20_000;
export const MAX_TOTAL_TEXT_LENGTH = 1_000_000;
/** Longer titles are shortened with an ellipsis; the title is Reader's label, not content. */
export const MAX_TITLE_LENGTH = 300;
