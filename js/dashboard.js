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
    var hadithAutoScrollStartsAt = 0;
    var hadithAutoScrollPauseUntil = 0;
    var pages = [
        document.getElementById("time-page"),
        document.getElementById("weather-page"),
        document.getElementById("daily-hadith-page"),
        document.getElementById("prayer-page")
    ];
    var lastTouchTime = 0;
    var touchStartX = 0;
    var touchStartY = 0;
    var lastHadithDate = "";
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
        method: "16",
        methodOverride: false
    };
    /*
     * Areas with a known, centralized prayer timetable use its Asr convention.
     * Everywhere else follows the household's Hanafi default. AlAdhan method
     * IDs are used only where it provides that authority's named calculation.
     */
    var CENTRAL_PRAYER_AREAS = {
        AE: { school: "0", method: "16" },
        BH: { school: "0", method: "8" },
        DZ: { school: "0", method: "19" },
        DJ: { school: "0", method: "" },
        EG: { school: "0", method: "5" },
        IQ: { school: "0", method: "" },
        JO: { school: "0", method: "23" },
        KM: { school: "0", method: "" },
        KW: { school: "0", method: "9" },
        LB: { school: "0", method: "" },
        LY: { school: "0", method: "" },
        MA: { school: "0", method: "21" },
        MR: { school: "0", method: "" },
        OM: { school: "0", method: "8" },
        PS: { school: "0", method: "" },
        QA: { school: "0", method: "10" },
        SA: { school: "0", method: "4" },
        SD: { school: "0", method: "" },
        SO: { school: "0", method: "" },
        SY: { school: "0", method: "" },
        TN: { school: "0", method: "18" },
        YE: { school: "0", method: "" },
        ID: { school: "0", method: "20" },
        MY: { school: "0", method: "17" },
        SG: { school: "0", method: "11" },
        TR: { school: "0", method: "13" }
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
    function loadDailyHadith() {
        var now = new Date();
        var month = now.getMonth() + 1;
        var day = now.getDate();
        var date = now.getFullYear() + "-" +
            (month < 10 ? "0" : "") + month + "-" +
            (day < 10 ? "0" : "") + day;
        if (date === lastHadithDate) {
            return;
        }
        requestJSONOnce(
            "/api/daily-hadith?date=" + encodeURIComponent(date),
            function (error, data) {
                if (error || !data || !data.hadith) {
                    return;
                }
                lastHadithDate = date;
                byId("hadith-title").textContent =
                    data.title || data.section || "Daily Hadith";
                renderHadithText(data.hadith, data.arabic, data.reflection);
                var source = byId("hadith-source");
                source.textContent = data.source || "Sahih al-Bukhari";
                if (data.source_url) {
                    source.href = data.source_url;
                } else {
                    source.removeAttribute("href");
                    source.removeAttribute("target");
                    source.removeAttribute("rel");
                }
            }
        );
    }
    function renderHadithText(text, arabic, reflection) {
        var quote = byId("hadith-quote");
        var englishEl = byId("hadith-english");
        var arabicEl = byId("hadith-arabic");
        var reflectionEl = byId("hadith-reflection");
        var paragraphs = String(text || "")
            .replace(/([.!?][\"'”)]?)\s+(?=[A-Z])/g, "$1\n\n")
            .split(/\n{2,}/);
        englishEl.innerHTML = "";
        for (var i = 0; i < paragraphs.length; i++) {
            var paragraph = document.createElement("p");
            var parts = paragraphs[i].split("ﷺ");
            for (var j = 0; j < parts.length; j++) {
                if (parts[j]) {
                    paragraph.appendChild(
                        document.createTextNode(parts[j])
                    );
                }
                if (j < parts.length - 1) {
                    var salawat = document.createElement("span");
                    salawat.className = "hadith-salawat";
                    salawat.appendChild(document.createTextNode("ﷺ"));
                    paragraph.appendChild(salawat);
                }
            }
            if (paragraph.childNodes.length) {
                englishEl.appendChild(paragraph);
            }
        }
        arabicEl.textContent = arabic || "";
        arabicEl.style.display = arabic ? "block" : "none";
        reflectionEl.textContent = reflection || "";
        reflectionEl.style.display = reflection ? "block" : "none";
        fitHadithText();
    }
    function fitHadithText() {
        var reading = byId("hadith-reading");
        var quote = byId("hadith-quote");
        if (!reading || !quote || reading.clientHeight <= 0) {
            return;
        }
        var low = 20;
        var high = 36;
        var best = 20;
        while (low <= high) {
            var size = Math.floor((low + high) / 2);
            quote.style.fontSize = size + "px";
            if (reading.scrollHeight <= reading.clientHeight + 1) {
                best = size;
                low = size + 1;
            } else {
                high = size - 1;
            }
        }
        quote.style.fontSize = best + "px";
    }
    /* PAGE NAVIGATION */
    function showPage(index) {
        currentPage = (index + pages.length) % pages.length;
        for (var i = 0; i < pages.length; i++) {
            pages[i].className =
                i === currentPage ? "page active" : "page";
        }
        if (pages[currentPage].id === "daily-hadith-page") {
            byId("hadith-reading").scrollTop = 0;
            fitHadithText();
            hadithAutoScrollStartsAt = Date.now() + 2500;
            hadithAutoScrollPauseUntil = 0;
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
    var hadithReading = byId("hadith-reading");
    if (hadithReading) {
        var pauseHadithAutoScroll = function () {
            hadithAutoScrollPauseUntil = Date.now() + 12000;
        };
        hadithReading.addEventListener(
            "touchstart", pauseHadithAutoScroll, false
        );
        hadithReading.addEventListener(
            "wheel", pauseHadithAutoScroll, false
        );
    }
    window.addEventListener("resize", fitHadithText, false);
    var hadithSource = byId("hadith-source");
    if (hadithSource) {
        hadithSource.addEventListener("click", function (event) {
            event.stopPropagation();
        }, false);
        hadithSource.addEventListener("touchend", function (event) {
            event.stopPropagation();
        }, false);
    }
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
        var displayTime = displayHours + ":" + pad(minutes);
        var ampm = hours >= 12 ? "PM" : "AM";
        byId("clock-time").innerHTML = displayTime;
        byId("ampm").innerHTML = ampm;
        var days = [
            "Sunday", "Monday", "Tuesday", "Wednesday",
            "Thursday", "Friday", "Saturday"
        ];
        var months = [
            "January", "February", "March", "April",
            "May", "June", "July", "August",
            "September", "October", "November", "December"
        ];
        var dateText =
            days[now.getDay()] + ", " +
            now.getDate() + " " +
            months[now.getMonth()] + " " +
            now.getFullYear();
        byId("gregorian-date").innerHTML = dateText;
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
        // Dundee/UK uses Hanafi Mithl-II Asr; Dubai uses standard Asr.
        url += "&school=" + encodeURIComponent(prayerSchoolForLocation());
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
        iconEl.innerHTML =
            '<i class="bi ' + iconClass + '" aria-hidden="true"></i>';
    }
    /* WEATHER */
    function loadWeather(callback) {
        var latitude = locationData.latitude;
        var longitude = locationData.longitude;
        // Keep the WeatherAPI key on the server and use the same GPS
        // coordinates supplied by the device.
        var url = "/api/weather?latitude=" +
            encodeURIComponent(latitude) +
            "&longitude=" + encodeURIComponent(longitude);
        requestJSONOnce(url, function (error, data) {
            if (data && data.location && data.location.country_code) {
                locationData.countryCode = String(
                    data.location.country_code
                ).toUpperCase();
                locationData.country = data.location.country ||
                    locationData.country;
                locationData.city = data.location.name || locationData.city;
                locationData.timezone = data.location.timezone ||
                    locationData.timezone;
                if (!locationData.methodOverride) {
                    locationData.method = methodForCountry(
                        locationData.countryCode
                    );
                }
            }
            showWeather(error, data);
            if (callback) {
                callback();
            }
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
    // Coordinates identify the UAE only as a pre-weather fallback. The
    // server's WeatherAPI response supplies the country for all other places.
    function isUAECoordinates(latitude, longitude) {
        return latitude >= 22.4 && latitude <= 26.2 &&
            longitude >= 51.4 && longitude <= 56.5;
    }
    function countryCodeForCoordinates(latitude, longitude) {
        if (isUAECoordinates(latitude, longitude)) {
            return "AE";
        }
        return "";
    }
    function prayerSchoolForLocation() {
        var settings = CENTRAL_PRAYER_AREAS[
            String(locationData.countryCode || "").toUpperCase()
        ];
        return settings ? settings.school : "1";
    }
    function methodForCountry(countryCode) {
        var settings = CENTRAL_PRAYER_AREAS[
            String(countryCode || "").toUpperCase()
        ];
        return settings ? settings.method : "";
    }
    function localTestLocation() {
        if (!/^(localhost|127\.0\.0\.1)$/.test(window.location.hostname)) {
            return null;
        }
        var match = /(?:\?|&)testLocation=([^&]*)/i.exec(
            window.location.search || ""
        );
        if (!match) {
            return null;
        }
        var name = decodeURIComponent(match[1].replace(/\+/g, " "))
            .toLowerCase();
        if (name === "dundee") {
            return {
                latitude: 56.4620,
                longitude: -2.9707,
                city: "Dundee",
                country: "United Kingdom",
                countryCode: "GB",
                timezone: "Europe/London",
                method: ""
            };
        }
        return null;
    }
    function loadLocation(callback) {
        function done() {
            if (callback) {
                callback(null);
            }
        }
        var testLocation = localTestLocation();
        if (testLocation) {
            locationData.latitude = testLocation.latitude;
            locationData.longitude = testLocation.longitude;
            locationData.city = testLocation.city;
            locationData.country = testLocation.country;
            locationData.countryCode = testLocation.countryCode;
            locationData.timezone = testLocation.timezone;
            locationData.method = testLocation.method;
            var labels = document.getElementsByClassName("location");
            for (var i = 0; i < labels.length; i++) {
                labels[i].textContent = "DUNDEE, UK";
            }
            done();
            return;
        }
        // Fallback when the device location is unavailable or denied:
        // server-configured location (DASH_* env vars), else Dubai.
        function useConfiguredLocation() {
            requestJSONOnce("/api/config", function (error, cfg) {
                if (!error && cfg && isFinite(cfg.latitude) && isFinite(cfg.longitude)) {
                    locationData.latitude = cfg.latitude;
                    locationData.longitude = cfg.longitude;
                    locationData.countryCode =
                        String(cfg.countryCode || "").toUpperCase();
                    locationData.timezone = cfg.timezone || "";
                    locationData.method = String(cfg.method || "");
                    locationData.methodOverride =
                        cfg.methodOverride === true;
                } else {
                    locationData.latitude = 25.2048;
                    locationData.longitude = 55.2708;
                    locationData.countryCode = "AE";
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
            locationData.countryCode =
                countryCodeForCoordinates(latitude, longitude);
            locationData.timezone = deviceTimezone();
            locationData.method = methodForCountry(
                locationData.countryCode
            );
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
        loadDailyHadith();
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
                loadDailyHadith();
                checkPrayerDate();
            }
        }, false);
        window.setInterval(function () {
            updatePrayerHighlights();
            updateTheme();
            loadDailyHadith();
            checkPrayerDate();
        }, CONFIG.highlightAndThemeInterval);
        window.setInterval(function () {
            if (document.hidden) { return; }
            if (window.isSettingsModalOpen &&
                window.isSettingsModalOpen()) {
                return;
            }
            if (currentPage === 2) {
                var reading = byId("hadith-reading");
                if (reading &&
                    reading.scrollTop + reading.clientHeight <
                    reading.scrollHeight - 2) {
                    return;
                }
            }
            advancePage();
        }, CONFIG.rotationInterval);
        window.setInterval(function () {
            if (document.hidden || currentPage !== 2 ||
                Date.now() < hadithAutoScrollStartsAt ||
                Date.now() < hadithAutoScrollPauseUntil ||
                (window.isSettingsModalOpen &&
                    window.isSettingsModalOpen())) {
                return;
            }
            var reading = byId("hadith-reading");
            var maxScroll = reading.scrollHeight - reading.clientHeight;
            if (maxScroll > reading.scrollTop) {
                reading.scrollTop = Math.min(
                    maxScroll,
                    reading.scrollTop + 1
                );
            }
        }, 70);
        loadLocation(function (error) {
            if (error) {
                byId("weather-condition").innerHTML =
                    "Location unavailable";
                return;
            }
            // Resolve the GPS coordinates to a country before choosing its
            // official Asr convention. On failure the Hanafi fallback applies.
            loadWeather(function () {
                loadPrayerTimes();
            });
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
