// Which service an error says is not answering (D42), read from the error's own shape, so no caller has to
// wrap its client. Null means "not an outage": a bug or a client mistake, for the error handler as before.

export type Dependency = "database" | "storage" | "service";

export interface DependencyPorts {
  /** The port the API connects to PostgreSQL on (DB_PORT). */
  database: number;
  /** The database host (DB_HOST): a failed DNS lookup names the host, not a port. */
  databaseHost?: string | undefined;
  /** The Spaces endpoint's host name. */
  storageHost?: string | undefined;
}

// Spaces is reached over HTTPS
const STORAGE_PORT = 443;

// SQLSTATE: class 08 is "connection exception"; 57P01-57P03 are admin shutdown, crash shutdown and
// cannot connect now; 53300 is too many connections (PostgreSQL 18, Appendix A)
const CONNECTION_CLASS = "08";
// 08P01 is protocol_violation: a fault in a client, not an outage
const NOT_AN_OUTAGE = new Set(["08P01"]);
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
  hostname?: unknown;
  syscall?: unknown;
  name?: unknown;
  errors?: unknown;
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
    if (NOT_AN_OUTAGE.has(code)) return false;
    return code.slice(0, CLASS_LENGTH) === CONNECTION_CLASS || OUTAGE_STATES.has(code);
  }
  return typeof e.message === "string" && PG_CLIENT_MESSAGES.has(e.message);
}

// Only an error on the way out to a service: a connect, a DNS lookup, or the SDK's own request timeout.
// An ECONNRESET or EPIPE with no such sign is a client that went away mid-request, not an outage.
const OUTBOUND_SYSCALLS = new Set(["connect", "getaddrinfo"]);

function networkDependency(e: Fields, ports: DependencyPorts): Dependency | null {
  if (typeof e.code !== "string" || !NETWORK_CODES.has(e.code)) return null;
  if (e.port === ports.database) return "database";
  if (e.port === STORAGE_PORT) return "storage";
  if (e.hostname !== undefined && e.hostname === ports.databaseHost) return "database";
  if (onHost(e.hostname, ports.storageHost)) return "storage";
  const outbound =
    (typeof e.syscall === "string" && OUTBOUND_SYSCALLS.has(e.syscall)) ||
    e.name === "TimeoutError";
  return outbound ? "service" : null;
}

// The host itself, or a name under it: the SDK looks up <bucket>.<endpoint host> (virtual-hosted style)
function onHost(hostname: unknown, host: string | undefined): boolean {
  if (typeof hostname !== "string" || !host) return false;
  return hostname === host || hostname.endsWith(`.${host}`);
}

// Node 24 tries each address of a host and throws an AggregateError whose attempts are in errors[]
function firstAttempt(e: Fields, ports: DependencyPorts): Dependency | null {
  if (!Array.isArray(e.errors)) return null;
  for (const attempt of e.errors) {
    if (typeof attempt === "object" && attempt !== null) {
      const found = networkDependency(attempt as Fields, ports);
      if (found) return found;
    }
  }
  return null;
}

function ownDependency(e: Fields, ports: DependencyPorts): Dependency | null {
  if (pgOutage(e)) return "database";
  // An AWS SDK service error: "server" is a 5xx from Spaces; "client" (a 403 or 404) is not an outage
  if (e.$fault === "server" && typeof e.$metadata === "object") return "storage";
  return firstAttempt(e, ports) ?? networkDependency(e, ports);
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
