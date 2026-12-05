// scripts/app-secret.sh against a stand-in kubectl (#53; SEC-1, SEC-10): values stay out of argument
// lists, output and files; an existing Secret keeps what the caller does not give.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { sandbox } from "./stub-lib.mjs";

const b64 = (s) => Buffer.from(s).toString("base64");
const STUBS = { kubectl: "kubectl-stub.sh" };

// Made-up values in the shape of the real ones; none is a real key
const SPACES = { SPACES_KEY: "TESTKEY0123456789AB", SPACES_SECRET: "testsecret+/0123456789abcdefghijklmnopqrstuvwxyz" };
let box;
beforeEach(() => (box = sandbox(STUBS)));
afterEach(() => box.cleanup());

const applied = () =>
  Object.fromEntries([...box.file("apply.stdin").matchAll(/^ {2}([A-Z_]+): "(.*)"$/gm)].map((m) => [m[1], m[2]]));
const calls = () => box.file("kubectl.argv").split("\n").filter(Boolean);
const existing = {
  STUB_EXISTS: "1",
  STUB_DATA_DB_USER: b64("olduser"),
  STUB_DATA_DB_PASSWORD: b64("old-db-password-0123456789"),
  STUB_DATA_JWT_SECRET: b64("old-jwt-secret-0123456789abcdefghijklmnop"),
  STUB_DATA_SPACES_KEY: b64("OLDKEY"),
  STUB_DATA_SPACES_SECRET: b64("OLDSECRET"),
};

test("first run: server-side apply over stdin, defaults and generated values, nothing in argv or output", () => {
  const r = box.run("app-secret.sh", { env: SPACES });
  assert.equal(r.status, 0, r.out);
  const values = applied();
  assert.deepEqual(Object.keys(values), ["DB_USER", "DB_PASSWORD", "JWT_SECRET", "SPACES_KEY", "SPACES_SECRET"]);
  assert.equal(values.DB_USER, "contentcollab");
  assert.match(values.DB_PASSWORD, /^[0-9a-f]{48}$/);
  assert.match(values.JWT_SECRET, /^[0-9a-f]{64}$/);
  assert.equal(values.SPACES_KEY, SPACES.SPACES_KEY);
  assert.equal(values.SPACES_SECRET, SPACES.SPACES_SECRET);
  const apply = calls().find((c) => c.includes("apply"));
  assert.match(apply, /apply --server-side --force-conflicts --field-manager=app-secret -f -$/);
  const everywhere = `${box.file("kubectl.argv")}${r.out}`;
  // every value except the 13-character default user name, which is also the namespace
  for (const v of Object.values(values).filter((x) => x.length > 16)) {
    assert.ok(!everywhere.includes(v), "a value leaked into argv or output");
  }
  assert.ok(!calls().some((c) => c.includes("annotate")), "nothing to clean on a new Secret");
});

test("existing Secret: values the caller does not give are kept, the old plain-text annotation is removed", () => {
  const r = box.run("app-secret.sh", { env: { ...existing, ...SPACES } });
  assert.equal(r.status, 0, r.out);
  const values = applied();
  assert.equal(values.DB_USER, "olduser");
  assert.equal(values.DB_PASSWORD, "old-db-password-0123456789");
  assert.equal(values.JWT_SECRET, "old-jwt-secret-0123456789abcdefghijklmnop");
  assert.equal(values.SPACES_KEY, SPACES.SPACES_KEY);
  const removal = /annotate secret app-secrets kubectl\.kubernetes\.io\/last-applied-configuration-$/;
  assert.ok(calls().some((c) => removal.test(c)), calls().join("\n"));
});

test("a value with a quote, a space or a newline is refused before anything is applied", () => {
  for (const bad of ['a"b' + "c".repeat(30), "has space" + "c".repeat(30), "line\nbreak" + "c".repeat(30)]) {
    const r = box.run("app-secret.sh", { env: { ...SPACES, SPACES_SECRET: bad } });
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /SPACES_SECRET has characters other than/);
  }
  assert.ok(!calls().some((c) => c.includes("apply")));
});

test("the template placeholder and short passwords are refused", () => {
  let r = box.run("app-secret.sh", { env: { ...SPACES, SPACES_KEY: "REPLACE_ME" } });
  assert.equal(r.status, 1);
  assert.match(r.out, /SPACES_KEY is still the template placeholder/);
  r = box.run("app-secret.sh", { env: { ...SPACES, JWT_SECRET: "short" } });
  assert.equal(r.status, 1);
  assert.match(r.out, /JWT_SECRET must be at least 32 characters/);
  r = box.run("app-secret.sh", { env: { ...SPACES, DB_PASSWORD: "short" } });
  assert.equal(r.status, 1);
  assert.match(r.out, /DB_PASSWORD must be at least 16 characters/);
  assert.ok(!calls().some((c) => c.includes("apply")));
});

