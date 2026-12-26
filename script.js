"use strict";

/* ===== Shared helpers and preferences ===== */
const $ = id => document.getElementById(id);
const all = selector => document.querySelectorAll(selector);
const HISTORY_KEY = "tj-calculator-history";
const SETTINGS_KEY = "tj-calculator-settings";

function readStorage(key, fallback) {
    try {
        const raw = localStorage.getItem(key);
        return raw === null ? fallback : JSON.parse(raw);
    } catch { return fallback; }
}

function writeStorage(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); }
    catch { /* Use the app normally even when storage is blocked. */ }
}

const savedSettings = readStorage(SETTINGS_KEY, {}) || {};
const settings = {
    theme: savedSettings.theme === "dark" ? "dark" : "light",
    angle: savedSettings.angle === "rad" ? "rad" : "deg",
    vibration: savedSettings.vibration !== false,
    strength: [25, 50, 90].includes(savedSettings.strength) ? savedSettings.strength : 50
};

const expression = $("expression");
const result = $("result");
const menu = $("menu-dialog");
const historyDialog = $("history-dialog");
const settingsDialog = $("settings-dialog");

function applySettings() {
    document.documentElement.dataset.theme = settings.theme;
    $("theme-btn").textContent = settings.theme === "light" ? "☾" : "☀";
    $("theme-btn").setAttribute("aria-label",
        settings.theme === "light" ? "Switch to dark mode" : "Switch to light mode");
    $("theme-setting").value = settings.theme;
    $("vibration-setting").checked = settings.vibration;
    $("vibration-strength").value = String(settings.strength);
    $("angle-setting").value = settings.angle;
    $("angle-btn").textContent = settings.angle.toUpperCase();
    document.querySelector('meta[name="theme-color"]').setAttribute("content",
        settings.theme === "light" ? "#f5f7fa" : "#152332");
}

function saveSettings() {
    applySettings();
    writeStorage(SETTINGS_KEY, settings);
}

/* The vibration API is optional. A successful request cannot prove the motor moved. */
const vibrationSupported = typeof navigator.vibrate === "function";

function requestVibration(duration = settings.strength, test = false) {
    if (!vibrationSupported || (!test && !settings.vibration)) return false;
    try { return navigator.vibrate(duration); }
    catch { return false; }
}

if (!vibrationSupported) {
    $("vibration-setting").disabled = true;
    $("vibration-strength").disabled = true;
    $("test-vibration").disabled = true;
    $("vibration-note").textContent = "This browser does not support web vibration.";
}

$("test-vibration").addEventListener("click", () => {
    const accepted = requestVibration(200, true);
    $("vibration-note").textContent = accepted
        ? "Test sent. If you felt nothing, check your phone's vibration and silent-mode settings."
        : "Vibration was unavailable. Try a supported Android browser and enable system vibration.";
});

$("theme-btn").addEventListener("click", () => {
    settings.theme = settings.theme === "light" ? "dark" : "light";
    saveSettings();
});

$("theme-setting").addEventListener("change", event => {
    settings.theme = event.target.value; saveSettings();
});

$("vibration-setting").addEventListener("change", event => {
    settings.vibration = event.target.checked; saveSettings();
    if (settings.vibration) requestVibration();
});

$("vibration-strength").addEventListener("change", event => {
    settings.strength = Number(event.target.value); saveSettings();
    requestVibration();
});

function changeAngle(angle) {
    settings.angle = angle; saveSettings();
}
$("angle-btn").addEventListener("click", () => changeAngle(settings.angle === "deg" ? "rad" : "deg"));
$("angle-setting").addEventListener("change", event => changeAngle(event.target.value));

/* ===== Navigation drawer and views ===== */
let activeView = "calculator";
const titles = { calculator: "Calculator", units: "Unit converter", numbers: "Number systems" };
let drawerClosing = false;

function showView(view) {
    if (!Object.hasOwn(titles, view)) return;
    activeView = view;
    Object.keys(titles).forEach(name => {
        $(name + "-view").hidden = name !== view;
    });
    $("view-title").textContent = titles[view];
    document.title = titles[view] + " by TJ";
    all("[data-view]").forEach(button => {
        const selected = button.dataset.view === view;
        button.classList.toggle("selected", selected);
        if (selected) button.setAttribute("aria-current", "page");
        else button.removeAttribute("aria-current");
    });
}

