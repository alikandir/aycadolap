// =========================================================================
// Dolabım — algorithm.js
// Çekirdek kombin öneri motoru, renk uyum kuralları, uyum hafızası puanlaması
// ve hava durumu sınıflandırma mantığı (DOM ve Supabase bağımsız saf modül).
// =========================================================================

// =========================================================================
// SABİTLER VE RENK UYUM TABLOLARI
// =========================================================================
const CATEGORIES = [
  { key: "ust", label: "Üst Giyim", short: "Üst" },
  { key: "alt", label: "Alt Giyim", short: "Alt" },
  { key: "elbise", label: "Elbise", short: "Elbise" },
  { key: "dis_giyim", label: "Dış Giyim", short: "Dış Giyim" },
  { key: "ayakkabi", label: "Ayakkabı", short: "Ayakkabı" },
  { key: "canta_aksesuar", label: "Çanta & Aksesuar", short: "Aksesuar" },
];

const SEASONS = [
  { key: "ilkbahar", label: "İlkbahar" },
  { key: "yaz", label: "Yaz" },
  { key: "sonbahar", label: "Sonbahar" },
  { key: "kis", label: "Kış" },
];

const OCCASIONS = [
  { key: "ofis", label: "Ofis" },
  { key: "gunluk", label: "Günlük" },
  { key: "ozel", label: "Özel" },
  { key: "ev_spor", label: "Ev / Spor" },
];

const WARMTH_LEVELS = [
  { key: 1, label: "İnce" },
  { key: 2, label: "Orta" },
  { key: 3, label: "Kalın" },
];

const COLORS = [
  { key: "siyah", label: "Siyah", css: "#231e1f", neutral: true },
  { key: "beyaz", label: "Beyaz", css: "#faf9f6", neutral: true },
  { key: "krem", label: "Krem", css: "#f1e7d6", neutral: true },
  { key: "bej", label: "Bej", css: "#d7bfa0", neutral: true },
  { key: "gri", label: "Gri", css: "#929499", neutral: true },
  { key: "lacivert", label: "Lacivert", css: "#1f3154", neutral: true },
  { key: "denim", label: "Denim", css: "#506f94", neutral: true },
  { key: "kahverengi", label: "Kahve", css: "#6c4732", neutral: true },
  { key: "mavi", label: "Mavi", css: "#4b86b8", neutral: false },
  { key: "yesil", label: "Yeşil", css: "#427359", neutral: false },
  { key: "haki", label: "Haki", css: "#70774f", neutral: false },
  { key: "bordo", label: "Bordo", css: "#7b2c3b", neutral: false },
  { key: "kirmizi", label: "Kırmızı", css: "#c03737", neutral: false },
  { key: "pembe", label: "Pembe", css: "#da8da4", neutral: false },
  { key: "sari", label: "Sarı", css: "#deb650", neutral: false },
  { key: "mor", label: "Mor", css: "#76578c", neutral: false },
  { key: "turuncu", label: "Turuncu", css: "#d67d47", neutral: false },
  { key: "desenli", label: "Desenli", css: "conic-gradient(#d7bfa0 0 25%, #b55068 25% 50%, #517b6f 50% 75%, #1f3154 75%)", neutral: false },
];

const TONAL_PAIRS = new Set([
  "bej|krem", "bej|kahverengi", "krem|kahverengi", "beyaz|krem",
  "siyah|gri", "beyaz|gri", "lacivert|mavi", "denim|mavi",
  "denim|lacivert", "haki|yesil", "bordo|pembe", "bej|haki",
]);

