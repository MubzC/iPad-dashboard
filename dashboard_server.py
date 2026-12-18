import json
import mimetypes
import os
import sys
import re
import threading
import time
from datetime import datetime
from zoneinfo import ZoneInfo

from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from urllib.error import HTTPError, URLError
from urllib.parse import urlparse, parse_qs, urlencode
from urllib.request import Request, urlopen

mimetypes.add_type("font/woff2", ".woff2")
mimetypes.add_type("font/woff", ".woff")


DASHBOARD_DIR = os.path.dirname(os.path.abspath(__file__))


def load_local_env():
    """Load ignored local .env values without overriding real environment."""
    env_path = os.path.join(DASHBOARD_DIR, ".env")
    try:
        with open(env_path, "r", encoding="utf-8") as env_file:
            for line in env_file:
                line = line.strip()
                if not line or line.startswith("#") or "=" not in line:
                    continue
                name, value = line.split("=", 1)
                name = name.strip()
                value = value.strip()
                if len(value) >= 2 and value[0] == value[-1] and value[0] in ("'", '"'):
                    value = value[1:-1]
                if name and value:
                    os.environ.setdefault(name, value)
    except OSError:
        pass


load_local_env()

PORT = int(os.environ.get("PORT", 8000))
HOST = "0.0.0.0"

# ---------------------------------------------------------
# LOCATION CONFIG (set these as environment variables on Render)
#   DASH_LATITUDE, DASH_LONGITUDE  -> fixed coordinates
#   DASH_TIMEZONE                  -> e.g. Asia/Dubai
#   DASH_CITY, DASH_COUNTRY_CODE   -> optional, picks prayer method
#   DASH_PRAYER_METHOD             -> optional AlAdhan method override (0-23)
#   WEATHERAPI_KEY                 -> WeatherAPI.com key (Free plan works)
# ---------------------------------------------------------
def _env_float(name):
    try:
        return float(os.environ[name])
    except (KeyError, ValueError):
        return None


# WeatherAPI returns the country name for the requested GPS coordinates. Keep
# this small mapping here so the legacy client can select a local prayer
# timetable without needing a modern browser geolocation database.
PRAYER_COUNTRY_CODES = {
    "algeria": "DZ",
    "bahrain": "BH",
    "comoros": "KM",
    "djibouti": "DJ",
    "egypt": "EG",
    "iraq": "IQ",
    "jordan": "JO",
    "kuwait": "KW",
    "lebanon": "LB",
    "libya": "LY",
    "mauritania": "MR",
    "morocco": "MA",
    "oman": "OM",
    "palestine": "PS",
    "qatar": "QA",
    "saudi arabia": "SA",
    "somalia": "SO",
    "sudan": "SD",
    "syria": "SY",
    "tunisia": "TN",
    "united arab emirates": "AE",
    "yemen": "YE",
    "indonesia": "ID",
    "malaysia": "MY",
    "singapore": "SG",
    "turkey": "TR",
    "türkiye": "TR",
}


def prayer_country_code(country_name):
    return PRAYER_COUNTRY_CODES.get(str(country_name or "").strip().lower(), "")


PRAYER_METHODS_BY_COUNTRY = {
    "AE": "16", "BH": "8", "DZ": "19", "EG": "5", "JO": "23",
    "KW": "9", "MA": "21", "QA": "10", "SA": "4", "TN": "18",
    "ID": "20", "MY": "17", "SG": "11", "TR": "13"
}


ENV_LATITUDE = _env_float("DASH_LATITUDE")
ENV_LONGITUDE = _env_float("DASH_LONGITUDE")
HAS_FIXED_LOCATION = (
    ENV_LATITUDE is not None
    and ENV_LONGITUDE is not None
    and -90 <= ENV_LATITUDE <= 90
    and -180 <= ENV_LONGITUDE <= 180
)
DEFAULT_LOCATION = {
    "latitude": ENV_LATITUDE if HAS_FIXED_LOCATION else 25.2048,
    "longitude": ENV_LONGITUDE if HAS_FIXED_LOCATION else 55.2708,
    "city": os.environ.get("DASH_CITY", "Dubai"),
    "country": os.environ.get("DASH_COUNTRY", "United Arab Emirates"),
    "countryCode": os.environ.get("DASH_COUNTRY_CODE", "AE"),
    "timezone": os.environ.get("DASH_TIMEZONE", "Asia/Dubai"),
}
_default_method = PRAYER_METHODS_BY_COUNTRY.get(
    DEFAULT_LOCATION["countryCode"].upper(), ""
)
DEFAULT_LOCATION["method"] = os.environ.get(
    "DASH_PRAYER_METHOD", _default_method
)
if DEFAULT_LOCATION["method"] and not (
    DEFAULT_LOCATION["method"].isdigit()
    and int(DEFAULT_LOCATION["method"]) <= 23
):
    DEFAULT_LOCATION["method"] = _default_method

