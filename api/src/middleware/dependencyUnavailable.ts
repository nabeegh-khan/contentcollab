import type { NextFunction, Request, Response } from "express";
import { dependencyOf, type Dependency, type DependencyPorts } from "../lib/dependencyFailure.js";
import { HTTP_UNAVAILABLE } from "../lib/httpStatus.js";
import { errorFields, log } from "../lib/log.js";
import { routeLabel } from "../lib/routeLabel.js";

// D42: a service we depend on is not answering. The user gets a sentence to act on and a hint when to
// retry, not the bare 500 of a bug; anything else goes on to the error handler unchanged.
export const RETRY_AFTER_SECONDS = 5;

export const MESSAGES: Record<Dependency, string> = {
  database: "The database is not answering right now. Try again in a moment.",
  storage: "File storage is not answering right now. Try again in a moment.",
  service: "A service the app needs is not answering right now. Try again in a moment.",
};

export function dependencyUnavailable(ports: DependencyPorts) {
  return function dependencyUnavailableHandler(
    err: unknown,
    req: Request,
    res: Response,
    next: NextFunction,
  ): void {
    // An answer that has started cannot change its status: the error handler cuts it off
    const dependency = res.headersSent ? null : dependencyOf(err, ports);
    if (!dependency) {
      next(err);
      return;
    }
    // The error handler's message, with the dependency added, so one search finds every failed request
    log("error", "request failed", {
      http: {
        request_id: res.getHeader("X-Request-Id"),
        method: req.method,
        route: routeLabel(req),
      },
      dependency,
      error: errorFields(err),
    });
    res
      .status(HTTP_UNAVAILABLE)
      .set("Retry-After", String(RETRY_AFTER_SECONDS))
      .json({ error: MESSAGES[dependency], code: "UNAVAILABLE", dependency });
  };
}