function openMenu() {
    if (!menu.open && !drawerClosing) menu.showModal();
}

function closeMenu(afterClose) {
    if (!menu.open || drawerClosing) return;
    drawerClosing = true;
    menu.classList.add("closing");
    let finished = false;
    function finish() {
        if (finished) return;
        finished = true;
        menu.removeEventListener("animationend", finish);
        menu.close();
        menu.classList.remove("closing");
        drawerClosing = false;
        if (afterClose) afterClose();
    }
    menu.addEventListener("animationend", finish, { once: true });
    setTimeout(finish, 240);
}

$("menu-btn").addEventListener("click", openMenu);
$("close-menu").addEventListener("click", () => closeMenu());
menu.addEventListener("cancel", event => { event.preventDefault(); closeMenu(); });
menu.addEventListener("click", event => { if (event.target === menu) {
    const bounds = menu.getBoundingClientRect();
    if (event.clientX < bounds.left || event.clientX > bounds.right ||
        event.clientY < bounds.top || event.clientY > bounds.bottom) closeMenu();
}});
all("[data-view]").forEach(button => button.addEventListener("click", () => {
    if (drawerClosing) return;
    showView(button.dataset.view);
    closeMenu();
}));

$("menu-settings").addEventListener("click", () => closeMenu(() => settingsDialog.showModal()));
$("close-settings").addEventListener("click", () => settingsDialog.close());

/* ===== Calculator input and display ===== */
let input = "";
let lastResult = "";
let isCalculated = false;
let hasError = false;
const operators = ["+", "−", "×", "÷", "^"];
const functions = ["sin(", "cos(", "tan(", "√(", "log(", "ln(", "abs(", "exp("];

function formatNumber(number) {
    if (!Number.isFinite(number)) throw new Error("Invalid result");
    return String(Number(number.toPrecision(12)));
}

function setMainDisplay(text) {
    result.textContent = text;
    result.classList.toggle("compact", text.length > 13);
    result.classList.toggle("very-compact", text.length > 27);
}

// Only the current expression is displayed while typing.
// The small previous expression and answer appear only after pressing equals.
function updateDisplay() {
    expression.textContent = "";
    setMainDisplay(input || "0");
}

function openParenthesisCount(text) {
    return [...text].reduce((count, char) => count +
        (char === "(" ? 1 : char === ")" ? -1 : 0), 0);
}

function handleInput(value) {
    if (value === "AC") {
        input = ""; lastResult = ""; isCalculated = false; hasError = false;
        updateDisplay();
        return;
    }

    if (value === "⌫") {
        if (isCalculated) input = lastResult;
        isCalculated = false; hasError = false;
        const trailingFunction = functions.find(name => input.endsWith(name));
        input = input.slice(0, -(trailingFunction ? trailingFunction.length : 1));
        updateDisplay();
        return;
    }

    if (value === "=") { calculate(); return; }

    if (isCalculated) {
        input = operators.includes(value) || ["%", "^2"].includes(value) ? lastResult.replaceAll("-", "−") : "";
        isCalculated = false;
    }

    if (hasError) { hasError = false; updateDisplay(); }
    if (input.length >= 240) return;

    // A single parentheses key chooses the natural opening/closing bracket.
    if (value === "()") {
        value = openParenthesisCount(input) > 0 && /[\d.)%πe]$/.test(input) ? ")" : "(";
    }

    if (value === ")" && (openParenthesisCount(input) <= 0 || !/[\d.)%πe]$/.test(input))) return;

    if (operators.includes(value)) {
        if ((!input || input.endsWith("(")) && !["+", "−"].includes(value)) return;
        if (operators.includes(input.slice(-1)) && value !== "−") {
            const stripped = input.replace(/[+−×÷^]+$/, "");
            if (!stripped || stripped.endsWith("(")) {
                if (value !== "+") return;
            }
            input = stripped;
        }
    }

    if (["^2", "%"].includes(value) && !/[\d.)%πe]$/.test(input)) return;

    if (value === ".") {
        if (/[)%πe]$/.test(input)) {
            input += "×0";
        } else {
            const currentNumber = input.match(/[\d.]+$/);
            if (currentNumber?.[0].includes(".")) return;
            if (!currentNumber) input += "0";
        }
    }

    const startsGroup = value === "(" || functions.includes(value) ||
        value === "π" || value === "e";

    if ((startsGroup && /[\d.)%πe]$/.test(input)) ||
        (/^\d$/.test(value) && /[)%πe]$/.test(input))) {
        input += "×";
    }

    input += value;
    updateDisplay();
}

