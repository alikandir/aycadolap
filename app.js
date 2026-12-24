// =========================================================================
// Dolabım — app.js
// Uygulama ayarları, durum yönetimi, Supabase işlemleri, arayüz çizimi,
// görsel işleme, API çağrıları ve tüm olay dinleyicileri.
// (Çekirdek kombin algoritması için önce algorithm.js yüklenir.)
// =========================================================================

// =========================================================================
// CONFIGURATION
// Only paste your public anon / publishable key below. Never service_role.
// =========================================================================
const SUPABASE_URL = "https://dxfybhqrdruszyawrmzf.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_Uv8X_GMJds6xzEN1Q5Lvvg_s0WJ9uv9";

const BUCKET_NAME = "wardrobe-photos";
const ITEMS_TABLE = "wardrobe_items";
const LOGS_TABLE = "outfit_logs";
const AI_FUNCTION_NAME = "dolabim-ai";
const MAX_IMAGE_DIM = 900;
const AI_MAX_DIM = 640;
const SIGNED_URL_TTL = 3600;
const WEATHER_CACHE_TTL_MS = 30 * 60 * 1000;

const PRESET_CITIES = [
  { name: "Eskişehir", admin: "Türkiye", lat: 39.7767, lon: 30.5206 },
  { name: "Ankara", admin: "Türkiye", lat: 39.9334, lon: 32.8597 },
  { name: "İstanbul", admin: "Türkiye", lat: 41.0082, lon: 28.9784 },
  { name: "İzmir", admin: "Türkiye", lat: 38.4237, lon: 27.1428 },
];

const TRIP_PRESET_CITIES = [
  { name: "İstanbul", admin: "Türkiye", lat: 41.0082, lon: 28.9784 },
  { name: "Antalya", admin: "Türkiye", lat: 36.8969, lon: 30.7133 },
  { name: "İzmir", admin: "Türkiye", lat: 38.4237, lon: 27.1428 },
  { name: "Nevşehir", admin: "Kapadokya", lat: 38.6244, lon: 34.7144 },
  { name: "Muğla", admin: "Bodrum", lat: 37.0344, lon: 27.4305 },
  { name: "Roma", admin: "İtalya", lat: 41.9028, lon: 12.4964 },
];

const STORAGE_KEYS = {
  city: "dolabim_city_v2",
  weather: "dolabim_weather_v2",
  outfitView: "dolabim_outfit_view_v2",
  imgFit: "dolabim_img_fit_v2",
  feedback: "dolabim_feedback_v3",
  weeklyPlan: "dolabim_weekly_plan_v3",
  tripPlan: "dolabim_trip_plan_v3",
  lastBackup: "dolabim_last_backup_v3",
};

// =========================================================================
// STORAGE & STATE
// =========================================================================
function readPref(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function writePref(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota / private mode errors
  }
}

let sb = null;
let currentUser = null;
let loadedUserId = null;
let items = [];
let logs = [];
let signedUrlCache = new Map();

let activeTab = "kombin";
let addSubTab = "single"; // 'single' | 'bulk'
let planSubTab = "weekly"; // 'weekly' | 'trip'
let historySubTab = "worn"; // 'worn' | 'fav' | 'stats'
let wardrobeCategoryFilter = "tumu";
let outfitMode = "ust_alt";
let outfitViewMode = readPref(STORAGE_KEYS.outfitView, "collage");
let imgFitMode = readPref(STORAGE_KEYS.imgFit, "contain");
let selectedCity = readPref(STORAGE_KEYS.city, PRESET_CITIES[0]);
let cityModalTarget = "weather"; // 'weather' | 'trip'
let currentWeather = null;
let weatherAppliedOnce = false;
let lockedSlots = {};
let currentOutfit = {
  elbise: null, ust: null, alt: null, dis_giyim: null, ayakkabi: null, canta_aksesuar: null, styleNote: "",
};

// Style Feedback Memory (disliked pairs & colors; synced to localStorage + Supabase user_metadata)
let styleFeedback = readPref(STORAGE_KEYS.feedback, {
  dislikedItemPairs: [], // [{ key, label, at }]
  dislikedColorPairs: [], // [{ key, label, at }]
});
if (!Array.isArray(styleFeedback?.dislikedItemPairs)) styleFeedback = { dislikedItemPairs: [], dislikedColorPairs: [] };
if (!Array.isArray(styleFeedback?.dislikedColorPairs)) styleFeedback.dislikedColorPairs = [];

// Weekly Plan & Trip State
let weeklyPlan = readPref(STORAGE_KEYS.weeklyPlan, null);
let tripPlan = readPref(STORAGE_KEYS.tripPlan, null);
let tripCity = tripPlan?.city || TRIP_PRESET_CITIES[0];
let tripDays = tripPlan?.days || 4;

// Single Add State
let addState = {
  category: "ust", color: "beyaz", warmth: 2,
  seasons: ["ilkbahar", "yaz", "sonbahar", "kis"],
  occasions: ["gunluk"], previewUrl: null,
};

// Single Add Background Remover State
const bgState = {
  enabled: false,
  tolerance: 30,
  autoCrop: true,
  width: 0,
  height: 0,
  originalImageData: null,
  processedBlob: null,
  processedUrl: null,
  extraSeeds: [],
  cropMeta: null,
  isProcessing: false,
  pendingRerun: false,
  debounceTimer: null,
};

// Bulk Queue State
const bulkState = {
  queue: [],
  activeId: null,
  isRunning: false,
  isSavingAll: false,
};

// Edit Modal State
let editState = {
  itemId: null, category: "ust", color: "beyaz", warmth: 2,
  seasons: [], occasions: [], previewUrl: null, deleteArmed: false, deleteTimer: null,
};

// PNG Export & JSON Import temp state
let lastPngBlob = null;
let lastPngFile = null;
let lastPngPreviewUrl = null;
let pendingImportData = null;
let toastTimer = null;
let generatedIconDataUrl = null;

// =========================================================================
// HELPERS
// =========================================================================
function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function showToast(message, type = "") {
  const toast = document.getElementById("toast");
  toast.textContent = message;
  toast.className = "toast" + (type ? " " + type : "");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.add("hidden"), 2900);
}

