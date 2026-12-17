import { Worker } from "node:worker_threads";

const workerUrl = new URL("./server-worker.js", import.meta.url);

class Slot {
  constructor(pool, worker) {
    this.pool = pool;
    this.worker = worker;
    this.job = null;
    this.ready = false;
    this.dead = false;
    worker.on("message", (data) => this.receive(data));
    worker.on("error", (error) => this.die(error));
    worker.on("exit", () => this.die(new Error("the worker stopped")));
  }

  receive(data) {
    if (data.ready !== undefined) {
      if (!data.ready) {
        this.die(new Error(data.error || "the program did not load"));
        return;
      }
      this.ready = true;
      this.pool.ready(this);
      return;
    }
    const job = this.job;
    this.job = null;
    if (job) job.settle(data);
    this.pool.free(this);
  }

  die(error) {
    if (this.dead) return;
    this.dead = true;
    const job = this.job;
    this.job = null;
    if (job) job.reject(error);
    this.pool.lost(this);
  }

  run(job) {
    this.job = job;
    this.worker.postMessage({ id: job.id, port: job.port, message: job.message });
  }

  stop() {
    this.dead = true;
    this.worker.terminate();
  }
}

export class WorkerPool {
  constructor({ file, size = 4 }) {
    this.file = file;
    this.size = Math.max(1, size);
    this.slots = [];
    this.idle = [];
    this.queue = [];
    this.waiting = [];
    this.nextId = 1;
    this.closed = false;
  }

  start() {
    for (let index = 0; index < this.size; index += 1) this.spawn();
    return new Promise((resolve, reject) => {
      this.waiting.push({ resolve, reject });
    });
  }

  spawn() {
    const worker = new Worker(workerUrl, { workerData: { file: this.file } });
    const slot = new Slot(this, worker);
    this.slots.push(slot);
    return slot;
  }

  ready() {
    const slot = this.slots.find((candidate) => candidate.ready && !candidate.dead && !this.idle.includes(candidate) && !candidate.job);
    if (!slot) return;
    this.idle.push(slot);
    if (this.idle.length + this.busyCount() >= this.size) {
      const waiting = this.waiting.shift();
      if (waiting) waiting.resolve(this);
    }
    this.pump();
  }

  busyCount() {
    return this.slots.filter((slot) => slot.job).length;
  }

  free(slot) {
    if (slot.dead || this.closed) return;
    if (!this.idle.includes(slot)) this.idle.push(slot);
    this.pump();
  }

  lost(slot) {
    this.slots = this.slots.filter((candidate) => candidate !== slot);
    this.idle = this.idle.filter((candidate) => candidate !== slot);
    if (this.closed) return;
    const replacement = this.spawn();
    if (this.waiting.length) {
      const waiting = this.waiting[0];
      const check = () => {
        if (replacement.ready) {
          this.waiting.shift();
          waiting.resolve(this);
        } else if (replacement.dead) {
          this.waiting.shift();
          waiting.reject(new Error("a worker could not be replaced"));
        } else {
          setTimeout(check, 10);
        }
      };
      check();
    }
  }

  dispatch(port, message) {
    return new Promise((resolve, reject) => {
      const job = {
        id: this.nextId,
        port,
        message,
        resolve,
        reject,
        settle: (data) => {
          if (data.error) reject(new Error(data.error));
          else resolve(data.reply);
        },
      };
      this.nextId += 1;
      this.queue.push(job);
      this.pump();
    });
  }

  pump() {
    while (this.queue.length && this.idle.length) {
      const slot = this.idle.shift();
      const job = this.queue.shift();
      slot.run(job);
    }
  }

  async close() {
    this.closed = true;
    for (const slot of this.slots) slot.stop();
    this.slots = [];
    this.idle = [];
  }
}

export function poolSize(requested) {
  const wanted = Number(requested);
  if (Number.isFinite(wanted) && wanted > 0) return Math.min(32, Math.floor(wanted));
  const cores = typeof navigator !== "undefined" && navigator.hardwareConcurrency ? navigator.hardwareConcurrency : 4;
  return Math.max(2, Math.min(4, cores));
}