function calculate() {
    if (!input || isCalculated) return;

    // Unclosed parentheses are completed at equals when possible.
    const balance = openParenthesisCount(input);
    if (balance > 0 && /[\d.)%πe]$/.test(input)) input += ")".repeat(balance);

    expression.textContent = input + " =";

    try {
        lastResult = formatNumber(evaluateExpression(input, settings.angle));
        setMainDisplay(lastResult.replaceAll("-", "−"));
        isCalculated = true;
        hasError = false;
        saveHistory(input, lastResult);
    } catch {
        setMainDisplay("Error");
        hasError = true;
    }
}

all(".keypad button, .scientific-grid button").forEach(button => {
    button.addEventListener("click", () => {
        requestVibration();
        handleInput(button.dataset.value || button.textContent.trim());
    });
});

$("expand-btn").addEventListener("click", () => {
    $("scientific").hidden = !$("scientific").hidden;
    const expanded = !$("scientific").hidden;
    $("expand-btn").setAttribute("aria-expanded", String(expanded));
    $("expand-icon").textContent = expanded ? "⤡" : "⤢";
});

document.addEventListener("keydown", event => {
    if (activeView !== "calculator" || menu.open || historyDialog.open ||
        settingsDialog.open || event.ctrlKey || event.altKey || event.metaKey) return;

    if (event.key === "Enter" && event.target instanceof Element &&
        event.target.closest("button") && !event.target.closest(".keypad, .scientific-grid")) return;

    const map = { "*": "×", "/": "÷", "-": "−", "+": "+", "Enter": "=",
        "=": "=", "Backspace": "⌫", "Escape": "AC", "Delete": "AC", "^": "^" };

    if (/^[0-9.()%]$/.test(event.key)) {
        event.preventDefault(); handleInput(event.key);
    } else if (Object.hasOwn(map, event.key)) {
        event.preventDefault(); handleInput(map[event.key]);
    }
});

