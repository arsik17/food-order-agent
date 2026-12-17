import { AsyncLocalStorage } from "node:async_hooks";

// one json object per line, so a log service can filter by chat, customer or order instead of grepping text.
// the context is carried by AsyncLocalStorage: fields set once for a message, like its chat id, appear on every
// line logged while that message is handled, without passing them through every function

type Fields = Record<string, unknown>;

const context = new AsyncLocalStorage<Fields>();

export function withLogContext<T>(fields: Fields, run: () => Promise<T>): Promise<T> {
  return context.run({ ...context.getStore(), ...fields }, run);
}

// adds fields that become known later, like the customer id once the customer is found
export function addLogContext(fields: Fields): void {
  const store = context.getStore();
  if (store) {
    Object.assign(store, fields);
  }
}

function describe(error: unknown): Fields | string {
  return error instanceof Error ? { name: error.name, message: error.message, stack: error.stack } : String(error);
}

function write(level: "info" | "warn" | "error", message: string, fields: Fields): void {
  const line = JSON.stringify({
    time: new Date().toISOString(),
    level,
    msg: message,
    ...context.getStore(),
    ...fields,
  });
  if (level === "info") {
    console.log(line);
  } else {
    console.error(line);
  }
}

export const log = {
  info: (message: string, fields: Fields = {}) => write("info", message, fields),
  warn: (message: string, fields: Fields = {}) => write("warn", message, fields),
  error: (message: string, error: unknown, fields: Fields = {}) =>
    write("error", message, { ...fields, error: describe(error) }),
};
