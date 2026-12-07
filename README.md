# iPad Living Room Dashboard

A personal living room dashboard designed to run on an iPad using Safari. It provides a central interface for dashboard content, settings, and scheduled Quran recitation.

## Features

- **iPad-friendly interface** — Designed for use on an iPad through Safari.
- **Scheduled Quran recitation** — Plays selected recitations according to a configured schedule.
- **Surah Al-Baqarah** — Daily scheduled playback.
- **Surah Ya-Sin** — Daily scheduled playback at 05:00.
- **Surah Al-Kahf** — Scheduled playback on Fridays.
- **Audio settings** — Manage audio-related preferences through the dashboard.
- **Local audio files** — Quran recitations are stored within the project.
- **Automatic scheduling** — Includes audio initialisation logic to support scheduled playback in iPad Safari.
- **Local network access** — Accessible from an iPad connected to the same network as the host computer.

## Audio Schedule

The intended schedule uses UAE local time (GST, UTC+4).

| Day | Time | Recitation |
|---|---|---|
| Daily | 02:00 | Surah Al-Baqarah |
| Daily | 05:00 | Surah Ya-Sin |
| Friday | 12:15 | Surah Al-Kahf |

Actual playback depends on the host server, network availability, and iPadOS/Safari background behaviour.

## Daily Hadith

The dashboard uses a local pool of 366 short English narrations from Sahih
al-Bukhari in `data/daily-hadith.json`. Entries are shuffled once in the data
file and assigned by month and day; February 29 has its own entry. This keeps
the same narration on the same calendar date each year and does not require an
upstream request when the dashboard starts. Each entry links to its Bukhari
reference on Sunnah.com. The source collection is the `eng-bukhari` edition
from [fawazahmed0/hadith-api](https://github.com/fawazahmed0/hadith-api).

## Project Structure

```text
ipad/
├── index.html
├── css/
├── js/
├── audio/
│   └── quran/
│       ├── baqarah-mishary.mp3
│       ├── yaseen-mishary.mp3
│       └── kahf-mishary.mp3
├── config/
│   └── audio-sources.json
├── dashboard_server.py
├── startup_dashboard.sh
└── README.md

## Continuous operation on iOS 9.3.5

See `SETUP-24-7.md` for deployment, power and playback verification.

The Python server supports MP3 byte ranges for Safari. Run this server rather
than `python -m http.server`. The audio player attempts up to three reconnects
per track after 45 seconds without playback progress, seeking to the last
position. Stop cancels recovery. Safari permission/decoding errors are shown
under Settings > Audio Test. No silent audio loop or video wake-lock is used.

## Deploying on Render

Weather is requested by the server from WeatherAPI.com using the iPad's GPS
coordinates. The server caches each location for 24 hours and serves stale
weather for up to 7 days if the upstream request fails. Weather uses the Free
plan's realtime/forecast endpoint for one day, with AQI and alerts disabled.
Prayer requests use the server with a direct-from-device retry if the server
proxy fails. Set these environment variables in Render:

| Variable | Purpose |
|---|---|
| `DASH_LATITUDE`, `DASH_LONGITUDE` | Fixed location (skips browser geolocation and IP lookup) |
| `DASH_TIMEZONE` | e.g. `Asia/Dubai` |
| `DASH_COUNTRY_CODE` / `DASH_CITY` | Chooses prayer method (AE → 16, else 4) |
| `DASH_PRAYER_METHOD` | Force `4` or `16` |
| `WEATHERAPI_KEY` | WeatherAPI.com API key; keep it in Render, not in client code |

Start command: `python3 dashboard_server.py` (it honours Render's `PORT`).

## Changing audio times

Settings > Scheduled recordings has a start time for each recitation, plus the
day for Al-Kahf. Settings are saved per device (Safari localStorage).
