# Benchmark

Machine: Intel(R) Xeon(R) Processor, 2 cores, 2 GB, linux 6.1.190+, x64
Node: v22.24.0
Best of 3 runs, wall clock, whole process, including startup.

| task | moss | python | node | moss-rs | best moss against the rest |
| --- | --- | --- | --- | --- | --- |
| sum_loop | 1.89s | 0.32s | 0.03s | 1.06s | 3.3x slower than the slowest of them |
| fib | 0.16s | 0.02s | 0.02s | 0.03s | 1.5x slower than the slowest of them |
| list_push | 0.72s | 0.03s | 0.03s | 0.08s | 2.2x slower than the slowest of them |
| string_build | 0.08s | 0.01s | 0.02s | 0.00s | 2.5x faster than the fastest of them |
| map_build | 0.50s | 0.06s | 0.06s | 0.10s | 1.6x slower than the slowest of them |

Reproduce with `node bench/run.js` (set `BENCH_RUNS` for more runs). A language that is not installed is left out.