const CLASSIC_PAIRS = new Set([
  "bordo|krem", "bordo|bej", "bordo|siyah", "bordo|gri", "bordo|denim", "bordo|lacivert",
  "yesil|bej", "yesil|krem", "yesil|kahverengi", "yesil|beyaz", "yesil|denim", "yesil|siyah",
  "haki|krem", "haki|beyaz", "haki|siyah", "haki|kahverengi", "haki|denim",
  "kirmizi|siyah", "kirmizi|beyaz", "kirmizi|denim", "kirmizi|lacivert", "kirmizi|bej",
  "pembe|beyaz", "pembe|krem", "pembe|gri", "pembe|denim", "pembe|siyah", "pembe|kahverengi",
  "sari|lacivert", "sari|denim", "sari|beyaz", "sari|siyah", "sari|gri", "sari|kahverengi",
  "mor|krem", "mor|beyaz", "mor|siyah", "mor|gri", "mor|denim",
  "turuncu|denim", "turuncu|lacivert", "turuncu|beyaz", "turuncu|krem", "turuncu|kahverengi", "turuncu|siyah",
  "mavi|beyaz", "mavi|krem", "mavi|bej", "mavi|kahverengi", "mavi|gri", "mavi|siyah",
]);

const CLASH_PAIRS = new Set([
  "kirmizi|mor", "kirmizi|yesil", "kirmizi|pembe", "kirmizi|turuncu",
  "turuncu|pembe", "turuncu|mor", "sari|pembe", "yesil|mor", "desenli|desenli",
]);

const SLOT_ORDER = ["elbise", "ust", "alt", "dis_giyim", "ayakkabi", "canta_aksesuar"];
const CAT_MAP = Object.fromEntries(CATEGORIES.map((c) => [c.key, c]));
const COLOR_MAP = Object.fromEntries(COLORS.map((c) => [c.key, c]));
const OCCASION_MAP = Object.fromEntries(OCCASIONS.map((o) => [o.key, o]));
const WARMTH_MAP = Object.fromEntries(WARMTH_LEVELS.map((w) => [w.key, w]));

// =========================================================================
// YARDIMCI HESAPLAMALAR
// =========================================================================
function getDefaultSeason() {
  const month = new Date().getMonth();
  if (month === 11 || month <= 1) return "kis";
  if (month >= 2 && month <= 4) return "ilkbahar";
  if (month >= 5 && month <= 7) return "yaz";
  return "sonbahar";
}

function daysSinceWear(isoDate) {
  if (!isoDate) return 999;
  return Math.max(0, (Date.now() - new Date(isoDate).getTime()) / 86400000);
}

