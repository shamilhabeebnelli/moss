export const defaultTimeout = 65_000;
export const helperGrace = 5_000;

export function describeError(error) {
  const fields = [];
  for (const name of ["code", "errno", "syscall"]) {
    if (error?.[name] !== undefined) fields.push(`${name}=${error[name]}`);
  }
  const message = error?.message || error?.name || "unknown error";
  const causes = Array.isArray(error?.errors) ? error.errors.slice(0, 4).map(describeError) : [];
  return [message, fields.join(" "), causes.join("; ")].filter(Boolean).join(" | ")
    .replace(/https?:\/\/[^\s]+/gi, "[url redacted]")
    .replace(/\d{6,}:[A-Za-z0-9_-]+/g, "[token redacted]")
    .replace(/[\r\n]/g, " ");
}
