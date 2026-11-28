import { describe, expect, it } from "@jest/globals";
import { dependencyOf } from "./dependencyFailure.js";

// D42: which errors mean "a service we depend on is not answering", and which one.
const PORTS = { database: 5432 };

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

  it("names a network error to port 443", () => {
    expect(dependencyOf(netError("ENOTFOUND", 443), PORTS)).toBe("storage");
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

  it("does not follow a cause chain forever", () => {
    const loop = new Error("loop") as Error & { cause?: unknown };
    loop.cause = loop;
    expect(dependencyOf(loop, PORTS)).toBeNull();
  });
});
