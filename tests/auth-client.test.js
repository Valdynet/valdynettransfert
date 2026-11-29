"use strict";
// Run: node --test tests/auth-client.test.js
// Runs the real assets/js/auth.js in a simulated browser to prove how the Supabase client gets configured.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const authSrc = fs.readFileSync(path.join(__dirname, "../assets/js/auth.js"), "utf8");
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const jwt = (role) => `${b64({ alg: "HS256" })}.${b64({ role })}.sig`;
const URL_ = "https://abcd.supabase.co", PUB = "sb_publishable_abc123";
const PLACEHOLDERS = { url: "YOUR_SUPABASE_URL", publishableKey: "YOUR_SUPABASE_PUBLISHABLE_KEY" };

function boot({ file = "missing", api = { status: 404 }, role = "customer", hash = "", els = {}, signInError = null, signInThrows = null, user } = {}) {
  const log = { clients: [], fetches: [], signUp: null, signIn: null, signedOut: false, authCb: null };
  const store = () => { const m = {}; return { getItem: (k) => m[k] ?? null, setItem: (k, v) => { m[k] = v; } }; };
  const sb = { console, setTimeout, URLSearchParams, atob: (s) => Buffer.from(s, "base64").toString("binary"),
    location: { href: "", hash, origin: "https://site.test", replace(u) { sb.replaced = u; }, assign() {} }, localStorage: store(), sessionStorage: store() };
  sb.window = sb;
  sb.document = { getElementById: (id) => els[id] || null, querySelector: (q) => els[q] || null, createElement: () => ({}),
    head: { append(el) { queueMicrotask(() => { if (file === "missing") el.onerror(); else { sb.VT_SUPABASE = file; el.onload(); } }); } } };
  sb.fetch = async (url) => { log.fetches.push(url); return api.status && api.status !== 200 ? { ok: false, status: api.status, json: async () => ({}) } : { ok: true, status: 200, json: async () => api.json }; };
  const u = user === undefined ? { id: "u1", email: "jean@example.com" } : user;
  const fake = { auth: {
      signUp: async (a) => { log.signUp = a; return { error: null }; },
      signInWithPassword: async (a) => { log.signIn = a; if (signInThrows) throw signInThrows; return signInError ? { data: null, error: signInError } : { data: { user: { id: "u1" } }, error: null }; },
      signOut: async () => { log.signedOut = true; return {}; },
      getUser: async () => ({ data: { user: u } }),
      getSession: async () => ({ data: { session: u ? { user: u } : null } }),
      onAuthStateChange: (cb) => { log.authCb = cb; return {}; } },
    from: () => ({ select: () => ({ eq: () => ({ single: async () => ({ data: { role, first_name: "Jean" } }) }) }) }) };
  sb.supabase = { createClient: (url, key, opts) => { log.clients.push({ url, key, opts }); return fake; } };
  vm.runInNewContext(authSrc, sb);
  return { A: sb.VTAuth, sb, log };
}
function form(panel, values) {
  const note = { textContent: "", className: "" }, btn = { disabled: false }, st = { reset: false };
  const elements = Object.fromEntries(Object.entries(values).map(([k, v]) => [k, typeof v === "boolean" ? { checked: v, value: "" } : { value: v }]));
  return { note, st, elements, querySelector: (s) => (s === ".note" ? note : btn), closest: () => ({ id: panel }), reset: () => { st.reset = true; } };
}
const signUp = () => form("panel-up", { first: "Jean", last: "Dupont", email: "jean@example.com", phone: "+50900000000", country: "Haïti", password: "Abcdef12" });
const signIn = () => form("panel-in", { email: "jean@example.com", password: "Abcdef12", remember: true });

