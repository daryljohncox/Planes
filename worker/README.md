# Plane recorder

A Cloudflare Worker that watches the sky every minute while the Hub is switched off, so the map can show what happened
while it was off. See `recorder.js` for what it records and `functions/api/log.js` for how the map reads it.

**Setup (once)**
1. Deploy the Worker: `cd worker && npx wrangler deploy` (needs `wrangler login`). The first deploy creates the `LOG` KV store.
   Or add a `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` secret to the GitHub repo and run the *Deploy plane recorder*
   workflow (it also runs when `worker/` changes on main).
2. In the Pages project (planes) settings, add the variable `RECORDER_URL` = the Worker address that wrangler printed
   (like `https://planes-recorder.<your-name>.workers.dev`).
3. Open `/api/log` on the map site: `{"ok":true,...}` means it is connected.

**Cost.** Free-plan limits cover it: about 1,440 runs a day (limit 100,000), ~300 KV writes a day (limit 1,000).
If Cloudflare ever blocks it, Workers Paid is about US$5 a month.

`worker/types.js` is the list of rare aircraft types it hunts worldwide; rebuild it with `node tools/gen-recorder-types.js`
after changing RARE_TYPES / WORLD_RARE in index.html.
