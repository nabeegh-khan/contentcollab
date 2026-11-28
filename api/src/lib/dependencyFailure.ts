// Which service an error says is not answering (D42), read from the error's own shape, so no caller has to
// wrap its client. Null means "not an outage": a bug or a client mistake, for the error handler as before.

export type Dependency = "database" | "storage" | "service";

export interface DependencyPorts {
  /** The port the API connects to PostgreSQL on (DB_PORT). */
  database: number;
}

// Spaces is reached over HTTPS
const STORAGE_PORT = 443;

// SQLSTATE: class 08 is "connection exception"; 57P01-57P03 are admin shutdown, crash shutdown and
// cannot connect now; 53300 is too many connections (PostgreSQL 18, Appendix A)
const CONNECTION_CLASS = "08";
const OUTAGE_STATES = new Set(["57P01", "57P02", "57P03", "53300"]);
const SQLSTATE_LENGTH = 5;
const CLASS_LENGTH = 2;

// The client-side errors of node-postgres 8.23.1 and pg-pool 3.14.0 (read in their sources)
const PG_CLIENT_MESSAGES = new Set([
  "Connection terminated unexpectedly",
  "Connection terminated due to connection timeout",
  "timeout exceeded when trying to connect",
]);

// The codes the AWS SDK itself treats as transient or network errors (@smithy/node-http-handler)
const NETWORK_CODES = new Set([
  "ECONNRESET",
  "ECONNREFUSED",
  "EPIPE",
  "ETIMEDOUT",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "ENOTFOUND",
  "EAI_AGAIN",
]);

type Fields = {
  message?: unknown;
  code?: unknown;
  severity?: unknown;
  port?: unknown;
  $fault?: unknown;
  $metadata?: unknown;
  cause?: unknown;
};

function isPgServerError(e: Fields): boolean {
  return (
    typeof e.severity === "string" &&
    typeof e.code === "string" &&
    e.code.length === SQLSTATE_LENGTH
  );
}

function pgOutage(e: Fields): boolean {
  if (isPgServerError(e)) {
    const code = e.code as string;
    return code.slice(0, CLASS_LENGTH) === CONNECTION_CLASS || OUTAGE_STATES.has(code);
  }
  return typeof e.message === "string" && PG_CLIENT_MESSAGES.has(e.message);
}

function networkDependency(e: Fields, ports: DependencyPorts): Dependency | null {
  if (typeof e.code !== "string" || !NETWORK_CODES.has(e.code)) return null;
  if (e.port === ports.database) return "database";
  if (e.port === STORAGE_PORT) return "storage";
  return "service";
}

function ownDependency(e: Fields, ports: DependencyPorts): Dependency | null {
  if (pgOutage(e)) return "database";
  // An AWS SDK service error: "server" is a 5xx from Spaces; "client" (a 403 or 404) is not an outage
  if (e.$fault === "server" && typeof e.$metadata === "object") return "storage";
  return networkDependency(e, ports);
}

export function dependencyOf(error: unknown, ports: DependencyPorts): Dependency | null {
  if (typeof error !== "object" || error === null) return null;
  const e = error as Fields;
  const own = ownDependency(e, ports);
  if (own) return own;
  // One level only: pg wraps a connect timeout in an Error whose cause is the socket's error
  const { cause } = e;
  if (typeof cause !== "object" || cause === null || cause === error) return null;
  return ownDependency(cause as Fields, ports);
}
