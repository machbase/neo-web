/** What the metrics tab asks of `_NEO_STATZ`. */
export const SYSTEM_METRICS = [
    'ps:mem_percent',
    'http:recv_bytes',
    'http:send_bytes',
    'http:count',
    'http:latency:p50',
    'http:latency:p90',
    'http:latency:p99',
    'http:status_4xx',
    'http:status_5xx',
    'sys:execute:count',
    'sys:execute:time:max',
    'sys:execute:time:avg',
    'sys:session:count',
    'sys:pool:open',
] as const;
