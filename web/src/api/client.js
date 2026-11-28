// One request() helper for every API call: /api/v1, JSON, Bearer token, errors thrown with their real status.
export const API_BASE = "/api/v1";

const SERVER_ERROR_MIN = 500;
// D42: what a page says for a server-side failure. The Gateway's own 502/503/504 page has no API body;
// the error handler's bare "Internal Server Error" gives the user nothing to act on.
export const NOT_REACHABLE = "The service is not reachable right now. Try again in a moment.";
export const WENT_WRONG =
  "Something went wrong on our side. Try again, and if it keeps happening, tell us.";

function messageFor(status, apiBody) {
  if (apiBody.code === "INTERNAL") return WENT_WRONG;
  if (apiBody.error) return apiBody.error;
  return status >= SERVER_ERROR_MIN ? NOT_REACHABLE : `Request failed with status ${status}`;
}

// A non-2xx answer. code and details come from the API's { error, code, details } body (docs/API.md);
// an answer that is not that JSON (a proxy's HTML error page) keeps its status with code null.
// dependency is set on a 503 UNAVAILABLE: "database", "storage" or "service" (D42).
export class ApiError extends Error {
  constructor(status, body) {
    const apiBody = body && typeof body === "object" ? body : {};
    super(messageFor(status, apiBody));
    this.name = "ApiError";
    this.status = status;
    this.code = apiBody.code ?? null;
    this.details = Array.isArray(apiBody.details) ? apiBody.details : [];
    this.dependency = typeof apiBody.dependency === "string" ? apiBody.dependency : null;
  }
}

function buildHeaders(body, token) {
  const headers = { Accept: "application/json" };
  if (body !== undefined && !(body instanceof FormData))
    headers["Content-Type"] = "application/json";
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}

function encodeBody(body) {
  if (body === undefined || body instanceof FormData) return body;
  return JSON.stringify(body);
}

async function readBody(response) {
  if (response.status === 204) return null;
  const type = response.headers.get("Content-Type") || "";
  if (!type.includes("application/json")) return null;
  try {
    return await response.json();
  } catch {
    return null;
  }
}

export async function request(path, { method = "GET", body, token, signal } = {}) {
  const response = await fetch(`${API_BASE}${path}`, {
    method,
    headers: buildHeaders(body, token),
    body: encodeBody(body),
    ...(signal ? { signal } : {}),
  });
  const parsed = await readBody(response);
  if (!response.ok) throw new ApiError(response.status, parsed);
  return parsed;
}
