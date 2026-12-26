# FIT File Viewer

A browser-based tool to visualize and analyze cycling routes from `.fit` files — built out of frustration with a $30 GPS and a sync app that never worked.

**[→ Live demo](https://bike-routes.vercel.app/)**

## The problem

The Van Rysel [GPS100](https://support.decathlon.co.uk/van-rysel-gps-100) is a cheap (~$30 USD) bike GPS that records basic data: the route, avg speed, moving time, max speed, etc. The issue is Decathlon Connect, its companion app, which never reliably synced the device. Routes were stuck on the device.

Buying a more expensive GPS for my use case just to fix a software problem felt wrong. So I vibe coded this instead.

I have since moved to a Garmin Edge 540, and the app grew with it: it now also shows heart rate, cadence, elevation and the other data a Garmin records. The GPS100 still works.

## View routes
![View Routes](public/view_routes.gif)

## View stats
![View Stats](public/view_stats.gif)

## Calendar
![Calendar](public/view_calendar.png)

## AI Coach
![AI Coach](public/ai_coach.png)

*Screenshots use made-up sample rides.*

---

## What it does

Plug your GPS into your laptop, open the app, upload the `.fit` files (or drag and drop them) and the app will show the new routes. No account, no cloud sync, and your ride files are never uploaded anywhere.

**Route library**
- List of all your rides, sortable by date, distance, moving time, avg speed, ascent, avg heart rate, max speed, calories and elapsed time
- Upload several `.fit` files at once; routes you already have are skipped
- Search by route name (press `/` to focus the search)
- Click any route to open its full-screen detail with an interactive map

**Route detail**
- Works with basic GPS units (Van Rysel GPS100) and Garmin bike computers such as the Edge 540 (`enhanced_speed` / `enhanced_altitude` fields)
- Summary of the ride: distance, speeds, ascent/descent, heart rate, cadence, power, temperature and training effect (whatever the device recorded)
- Elevation, heart rate, cadence and speed charts along the route; hover the chart to see that point on the map
- Estimated power (no power meter needed): physics model from speed, elevation, rider weight (read from the Garmin profile) and bike weight. Reasonably accurate on climbs, rough on flat roads (wind and drafting aren't in the file)

**Stats dashboard**
- Totals across all routes: distance, moving time, calories, number of rides
- Your numbers for the current month

**Analysis views**
- Training over time: distance, time, rides, speed, ascent and calories for the last 7 days, 30 days, 12 months, this year or all time, compared with the previous period
- Calendar view: see your rides laid out by month
- Wrapped: a yearly summary in story format, with a shareable image

**AI Coach** *(runs on your machine; its interface is in Spanish)*
- **Summary**: training load, recovery, volume trend and today's session. These are computed by rules, so they work instantly and without any AI model. It also lists what data is missing for a conclusive analysis
- **Coach analysis**: a local model explains your load, recovery and trend, and writes a 2-week plan. The app checks the plan against the computed targets and flags numbers that don't appear in your data
- **Chat**: ask follow-up questions about the analysis
- **7-day plan**: a checklist that stays put while you train. Rides you upload check off the session of their day, or the closest one if it was a rest day, and show how they compare with what was planned. If you skip a session or ride much harder than planned, it proposes changes for you to accept. You can rearrange it and export it to your calendar (`.ics`)
- Optional profile: goal and date, weekly hours, training days, max heart rate and FTP
- Uses [Ollama](https://ollama.com/) or, without it, a model in your browser. See [AI Coach setup](#ai-coach-setup)

**Device sync** *(no server, no account)*
- Sync routes between devices over your local WiFi using WebRTC P2P
- Works entirely in the browser — route data never leaves your network
- QR-code based handshake: laptop shows a QR, phone scans it, phone shows a QR, laptop scans it, done
- Only sends routes the receiving device doesn't already have (diff by activity timestamp)
- Handles large routes automatically via chunked transfer

**Data management**
- Export the table to Excel (`.xlsx`) or PDF, with your current search and sort order
- Export all routes to a `.json` backup file
- Import from a previous backup
- Share any route as an image, drawn over a real map
- Edit a route's name and data, or delete it

## Privacy

Your routes are stored in your browser's IndexedDB, and your coach profile, 7-day plan and settings in localStorage. There is no backend: the app is a static site, and your rides are never uploaded.

The app does make these outside requests:

- **Map tiles** come from OpenStreetMap France, so that server can see which map areas you view
- **Leaflet** (the map library) is also loaded from the unpkg CDN
- **The in-browser AI model** is downloaded the first time you use it

The AI Coach sends your training data only to the Ollama server you configure, which is your own machine by default.

## Tech stack

- React + Vite
- Chakra UI
- Leaflet (maps)
- [fit-file-parser](https://github.com/jimmykane/fit-parser)
- Recharts (charts)
- write-excel-file and jsPDF (table export)
- Ollama (local AI) and [WebLLM](https://webllm.mlc.ai/) (in-browser AI)

## Run locally

Requires Node.js 20.19+ or 22.12+.

```bash
npm install
npm run dev
```

## AI Coach setup

The Summary and 7-day plan tabs need no setup. For the written analysis and the chat, pick one:

**Ollama (recommended)**: faster and more accurate.

1. Install [Ollama](https://ollama.com/) and open it
2. Download the default model: `ollama pull qwen3:8b`
3. If you use the live demo instead of localhost, allow its origin and restart Ollama. On macOS:

   ```bash
   launchctl setenv OLLAMA_ORIGINS "https://bike-routes.vercel.app"
   ```

You can change the server URL and model in the coach's settings. When running locally, `VITE_OLLAMA_URL` and `VITE_OLLAMA_MODEL` set the defaults.

**In-browser model**: nothing to install, but slower and less accurate. It runs Phi-3.5-mini-instruct through WebLLM and downloads ~2.3 GB the first time. To use another [WebLLM model](https://github.com/mlc-ai/web-llm?tab=readme-ov-file#built-in-models), change `MODEL_ID` in [`src/components/AICoachDialog.jsx`](src/components/AICoachDialog.jsx).

## Contributing

PRs are welcome. The stack is React + Vite, so the setup is straightforward:

```bash
npm install
npm run dev
```

A few pointers to get oriented:

- **Route data** is read from `.fit` files in [`src/utils/fitParser.js`](src/utils/fitParser.js) and persisted to IndexedDB via [`src/utils/routeStorage.js`](src/utils/routeStorage.js)
- **Main screen and actions** live in [`src/App.jsx`](src/App.jsx), and the route list in [`src/components/RouteList.jsx`](src/components/RouteList.jsx)
- **Map view** is in [`src/components/Map.jsx`](src/components/Map.jsx) (Leaflet)
- **AI Coach**
  - Rule-based metrics: [`src/utils/trainingMetrics.js`](src/utils/trainingMetrics.js)
  - Prompt and answer checks: [`src/utils/trainingAnalyzer.js`](src/utils/trainingAnalyzer.js)
  - 7-day plan: [`src/utils/weekPlanner.js`](src/utils/weekPlanner.js) lays it out, [`src/utils/weekProgress.js`](src/utils/weekProgress.js) saves it and matches rides to its sessions
  - Ollama client: [`src/utils/ollamaClient.js`](src/utils/ollamaClient.js)
  - UI: [`src/components/AICoachDialog.jsx`](src/components/AICoachDialog.jsx)
- **Analysis dialogs** (over time, calendar and Wrapped) are in [`src/components/`](src/components/)
- **Device sync** — WebRTC signaling and SDP encoding in [`src/utils/webrtcSync.js`](src/utils/webrtcSync.js), UI flow in [`src/components/SyncDialog.jsx`](src/components/SyncDialog.jsx)

Before opening a PR, run the linter. If you touched the coach, also run its evaluation on synthetic training scenarios:

```bash
npm run lint
npm run eval:coach            # rules only, no model needed
npm run eval:coach -- --llm   # also checks the answers from Ollama
```

## Compatibility

Built for the Van Rysel GPS100 and now used with a Garmin Edge 540. Should work with any device that exports standard `.fit` files (Garmin, Wahoo, etc.), but not extensively tested across devices.

## License

[MIT](LICENSE)