/* ===== Mathematical expression engine (no eval) ===== */
function evaluateExpression(text, angle = "deg") {
    const normalized = text
        .replaceAll("×", "*")
        .replaceAll("÷", "/")
        .replaceAll("−", "-")
        .replaceAll("√", "sqrt")
        .replaceAll("π", "pi")
        .replace(/\s/g, "");

    const tokens = normalized.match(
        /(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?|sqrt|sin|cos|tan|log|ln|abs|exp|pi|e|[()+\-*/%^]/gi
    ) || [];

    if (!normalized || tokens.join("") !== normalized) {
        throw new Error("Invalid expression");
    }

    let position = 0;
    const peek = () => tokens[position];

    function take(expected) {
        if (peek() !== expected) return false;
        position++;
        return true;
    }

    // Addition and subtraction.
    function parseExpression() {
        let value = parseTerm();
        while (peek() === "+" || peek() === "-") {
            const operator = tokens[position++];
            const right = parseTerm();
            value = operator === "+" ? value + right : value - right;
        }
        return value;
    }

    // Multiplication and division.
    function parseTerm() {
        let value = parseUnary();
        while (peek() === "*" || peek() === "/") {
            const operator = tokens[position++];
            const right = parseUnary();
            if (operator === "/" && right === 0) throw new Error("Division by zero");
            value = operator === "*" ? value * right : value / right;
        }
        return value;
    }

    // Unary signs bind less tightly than exponentiation.
    function parseUnary() {
        if (take("+")) return parseUnary();
        if (take("-")) return -parseUnary();
        return parsePower();
    }

    // Exponentiation is right-associative: 2^3^2 = 512.
    function parsePower() {
        const base = parsePostfix();
        if (take("^")) return Math.pow(base, parseUnary());
        return base;
    }

    function parsePostfix() {
        let value = parsePrimary();
        while (take("%")) value /= 100;
        return value;
    }

    function parsePrimary() {
        if (take("(")) {
            const value = parseExpression();
            if (!take(")")) throw new Error("Missing parenthesis");
            return value;
        }

        const token = tokens[position++];
        if (token === "pi") return Math.PI;
        if (token === "e") return Math.E;

        if (["sqrt", "sin", "cos", "tan", "log", "ln", "abs", "exp"].includes(token)) {
            if (!take("(")) throw new Error("Missing parenthesis");
            const value = parseExpression();
            if (!take(")")) throw new Error("Missing parenthesis");
            const radians = angle === "deg" ? value * Math.PI / 180 : value;
            switch (token) {
                case "sqrt": return Math.sqrt(value);
                case "sin": {
                    const answer = Math.sin(radians);
                    return Math.abs(answer) < 1e-15 ? 0 : answer;
                }
                case "cos": {
                    const answer = Math.cos(radians);
                    return Math.abs(answer) < 1e-15 ? 0 : answer;
                }
                case "tan":
                    if (Math.abs(Math.cos(radians)) < 1e-14) {
                        throw new Error("Undefined tangent");
                    }
                    return Math.tan(radians);
                case "log": return Math.log10(value);
                case "ln": return Math.log(value);
                case "abs": return Math.abs(value);
                case "exp": return Math.exp(value);
            }
        }

        if (!token || !/^(?:\d|\.)/.test(token)) {
            throw new Error("Invalid number");
        }
        const number = Number(token);
        if (!Number.isFinite(number)) throw new Error("Invalid number");
        return number;
    }

    const answer = parseExpression();
    if (position !== tokens.length || !Number.isFinite(answer)) {
        throw new Error("Invalid expression");
    }
    return answer;
}

/* ===== Calculation history ===== */
const savedHistory = readStorage(HISTORY_KEY, []);
let records = Array.isArray(savedHistory) ? savedHistory
    .filter(record => record && typeof record.calculation === "string" &&
        typeof record.answer === "string").slice(0, 100) : [];

function saveHistory(calculation, answer) {
    if (records[0]?.calculation === calculation && records[0]?.answer === answer) return;
    records.unshift({ calculation, answer });
    records = records.slice(0, 100);
    writeStorage(HISTORY_KEY, records);
}

function renderHistory() {
    const list = $("history-list");
    list.replaceChildren();
    if (!records.length) {
        const empty = document.createElement("p");
        empty.className = "empty-history";
        empty.textContent = "No calculations yet.";
        list.append(empty);
    }

    records.forEach(record => {
        const item = document.createElement("button");
        item.type = "button";
        item.className = "history-item";
        const calculation = document.createElement("div");
        calculation.className = "history-expression";
        calculation.textContent = record.calculation;
        const answer = document.createElement("div");
        answer.className = "history-result";
        answer.textContent = record.answer.replaceAll("-", "−");
        item.append(calculation, answer);
        item.addEventListener("click", () => {
            showView("calculator");
            input = record.calculation;
            lastResult = record.answer;
            isCalculated = true;
            hasError = false;
            expression.textContent = input + " =";
            setMainDisplay(lastResult.replaceAll("-", "−"));
            historyDialog.close();
        });
        list.append(item);
    });
}

function openHistory() {
    renderHistory();
    historyDialog.showModal();
}

$("history-btn").addEventListener("click", openHistory);
$("menu-history").addEventListener("click", () => closeMenu(openHistory));
$("close-history").addEventListener("click", () => historyDialog.close());
$("clear-history").addEventListener("click", () => {
    records = []; writeStorage(HISTORY_KEY, records); renderHistory();
});

/* ===== Unit conversion =====
   Each factor converts a unit to its category's reference unit.
   Temperature is special because its scale also has an offset.
*/
const unitGroups = {
    length: { name: "Length", units: {
        m: ["Metre (m)", 1], km: ["Kilometre (km)", 1000],
        cm: ["Centimetre (cm)", .01], mm: ["Millimetre (mm)", .001],
        mi: ["Mile (mi)", 1609.344], yd: ["Yard (yd)", .9144],
        ft: ["Foot (ft)", .3048], in: ["Inch (in)", .0254]
    }},
    mass: { name: "Mass / weight", units: {
        kg: ["Kilogram (kg)", 1], g: ["Gram (g)", .001],
        mg: ["Milligram (mg)", .000001], tonne: ["Metric tonne (t)", 1000],
        lb: ["Pound (lb)", .45359237], oz: ["Ounce (oz)", .028349523125]
    }},
    temperature: { name: "Temperature", units: {
        C: ["Celsius (°C)", 1], F: ["Fahrenheit (°F)", 1], K: ["Kelvin (K)", 1]
    }},
    area: { name: "Area", units: {
        m2: ["Square metre (m²)", 1], km2: ["Square kilometre (km²)", 1e6],
        cm2: ["Square centimetre (cm²)", .0001], ha: ["Hectare (ha)", 10000],
        acre: ["Acre (ac)", 4046.8564224], ft2: ["Square foot (ft²)", .09290304],
        in2: ["Square inch (in²)", .00064516]
    }},
    volume: { name: "Volume", units: {
        L: ["Litre (L)", 1], mL: ["Millilitre (mL)", .001],
        m3: ["Cubic metre (m³)", 1000], gallon: ["US gallon (gal)", 3.785411784],
        quart: ["US quart (qt)", .946352946], pint: ["US pint (pt)", .473176473],
        cup: ["US cup (236.588 mL)", .2365882365],
        floz: ["US fluid ounce (fl oz)", .0295735295625]
    }},
    speed: { name: "Speed", units: {
        kmh: ["Kilometres/hour (km/h)", 1/3.6], ms: ["Metres/second (m/s)", 1],
        mph: ["Miles/hour (mph)", .44704], knot: ["Knot (kn)", 1852/3600]
    }},
    time: { name: "Time", units: {
        s: ["Second (s)", 1], ms: ["Millisecond (ms)", .001],
        min: ["Minute (min)", 60], h: ["Hour (h)", 3600],
        day: ["Day (d)", 86400], week: ["Week", 604800]
    }},
    data: { name: "Digital storage", units: {
        B: ["Byte (B)", 1], bit: ["Bit (b)", .125],
        KB: ["Kilobyte (KB)", 1e3], MB: ["Megabyte (MB)", 1e6],
        GB: ["Gigabyte (GB)", 1e9], TB: ["Terabyte (TB)", 1e12],
        KiB: ["Kibibyte (KiB)", 1024], MiB: ["Mebibyte (MiB)", 1024**2],
        GiB: ["Gibibyte (GiB)", 1024**3], TiB: ["Tebibyte (TiB)", 1024**4]
    }},
    angle: { name: "Angle", units: {
        deg: ["Degree (°)", 1], rad: ["Radian (rad)", 180/Math.PI],
        turn: ["Turn", 360]
    }},
    energy: { name: "Energy", units: {
        J: ["Joule (J)", 1], kJ: ["Kilojoule (kJ)", 1000],
        cal: ["Calorie (cal)", 4.184], kcal: ["Kilocalorie (kcal)", 4184],
        Wh: ["Watt-hour (Wh)", 3600], kWh: ["Kilowatt-hour (kWh)", 3600000]
    }},
    pressure: { name: "Pressure", units: {
        Pa: ["Pascal (Pa)", 1], kPa: ["Kilopascal (kPa)", 1000],
        bar: ["Bar (bar)", 100000], atm: ["Atmosphere (atm)", 101325],
        psi: ["Pounds per square inch (psi)", 6894.757293168]
    }}
};

function addOption(select, value, label) {
    const option = document.createElement("option");
    option.value = value;
    option.textContent = label;
    select.append(option);
}

for (const [key, group] of Object.entries(unitGroups)) addOption($("unit-category"), key, group.name);

function populateUnits(category) {
    const group = unitGroups[category];
    const from = $("unit-from");
    const to = $("unit-to");
    from.replaceChildren(); to.replaceChildren();
    for (const [key, unit] of Object.entries(group.units)) {
        addOption(from, key, unit[0]); addOption(to, key, unit[0]);
    }
    const ids = Object.keys(group.units);
    from.value = ids[0]; to.value = ids[1];
    updateUnits();
}

function convertUnit(value, category, from, to) {
    if (category === "temperature") {
        const celsius = from === "F" ? (value - 32) * 5/9 : from === "K" ? value - 273.15 : value;
        if (celsius < -273.15 - 1e-10) throw new Error("Below absolute zero.");
        return to === "F" ? celsius * 9/5 + 32 : to === "K" ? celsius + 273.15 : celsius;
    }
    const units = unitGroups[category].units;
    return value * units[from][1] / units[to][1];
}

function updateUnits() {
    const raw = $("unit-value").value;
    const category = $("unit-category").value;
    const from = $("unit-from").value;
    const to = $("unit-to").value;
    $("unit-formula").textContent = "";

    if (raw.trim() === "") { $("unit-output").textContent = "—"; return; }

    try {
        const value = Number(raw);
        if (!Number.isFinite(value)) throw new Error("Enter a finite number.");
        const converted = convertUnit(value, category, from, to);
        $("unit-output").textContent = formatNumber(converted);
        if (category !== "temperature") {
            $("unit-formula").textContent =
                "1 " + unitGroups[category].units[from][0] + " = " +
                formatNumber(convertUnit(1, category, from, to)) + " " + unitGroups[category].units[to][0];
        }
    } catch (error) {
        $("unit-output").textContent = "—";
        $("unit-formula").textContent = error.message;
    }
}

$("unit-category").addEventListener("change", event => populateUnits(event.target.value));
$("unit-value").addEventListener("input", updateUnits);
$("unit-from").addEventListener("change", updateUnits);
$("unit-to").addEventListener("change", updateUnits);
$("swap-units").addEventListener("click", () => {
    const from = $("unit-from").value;
    const to = $("unit-to").value;
    // Use the full-precision conversion as next input, not the rounded display.
    const raw = $("unit-value").value;
    if (raw.trim() !== "") {
        try { $("unit-value").value = String(convertUnit(Number(raw), $("unit-category").value, from, to)); }
        catch { /* Leave invalid input for correction. */ }
    }
    $("unit-from").value = to;
    $("unit-to").value = from;
    updateUnits();
});

/* ===== Number-system conversion (signed integers, exact BigInt) ===== */
function parseBaseInteger(text, base) {
    let value = text.trim().toUpperCase();
    let sign = 1n;
    if (value.startsWith("-") || value.startsWith("+")) {
        if (value[0] === "-") sign = -1n;
        value = value.slice(1);
    }
    const prefix = { 2: "0B", 8: "0O", 16: "0X" }[base];
    if (prefix && value.startsWith(prefix)) value = value.slice(2);
    if (!value || value.length > 256) throw new Error("Enter an integer of up to 256 digits.");
    let integer = 0n;
    for (const character of value) {
        const digit = "0123456789ABCDEF".indexOf(character);
        if (digit < 0 || digit >= base) throw new Error("Invalid digit for base " + base + ".");
        integer = integer * BigInt(base) + BigInt(digit);
    }
    return integer * sign;
}

function updateNumbers() {
    const raw = $("number-value").value;
    const base = Number($("number-base").value);
    const bases = [2, 8, 10, 16];
    $("number-status").textContent = "";
    try {
        if (!raw.trim()) throw new Error("");
        const number = parseBaseInteger(raw, base);
        bases.forEach(radix => $("base-" + radix).textContent = number.toString(radix).toUpperCase());
    } catch (error) {
        bases.forEach(radix => $("base-" + radix).textContent = "—");
        $("number-status").textContent = error.message;
    }
}

$("number-value").addEventListener("input", updateNumbers);
$("number-base").addEventListener("change", updateNumbers);

/* ===== Initialize ===== */
applySettings();
updateDisplay();
$("unit-category").value = "length";
populateUnits("length");
updateNumbers();