function makePairKey(a, b) {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

// =========================================================================
// HAVA DURUMU SINIFLANDIRMA VE ÖNERİ KURALLARI
// =========================================================================
function describeWmoCode(code) {
  if (code === 0) return { icon: "☀️", label: "Açık" };
  if (code === 1 || code === 2) return { icon: "⛅", label: "Parçalı bulutlu" };
  if (code === 3) return { icon: "☁️", label: "Kapalı" };
  if (code === 45 || code === 48) return { icon: "🌫️", label: "Sisli" };
  if ([51, 53, 55, 56, 57].includes(code)) return { icon: "🌦️", label: "Çiseleme" };
  if ([61, 63, 65, 66, 67].includes(code)) return { icon: "🌧️", label: "Yağmurlu" };
  if ([71, 73, 75, 77, 85, 86].includes(code)) return { icon: "❄️", label: "Karlı" };
  if ([80, 81, 82].includes(code)) return { icon: "🌧️", label: "Sağanak" };
  if ([95, 96, 99].includes(code)) return { icon: "⛈️", label: "Fırtınalı" };
  return { icon: "🌤️", label: "Değişken" };
}

function tempToBucketAndSeason(effTemp, dateStr = null) {
  const month = dateStr ? new Date(dateStr + "T12:00:00").getMonth() : new Date().getMonth();
  if (effTemp <= 11) {
    return {
      temp: "soguk",
      includeOuter: true,
      season: effTemp <= 7 ? "kis" : (month >= 2 && month <= 5 ? "ilkbahar" : "sonbahar"),
    };
  }
  if (effTemp <= 21) {
    return {
      temp: "ilik",
      includeOuter: effTemp <= 17,
      season: month >= 2 && month <= 5 ? "ilkbahar" : "sonbahar",
    };
  }
  return { temp: "sicak", includeOuter: false, season: "yaz" };
}

function getWeatherRecommendation(w) {
  const base = tempToBucketAndSeason(w.apparent);
  const tips = [];
  if ([71, 73, 75, 77, 85, 86].includes(w.code) || w.apparent <= 2) {
    tips.push("Katmanlı giy; kalın dış giyim ve bot önerilir.");
  } else if ([51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 80, 81, 82, 95, 96, 99].includes(w.code) || w.precipProb >= 45) {
    tips.push(`Yağış ihtimali %${w.precipProb} — suya dayanıklı ayakkabı ve dış katman iyi olur.`);
  }
  if (w.wind >= 22) tips.push("Rüzgar belirgin; rüzgar kesen ceket/kaban rahat ettirir.");
  if (w.max - w.min >= 11) tips.push("Gün içi sıcaklık farkı yüksek; çıkarılabilir katmanlı kombin seç.");
  if (!tips.length) {
    if (w.apparent <= 11) tips.push("Serin hava — dış giyim açık bırakıldı.");
    else if (w.apparent <= 21) tips.push("Ilık ve dengeli hava — hafif katmanlar yeterli.");
    else tips.push("Sıcak hava — ince ve nefes alan parçalar öne çıkarıldı.");
  }
  return { tempBucket: base.temp, season: base.season, includeOuter: base.includeOuter, tip: tips.join(" ") };
}

// =========================================================================
// UYUM HAFIZASI PUANLAMA FONKSİYONLARI
// =========================================================================
function getDerivedLikedSets(logEntries = [], itemLookup = () => null) {
  const likedItemPairs = new Set();
  const likedColorPairs = new Set();
  for (const entry of logEntries) {
    if (!entry.is_worn && !entry.is_favorite) continue;
    const ids = Array.isArray(entry.item_ids) ? entry.item_ids : [];
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        likedItemPairs.add(makePairKey(ids[i], ids[j]));
        const a = itemLookup(ids[i]);
        const b = itemLookup(ids[j]);
        if (a && b && a.color && b.color) {
          likedColorPairs.add(makePairKey(a.color, b.color));
        }
      }
    }
  }
  return { likedItemPairs, likedColorPairs };
}

function getDislikedSets(feedback = null) {
  const fb = feedback || {};
  return {
    items: new Set((fb.dislikedItemPairs || []).map((r) => r.key)),
    colors: new Set((fb.dislikedColorPairs || []).map((r) => r.key)),
  };
}

function pairFeedbackBonus(itemA, itemB, dislikedSets, likedSets) {
  if (!itemA || !itemB) return 0;
  let delta = 0;
  const iKey = makePairKey(itemA.id, itemB.id);
  if (dislikedSets.items.has(iKey)) delta -= 22;
  else if (likedSets.likedItemPairs.has(iKey)) delta += 4;

  if (itemA.color && itemB.color) {
    const cKey = makePairKey(itemA.color, itemB.color);
    if (dislikedSets.colors.has(cKey)) delta -= 14;
    else if (likedSets.likedColorPairs.has(cKey)) delta += 2;
  }
  return delta;
}

// =========================================================================
// KOMBİN VE RENK UYUMU MOTORU
// =========================================================================
function colorHarmonyScore(colorA, colorB) {
  if (!colorA || !colorB) return 0;
  if (colorA === "desenli" && colorB === "desenli") return -14;
  const key = makePairKey(colorA, colorB);
  if (CLASH_PAIRS.has(key)) return -9;
  if (TONAL_PAIRS.has(key)) return 9;
  if (CLASSIC_PAIRS.has(key)) return 8;
  if (colorA === colorB) {
    return colorA === "siyah" || colorA === "beyaz" || colorA === "krem" ? 7 : 5;
  }
  const metaA = COLOR_MAP[colorA];
  const metaB = COLOR_MAP[colorB];
  if ((metaA && metaA.neutral) && (metaB && metaB.neutral)) {
    if (key === "lacivert|siyah" || key === "kahverengi|siyah") return 1;
    return 7;
  }
  if ((metaA && metaA.neutral) || (metaB && metaB.neutral)) return 6;
  return -2;
}

