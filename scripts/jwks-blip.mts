/**
 * A reverse proxy in front of the local Supabase stack whose only trick is failing the JWKS
 * endpoint on demand (M1d-07). Run it with `npm run jwks-blip`.
 *
 * WHAT IT IS FOR. `getClaims()` verifies a session's JWT against the project's public signing key,
 * so a failed `GET /auth/v1/.well-known/jwks.json` makes it return an error — and an error there is
 * what `src/app/layout.tsx` turns into `viewer: undefined`, which is the input half of every
 * offline-cache decision in `public/sw.js`. Reaching that state used to need the auth server
 * interfered with, which is why the bug sat unverified across two milestones. This makes it a curl.
 *
 * WHY A PROXY RATHER THAN A PATCH. Editing the app to return `undefined` tests the app's handling
 * of a value the test invented. Failing the request tests the same thing plus everything between:
 * that `getClaims` really does surface a 503 as an error, that it does not retry, and that
 * `src/proxy.ts` reaches its own conclusion about the same failure a beat earlier. All three
 * mattered — the last is how M1d-07 found that the proxy and the render hold *separate* JWKS
 * caches.
 *
 * WHICH KEY REQUEST FAILS IS THE WHOLE INSTRUMENT, so the arming takes two numbers:
 *
 *   curl -X POST 'http://127.0.0.1:54399/__blip/fail?count=1'           # fail the next one
 *   curl -X POST 'http://127.0.0.1:54399/__blip/fail?count=1&after=1'   # pass one, then fail one
 *
 * `after` is not decoration and the tool is nearly useless without it. On a request carrying a
 * session, `src/proxy.ts` asks first and the render asks second, and the two answers are used
 * differently: a proxy that cannot verify treats the reader as signed out and redirects a
 * protected route to the sign-in form, so failing from `after=0` never reaches the render at all.
 * `after=1` is what leaves the proxy satisfied and the render blind, which is the state that
 * produces `viewer: undefined` on a route the reader is actually allowed to see. Both were
 * measured that way; `GET /__blip` reports what is armed and `POST /__blip/clear` disarms.
 *
 * HOW TO SET A RUN UP. The Supabase URL is inlined into the client bundle at build time, so the app
 * has to be *built* against this port, and it has to be a production build because
 * `src/app/offline-cache.tsx` unregisters the worker in development on purpose:
 *
 *   npm run jwks-blip &
 *   NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54399 npm run build
 *   NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54399 npx next start -p 3187
 *
 * Then restart `next start` before any run that counts key requests: `GLOBAL_JWKS` lives ten
 * minutes per module instance, so a warm one makes no request and the arming silently does
 * nothing. Take a fresh `*.localhost` subdomain per run — `m1d07a.localhost:3187` and so on — which
 * is a secure context, gets its own cookie jar, service worker and caches, and lets a run start
 * genuinely signed out without disturbing a session on another port.
 *
 * The request log is half the tool: it prints every call the app makes to Supabase, in order, with
 * the status the upstream gave, which is where the two-key-fetches-per-request pattern was first
 * visible. Query strings are logged with `token`, `token_hash` and `apikey` redacted, because a
 * sign-in link is a bearer credential even on a laptop.
 */

import http from "node:http";

const PORT = Number(process.env.JWKS_BLIP_PORT ?? 54399);
const UPSTREAM = process.env.JWKS_BLIP_UPSTREAM ?? "http://127.0.0.1:54321";

/** How long to wait on the upstream before giving up, so a wedged stack fails a run visibly. */
const UPSTREAM_TIMEOUT = 10_000;

/**
 * The paths that may be failed. Through Kong it is the first; a bare GoTrue answers the second.
 * Matched exactly rather than by suffix, so nothing else that ends in the same filename is caught.
 */
const JWKS_PATHS = ["/auth/v1/.well-known/jwks.json", "/.well-known/jwks.json"];

/** Query parameters worth not writing to a terminal. */
const SECRET_PARAMS = ["token", "token_hash", "apikey"];

/** Key requests still to be passed before failing starts, and how many to fail after that. */
let passFirst = 0;
let failuresLeft = 0;

const server = http.createServer((request, response) => {
  const url = new URL(request.url ?? "/", `http://127.0.0.1:${PORT}`);

  if (url.pathname === "/__blip" || url.pathname.startsWith("/__blip/")) {
    control(url, request, response);
    return;
  }

  if (JWKS_PATHS.includes(url.pathname) && failuresLeft > 0) {
    if (passFirst > 0) {
      passFirst -= 1;
      log("hold ", `${request.method} ${describe(url)}`, `(${passFirst} more before the blip)`);
    } else {
      failuresLeft -= 1;
      log("BLIP ", `503 ${describe(url)}`, `(${failuresLeft} left)`);
      response.writeHead(503, { "content-type": "application/json" });
      // A 5xx rather than a dropped socket, because `@supabase/auth-js` maps both to the same
      // `AuthRetryableFetchError` and a status is easier to read back in a log than a reset.
      response.end(JSON.stringify({ message: "service unavailable (scripts/jwks-blip)" }));
      return;
    }
  }

  forward(request, response, url);
});

