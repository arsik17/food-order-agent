import pg from "pg";
import { log } from "../../logger.ts";

// a query that waits longer than this is cut, so one stuck statement cannot hold a chat forever
const STATEMENT_TIMEOUT_MS = 10_000;
const CONNECT_TIMEOUT_MS = 5_000;

export function createDbPool(connectionString: string): pg.Pool {
  const db = new pg.Pool({
    connectionString,
    connectionTimeoutMillis: CONNECT_TIMEOUT_MS,
    statement_timeout: STATEMENT_TIMEOUT_MS,
  });
  // the server can drop an idle connection, and the pool reports it as an error event.
  // node ends the whole process on an error event nobody listens to
  db.on("error", (error) => log.error("idle database connection failed", error));
  return db;
}