function itemContextScore(item, ctx, isOuter = false) {
  let score = 0;
  const days = daysSinceWear(item.last_worn_at);
  if (days >= 900) score += 4;
  else if (days < 1) score -= 10;
  else if (days <= 3) score -= 7;
  else if (days <= 7) score -= 3;
  else if (days >= 14) score += 3;

  if (ctx.season !== "tumu") {
    score += (item.seasons || []).includes(ctx.season) ? 6 : -14;
  }
  if (ctx.occasion !== "tumu") {
    score += (item.occasions || []).includes(ctx.occasion) ? 6 : -10;
  }

  if (item.category !== "canta_aksesuar" && item.category !== "ayakkabi") {
    if (ctx.temp === "soguk") {
      if (item.warmth === 3) score += 5;
      else if (item.warmth === 2) score += 2;
      else score += isOuter ? -6 : -4;
    } else if (ctx.temp === "ilik") {
      if (item.warmth === 2) score += 5;
      else if (item.warmth === 1) score += 3;
      else score += isOuter ? 1 : -4;
    } else {
      if (item.warmth === 1) score += 5;
      else if (item.warmth === 2) score += 0;
      else score -= 8;
    }
  }
  return score;
}

function pickWeightedTop(scoredList, topN = 6) {
  if (!scoredList.length) return null;
  scoredList.sort((a, b) => b.score - a.score);
  const pool = scoredList.slice(0, Math.min(topN, scoredList.length));
  const minScore = pool[pool.length - 1].score;
  const weights = pool.map((p) => Math.max(1, p.score - minScore + 2));
  const total = weights.reduce((s, w) => s + w, 0);
  let r = Math.random() * total;
  for (let i = 0; i < pool.length; i++) {
    r -= weights[i];
    if (r <= 0) return pool[i].value;
  }
  return pool[0].value;
}

function buildStyleNote(outfit, ctx) {
  const selected = SLOT_ORDER.map((k) => outfit[k]).filter(Boolean);
  if (!selected.length) return "";
  const colors = [...new Set(selected.map((i) => i.color))];
  const notes = [];

  if (colors.length >= 2) {
    const hasTonal = selected.some((a, i) =>
      selected.slice(i + 1).some((b) => TONAL_PAIRS.has(makePairKey(a.color, b.color)))
    );
    const hasClassic = selected.some((a, i) =>
      selected.slice(i + 1).some((b) => CLASSIC_PAIRS.has(makePairKey(a.color, b.color)))
    );
    const colorLabels = colors.slice(0, 3).map((c) => (COLOR_MAP[c] ? COLOR_MAP[c].label.toLowerCase() : c));
    if (hasTonal) notes.push(`Tonal uyum: ${colorLabels.join(" + ")}`);
    else if (hasClassic) notes.push(`Klasik kontrast: ${colorLabels.join(" + ")}`);
    else if (colors.every((c) => COLOR_MAP[c] && COLOR_MAP[c].neutral)) {
      notes.push(`Sade nötr palet: ${colorLabels.join(" + ")}`);
    } else notes.push(`Ton dengesi: ${colorLabels.join(" + ")}`);
  }

  const freshItem = selected.find((i) => daysSinceWear(i.last_worn_at) >= 14);
  if (freshItem) notes.push(`uzun süredir giyilmeyen "${freshItem.name}" öne çıkarıldı`);
  if (ctx.temp === "soguk" && outfit.dis_giyim) notes.push("soğuk hava için katmanlı");
  else if (ctx.occasion !== "tumu" && OCCASION_MAP[ctx.occasion]) {
    notes.push(`${OCCASION_MAP[ctx.occasion].label.toLowerCase()} ortamına uygun`);
  }
  return notes.join(" · ");
}