# Shared cache for upstream API responses.
API_CACHE = {}
API_CACHE_LOCK = threading.Lock()
API_RETRY_AFTER = {}


def log_upstream(key, detail):
    """Print upstream API problems (request logging itself stays off)."""
    print("[upstream] %s: %s" % (key[0] if isinstance(key, tuple) else key, detail),
          file=sys.stderr, flush=True)


class DashboardHandler(SimpleHTTPRequestHandler):

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=DASHBOARD_DIR, **kwargs)

    def send_head(self):
        """Safari probes and resumes MP3s with single byte-range requests."""
        self.media_bytes_remaining = None
        path = self.translate_path(self.path)
        if not path.lower().endswith(".mp3") or not os.path.isfile(path):
            return super().send_head()

        source = open(path, "rb")
        size = os.fstat(source.fileno()).st_size
        start, end = 0, size - 1
        range_header = self.headers.get("Range")
        # Without a validator, honor If-Range by sending the complete file.
        partial = bool(range_header and not self.headers.get("If-Range"))
        if partial:
            match = re.fullmatch(r"bytes=(\d*)-(\d*)", range_header.strip())
            try:
                if not match or not any(match.groups()):
                    raise ValueError("Invalid range")
                first, last = match.groups()
                if first:
                    start = int(first)
                    end = min(int(last), size - 1) if last else size - 1
                else:
                    length = int(last)
                    if length <= 0:
                        raise ValueError("Invalid suffix")
                    start = max(0, size - length)
                if start > end or start >= size:
                    raise ValueError("Unsatisfiable range")
            except ValueError:
                source.close()
                self.send_response(416)
                self.send_header("Content-Range", "bytes */%d" % size)
                self.send_header("Content-Length", "0")
                self.end_headers()
                return None

        self.send_response(206 if partial else 200)
        self.send_header("Content-Type", "audio/mpeg")
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Length", str(end - start + 1))
        self.send_header("Last-Modified", self.date_time_string(os.fstat(source.fileno()).st_mtime))
        if partial:
            self.send_header("Content-Range", "bytes %d-%d/%d" % (start, end, size))
        self.end_headers()
        source.seek(start)
        self.media_bytes_remaining = end - start + 1
        return source

    def copyfile(self, source, outputfile):
        remaining = getattr(self, "media_bytes_remaining", None)
        try:
            if remaining is None:
                return super().copyfile(source, outputfile)
            while remaining > 0:
                chunk = source.read(min(65536, remaining))
                if not chunk:
                    break
                outputfile.write(chunk)
                remaining -= len(chunk)
        except (BrokenPipeError, ConnectionResetError):
            # Safari can cancel its probe or switch to a new range.
            pass

    def send_json(self, status, data):
        body = json.dumps(data).encode("utf-8")

        self.send_response(status)
        self.send_header(
            "Content-Type",
            "application/json; charset=utf-8"
        )
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()

        self.wfile.write(body)

    def fetch_json(self, url):
        request = Request(
            url,
            headers={
                "User-Agent": "LivingRoomDashboard/1.0",
                "Accept": "application/json"
            }
        )

        with urlopen(request, timeout=20) as response:
            body = response.read()

        return json.loads(body.decode("utf-8"))

    def proxy_json(self, url):
        try:
            data = self.fetch_json(url)
            self.send_json(200, data)

        except HTTPError as exc:
            self.send_json(502, {
                "error": "External API returned an HTTP error",
                "upstream_status": exc.code
            })

        except (URLError, TimeoutError, OSError):
            self.send_json(502, {
                "error": "Could not connect to external API"
            })

        except (ValueError, UnicodeDecodeError):
            self.send_json(502, {
                "error": "External API returned invalid JSON"
            })

    def cached_proxy_json(
        self,
        url,
        cache_key,
        ttl=900,
        stale_ttl=172800,
        transform=None
    ):
        """
        Cache successful API responses.

        ttl:
            How long a response remains fresh.

        stale_ttl:
            Maximum age at which an old response can still
            be served if the upstream API fails.
        """

        now = time.time()

        # Serialize cache checks and upstream requests.
        with API_CACHE_LOCK:
            entry = API_CACHE.get(cache_key)

            # Return fresh cached data without contacting the API.
            if entry and now - entry["fetched_at"] < ttl:
                self.send_json(200, entry["data"])
                return

            # Avoid repeatedly contacting a rate-limited API.
            retry_after = API_RETRY_AFTER.get(cache_key, 0)

            if now < retry_after:
                log_upstream(cache_key, "in 60s back-off after HTTP 429, no cache")
                if entry and now - entry["fetched_at"] < stale_ttl:
                    self.send_json(200, entry["data"])
                else:
                    self.send_json(503, {
                        "error": "API temporarily unavailable",
                        "cached_data": False
                    })
                return

            try:
                data = self.fetch_json(url)
                if transform:
                    data = transform(data)

                API_CACHE[cache_key] = {
                    "data": data,
                    "fetched_at": time.time()
                }

                API_RETRY_AFTER.pop(cache_key, None)

                self.send_json(200, data)

            except HTTPError as exc:
                log_upstream(cache_key, "HTTP %s from upstream" % exc.code)
                if exc.code == 429:
                    API_RETRY_AFTER[cache_key] = time.time() + 60

                # Prefer cached data when the upstream API fails.
                if (
                    entry
                    and time.time() - entry["fetched_at"] < stale_ttl
                ):
                    self.send_json(200, entry["data"])
                else:
                    self.send_json(502, {
                        "error": "External API returned an HTTP error",
                        "upstream_status": exc.code
                    })

            except (URLError, TimeoutError, OSError) as exc:
                log_upstream(cache_key, "connection error: %r" % (exc,))
                if (
                    entry
                    and time.time() - entry["fetched_at"] < stale_ttl
                ):
                    self.send_json(200, entry["data"])
                else:
                    self.send_json(502, {
                        "error": "Could not connect to external API"
                    })

            except (ValueError, UnicodeDecodeError):
                if (
                    entry
                    and time.time() - entry["fetched_at"] < stale_ttl
                ):
                    self.send_json(200, entry["data"])
                else:
                    self.send_json(502, {
                        "error": "External API returned invalid JSON"
                    })

    def get_location(self):
        """
        Detect the public IP location of the computer running
        this server.
        """

        if HAS_FIXED_LOCATION:
            return dict(DEFAULT_LOCATION)

        data = self.fetch_json("https://ipapi.co/json/")

        if data.get("error"):
            raise ValueError("IP geolocation service returned an error")

        city = str(data.get("city") or "").strip()
        country = str(data.get("country_name") or "").strip()
        country_code = str(data.get("country_code") or "").strip()
        timezone = str(data.get("timezone") or "").strip()

        latitude = float(data["latitude"])
        longitude = float(data["longitude"])

        if not (-90 <= latitude <= 90):
            raise ValueError("Invalid latitude")

        if not (-180 <= longitude <= 180):
            raise ValueError("Invalid longitude")

        method = PRAYER_METHODS_BY_COUNTRY.get(
            country_code.upper(), ""
        )

        return {
            "latitude": latitude,
            "longitude": longitude,
            "city": city,
            "country": country,
            "countryCode": country_code,
            "timezone": timezone or "UTC",
            "method": method
        }

    def do_POST(self):
        # Diagnostic POST endpoints have been removed.
        self.send_json(404, {"error": "Not found"})

    def do_GET(self):
        parsed = urlparse(self.path)
        path = parsed.path
        params = parse_qs(parsed.query)

        # -----------------------------------------------------
        # CONFIG (default location for the dashboard)
        # -----------------------------------------------------
        if path == "/api/config":
            config = dict(DEFAULT_LOCATION)
            config["fixed"] = HAS_FIXED_LOCATION
            config["methodOverride"] = bool(
                os.environ.get("DASH_PRAYER_METHOD", "").strip()
            )
            self.send_json(200, config)
            return

        # -----------------------------------------------------
        # LOCATION
        # -----------------------------------------------------
        if path == "/api/location":
            try:
                location = self.get_location()
                self.send_json(200, location)

            except Exception:
                self.send_json(502, {
                    "error": "Could not detect location"
                })

            return

        # -----------------------------------------------------
        # DAILY HADITH
        # -----------------------------------------------------
        if path == "/api/daily-hadith":
            try:
                with open(
                    os.path.join(DASHBOARD_DIR, "data", "daily-hadith.json"),
                    "r",
                    encoding="utf-8"
                ) as pool_file:
                    pool = json.load(pool_file)

                requested_date = params.get("date", [""])[0]
                if re.fullmatch(r"\d{4}-\d{2}-\d{2}", requested_date):
                    today = datetime.strptime(requested_date, "%Y-%m-%d").date()
                else:
                    timezone_name = (
                        DEFAULT_LOCATION.get("timezone") or "Asia/Dubai"
                    )
                    try:
                        today = datetime.now(ZoneInfo(timezone_name)).date()
                    except Exception:
                        today = datetime.utcnow().date()

                # Use a leap-year reference so each month/day keeps the same
                # entry every year, with a dedicated slot for February 29.
                day_index = datetime(
                    2000, today.month, today.day
                ).timetuple().tm_yday - 1
                hadith = dict(pool["hadiths"][day_index])
                hadith["date"] = today.isoformat()
                self.send_json(200, hadith)
            except (OSError, ValueError, KeyError, IndexError, TypeError) as error:
                log_upstream(("daily-hadith",), "local pool error: %s" % error)
                self.send_json(500, {"error": "Daily Hadith unavailable"})
            return

        # -----------------------------------------------------
        # WEATHER
        # -----------------------------------------------------
        if path == "/api/weather":
            latitude = params.get("latitude", [""])[0]
            longitude = params.get("longitude", [""])[0]

            try:
                lat = float(latitude)
                lon = float(longitude)

                if not (-90 <= lat <= 90):
                    raise ValueError("Latitude out of range")

                if not (-180 <= lon <= 180):
                    raise ValueError("Longitude out of range")

            except (TypeError, ValueError):
                self.send_json(400, {
                    "error": "Invalid coordinates"
                })
                return

            load_local_env()
            weatherapi_key = os.environ.get("WEATHERAPI_KEY", "").strip()
            if not weatherapi_key:
                self.send_json(503, {
                    "error": "WeatherAPI key is not configured"
                })
                return

            query = urlencode({
                "key": weatherapi_key,
                "q": "%s,%s" % (lat, lon),
                "days": 1,
                "aqi": "no",
                "alerts": "no"
            })
            url = "https://api.weatherapi.com/v1/forecast.json?" + query

            def normalize_weatherapi(data):
                location = data.get("location") or {}
                current = data.get("current") or {}
                condition = current.get("condition") or {}
                days = (data.get("forecast") or {}).get("forecastday") or []
                first_day = days[0] if days else {}
                astro = first_day.get("astro") or {}
                api_code = condition.get("code")
                # The dashboard's established icon table uses WMO codes;
                # WeatherAPI has its own condition-code namespace. Normalize
                # the equivalent broad conditions so the old icon selection
                # keeps working with the new provider.
                wmo_code = {
                    1000: 0, 1003: 2, 1006: 3, 1009: 3,
                    1012: 45, 1015: 45, 1018: 45, 1021: 45,
                    1024: 45, 1027: 45, 1030: 45, 1033: 45,
                    1036: 45, 1039: 45, 1042: 45, 1045: 45,
                    1048: 45, 1063: 61, 1066: 71, 1069: 71,
                    1072: 56, 1087: 95, 1114: 75, 1117: 75,
                    1135: 45, 1147: 48, 1150: 51, 1153: 51,
                    1168: 56, 1171: 57, 1180: 61, 1183: 61,
                    1186: 63, 1189: 63, 1192: 65, 1195: 65,
                    1198: 66, 1201: 67, 1204: 71, 1207: 71,
                    1210: 71, 1213: 71, 1216: 73, 1219: 73,
                    1222: 75, 1225: 75, 1237: 77, 1240: 80,
                    1243: 81, 1246: 82, 1249: 85, 1252: 85,
                    1255: 85, 1258: 86, 1261: 86, 1264: 86,
                    1273: 95, 1276: 95, 1279: 96, 1282: 96
                }.get(api_code, 3)

                def local_time(value):
                    try:
                        return datetime.strptime(value, "%I:%M %p").strftime("%H:%M")
                    except (TypeError, ValueError):
                        return ""

                date = first_day.get("date", "")
                sunrise = local_time(astro.get("sunrise", ""))
                sunset = local_time(astro.get("sunset", ""))
                return {
                    "location": {
                        "name": location.get("name", ""),
                        "country": location.get("country", ""),
                        "country_code": prayer_country_code(
                            location.get("country", "")
                        ),
                        "timezone": location.get("tz_id", "")
                    },
                    "current": {
                        "temperature_2m": current.get("temp_c"),
                        "apparent_temperature": current.get("feelslike_c"),
                        "relative_humidity_2m": current.get("humidity"),
                        "wind_speed_10m": current.get("wind_kph"),
                        "is_day": current.get("is_day"),
                        "weather_code": wmo_code,
                        "condition_text": condition.get("text", ""),
                    },
                    "daily": {
                        "sunrise": [date + "T" + sunrise if date and sunrise else ""],
                        "sunset": [date + "T" + sunset if date and sunset else ""]
                    }
                }

            self.cached_proxy_json(
                url,
                cache_key=(
                    "weather",
                    round(lat, 3),
                    round(lon, 3)
                ),
                ttl=86400,
                stale_ttl=604800,
                transform=normalize_weatherapi
            )
            return

        # -----------------------------------------------------
        # PRAYER TIMES
        # -----------------------------------------------------
        if path == "/api/prayer":
            date = params.get("date", [""])[0]
            latitude = params.get("latitude", [""])[0]
            longitude = params.get("longitude", [""])[0]
            timezone = params.get("timezone", [""])[0]
            method = params.get("method", [""])[0]
            # The client selects Hanafi (1) or standard (0) Asr by location.
            school = params.get("school", ["0"])[0]

            # Validate date format.
            if not re.fullmatch(r"\d{2}-\d{2}-\d{4}", date):
                self.send_json(400, {
                    "error": "Invalid date; expected DD-MM-YYYY"
                })
                return

            try:
                lat = float(latitude)
                lon = float(longitude)

                if not (-90 <= lat <= 90):
                    raise ValueError("Latitude out of range")

                if not (-180 <= lon <= 180):
                    raise ValueError("Longitude out of range")

            except (TypeError, ValueError):
                self.send_json(400, {
                    "error": "Invalid coordinates"
                })
                return

            # Only allow the supported calculation methods.
            if method and not (method.isdigit() and int(method) <= 23):
                self.send_json(400, {
                    "error": "Unsupported calculation method"
                })
                return

            if school not in ("0", "1"):
                self.send_json(400, {"error": "Unsupported Asr school"})
                return

            # Validate timezone before passing it to the API.
            if timezone and not re.fullmatch(
                r"[A-Za-z0-9_+./-]+",
                timezone
            ):
                self.send_json(400, {
                    "error": "Invalid timezone"
                })
                return

            query_values = {
                "latitude": lat,
                "longitude": lon,
                "iso8601": "false",
                "school": school
            }

            if method:
                query_values["method"] = method

            if timezone:
                query_values["timezonestring"] = timezone

            query = urlencode(query_values)

            url = (
                "https://api.aladhan.com/v1/timings/"
                + date
                + "?"
                + query
            )

            self.cached_proxy_json(
                url,
                cache_key=(
                    "prayer",
                    date,
                    round(lat, 5),
                    round(lon, 5),
                    timezone,
                    method,
                    school
                ),
                ttl=86400,
                stale_ttl=604800
            )
            return

        # -----------------------------------------------------
        # STATIC DASHBOARD FILES
        # -----------------------------------------------------
        super().do_GET()

    def log_message(self, format_string, *args):
        # Suppress HTTP request logging.
        pass


if __name__ == "__main__":
    os.chdir(DASHBOARD_DIR)

    server = ThreadingHTTPServer(
        (HOST, PORT),
        DashboardHandler
    )

    try:
        server.serve_forever()

    except KeyboardInterrupt:
        pass

    finally:
        server.server_close()
