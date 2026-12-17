# Benchmark

Machine: Intel(R) Xeon(R) Processor, 2 cores, 2 GB, linux 6.1.190+, x64
Node: v22.24.0
Best of 3 runs, wall clock, whole process, including startup.

| task | moss | python | node | moss is |
| --- | --- | --- | --- | --- |
| sum_loop | 1.84s | 0.32s | 0.03s | 5.8x slower than the slowest |
| fib | 0.17s | 0.02s | 0.02s | 7.1x slower than the slowest |
| list_push | 0.72s | 0.03s | 0.03s | 21.4x slower than the slowest |
| string_build | 0.08s | 0.01s | 0.02s | 3.3x slower than the slowest |
| map_build | 0.48s | 0.06s | 0.06s | 7.5x slower than the slowest |

Reproduce with `node bench/run.js` (set `BENCH_RUNS` for more runs). A language that is not installed is left out.
