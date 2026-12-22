/**
 * Lightweight structured domain issue / error contracts shared across validators, parsers,
 * and UI localizers so non-UI modules stay completely free of i18n dependencies.
 */
export type Issue<C extends string, P extends object = never> = [P] extends [never]
    ? { code: C; params?: never }
    : { code: C; params: P };

/** Preserves untrusted / server-provided error text verbatim without attempting translation. */
export type ExternalError = { kind: 'external'; message: string };
