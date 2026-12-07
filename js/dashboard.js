(function () {
    "use strict";

    var CONFIG = {
        rotationInterval: 30000,
        clockInterval: 60000,
        highlightAndThemeInterval: 60000,
        weatherInterval: 900000,
        prayerRefreshInterval: 3600000
    };
    var currentPage = 0;
    var pages = [
        document.getElementById("time-page"),
        document.getElementById("weather-page"),
        document.getElementById("prayer-page")
    ];
    var lastTouchTime = 0;
    var touchStartX = 0;
    var touchStartY = 0;
    var lastPrayerDate = "";
    var lastWeatherFetch = 0;
    var lastPrayerFetch = 0;
    var locationData = {
        latitude: 25.2048,
        longitude: 55.2708,
        city: "Dubai",
        country: "United Arab Emirates",
        countryCode: "AE",
        timezone: "Asia/Dubai",
        method: "16"
    };
    var prayerData = null;
    var weatherData = null;
    var tomorrowFajrCache = null;
    var tomorrowFajrCacheKey = "";
    var tomorrowFajrLoadingKey = "";
    var tomorrowFajrLastAttemptKey = "";
    var tomorrowFajrLastAttempt = 0;
    var sunriseMinutes = 360;
    var sunsetMinutes = 1080;
    var isDaytime = true;
    var prayerNames = ["Fajr", "Dhuhr", "Asr", "Maghrib", "Isha"];
    var prayerKeys = ["fajr", "dhuhr", "asr", "maghrib", "isha"];
    function byId(id) {
        return document.getElementById(id);
    }
    function pad(number) {
        return number < 10 ? "0" + number : String(number);
    }
    function getDateKey(date) {
        return date.getFullYear() + "-" +
            pad(date.getMonth() + 1) + "-" +
            pad(date.getDate());
    }
    function getDateForAPI(date) {
        return pad(date.getDate()) + "-" +
            pad(date.getMonth() + 1) + "-" +
            date.getFullYear();
    }
    /*
     * Prayer requests use our server first and retry from this device when
     * the shared hosting IP is blocked. Weather always uses the device so
     * Render's shared IP and its rate limits are out of the request path.
     */
    function directUrlFor(url) {
        var query = url.indexOf("?") === -1 ? "" : url.substring(url.indexOf("?"));
        if (url.indexOf("/api/prayer") === 0) {
            var m = query.match(/[?&]date=([^&]+)/);
            if (!m) { return null; }
            var rest = query.replace(/[?&]date=[^&]+/, "").replace(/^&/, "")
                .replace(/(^|&)timezone=/, "$1timezonestring=");
            return "https://api.aladhan.com/v1/timings/" + m[1] + "?" +
                (rest ? rest + "&" : "") + "iso8601=false";
        }
        return null;
    }
    function requestJSON(url, callback) {
        requestJSONOnce(url, function (error, data) {
            var direct = error ? directUrlFor(url) : null;
            if (!direct) {
                callback(error, data);
                return;
            }
            requestJSONOnce(direct, function (error2, data2) {
                callback(error2, data2);
            });
        });
    }
    function requestJSONOnce(url, callback) {
        var xhr = new XMLHttpRequest();
        var completed = false;
        xhr.open("GET", url, true);
        xhr.timeout = 20000;
        function finish(error, data) {
            if (completed) {
                return;
            }
            completed = true;
            callback(error, data);
        }
        xhr.onreadystatechange = function () {
            if (xhr.readyState !== 4) {
                return;
            }
            if (xhr.status >= 200 && xhr.status < 300) {
                try {
                    finish(null, JSON.parse(xhr.responseText));
                } catch (error) {
                    finish(error, null);
                }
            } else {
                finish(
                    new Error("Request failed: HTTP " + xhr.status),
                    null
                );
            }
        };
        xhr.ontimeout = function () {
            finish(new Error("Request timed out"), null);
        };
        xhr.onerror = function () {
            finish(new Error("Network error"), null);
        };
        xhr.send(null);
    }
    /* PAGE NAVIGATION */
    function showPage(index) {
        currentPage = (index + pages.length) % pages.length;
        for (var i = 0; i < pages.length; i++) {
            pages[i].className =
                i === currentPage ? "page active" : "page";
        }
    }
    function advancePage() {
        showPage(currentPage + 1);
    }
    function previousPage() {
        showPage(currentPage - 1);
    }
    function handleTouchStart(event) {
        if (!event.touches || event.touches.length !== 1) {
            return;
        }
        touchStartX = event.touches[0].clientX;
        touchStartY = event.touches[0].clientY;
    }
    function handleTouchEnd(event) {
        var now = new Date().getTime();
        if (now - lastTouchTime < 500) {
            return;
        }
        if (!event.changedTouches || event.changedTouches.length !== 1) {
            return;
        }
        var touch = event.changedTouches[0];
        var deltaX = Math.abs(touch.clientX - touchStartX);
        var deltaY = Math.abs(touch.clientY - touchStartY);
        if (deltaX > 30 || deltaY > 30) {
            return;
        }
        lastTouchTime = now;
        if (event.preventDefault) {
            event.preventDefault();
        }
        if (touch.clientX < window.innerWidth / 2) {
            previousPage();
        } else {
            advancePage();
        }
    }
    function handleClick(event) {
        var now = new Date().getTime();
        if (now - lastTouchTime < 500) {
            return;
        }
        lastTouchTime = now;
        if (event.clientX < window.innerWidth / 2) {
            previousPage();
        } else {
            advancePage();
        }
    }
    var app = byId("app");
    app.addEventListener("touchstart", handleTouchStart, false);
    app.addEventListener("touchend", handleTouchEnd, false);
    app.addEventListener("click", handleClick, false);
    /* CLOCK */
    function updateClock() {
        if (document.hidden) { return; }
        var now = new Date();
        var hours = now.getHours();
        var minutes = now.getMinutes();
        var displayHours = hours % 12;
        if (displayHours === 0) {
            displayHours = 12;
        }
        byId("clock-time").innerHTML =
            displayHours + ":" + pad(minutes);
        byId("ampm").innerHTML = hours >= 12 ? "PM" : "AM";
        var days = [
            "Sunday", "Monday", "Tuesday", "Wednesday",
            "Thursday", "Friday", "Saturday"
        ];
        var months = [
            "January", "February", "March", "April",
            "May", "June", "July", "August",
            "September", "October", "November", "December"
        ];
        byId("gregorian-date").innerHTML =
            days[now.getDay()] + ", " +
            now.getDate() + " " +
            months[now.getMonth()] + " " +
            now.getFullYear();
        if (now.getSeconds() === 0) {
            checkPrayerDate();
        }
    }
    /* DAY/NIGHT THEME */
    function timeStringToMinutes(value) {
        if (!value) {
            return null;
        }
        var match = String(value).match(/(\d{1,2}):(\d{2})/);
        if (!match) {
            return null;
        }
        return parseInt(match[1], 10) * 60 +
            parseInt(match[2], 10);
    }
    function updateTheme() {
        var now = new Date();
        var currentMinutes = now.getHours() * 60 + now.getMinutes();
        isDaytime = currentMinutes >= sunriseMinutes &&
            currentMinutes < sunsetMinutes;
        var mode = "auto";
        if (window.DashboardSettings &&
            window.DashboardSettings.themeMode) {
            mode = window.DashboardSettings.themeMode;
        }
        if (mode === "day") {
            document.body.className = "day";
        } else if (mode === "night") {
            document.body.className = "";
        } else {
            document.body.className = isDaytime ? "day" : "";
        }
        updateWeatherSymbol();
        if (typeof window.applyDashboardPalette === "function") {
            window.applyDashboardPalette();
        }
    }
    window.updateDashboardTheme = updateTheme;
    /* SALAH TIMES */
    function checkPrayerDate() {
        var todayKey = getDateKey(new Date());
        if (todayKey !== lastPrayerDate &&
            isFinite(locationData.latitude) &&
            isFinite(locationData.longitude)) {
            loadPrayerTimes();
        }
    }
    /* Prayer API URL for the current (client) location. Empty timezone or
       method are omitted so Aladhan derives them from the coordinates. */
    function prayerUrl(apiDate) {
        var url = "/api/prayer?date=" + encodeURIComponent(apiDate) +
            "&latitude=" + encodeURIComponent(locationData.latitude) +
            "&longitude=" + encodeURIComponent(locationData.longitude);
        if (locationData.timezone) {
            url += "&timezone=" + encodeURIComponent(locationData.timezone);
        }
        if (locationData.method) {
            url += "&method=" + encodeURIComponent(locationData.method);
        }
        return url;
    }
    function loadPrayerTimes() {
        var now = new Date();
        var dateKey = getDateKey(now);
        var apiDate = getDateForAPI(now);
        var url = prayerUrl(apiDate);
        requestJSON(url, function (error, data) {
            if (error || !data || !data.data || !data.data.timings) {
                byId("prayer-date").innerHTML = "Prayer times unavailable";
                byId("time-next-prayer").innerHTML = "Unable to load";
                byId("prayer-date").className = "subtitle error-message";
                return;
            }
            var result = data.data;
            var timings = result.timings || {};
            prayerData = {
                dateKey: dateKey,
                timings: timings,
                hijri: result.date ? result.date.hijri : null
            };
            lastPrayerDate = dateKey;
            lastPrayerFetch = new Date().getTime();
            byId("prayer-date").className = "subtitle";
            setPrayerTime("fajr", timings.Fajr);
            setPrayerTime("sunrise", timings.Sunrise);
            setPrayerTime("dhuhr", timings.Dhuhr);
            setPrayerTime("asr", timings.Asr);
            setPrayerTime("maghrib", timings.Maghrib);
            setPrayerTime("isha", timings.Isha);
            if (prayerData.hijri) {
                updateHijriDate(prayerData.hijri);
            }
            updatePrayerHighlights();
            updateTheme();
        });
    }
    function setPrayerTime(key, value) {
        var minutes = timeStringToMinutes(value);
        if (minutes === null) {
            byId("time-" + key).innerHTML = "--:--";
            return;
        }
        var hours = Math.floor(minutes / 60);
        var mins = minutes % 60;
        var displayHours = hours % 12;
        if (displayHours === 0) {
            displayHours = 12;
        }
        byId("time-" + key).innerHTML =
            displayHours + ":" + pad(mins) +
            (hours >= 12 ? " PM" : " AM");
    }
    function updateHijriDate(hijri) {
        if (!hijri) {
            return;
        }
        var englishMonth = hijri.month && hijri.month.en
            ? hijri.month.en : "";
        var arabicMonth = hijri.month && hijri.month.ar
            ? hijri.month.ar : "";
        byId("hijri-english").innerHTML =
            hijri.day + " " + englishMonth + " " + hijri.year + " AH";
        byId("hijri-arabic").innerHTML =
            hijri.day + " " + arabicMonth + " " + hijri.year;
    }
    function parsePrayerMinutes(value) {
        if (typeof value !== "string") {
            return null;
        }
        var match = value.match(/^\s*(\d{1,2}):(\d{2})(?:\s|$)/);
        if (!match) {
            return null;
        }
        var hours = parseInt(match[1], 10);
        var minutes = parseInt(match[2], 10);
        if (
            hours < 0 ||
            hours > 23 ||
            minutes < 0 ||
            minutes > 59
        ) {
            return null;
        }
        return hours * 60 + minutes;
    }
    function formatPrayerTime(value) {
        var minutes = parsePrayerMinutes(value);
        if (minutes === null) {
            return null;
        }
        var hours = Math.floor(minutes / 60);
        var mins = minutes % 60;
        var displayHours = hours % 12;
        if (displayHours === 0) {
            displayHours = 12;
        }
        return displayHours + ":" + pad(mins) +
            (hours >= 12 ? " PM" : " AM");
    }
    function getTomorrowFajrKey(date) {
        var tomorrow = new Date(date);
        tomorrow.setDate(tomorrow.getDate() + 1);
        return getDateKey(tomorrow) + "|" +
            locationData.latitude + "|" +
            locationData.longitude + "|" +
            locationData.method;
    }
    function loadTomorrowFajr(date) {
        var tomorrow = new Date(date);
        tomorrow.setDate(tomorrow.getDate() + 1);
        var cacheKey = getTomorrowFajrKey(date);
        var nextPrayerDisplay = byId("time-next-prayer");
        if (
            tomorrowFajrCache &&
            tomorrowFajrCacheKey === cacheKey
        ) {
            nextPrayerDisplay.innerHTML =
                "Fajr · " + tomorrowFajrCache;
            return;
        }
        if (tomorrowFajrLoadingKey === cacheKey) {
            return;
        }
        if (
            tomorrowFajrLastAttemptKey === cacheKey &&
            Date.now() - tomorrowFajrLastAttempt < 300000
        ) {
            nextPrayerDisplay.innerHTML = "Fajr · Unavailable";
            return;
        }
        tomorrowFajrLoadingKey = cacheKey;
        tomorrowFajrLastAttemptKey = cacheKey;
        tomorrowFajrLastAttempt = Date.now();
        nextPrayerDisplay.innerHTML = "Fajr · Loading…";
        var url = prayerUrl(getDateForAPI(tomorrow));
        requestJSON(url, function (error, data) {
            tomorrowFajrLoadingKey = "";
            if (
                error ||
                !data ||
                !data.data ||
                !data.data.timings ||
                !data.data.timings.Fajr
            ) {
                nextPrayerDisplay.innerHTML = "Fajr · Unavailable";
                return;
            }
            var formatted = formatPrayerTime(
                data.data.timings.Fajr
            );
            if (!formatted) {
                nextPrayerDisplay.innerHTML = "Fajr · Unavailable";
                return;
            }
            tomorrowFajrCache = formatted;
            tomorrowFajrCacheKey = cacheKey;
            updatePrayerHighlights();
        });
    }
    function updatePrayerHighlights() {
        if (!prayerData || !prayerData.timings) {
            return;
        }
        var timings = prayerData.timings;
        var now = new Date();
        var currentMinutes = now.getHours() * 60 + now.getMinutes();
        var prayers = [
            {
                key: "fajr",
                name: "Fajr",
                minutes: parsePrayerMinutes(timings.Fajr)
            },
            {
                key: "dhuhr",
                name: "Dhuhr",
                minutes: parsePrayerMinutes(timings.Dhuhr)
            },
            {
                key: "asr",
                name: "Asr",
                minutes: parsePrayerMinutes(timings.Asr)
            },
            {
                key: "maghrib",
                name: "Maghrib",
                minutes: parsePrayerMinutes(timings.Maghrib)
            },
            {
                key: "isha",
                name: "Isha",
                minutes: parsePrayerMinutes(timings.Isha)
            }
        ];
        var sunrise = parsePrayerMinutes(timings.Sunrise);
        for (var i = 0; i < prayers.length; i++) {
            if (prayers[i].minutes === null) {
                return;
            }
            if (
                i > 0 &&
                prayers[i].minutes <= prayers[i - 1].minutes
            ) {
                return;
            }
        }
        if (
            sunrise !== null &&
            (sunrise <= prayers[0].minutes ||
                sunrise >= prayers[1].minutes)
        ) {
            sunrise = null;
        }
        var currentIndex = prayers.length - 1;
        for (var j = 0; j < prayers.length; j++) {
            if (currentMinutes >= prayers[j].minutes) {
                currentIndex = j;
            } else {
                break;
            }
        }
        var currentRow = prayers[currentIndex].key;
        if (sunrise !== null) {
            if (currentMinutes === sunrise) {
                currentRow = "sunrise";
            } else if (
                currentMinutes > sunrise &&
                currentMinutes < prayers[1].minutes
            ) {
                currentRow = null;
            }
        }
        var rows = [
            "fajr",
            "sunrise",
            "dhuhr",
            "asr",
            "maghrib",
            "isha"
        ];
        for (var k = 0; k < rows.length; k++) {
            var row = byId("prayer-" + rows[k]);
            if (row) {
                row.className = rows[k] === currentRow
                    ? "prayer-row current"
                    : "prayer-row";
            }
        }
        var nextPrayer = null;
        for (var m = 0; m < prayers.length; m++) {
            if (prayers[m].minutes > currentMinutes) {
                nextPrayer = prayers[m];
                break;
            }
        }
        var nextPrayerDisplay = byId("time-next-prayer");
        if (nextPrayer === null) {
            loadTomorrowFajr(now);
        } else {
            var nextPrayerTime = byId("time-" + nextPrayer.key);
            if (nextPrayerTime && nextPrayerDisplay) {
                nextPrayerDisplay.innerHTML =
                    nextPrayer.name + " · " +
                    nextPrayerTime.innerHTML;
            }
        }
        byId("prayer-date").innerHTML =
            now.toLocaleDateString("en-GB", {
                weekday: "long",
                day: "numeric",
                month: "long",
                year: "numeric"
            });
    }
    /* WEATHER SYMBOLS */
    function weatherDescription(code) {
        var map = {
            0: ["Clear sky", "clear"],
            1: ["Mainly clear", "clear"],
            2: ["Partly cloudy", "partly"],
            3: ["Overcast", "cloud"],
            45: ["Fog", "fog"],
            48: ["Depositing rime fog", "fog"],
            51: ["Light drizzle", "drizzle"],
            53: ["Moderate drizzle", "drizzle"],
            55: ["Dense drizzle", "drizzle"],
            56: ["Freezing drizzle", "drizzle"],
            57: ["Heavy freezing drizzle", "drizzle"],
            61: ["Slight rain", "rain"],
            63: ["Moderate rain", "rain"],
            65: ["Heavy rain", "rain"],
            66: ["Freezing rain", "rain"],
            67: ["Heavy freezing rain", "rain"],
            71: ["Light snow", "snow"],
            73: ["Moderate snow", "snow"],
            75: ["Heavy snow", "snow"],
            77: ["Snow grains", "snow"],
            80: ["Rain showers", "shower"],
            81: ["Moderate rain showers", "shower"],
            82: ["Heavy rain showers", "shower"],
            85: ["Snow showers", "snow"],
            86: ["Heavy snow showers", "snow"],
            95: ["Thunderstorm", "storm"],
            96: ["Thunderstorm with hail", "storm"],
            99: ["Thunderstorm with heavy hail", "storm"]
        };
        return map[code] || ["Current conditions", "clear"];
    }
    function updateWeatherSymbol() {
        var iconEl = byId("weather-icon");
        if (!iconEl) {
            return;
        }
        var iconClass;
        if (!weatherData) {
            iconClass = isDaytime ? "bi-sun" : "bi-moon-stars";
        } else {
            var current = weatherData.current ||
                weatherData.current_weather || {};
            var code = current.weather_code !== undefined
                ? current.weather_code
                : current.weathercode;
            var description = weatherDescription(code);
            var category = description ? description[1] : "";
            switch (category) {
                case "clear":
                    iconClass = isDaytime ? "bi-sun" : "bi-moon-stars";
                    break;
                case "partly":
                    iconClass = isDaytime ? "bi-cloud-sun" : "bi-cloud-moon";
                    break;
                case "cloud":
                case "overcast":
                    iconClass = "bi-cloud";
                    break;
                case "fog":
                case "haze":
                    iconClass = "bi-cloud-fog2";
                    break;
                case "drizzle":
                    iconClass = "bi-cloud-drizzle";
                    break;
                case "rain":
                    iconClass = "bi-cloud-rain";
                    break;
                case "shower":
                    iconClass = "bi-cloud-rain-heavy";
                    break;
                case "snow":
                    iconClass = "bi-cloud-snow";
                    break;
                case "storm":
                case "thunderstorm":
                    iconClass = "bi-cloud-lightning-rain";
                    break;
                default:
                    iconClass = isDaytime ? "bi-sun" : "bi-moon-stars";
            }
        }
        var shapes = {
            "bi-sun": '<circle cx="8" cy="8" r="3"/><path d="M8 1v2m0 10v2M1 8h2m10 0h2M3.05 3.05l1.42 1.42m7.06 7.06 1.42 1.42m0-9.9-1.42 1.42m-7.06 7.06-1.42 1.42"/>',
            "bi-moon-stars": '<path d="M13.5 10.5A5.5 5.5 0 0 1 5.5 2.5 5.8 5.8 0 1 0 13.5 10.5Z"/><path d="M10.8 2.2v2m-1-1h2M14 6.5v1m-.5-.5h1"/>',
            "bi-cloud-sun": '<circle cx="5.5" cy="5" r="2.2"/><path d="M5.5 1v1m0 6v1M1.5 5h1m6 0h1M2.7 2.2l.7.7m4.2 4.2.7.7"/><path d="M5 13h7a2.5 2.5 0 0 0 .1-5 3.7 3.7 0 0 0-7.1 1.2A1.9 1.9 0 0 0 5 13Z"/>',
            "bi-cloud-moon": '<path d="M10 2.2a3.3 3.3 0 0 0 3.8 4.4 4 4 0 0 1-6.3-3.4c.8-.6 1.6-.9 2.5-1Z"/><path d="M4.5 13h7a2.5 2.5 0 0 0 .1-5 3.7 3.7 0 0 0-7.1 1.2A1.9 1.9 0 0 0 4.5 13Z"/>',
            "bi-cloud": '<path d="M4.2 12.5h7.1a2.7 2.7 0 0 0 0-5.4 3.8 3.8 0 0 0-7.3 1.2 2.1 2.1 0 0 0 .2 4.2Z"/>',
            "bi-cloud-fog2": '<path d="M4.2 10h7.1a2.7 2.7 0 0 0 0-5.4A3.8 3.8 0 0 0 4 5.8 2.1 2.1 0 0 0 4.2 10Z"/><path d="M2 12h10m-8 2h9"/>',
            "bi-cloud-drizzle": '<path d="M4.2 10h7.1a2.7 2.7 0 0 0 0-5.4A3.8 3.8 0 0 0 4 5.8 2.1 2.1 0 0 0 4.2 10Z"/><path d="m5 12-.5 1m3-1-.5 1m3-1-.5 1"/>',
            "bi-cloud-rain": '<path d="M4.2 9.5h7.1a2.7 2.7 0 0 0 0-5.4A3.8 3.8 0 0 0 4 5.3a2.1 2.1 0 0 0 .2 4.2Z"/><path d="m5 11-.8 2m3.8-2-.8 2m3.8-2-.8 2"/>',
            "bi-cloud-rain-heavy": '<path d="M4.2 8.8h7.1a2.7 2.7 0 0 0 0-5.4A3.8 3.8 0 0 0 4 4.6a2.1 2.1 0 0 0 .2 4.2Z"/><path d="m4.5 10-.8 2m3-2-.8 2m3-2-.8 2m3-2-.8 2"/>',
            "bi-cloud-snow": '<path d="M4.2 8.5h7.1a2.7 2.7 0 0 0 0-5.4A3.8 3.8 0 0 0 4 4.3a2.1 2.1 0 0 0 .2 4.2Z"/><path d="M5.5 10v4m-1.3-3.3 2.6 2.6m0-2.6-2.6 2.6m5-3.3v4m-1.3-3.3 2.6 2.6m0-2.6-2.6 2.6"/>',
            "bi-cloud-lightning-rain": '<path d="M4.2 8.5h7.1a2.7 2.7 0 0 0 0-5.4A3.8 3.8 0 0 0 4 4.3a2.1 2.1 0 0 0 .2 4.2Z"/><path d="m8 9-2 3h2l-1 3 3-4H8l1-2m3 1-.6 1.5"/>'
        };
        var shape = shapes[iconClass] || shapes["bi-sun"];
        iconEl.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" ' +
            'width="110" height="110" viewBox="0 0 16 16" ' +
            'preserveAspectRatio="xMidYMid meet" aria-hidden="true" fill="none" ' +
            'stroke="currentColor" stroke-width="1.2" ' +
            'stroke-linecap="round" stroke-linejoin="round">' +
            shape + '</svg>';
    }
    /* WEATHER */
    function loadWeather() {
        var latitude = locationData.latitude;
        var longitude = locationData.longitude;
        // Keep the WeatherAPI key on the server and use the same GPS
        // coordinates supplied by the device.
        var url = "/api/weather?latitude=" +
            encodeURIComponent(latitude) +
            "&longitude=" + encodeURIComponent(longitude);
        requestJSONOnce(url, function (error, data) {
            showWeather(error, data);
        });
    }
    function showWeather(error, data) {
        if (error || !data || !data.current) {
            byId("weather-condition").innerHTML =
                "Weather unavailable";
            return;
        }
        weatherData = data;
        lastWeatherFetch = new Date().getTime();
        var current = data.current;
        var temp = current.temperature_2m;
        var feels = current.apparent_temperature;
        var humidity = current.relative_humidity_2m;
        var wind = current.wind_speed_10m;
        var code = current.weather_code;
        if (temp !== undefined) {
            byId("temperature").innerHTML =
                Math.round(temp) + "°";
        }
        if (feels !== undefined) {
            byId("weather-feels").innerHTML =
                "Feels like " + Math.round(feels) + "°";
        }
        if (humidity !== undefined) {
            byId("weather-humidity").innerHTML =
                humidity + "%";
        }
        if (wind !== undefined) {
            byId("weather-wind").innerHTML =
                Math.round(wind) + " km/h";
        }
        byId("weather-condition").innerHTML =
            current.condition_text ||
            weatherDescription(code)[0] || "Current conditions";
        if (data.daily &&
            data.daily.sunrise &&
            data.daily.sunset &&
            data.daily.sunrise.length &&
            data.daily.sunset.length) {
            var sunriseStr = data.daily.sunrise[0].split("T").pop();
            var sunsetStr = data.daily.sunset[0].split("T").pop();
            byId("weather-sunrise").innerHTML =
                sunriseStr.substring(0, 5);
            byId("weather-sunset").innerHTML =
                sunsetStr.substring(0, 5);
            var srMins = timeStringToMinutes(sunriseStr);
            var ssMins = timeStringToMinutes(sunsetStr);
            if (srMins !== null) {
                sunriseMinutes = srMins;
            }
            if (ssMins !== null) {
                sunsetMinutes = ssMins;
            }
        }
        updateTheme();
    }
    /* LOCATION */
    function deviceTimezone() {
        try {
            if (window.Intl && Intl.DateTimeFormat) {
                return Intl.DateTimeFormat().resolvedOptions().timeZone || "";
            }
        } catch (error) { /* older Safari: let Aladhan infer it */ }
        return "";
    }
    // Method 16 (Dubai) only inside the UAE; elsewhere let Aladhan choose
    // the closest authority for the coordinates.
    function methodFor(latitude, longitude) {
        var inUAE = latitude >= 22.4 && latitude <= 26.2 &&
            longitude >= 51.4 && longitude <= 56.5;
        return inUAE ? "16" : "";
    }
    function loadLocation(callback) {
        function done() {
            if (callback) {
                callback(null);
            }
        }
        // Fallback when the device location is unavailable or denied:
        // server-configured location (DASH_* env vars), else Dubai.
        function useConfiguredLocation() {
            requestJSONOnce("/api/config", function (error, cfg) {
                if (!error && cfg && isFinite(cfg.latitude) && isFinite(cfg.longitude)) {
                    locationData.latitude = cfg.latitude;
                    locationData.longitude = cfg.longitude;
                    locationData.timezone = cfg.timezone || "";
                    locationData.method = String(cfg.method || "");
                } else {
                    locationData.latitude = 25.2048;
                    locationData.longitude = 55.2708;
                    locationData.timezone = "Asia/Dubai";
                    locationData.method = "16";
                }
                done();
            });
        }
        function useDeviceLocation(position) {
            var latitude = position.coords.latitude;
            var longitude = position.coords.longitude;
            locationData.latitude = latitude;
            locationData.longitude = longitude;
            locationData.timezone = deviceTimezone();
            locationData.method = methodFor(latitude, longitude);
            done();
        }
        requestJSONOnce("/api/config", function (error, cfg) {
            // A fixed server location (DASH_LATITUDE/LONGITUDE) wins.
            if ((!error && cfg && cfg.fixed) || !navigator.geolocation) {
                useConfiguredLocation();
                return;
            }
            navigator.geolocation.getCurrentPosition(
                useDeviceLocation,
                useConfiguredLocation,
                {
                    enableHighAccuracy: false,
                    timeout: 10000,
                    maximumAge: 900000
                }
            );
        });
    }
    /* START */
    function start() {
        updateClock();
        updateTheme();
        // Align updates to the minute without repainting every second.
        window.setTimeout(function () {
            updateClock();
            window.setInterval(updateClock, CONFIG.clockInterval);
        }, 60000 - (Date.now() % 60000));
        document.addEventListener("visibilitychange", function () {
            if (!document.hidden) {
                updateClock();
                updatePrayerHighlights();
                updateTheme();
                checkPrayerDate();
            }
        }, false);
        window.setInterval(function () {
            updatePrayerHighlights();
            updateTheme();
            checkPrayerDate();
        }, CONFIG.highlightAndThemeInterval);
        window.setInterval(function () {
            if (document.hidden) { return; }
            if (!window.isSettingsModalOpen ||
                !window.isSettingsModalOpen()) {
                advancePage();
            }
        }, CONFIG.rotationInterval);
        loadLocation(function (error) {
            if (error) {
                byId("weather-condition").innerHTML =
                    "Location unavailable";
                return;
            }
            loadWeather();
            loadPrayerTimes();
            window.setInterval(function () {
                var now = new Date().getTime();
                if (now - lastWeatherFetch >= CONFIG.weatherInterval) {
                    loadWeather();
                }
            }, CONFIG.weatherInterval);
            window.setInterval(function () {
                var now = new Date().getTime();
                if (now - lastPrayerFetch >= CONFIG.prayerRefreshInterval) {
                    loadPrayerTimes();
                }
            }, CONFIG.prayerRefreshInterval);
        });
    }
    start();

})();