test("a read error other than NotFound stops the run: no blind new database password", () => {
  const error = 'Error from server (Forbidden): secrets "app-secrets" is forbidden';
  const r = box.run("app-secret.sh", { env: { ...SPACES, STUB_GET_ERROR: error } });
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /cannot read app-secrets/);
  assert.ok(!calls().some((c) => c.includes("apply")));
});

test("the namespace must exist: the message names the command that creates it", () => {
  const r = box.run("app-secret.sh", { env: { ...SPACES, STUB_NO_NAMESPACE: "1" } });
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /kubectl apply -f k8s\/base\/namespace\.yaml/);
  assert.ok(!calls().some((c) => c.includes("apply")));
});

test("without Spaces values on a new Secret the keys are applied empty, with a warning", () => {
  const r = box.run("app-secret.sh");
  assert.equal(r.status, 0, r.out);
  assert.equal(applied().SPACES_KEY, "");
  assert.equal(applied().SPACES_SECRET, "");
  assert.match(r.out, /SPACES_KEY is empty: uploads fail until it is set/);
});

test("KUBE_CONTEXT is passed to every kubectl call and the target is printed", () => {
  const r = box.run("app-secret.sh", { env: { ...SPACES, KUBE_CONTEXT: "minikube" } });
  assert.equal(r.status, 0, r.out);
  assert.ok(calls().every((c) => c.startsWith("--context minikube ")), calls().join("\n"));
  assert.match(r.out, /context minikube, namespace contentcollab/);
});

test("RESTART=1 restarts api and worker so they read the new values, only when the Secret existed", () => {
  let r = box.run("app-secret.sh", { env: { ...existing, ...SPACES, RESTART: "1" } });
  assert.equal(r.status, 0, r.out);
  assert.ok(calls().some((c) => c.endsWith("rollout restart deployment/api")));
  assert.ok(calls().some((c) => c.endsWith("rollout restart deployment/worker")));
  box.cleanup();
  box = sandbox(STUBS);
  r = box.run("app-secret.sh", { env: { ...SPACES, RESTART: "1" } });
  assert.equal(r.status, 0, r.out);
  assert.ok(!calls().some((c) => c.includes("rollout restart")), "a first run has nothing to restart");
});

test("the summary says where each key came from and never prints a value", () => {
  const r = box.run("app-secret.sh", { env: { ...existing, SPACES_KEY: SPACES.SPACES_KEY } });
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /DB_PASSWORD: kept/);
  assert.match(r.out, /SPACES_KEY: from the environment/);
  assert.ok(!r.out.includes(SPACES.SPACES_KEY));
});

test("an existing Secret that lacks DB_PASSWORD stops the run instead of generating a new one", () => {
  const { STUB_DATA_DB_PASSWORD, ...withoutPassword } = existing;
  const r = box.run("app-secret.sh", { env: { ...withoutPassword, ...SPACES } });
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /DB_PASSWORD is missing from the existing Secret/);
  assert.ok(!calls().some((c) => c.includes("apply")));
});

test("a kept value with characters that would not survive the YAML is refused, not rewritten", () => {
  const bad = b64('pa"ss\\word0123456789');
  const r = box.run("app-secret.sh", { env: { ...existing, ...SPACES, STUB_DATA_DB_PASSWORD: bad } });
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /DB_PASSWORD in the existing Secret has characters other than/);
  assert.ok(!calls().some((c) => c.includes("apply")));
});

test("a kept template placeholder is refused: the template was applied unedited", () => {
  const r = box.run("app-secret.sh", { env: { ...existing, ...SPACES, STUB_DATA_DB_PASSWORD: b64("REPLACE_ME") } });
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /DB_PASSWORD in the existing Secret is still the template placeholder/);
  assert.ok(!calls().some((c) => c.includes("apply")));
});

test("a failing apply fails the run and says nothing was applied", () => {
  const r = box.run("app-secret.sh", { env: { ...SPACES, STUB_APPLY_FAIL: "1" } });
  assert.notEqual(r.status, 0, r.out);
  assert.doesNotMatch(r.out, /Applied app-secrets/);
});

