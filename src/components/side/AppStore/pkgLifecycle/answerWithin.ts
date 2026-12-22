/** A local deadline or missing reply, distinct from a server error with the same text. */
export class NoAnswerError extends Error {
    constructor(readonly seconds?: number) {
        super(seconds === undefined ? 'no answer' : `no answer in ${seconds} seconds`);
    }
}

/** `asked`, or a rejection once it has taken `ms`: an answer that never comes is not waited for (issue #1587). */
export function answerWithin<T>(ms: number, asked: Promise<T>): Promise<T> {
    let timer: ReturnType<typeof setTimeout>;
    const tooLate = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new NoAnswerError(ms / 1000)), ms)));
    return Promise.race([asked, tooLate]).finally(() => clearTimeout(timer));
}

/** For one file, one listing or one health probe. */
export const READ_TIMEOUT_MS = 10_000;