function generateId() {
  if (window.crypto && typeof window.crypto.randomUUID === "function") {
    return window.crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function getLocalDateString(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function addDays(dateStr, offset) {
  const d = new Date(dateStr + "T12:00:00");
  d.setDate(d.getDate() + offset);
  return getLocalDateString(d);
}

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatRelativeWear(isoDate) {
  if (!isoDate) return "Hiç giyilmedi";
  const now = new Date();
  const d = new Date(isoDate);
  const diffMs = now.setHours(0, 0, 0, 0) - d.setHours(0, 0, 0, 0);
  const days = Math.round(diffMs / 86400000);
  if (days <= 0) return "Bugün giyildi";
  if (days === 1) return "Dün giyildi";
  return `${days} gün önce`;
}

function getItemById(id) {
  return items.find((i) => i.id === id) || null;
}

function getSignedUrl(path) {
  const cached = signedUrlCache.get(path);
  if (!cached || cached.expiresAt < Date.now() + 60000) return null;
  return cached.url;
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function cleanFileNameToTitle(filename) {
  const base = String(filename || "Yeni parça").replace(/\.[^/.]+$/, "").replace(/[_-]+/g, " ").trim();
  if (!base || /^\d+$/.test(base) || /^img\s*\d+/i.test(base)) return "Yeni parça";
  return (base.charAt(0).toUpperCase() + base.slice(1)).slice(0, 60);
}

function drawRoundedRectPath(ctx, x, y, w, h, r) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

async function pasteClothingImage(event) {
  if (event) {
    event.preventDefault();
    event.stopPropagation();
  }

  try {
    const items = await navigator.clipboard.read();
    for (const item of items) {
      const imageType = item.types.includes('image/png')
        ? 'image/png'
        : item.types.includes('image/webp')
          ? 'image/webp'
          : item.types.find(t => t.startsWith('image/'));

      if (imageType) {
        const blob = await item.getType(imageType);
        const ext = imageType.split('/')[1] || 'png';
        const file = new File([blob], `pano-kiyafet.${ext}`, { type: imageType });

        const input = document.getElementById('addPhotoInput');
        const dt = new DataTransfer();
        dt.items.add(file);
        input.files = dt.files;
        input.dispatchEvent(new Event('change', { bubbles: true }));
        return;
      }
    }
    alert('Panoda bir görsel bulunamadı.');
  } catch (err) {
    alert('Pano okunamadı veya izin verilmedi.');
  }
}

// =========================================================================
// PWA DYNAMIC ICON & MANIFEST GENERATOR
// =========================================================================
function renderCuteIconCanvas(size) {
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");

  // Soft blush-cream gradient background
  const grad = ctx.createLinearGradient(0, 0, size, size);
  grad.addColorStop(0, "#fff8f6");
  grad.addColorStop(1, "#f7e3e7");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  // Inner crisp rounded card
  const pad = Math.round(size * 0.08);
  ctx.save();
  drawRoundedRectPath(ctx, pad, pad, size - pad * 2, size - pad * 2, size * 0.22);
  ctx.fillStyle = "#ffffff";
  ctx.fill();
  ctx.lineWidth = Math.max(2, size * 0.02);
  ctx.strokeStyle = "#ebd2d0";
  ctx.stroke();
  ctx.restore();

  // Delicate rose hanger
  const cx = size * 0.5;
  ctx.save();
  ctx.strokeStyle = "#b55068";
  ctx.lineWidth = Math.max(4, size * 0.048);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  // Hook
  ctx.beginPath();
  ctx.arc(cx, size * 0.30, size * 0.075, Math.PI * 0.9, Math.PI * 2.18, false);
  ctx.quadraticCurveTo(cx + size * 0.03, size * 0.40, cx, size * 0.43);
  ctx.stroke();

  // Triangle body
  ctx.beginPath();
  ctx.moveTo(cx, size * 0.43);
  ctx.lineTo(size * 0.23, size * 0.62);
  ctx.quadraticCurveTo(size * 0.19, size * 0.65, size * 0.24, size * 0.67);
  ctx.lineTo(size * 0.76, size * 0.67);
  ctx.quadraticCurveTo(size * 0.81, size * 0.65, size * 0.77, size * 0.62);
  ctx.closePath();
  ctx.stroke();
  ctx.restore();

  // Cute peach sparkle at top right
  const sx = size * 0.73;
  const sy = size * 0.28;
  const sr = size * 0.055;
  ctx.save();
  ctx.fillStyle = "#d18367";
  ctx.beginPath();
  ctx.moveTo(sx, sy - sr);
  ctx.quadraticCurveTo(sx, sy, sx + sr, sy);
  ctx.quadraticCurveTo(sx, sy, sx, sy + sr);
  ctx.quadraticCurveTo(sx, sy, sx - sr, sy);
  ctx.quadraticCurveTo(sx, sy, sx, sy - sr);
  ctx.fill();
  ctx.restore();

  // Wordmark
  ctx.save();
  ctx.fillStyle = "#34272a";
  ctx.font = `600 ${Math.round(size * 0.105)}px Georgia, serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("Dolabım", cx, size * 0.785);
  ctx.restore();

  return canvas;
}

function buildManifestJsonObject(icon192, icon512) {
  return {
    name: "Dolabım — Dijital Gardırop",
    short_name: "Dolabım",
    description: "Kişisel dijital gardırop, akıllı kombin ve seyahat bavul uygulaması",
    start_url: "./",
    display: "standalone",
    background_color: "#fcf6f4",
    theme_color: "#fcf6f4",
    lang: "tr",
    orientation: "portrait",
    icons: [
      { src: icon192, sizes: "192x192", type: "image/png", purpose: "any maskable" },
      { src: icon512, sizes: "512x512", type: "image/png", purpose: "any maskable" },
    ],
  };
}

function initPwaAssets() {
  try {
    const c180 = renderCuteIconCanvas(180);
    generatedIconDataUrl = c180.toDataURL("image/png");
    document.getElementById("appleTouchIconLink").setAttribute("href", generatedIconDataUrl);

    // Create dynamic manifest blob only for installed/modern browsers without blocking static manifest
    const manifestObj = buildManifestJsonObject(generatedIconDataUrl, generatedIconDataUrl);
    const manifestBlob = new Blob([JSON.stringify(manifestObj)], { type: "application/manifest+json" });
    document.getElementById("manifestLink").setAttribute("href", URL.createObjectURL(manifestBlob));
  } catch {
    // Ignore if canvas export fails
  }
}

function downloadBlobAsFile(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// =========================================================================
// FEEDBACK MEMORY (Uyum Hafızası)
// =========================================================================

function saveStyleFeedback() {
  // Keep lists compact for safe user_metadata sync
  styleFeedback.dislikedItemPairs = (styleFeedback.dislikedItemPairs || []).slice(0, 80);
  styleFeedback.dislikedColorPairs = (styleFeedback.dislikedColorPairs || []).slice(0, 30);
  writePref(STORAGE_KEYS.feedback, styleFeedback);
  if (sb && currentUser) {
    sb.auth.updateUser({
      data: { dolabim_feedback: styleFeedback },
    }).catch(() => {});
  }
  renderMemorySettings();
}

function hydrateFeedbackFromUser(user) {
  const remote = user?.user_metadata?.dolabim_feedback;
  if (!remote) return;
  const mergedItems = new Map();
  const mergedColors = new Map();
  for (const r of [...(styleFeedback.dislikedItemPairs || []), ...(remote.dislikedItemPairs || [])]) {
    if (r && r.key) mergedItems.set(r.key, r);
  }
  for (const r of [...(styleFeedback.dislikedColorPairs || []), ...(remote.dislikedColorPairs || [])]) {
    if (r && r.key) mergedColors.set(r.key, r);
  }
  styleFeedback = {
    dislikedItemPairs: [...mergedItems.values()].slice(0, 80),
    dislikedColorPairs: [...mergedColors.values()].slice(0, 30),
  };
  writePref(STORAGE_KEYS.feedback, styleFeedback);
}

function renderMemorySettings() {
  const sumEl = document.getElementById("memorySummaryText");
  const listEl = document.getElementById("memoryRulesList");
  if (!sumEl || !listEl) return;

  const dItems = styleFeedback.dislikedItemPairs || [];
  const dColors = styleFeedback.dislikedColorPairs || [];
  const liked = getDerivedLikedSets(logs, getItemById);
  sumEl.textContent = `${dItems.length} istenmeyen parça eşleşmesi · ${dColors.length} renk kuralı · ${liked.likedItemPairs.size} beğenilen eşleşme (giyilen/favori kombinlerden)`;

  listEl.innerHTML = "";
  if (!dItems.length && !dColors.length) {
    listEl.appendChild(el("p", "muted-note", "Henüz olumsuz geri bildirim yok."));
    return;
  }

  dItems.forEach((rule, idx) => {
    const row = el("div", "rule-pill");
    row.appendChild(el("span", "", `Parça: ${rule.label || rule.key}`));
    const del = el("button", "tiny-btn", "×");
    del.type = "button";
    del.addEventListener("click", () => {
      styleFeedback.dislikedItemPairs.splice(idx, 1);
      saveStyleFeedback();
    });
    row.appendChild(del);
    listEl.appendChild(row);
  });

  dColors.forEach((rule, idx) => {
    const row = el("div", "rule-pill");
    row.appendChild(el("span", "", `Renk: ${rule.label || rule.key}`));
    const del = el("button", "tiny-btn", "×");
    del.type = "button";
    del.addEventListener("click", () => {
      styleFeedback.dislikedColorPairs.splice(idx, 1);
      saveStyleFeedback();
    });
    row.appendChild(del);
    listEl.appendChild(row);
  });
}

// =========================================================================
// WEATHER & FORECAST (Open-Meteo, free & keyless)
// =========================================================================

function renderWeather() {
  const iconEl = document.getElementById("weatherIcon");
  const titleEl = document.getElementById("weatherTitle");
  const subEl = document.getElementById("weatherSub");
  const tipEl = document.getElementById("weatherTip");
  const applyRow = document.getElementById("weatherApplyRow");

  if (!currentWeather) {
    iconEl.textContent = "☁️";
    titleEl.textContent = "Hava durumu alınamadı";
    subEl.textContent = `${selectedCity.name} · Manuel filtreler aktif`;
    tipEl.classList.add("hidden");
    applyRow.classList.add("hidden");
    return;
  }

  const desc = describeWmoCode(currentWeather.code);
  const rec = getWeatherRecommendation(currentWeather);
  iconEl.textContent = desc.icon;
  titleEl.textContent = `${selectedCity.name} · ${Math.round(currentWeather.temp)}°C (${desc.label})`;
  subEl.textContent = `Hissedilen ${Math.round(currentWeather.apparent)}° · ${Math.round(currentWeather.min)}°/${Math.round(currentWeather.max)}° · Rüzgar ${Math.round(currentWeather.wind)} km/sa`;
  tipEl.textContent = rec.tip;
  tipEl.classList.remove("hidden");
  applyRow.classList.remove("hidden");

  const weekNote = document.getElementById("weeklyCityNote");
  if (weekNote) weekNote.textContent = `Hava tahminleri ${selectedCity.name} için otomatik çekilir.`;
}

function applyWeatherToFilters(shouldShuffle = true) {
  if (!currentWeather) return;
  const rec = getWeatherRecommendation(currentWeather);
  document.getElementById("genSeason").value = rec.season;
  document.getElementById("genTemp").value = rec.tempBucket;
  document.getElementById("includeOuterToggle").checked = rec.includeOuter;
  if (shouldShuffle && items.length) generateOutfit();
}

async function fetchWeather(forceRefresh = false, autoApplyAfter = false) {
  const cacheKey = `${selectedCity.lat.toFixed(3)},${selectedCity.lon.toFixed(3)}`;
  const cached = readPref(STORAGE_KEYS.weather, null);
  if (!forceRefresh && cached && cached.key === cacheKey && Date.now() - cached.fetchedAt < WEATHER_CACHE_TTL_MS) {
    currentWeather = cached.data;
    renderWeather();
    if (autoApplyAfter || !weatherAppliedOnce) {
      weatherAppliedOnce = true;
      applyWeatherToFilters(autoApplyAfter);
    }
    return;
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 8000);
  try {
    const url =
      `https://api.open-meteo.com/v1/forecast?latitude=${selectedCity.lat}&longitude=${selectedCity.lon}` +
      `&current=temperature_2m,apparent_temperature,precipitation,weather_code,wind_speed_10m` +
      `&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=auto&forecast_days=1`;

    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();
    const cur = json.current || {};
    const daily = json.daily || {};

    currentWeather = {
      temp: Number(cur.temperature_2m ?? 15),
      apparent: Number(cur.apparent_temperature ?? cur.temperature_2m ?? 15),
      code: Number(cur.weather_code ?? 0),
      wind: Number(cur.wind_speed_10m ?? 0),
      min: Number(daily.temperature_2m_min?.[0] ?? cur.temperature_2m ?? 10),
      max: Number(daily.temperature_2m_max?.[0] ?? cur.temperature_2m ?? 18),
      precipProb: Number(daily.precipitation_probability_max?.[0] ?? 0),
    };

    writePref(STORAGE_KEYS.weather, { key: cacheKey, fetchedAt: Date.now(), data: currentWeather });
    renderWeather();
    if (autoApplyAfter || !weatherAppliedOnce) {
      weatherAppliedOnce = true;
      applyWeatherToFilters(autoApplyAfter);
    }
  } catch {
    currentWeather = null;
    renderWeather();
  } finally {
    clearTimeout(timeoutId);
  }
}

async function fetchDailyForecast(city, days = 7) {
  const clamped = Math.max(1, Math.min(16, days));
  const url =
    `https://api.open-meteo.com/v1/forecast?latitude=${city.lat}&longitude=${city.lon}` +
    `&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max` +
    `&timezone=auto&forecast_days=${clamped}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const json = await res.json();
  const d = json.daily || {};
  const times = d.time || [];
  return times.map((dateStr, idx) => ({
    date: dateStr,
    code: Number(d.weather_code?.[idx] ?? 2),
    min: Number(d.temperature_2m_min?.[idx] ?? 10),
    max: Number(d.temperature_2m_max?.[idx] ?? 18),
    precipProb: Number(d.precipitation_probability_max?.[idx] ?? 0),
  }));
}

function renderCityPresets() {
  const box = document.getElementById("cityPresetChips");
  box.innerHTML = "";
  const list = cityModalTarget === "trip" ? TRIP_PRESET_CITIES : PRESET_CITIES;
  const activeName = cityModalTarget === "trip" ? tripCity.name : selectedCity.name;
  for (const city of list) {
    const btn = el("button", "chip" + (city.name === activeName ? " active" : ""), city.name);
    btn.type = "button";
    btn.addEventListener("click", () => applyChosenCity(city));
    box.appendChild(btn);
  }
}

function applyChosenCity(city) {
  document.getElementById("cityModal").classList.add("hidden");
  if (cityModalTarget === "trip") {
    tripCity = city;
    document.getElementById("tripCityDisplay").textContent = city.name;
    renderTripCityPresets();
    showToast(`Seyahat şehri: ${city.name}`);
  } else {
    selectedCity = city;
    writePref(STORAGE_KEYS.city, city);
    fetchWeather(true, true);
    showToast(`${city.name} hava durumu uygulanıyor…`);
  }
}

// =========================================================================
// IMAGE COMPRESSION & REUSABLE BACKGROUND REMOVER
// =========================================================================
function loadImageEl(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Görsel açılamadı."));
    img.src = url;
  });
}

function canvasToBlob(canvas, mime, quality) {
  return new Promise((resolve) => canvas.toBlob((blob) => resolve(blob), mime, quality));
}

function hasCanvasTransparency(ctx, width, height) {
  try {
    const data = ctx.getImageData(0, 0, width, height).data;
    const step = Math.max(4, Math.floor((width * height) / 4000) * 4);
    for (let i = 3; i < data.length; i += step) {
      if (data[i] < 245) return true;
    }
  } catch {
    return false;
  }
  return false;
}

async function compressImage(file) {
  const objectUrl = URL.createObjectURL(file);
  const canvas = document.createElement("canvas");
  try {
    const img = await loadImageEl(objectUrl);
    let width = img.naturalWidth || img.width;
    let height = img.naturalHeight || img.height;
    if (!width || !height) throw new Error("Görsel boyutları okunamadı.");

    if (width > MAX_IMAGE_DIM || height > MAX_IMAGE_DIM) {
      const scale = MAX_IMAGE_DIM / Math.max(width, height);
      width = Math.round(width * scale);
      height = Math.round(height * scale);
    }

    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);

    let blob = await canvasToBlob(canvas, "image/webp", 0.82);

    if (!blob || blob.type !== "image/webp") {
      const mayHaveAlpha = file.type === "image/png" || file.type === "image/webp";
      if (mayHaveAlpha && hasCanvasTransparency(ctx, width, height)) {
        blob = await canvasToBlob(canvas, "image/png");
      } else {
        ctx.globalCompositeOperation = "destination-over";
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, width, height);
        ctx.globalCompositeOperation = "source-over";
        blob = await canvasToBlob(canvas, "image/jpeg", 0.82);
      }
    }

    if (!blob) throw new Error("Görsel sıkıştırılamadı.");
    const ext = blob.type === "image/webp" ? "webp" : (blob.type === "image/png" ? "png" : "jpg");
    return { blob, ext, width, height };
  } finally {
    URL.revokeObjectURL(objectUrl);
    canvas.width = 0;
    canvas.height = 0;
  }
}

function perceptualColorDist(r1, g1, b1, r2, g2, b2) {
  const rmean = (r1 + r2) * 0.5;
  const dr = r1 - r2;
  const dg = g1 - g2;
  const db = b1 - b2;
  return Math.sqrt(
    ((512 + rmean) * dr * dr) / 256 +
    4 * dg * dg +
    ((767 - rmean) * db * db) / 256
  );
}

function extractBorderPalette(data, w, h) {
  const samples = [];
  const step = Math.max(4, Math.floor(Math.min(w, h) / 28));
  const band = Math.min(3, Math.floor(Math.min(w, h) / 20) || 1);

  function addSample(x, y) {
    const i = (y * w + x) * 4;
    if (data[i + 3] < 200) return;
    samples.push([data[i], data[i + 1], data[i + 2]]);
  }

  for (let x = 0; x < w; x += step) {
    for (let b = 0; b < band; b++) {
      addSample(x, b);
      addSample(x, h - 1 - b);
    }
  }
  for (let y = band; y < h - band; y += step) {
    for (let b = 0; b < band; b++) {
      addSample(b, y);
      addSample(w - 1 - b, y);
    }
  }

  if (!samples.length) return [[255, 255, 255]];

  const clusters = [];
  for (const [r, g, b] of samples) {
    let matched = null;
    for (const c of clusters) {
      if (perceptualColorDist(r, g, b, c.r, c.g, c.b) < 42) {
        matched = c;
        break;
      }
    }
    if (matched) {
      matched.count++;
      matched.r += (r - matched.r) / matched.count;
      matched.g += (g - matched.g) / matched.count;
      matched.b += (b - matched.b) / matched.count;
    } else if (clusters.length < 10) {
      clusters.push({ r, g, b, count: 1 });
    }
  }

  clusters.sort((a, b) => b.count - a.count);
  const minCount = Math.max(2, Math.floor(samples.length * 0.1));
  const dominant = clusters.filter((c) => c.count >= minCount).slice(0, 4);
  const chosen = dominant.length ? dominant : clusters.slice(0, 2);
  return chosen.map((c) => [Math.round(c.r), Math.round(c.g), Math.round(c.b)]);
}

function minDistToPalette(r, g, b, palette) {
  let best = Infinity;
  for (let i = 0; i < palette.length; i++) {
    const d = perceptualColorDist(r, g, b, palette[i][0], palette[i][1], palette[i][2]);
    if (d < best) best = d;
  }
  return best;
}

async function readWorkingImageData(file) {
  const url = URL.createObjectURL(file);
  const canvas = document.createElement("canvas");
  try {
    const img = await loadImageEl(url);
    let w = img.naturalWidth || img.width;
    let h = img.naturalHeight || img.height;
    if (!w || !h) throw new Error("Görsel boyutları okunamadı.");
    if (w > MAX_IMAGE_DIM || h > MAX_IMAGE_DIM) {
      const scale = MAX_IMAGE_DIM / Math.max(w, h);
      w = Math.round(w * scale);
      h = Math.round(h * scale);
    }
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    return { width: w, height: h, imageData: ctx.getImageData(0, 0, w, h) };
  } finally {
    URL.revokeObjectURL(url);
    canvas.width = 0;
    canvas.height = 0;
  }
}

async function processBgRemovalData(imageData, w, h, tolerance = 30, autoCrop = true, extraSeeds = []) {
  const workCanvas = document.createElement("canvas");
  const outCanvas = document.createElement("canvas");
  try {
    const n = w * h;
    const src = imageData.data;
    const threshold = tolerance * 2.8;
    const palette = extractBorderPalette(src, w, h);

    const isBg = new Uint8Array(n);
    const visited = new Uint8Array(n);
    const queue = new Int32Array(n);
    let head = 0;
    let tail = 0;

    function trySeedBorder(x, y) {
      const idx = y * w + x;
      if (visited[idx]) return;
      const p = idx * 4;
      if (src[p + 3] < 20 || minDistToPalette(src[p], src[p + 1], src[p + 2], palette) <= threshold) {
        visited[idx] = 1;
        isBg[idx] = 1;
        queue[tail++] = idx;
      }
    }

    for (let x = 0; x < w; x++) {
      trySeedBorder(x, 0);
      trySeedBorder(x, h - 1);
    }
    for (let y = 1; y < h - 1; y++) {
      trySeedBorder(0, y);
      trySeedBorder(w - 1, y);
    }

    while (head < tail) {
      const idx = queue[head++];
      const x = idx % w;
      const y = (idx - x) / w;
      if (x > 0) {
        const nb = idx - 1;
        if (!visited[nb]) {
          const p = nb * 4;
          if (src[p + 3] < 20 || minDistToPalette(src[p], src[p + 1], src[p + 2], palette) <= threshold) {
            visited[nb] = 1; isBg[nb] = 1; queue[tail++] = nb;
          }
        }
      }
      if (x < w - 1) {
        const nb = idx + 1;
        if (!visited[nb]) {
          const p = nb * 4;
          if (src[p + 3] < 20 || minDistToPalette(src[p], src[p + 1], src[p + 2], palette) <= threshold) {
            visited[nb] = 1; isBg[nb] = 1; queue[tail++] = nb;
          }
        }
      }
      if (y > 0) {
        const nb = idx - w;
        if (!visited[nb]) {
          const p = nb * 4;
          if (src[p + 3] < 20 || minDistToPalette(src[p], src[p + 1], src[p + 2], palette) <= threshold) {
            visited[nb] = 1; isBg[nb] = 1; queue[tail++] = nb;
          }
        }
      }
      if (y < h - 1) {
        const nb = idx + w;
        if (!visited[nb]) {
          const p = nb * 4;
          if (src[p + 3] < 20 || minDistToPalette(src[p], src[p + 1], src[p + 2], palette) <= threshold) {
            visited[nb] = 1; isBg[nb] = 1; queue[tail++] = nb;
          }
        }
      }
    }

    const extraPalette = [];
    for (const seed of extraSeeds) {
      extraPalette.push([seed.r, seed.g, seed.b]);
      const seen = new Uint8Array(n);
      let sh = 0, st = 0;
      const startIdx = seed.y * w + seed.x;
      if (startIdx < 0 || startIdx >= n) continue;
      seen[startIdx] = 1; isBg[startIdx] = 1; queue[st++] = startIdx;

      while (sh < st) {
        const idx = queue[sh++];
        const x = idx % w;
        const y = (idx - x) / w;
        const nbs = [];
        if (x > 0) nbs.push(idx - 1);
        if (x < w - 1) nbs.push(idx + 1);
        if (y > 0) nbs.push(idx - w);
        if (y < h - 1) nbs.push(idx + w);
        for (let k = 0; k < nbs.length; k++) {
          const nb = nbs[k];
          if (seen[nb]) continue;
          const p = nb * 4;
          if (perceptualColorDist(src[p], src[p + 1], src[p + 2], seed.r, seed.g, seed.b) <= threshold) {
            seen[nb] = 1; isBg[nb] = 1; queue[st++] = nb;
          }
        }
      }
    }

    const outData = new Uint8ClampedArray(src);
    const featherPalette = extraPalette.length ? palette.concat(extraPalette) : palette;
    let fgCount = 0;
    let minX = w, minY = h, maxX = -1, maxY = -1;

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = y * w + x;
        const p = idx * 4;
        if (isBg[idx]) { outData[p + 3] = 0; continue; }

        const touchesBg =
          (x > 0 && isBg[idx - 1]) || (x < w - 1 && isBg[idx + 1]) ||
          (y > 0 && isBg[idx - w]) || (y < h - 1 && isBg[idx + w]);

        if (touchesBg) {
          const d = minDistToPalette(outData[p], outData[p + 1], outData[p + 2], featherPalette);
          if (d < threshold * 1.4) {
            const ratio = Math.max(0, Math.min(1, (d - threshold * 0.85) / (threshold * 0.55)));
            outData[p + 3] = Math.round(outData[p + 3] * ratio);
          }
        }

        if (outData[p + 3] >= 30) {
          fgCount++;
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }

    workCanvas.width = w;
    workCanvas.height = h;
    workCanvas.getContext("2d").putImageData(new ImageData(outData, w, h), 0, 0);

    const tooEmpty = fgCount < n * 0.02 || maxX < minX;
    let cropMeta;
    if (autoCrop && !tooEmpty) {
      const bw = maxX - minX + 1;
      const bh = maxY - minY + 1;
      const pad = Math.max(8, Math.round(Math.max(bw, bh) * 0.06));
      outCanvas.width = bw + pad * 2;
      outCanvas.height = bh + pad * 2;
      outCanvas.getContext("2d").drawImage(workCanvas, minX, minY, bw, bh, pad, pad, bw, bh);
      cropMeta = { cropX: minX, cropY: minY, cropW: bw, cropH: bh, pad, outW: outCanvas.width, outH: outCanvas.height };
    } else {
      outCanvas.width = w;
      outCanvas.height = h;
      outCanvas.getContext("2d").drawImage(workCanvas, 0, 0);
      cropMeta = { cropX: 0, cropY: 0, cropW: w, cropH: h, pad: 0, outW: w, outH: h };
    }

    const blob = await canvasToBlob(outCanvas, "image/png");
    if (!blob) throw new Error("Görsel oluşturulamadı.");
    return { blob, cropMeta, tooEmpty, removedPct: Math.round(((n - fgCount) / n) * 100) };
  } finally {
    workCanvas.width = 0;
    workCanvas.height = 0;
    outCanvas.width = 0;
    outCanvas.height = 0;
  }
}

// Single-Add Background Remover UI Controller
const addPhotoZoneEl = document.getElementById("addPhotoZone");
const addPhotoPreviewEl = document.getElementById("addPhotoPreview");
const addPhotoInputEl = document.getElementById("addPhotoInput");
const bgRemoveBtn = document.getElementById("bgRemoveBtn");
const bgRemovePanel = document.getElementById("bgRemovePanel");
const bgToleranceRange = document.getElementById("bgToleranceRange");
const bgToleranceVal = document.getElementById("bgToleranceVal");
const bgAutoCropToggle = document.getElementById("bgAutoCropToggle");
const bgUndoSeedBtn = document.getElementById("bgUndoSeedBtn");
const bgResetBtn = document.getElementById("bgResetBtn");
const bgPickAnotherBtn = document.getElementById("bgPickAnotherBtn");
const bgStatusText = document.getElementById("bgStatusText");

async function runBgRemoval() {
  if (!bgState.originalImageData) return;
  if (bgState.isProcessing) { bgState.pendingRerun = true; return; }
  bgState.isProcessing = true;
  try {
    const res = await processBgRemovalData(
      bgState.originalImageData, bgState.width, bgState.height,
      bgState.tolerance, bgState.autoCrop, bgState.extraSeeds
    );
    if (bgState.processedUrl) URL.revokeObjectURL(bgState.processedUrl);
    bgState.processedBlob = res.blob;
    bgState.processedUrl = URL.createObjectURL(res.blob);
    bgState.cropMeta = res.cropMeta;
    addPhotoPreviewEl.src = bgState.processedUrl;
    addPhotoZoneEl.classList.add("bg-active");
    bgUndoSeedBtn.classList.toggle("hidden", bgState.extraSeeds.length === 0);
    bgStatusText.textContent = res.tooEmpty
      ? "Çok fazla alan silindi — hassasiyeti sola çek veya 'Orijinale Dön'e bas."
      : `Arka plan temizlendi (%${res.removedPct} silindi). İç boşluk kaldıysa üstüne dokun.`;
  } catch (err) {
    showToast("Arka plan silinemedi: " + (err.message || err), "error");
  } finally {
    bgState.isProcessing = false;
    if (bgState.pendingRerun) { bgState.pendingRerun = false; runBgRemoval(); }
  }
}

function resetBgState(restoreOriginalPreview = false) {
  clearTimeout(bgState.debounceTimer);
  if (bgState.processedUrl) { URL.revokeObjectURL(bgState.processedUrl); bgState.processedUrl = null; }
  bgState.enabled = false;
  bgState.processedBlob = null;
  bgState.extraSeeds = [];
  bgState.cropMeta = null;
  addPhotoZoneEl.classList.remove("bg-active");
  bgRemovePanel.classList.add("hidden");
  bgUndoSeedBtn.classList.add("hidden");
  bgRemoveBtn.textContent = "Arka Planı Sil (Ücretsiz)";
  bgStatusText.textContent = "Kapalı iç boşluk kaldıysa (kol altı, askı arası) görselin üstünde o bölgeye dokun.";
  if (restoreOriginalPreview && addState.previewUrl) addPhotoPreviewEl.src = addState.previewUrl;
}

// =========================================================================
// AI INTEGRATION (via Supabase Edge Function dolabim-ai)
// =========================================================================
function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = String(reader.result || "");
      const idx = result.indexOf(",");
      resolve(idx >= 0 ? result.slice(idx + 1) : result);
    };
    reader.onerror = () => reject(new Error("Görsel okunamadı."));
    reader.readAsDataURL(blob);
  });
}

async function prepareImageForAI(file) {
  const objectUrl = URL.createObjectURL(file);
  const canvas = document.createElement("canvas");
  try {
    const img = await loadImageEl(objectUrl);
    let width = img.naturalWidth || img.width;
    let height = img.naturalHeight || img.height;
    if (!width || !height) throw new Error("Görsel boyutları okunamadı.");
    if (width > AI_MAX_DIM || height > AI_MAX_DIM) {
      const scale = AI_MAX_DIM / Math.max(width, height);
      width = Math.round(width * scale);
      height = Math.round(height * scale);
    }
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);

    let blob = await canvasToBlob(canvas, "image/jpeg", 0.78);
    if (!blob) blob = await canvasToBlob(canvas, "image/webp", 0.78);
    if (!blob) throw new Error("Görsel AI için hazırlanamadı.");
    return { imageBase64: await blobToBase64(blob), mimeType: blob.type };
  } finally {
    URL.revokeObjectURL(objectUrl);
    canvas.width = 0;
    canvas.height = 0;
  }
}

async function invokeDolabimAI(payload) {
  const { data, error } = await sb.functions.invoke(AI_FUNCTION_NAME, { body: payload });
  if (error) {
    let msg = error.message || "AI isteği başarısız oldu.";
    if (error.context && typeof error.context.json === "function") {
      const errJson = await error.context.json().catch(() => null);
      if (errJson?.error) msg = errJson.error;
    }
    throw new Error(msg);
  }
  if (data?.error) throw new Error(data.error);
  return data;
}

function clearAiStylistBox() {
  const box = document.getElementById("aiStylistBox");
  if (box) { box.textContent = ""; box.classList.add("hidden"); }
}

// =========================================================================
// OUTFIT & COLOR HARMONY ENGINE (with Feedback Memory)
// =========================================================================

function getFilterContext() {
  return {
    season: document.getElementById("genSeason").value,
    occasion: document.getElementById("genOccasion").value,
    temp: document.getElementById("genTemp").value,
    includeOuter: document.getElementById("includeOuterToggle").checked,
    includeAcc: document.getElementById("includeAccToggle").checked,
  };
}

function generateOutfit(extraPenalties = {}) {
  clearAiStylistBox();
  const ctx = getFilterContext();
  // Validate locks still exist
  for (const k of Object.keys(lockedSlots)) {
    if (!getItemById(lockedSlots[k])) delete lockedSlots[k];
  }
  const cleanItems = items.filter((i) => i.is_clean !== false);
  currentOutfit = computeOutfitFromPool(cleanItems, ctx, {
    mode: outfitMode,
    locks: lockedSlots,
    repeatPenalties: extraPenalties,
    dislikedSets: getDislikedSets(styleFeedback),
    likedSets: getDerivedLikedSets(logs, getItemById),
    itemLookup: getItemById,
  });
  renderOutfit();
}

function swapSingleSlot(slotKey) {
  clearAiStylistBox();
  const ctx = getFilterContext();
  const currentItem = currentOutfit[slotKey];
  const pool = items.filter(
    (i) => i.category === slotKey && i.is_clean !== false && (!currentItem || i.id !== currentItem.id)
  );
  if (!pool.length) {
    showToast("Bu kategoride başka temiz parça yok.");
    return;
  }
  delete lockedSlots[slotKey];
  const dislikedSets = getDislikedSets(styleFeedback);
  const likedSets = getDerivedLikedSets(logs, getItemById);
  const others = SLOT_ORDER.filter((k) => k !== slotKey).map((k) => currentOutfit[k]).filter(Boolean);
  const scored = pool.map((cand) => {
    let s = itemContextScore(cand, ctx, slotKey === "dis_giyim");
    for (const o of others) {
      s += colorHarmonyScore(cand.color, o.color);
      s += pairFeedbackBonus(cand, o, dislikedSets, likedSets);
    }
    return { value: cand, score: s };
  });
  currentOutfit[slotKey] = pickWeightedTop(scored, 4);
  currentOutfit.styleNote = buildStyleNote(currentOutfit, ctx);
  renderOutfit();
}

// =========================================================================
// SUPABASE OPERATIONS
// =========================================================================
async function ensureSignedUrls(paths) {
  const missing = [...new Set(paths.filter((p) => p && !getSignedUrl(p)))];
  if (!missing.length || !sb) return;
  for (let i = 0; i < missing.length; i += 100) {
    const chunk = missing.slice(i, i + 100);
    const { data, error } = await sb.storage.from(BUCKET_NAME).createSignedUrls(chunk, SIGNED_URL_TTL);
    if (error) { console.warn("Signed URL warning:", error.message); continue; }
    const expiresAt = Date.now() + SIGNED_URL_TTL * 1000;
    for (const entry of data || []) {
      if (entry.signedUrl && !entry.error) {
        signedUrlCache.set(entry.path, { url: entry.signedUrl, expiresAt });
      }
    }
  }
}

async function loadAllData(showMessage = false) {
  if (!sb || !currentUser) return;
  try {
    const [itemsRes, logsRes] = await Promise.all([
      sb.from(ITEMS_TABLE).select("*").order("created_at", { ascending: false }),
      sb.from(LOGS_TABLE).select("*").order("created_at", { ascending: false }).limit(200),
    ]);
    if (itemsRes.error) throw itemsRes.error;
    if (logsRes.error) throw logsRes.error;

    items = itemsRes.data || [];
    logs = logsRes.data || [];
    await ensureSignedUrls(items.map((i) => i.image_path));
    updateHeaderStats();

    const hasCurrent = SLOT_ORDER.some((k) => currentOutfit[k]);
    if (!hasCurrent) generateOutfit();
    else {
      for (const k of SLOT_ORDER) {
        if (currentOutfit[k]) currentOutfit[k] = getItemById(currentOutfit[k].id);
      }
      renderOutfit();
    }

    renderWardrobe();
    renderHistory();
    renderWeeklyPlan();
    renderTripPlan();
    renderMemorySettings();
    if (showMessage) showToast("Veriler güncellendi.", "success");
  } catch (err) {
    showToast("Veri yüklenemedi: " + (err.message || err), "error");
  }
}

async function uploadCompressedPhoto(file) {
  const { blob, ext, width, height } = await compressImage(file);
  const buffer = await blob.arrayBuffer();
  const filePath = `${currentUser.id}/items/${generateId()}.${ext}`;
  const { error } = await sb.storage.from(BUCKET_NAME).upload(filePath, buffer, {
    contentType: blob.type,
    upsert: false,
  });
  if (error) throw error;
  return { filePath, size: blob.size, type: blob.type, width, height };
}

// =========================================================================
// SHARED UI RENDERERS
// =========================================================================
function createMediaNode(item) {
  const url = item ? getSignedUrl(item.image_path) : null;
  if (url) {
    const img = el("img", "media-img");
    img.src = url;
    img.alt = item.name;
    img.loading = "lazy";
    return img;
  }
  return el("div", "placeholder-box", "Görsel yok");
}

function applyFitModeUI() {
  const app = document.getElementById("appView");
  app.classList.toggle("fit-contain", imgFitMode === "contain");
  app.classList.toggle("fit-cover", imgFitMode === "cover");
  document.getElementById("fitModeContain").classList.toggle("active", imgFitMode === "contain");
  document.getElementById("fitModeCover").classList.toggle("active", imgFitMode === "cover");
}

function renderSingleChips(container, list, selectedKey, onSelect) {
  const box = typeof container === "string" ? document.getElementById(container) : container;
  box.innerHTML = "";
  for (const opt of list) {
    const btn = el("button", "chip" + (opt.key === selectedKey ? " active" : ""), opt.label);
    btn.type = "button";
    btn.addEventListener("click", () => onSelect(opt.key));
    box.appendChild(btn);
  }
}

function renderMultiChips(container, list, selectedArr, onToggle) {
  const box = typeof container === "string" ? document.getElementById(container) : container;
  box.innerHTML = "";
  for (const opt of list) {
    const active = selectedArr.includes(opt.key);
    const btn = el("button", "chip" + (active ? " active" : ""), opt.label);
    btn.type = "button";
    btn.addEventListener("click", () => onToggle(opt.key));
    box.appendChild(btn);
  }
}

function renderColorSwatches(container, selectedKey, onSelect) {
  const box = typeof container === "string" ? document.getElementById(container) : container;
  box.innerHTML = "";
  for (const col of COLORS) {
    const btn = el("button", "swatch-btn" + (col.key === selectedKey ? " active" : ""));
    btn.type = "button";
    const circle = el("span", "swatch-circle");
    circle.style.background = col.css;
    btn.appendChild(circle);
    btn.appendChild(el("span", "", col.label));
    btn.addEventListener("click", () => onSelect(col.key));
    box.appendChild(btn);
  }
}

function toggleArrayValue(arr, value, keepOne = false) {
  const idx = arr.indexOf(value);
  if (idx >= 0) {
    if (keepOne && arr.length === 1) return;
    arr.splice(idx, 1);
  } else arr.push(value);
}

function updateHeaderStats() {
  const cleanCount = items.filter((i) => i.is_clean !== false).length;
  const dirtyCount = items.length - cleanCount;
  document.getElementById("headerStats").textContent = dirtyCount > 0
    ? `${items.length} parça · ${dirtyCount} yıkamada`
    : `${items.length} parça hazır`;
  document.getElementById("statTotal").textContent = String(items.length);
  document.getElementById("statClean").textContent = String(cleanCount);
  document.getElementById("statLogs").textContent = String(logs.length);

  const banner = document.getElementById("laundryBanner");
  if (dirtyCount > 0) {
    document.getElementById("laundryBannerText").textContent = `${dirtyCount} parça yıkamada görünüyor`;
    banner.classList.remove("hidden");
  } else banner.classList.add("hidden");

  const lastBackup = readPref(STORAGE_KEYS.lastBackup, null);
  const noteEl = document.getElementById("lastBackupNote");
  if (noteEl) {
    if (!lastBackup) {
      noteEl.textContent = "Henüz yedek alınmadı. Supabase ücretsiz plan için ayda bir JSON yedeği önerilir.";
    } else {
      const days = Math.floor((Date.now() - new Date(lastBackup).getTime()) / 86400000);
      noteEl.textContent = days === 0
        ? "Son yedek: Bugün alındı ✓"
        : `Son yedek: ${days} gün önce${days >= 30 ? " (yenileme zamanı geldi!)" : ""}`;
    }
  }
}

function getCollageTileClass(count, idx) {
  if (count === 1) return "span-6";
  if (count === 2) return "span-3";
  if (count === 3) return "span-2";
  if (count === 4) return "span-3";
  if (count === 5) return idx < 3 ? "span-2" : "span-3 compact";
  return "span-2";
}

function renderCollageBoard(selectedSlots) {
  const board = el("div", "collage-board");
  const head = el("div", "collage-head");
  const todayLabel = new Date().toLocaleDateString("tr-TR", {
    day: "numeric", month: "long", weekday: "long",
  });
  head.appendChild(el("span", "collage-date", todayLabel));
  const occ = document.getElementById("genOccasion").value;
  const tagText = occ !== "tumu" && OCCASION_MAP[occ]
    ? OCCASION_MAP[occ].label
    : (currentWeather ? `${Math.round(currentWeather.temp)}°C · ${selectedCity.name}` : "Günün Kombini");
  head.appendChild(el("span", "collage-tag", tagText));
  board.appendChild(head);

  const grid = el("div", "collage-grid");
  selectedSlots.forEach((slotKey, idx) => {
    const item = currentOutfit[slotKey];
    const isLocked = lockedSlots[slotKey] === item.id;
    const tile = el("div", `collage-tile ${getCollageTileClass(selectedSlots.length, idx)}${isLocked ? " locked" : ""}`);
    tile.addEventListener("click", () => openEditModal(item));

    tile.appendChild(createMediaNode(item));
    tile.appendChild(el("span", "collage-cat", CAT_MAP[slotKey] ? CAT_MAP[slotKey].short : slotKey));

    const tools = el("div", "collage-tools");
    const lockBtn = el("button", "tile-icon-btn" + (isLocked ? " active" : ""), isLocked ? "●" : "○");
    lockBtn.type = "button";
    lockBtn.title = isLocked ? "Kilidi aç" : "Kilitle";
    lockBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      if (lockedSlots[slotKey] === item.id) delete lockedSlots[slotKey];
      else lockedSlots[slotKey] = item.id;
      renderOutfit();
    });

    const swapBtn = el("button", "tile-icon-btn", "↻");
    swapBtn.type = "button";
    swapBtn.title = "Sadece bunu değiştir";
    swapBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      swapSingleSlot(slotKey);
    });

    tools.appendChild(lockBtn);
    tools.appendChild(swapBtn);
    tile.appendChild(tools);
    grid.appendChild(tile);
  });
  board.appendChild(grid);

  const footer = el("div", "collage-footer");
  const palette = el("div", "palette-strip");
  const uniqueColors = [...new Set(selectedSlots.map((k) => currentOutfit[k].color))];
  for (const cKey of uniqueColors) {
    const meta = COLOR_MAP[cKey];
    if (!meta) continue;
    const dot = el("span", "palette-dot");
    dot.style.background = meta.css;
    dot.title = meta.label;
    palette.appendChild(dot);
  }
  footer.appendChild(palette);
  footer.appendChild(el("span", "muted-note", "● kilit · ↻ değiştir · parçaya dokun düzenle"));
  board.appendChild(footer);
  return board;
}

function renderOutfit() {
  const container = document.getElementById("outfitContainer");
  const actionsCard = document.getElementById("outfitActions");
  const topPngBtn = document.getElementById("exportCollagePngBtn");
  container.innerHTML = "";

  if (!items.length) {
    actionsCard.classList.add("hidden");
    topPngBtn.classList.add("hidden");
    const empty = el("div", "empty-state");
    empty.appendChild(el("h3", "", "Dolabın henüz boş"));
    empty.appendChild(el("p", "", "Başlamak için Ekle sekmesinden tekli veya toplu kuyrukla kıyafetlerini yükle."));
    const goAdd = el("button", "btn btn-primary", "İlk Parçaları Ekle");
    goAdd.type = "button";
    goAdd.addEventListener("click", () => switchTab("ekle"));
    empty.appendChild(goAdd);
    container.appendChild(empty);
    return;
  }

  const selectedSlots = SLOT_ORDER.filter((k) => currentOutfit[k]);
  if (!selectedSlots.length) {
    actionsCard.classList.add("hidden");
    topPngBtn.classList.add("hidden");
    const empty = el("div", "empty-state");
    empty.appendChild(el("h3", "", "Uygun parça bulunamadı"));
    empty.appendChild(el("p", "", "Seçili modda (ör. Elbise) temiz parça olmayabilir. Modu değiştir veya yeni parça ekle."));
    const resetBtn = el("button", "btn btn-secondary", "Üst + Alt moduna geç");
    resetBtn.type = "button";
    resetBtn.addEventListener("click", () => { setOutfitMode("ust_alt"); generateOutfit(); });
    empty.appendChild(resetBtn);
    container.appendChild(empty);
    return;
  }

  topPngBtn.classList.remove("hidden");

  if (outfitViewMode === "collage") {
    container.appendChild(renderCollageBoard(selectedSlots));
  } else {
    const grid = el("div", "outfit-grid");
    for (const slotKey of selectedSlots) {
      const item = currentOutfit[slotKey];
      const isLocked = lockedSlots[slotKey] === item.id;
      const card = el("div", "slot-card" + (isLocked ? " locked" : ""));
      const media = el("div", "slot-media");
      media.appendChild(createMediaNode(item));
      media.appendChild(el("span", "slot-badge", CAT_MAP[slotKey] ? CAT_MAP[slotKey].short : slotKey));
      media.style.cursor = "pointer";
      media.addEventListener("click", () => openEditModal(item));

      const body = el("div", "slot-body");
      body.appendChild(el("div", "slot-name", item.name));

      const meta = el("div", "slot-meta");
      const colorInfo = COLOR_MAP[item.color];
      if (colorInfo) {
        const dot = el("span", "color-dot");
        dot.style.background = colorInfo.css;
        meta.appendChild(dot);
        meta.appendChild(el("span", "", colorInfo.label));
      }
      meta.appendChild(el("span", "", `· ${formatRelativeWear(item.last_worn_at)}`));
      body.appendChild(meta);

      const actions = el("div", "slot-actions");
      const lockBtn = el("button", "mini-action" + (isLocked ? " active" : ""), isLocked ? "Kilitli" : "Kilitle");
      lockBtn.type = "button";
      lockBtn.addEventListener("click", () => {
        if (lockedSlots[slotKey] === item.id) delete lockedSlots[slotKey];
        else lockedSlots[slotKey] = item.id;
        renderOutfit();
      });

      const swapBtn = el("button", "mini-action", "Değiştir");
      swapBtn.type = "button";
      swapBtn.addEventListener("click", () => swapSingleSlot(slotKey));

      actions.appendChild(lockBtn);
      actions.appendChild(swapBtn);
      body.appendChild(actions);
      card.appendChild(media);
      card.appendChild(body);
      grid.appendChild(card);
    }
    container.appendChild(grid);
  }

  actionsCard.classList.remove("hidden");
  document.getElementById("styleNoteBox").textContent =
    currentOutfit.styleNote || "Filtrelerine göre dengeli bir kombin hazırlandı.";
  document.getElementById("unlockAllRow").classList.toggle("hidden", Object.keys(lockedSlots).length === 0);
}

// =========================================================================
// COLLAGE PNG EXPORT (CORS-safe blob loading + iOS Safari share sheet)
// =========================================================================
async function loadCorsSafeImage(url) {
  if (!url) return null;
  const res = await fetch(url, { mode: "cors" });
  if (!res.ok) return null;
  const blob = await res.blob();
  const objUrl = URL.createObjectURL(blob);
  try {
    const img = await loadImageEl(objUrl);
    return { img, objUrl };
  } catch {
    URL.revokeObjectURL(objUrl);
    return null;
  }
}

function getPngGridRects(count, gx, gy, gw, gh, gap) {
  if (count === 1) return [{ x: gx, y: gy, w: gw, h: gh }];
  if (count === 2) {
    const cw = (gw - gap) / 2;
    return [
      { x: gx, y: gy, w: cw, h: gh },
      { x: gx + cw + gap, y: gy, w: cw, h: gh },
    ];
  }
  if (count === 3) {
    const cw = (gw - gap * 2) / 3;
    return [0, 1, 2].map((i) => ({ x: gx + i * (cw + gap), y: gy + gh * 0.08, w: cw, h: gh * 0.84 }));
  }
  if (count === 4) {
    const cw = (gw - gap) / 2;
    const ch = (gh - gap) / 2;
    return [
      { x: gx, y: gy, w: cw, h: ch },
      { x: gx + cw + gap, y: gy, w: cw, h: ch },
      { x: gx, y: gy + ch + gap, w: cw, h: ch },
      { x: gx + cw + gap, y: gy + ch + gap, w: cw, h: ch },
    ];
  }
  if (count === 5) {
    const ch1 = gh * 0.56 - gap / 2;
    const ch2 = gh * 0.44 - gap / 2;
    const cwTop = (gw - gap * 2) / 3;
    const cwBot = (gw - gap) / 2;
    return [
      { x: gx, y: gy, w: cwTop, h: ch1 },
      { x: gx + cwTop + gap, y: gy, w: cwTop, h: ch1 },
      { x: gx + (cwTop + gap) * 2, y: gy, w: cwTop, h: ch1 },
      { x: gx, y: gy + ch1 + gap, w: cwBot, h: ch2 },
      { x: gx + cwBot + gap, y: gy + ch1 + gap, w: cwBot, h: ch2 },
    ];
  }
  const cw = (gw - gap * 2) / 3;
  const ch = (gh - gap) / 2;
  return [0, 1, 2, 3, 4, 5].map((i) => ({
    x: gx + (i % 3) * (cw + gap),
    y: gy + Math.floor(i / 3) * (ch + gap),
    w: cw,
    h: ch,
  }));
}

async function exportCurrentOutfitPng() {
  const selectedSlots = SLOT_ORDER.filter((k) => currentOutfit[k]);
  if (!selectedSlots.length) return;

  const btn1 = document.getElementById("exportCollagePngBtn");
  const btn2 = document.getElementById("exportCollagePngBtn2");
  btn1.disabled = true; btn2.disabled = true;
  showToast("PNG hazırlanıyor…");

  const canvas = document.createElement("canvas");
  const W = 1080, H = 1350;
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext("2d");
  const loadedUrls = [];

  try {
    // Warm editorial backdrop
    const bgGrad = ctx.createLinearGradient(0, 0, W, H);
    bgGrad.addColorStop(0, "#fffdfb");
    bgGrad.addColorStop(0.55, "#fcf3f1");
    bgGrad.addColorStop(1, "#f2f6f4");
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, W, H);

    // Outer subtle frame
    drawRoundedRectPath(ctx, 36, 36, W - 72, H - 72, 38);
    ctx.strokeStyle = "#ead6d2";
    ctx.lineWidth = 3;
    ctx.stroke();

    // Header text
    const todayLabel = new Date().toLocaleDateString("tr-TR", { day: "numeric", month: "long", year: "numeric", weekday: "long" });
    ctx.fillStyle = "#34272a";
    ctx.font = "600 42px Georgia, serif";
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText(todayLabel, 74, 114);

    const occ = document.getElementById("genOccasion").value;
    const badgeText = occ !== "tumu" && OCCASION_MAP[occ]
      ? OCCASION_MAP[occ].label.toUpperCase()
      : (currentWeather ? `${Math.round(currentWeather.temp)}°C · ${selectedCity.name.toUpperCase()}` : "GÜNÜN KOMBİNİ");
    ctx.font = "700 22px -apple-system, sans-serif";
    const bw = ctx.measureText(badgeText).width + 44;
    drawRoundedRectPath(ctx, W - 74 - bw, 88, bw, 52, 26);
    ctx.fillStyle = "#fae9ed";
    ctx.fill();
    ctx.fillStyle = "#b55068";
    ctx.textAlign = "center";
    ctx.fillText(badgeText, W - 74 - bw / 2, 115);

    // Load images safely via CORS fetch -> blob
    const loadedImages = await Promise.all(
      selectedSlots.map(async (k) => {
        const url = getSignedUrl(currentOutfit[k].image_path);
        try {
          const res = await loadCorsSafeImage(url);
          if (res?.objUrl) loadedUrls.push(res.objUrl);
          return res?.img || null;
        } catch {
          return null;
        }
      })
    );

    const rects = getPngGridRects(selectedSlots.length, 74, 182, W - 148, 930, 24);
    selectedSlots.forEach((slotKey, idx) => {
      const item = currentOutfit[slotKey];
      const r = rects[idx];
      const img = loadedImages[idx];

      // Tile card
      ctx.save();
      ctx.shadowColor = "rgba(120, 66, 78, 0.08)";
      ctx.shadowBlur = 20;
      ctx.shadowOffsetY = 8;
      drawRoundedRectPath(ctx, r.x, r.y, r.w, r.h, 28);
      ctx.fillStyle = "#ffffff";
      ctx.fill();
      ctx.restore();

      drawRoundedRectPath(ctx, r.x, r.y, r.w, r.h, 28);
      ctx.strokeStyle = "#f0e1de";
      ctx.lineWidth = 2;
      ctx.stroke();

      if (img) {
        ctx.save();
        drawRoundedRectPath(ctx, r.x + 8, r.y + 8, r.w - 16, r.h - 16, 22);
        ctx.clip();
        const pad = 14;
        const availW = r.w - pad * 2;
        const availH = r.h - pad * 2 - 28;
        const natRatio = img.naturalWidth / img.naturalHeight;
        const boxRatio = availW / availH;
        let dw = availW, dh = availH;
        if (natRatio > boxRatio) dh = availW / natRatio;
        else dw = availH * natRatio;
        const dx = r.x + (r.w - dw) / 2;
        const dy = r.y + pad + (availH - dh) / 2;
        ctx.drawImage(img, dx, dy, dw, dh);
        ctx.restore();
      } else {
        ctx.fillStyle = COLOR_MAP[item.color]?.css || "#f6eeec";
        ctx.beginPath();
        ctx.arc(r.x + r.w / 2, r.y + r.h / 2 - 14, 38, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "#34272a";
        ctx.font = "600 22px -apple-system, sans-serif";
        ctx.textAlign = "center";
        ctx.fillText(item.name.slice(0, 18), r.x + r.w / 2, r.y + r.h / 2 + 52);
      }

      // Category chip at bottom-left
      const catTxt = CAT_MAP[slotKey] ? CAT_MAP[slotKey].short : slotKey;
      ctx.font = "700 20px -apple-system, sans-serif";
      const tw = ctx.measureText(catTxt).width + 30;
      drawRoundedRectPath(ctx, r.x + 18, r.y + r.h - 54, tw, 36, 18);
      ctx.fillStyle = "rgba(252, 246, 244, 0.94)";
      ctx.fill();
      ctx.fillStyle = "#34272a";
      ctx.textAlign = "left";
      ctx.fillText(catTxt, r.x + 33, r.y + r.h - 35);
    });

    // Footer palette strip
    const uniqueColors = [...new Set(selectedSlots.map((k) => currentOutfit[k].color))];
    uniqueColors.forEach((cKey, idx) => {
      const meta = COLOR_MAP[cKey];
      if (!meta) return;
      const cx = 96 + idx * 42;
      const cy = 1178;
      ctx.beginPath();
      ctx.arc(cx, cy, 15, 0, Math.PI * 2);
      ctx.fillStyle = meta.css.startsWith("conic") ? "#b55068" : meta.css;
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = "#ffffff";
      ctx.stroke();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = "rgba(52,39,42,0.22)";
      ctx.stroke();
    });

    // Style note (truncated neatly)
    const note = currentOutfit.styleNote || "Dolabım ile oluşturuldu";
    ctx.fillStyle = "#6c5a5e";
    ctx.font = "500 24px -apple-system, sans-serif";
    ctx.textAlign = "left";
    const clippedNote = note.length > 62 ? note.slice(0, 61) + "…" : note;
    ctx.fillText(clippedNote, 74, 1244);

    // Brand mark bottom right
    ctx.fillStyle = "#b55068";
    ctx.font = "600 38px Georgia, serif";
    ctx.textAlign = "right";
    ctx.fillText("Dolabım", W - 74, 1212);

    const blob = await canvasToBlob(canvas, "image/png");
    if (!blob) throw new Error("PNG oluşturulamadı.");

    if (lastPngPreviewUrl) URL.revokeObjectURL(lastPngPreviewUrl);
    lastPngBlob = blob;
    const filename = `dolabim-kombin-${getLocalDateString()}.png`;
    lastPngFile = typeof File === "function" ? new File([blob], filename, { type: "image/png" }) : null;
    lastPngPreviewUrl = URL.createObjectURL(blob);

    document.getElementById("pngPreviewImg").src = lastPngPreviewUrl;
    const canNativeShare = Boolean(lastPngFile && navigator.canShare && navigator.canShare({ files: [lastPngFile] }));
    document.getElementById("pngShareBtn").classList.toggle("hidden", !canNativeShare);
    document.getElementById("pngModal").classList.remove("hidden");
  } catch (err) {
    showToast("PNG hatası: " + (err.message || err), "error");
  } finally {
    loadedUrls.forEach((u) => URL.revokeObjectURL(u));
    canvas.width = 0; canvas.height = 0;
    btn1.disabled = false; btn2.disabled = false;
  }
}

// =========================================================================
// WARDROBE & HISTORY RENDERING
// =========================================================================
function renderWardrobeFilters() {
  const row = document.getElementById("categoryFilterRow");
  row.innerHTML = "";
  const allBtn = el("button", "chip" + (wardrobeCategoryFilter === "tumu" ? " active" : ""), "Tümü");
  allBtn.type = "button";
  allBtn.addEventListener("click", () => {
    wardrobeCategoryFilter = "tumu";
    renderWardrobeFilters();
    renderWardrobe();
  });
  row.appendChild(allBtn);
  for (const cat of CATEGORIES) {
    const btn = el("button", "chip" + (wardrobeCategoryFilter === cat.key ? " active" : ""), cat.short);
    btn.type = "button";
    btn.addEventListener("click", () => {
      wardrobeCategoryFilter = cat.key;
      renderWardrobeFilters();
      renderWardrobe();
    });
    row.appendChild(btn);
  }
}

function renderWardrobe() {
  const grid = document.getElementById("wardrobeGrid");
  const countEl = document.getElementById("wardrobeCount");
  const query = document.getElementById("searchInput").value.trim().toLowerCase();
  const seasonFilter = document.getElementById("wardrobeSeasonFilter").value;
  const onlyClean = document.getElementById("onlyCleanFilter").checked;

  const filtered = items.filter((item) => {
    if (wardrobeCategoryFilter !== "tumu" && item.category !== wardrobeCategoryFilter) return false;
    if (seasonFilter !== "tumu" && !(item.seasons || []).includes(seasonFilter)) return false;
    if (onlyClean && item.is_clean === false) return false;
    if (query) {
      const colorLabel = COLOR_MAP[item.color] ? COLOR_MAP[item.color].label.toLowerCase() : "";
      const catLabel = CAT_MAP[item.category] ? CAT_MAP[item.category].label.toLowerCase() : "";
      if (!`${item.name.toLowerCase()} ${colorLabel} ${catLabel}`.includes(query)) return false;
    }
    return true;
  });

  countEl.textContent = `${filtered.length} parça gösteriliyor`;
  grid.innerHTML = "";

  if (!filtered.length) {
    const empty = el("div", "empty-state");
    empty.style.gridColumn = "1 / -1";
    empty.appendChild(el("h3", "", items.length ? "Sonuç bulunamadı" : "Gardırop boş"));
    empty.appendChild(el("p", "", items.length ? "Filtreleri temizlemeyi dene." : "Ekle sekmesinden ilk parçayı yükle."));
    grid.appendChild(empty);
    return;
  }

  for (const item of filtered) {
    const card = el("button", "item-card" + (item.is_clean === false ? " dirty" : ""));
    card.type = "button";
    card.addEventListener("click", () => openEditModal(item));

    const media = el("div", "item-media");
    media.appendChild(createMediaNode(item));
    if (item.is_clean === false) media.appendChild(el("span", "pill-overlay laundry", "Yıkamada"));
    if ((item.wear_count || 0) > 0) media.appendChild(el("span", "pill-overlay", `${item.wear_count}×`));

    const info = el("div", "item-info");
    info.appendChild(el("div", "item-name", item.name));

    const sub = el("div", "item-sub");
    const colorInfo = COLOR_MAP[item.color];
    if (colorInfo) {
      const dot = el("span", "color-dot");
      dot.style.background = colorInfo.css;
      sub.appendChild(dot);
      sub.appendChild(el("span", "", colorInfo.label));
    }
    if (WARMTH_MAP[item.warmth]) sub.appendChild(el("span", "", `· ${WARMTH_MAP[item.warmth].label}`));

    info.appendChild(sub);
    card.appendChild(media);
    card.appendChild(info);
    grid.appendChild(card);
  }
}

function renderInsightsPanel(container) {
  const neverWornCount = items.filter((i) => !i.wear_count).length;
  const wornLogsCount = logs.filter((l) => l.is_worn).length;

  const summaryCard = el("div", "card");
  const statsGrid = el("div", "stats-grid");
  [
    [items.length, "Toplam parça"],
    [wornLogsCount, "Giyilen kombin"],
    [neverWornCount, "Hiç giyilmeyen"],
  ].forEach(([val, lbl]) => {
    const box = el("div", "stat-box");
    box.appendChild(el("div", "stat-val", String(val)));
    box.appendChild(el("div", "stat-lbl", lbl));
    statsGrid.appendChild(box);
  });
  summaryCard.appendChild(statsGrid);
  container.appendChild(summaryCard);

  const catCard = el("div", "card stack");
  catCard.appendChild(el("p", "section-label", "Kategori Dağılımı"));
  const maxCount = Math.max(1, ...CATEGORIES.map((c) => items.filter((i) => i.category === c.key).length));
  for (const cat of CATEGORIES) {
    const count = items.filter((i) => i.category === cat.key).length;
    const row = el("div", "cat-bar-row");
    row.appendChild(el("span", "", cat.short));
    const track = el("div", "cat-bar-track");
    const fill = el("div", "cat-bar-fill");
    fill.style.width = `${Math.round((count / maxCount) * 100)}%`;
    track.appendChild(fill);
    row.appendChild(track);
    row.appendChild(el("span", "muted-note", String(count)));
    catCard.appendChild(row);
  }
  container.appendChild(catCard);

  function buildItemList(title, list, metaFn) {
    const card = el("div", "card stack");
    card.appendChild(el("p", "section-label", title));
    if (!list.length) {
      card.appendChild(el("p", "muted-note", "Henüz yeterli veri yok."));
      return card;
    }
    for (const item of list) {
      const row = el("div", "insight-row");
      row.addEventListener("click", () => openEditModal(item));
      const thumb = el("div", "insight-thumb");
      thumb.appendChild(createMediaNode(item));
      const info = el("div", "");
      info.style.minWidth = "0";
      info.appendChild(el("div", "slot-name", item.name));
      info.appendChild(el("div", "muted-note", metaFn(item)));
      row.appendChild(thumb);
      row.appendChild(info);
      card.appendChild(row);
    }
    return card;
  }

  const mostWorn = [...items].filter((i) => (i.wear_count || 0) > 0).sort((a, b) => (b.wear_count || 0) - (a.wear_count || 0)).slice(0, 4);
  container.appendChild(buildItemList("En Çok Giyilenler", mostWorn, (i) => `${i.wear_count} kez · ${formatRelativeWear(i.last_worn_at)}`));
  const forgotten = [...items].filter((i) => i.is_clean !== false).sort((a, b) => daysSinceWear(b.last_worn_at) - daysSinceWear(a.last_worn_at)).slice(0, 4);
  container.appendChild(buildItemList("Dolapta Unutulanlar", forgotten, (i) => `${formatRelativeWear(i.last_worn_at)} · dokun ve kombinle`));
}

function renderHistory() {
  const listEl = document.getElementById("historyList");
  listEl.innerHTML = "";
  if (historySubTab === "stats") { renderInsightsPanel(listEl); return; }

  const filtered = logs.filter((l) => (historySubTab === "worn" ? l.is_worn : l.is_favorite));
  if (!filtered.length) {
    const empty = el("div", "empty-state");
    empty.appendChild(el("h3", "", historySubTab === "worn" ? "Henüz giyim kaydı yok" : "Henüz favori kombin yok"));
    empty.appendChild(el("p", "", historySubTab === "worn"
      ? "Kombin sekmesinde beğendiğin bir öneri için 'Bugün Giydim'e bas."
      : "Tekrar giymek istediğin kombinleri 'Favori' butonuyla sakla."));
    listEl.appendChild(empty);
    return;
  }

  for (const entry of filtered) {
    const card = el("div", "log-card");
    const header = el("div", "log-header");
    const titleBox = el("div");
    const defaultTitle = entry.title || (entry.occasion && OCCASION_MAP[entry.occasion]
      ? `${OCCASION_MAP[entry.occasion].label} kombini`
      : "Günlük kombin");
    titleBox.appendChild(el("div", "log-title", defaultTitle));
    const dateLabel = entry.is_worn
      ? new Date(entry.worn_date + "T12:00:00").toLocaleDateString("tr-TR", { day: "numeric", month: "long", year: "numeric" })
      : "Kayıtlı favori";
    titleBox.appendChild(el("div", "log-date", dateLabel));
    header.appendChild(titleBox);
    if (entry.is_favorite) header.appendChild(el("span", "chip", "★ Favori"));
    card.appendChild(header);

    const thumbs = el("div", "log-thumbs");
    for (const itemId of entry.item_ids || []) {
      const item = getItemById(itemId);
      const wrap = el("div", "log-thumb");
      if (item && getSignedUrl(item.image_path)) {
        const img = el("img", "media-img");
        img.src = getSignedUrl(item.image_path);
        img.alt = item.name;
        wrap.appendChild(img);
        wrap.appendChild(el("span", "", item.name));
      } else {
        wrap.appendChild(el("div", "log-thumb-empty", item ? "Görsel yok" : "Silinmiş"));
        wrap.appendChild(el("span", "", item ? item.name : "—"));
      }
      thumbs.appendChild(wrap);
    }
    card.appendChild(thumbs);

    const btnRow = el("div", "btn-row");
    if (historySubTab === "fav") {
      const wearTodayBtn = el("button", "btn btn-warm btn-sm", "Bugün Giydim");
      wearTodayBtn.type = "button";
      wearTodayBtn.addEventListener("click", () => logOutfitByIds(entry.item_ids, entry.occasion, entry.title));
      btnRow.appendChild(wearTodayBtn);
    } else {
      const favBtn = el("button", "btn btn-secondary btn-sm", entry.is_favorite ? "Favoriden Çıkar" : "Favori Yap");
      favBtn.type = "button";
      favBtn.addEventListener("click", () => toggleLogFavorite(entry));
      btnRow.appendChild(favBtn);
    }

    const delBtn = el("button", "btn btn-danger btn-sm", "Sil");
    delBtn.type = "button";
    delBtn.addEventListener("click", () => deleteLogEntry(entry));
    btnRow.appendChild(delBtn);

    card.appendChild(btnRow);
    listEl.appendChild(card);
  }
}

// =========================================================================
// BULK MULTI-ITEM UPLOAD QUEUE
// =========================================================================
function renderBulkQueueUI() {
  const strip = document.getElementById("bulkQueueStrip");
  const runBtn = document.getElementById("bulkRunBtn");
  const actions = document.getElementById("bulkBulkActions");
  const reviewCard = document.getElementById("bulkReviewCard");

  const q = bulkState.queue;
  strip.classList.toggle("hidden", q.length === 0);
  runBtn.classList.toggle("hidden", q.length === 0);
  actions.classList.toggle("hidden", q.length === 0);

  const pendingCount = q.filter((x) => x.status === "pending" || x.status === "error").length;
  runBtn.disabled = bulkState.isRunning || pendingCount === 0;
  runBtn.textContent = bulkState.isRunning ? "Hazırlanıyor…" : (pendingCount ? `Kuyruğu Hazırla (${pendingCount})` : "Tümü Hazır ✓");

  const readyCount = q.filter((x) => x.status === "ready").length;
  const saveAllBtn = document.getElementById("bulkSaveAllBtn");
  saveAllBtn.disabled = bulkState.isSavingAll || readyCount === 0;
  saveAllBtn.textContent = bulkState.isSavingAll ? "Kaydediliyor…" : `Hazır Olanları Kaydet (${readyCount})`;

  strip.innerHTML = "";
  for (const entry of q) {
    const chip = el("button", `queue-chip ${entry.status}${entry.id === bulkState.activeId ? " active" : ""}`);
    chip.type = "button";
    const img = el("img");
    img.src = entry.processedUrl || entry.originalUrl;
    img.alt = entry.name;
    const statusMap = {
      pending: "Bekliyor",
      processing: "İşleniyor…",
      ready: "Hazır",
      saving: "Kaydediliyor",
      saved: "Kaydedildi ✓",
      error: "Hata",
    };
    chip.appendChild(img);
    chip.appendChild(el("div", "queue-chip-status", statusMap[entry.status] || entry.status));
    chip.addEventListener("click", () => {
      bulkState.activeId = entry.id;
      renderBulkQueueUI();
    });
    strip.appendChild(chip);
  }

  const active = q.find((x) => x.id === bulkState.activeId);
  if (!active || active.status === "saved") {
    reviewCard.classList.add("hidden");
    reviewCard.innerHTML = "";
    return;
  }

  reviewCard.classList.remove("hidden");
  reviewCard.innerHTML = "";

  const head = el("div", "btn-row");
  head.style.justifyContent = "space-between";
  head.style.alignItems = "center";
  head.appendChild(el("p", "section-label", `Kuyruk Düzenleme (${q.indexOf(active) + 1}/${q.length})`));
  const removeBtn = el("button", "tiny-btn", "Kuyruktan Çıkar");
  removeBtn.type = "button";
  removeBtn.addEventListener("click", () => removeBulkItem(active.id));
  head.appendChild(removeBtn);
  reviewCard.appendChild(head);

  const previewBox = el("div", "photo-picker" + (active.bgEnabled ? " checker-bg" : ""));
  previewBox.style.cursor = "default";
  previewBox.style.minHeight = "150px";
  const pImg = el("img", "preview-img");
  pImg.src = active.processedUrl || active.originalUrl;
  pImg.alt = active.name;
  pImg.style.maxHeight = "220px";
  previewBox.appendChild(pImg);
  reviewCard.appendChild(previewBox);

  if (active.statusMsg) {
    reviewCard.appendChild(el("p", "muted-note", active.statusMsg));
  }

  // Per-item BG controls & AI retry
  const toolRow = el("div", "btn-row");
  const bgToggleBtn = el("button", "btn btn-secondary btn-sm", active.bgEnabled ? "Orijinale Dön" : "Arka Planı Sil");
  bgToggleBtn.type = "button";
  bgToggleBtn.style.flex = "1";
  bgToggleBtn.addEventListener("click", async () => {
    bgToggleBtn.disabled = true;
    if (active.bgEnabled) {
      if (active.processedUrl) { URL.revokeObjectURL(active.processedUrl); active.processedUrl = null; }
      active.processedBlob = null;
      active.bgEnabled = false;
      active.statusMsg = "Orijinal fotoğraf kullanılıyor.";
      renderBulkQueueUI();
    } else {
      try {
        const wd = await readWorkingImageData(active.file);
        const res = await processBgRemovalData(wd.imageData, wd.width, wd.height, active.bgTolerance, true, []);
        if (active.processedUrl) URL.revokeObjectURL(active.processedUrl);
        active.processedBlob = res.blob;
        active.processedUrl = URL.createObjectURL(res.blob);
        active.bgEnabled = true;
        active.statusMsg = `Arka plan silindi (%${res.removedPct}).`;
      } catch (err) {
        showToast("Arka plan silinemedi: " + (err.message || err), "error");
      }
      renderBulkQueueUI();
    }
  });
  const aiRetryBtn = el("button", "btn btn-warm btn-sm", "AI Etiketle");
  aiRetryBtn.type = "button";
  aiRetryBtn.style.flex = "1";
  aiRetryBtn.addEventListener("click", async () => {
    aiRetryBtn.disabled = true;
    aiRetryBtn.textContent = "Analiz ediliyor…";
    try {
      const prepared = await prepareImageForAI(active.processedBlob || active.file);
      const result = await invokeDolabimAI({ mode: "tag", ...prepared });
      if (result.item) {
        active.name = result.item.name;
        active.category = result.item.category;
        active.color = result.item.color;
        active.warmth = result.item.warmth;
        active.seasons = [...result.item.seasons];
        active.occasions = [...result.item.occasions];
        active.status = "ready";
        active.statusMsg = "AI etiketleri doldurdu.";
        showToast("AI etiketledi!", "success");
      }
    } catch (err) {
      showToast("AI hatası: " + (err.message || err), "error");
    }
    renderBulkQueueUI();
  });
  toolRow.appendChild(bgToggleBtn);
  toolRow.appendChild(aiRetryBtn);
  reviewCard.appendChild(toolRow);

  // Name input
  const nameWrap = el("div", "");
  nameWrap.appendChild(el("label", "field-label", "Parça adı"));
  const nameInput = el("input", "");
  nameInput.type = "text";
  nameInput.maxLength = 80;
  nameInput.value = active.name;
  nameInput.addEventListener("input", () => { active.name = nameInput.value; });
  nameWrap.appendChild(nameInput);
  reviewCard.appendChild(nameWrap);

  // Category
  const catWrap = el("div", "");
  catWrap.appendChild(el("p", "section-label", "Kategori"));
  const catBox = el("div", "chip-row");
  renderSingleChips(catBox, CATEGORIES.map((c) => ({ key: c.key, label: c.short })), active.category, (key) => {
    active.category = key; renderBulkQueueUI();
  });
  catWrap.appendChild(catBox);
  reviewCard.appendChild(catWrap);

  // Color
  const colWrap = el("div", "");
  colWrap.appendChild(el("p", "section-label", "Renk"));
  const colBox = el("div", "swatch-grid");
  renderColorSwatches(colBox, active.color, (key) => {
    active.color = key; renderBulkQueueUI();
  });
  colWrap.appendChild(colBox);
  reviewCard.appendChild(colWrap);

  // Warmth
  const wWrap = el("div", "");
  wWrap.appendChild(el("p", "section-label", "Kalınlık"));
  const wBox = el("div", "chip-row");
  renderSingleChips(wBox, WARMTH_LEVELS, active.warmth, (key) => {
    active.warmth = key; renderBulkQueueUI();
  });
  wWrap.appendChild(wBox);
  reviewCard.appendChild(wWrap);

  // Seasons
  const sWrap = el("div", "");
  sWrap.appendChild(el("p", "section-label", "Mevsim"));
  const sBox = el("div", "chip-row");
  renderMultiChips(sBox, SEASONS, active.seasons, (key) => {
    toggleArrayValue(active.seasons, key, true); renderBulkQueueUI();
  });
  sWrap.appendChild(sBox);
  reviewCard.appendChild(sWrap);

  // Occasions
  const oWrap = el("div", "");
  oWrap.appendChild(el("p", "section-label", "Ortam"));
  const oBox = el("div", "chip-row");
  renderMultiChips(oBox, OCCASIONS, active.occasions, (key) => {
    toggleArrayValue(active.occasions, key, true); renderBulkQueueUI();
  });
  oWrap.appendChild(oBox);
  reviewCard.appendChild(oWrap);

  const saveBtn = el("button", "btn btn-primary", "Dolaba Kaydet ve Sıradakine Geç");
  saveBtn.type = "button";
  saveBtn.style.width = "100%";
  saveBtn.addEventListener("click", async () => {
    saveBtn.disabled = true;
    saveBtn.textContent = "Kaydediliyor…";
    const ok = await saveBulkQueueItem(active);
    if (ok) {
      await loadAllData(false);
      const nextUn = bulkState.queue.find((x) => x.status !== "saved");
      bulkState.activeId = nextUn ? nextUn.id : null;
      renderBulkQueueUI();
      if (!nextUn) {
        showToast("Tüm kuyruk dolabına kaydedildi!", "success");
      }
    } else {
      saveBtn.disabled = false;
      saveBtn.textContent = "Dolaba Kaydet ve Sıradakine Geç";
    }
  });
  reviewCard.appendChild(saveBtn);
}

function removeBulkItem(id) {
  const idx = bulkState.queue.findIndex((x) => x.id === id);
  if (idx < 0) return;
  const entry = bulkState.queue[idx];
  if (entry.originalUrl) URL.revokeObjectURL(entry.originalUrl);
  if (entry.processedUrl) URL.revokeObjectURL(entry.processedUrl);
  bulkState.queue.splice(idx, 1);
  if (bulkState.activeId === id) {
    bulkState.activeId = bulkState.queue.find((x) => x.status !== "saved")?.id || bulkState.queue[0]?.id || null;
  }
  renderBulkQueueUI();
}

async function saveBulkQueueItem(entry) {
  const name = String(entry.name || "").trim() || "Yeni parça";
  entry.status = "saving";
  try {
    const uploaded = await uploadCompressedPhoto(entry.processedBlob || entry.file);
    const { error } = await sb.from(ITEMS_TABLE).insert({
      user_id: currentUser.id,
      name,
      category: entry.category,
      color: entry.color,
      seasons: [...entry.seasons],
      occasions: [...entry.occasions],
      warmth: entry.warmth,
      image_path: uploaded.filePath,
      is_clean: true,
    });
    if (error) {
      await sb.storage.from(BUCKET_NAME).remove([uploaded.filePath]);
      throw error;
    }
    entry.status = "saved";
    entry.statusMsg = "Kaydedildi ✓";
    entry.processedBlob = null; // Free memory immediately on iPhone
    return true;
  } catch (err) {
    entry.status = "error";
    entry.statusMsg = "Kayıt hatası: " + (err.message || err);
    showToast(entry.statusMsg, "error");
    return false;
  }
}

async function runBulkQueuePrep() {
  if (bulkState.isRunning) return;
  const targets = bulkState.queue.filter((x) => x.status === "pending" || x.status === "error");
  if (!targets.length) return;

  const autoBg = document.getElementById("bulkAutoBgToggle").checked;
  const autoAi = document.getElementById("bulkAutoAiToggle").checked;
  const progWrap = document.getElementById("bulkProgressWrap");
  const progText = document.getElementById("bulkProgressText");
  const progPct = document.getElementById("bulkProgressPct");
  const progFill = document.getElementById("bulkProgressFill");

  bulkState.isRunning = true;
  progWrap.classList.remove("hidden");
  renderBulkQueueUI();

  for (let i = 0; i < targets.length; i++) {
    const entry = targets[i];
    entry.status = "processing";
    entry.statusMsg = "İşleniyor…";
    const pct = Math.round((i / targets.length) * 100);
    progText.textContent = `${i + 1}/${targets.length}: ${entry.name}`;
    progPct.textContent = `${pct}%`;
    progFill.style.width = `${pct}%`;
    renderBulkQueueUI();

    try {
      if (autoBg) {
        const wd = await readWorkingImageData(entry.file);
        const res = await processBgRemovalData(wd.imageData, wd.width, wd.height, entry.bgTolerance, true, []);
        if (entry.processedUrl) URL.revokeObjectURL(entry.processedUrl);
        entry.processedBlob = res.blob;
        entry.processedUrl = URL.createObjectURL(res.blob);
        entry.bgEnabled = true;
      }

      if (autoAi) {
        const prepared = await prepareImageForAI(entry.processedBlob || entry.file);
        const result = await invokeDolabimAI({ mode: "tag", ...prepared });
        if (result.item) {
          entry.name = result.item.name;
          entry.category = result.item.category;
          entry.color = result.item.color;
          entry.warmth = result.item.warmth;
          entry.seasons = [...result.item.seasons];
          entry.occasions = [...result.item.occasions];
        }
        if (i < targets.length - 1) await sleep(900); // Gentle pacing for free-tier Gemini RPM
      }

      entry.status = "ready";
      entry.statusMsg = autoAi ? "AI etiketledi · kontrol edip kaydet." : "Hazır · bilgileri kontrol edip kaydet.";
    } catch (err) {
      entry.status = "ready"; // Still allow manual save even if AI rate-limited
      entry.statusMsg = "AI/hazırlık atlandı (" + (err.message || err) + ") — elle düzenleyip kaydedebilirsin.";
    }

    if (!bulkState.activeId) bulkState.activeId = entry.id;
    renderBulkQueueUI();
  }

  progText.textContent = "Kuyruk hazır!";
  progPct.textContent = "100%";
  progFill.style.width = "100%";
  bulkState.isRunning = false;
  const firstReady = bulkState.queue.find((x) => x.status === "ready");
  if (firstReady) bulkState.activeId = firstReady.id;
  renderBulkQueueUI();
  showToast("Kuyruk hazır! Kontrol edip kaydedebilirsin.", "success");
}

// =========================================================================
// WEEKLY PLANNER (7 Days with Live Open-Meteo Forecast)
// =========================================================================
async function generateWeeklyPlan() {
  if (!items.length) {
    showToast("Önce dolabına birkaç parça ekle.", "error");
    return;
  }
  const btn = document.getElementById("generateWeeklyBtn");
  btn.disabled = true;
  btn.textContent = "Planlanıyor…";

  try {
    const dayCount = Number(document.getElementById("weekDaysSelect").value) || 7;
    const startDate = document.getElementById("weekStartInput").value || getLocalDateString();
    const occMode = document.getElementById("weekOccasionSelect").value;

    let forecastMap = {};
    try {
      const fc = await fetchDailyForecast(selectedCity, 14);
      fc.forEach((f) => { forecastMap[f.date] = f; });
    } catch {
      // Graceful offline fallback
    }

    const cleanPool = items.filter((i) => i.is_clean !== false);
    const pool = cleanPool.length >= 3 ? cleanPool : items;
    const repeatPenalties = {};
    const days = [];

    for (let i = 0; i < dayCount; i++) {
      const dateStr = addDays(startDate, i);
      const fc = forecastMap[dateStr] || null;
      const avgTemp = fc ? (fc.min + fc.max) * 0.5 : (currentWeather ? currentWeather.apparent : 14);
      const weatherInfo = tempToBucketAndSeason(avgTemp, dateStr);
      const dow = new Date(dateStr + "T12:00:00").getDay();
      const occ = occMode === "karisik" ? (dow === 0 || dow === 6 ? "gunluk" : "ofis") : occMode;

      const ctx = {
        season: weatherInfo.season,
        occasion: occ,
        temp: weatherInfo.temp,
        includeOuter: weatherInfo.includeOuter || (fc && fc.precipProb >= 45),
        includeAcc: true,
      };

      const outfit = computeOutfitFromPool(pool, ctx, {
        mode: "oto",
        repeatPenalties,
        dislikedSets: getDislikedSets(styleFeedback),
        likedSets: getDerivedLikedSets(logs, getItemById),
        itemLookup: getItemById,
      });
      const itemIds = {};
      SLOT_ORDER.forEach((k) => {
        if (outfit[k]) {
          itemIds[k] = outfit[k].id;
          // Penalize repeating tops/dresses strongly; bottoms/shoes lightly
          const pen = (k === "ust" || k === "elbise") ? 18 : (k === "alt" ? 5 : 2);
          repeatPenalties[outfit[k].id] = (repeatPenalties[outfit[k].id] || 0) + pen;
        }
      });

      days.push({
        date: dateStr,
        occasion: occ,
        forecast: fc,
        itemIds,
        styleNote: outfit.styleNote,
      });
    }

    weeklyPlan = { city: selectedCity.name, createdAt: new Date().toISOString(), days };
    writePref(STORAGE_KEYS.weeklyPlan, weeklyPlan);
    renderWeeklyPlan();
    showToast(`${dayCount} günlük plan hazır!`, "success");
  } finally {
    btn.disabled = false;
    btn.textContent = "Haftalık Planı Oluştur";
  }
}

function regenerateSingleWeeklyDay(idx) {
  if (!weeklyPlan || !weeklyPlan.days[idx]) return;
  const day = weeklyPlan.days[idx];
  const avgTemp = day.forecast ? (day.forecast.min + day.forecast.max) * 0.5 : 14;
  const weatherInfo = tempToBucketAndSeason(avgTemp, day.date);
  const ctx = {
    season: weatherInfo.season,
    occasion: day.occasion || "gunluk",
    temp: weatherInfo.temp,
    includeOuter: weatherInfo.includeOuter,
    includeAcc: true,
  };
  const repeatPenalties = {};
  weeklyPlan.days.forEach((d, j) => {
    if (j === idx) return;
    Object.entries(d.itemIds || {}).forEach(([k, id]) => {
      repeatPenalties[id] = (repeatPenalties[id] || 0) + (k === "ust" || k === "elbise" ? 14 : 3);
    });
  });
  const cleanPool = items.filter((i) => i.is_clean !== false);
  const outfit = computeOutfitFromPool(cleanPool.length >= 3 ? cleanPool : items, ctx, {
    mode: "oto",
    repeatPenalties,
    dislikedSets: getDislikedSets(styleFeedback),
    likedSets: getDerivedLikedSets(logs, getItemById),
    itemLookup: getItemById,
  });
  const nextIds = {};
  SLOT_ORDER.forEach((k) => { if (outfit[k]) nextIds[k] = outfit[k].id; });
  day.itemIds = nextIds;
  day.styleNote = outfit.styleNote;
  writePref(STORAGE_KEYS.weeklyPlan, weeklyPlan);
  renderWeeklyPlan();
}

function renderWeeklyPlan() {
  const container = document.getElementById("weeklyPlanList");
  const clearBtn = document.getElementById("clearWeeklyBtn");
  container.innerHTML = "";

  if (!weeklyPlan || !weeklyPlan.days?.length) {
    clearBtn.classList.add("hidden");
    const empty = el("div", "empty-state");
    empty.appendChild(el("h3", "", "Henüz haftalık plan yok"));
    empty.appendChild(el("p", "", "Hava tahminine göre gün gün tekrar etmeyen kombin planı oluşturabilirsin."));
    container.appendChild(empty);
    return;
  }

  clearBtn.classList.remove("hidden");
  weeklyPlan.days.forEach((day, idx) => {
    const card = el("div", "day-card");
    const head = el("div", "day-head");
    const dateObj = new Date(day.date + "T12:00:00");
    const label = dateObj.toLocaleDateString("tr-TR", { weekday: "long", day: "numeric", month: "long" });
    const titleWrap = el("div", "");
    titleWrap.appendChild(el("div", "day-title", label));
    titleWrap.appendChild(el("div", "muted-note", OCCASION_MAP[day.occasion]?.label || "Günlük"));
    head.appendChild(titleWrap);

    if (day.forecast) {
      const desc = describeWmoCode(day.forecast.code);
      head.appendChild(el("span", "weather-pill", `${desc.icon} ${Math.round(day.forecast.min)}°/${Math.round(day.forecast.max)}°`));
    }
    card.appendChild(head);

    const thumbs = el("div", "log-thumbs");
    const orderedIds = [];
    for (const k of SLOT_ORDER) {
      const id = day.itemIds?.[k];
      if (!id) continue;
      orderedIds.push(id);
      const item = getItemById(id);
      const wrap = el("div", "log-thumb");
      if (item && getSignedUrl(item.image_path)) {
        const img = el("img", "media-img");
        img.src = getSignedUrl(item.image_path);
        img.alt = item.name;
        wrap.appendChild(img);
        wrap.appendChild(el("span", "", item.name));
      } else {
        wrap.appendChild(el("div", "log-thumb-empty", item ? "Görsel yok" : "Silinmiş"));
        wrap.appendChild(el("span", "", item ? item.name : "—"));
      }
      thumbs.appendChild(wrap);
    }
    card.appendChild(thumbs);

    if (day.styleNote) {
      card.appendChild(el("div", "muted-note", day.styleNote));
    }

    const btnRow = el("div", "btn-row");
    const loadBtn = el("button", "btn btn-secondary btn-sm", "Kombin'de Aç");
    loadBtn.type = "button";
    loadBtn.addEventListener("click", () => {
      lockedSlots = {};
      currentOutfit = { elbise: null, ust: null, alt: null, dis_giyim: null, ayakkabi: null, canta_aksesuar: null, styleNote: day.styleNote || "" };
      for (const k of SLOT_ORDER) {
        if (day.itemIds?.[k]) currentOutfit[k] = getItemById(day.itemIds[k]);
      }
      switchTab("kombin");
      renderOutfit();
    });

    const rerollBtn = el("button", "btn btn-outline btn-sm", "↻ Yenile");
    rerollBtn.type = "button";
    rerollBtn.addEventListener("click", () => regenerateSingleWeeklyDay(idx));

    const wearBtn = el("button", "btn btn-warm btn-sm", "Giydim");
    wearBtn.type = "button";
    wearBtn.addEventListener("click", () => logOutfitByIds(orderedIds, day.occasion, `${label} planı`));

    btnRow.appendChild(loadBtn);
    btnRow.appendChild(rerollBtn);
    btnRow.appendChild(wearBtn);
    card.appendChild(btnRow);
    container.appendChild(card);
  });
}

// =========================================================================
// TRAVEL / CAPSULE PACKING PLANNER
// =========================================================================
function renderTripCityPresets() {
  const box = document.getElementById("tripCityPresets");
  box.innerHTML = "";
  for (const c of TRIP_PRESET_CITIES) {
    const btn = el("button", "chip" + (c.name === tripCity.name ? " active" : ""), c.admin && c.admin !== "Türkiye" && c.admin !== "İtalya" ? c.admin : c.name);
    btn.type = "button";
    btn.addEventListener("click", () => {
      tripCity = c;
      document.getElementById("tripCityDisplay").textContent = c.name;
      renderTripCityPresets();
    });
    box.appendChild(btn);
  }
}

async function generateTripPlan() {
  if (!items.length) {
    showToast("Önce dolabına birkaç parça ekle.", "error");
    return;
  }
  const btn = document.getElementById("generateTripBtn");
  btn.disabled = true;
  btn.textContent = "Bavul hazırlanıyor…";

  try {
    const days = tripDays;
    const vibe = document.getElementById("tripVibeSelect").value;
    let avgMin = 10, avgMax = 18, maxPrecip = 20, rainy = false;
    let forecastSlice = [];

    try {
      const fc = await fetchDailyForecast(tripCity, Math.min(16, Math.max(days, 3)));
      forecastSlice = fc.slice(0, days);
      avgMin = forecastSlice.reduce((s, d) => s + d.min, 0) / forecastSlice.length;
      avgMax = forecastSlice.reduce((s, d) => s + d.max, 0) / forecastSlice.length;
      maxPrecip = Math.max(...forecastSlice.map((d) => d.precipProb));
      rainy = maxPrecip >= 40;
    } catch {
      // Offline fallback
    }

    const avgTemp = (avgMin + avgMax) * 0.5;
    const wInfo = tempToBucketAndSeason(avgTemp);
    const ctx = {
      season: wInfo.season,
      occasion: vibe === "karma" ? "tumu" : vibe,
      temp: wInfo.temp,
      includeOuter: wInfo.includeOuter || rainy,
      includeAcc: true,
    };

    const cleanPool = items.filter((i) => i.is_clean !== false);
    const source = cleanPool.length >= 4 ? cleanPool : items;
    const dislikedSets = getDislikedSets(styleFeedback);
    const likedSets = getDerivedLikedSets(logs, getItemById);

    function pickTopN(category, count, extraScoreFn = () => 0) {
      if (count <= 0) return [];
      const pool = source.filter((i) => i.category === category);
      const scored = pool.map((item) => ({
        item,
        score: itemContextScore(item, ctx, category === "dis_giyim") + extraScoreFn(item) + Math.random() * 0.8,
      }));
      scored.sort((a, b) => b.score - a.score);
      return scored.slice(0, count).map((x) => x.item);
    }

    const bottomCount = Math.min(3, Math.max(1, Math.ceil(days / 2.5)));
    const bottoms = pickTopN("alt", bottomCount, (i) => (COLOR_MAP[i.color]?.neutral ? 6 : 0));

    const wantDress = (vibe === "ozel" || vibe === "karma") && source.some((i) => i.category === "elbise");
    const dressCount = wantDress ? Math.min(2, Math.max(1, Math.floor(days / 3))) : 0;
    const dresses = pickTopN("elbise", dressCount);

    const topCount = Math.max(2, Math.min(7, days - (dressCount > 0 ? 1 : 0)));
    const tops = pickTopN("ust", topCount, (t) => {
      let s = 0;
      for (const b of bottoms) {
        s += colorHarmonyScore(t.color, b.color) + pairFeedbackBonus(t, b, dislikedSets, likedSets);
      }
      return bottoms.length ? s / bottoms.length : 0;
    });

    const outerCount = (wInfo.temp === "sicak" && !rainy) ? 0 : (days >= 5 && wInfo.temp === "soguk" ? 2 : 1);
    const outers = pickTopN("dis_giyim", outerCount, (o) => (COLOR_MAP[o.color]?.neutral ? 5 : 0));

    const shoeCount = days >= 4 ? 2 : 1;
    const shoes = pickTopN("ayakkabi", shoeCount, (sh) => {
      let s = COLOR_MAP[sh.color]?.neutral ? 5 : 0;
      if (rainy && /bot|çizme|deri/i.test(sh.name)) s += 6;
      return s;
    });

    const accCount = days >= 4 ? 2 : 1;
    const accs = pickTopN("canta_aksesuar", accCount, (a) => (COLOR_MAP[a.color]?.neutral ? 4 : 0));

    const packedItems = [...bottoms, ...tops, ...dresses, ...outers, ...shoes, ...accs];
    const packedIds = packedItems.map((i) => i.id);

    // Generate day-by-day looks strictly from packed capsule
    const tripOutfits = [];
    const rep = {};
    for (let d = 0; d < days; d++) {
      const outfit = computeOutfitFromPool(packedItems, ctx, {
        mode: "oto",
        repeatPenalties: rep,
        dislikedSets: getDislikedSets(styleFeedback),
        likedSets: getDerivedLikedSets(logs, getItemById),
        itemLookup: getItemById,
      });
      const ids = {};
      SLOT_ORDER.forEach((k) => {
        if (outfit[k]) {
          ids[k] = outfit[k].id;
          rep[outfit[k].id] = (rep[outfit[k].id] || 0) + ((k === "ust" || k === "elbise") ? 20 : 3);
        }
      });
      tripOutfits.push({ day: d + 1, itemIds: ids, note: outfit.styleNote });
    }

    // Smart practical extras checklist
    const extras = [
      { label: `İç çamaşırı & çorap (${days + 1} takım)`, checked: false },
      { label: "Pijama / ev kıyafeti", checked: false },
      { label: "Diş fırçası & kişisel bakım seti", checked: false },
      { label: "Telefon şarj aleti & powerbank", checked: false },
      { label: "Kimlik / cüzdan / ilaçlar", checked: false },
    ];
    if (rainy) extras.push({ label: "Şemsiye veya yağmurluk (yağış ihtimali yüksek!)", checked: false });
    if (avgMin <= 5) extras.push({ label: "Atkı, bere & eldiven", checked: false });
    if (avgMax >= 22) extras.push({ label: "Güneş gözlüğü & güneş kremi", checked: false });

    tripPlan = {
      city: tripCity,
      days,
      vibe,
      weatherSummary: { avgMin: Math.round(avgMin), avgMax: Math.round(avgMax), maxPrecip, rainy },
      packedItemIds: packedIds,
      checkedItemIds: [],
      extras,
      outfits: tripOutfits,
      createdAt: new Date().toISOString(),
    };
    writePref(STORAGE_KEYS.tripPlan, tripPlan);
    renderTripPlan();
    showToast(`${tripCity.name} için ${packedIds.length} parçalık kapsül bavul hazır!`, "success");
  } finally {
    btn.disabled = false;
    btn.textContent = "Kapsül Bavul Hazırla";
  }
}

function renderTripPlan() {
  const area = document.getElementById("tripSummaryArea");
  const copyBtn = document.getElementById("copyTripBtn");
  area.innerHTML = "";
  if (!tripPlan) {
    copyBtn.classList.add("hidden");
    const empty = el("div", "empty-state");
    empty.appendChild(el("h3", "", "Kapsül bavul planın yok"));
    empty.appendChild(el("p", "", "Gideceğin şehri ve gün sayısını seç; az parçayla her güne uyumlu bavul hazırlayayım."));
    area.appendChild(empty);
    return;
  }

  copyBtn.classList.remove("hidden");
  const w = tripPlan.weatherSummary;
  const totalCheckable = tripPlan.packedItemIds.length + tripPlan.extras.length;
  const doneCount = tripPlan.checkedItemIds.length + tripPlan.extras.filter((e) => e.checked).length;
  const pct = totalCheckable ? Math.round((doneCount / totalCheckable) * 100) : 0;

  // Summary card
  const sumCard = el("div", "weather-card");
  sumCard.appendChild(el("div", "weather-title", `${tripPlan.city.name} · ${tripPlan.days} Günlük Kapsül Bavul`));
  sumCard.appendChild(el("div", "weather-sub", `Beklenen hava: ${w.avgMin}° / ${w.avgMax}°C${w.rainy ? ` · Yağış ihtimali %${w.maxPrecip}` : ""}`));
  const pText = el("div", "muted-note", `${doneCount}/${totalCheckable} hazır (%${pct})`);
  sumCard.appendChild(pText);
  const track = el("div", "progress-track");
  const fill = el("div", "progress-fill");
  fill.style.width = `${pct}%`;
  track.appendChild(fill);
  sumCard.appendChild(track);
  area.appendChild(sumCard);

  // Packing list grouped by category
  const packCard = el("div", "card stack");
  packCard.appendChild(el("p", "section-label", `Kıyafetler (${tripPlan.packedItemIds.length} parça)`));
  for (const cat of CATEGORIES) {
    const catItems = tripPlan.packedItemIds.map(getItemById).filter((i) => i && i.category === cat.key);
    if (!catItems.length) continue;
    packCard.appendChild(el("div", "muted-note", `${cat.label} (${catItems.length})`));
    for (const item of catItems) {
      const isChecked = tripPlan.checkedItemIds.includes(item.id);
      const row = el("label", "checklist-item" + (isChecked ? " checked" : ""));
      const cb = el("input", "");
      cb.type = "checkbox";
      cb.checked = isChecked;
      cb.addEventListener("change", () => {
        if (cb.checked) {
          if (!tripPlan.checkedItemIds.includes(item.id)) tripPlan.checkedItemIds.push(item.id);
        } else {
          tripPlan.checkedItemIds = tripPlan.checkedItemIds.filter((id) => id !== item.id);
        }
        writePref(STORAGE_KEYS.tripPlan, tripPlan);
        renderTripPlan();
      });
      row.appendChild(cb);
      const th = el("div", "cl-thumb");
      th.appendChild(createMediaNode(item));
      row.appendChild(th);
      const info = el("div", "cl-info");
      info.appendChild(el("div", "cl-name", item.name));
      info.appendChild(el("div", "muted-note", COLOR_MAP[item.color]?.label || item.color));
      row.appendChild(info);
      packCard.appendChild(row);
    }
  }
  area.appendChild(packCard);

  // Extras checklist
  const extCard = el("div", "card stack");
  extCard.appendChild(el("p", "section-label", "Temel İhtiyaçlar"));
  tripPlan.extras.forEach((extra, idx) => {
    const row = el("label", "checklist-item" + (extra.checked ? " checked" : ""));
    const cb = el("input", "");
    cb.type = "checkbox";
    cb.checked = extra.checked;
    cb.addEventListener("change", () => {
      tripPlan.extras[idx].checked = cb.checked;
      writePref(STORAGE_KEYS.tripPlan, tripPlan);
      renderTripPlan();
    });
    row.appendChild(cb);
    row.appendChild(el("span", "cl-name", extra.label));
    extCard.appendChild(row);
  });
  area.appendChild(extCard);

  // Auto daily outfits from packed capsule
  if (tripPlan.outfits?.length) {
    const looksCard = el("div", "card stack");
    looksCard.appendChild(el("p", "section-label", "Bavuldan Günlük Kombinler"));
    for (const look of tripPlan.outfits) {
      const box = el("div", "stack");
      box.style.gap = "5px";
      box.appendChild(el("div", "slot-name", `${look.day}. Gün`));
      const thumbs = el("div", "log-thumbs");
      for (const k of SLOT_ORDER) {
        const id = look.itemIds?.[k];
        if (!id) continue;
        const item = getItemById(id);
        const wrap = el("div", "log-thumb");
        if (item && getSignedUrl(item.image_path)) {
          const img = el("img", "media-img");
          img.src = getSignedUrl(item.image_path);
          img.alt = item.name;
          wrap.appendChild(img);
          wrap.appendChild(el("span", "", item.name));
        } else {
          wrap.appendChild(el("div", "log-thumb-empty", item ? "Görsel yok" : "Silinmiş"));
          wrap.appendChild(el("span", "", item ? item.name : "—"));
        }
        thumbs.appendChild(wrap);
      }
      box.appendChild(thumbs);
      looksCard.appendChild(box);
    }
    area.appendChild(looksCard);
  }
}

async function copyTripChecklist() {
  if (!tripPlan) return;
  const lines = [
    `🧳 ${tripPlan.city.name} Bavul Listesi (${tripPlan.days} gün · ${tripPlan.weatherSummary.avgMin}°/${tripPlan.weatherSummary.avgMax}°C)`,
    "",
  ];
  for (const cat of CATEGORIES) {
    const catItems = tripPlan.packedItemIds.map(getItemById).filter((i) => i && i.category === cat.key);
    if (!catItems.length) continue;
    lines.push(`— ${cat.label} —`);
    catItems.forEach((item) => {
      const mark = tripPlan.checkedItemIds.includes(item.id) ? "[x]" : "[ ]";
      lines.push(`${mark} ${item.name} (${COLOR_MAP[item.color]?.label || item.color})`);
    });
    lines.push("");
  }
  lines.push("— Temel İhtiyaçlar —");
  tripPlan.extras.forEach((ex) => {
    lines.push(`${ex.checked ? "[x]" : "[ ]"} ${ex.label}`);
  });
  const text = lines.join("\n");
  try {
    await navigator.clipboard.writeText(text);
    showToast("Liste panoya kopyalandı!", "success");
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand("copy");
    ta.remove();
    showToast("Liste kopyalandı!", "success");
  }
}

// =========================================================================
// JSON BACKUP IMPORT (Sanitized Chunked Upsert)
// =========================================================================
function sanitizeWardrobeRow(raw) {
  if (!raw || typeof raw !== "object" || !raw.id || !raw.name) return null;
  const validCats = new Set(CATEGORIES.map((c) => c.key));
  const validCols = new Set(COLORS.map((c) => c.key));
  return {
    id: String(raw.id),
    user_id: currentUser.id,
    name: String(raw.name).slice(0, 80),
    category: validCats.has(raw.category) ? raw.category : "ust",
    color: validCols.has(raw.color) ? raw.color : "beyaz",
    seasons: Array.isArray(raw.seasons) && raw.seasons.length ? raw.seasons : ["ilkbahar", "yaz", "sonbahar", "kis"],
    occasions: Array.isArray(raw.occasions) && raw.occasions.length ? raw.occasions : ["gunluk"],
    warmth: [1, 2, 3].includes(Number(raw.warmth)) ? Number(raw.warmth) : 2,
    image_path: raw.image_path ? String(raw.image_path) : "",
    is_clean: raw.is_clean !== false,
    wear_count: Number(raw.wear_count || 0),
    last_worn_at: raw.last_worn_at || null,
    created_at: raw.created_at || new Date().toISOString(),
  };
}

function sanitizeLogRow(raw) {
  if (!raw || typeof raw !== "object" || !raw.id) return null;
  return {
    id: String(raw.id),
    user_id: currentUser.id,
    title: raw.title ? String(raw.title).slice(0, 80) : null,
    item_ids: Array.isArray(raw.item_ids) ? raw.item_ids.map(String) : [],
    occasion: raw.occasion ? String(raw.occasion) : null,
    worn_date: /^\d{4}-\d{2}-\d{2}$/.test(String(raw.worn_date || "")) ? String(raw.worn_date) : getLocalDateString(),
    is_worn: Boolean(raw.is_worn),
    is_favorite: Boolean(raw.is_favorite),
    created_at: raw.created_at || new Date().toISOString(),
  };
}

async function performJsonImport(ignoreDuplicates = false) {
  if (!pendingImportData || !currentUser || !sb) return;
  const b1 = document.getElementById("confirmImportMergeBtn");
  const b2 = document.getElementById("confirmImportNewBtn");
  b1.disabled = true; b2.disabled = true;

  try {
    const cleanItems = (pendingImportData.wardrobe_items || []).map(sanitizeWardrobeRow).filter(Boolean);
    const cleanLogs = (pendingImportData.outfit_logs || []).map(sanitizeLogRow).filter(Boolean);

    for (let i = 0; i < cleanItems.length; i += 50) {
      const chunk = cleanItems.slice(i, i + 50);
      const { error } = await sb.from(ITEMS_TABLE).upsert(chunk, { onConflict: "id", ignoreDuplicates });
      if (error) throw error;
    }
    for (let i = 0; i < cleanLogs.length; i += 50) {
      const chunk = cleanLogs.slice(i, i + 50);
      const { error } = await sb.from(LOGS_TABLE).upsert(chunk, { onConflict: "id", ignoreDuplicates });
      if (error) throw error;
    }

    if (pendingImportData.style_feedback && typeof pendingImportData.style_feedback === "object") {
      const sf = pendingImportData.style_feedback;
      if (Array.isArray(sf.dislikedItemPairs) || Array.isArray(sf.dislikedColorPairs)) {
        styleFeedback = {
          dislikedItemPairs: Array.isArray(sf.dislikedItemPairs) ? sf.dislikedItemPairs : styleFeedback.dislikedItemPairs,
          dislikedColorPairs: Array.isArray(sf.dislikedColorPairs) ? sf.dislikedColorPairs : styleFeedback.dislikedColorPairs,
        };
        saveStyleFeedback();
      }
    }
    if (pendingImportData.weekly_plan) {
      weeklyPlan = pendingImportData.weekly_plan;
      writePref(STORAGE_KEYS.weeklyPlan, weeklyPlan);
    }
    if (pendingImportData.trip_plan) {
      tripPlan = pendingImportData.trip_plan;
      writePref(STORAGE_KEYS.tripPlan, tripPlan);
    }

    pendingImportData = null;
    document.getElementById("importPreviewBox").classList.add("hidden");
    document.getElementById("importJsonInput").value = "";
    signedUrlCache.clear();
    await loadAllData(false);
    showToast(`${cleanItems.length} parça ve ${cleanLogs.length} kombin geri yüklendi!`, "success");
  } catch (err) {
    showToast("Geri yükleme hatası: " + (err.message || err), "error");
  } finally {
    b1.disabled = false; b2.disabled = false;
  }
}

// =========================================================================
// FORM CONTROLS, MODALS & ACTIONS
// =========================================================================
function renderAddFormControls() {
  renderSingleChips("addCategoryChips", CATEGORIES.map((c) => ({ key: c.key, label: c.short })), addState.category, (key) => {
    addState.category = key; renderAddFormControls();
  });
  renderColorSwatches("addColorSwatches", addState.color, (key) => {
    addState.color = key; renderAddFormControls();
  });
  renderSingleChips("addWarmthChips", WARMTH_LEVELS, addState.warmth, (key) => {
    addState.warmth = key; renderAddFormControls();
  });
  renderMultiChips("addSeasonChips", SEASONS, addState.seasons, (key) => {
    toggleArrayValue(addState.seasons, key, true); renderAddFormControls();
  });
  renderMultiChips("addOccasionChips", OCCASIONS, addState.occasions, (key) => {
    toggleArrayValue(addState.occasions, key, true); renderAddFormControls();
  });
}

function renderEditFormControls() {
  renderSingleChips("editCategoryChips", CATEGORIES.map((c) => ({ key: c.key, label: c.short })), editState.category, (key) => {
    editState.category = key; renderEditFormControls();
  });
  renderColorSwatches("editColorSwatches", editState.color, (key) => {
    editState.color = key; renderEditFormControls();
  });
  renderSingleChips("editWarmthChips", WARMTH_LEVELS, editState.warmth, (key) => {
    editState.warmth = key; renderEditFormControls();
  });
  renderMultiChips("editSeasonChips", SEASONS, editState.seasons, (key) => {
    toggleArrayValue(editState.seasons, key, true); renderEditFormControls();
  });
  renderMultiChips("editOccasionChips", OCCASIONS, editState.occasions, (key) => {
    toggleArrayValue(editState.occasions, key, true); renderEditFormControls();
  });
}

function setOutfitMode(mode) {
  outfitMode = mode;
  document.querySelectorAll("#modeChips .chip").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.mode === mode);
  });
}

function setOutfitViewMode(mode) {
  outfitViewMode = mode;
  writePref(STORAGE_KEYS.outfitView, mode);
  document.getElementById("viewModeCollage").classList.toggle("active", mode === "collage");
  document.getElementById("viewModeCards").classList.toggle("active", mode === "cards");
  renderOutfit();
}

function switchTab(tab) {
  activeTab = tab;
  document.getElementById("tabKombin").classList.toggle("hidden", tab !== "kombin");
  document.getElementById("tabDolap").classList.toggle("hidden", tab !== "dolap");
  document.getElementById("tabEkle").classList.toggle("hidden", tab !== "ekle");
  document.getElementById("tabPlan").classList.toggle("hidden", tab !== "plan");
  document.getElementById("tabGecmis").classList.toggle("hidden", tab !== "gecmis");

  document.querySelectorAll("#bottomNav .nav-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.tab === tab);
  });
  window.scrollTo({ top: 0, behavior: "smooth" });
}

async function logOutfitByIds(itemIds, occasion = null, title = null) {
  const validIds = (itemIds || []).filter(Boolean);
  if (!validIds.length) return;
  const wearBtn = document.getElementById("wearBtn");
  wearBtn.disabled = true;
  try {
    const wornDate = getLocalDateString();
    const nowIso = new Date().toISOString();
    const occ = occasion && occasion !== "tumu" ? occasion : null;
    const { error: logError } = await sb.from(LOGS_TABLE).insert({
      user_id: currentUser.id,
      title: title || null,
      item_ids: validIds,
      occasion: occ,
      worn_date: wornDate,
      is_worn: true,
      is_favorite: false,
    });
    if (logError) throw logError;

    await Promise.all(
      validIds.map((id) => {
        const item = getItemById(id);
        if (!item) return Promise.resolve();
        return sb.from(ITEMS_TABLE).update({
          wear_count: (item.wear_count || 0) + 1,
          last_worn_at: nowIso,
        }).eq("id", id);
      })
    );
    showToast("Kombin bugünün geçmişine kaydedildi!", "success");
    await loadAllData(false);
  } catch (err) {
    showToast("Kaydedilemedi: " + (err.message || err), "error");
  } finally {
    wearBtn.disabled = false;
  }
}

async function toggleLogFavorite(entry) {
  try {
    const { error } = await sb.from(LOGS_TABLE).update({ is_favorite: !entry.is_favorite }).eq("id", entry.id);
    if (error) throw error;
    entry.is_favorite = !entry.is_favorite;
    renderHistory();
    renderMemorySettings();
    showToast(entry.is_favorite ? "Favorilere eklendi." : "Favorilerden çıkarıldı.");
  } catch (err) {
    showToast("Güncellenemedi: " + (err.message || err), "error");
  }
}

async function deleteLogEntry(entry) {
  try {
    const { error } = await sb.from(LOGS_TABLE).delete().eq("id", entry.id);
    if (error) throw error;
    logs = logs.filter((l) => l.id !== entry.id);
    updateHeaderStats();
    renderHistory();
    renderMemorySettings();
    showToast("Kayıt silindi.");
  } catch (err) {
    showToast("Silinemedi: " + (err.message || err), "error");
  }
}

function openDislikeModal() {
  const selected = SLOT_ORDER.filter((k) => currentOutfit[k]).map((k) => currentOutfit[k]);
  if (selected.length < 2) {
    generateOutfit();
    return;
  }
  const box = document.getElementById("dislikePieceChecks");
  box.innerHTML = "";
  selected.forEach((item) => {
    const label = el("label", "checkbox-card");
    const cb = el("input", "");
    cb.type = "checkbox";
    cb.value = item.id;
    // Default-check core items (ust+alt or elbise+dis_giyim)
    if (["ust", "alt", "elbise"].includes(item.category) || (selected.length === 2)) cb.checked = true;
    label.appendChild(cb);
    label.appendChild(el("span", "", `${item.name} (${CAT_MAP[item.category]?.short || item.category} · ${COLOR_MAP[item.color]?.label || item.color})`));
    box.appendChild(label);
  });

  const primaryPair = currentOutfit.ust && currentOutfit.alt
    ? [currentOutfit.ust, currentOutfit.alt]
    : [selected[0], selected[1]];
  const cA = primaryPair[0].color;
  const cB = primaryPair[1].color;
  const colorSec = document.getElementById("dislikeColorSection");
  const colorBtn = document.getElementById("dislikeColorSaveBtn");
  if (cA && cB && cA !== cB) {
    colorSec.classList.remove("hidden");
    const lA = COLOR_MAP[cA]?.label || cA;
    const lB = COLOR_MAP[cB]?.label || cB;
    colorBtn.textContent = `"${lA} + ${lB}" renk uyumunu bir daha önerme`;
    colorBtn.dataset.colorA = cA;
    colorBtn.dataset.colorB = cB;
  } else {
    colorSec.classList.add("hidden");
  }

  document.getElementById("dislikeModal").classList.remove("hidden");
}

function resetDeleteArm() {
  editState.deleteArmed = false;
  clearTimeout(editState.deleteTimer);
  const delBtn = document.getElementById("editDeleteBtn");
  delBtn.textContent = "Sil";
  delBtn.className = "btn btn-danger";
}

function openEditModal(item) {
  editState.itemId = item.id;
  editState.category = item.category;
  editState.color = item.color;
  editState.warmth = item.warmth || 2;
  editState.seasons = [...(item.seasons || ["ilkbahar", "yaz", "sonbahar", "kis"])];
  editState.occasions = [...(item.occasions || ["gunluk"])];
  if (editState.previewUrl) { URL.revokeObjectURL(editState.previewUrl); editState.previewUrl = null; }
  document.getElementById("editPhotoInput").value = "";
  document.getElementById("editPhotoPreview").src = getSignedUrl(item.image_path) || "";
  document.getElementById("editName").value = item.name;
  document.getElementById("editIsClean").checked = item.is_clean !== false;
  document.getElementById("editWearMeta").textContent =
    `${item.wear_count || 0} kez giyildi · ${formatRelativeWear(item.last_worn_at)}`;
  resetDeleteArm();
  renderEditFormControls();
  document.getElementById("editModal").classList.remove("hidden");
}

function closeEditModal() {
  resetDeleteArm();
  if (editState.previewUrl) { URL.revokeObjectURL(editState.previewUrl); editState.previewUrl = null; }
  document.getElementById("editModal").classList.add("hidden");
}

function setAuthState(session, eventName = "") {
  currentUser = session ? session.user : null;
  const authView = document.getElementById("authView");
  const appView = document.getElementById("appView");
  const bottomNav = document.getElementById("bottomNav");

  if (currentUser) {
    if (eventName === "USER_UPDATED" && loadedUserId === currentUser.id) return;
    authView.classList.add("hidden");
    appView.classList.remove("hidden");
    bottomNav.classList.remove("hidden");
    document.getElementById("settingsUserEmail").textContent = `Oturum: ${currentUser.email}`;
    hydrateFeedbackFromUser(currentUser);
    if (loadedUserId !== currentUser.id) {
      loadedUserId = currentUser.id;
      setTimeout(() => {
        fetchWeather(false, false);
        loadAllData(false);
      }, 0);
    }
  } else {
    loadedUserId = null;
    items = []; logs = [];
    signedUrlCache.clear();
    lockedSlots = {};
    currentOutfit = { elbise: null, ust: null, alt: null, dis_giyim: null, ayakkabi: null, canta_aksesuar: null, styleNote: "" };
    authView.classList.remove("hidden");
    appView.classList.add("hidden");
    bottomNav.classList.add("hidden");
  }
}

// =========================================================================
// EVENT LISTENERS
// =========================================================================
document.getElementById("loginForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!sb) return;
  const btn = document.getElementById("loginBtn");
  const errBox = document.getElementById("loginError");
  errBox.textContent = "";
  btn.disabled = true;
  try {
    const { error } = await sb.auth.signInWithPassword({
      email: document.getElementById("loginEmail").value.trim(),
      password: document.getElementById("loginPassword").value,
    });
    if (error) throw error;
    document.getElementById("loginPassword").value = "";
  } catch (err) {
    errBox.textContent = err.message || "Giriş yapılamadı.";
  } finally {
    btn.disabled = false;
  }
});

document.getElementById("logoutBtn").addEventListener("click", async () => {
  document.getElementById("settingsModal").classList.add("hidden");
  await sb.auth.signOut();
});

document.querySelectorAll("#bottomNav .nav-btn").forEach((btn) => {
  btn.addEventListener("click", () => switchTab(btn.dataset.tab));
});

// Weather & City modal
document.getElementById("weatherRefreshBtn").addEventListener("click", () => {
  fetchWeather(true, false);
  showToast("Hava durumu yenileniyor…");
});
document.getElementById("weatherApplyBtn").addEventListener("click", () => {
  applyWeatherToFilters(true);
  showToast("Filtreler havaya göre ayarlandı!", "success");
});
document.getElementById("weatherCityBtn").addEventListener("click", () => {
  cityModalTarget = "weather";
  document.getElementById("cityModalTitle").textContent = "Hava Durumu Şehri";
  renderCityPresets();
  document.getElementById("citySearchResults").innerHTML = "";
  document.getElementById("citySearchInput").value = "";
  document.getElementById("cityModal").classList.remove("hidden");
});
document.getElementById("tripPickCityBtn").addEventListener("click", () => {
  cityModalTarget = "trip";
  document.getElementById("cityModalTitle").textContent = "Seyahat Şehri Seç";
  renderCityPresets();
  document.getElementById("citySearchResults").innerHTML = "";
  document.getElementById("citySearchInput").value = "";
  document.getElementById("cityModal").classList.remove("hidden");
});
document.getElementById("closeCityModal").addEventListener("click", () => document.getElementById("cityModal").classList.add("hidden"));

document.getElementById("useGeoBtn").addEventListener("click", () => {
  if (!navigator.geolocation) { showToast("Tarayıcı konum özelliğini desteklemiyor.", "error"); return; }
  const btn = document.getElementById("useGeoBtn");
  btn.disabled = true; btn.textContent = "Konum alınıyor…";
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      btn.disabled = false; btn.textContent = "Konumumu Kullan (GPS)";
      applyChosenCity({ name: "Konumum", admin: "", lat: pos.coords.latitude, lon: pos.coords.longitude });
    },
    () => {
      btn.disabled = false; btn.textContent = "Konumumu Kullan (GPS)";
      showToast("Konum izni alınamadı.", "error");
    },
    { timeout: 8000 }
  );
});

document.getElementById("citySearchForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const query = document.getElementById("citySearchInput").value.trim();
  if (!query) return;
  const resultsEl = document.getElementById("citySearchResults");
  const btn = document.getElementById("citySearchBtn");
  btn.disabled = true;
  resultsEl.innerHTML = "";
  try {
    const res = await fetch(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(query)}&count=5&language=tr&format=json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();
    const hits = json.results || [];
    if (!hits.length) { resultsEl.appendChild(el("p", "muted-note", "Şehir bulunamadı.")); return; }
    for (const hit of hits) {
      const label = [hit.name, hit.admin1, hit.country].filter(Boolean).join(", ");
      const itemBtn = el("button", "city-result-btn", label);
      itemBtn.type = "button";
      itemBtn.addEventListener("click", () => applyChosenCity({ name: hit.name, admin: hit.country || "", lat: hit.latitude, lon: hit.longitude }));
      resultsEl.appendChild(itemBtn);
    }
  } catch {
    resultsEl.appendChild(el("p", "muted-note", "Arama şu an yapılamadı."));
  } finally {
    btn.disabled = false;
  }
});

// Outfit controls
document.querySelectorAll("#modeChips .chip").forEach((btn) => {
  btn.addEventListener("click", () => {
    setOutfitMode(btn.dataset.mode);
    if (btn.dataset.mode === "elbise") { delete lockedSlots.ust; delete lockedSlots.alt; }
    else if (btn.dataset.mode === "ust_alt") { delete lockedSlots.elbise; }
    generateOutfit();
  });
});

["genSeason", "genOccasion", "genTemp", "includeOuterToggle", "includeAccToggle"].forEach((id) => {
  document.getElementById(id).addEventListener("change", () => generateOutfit());
});

document.getElementById("viewModeCollage").addEventListener("click", () => setOutfitViewMode("collage"));
document.getElementById("viewModeCards").addEventListener("click", () => setOutfitViewMode("cards"));
document.getElementById("shuffleBtn").addEventListener("click", () => generateOutfit());
document.getElementById("unlockAllBtn").addEventListener("click", () => { lockedSlots = {}; renderOutfit(); });
document.getElementById("wearBtn").addEventListener("click", () => {
  const ids = SLOT_ORDER.map((k) => currentOutfit[k]?.id).filter(Boolean);
  logOutfitByIds(ids, document.getElementById("genOccasion").value, null);
});

// PNG Export
document.getElementById("exportCollagePngBtn").addEventListener("click", exportCurrentOutfitPng);
document.getElementById("exportCollagePngBtn2").addEventListener("click", exportCurrentOutfitPng);
document.getElementById("closePngModal").addEventListener("click", () => document.getElementById("pngModal").classList.add("hidden"));
document.getElementById("pngDownloadBtn").addEventListener("click", () => {
  if (!lastPngBlob) return;
  downloadBlobAsFile(lastPngBlob, `dolabim-kombin-${getLocalDateString()}.png`);
  showToast("PNG indirildi!", "success");
});
document.getElementById("pngShareBtn").addEventListener("click", async () => {
  if (!lastPngFile) return;
  try {
    await navigator.share({ files: [lastPngFile], title: "Günün Kombini — Dolabım" });
  } catch {
    // User canceled share sheet
  }
});

// Dislike / Feedback modal
document.getElementById("dislikeBtn").addEventListener("click", openDislikeModal);
document.getElementById("closeDislikeModal").addEventListener("click", () => document.getElementById("dislikeModal").classList.add("hidden"));
document.getElementById("dislikePairSaveBtn").addEventListener("click", () => {
  const checkedIds = [...document.querySelectorAll("#dislikePieceChecks input:checked")].map((c) => c.value);
  if (checkedIds.length < 2) { showToast("En az 2 parça işaretle.", "error"); return; }
  let added = 0;
  for (let i = 0; i < checkedIds.length; i++) {
    for (let j = i + 1; j < checkedIds.length; j++) {
      const key = makePairKey(checkedIds[i], checkedIds[j]);
      if (!styleFeedback.dislikedItemPairs.some((r) => r.key === key)) {
        const a = getItemById(checkedIds[i]);
        const b = getItemById(checkedIds[j]);
        styleFeedback.dislikedItemPairs.unshift({
          key,
          label: `${a?.name || "Parça"} × ${b?.name || "Parça"}`,
          at: new Date().toISOString(),
        });
        added++;
      }
    }
  }
  saveStyleFeedback();
  document.getElementById("dislikeModal").classList.add("hidden");
  showToast(added ? "Hafızaya kaydedildi, yenisi geliyor!" : "Zaten kayıtlıydı, yenisi geliyor.", "success");
  generateOutfit();
});
document.getElementById("dislikeColorSaveBtn").addEventListener("click", () => {
  const btn = document.getElementById("dislikeColorSaveBtn");
  const cA = btn.dataset.colorA;
  const cB = btn.dataset.colorB;
  if (cA && cB) {
    const key = makePairKey(cA, cB);
    if (!styleFeedback.dislikedColorPairs.some((r) => r.key === key)) {
      styleFeedback.dislikedColorPairs.unshift({
        key,
        label: `${COLOR_MAP[cA]?.label || cA} × ${COLOR_MAP[cB]?.label || cB}`,
        at: new Date().toISOString(),
      });
      saveStyleFeedback();
    }
  }
  document.getElementById("dislikeModal").classList.add("hidden");
  showToast("Renk kuralı kaydedildi!", "success");
  generateOutfit();
});
document.getElementById("dislikeSkipTodayBtn").addEventListener("click", () => {
  const pen = {};
  SLOT_ORDER.forEach((k) => {
    if (currentOutfit[k] && !lockedSlots[k]) pen[currentOutfit[k].id] = 16;
  });
  document.getElementById("dislikeModal").classList.add("hidden");
  generateOutfit(pen);
});

// Favorites
document.getElementById("saveFavBtn").addEventListener("click", () => {
  document.getElementById("favTitleInput").value = "";
  document.getElementById("favModal").classList.remove("hidden");
});
document.getElementById("closeFavModal").addEventListener("click", () => document.getElementById("favModal").classList.add("hidden"));
document.getElementById("cancelFavBtn").addEventListener("click", () => document.getElementById("favModal").classList.add("hidden"));
document.getElementById("favForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const ids = SLOT_ORDER.map((k) => currentOutfit[k]?.id).filter(Boolean);
  if (!ids.length) return;
  const btn = document.getElementById("favSubmitBtn");
  btn.disabled = true;
  try {
    const occ = document.getElementById("genOccasion").value;
    const { error } = await sb.from(LOGS_TABLE).insert({
      user_id: currentUser.id,
      title: document.getElementById("favTitleInput").value.trim() || null,
      item_ids: ids,
      occasion: occ !== "tumu" ? occ : null,
      worn_date: getLocalDateString(),
      is_worn: false,
      is_favorite: true,
    });
    if (error) throw error;
    document.getElementById("favModal").classList.add("hidden");
    showToast("Favorilere eklendi!", "success");
    await loadAllData(false);
  } catch (err) {
    showToast("Kaydedilemedi: " + (err.message || err), "error");
  } finally {
    btn.disabled = false;
  }
});

// AI Stylist
document.getElementById("aiStylistBtn").addEventListener("click", async () => {
  const selected = SLOT_ORDER.map((k) => currentOutfit[k]).filter(Boolean);
  if (!selected.length) return;
  const btn = document.getElementById("aiStylistBtn");
  const box = document.getElementById("aiStylistBox");
  btn.disabled = true;
  btn.textContent = "Yorum hazırlanıyor…";
  try {
    const occVal = document.getElementById("genOccasion").value;
    const occasion = occVal !== "tumu" && OCCASION_MAP[occVal] ? OCCASION_MAP[occVal].label : "Genel günlük";
    const weather = currentWeather
      ? `${selectedCity.name}, ${Math.round(currentWeather.temp)}°C (hissedilen ${Math.round(currentWeather.apparent)}°C), ${describeWmoCode(currentWeather.code).label}, rüzgar ${Math.round(currentWeather.wind)} km/sa`
      : document.getElementById("genTemp").options[document.getElementById("genTemp").selectedIndex].text;
    const result = await invokeDolabimAI({
      mode: "stylist",
      occasion,
      weather,
      items: selected.map((i) => ({
        category: CAT_MAP[i.category]?.label || i.category,
        name: i.name,
        color: COLOR_MAP[i.color]?.label || i.color,
        warmth: WARMTH_MAP[i.warmth]?.label || "Orta",
      })),
    });
    box.textContent = result.comment;
    box.classList.remove("hidden");
  } catch (err) {
    showToast("AI yorumu alınamadı: " + (err.message || err), "error");
  } finally {
    btn.disabled = false;
    btn.textContent = "AI Stilist Yorumu Al";
  }
});

// Wardrobe filters & Bulk Clean
document.getElementById("searchInput").addEventListener("input", () => renderWardrobe());
document.getElementById("wardrobeSeasonFilter").addEventListener("change", () => renderWardrobe());
document.getElementById("onlyCleanFilter").addEventListener("change", () => renderWardrobe());
document.getElementById("markAllCleanBtn").addEventListener("click", async () => {
  const btn = document.getElementById("markAllCleanBtn");
  btn.disabled = true;
  try {
    const { error } = await sb.from(ITEMS_TABLE).update({ is_clean: true }).eq("user_id", currentUser.id).eq("is_clean", false);
    if (error) throw error;
    showToast("Tüm parçalar temiz olarak işaretlendi!", "success");
    await loadAllData(false);
  } catch (err) {
    showToast("Güncellenemedi: " + (err.message || err), "error");
  } finally {
    btn.disabled = false;
  }
});

// Add sub-tabs (Single / Bulk)
function setAddSubTab(tab) {
  addSubTab = tab;
  document.getElementById("addSubSingle").classList.toggle("active", tab === "single");
  document.getElementById("addSubBulk").classList.toggle("active", tab === "bulk");
  document.getElementById("addItemForm").classList.toggle("hidden", tab !== "single");
  document.getElementById("bulkQueueView").classList.toggle("hidden", tab !== "bulk");
  if (tab === "bulk") renderBulkQueueUI();
}
document.getElementById("addSubSingle").addEventListener("click", () => setAddSubTab("single"));
document.getElementById("addSubBulk").addEventListener("click", () => setAddSubTab("bulk"));

// Single Add Photo + BG Remover + AI Tag
const aiTagBtn = document.getElementById("aiTagBtn");
addPhotoInputEl.addEventListener("change", (e) => {
  const file = e.target.files && e.target.files[0];
  const placeholder = document.getElementById("addPhotoPlaceholder");
  const info = document.getElementById("addCompressInfo");

  if (addState.previewUrl) { URL.revokeObjectURL(addState.previewUrl); addState.previewUrl = null; }
  resetBgState(false);
  bgState.originalImageData = null;

  if (!file) {
    addPhotoPreviewEl.classList.add("hidden");
    placeholder.classList.remove("hidden");
    info.textContent = "";
    bgRemoveBtn.classList.add("hidden");
    aiTagBtn.classList.add("hidden");
    return;
  }

  addState.previewUrl = URL.createObjectURL(file);
  addPhotoPreviewEl.src = addState.previewUrl;
  addPhotoPreviewEl.classList.remove("hidden");
  placeholder.classList.add("hidden");
  info.textContent = `Seçilen dosya: ${formatBytes(file.size)} (şeffaflık korunarak küçültülecek)`;
  bgRemoveBtn.classList.remove("hidden");
  aiTagBtn.classList.remove("hidden");
  aiTagBtn.textContent = "AI ile Bilgileri Doldur";
});

document.getElementById("addItemForm").addEventListener("reset", () => {
  resetBgState(false);
  bgState.originalImageData = null;
  bgRemoveBtn.classList.add("hidden");
  aiTagBtn.classList.add("hidden");
  aiTagBtn.disabled = false;
  aiTagBtn.textContent = "AI ile Bilgileri Doldur";
  bgToleranceRange.value = "30";
  bgToleranceVal.textContent = "30";
  bgState.tolerance = 30;
});

bgRemoveBtn.addEventListener("click", async () => {
  const file = addPhotoInputEl.files && addPhotoInputEl.files[0];
  if (!file) { showToast("Önce bir fotoğraf seç.", "error"); return; }
  if (bgState.enabled) { bgRemovePanel.classList.toggle("hidden"); return; }
  bgRemoveBtn.disabled = true; bgRemoveBtn.textContent = "Temizleniyor…";
  try {
    if (!bgState.originalImageData) {
      const wd = await readWorkingImageData(file);
      bgState.width = wd.width; bgState.height = wd.height; bgState.originalImageData = wd.imageData;
    }
    bgState.enabled = true;
    bgRemovePanel.classList.remove("hidden");
    await runBgRemoval();
    bgRemoveBtn.textContent = "Arka Plan Ayarlarını Göster / Gizle";
  } catch (err) {
    showToast("Hazırlanamadı: " + (err.message || err), "error");
    resetBgState(true);
  } finally {
    bgRemoveBtn.disabled = false;
  }
});

bgToleranceRange.addEventListener("input", () => {
  bgState.tolerance = Number(bgToleranceRange.value);
  bgToleranceVal.textContent = String(bgState.tolerance);
  clearTimeout(bgState.debounceTimer);
  bgState.debounceTimer = setTimeout(() => { if (bgState.enabled) runBgRemoval(); }, 90);
});
bgAutoCropToggle.addEventListener("change", () => { bgState.autoCrop = bgAutoCropToggle.checked; if (bgState.enabled) runBgRemoval(); });
bgPickAnotherBtn.addEventListener("click", () => addPhotoInputEl.click());
bgUndoSeedBtn.addEventListener("click", () => { if (!bgState.extraSeeds.length) return; bgState.extraSeeds.pop(); runBgRemoval(); });
bgResetBtn.addEventListener("click", () => { resetBgState(true); showToast("Orijinal fotoğrafa dönüldü."); });

addPhotoPreviewEl.addEventListener("click", (e) => {
  if (!bgState.enabled || !bgState.cropMeta || !bgState.originalImageData) return;
  e.stopPropagation();
  const rect = addPhotoPreviewEl.getBoundingClientRect();
  const natW = addPhotoPreviewEl.naturalWidth, natH = addPhotoPreviewEl.naturalHeight;
  if (!natW || !natH || !rect.width || !rect.height) return;
  const natRatio = natW / natH, boxRatio = rect.width / rect.height;
  let drawW = rect.width, drawH = rect.height, offsetX = 0, offsetY = 0;
  if (natRatio > boxRatio) { drawH = rect.width / natRatio; offsetY = (rect.height - drawH) * 0.5; }
  else { drawW = rect.height * natRatio; offsetX = (rect.width - drawW) * 0.5; }
  const relX = (e.clientX - rect.left - offsetX) / drawW;
  const relY = (e.clientY - rect.top - offsetY) / drawH;
  if (relX < 0 || relX > 1 || relY < 0 || relY > 1) return;
  const origX = Math.round(relX * bgState.cropMeta.outW - bgState.cropMeta.pad + bgState.cropMeta.cropX);
  const origY = Math.round(relY * bgState.cropMeta.outH - bgState.cropMeta.pad + bgState.cropMeta.cropY);
  if (origX < 0 || origX >= bgState.width || origY < 0 || origY >= bgState.height) return;
  const p = (origY * bgState.width + origX) * 4;
  const src = bgState.originalImageData.data;
  bgState.extraSeeds.push({ x: origX, y: origY, r: src[p], g: src[p + 1], b: src[p + 2] });
  runBgRemoval();
});

aiTagBtn.addEventListener("click", async () => {
  const file = bgState.processedBlob || addPhotoInputEl.files[0];
  if (!file) { showToast("Önce bir fotoğraf seç.", "error"); return; }
  aiTagBtn.disabled = true; aiTagBtn.textContent = "AI inceliyor…";
  try {
    const prepared = await prepareImageForAI(file);
    const result = await invokeDolabimAI({ mode: "tag", ...prepared });
    const item = result.item;
    if (!item) throw new Error("Geçerli yanıt alınamadı.");
    document.getElementById("addName").value = item.name;
    addState.category = item.category; addState.color = item.color; addState.warmth = item.warmth;
    addState.seasons = [...item.seasons]; addState.occasions = [...item.occasions];
    renderAddFormControls();
    showToast("Bilgiler dolduruldu — kontrol edip kaydet!", "success");
    aiTagBtn.textContent = "Tekrar Analiz Et";
  } catch (err) {
    showToast("AI hatası: " + (err.message || err), "error");
    aiTagBtn.textContent = "AI ile Bilgileri Doldur";
  } finally {
    aiTagBtn.disabled = false;
  }
});

document.getElementById("addItemForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const file = bgState.processedBlob || addPhotoInputEl.files[0];
  const name = document.getElementById("addName").value.trim();
  if (!file) { showToast("Lütfen bir fotoğraf seç.", "error"); return; }
  const btn = document.getElementById("addSubmitBtn");
  btn.disabled = true; btn.textContent = "Yükleniyor…";
  try {
    const uploaded = await uploadCompressedPhoto(file);
    const { error: dbError } = await sb.from(ITEMS_TABLE).insert({
      user_id: currentUser.id, name,
      category: addState.category, color: addState.color,
      seasons: [...addState.seasons], occasions: [...addState.occasions],
      warmth: addState.warmth, image_path: uploaded.filePath, is_clean: true,
    });
    if (dbError) { await sb.storage.from(BUCKET_NAME).remove([uploaded.filePath]); throw dbError; }
    showToast(`"${name}" eklendi (${formatBytes(uploaded.size)})`, "success");
    document.getElementById("addItemForm").reset();
    if (addState.previewUrl) { URL.revokeObjectURL(addState.previewUrl); addState.previewUrl = null; }
    addPhotoPreviewEl.classList.add("hidden");
    document.getElementById("addPhotoPlaceholder").classList.remove("hidden");
    document.getElementById("addCompressInfo").textContent = "";
    await loadAllData(false);
    switchTab("dolap");
  } catch (err) {
    showToast("Kayıt hatası: " + (err.message || err), "error");
  } finally {
    btn.disabled = false; btn.textContent = "Dolaba Kaydet";
  }
});

// Bulk Queue events
document.getElementById("bulkFileInput").addEventListener("change", (e) => {
  const files = [...(e.target.files || [])];
  if (!files.length) return;
  if (files.length > 15) {
    showToast("Telefonda hafıza için 15'li gruplar önerilir; yine de eklendi.", "");
  }
  for (const file of files) {
    bulkState.queue.push({
      id: generateId(),
      file,
      originalUrl: URL.createObjectURL(file),
      processedUrl: null,
      processedBlob: null,
      bgEnabled: false,
      bgTolerance: 30,
      name: cleanFileNameToTitle(file.name),
      category: "ust",
      color: "beyaz",
      warmth: 2,
      seasons: ["ilkbahar", "yaz", "sonbahar", "kis"],
      occasions: ["gunluk"],
      status: "pending",
      statusMsg: "Hazırlanmayı bekliyor.",
    });
  }
  if (!bulkState.activeId) bulkState.activeId = bulkState.queue[0]?.id || null;
  e.target.value = "";
  renderBulkQueueUI();
  showToast(`${files.length} fotoğraf kuyruğa eklendi.`);
});

document.getElementById("bulkRunBtn").addEventListener("click", runBulkQueuePrep);

document.getElementById("bulkSaveAllBtn").addEventListener("click", async () => {
  if (bulkState.isSavingAll) return;
  const readyItems = bulkState.queue.filter((x) => x.status === "ready");
  if (!readyItems.length) return;
  bulkState.isSavingAll = true;
  renderBulkQueueUI();
  let savedCount = 0;
  for (const entry of readyItems) {
    const ok = await saveBulkQueueItem(entry);
    if (ok) savedCount++;
    renderBulkQueueUI();
  }
  bulkState.isSavingAll = false;
  await loadAllData(false);
  bulkState.activeId = bulkState.queue.find((x) => x.status !== "saved")?.id || null;
  renderBulkQueueUI();
  showToast(`${savedCount} parça dolaba kaydedildi!`, "success");
});

document.getElementById("bulkClearBtn").addEventListener("click", () => {
  bulkState.queue.forEach((entry) => {
    if (entry.originalUrl) URL.revokeObjectURL(entry.originalUrl);
    if (entry.processedUrl) URL.revokeObjectURL(entry.processedUrl);
  });
  bulkState.queue = [];
  bulkState.activeId = null;
  document.getElementById("bulkProgressWrap").classList.add("hidden");
  renderBulkQueueUI();
});

// Plan sub-tabs
function setPlanSubTab(tab) {
  planSubTab = tab;
  document.getElementById("planSubWeekly").classList.toggle("active", tab === "weekly");
  document.getElementById("planSubTrip").classList.toggle("active", tab === "trip");
  document.getElementById("weeklyPlanView").classList.toggle("hidden", tab !== "weekly");
  document.getElementById("tripPlanView").classList.toggle("hidden", tab !== "trip");
}
document.getElementById("planSubWeekly").addEventListener("click", () => setPlanSubTab("weekly"));
document.getElementById("planSubTrip").addEventListener("click", () => setPlanSubTab("trip"));
document.getElementById("generateWeeklyBtn").addEventListener("click", generateWeeklyPlan);
document.getElementById("clearWeeklyBtn").addEventListener("click", () => {
  weeklyPlan = null;
  writePref(STORAGE_KEYS.weeklyPlan, null);
  renderWeeklyPlan();
});

document.getElementById("tripDaysMinus").addEventListener("click", () => {
  tripDays = Math.max(2, tripDays - 1);
  document.getElementById("tripDaysLabel").textContent = `${tripDays} gün`;
});
document.getElementById("tripDaysPlus").addEventListener("click", () => {
  tripDays = Math.min(10, tripDays + 1);
  document.getElementById("tripDaysLabel").textContent = `${tripDays} gün`;
});
document.getElementById("generateTripBtn").addEventListener("click", generateTripPlan);
document.getElementById("copyTripBtn").addEventListener("click", copyTripChecklist);

// Edit modal events
document.getElementById("closeEditModal").addEventListener("click", closeEditModal);
document.getElementById("editPhotoInput").addEventListener("change", (e) => {
  const file = e.target.files && e.target.files[0];
  if (!file) return;
  if (editState.previewUrl) URL.revokeObjectURL(editState.previewUrl);
  editState.previewUrl = URL.createObjectURL(file);
  document.getElementById("editPhotoPreview").src = editState.previewUrl;
});
document.getElementById("buildWithItemBtn").addEventListener("click", () => {
  const item = getItemById(editState.itemId);
  if (!item) return;
  if (item.category === "elbise") { setOutfitMode("elbise"); delete lockedSlots.ust; delete lockedSlots.alt; }
  else if (item.category === "ust" || item.category === "alt") { setOutfitMode("ust_alt"); delete lockedSlots.elbise; }
  lockedSlots[item.category] = item.id;
  if (!item.is_clean) showToast("Bu parça yıkamada görünse de kombine kilitlendi.");
  closeEditModal();
  switchTab("kombin");
  generateOutfit();
});
document.getElementById("editItemForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const item = getItemById(editState.itemId);
  if (!item) return;
  const btn = document.getElementById("editSaveBtn");
  btn.disabled = true;
  let newPath = item.image_path;
  let replacedPhoto = false;
  try {
    const newFile = document.getElementById("editPhotoInput").files[0];
    if (newFile) { const uploaded = await uploadCompressedPhoto(newFile); newPath = uploaded.filePath; replacedPhoto = true; }
    const { error } = await sb.from(ITEMS_TABLE).update({
      name: document.getElementById("editName").value.trim(),
      category: editState.category, color: editState.color, warmth: editState.warmth,
      seasons: [...editState.seasons], occasions: [...editState.occasions],
      is_clean: document.getElementById("editIsClean").checked, image_path: newPath,
    }).eq("id", item.id);
    if (error) { if (replacedPhoto) await sb.storage.from(BUCKET_NAME).remove([newPath]); throw error; }
    if (replacedPhoto && item.image_path && item.image_path !== newPath) {
      await sb.storage.from(BUCKET_NAME).remove([item.image_path]);
      signedUrlCache.delete(item.image_path);
    }
    closeEditModal();
    showToast("Parça güncellendi.", "success");
    await loadAllData(false);
  } catch (err) {
    showToast("Güncelleme hatası: " + (err.message || err), "error");
  } finally {
    btn.disabled = false;
  }
});
document.getElementById("editDeleteBtn").addEventListener("click", async () => {
  const item = getItemById(editState.itemId);
  if (!item) return;
  const delBtn = document.getElementById("editDeleteBtn");
  if (!editState.deleteArmed) {
    editState.deleteArmed = true;
    delBtn.textContent = "Emin misin? Sil";
    delBtn.className = "btn btn-danger-solid";
    editState.deleteTimer = setTimeout(resetDeleteArm, 4000);
    return;
  }
  delBtn.disabled = true;
  try {
    await sb.storage.from(BUCKET_NAME).remove([item.image_path]);
    const { error: dbError } = await sb.from(ITEMS_TABLE).delete().eq("id", item.id);
    if (dbError) throw dbError;
    signedUrlCache.delete(item.image_path);
    for (const k of Object.keys(lockedSlots)) { if (lockedSlots[k] === item.id) delete lockedSlots[k]; }
    closeEditModal();
    showToast(`"${item.name}" silindi.`);
    await loadAllData(false);
  } catch (err) {
    showToast("Silinemedi: " + (err.message || err), "error");
  } finally {
    delBtn.disabled = false;
  }
});

// History sub-tabs
function setHistorySubTab(tab) {
  historySubTab = tab;
  document.getElementById("subTabWorn").classList.toggle("active", tab === "worn");
  document.getElementById("subTabFav").classList.toggle("active", tab === "fav");
  document.getElementById("subTabStats").classList.toggle("active", tab === "stats");
  renderHistory();
}
document.getElementById("subTabWorn").addEventListener("click", () => setHistorySubTab("worn"));
document.getElementById("subTabFav").addEventListener("click", () => setHistorySubTab("fav"));
document.getElementById("subTabStats").addEventListener("click", () => setHistorySubTab("stats"));

// Settings, Backup & Restore, Feedback Memory, PWA downloads
document.getElementById("openSettingsBtn").addEventListener("click", () => {
  updateHeaderStats();
  applyFitModeUI();
  renderMemorySettings();
  document.getElementById("importPreviewBox").classList.add("hidden");
  document.getElementById("settingsModal").classList.remove("hidden");
});
document.getElementById("closeSettingsModal").addEventListener("click", () => document.getElementById("settingsModal").classList.add("hidden"));
document.getElementById("fitModeContain").addEventListener("click", () => { imgFitMode = "contain"; writePref(STORAGE_KEYS.imgFit, imgFitMode); applyFitModeUI(); });
document.getElementById("fitModeCover").addEventListener("click", () => { imgFitMode = "cover"; writePref(STORAGE_KEYS.imgFit, imgFitMode); applyFitModeUI(); });
document.getElementById("syncBtn").addEventListener("click", async () => { signedUrlCache.clear(); await loadAllData(true); });

document.getElementById("resetMemoryBtn").addEventListener("click", () => {
  styleFeedback = { dislikedItemPairs: [], dislikedColorPairs: [] };
  saveStyleFeedback();
  showToast("Uyum hafızası sıfırlandı.");
});

document.getElementById("exportJsonBtn").addEventListener("click", () => {
  const nowIso = new Date().toISOString();
  const payload = {
    version: 3,
    exported_at: nowIso,
    wardrobe_items: items,
    outfit_logs: logs,
    style_feedback: styleFeedback,
    weekly_plan: weeklyPlan,
    trip_plan: tripPlan,
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  downloadBlobAsFile(blob, `dolabim-yedek-${getLocalDateString()}.json`);
  writePref(STORAGE_KEYS.lastBackup, nowIso);
  updateHeaderStats();
  showToast("JSON yedeği indirildi.", "success");
});

document.getElementById("triggerImportBtn").addEventListener("click", () => document.getElementById("importJsonInput").click());
document.getElementById("importJsonInput").addEventListener("change", async (e) => {
  const file = e.target.files && e.target.files[0];
  if (!file) return;
  try {
    const text = await file.text();
    const data = JSON.parse(text);
    const itemCount = Array.isArray(data.wardrobe_items) ? data.wardrobe_items.length : 0;
    const logCount = Array.isArray(data.outfit_logs) ? data.outfit_logs.length : 0;
    if (!itemCount && !logCount && !data.style_feedback) {
      throw new Error("Geçerli bir Dolabım yedeği bulunamadı.");
    }
    pendingImportData = data;
    const dateStr = data.exported_at ? new Date(data.exported_at).toLocaleDateString("tr-TR") : "Bilinmiyor";
    document.getElementById("importPreviewText").textContent =
      `Yedek tarihi: ${dateStr} · ${itemCount} parça · ${logCount} kombin kaydı${data.style_feedback ? " + uyum hafızası" : ""}. Fotoğraf dosyaları Supabase Storage içinde tutulur.`;
    document.getElementById("importPreviewBox").classList.remove("hidden");
  } catch (err) {
    pendingImportData = null;
    showToast("Dosya okunamadı: " + (err.message || err), "error");
  }
});
document.getElementById("confirmImportMergeBtn").addEventListener("click", () => performJsonImport(false));
document.getElementById("confirmImportNewBtn").addEventListener("click", () => performJsonImport(true));
document.getElementById("cancelImportBtn").addEventListener("click", () => {
  pendingImportData = null;
  document.getElementById("importPreviewBox").classList.add("hidden");
  document.getElementById("importJsonInput").value = "";
});

document.getElementById("downloadPwaIconBtn").addEventListener("click", async () => {
  const canvas = renderCuteIconCanvas(180);
  const blob = await canvasToBlob(canvas, "image/png");
  if (blob) { downloadBlobAsFile(blob, "apple-touch-icon.png"); showToast("apple-touch-icon.png indirildi!", "success"); }
});
document.getElementById("downloadPwaManifestBtn").addEventListener("click", () => {
  const obj = buildManifestJsonObject("apple-touch-icon.png", "apple-touch-icon.png");
  const blob = new Blob([JSON.stringify(obj, null, 2)], { type: "application/manifest+json" });
  downloadBlobAsFile(blob, "manifest.json");
  showToast("manifest.json indirildi!", "success");
});

// Close modals on backdrop click & Escape
["editModal", "favModal", "dislikeModal", "pngModal", "cityModal", "settingsModal"].forEach((id) => {
  document.getElementById(id).addEventListener("click", (e) => {
    if (e.target.id === id) {
      if (id === "editModal") closeEditModal();
      else document.getElementById(id).classList.add("hidden");
    }
  });
});

document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  ["favModal", "dislikeModal", "pngModal", "cityModal", "settingsModal"].forEach((id) => {
    document.getElementById(id).classList.add("hidden");
  });
  if (!document.getElementById("editModal").classList.contains("hidden")) closeEditModal();
});

// =========================================================================
// INIT
// =========================================================================
function init() {
  initPwaAssets();

  const defaultSeason = getDefaultSeason();
  document.getElementById("genSeason").value = defaultSeason;
  document.getElementById("genTemp").value =
    defaultSeason === "kis" ? "soguk" : defaultSeason === "yaz" ? "sicak" : "ilik";

  document.getElementById("weekStartInput").value = getLocalDateString();
  document.getElementById("tripCityDisplay").textContent = tripCity.name;
  document.getElementById("tripDaysLabel").textContent = `${tripDays} gün`;

  setOutfitViewMode(outfitViewMode);
  applyFitModeUI();
  renderWardrobeFilters();
  renderAddFormControls();
  renderTripCityPresets();
  renderWeeklyPlan();
  renderTripPlan();

  if (!window.supabase || typeof window.supabase.createClient !== "function") {
    document.getElementById("loginError").textContent = "Supabase kütüphanesi yüklenemedi.";
    return;
  }
  if (SUPABASE_ANON_KEY.includes("BURAYA_")) {
    document.getElementById("loginError").textContent = "Önce index.html içindeki SUPABASE_ANON_KEY değerini doldur.";
    return;
  }

  sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: false,
    },
  });

  sb.auth.onAuthStateChange((event, session) => {
    setAuthState(session, event);
  });
}

init();
