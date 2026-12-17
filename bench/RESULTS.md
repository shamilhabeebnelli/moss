# Benchmark

Machine: Intel(R) Xeon(R) Processor, 2 cores, 2 GB, linux 6.1.190+, x64
Node: v22.24.0
Best of 3 runs, wall clock, whole process, including startup.

| task | moss | python | node | moss-rs | best moss against the rest |
| --- | --- | --- | --- | --- | --- |
| sum_loop | 1.84s | 0.32s | 0.03s | 0.50s | 1.6x slower than the slowest of them |
| fib | 0.17s | 0.02s | 0.02s | 0.02s | 1.0x slower than the slowest of them |
| list_push | 0.72s | 0.03s | 0.03s | 0.04s | 1.3x slower than the slowest of them |
| string_build | 0.07s | 0.01s | 0.02s | 0.00s | 3.0x faster than the fastest of them |
| map_build | 0.50s | 0.06s | 0.07s | 0.08s | 1.1x slower than the slowest of them |

Reproduce with `node bench/run.js` (set `BENCH_RUNS` for more runs). A language that is not installed is left out.