test("settings in supabase-config.js are used directly (no dependency on Netlify Functions)", async () => {
  const { A, log } = boot({ file: { url: URL_, publishableKey: PUB } });
  await A.getClient();
  assert.equal(log.clients[0].url, URL_); assert.equal(log.clients[0].key, PUB);
  assert.ok(!log.fetches.includes("/api/config"));
});
test("placeholders left in place: falls back to /api/config (env variables)", async () => {
  const { A, log } = boot({ file: PLACEHOLDERS, api: { status: 200, json: { supabaseUrl: URL_, supabaseAnonKey: PUB } } });
  await A.getClient();
  assert.equal(log.clients[0].key, PUB); assert.ok(log.fetches.includes("/api/config"));
});
test("placeholders and no working /api/config (404 or 503): clear message, no client", async () => {
  for (const status of [404, 503]) {
    const { A, log } = boot({ file: PLACEHOLDERS, api: { status } });
    const f = signUp(); await A.submit(f);
    assert.match(f.note.textContent, /Configuration Supabase manquante.*supabase-config\.js/);
    assert.equal(f.note.className, "error"); assert.equal(log.clients.length, 0);
  }
});
test("missing config file (404) also falls back, then reports the problem", async () => {
  const { A } = boot({ file: "missing", api: { status: 404 } });
  const f = signIn(); await A.submit(f);
  assert.match(f.note.textContent, /Configuration Supabase manquante/);
});
test("a secret or service_role key is refused (file or /api/config)", async () => {
  let { A, log } = boot({ file: { url: URL_, publishableKey: "sb_secret_zzz" } });
  let f = signUp(); await A.submit(f);
  assert.match(f.note.textContent, /Clé non autorisée/); assert.equal(log.clients.length, 0);
  ({ A, log } = boot({ file: PLACEHOLDERS, api: { status: 200, json: { supabaseUrl: URL_, supabaseAnonKey: jwt("service_role") } } }));
  f = signUp(); await A.submit(f);
  assert.match(f.note.textContent, /Clé non autorisée/); assert.equal(log.clients.length, 0);
});
test("the legacy anon JWT is accepted", async () => {
  const { A, log } = boot({ file: { url: URL_, publishableKey: jwt("anon") } });
  await A.getClient(); assert.equal(log.clients.length, 1);
});
test("Sign Up calls Supabase Auth with e-mail, password, redirect and profile metadata", async () => {
  const { A, log } = boot({ file: { url: URL_, publishableKey: PUB } });
  const f = signUp(); await A.submit(f);
  assert.equal(log.signUp.email, "jean@example.com"); assert.equal(log.signUp.password, "Abcdef12");
  assert.equal(log.signUp.options.emailRedirectTo, "https://site.test/index.html");
  assert.deepEqual(JSON.parse(JSON.stringify(log.signUp.options.data)), { first_name: "Jean", last_name: "Dupont", phone: "+50900000000", country: "Haïti" }); // JSON round-trip: the object comes from the simulated browser realm
  assert.match(f.note.textContent, /e-mail de confirmation/); assert.equal(f.note.className, "note"); assert.ok(f.st.reset);
});
test("Sign In goes to the customer dashboard, or the admin page for an admin (role read from the database)", async () => {
  let { A, sb } = boot({ file: { url: URL_, publishableKey: PUB } });
  await A.submit(signIn()); assert.equal(sb.location.href, "/customer/dashboard.html");
  ({ A, sb } = boot({ file: { url: URL_, publishableKey: PUB }, role: "admin" }));
  await A.submit(signIn()); assert.equal(sb.location.href, "/admin/dashboard.html");
});

// ---- Netlify Function /api/config and the shipped config file ----
const cfg = require("../netlify/functions/config").handler;
const withEnv = async (env, fn) => { const keep = { ...process.env }; Object.assign(process.env, env); try { return await fn(); } finally { for (const k of Object.keys(env)) { if (k in keep) process.env[k] = keep[k]; else delete process.env[k]; } } };
test("/api/config: names SUPABASE_URL + SUPABASE_ANON_KEY work; the service key never leaks", async () => {
  const r = await withEnv({ SUPABASE_URL: URL_, SUPABASE_ANON_KEY: PUB, SUPABASE_SERVICE_ROLE_KEY: "TOP-SECRET-VALUE" }, () => cfg());
  assert.equal(r.statusCode, 200); assert.equal(JSON.parse(r.body).supabaseAnonKey, PUB); assert.doesNotMatch(r.body, /TOP-SECRET-VALUE/);
});
test("/api/config: reports missing variables, accepts SUPABASE_PUBLISHABLE_KEY, refuses a secret key", async () => {
  const none = await withEnv({ SUPABASE_URL: "", SUPABASE_ANON_KEY: "", SUPABASE_PUBLISHABLE_KEY: "" }, () => cfg());
  assert.equal(none.statusCode, 503); assert.equal(JSON.parse(none.body).error, "NOT_CONFIGURED");
  const alias = await withEnv({ SUPABASE_URL: URL_, SUPABASE_ANON_KEY: "", SUPABASE_PUBLISHABLE_KEY: PUB }, () => cfg());
  assert.equal(JSON.parse(alias.body).supabaseAnonKey, PUB);
  const bad = await withEnv({ SUPABASE_URL: URL_, SUPABASE_ANON_KEY: jwt("service_role"), SUPABASE_PUBLISHABLE_KEY: "" }, () => cfg());
  assert.equal(bad.statusCode, 503); assert.equal(JSON.parse(bad.body).error, "KEY_NOT_ALLOWED");
});
test("the shipped supabase-config.js holds the project URL and a publishable key, never a secret", () => {
  const f = fs.readFileSync(path.join(__dirname, "../assets/js/supabase-config.js"), "utf8");
  assert.match(f, /url: "https:\/\/yzhbjzpmhwonlpeudfvo\.supabase\.co"/);
  assert.match(f, /publishableKey: "sb_publishable_[\w-]{20,}"/);
  assert.doesNotMatch(f, /YOUR_SUPABASE|sb_secret_\w{8,}|eyJ/);
});
test("no secret key material anywhere in the files served to the browser", () => {
  const root = path.join(__dirname, "..");
  const walk = (d, out = []) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name);
    if (e.isDirectory()) { if (!["node_modules", ".git", "database", "tests", "docs", "scripts", "netlify"].includes(e.name)) walk(p, out); } else if (/\.(html|js|css)$/.test(e.name)) out.push(p); } return out; };
  walk(root).forEach((f) => {
    const t = fs.readFileSync(f, "utf8");
    assert.doesNotMatch(t, /sb_secret_[A-Za-z0-9_-]{8,}/, f);
    for (const m of t.matchAll(/eyJ[\w-]+\.([\w-]+)\.[\w-]+/g)) assert.notEqual(JSON.parse(Buffer.from(m[1], "base64url").toString()).role, "service_role", f);
  });
});

