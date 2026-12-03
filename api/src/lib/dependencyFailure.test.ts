import { describe, expect, it } from "@jest/globals";
import { dependencyOf } from "./dependencyFailure.js";

// D42: which errors mean "a service we depend on is not answering", and which one.
const PORTS = {
  database: 5432,
  databaseHost: "postgres",
  storageHost: "nyc3.digitaloceanspaces.com",
};

// The shape node-postgres gives a server error: a message, a severity and a five-character SQLSTATE
const pgError = (code: string) =>
  Object.assign(new Error("server said no"), { severity: "FATAL", code });

// The shape Node gives a failed connect: a code, the syscall, and where it was going
const netError = (code: string, port?: number) =>
  Object.assign(new Error(`connect ${code}`), {
    code,
    syscall: "connect",
    ...(port ? { port } : {}),
  });

// The shape of an AWS SDK service error: $fault and $metadata (ServiceException in @smithy/core)
const sdkError = (fault: "client" | "server", status: number) =>
  Object.assign(new Error("Service Unavailable"), {
    name: "ServiceUnavailable",
    $fault: fault,
    $metadata: { httpStatusCode: status },
  });

describe("dependencyOf: the database", () => {
  it.each(["08006", "08001", "08000", "57P01", "57P02", "57P03", "53300"])(
    "names a PostgreSQL %s",
    (code) => {
      expect(dependencyOf(pgError(code), PORTS)).toBe("database");
    },
  );

  it.each([
    "Connection terminated unexpectedly",
    "Connection terminated due to connection timeout",
    "timeout exceeded when trying to connect",
  ])("names the node-postgres client error %s", (message) => {
    expect(dependencyOf(new Error(message), PORTS)).toBe("database");
  });

  it("names a refused connect to the database port", () => {
    expect(dependencyOf(netError("ECONNREFUSED", PORTS.database), PORTS)).toBe("database");
  });

  it("follows one level of cause, as pg wraps the connect timeout", () => {
    const wrapped = new Error("Connection failed", {
      cause: netError("ETIMEDOUT", PORTS.database),
    });
    expect(dependencyOf(wrapped, PORTS)).toBe("database");
  });
});

describe("dependencyOf: storage", () => {
  it("names a 5xx from Spaces", () => {
    expect(dependencyOf(sdkError("server", 503), PORTS)).toBe("storage");
  });

  it("names a refused connect to port 443", () => {
    expect(dependencyOf(netError("ECONNREFUSED", 443), PORTS)).toBe("storage");
  });

  // A failed DNS lookup carries the hostname and no port (Node's getaddrinfo error)
  const lookupError = (hostname: string) =>
    Object.assign(new Error(`getaddrinfo ENOTFOUND ${hostname}`), {
      code: "ENOTFOUND",
      syscall: "getaddrinfo",
      hostname,
    });

  it("names a failed lookup of the Spaces host", () => {
    expect(dependencyOf(lookupError("nyc3.digitaloceanspaces.com"), PORTS)).toBe("storage");
  });

  // The SDK addresses Spaces virtual-hosted style, so the lookup is of <bucket>.<endpoint host>
  it("names a failed lookup of a bucket under the Spaces host", () => {
    expect(dependencyOf(lookupError("contentcollab.nyc3.digitaloceanspaces.com"), PORTS)).toBe(
      "storage",
    );
  });

  it("does not take a host that only ends in the same letters for Spaces", () => {
    expect(dependencyOf(lookupError("evilnyc3.digitaloceanspaces.com"), PORTS)).toBe("service");
  });

  it("names a failed lookup of the database host", () => {
    expect(dependencyOf(lookupError("postgres"), PORTS)).toBe("database");
  });

  it("leaves a client error from Spaces alone (a 403 is ours to fix, not an outage)", () => {
    expect(dependencyOf(sdkError("client", 403), PORTS)).toBeNull();
  });
});

describe("dependencyOf: others", () => {
  it.each(["ECONNRESET", "EPIPE", "EHOSTUNREACH", "ENETUNREACH", "EAI_AGAIN"])(
    "calls a %s to an unknown port a service",
    (code) => {
      expect(dependencyOf(netError(code), PORTS)).toBe("service");
    },
  );

  it.each([
    ["a unique violation", pgError("23505")],
    ["a syntax error", pgError("42601")],
    ["a plain Error", new Error("bug")],
    ["a string", "nope"],
    ["null", null],
    ["an unknown code", netError("EACCES")],
  ])("leaves %s alone", (_label, error) => {
    expect(dependencyOf(error, PORTS)).toBeNull();
  });

  // Node 24 tries every address of a host and throws an AggregateError with the attempts in errors[]
  it("names the database from an AggregateError of refused connects", () => {
    const both = Object.assign(new AggregateError([netError("ECONNREFUSED", PORTS.database)], ""), {
      code: "ECONNREFUSED",
    });
    expect(dependencyOf(both, PORTS)).toBe("database");
  });

  it("leaves alone a client that went away mid-request (ECONNRESET without a connect)", () => {
    const aborted = Object.assign(new Error("aborted"), { code: "ECONNRESET" });
    expect(dependencyOf(aborted, PORTS)).toBeNull();
    const closed = Object.assign(new Error("write EPIPE"), { code: "EPIPE", syscall: "write" });
    expect(dependencyOf(closed, PORTS)).toBeNull();
  });

  it("names the SDK's own request timeout a service", () => {
    const timeout = Object.assign(new Error("Connection timed out"), {
      name: "TimeoutError",
      code: "ETIMEDOUT",
    });
    expect(dependencyOf(timeout, PORTS)).toBe("service");
  });

  it("leaves a protocol violation (08P01) alone: that is a bug, not an outage", () => {
    expect(dependencyOf(pgError("08P01"), PORTS)).toBeNull();
  });

  it("does not follow a cause chain forever", () => {
    const loop = new Error("loop") as Error & { cause?: unknown };
    loop.cause = loop;
    expect(dependencyOf(loop, PORTS)).toBeNull();
  });
});