test("NAMESPACE and SECRET_NAME must be Kubernetes names", () => {
  for (const env of [{ NAMESPACE: "a\nb" }, { NAMESPACE: "--all-namespaces" }, { SECRET_NAME: "-x" }, { SECRET_NAME: "UPPER" }]) {
    const r = box.run("app-secret.sh", { env: { ...SPACES, ...env } });
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /must be a Kubernetes name/);
  }
  assert.equal(calls().length, 0);
});

test("a failed annotation removal is a loud warning and does not hide the applied Secret", () => {
  const r = box.run("app-secret.sh", { env: { ...existing, ...SPACES, STUB_ANNOTATE_FAIL: "1" } });
  assert.match(r.out, /WARNING: the plain-text last-applied-configuration annotation could not be removed/);
  assert.match(r.out, /Applied app-secrets/);
});

test("a different DB_PASSWORD over an existing one is refused unless DB_PASSWORD_ROTATED=1", () => {
  const changed = "new-db-password-0123456789";
  let r = box.run("app-secret.sh", { env: { ...existing, ...SPACES, DB_PASSWORD: changed } });
  assert.notEqual(r.status, 0, r.out);
  assert.match(r.out, /DB_PASSWORD differs from the one in the existing Secret/);
  assert.ok(!calls().some((c) => c.includes("apply")), "nothing may be applied");
  assert.ok(!r.out.includes(changed), "the value must not be printed");
  r = box.run("app-secret.sh", { env: { ...existing, ...SPACES, DB_PASSWORD: changed, DB_PASSWORD_ROTATED: "1" } });
  assert.equal(r.status, 0, r.out);
  assert.equal(applied().DB_PASSWORD, changed);
});

test("the same DB_PASSWORD as the existing one is accepted without DB_PASSWORD_ROTATED", () => {
  const r = box.run("app-secret.sh", { env: { ...existing, ...SPACES, DB_PASSWORD: "old-db-password-0123456789" } });
  assert.equal(r.status, 0, r.out);
});

// Email provider (#44, #217): optional; the worker skips email jobs while either is missing
const BREVO = { BREVO_API_KEY: "xkeysib-0123456789abcdef-TESTONLY", BREVO_SENDER_EMAIL: "sender@example.com" };

test("BREVO_API_KEY and BREVO_SENDER_EMAIL from the environment are applied, kept out of argv and output", () => {
  const r = box.run("app-secret.sh", { env: { ...SPACES, ...BREVO } });
  assert.equal(r.status, 0, r.out);
  assert.equal(applied().BREVO_API_KEY, BREVO.BREVO_API_KEY);
  assert.equal(applied().BREVO_SENDER_EMAIL, BREVO.BREVO_SENDER_EMAIL);
  assert.ok(!`${box.file("kubectl.argv")}${r.out}`.includes(BREVO.BREVO_API_KEY), "the API key leaked");
  assert.match(r.out, /BREVO_API_KEY: from the environment/);
});

test("without Brevo values they are left out of the Secret, so the worker skips email jobs", () => {
  const r = box.run("app-secret.sh", { env: SPACES });
  assert.equal(r.status, 0, r.out);
  assert.equal(applied().BREVO_API_KEY, undefined);
  assert.equal(applied().BREVO_SENDER_EMAIL, undefined);
  assert.match(r.out, /BREVO_API_KEY: not set/);
});

test("Brevo values already in the cluster are kept when the caller gives none", () => {
  const stored = { STUB_DATA_BREVO_API_KEY: b64(BREVO.BREVO_API_KEY), STUB_DATA_BREVO_SENDER_EMAIL: b64(BREVO.BREVO_SENDER_EMAIL) };
  const r = box.run("app-secret.sh", { env: { ...existing, ...SPACES, ...stored } });
  assert.equal(r.status, 0, r.out);
  assert.equal(applied().BREVO_API_KEY, BREVO.BREVO_API_KEY);
  assert.equal(applied().BREVO_SENDER_EMAIL, BREVO.BREVO_SENDER_EMAIL);
  assert.match(r.out, /BREVO_SENDER_EMAIL: kept/);
});

test("a sender that is not an email address, or a placeholder API key, is refused before anything is applied", () => {
  let r = box.run("app-secret.sh", { env: { ...SPACES, ...BREVO, BREVO_SENDER_EMAIL: "not an email" } });
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /BREVO_SENDER_EMAIL is not an email address/);
  r = box.run("app-secret.sh", { env: { ...SPACES, ...BREVO, BREVO_API_KEY: "REPLACE_ME" } });
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /BREVO_API_KEY is still the template placeholder/);
  assert.ok(!calls().some((c) => c.includes("apply")));
});