// ---- sessions, e-mail link, logout, errors ----
const tick = () => new Promise((r) => setTimeout(r, 25));
const GOOD = { url: URL_, publishableKey: PUB };
test("e-mail confirmation link: session is created and the customer lands on the dashboard", async () => {
  const { sb, log } = boot({ file: GOOD, hash: "#access_token=abc&refresh_token=x&type=signup", els: { "#panel-in .note": { textContent: "", className: "" } } });
  await tick();
  assert.equal(sb.replaced, "/customer/dashboard.html"); assert.equal(log.clients.length, 1);
});
test("expired confirmation link shows a clear message and creates no session", async () => {
  const note = { textContent: "", className: "" };
  const { sb, log } = boot({ file: GOOD, hash: "#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid", els: { "#panel-in .note": note } });
  await tick();
  assert.match(note.textContent, /expiré/); assert.equal(note.className, "error"); assert.equal(sb.replaced, undefined); assert.equal(log.clients.length, 0);
});
test("password-reset link is left to the reset page (no redirect to the dashboard)", async () => {
  const mkForm = () => ({ hidden: false, addEventListener() {}, elements: {}, querySelectorAll: () => [] });
  const els = { "f-reset": mkForm(), "f-newpass": mkForm() };
  const { sb, log } = boot({ file: GOOD, hash: "#access_token=abc&type=recovery", els });
  await tick();
  assert.equal(sb.replaced, undefined); log.authCb("PASSWORD_RECOVERY");
  assert.equal(els["f-reset"].hidden, true); assert.equal(els["f-newpass"].hidden, false);
});
test("wrong password and unreachable Supabase give useful messages", async () => {
  let { A } = boot({ file: GOOD, signInError: { message: "Invalid login credentials" } });
  let f = signIn(); await A.submit(f);
  assert.equal(f.note.textContent, "E-mail ou mot de passe incorrect."); assert.equal(f.note.className, "error");
  ({ A } = boot({ file: GOOD, signInThrows: new TypeError("Failed to fetch") }));
  f = signIn(); await A.submit(f);
  assert.match(f.note.textContent, /Connexion à Supabase impossible/);
  ({ A } = boot({ file: GOOD, signInError: { message: "Email not confirmed" } }));
  f = signIn(); await A.submit(f);
  assert.match(f.note.textContent, /Confirmez d’abord votre e-mail/);
});
test("protected pages: no session => sent to the home page; session => user and profile returned", async () => {
  let { A, sb } = boot({ file: GOOD, user: null });
  assert.equal(await A.requireUser(), null); assert.equal(sb.replaced, "/index.html#auth");
  ({ A, sb } = boot({ file: GOOD }));
  const ctx = await A.requireUser();
  assert.equal(ctx.user.id, "u1"); assert.equal(ctx.profile.first_name, "Jean"); assert.equal(sb.replaced, undefined);
});
test("logout calls Supabase signOut and returns to the home page", async () => {
  const { A, sb, log } = boot({ file: GOOD });
  await A.logout();
  assert.equal(log.signedOut, true); assert.equal(sb.replaced, "/index.html");
});
