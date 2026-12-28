# My Bike Routes

A desktop app to visualize and analyze cycling routes from `.fit` files — built out of frustration with a $30 GPS and a sync app that never worked. It runs on your computer, with no account and no server.

**[→ Install it](#install)**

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

On macOS, recent Garmin devices such as the Edge 540 don't show up as a drive. Copy the files with an MTP client such as [OpenMTP](https://openmtp.ganeshrvel.com/) first.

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
- **Max heart rate and FTP**: estimated from your rides and updated with every upload. Without a power meter, FTP is a rough figure based on speed, grade and weight
- **Session review**: when you upload the ride of a planned session, the coach tells you whether you met its goal (time and intensity), what you did well and what to improve. These are fixed rules; with Ollama you can also ask for a comment by the model, which must cite the data behind each point and is checked before it's shown
- Optional profile: goal and date, weekly hours, training days, max heart rate and FTP
- Uses [Ollama](https://ollama.com/) or, without it, a smaller model that runs inside the app. See [AI Coach setup](#ai-coach-setup)

**Data management**
- Export the table to Excel (`.xlsx`) or PDF, with your current search and sort order
- Export all routes to a `.json` backup file
- Import from a previous backup
- Share any route as an image, drawn over a real map
- Edit a route's name and data, or delete it

## Privacy

Everything stays on your computer: your routes in the app's IndexedDB, and your coach profile, 7-day plan and settings in its localStorage. There is no backend, and your rides are never uploaded. That also means there is no other copy, so export a backup from time to time.

The app does make these outside requests:

- **Map tiles** come from OpenStreetMap France, so that server can see which map areas you view
- **The built-in AI model** is downloaded the first time you use it

The AI Coach sends your training data only to the Ollama server you configure, which is your own machine by default.

## Tech stack

- [Tauri](https://tauri.app/) (desktop app)
- React + Vite
- Chakra UI
- Leaflet (maps)
- [fit-file-parser](https://github.com/jimmykane/fit-parser)
- Recharts (charts)
- write-excel-file and jsPDF (table export)
- Ollama (local AI) and [WebLLM](https://webllm.mlc.ai/) (built-in AI)

## Install

There are no prebuilt downloads: you build the app yourself. Only tested on macOS (Apple Silicon). You need:

- Node.js 20.19+ or 22.12+
- [Rust](https://rustup.rs/) 1.92+
- Xcode command line tools: `xcode-select --install`

```bash
npm install
npm run desktop:build
ditto "src-tauri/target/release/bundle/macos/My Bike Routes.app" "/Applications/My Bike Routes.app"
```

To update, close the app, pull the changes and run the same commands. Your routes are kept, since they are stored outside the app.

If you used the app in a browser before, bring your routes with **Data → Export backup** there and **Data → Import backup** here. The coach profile, the 7-day plan and the settings aren't part of the backup.

## Development

```bash
npm run desktop   # desktop app with hot reload
npm run dev       # only the interface, in the browser (doesn't need Rust)
```

Each one keeps its own data, separate from the installed app.

## AI Coach setup

The Summary and 7-day plan tabs need no setup. For the written analysis and the chat, pick one:

**Ollama (recommended)**: faster and more accurate.

1. Install [Ollama](https://ollama.com/) and open it
2. Download the default model: `ollama pull qwen3:8b`

You can change the server URL and model in the coach's settings. The `VITE_OLLAMA_URL` and `VITE_OLLAMA_MODEL` environment variables set the defaults when building.

**Built-in model**: nothing to install, but slower and less accurate. It runs Phi-3.5-mini-instruct through WebLLM and downloads ~2.3 GB the first time. To use another [WebLLM model](https://github.com/mlc-ai/web-llm?tab=readme-ov-file#built-in-models), change `MODEL_ID` in [`src/components/AICoachDialog.jsx`](src/components/AICoachDialog.jsx).

## Contributing

PRs are welcome. See [Development](#development) to run the app. A few pointers to get oriented:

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
- **Desktop app**: the Tauri project is in [`src-tauri/`](src-tauri/), and saving files (system dialog, or a download in the browser) in [`src/utils/saveFile.js`](src/utils/saveFile.js)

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
