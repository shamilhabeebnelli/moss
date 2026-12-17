import { run } from "./vm.js";
import { requestSync } from "./http.js";

export class TraceStop extends Error {
  constructor() {
    super("trace stopped");
    this.name = "TraceStop";
  }
}

const controls = (options) => ({
  output: [],
  http: options.http || requestSync,
  env: (name) => process.env[name],
  onOutput: () => {},
  maxSteps: 500_000_000,
});

export function traceSteps(bytecode, options = {}) {
  const limit = options.limit || 200;
  const steps = [];
  let stopped = false;
  try {
    run(bytecode, {
      ...controls(options),
      onStep: (line, op) => {
        if (steps.length >= limit) {
          stopped = true;
          throw new TraceStop();
        }
        steps.push({ line, op });
      },
    });
  } catch (error) {
    if (!(error instanceof TraceStop)) throw error;
  }
  return { steps, stopped };
}

export function profileLines(bytecode, options = {}) {
  const counts = new Map();
  let total = 0;
  let unattributed = 0;
  run(bytecode, {
    ...controls(options),
    onStep: (line) => {
      total += 1;
      if (!line) {
        unattributed += 1;
        return;
      }
      counts.set(line, (counts.get(line) || 0) + 1);
    },
  });
  const lines = [...counts.entries()]
    .map(([line, count]) => ({ line, count }))
    .sort((left, right) => right.count - left.count || left.line - right.line);
  return { lines, total, unattributed };
}
