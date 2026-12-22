export const ROWS = 'sys:append:data:success';
export const ERRORS = 'sys:append:data:failure';
export const OPENED = 'sys:append:open';
export const CLOSED = 'sys:append:close';
/** Written only by a server that has a rollup. */
export const ROLLUP = 'sys:rollup_global:gap';
export const FLOW_METRICS = [ROWS, ERRORS, OPENED, CLOSED, ROLLUP] as const;
