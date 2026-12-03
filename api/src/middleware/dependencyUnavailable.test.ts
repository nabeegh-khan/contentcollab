import { afterEach, beforeEach, describe, expect, it, jest } from "@jest/globals";
import express, { type NextFunction, type Request, type Response } from "express";
import request from "supertest";
import { HTTP_INTERNAL_ERROR, HTTP_UNAVAILABLE } from "../lib/httpStatus.js";
import { captureStdout } from "../lib/logCapture.js";
import { dependencyUnavailable, MESSAGES, RETRY_AFTER_SECONDS } from "./dependencyUnavailable.js";
import { errorHandler } from "./errorHandler.js";

// D42: a dependency outage answers 503 with a plain message; everything else reaches the error handler.
const PORTS = { database: 5432 };
const STORAGE_DOWN_STATUS = 503;

let out: ReturnType<typeof captureStdout>;
beforeEach(() => {
  out = captureStdout();
});
afterEach(() => {
  out.restore();
});

// An app whose one route throws `error`, with the middleware in front of the real error handler
function appThrowing(error: unknown, startAnswer = false) {
  const app = express();
  app.get("/thing", (_req: Request, res: Response, next: NextFunction) => {
    if (startAnswer) {
      res.status(200).write("half");
    }
    next(error);
  });
  app.use(dependencyUnavailable(PORTS));
  app.use(errorHandler);
  return app;
}

const databaseDown = () =>
  Object.assign(new Error("terminating connection due to administrator command"), {
    severity: "FATAL",
    code: "57P01",
  });

const storageDown = () =>
  Object.assign(new Error("Service Unavailable"), {
    $fault: "server",
    $metadata: { httpStatusCode: STORAGE_DOWN_STATUS },
  });

describe("dependencyUnavailable", () => {
  it("answers 503 with a plain message, the code, the dependency and Retry-After", async () => {
    const res = await request(appThrowing(databaseDown())).get("/thing");
    expect(res.status).toBe(HTTP_UNAVAILABLE);
    expect(res.headers["retry-after"]).toBe(String(RETRY_AFTER_SECONDS));
    expect(res.body).toEqual({
      error: MESSAGES.database,
      code: "UNAVAILABLE",
      dependency: "database",
    });
  });

  it("names storage for a 5xx from Spaces", async () => {
    const res = await request(appThrowing(storageDown())).get("/thing");
    expect(res.status).toBe(HTTP_UNAVAILABLE);
    expect(res.body.dependency).toBe("storage");
    expect(res.body.error).toBe(MESSAGES.storage);
  });

  it("keeps the driver's text out of the answer and puts it in the log", async () => {
    const res = await request(appThrowing(databaseDown())).get("/thing");
    expect(JSON.stringify(res.body)).not.toContain("administrator");
    // The same message as the error handler's line, so a search for "request failed" finds it too
    const entry = out.lines().find((l) => l.msg === "request failed");
    expect(entry?.level).toBe("error");
    expect(entry?.dependency).toBe("database");
    expect(JSON.stringify(entry)).toContain("administrator");
  });

  it("passes any other error on to the error handler", async () => {
    const res = await request(appThrowing(new Error("a bug"))).get("/thing");
    expect(res.status).toBe(HTTP_INTERNAL_ERROR);
    expect(res.body.code).toBe("INTERNAL");
  });

  it("passes the error on when the answer has already started", async () => {
    const res = await request(appThrowing(databaseDown(), true))
      .get("/thing")
      .catch((error: unknown) => error);
    // The error handler cuts the connection: no 503 can be sent after a 200 has begun
    expect((res as { status?: number }).status).not.toBe(HTTP_UNAVAILABLE);
    // ...and it is the error handler that answered, not this middleware
    const messages = out.lines().map((l) => l.msg);
    expect(messages).toContain("request failed");
    expect(out.lines().some((l) => l.dependency !== undefined)).toBe(false);
  });

  it("has a message for every dependency it can name", () => {
    expect(Object.keys(MESSAGES).sort()).toEqual(["database", "service", "storage"]);
    for (const text of Object.values(MESSAGES)) expect(text).toMatch(/try again/i);
  });
});

describe("the real app", () => {
  it("puts the outage answer just before the error handler, at the end of the chain", async () => {
    const { default: app } = await import("../server.js");
    const stack = (app as unknown as { router: { stack: { name: string }[] } }).router.stack;
    const names = stack.map((layer) => layer.name);
    // The 503 answer comes from the middleware just before the error handler, last in the chain
    expect(names.slice(-2)).toEqual(["dependencyUnavailableHandler", "errorHandler"]);
  });
});

describe("the real app, a route whose database query fails", () => {
  it("answers POST /api/v1/auth/login with 503 UNAVAILABLE while PostgreSQL is shutting down", async () => {
    const { default: app } = await import("../server.js");
    const { pool } = await import("../lib/db.js");
    const spy = jest.spyOn(pool, "query").mockRejectedValue(databaseDown() as never);
    try {
      const res = await request(app)
        .post("/api/v1/auth/login")
        .send({ email: "someone@example.com", password: "whatever-it-is" });
      expect(res.status).toBe(HTTP_UNAVAILABLE);
      expect(res.body).toEqual({
        error: MESSAGES.database,
        code: "UNAVAILABLE",
        dependency: "database",
      });
    } finally {
      spy.mockRestore();
    }
  });
});