function control(url: URL, request: http.IncomingMessage, response: http.ServerResponse) {
  const state = () => ({ passFirst, failuresLeft });

  if (url.pathname === "/__blip" && request.method === "GET") {
    answer(response, 200, state());
    return;
  }

  if (url.pathname === "/__blip/clear" && request.method === "POST") {
    passFirst = 0;
    failuresLeft = 0;
    log("clear", "disarmed");
    answer(response, 200, state());
    return;
  }

  if (url.pathname === "/__blip/fail" && request.method === "POST") {
    // Rejected rather than coerced. `Number("abc")` is `NaN`, which compares false against every
    // threshold below and would disarm the tool while answering 200 — a run in which nothing fails
    // reads exactly like a run whose key cache was warm, and that is a wrong measurement rather
    // than a broken one.
    const count = whole(url.searchParams.get("count") ?? "1");
    const after = whole(url.searchParams.get("after") ?? "0");

    if (count === null || after === null || count < 1) {
      answer(response, 400, { error: "count must be a whole number >= 1, after >= 0" });
      return;
    }

    passFirst = after;
    failuresLeft = count;
    log("armed", `pass ${after} key request(s), then fail ${count}`);
    answer(response, 200, state());
    return;
  }

  // A mistyped control path must not read as a successful arm.
  answer(response, 404, { error: `no such control: ${request.method} ${url.pathname}` });
}

function forward(request: http.IncomingMessage, response: http.ServerResponse, url: URL) {
  const upstream = new URL(url.pathname + url.search, UPSTREAM);

  // The Host header is rewritten so the upstream sees a name that is its own. This Kong does not
  // care — measured, a request carrying `Host: totally.bogus.example` is routed on path and
  // answered 200 — but a proxy that forwards a Host naming itself is lying to anything that does.
  const proxied = http.request(
    upstream,
    { method: request.method, headers: { ...request.headers, host: new URL(UPSTREAM).host } },
    (answered) => {
      log("pass ", `${request.method} ${describe(url)}`, `→ ${answered.statusCode}`);
      response.writeHead(answered.statusCode ?? 502, answered.headers);
      answered.pipe(response);

      // A response that dies after its headers is the failure mode that would otherwise be
      // invisible: the client sees a truncated body or a hang, and the run gets blamed on the app.
      answered.on("error", (error: Error) => {
        log("upstream failed mid-response", error.message);
        response.destroy(error);
      });
    },
  );

  proxied.setTimeout(UPSTREAM_TIMEOUT, () => {
    log("upstream timed out", describe(url));
    proxied.destroy(new Error(`no answer in ${UPSTREAM_TIMEOUT}ms`));
  });

  proxied.on("error", (error: Error) => {
    log("upstream error", error.message);
    // Headers are already gone once the upstream started answering, so there is no status left to
    // send; ending the socket is the only honest signal, and `writeHead` here would throw.
    if (response.headersSent) response.destroy(error);
    else answer(response, 502, { error: error.message });
  });

  request.pipe(proxied);
}

function answer(response: http.ServerResponse, status: number, body: unknown) {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(body));
}

/** A whole number, or `null` for anything else — including `NaN`, negatives and `1.5`. */
function whole(value: string): number | null {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : null;
}

/** The path as logged: query kept, because two PostgREST reads differ only there; secrets removed. */
function describe(url: URL) {
  const params = new URLSearchParams(url.search);
  for (const name of SECRET_PARAMS) {
    if (params.has(name)) params.set(name, "…");
  }
  const search = params.toString();
  return search ? `${url.pathname}?${decodeURIComponent(search)}` : url.pathname;
}

function log(...parts: string[]) {
  console.log(new Date().toISOString(), ...parts);
}

server.listen(PORT, "127.0.0.1", async () => {
  log("start", `http://127.0.0.1:${PORT} → ${UPSTREAM}`);
  log("arm  ", `curl -X POST 'http://127.0.0.1:${PORT}/__blip/fail?count=1&after=1'`);

  // Assert the premise rather than discovering at the end of a run that the arming never fired
  // because the stack was down or the path had moved.
  const probe = await fetch(new URL(JWKS_PATHS[0], UPSTREAM)).catch((error: Error) => error);
  if (probe instanceof Error) log("probe", `upstream unreachable — ${probe.message}`);
  else if (!probe.ok) log("probe", `upstream answered ${probe.status} for ${JWKS_PATHS[0]}`);
  else log("probe", `upstream serving ${JWKS_PATHS[0]}, so arming will bite`);
});
