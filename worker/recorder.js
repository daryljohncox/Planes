// Plane recorder. Runs every minute on a Cloudflare cron trigger and keeps a 30-day log of what the plane map
// would have noted while the Hub is switched off. The map fetches it from /log on start-up (through /api/log on
// the Pages site) and replays it through its own Rare / Continents / Marton rules, so the rules live in one place.
//   every minute   : planes within 6 km of Marton -> landing / take-off events
//   every 5 minutes: every plane within 60 nm of Marton (sights), plus a rotating worldwide look for rare types
// KV writes are kept to about 300 a day (free plan allows 1000): sights are saved every 5 minutes, Marton state only when it changes.
import { TYPES } from "./types.js";

const HOME = [-40.07, 175.38], M_KM = 6, KEEP_MS = 30 * 86400000, SIGHT_GAP_MS = 2 * 3600000, TYPES_PER_RUN = 20;
const DROP = ["messages", "rssi", "mlat", "tisb", "seen", "seen_pos", "nic", "rc", "nic_baro", "nac_v", "sil_type", "gva", "sda", "version", "alert", "spi", "nav_qnh", "nav_altitude_mcp", "nav_altitude_fms", "nav_heading", "nav_modes", "calc_track", "roll", "mag_heading", "ias", "tas", "mach", "oat", "tat", "wd", "ws", "lastPosition", "rr_lat", "rr_lon"];
const SOURCES = {
  point: (lat, lon, nm) => [
    [`https://api.adsb.lol/v2/point/${lat}/${lon}/${nm}`, "ac"],
    [`https://api.airplanes.live/v2/point/${lat}/${lon}/${nm}`, "ac"],
    [`https://opendata.adsb.fi/api/v2/lat/${lat}/lon/${lon}/dist/${nm}`, "aircraft"],
    [`https://api.adsb.one/v2/point/${lat}/${lon}/${nm}`, "ac"]
  ],
  type: (c) => [[`https://api.adsb.lol/v2/type/${c}`, "ac"], [`https://api.airplanes.live/v2/type/${c}`, "ac"]]
};

