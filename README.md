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

The dashboard uses the supplied `366_Daily_Hadiths_Calendar.csv`, imported as
a local 366-entry calendar in `data/daily-hadith.json`. It displays the theme,
English translation, Arabic text, source reference, and daily reflection.
Entries are assigned by month and day, including a dedicated February 29 entry,
with no upstream request when the dashboard starts.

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
proxy fails. Countries in `CENTRAL_PRAYER_AREAS` use the centrally published
local Asr convention and a named AlAdhan method when available. Other places,
including the UK and USA, default to Hanafi Asr (`school=1`, Mithl-II).
AlAdhan's school option affects Asr; its calculation method sets the solar
angles used for Fajr, Maghrib, and Isha. Country identification comes from the
server's cached WeatherAPI location response, using the same client GPS
coordinates as weather.
The centralized set currently covers the Arab League countries, plus
Indonesia, Malaysia, Singapore, and Turkey. This uses the regional calculation
as an approximation; it is not a direct feed from every country's government
timetable, so a local mosque's published time can differ.
Set these environment variables in Render:

| Variable | Purpose |
|---|---|
| `DASH_LATITUDE`, `DASH_LONGITUDE` | Fixed location (skips browser geolocation and IP lookup) |
| `DASH_TIMEZONE` | e.g. `Asia/Dubai` |
| `DASH_COUNTRY_CODE` / `DASH_CITY` | Sets fallback location and its regional prayer method |
| `DASH_PRAYER_METHOD` | Force an AlAdhan calculation method (`0`–`23`) |
| `WEATHERAPI_KEY` | WeatherAPI.com API key; keep it in Render, not in client code |

Start command: `python3 dashboard_server.py` (it honours Render's `PORT`).

For local weather testing, add your WeatherAPI.com key to the ignored `.env`
file (see `.env.example`). The local server reads `.env` when a weather request
arrives, so you do not need to put the key in client code. Restart the local
server after pulling server-code changes.
To preview Dundee locally, open `http://127.0.0.1:8000/?testLocation=dundee`.
This local-only override uses Dundee coordinates and UK local time; normal
browser geolocation remains unchanged on other URLs and on Render.

## Changing audio times

Settings > Scheduled recordings has a start time for each recitation, plus the
day for Al-Kahf. Settings are saved per device (Safari localStorage).
