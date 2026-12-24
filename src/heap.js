const isList = (value) => Array.isArray(value);
const isMap = (value) => value instanceof Map;
const isEnvironment = (value) => value !== null && typeof value === "object" && value.vars instanceof Map && "parent" in value;
const isClosure = (value) => value !== null && typeof value === "object" && value.__mossFunction === true && "closure" in value;

export const isTrackable = (value) => value !== null && typeof value === "object" && (isList(value) || isMap(value) || isEnvironment(value) || isClosure(value));

const release = (value) => {
  if (isList(value)) {
    value.length = 0;
    return "list";
  }
  if (isMap(value)) {
    value.clear();
    return "map";
  }
  if (isEnvironment(value)) {
    value.vars.clear();
    value.parent = null;
    return "scope";
  }
  if (isClosure(value)) {
    value.closure = null;
    return "function";
  }
  return "unknown";
};

export class Heap {
  constructor(threshold = 4000) {
    this.minimumThreshold = threshold;
    this.threshold = threshold;
    this.objects = new Set();
    this.pinned = new Set();
    this.allocated = 0;
    this.collections = 0;
    this.live = 0;
    this.count = 0;
  }

  track(value) {
    if (!isTrackable(value)) return value;
    if (!this.objects.has(value)) {
      this.objects.add(value);
      this.allocated += 1;
      this.count += 1;
      this.live = this.count;
    }
    return value;
  }

  pin(value) {
    if (isTrackable(value)) this.pinned.add(value);
    return value;
  }

  due() {
    return this.count >= this.threshold;
  }

  mark(roots) {
    const marked = new Set();
    const pending = [];
    const visit = (value) => {
      if (!isTrackable(value) || marked.has(value)) return;
      marked.add(value);
      pending.push(value);
    };
    for (const root of roots) visit(root);
    for (const value of this.pinned) visit(value);
    while (pending.length) {
      const value = pending.pop();
      if (isList(value)) {
        for (const item of value) visit(item);
      } else if (isMap(value)) {
        for (const [key, item] of value) {
          visit(key);
          visit(item);
        }
      } else if (isEnvironment(value)) {
        visit(value.parent);
        for (const item of value.vars.values()) visit(item);
      } else {
        visit(value.closure);
      }
    }
    return marked;
  }

  collect(roots) {
    const marked = this.mark(roots);
    let freed = 0;
    for (const value of this.objects) {
      if (marked.has(value)) continue;
      release(value);
      this.objects.delete(value);
      freed += 1;
    }
    this.collections += 1;
    this.count = this.objects.size;
    this.live = this.count;
    this.threshold = Math.max(this.minimumThreshold, Math.min(this.live * 2, 100000));
    return { live: this.objects.size, freed, collections: this.collections, allocated: this.allocated };
  }

  stats() {
    return { live: this.count, freed: 0, collections: this.collections, allocated: this.allocated };
  }
}