function rad(d) { return d * Math.PI / 180; }
function distKm(a, b, c, d) {
  const x = rad(c - a), y = rad(d - b), h = Math.sin(x / 2) ** 2 + Math.cos(rad(a)) * Math.cos(rad(c)) * Math.sin(y / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}
async function fetchList(sources) {
  for (const [url, key] of sources) {
    try {
      const r = await fetch(url, { headers: { "User-Agent": "nest-hub-planes" }, signal: AbortSignal.timeout(5000) });
      if (!r.ok) continue;
      const j = await r.json();
      return (j[key] || j.ac || j.aircraft || []).filter((x) => x.hex && typeof x.lat === "number" && typeof x.lon === "number" && !/^C\d/.test(x.category || ""));
    } catch (e) { /* try the next feed */ }
  }
  return null;
}
function slim(a) {
  const o = {};
  for (const k in a) if (!DROP.includes(k)) o[k] = a[k];
  if (typeof o.flight === "string") o.flight = o.flight.replace(/@/g, "").trim();
  return o;
}
async function getJSON(env, key, d) { try { const v = await env.LOG.get(key, "json"); return v == null ? d : v; } catch (e) { return d; } }

// ---- Marton landings / take-offs (state kept between minutes) ----
function martonEvent(kind, a, t, inferred) {
  return { t, kind, hex: a.hex, flight: (a.flight || "").replace(/@/g, "").trim(), r: a.r || "", ty: a.t || "", desc: a.desc || "", lat: a.lat, lon: a.lon,
    gs: Math.round((a.gs || 0) * 1.852), alt: typeof a.alt_baro === "number" ? a.alt_baro : 0, inferred: !!inferred };
}
function martonStep(m, near, now) {
  const events = [], seen = {};
  near.forEach((a) => {
    seen[a.hex] = 1;
    const gnd = a.alt_baro === "ground", ft = typeof a.alt_baro === "number" ? a.alt_baro : null, prev = m[a.hex], st = prev || (m[a.hex] = { air: false, gnd: false, low: 0, landed: false });
    if (gnd) {
      if (prev && st.air && !st.landed) { events.push(martonEvent("land", a, now, false)); st.landed = true; }
      st.gnd = true; st.air = false;
    } else {
      if (prev && st.gnd) { events.push(martonEvent("off", a, now, false)); st.landed = false; }
      else if (!prev && ft != null && ft < 800 && (a.baro_rate || 0) > 200 && distKm(HOME[0], HOME[1], a.lat, a.lon) < 3) events.push(martonEvent("off", a, now, true));   // first seen low and climbing over the strip
      st.gnd = false; st.air = true; st.landed = false;
      st.low = ft != null && ft < 1200 ? now : 0;
    }
    st.last = now; st.a = slim(a);
  });
  Object.keys(m).forEach((hex) => {
    if (seen[hex]) return;
    const st = m[hex], gone = now - st.last, la = st.a || {};
    // faded from the feed low over the strip while coming down: a landing nobody saw on the ground (small strips often have no ground signal)
    if (gone >= 120000 && st.air && !st.landed && st.low && typeof la.alt_baro === "number" && la.alt_baro < 700 && (la.baro_rate || 0) <= 100 && distKm(HOME[0], HOME[1], la.lat, la.lon) <= M_KM * 0.85) {
      events.push(martonEvent("land", la, st.last, true)); st.landed = true;
    }
    if (gone > 15 * 60000) delete m[hex];
  });
  return events;
}

async function run(env, t) {
  const now = t || Date.now(), minute = Math.floor(now / 60000);
  // --- every minute: Marton ---
  const near = await fetchList(SOURCES.point(HOME[0], HOME[1], 5));
  if (near) {
    const m = await getJSON(env, "marton", { state: {}, events: [] }), before = JSON.stringify(m.state);
    const ev = martonStep(m.state, near.filter((a) => distKm(HOME[0], HOME[1], a.lat, a.lon) <= M_KM), now);
    if (ev.length) m.events = m.events.concat(ev);
    m.events = m.events.filter((e) => now - e.t < KEEP_MS).slice(-600);
    if (ev.length || JSON.stringify(m.state) !== before) await env.LOG.put("marton", JSON.stringify(m));
  }
  // --- every 5 minutes: the area around Marton, plus a slice of the worldwide rare types ---
  if (minute % 5 !== 0) return;
  const area = await fetchList(SOURCES.point(HOME[0], HOME[1], 60)) || [];
  const start = (Math.floor(minute / 5) * TYPES_PER_RUN) % TYPES.length, pick = [];
  for (let i = 0; i < TYPES_PER_RUN && i < TYPES.length; i++) pick.push(TYPES[(start + i) % TYPES.length]);
  const world = [];
  await Promise.all(pick.map(async (c) => { (await fetchList(SOURCES.type(c)) || []).forEach((a) => world.push(a)); }));
  const log = await getJSON(env, "sights", []);
  const byHex = {};
  log.forEach((s) => { if (!byHex[s.hex] || s.last > byHex[s.hex].last) byHex[s.hex] = s; });
  const add = (a, w) => {
    const s = byHex[a.hex];
    if (s && now - s.last < SIGHT_GAP_MS) {
      s.last = now; s.raw = slim(a); if (w) s.w = 1;
    } else {
      const n = { hex: a.hex, first: now, last: now, raw: slim(a) }; if (w) n.w = 1;
      log.push(n); byHex[a.hex] = n;
    }
  };
  area.forEach((a) => add(a, false));
  world.forEach((a) => add(a, true));
  await env.LOG.put("sights", JSON.stringify(log.filter((s) => now - s.last < KEEP_MS).slice(-3000)));
}

export default {
  async scheduled(ev, env, ctx) { ctx.waitUntil(run(env, ev.scheduledTime)); },
  async fetch(req, env) {
    const u = new URL(req.url), cors = { "Access-Control-Allow-Origin": "*", "Content-Type": "application/json", "Cache-Control": "no-store" };
    if (u.pathname !== "/log") return new Response(JSON.stringify({ ok: true, name: "planes-recorder" }), { headers: cors });
    const since = Math.max(0, parseInt(u.searchParams.get("since") || "0", 10) || 0);
    const sights = (await getJSON(env, "sights", [])).filter((s) => s.last >= since);
    const marton = (await getJSON(env, "marton", { events: [] })).events.filter((e) => e.t >= since);
    return new Response(JSON.stringify({ ok: true, now: Date.now(), sights, marton }), { headers: cors });
  }
};
