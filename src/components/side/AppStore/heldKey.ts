import type { KeyboardEvent } from 'react';

/**
 * For a dialog whose button has focus as it opens (issue #1587): the Enter that opened it
 * is still down, and what a held key repeats is not an answer to a question nobody has
 * read yet — an uninstall ran on it.
 */
export const ignoreHeldEnter = (e: KeyboardEvent) => {
    if (e.repeat && e.key === 'Enter') e.preventDefault();
};
