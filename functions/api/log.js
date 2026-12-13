// Catch-up log for the map's "while you were away" panel. Passes the request on to the recorder Worker (worker/recorder.js)
// whose address is the RECORDER_URL setting of this Pages project, e.g. https://planes-recorder.<name>.workers.dev
// Without that setting it answers { ok: false } and the map just shows what it saved itself before it was switched off.
export async function onRequest({ request, env }) {
  const headers = { "Content-Type": "application/json", "Cache-Control": "no-store" };
  if (!env.RECORDER_URL) return new Response(JSON.stringify({ ok: false, error: "recorder not connected" }), { headers });
  try {
    const since = new URL(request.url).searchParams.get("since") || "0";
    const up = await fetch(env.RECORDER_URL.replace(/\/$/, "") + "/log?since=" + encodeURIComponent(since), { signal: AbortSignal.timeout(8000) });
    return new Response(await up.text(), { status: up.ok ? 200 : 502, headers });
  } catch (e) {
    return new Response(JSON.stringify({ ok: false, error: String(e && e.message || e) }), { status: 502, headers });
  }
}