function computeOutfitFromPool(sourcePool, ctx, options = {}) {
  const dislikedSets = options.dislikedSets || getDislikedSets();
  const likedSets = options.likedSets || getDerivedLikedSets();
  const itemLookup = options.itemLookup || ((id) => sourcePool.find((i) => i.id === id) || null);
  const repeatPenalties = options.repeatPenalties || {};
  const localLocks = options.locks || {};
  const mode = options.mode || "ust_alt";

  function getPool(category, isOuter = false) {
    const lockId = localLocks[category];
    if (lockId) {
      const found = sourcePool.find((i) => i.id === lockId) || itemLookup(lockId);
      if (found) return [found];
    }
    const pool = sourcePool.filter((i) => i.category === category);
    if (!pool.length) return [];
    const scored = pool.map((item) => ({
      item,
      score: itemContextScore(item, ctx, isOuter) - (repeatPenalties[item.id] || 0) + Math.random() * 1.6,
    }));
    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, 24).map((e) => e.item);
  }

  const next = { elbise: null, ust: null, alt: null, dis_giyim: null, ayakkabi: null, canta_aksesuar: null, styleNote: "" };
  const dressPool = getPool("elbise");
  const topPool = getPool("ust");
  const bottomPool = getPool("alt");

  let useDress = mode === "elbise";
  if (mode === "oto") {
    if (localLocks.elbise) useDress = true;
    else if (localLocks.ust || localLocks.alt) useDress = false;
    else if (dressPool.length && (!topPool.length || !bottomPool.length || Math.random() < 0.28)) useDress = true;
    else useDress = false;
  }

  if (useDress) {
    next.elbise = pickWeightedTop(
      dressPool.map((item) => ({ value: item, score: itemContextScore(item, ctx) - (repeatPenalties[item.id] || 0) })), 6
    );
  } else if (topPool.length && bottomPool.length) {
    const pairs = [];
    for (const t of topPool) {
      const tScore = itemContextScore(t, ctx) - (repeatPenalties[t.id] || 0);
      for (const b of bottomPool) {
        const bScore = itemContextScore(b, ctx) - (repeatPenalties[b.id] || 0);
        pairs.push({
          value: { ust: t, alt: b },
          score: tScore + bScore + colorHarmonyScore(t.color, b.color) + pairFeedbackBonus(t, b, dislikedSets, likedSets),
        });
      }
    }
    const bestPair = pickWeightedTop(pairs, 8);
    if (bestPair) { next.ust = bestPair.ust; next.alt = bestPair.alt; }
  } else {
    next.ust = topPool[0] || null;
    next.alt = bottomPool[0] || null;
  }

  const coreItems = [next.elbise, next.ust, next.alt].filter(Boolean);

  function pickCompanion(category, isOuter = false) {
    const pool = getPool(category, isOuter);
    if (!pool.length) return null;
    const scored = pool.map((cand) => {
      let s = itemContextScore(cand, ctx, isOuter) - (repeatPenalties[cand.id] || 0);
      for (const cItem of coreItems) {
        s += colorHarmonyScore(cand.color, cItem.color) * 0.7;
        s += pairFeedbackBonus(cand, cItem, dislikedSets, likedSets) * 0.85;
      }
      return { value: cand, score: s };
    });
    return pickWeightedTop(scored, 5);
  }

  if (ctx.includeOuter || localLocks.dis_giyim) {
    if (ctx.temp !== "sicak" || localLocks.dis_giyim) next.dis_giyim = pickCompanion("dis_giyim", true);
  }
  next.ayakkabi = pickCompanion("ayakkabi", false);
  if (next.ayakkabi) coreItems.push(next.ayakkabi);
  if (ctx.includeAcc || localLocks.canta_aksesuar) {
    next.canta_aksesuar = pickCompanion("canta_aksesuar", false);
  }

  next.styleNote = buildStyleNote(next, ctx);
  return next;
}
