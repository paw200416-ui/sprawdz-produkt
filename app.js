(() => {
"use strict";
const $ = s => document.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const API = "https://world.openfoodfacts.org/api/v2/product/";
const FIELDS = ["code","product_name","product_name_pl","generic_name_pl","brands","quantity","image_front_small_url","image_front_url",
  "nutriscore_grade","nova_group","ecoscore_grade","environmental_score_grade","countries_tags","origins","manufacturing_places",
  "allergens_tags","traces_tags","additives_tags","ingredients_text_pl","ingredients_text","ingredients_analysis_tags",
  "nutriments","nutrient_levels","labels_tags","categories_tags","emb_codes","owner","lang"].join(",");
const HKEY = "sp_history_v1", HMAX = 100;

/* ---------- nawigacja ---------- */
let current = "scan", prevView = "scan";
function show(view) {
  if (view !== "result") prevView = view;
  document.querySelectorAll(".view").forEach(v => v.classList.toggle("active", v.id === "view-" + view));
  document.querySelectorAll(".tabbar button").forEach(b => b.classList.toggle("active", b.dataset.view === (view === "result" ? prevView : view)));
  if (view !== "scan") stopScan();
  if (view === "history") renderHistory();
  current = view;
  window.scrollTo(0, 0);
}
document.querySelectorAll(".tabbar button").forEach(b => b.addEventListener("click", () => show(b.dataset.view)));
$("#btn-back").addEventListener("click", () => show(prevView));

/* ---------- podpowiedź instalacji ---------- */
const isStandalone = window.navigator.standalone === true || matchMedia("(display-mode: standalone)").matches;
const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
if (isIOS && !isStandalone && !localStorage.getItem("sp_hint_closed")) $("#install-hint").hidden = false;
$("#install-hint-close").addEventListener("click", () => { $("#install-hint").hidden = true; localStorage.setItem("sp_hint_closed", "1"); });

/* ---------- skaner ---------- */
let stream = null, detector = null, loopTimer = null, busy = false;
const video = $("#video"), scanner = $("#scanner"), status = $("#scanner-status"), btnScan = $("#btn-scan");

function getDetector() {
  if (detector) return detector;
  const api = window.BarcodeDetectionAPI;
  api.prepareZXingModule({
    overrides: { locateFile: (path, prefix) => path.endsWith(".wasm") ? new URL("vendor/" + path, location.href).href : prefix + path },
    fireImmediately: true
  });
  detector = new api.BarcodeDetector({ formats: ["ean_13", "ean_8", "upc_a", "upc_e"] });
  return detector;
}

let track = null, cams = [], camIdx = -1, zoomLevels = [], torchOn = false;
const canvas = document.createElement("canvas");
const ctx2d = canvas.getContext("2d", { willReadFrequently: true });
const controls = $("#scan-controls"), hintEl = $("#scan-hint");

async function openCamera(deviceId) {
  const base = { width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30 } };
  const video = deviceId ? { ...base, deviceId: { exact: deviceId } } : { ...base, facingMode: { ideal: "environment" } };
  return navigator.mediaDevices.getUserMedia({ audio: false, video });
}

async function tune() {
  const caps = (track.getCapabilities && track.getCapabilities()) || {};
  const adv = {};
  if (Array.isArray(caps.focusMode) && caps.focusMode.includes("continuous")) adv.focusMode = "continuous";
  // przybliżenie: telefon można trzymać dalej, a aparat wtedy łapie ostrość (ważne na iPhone Pro)
  zoomLevels = [];
  if (caps.zoom && caps.zoom.max > 1) {
    const zmin = caps.zoom.min || 1;
    zoomLevels = [1, 1.5, 2, 3].filter(z => z >= zmin && z <= caps.zoom.max);
    adv.zoom = Math.min(2, caps.zoom.max);
  }
  if (Object.keys(adv).length) { try { await track.applyConstraints({ advanced: [adv] }); } catch (_) {} }
  renderControls(caps);
}

function renderControls(caps) {
  const cur = (track.getSettings && track.getSettings().zoom) || 1;
  let html = "";
  if (zoomLevels.length > 1) html += zoomLevels.map(z => `<button class="ctl ${Math.abs(z - cur) < .05 ? "on" : ""}" data-zoom="${z}">${String(z).replace(".", ",")}×</button>`).join("");
  if (caps.torch) html += `<button class="ctl ${torchOn ? "on" : ""}" data-torch="1" aria-label="Latarka">🔦</button>`;
  if (cams.length > 1) html += `<button class="ctl" data-cam="1" aria-label="Zmień aparat">🔄</button>`;
  controls.innerHTML = html;
  controls.hidden = !html;
}

controls.addEventListener("click", async e => {
  const b = e.target.closest("button"); if (!b || !track) return;
  e.stopPropagation();
  if (b.dataset.zoom) { try { await track.applyConstraints({ advanced: [{ zoom: +b.dataset.zoom }] }); } catch (_) {} }
  if (b.dataset.torch) { torchOn = !torchOn; try { await track.applyConstraints({ advanced: [{ torch: torchOn }] }); } catch (_) { torchOn = false; } }
  if (b.dataset.cam) { camIdx = (camIdx + 1) % cams.length; await restartWith(cams[camIdx].deviceId); return; }
  renderControls((track.getCapabilities && track.getCapabilities()) || {});
});

// dotknięcie obrazu = ponowne ustawienie ostrości
scanner.addEventListener("click", async e => {
  if (!track || e.target.closest("#scan-controls")) return;
  const caps = (track.getCapabilities && track.getCapabilities()) || {};
  const r = video.getBoundingClientRect();
  const pt = { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
  const tries = [];
  if (Array.isArray(caps.focusMode) && caps.focusMode.includes("single-shot")) tries.push({ focusMode: "single-shot", pointsOfInterest: [pt] });
  if (Array.isArray(caps.focusMode) && caps.focusMode.includes("continuous")) tries.push({ focusMode: "continuous" });
  for (const t of tries) { try { await track.applyConstraints({ advanced: [t] }); } catch (_) {} }
  scanner.classList.remove("tap"); void scanner.offsetWidth; scanner.classList.add("tap");
});

async function restartWith(deviceId) {
  if (stream) stream.getTracks().forEach(t => t.stop());
  try { stream = await openCamera(deviceId); } catch (_) { stream = await openCamera(); }
  track = stream.getVideoTracks()[0];
  torchOn = false;
  video.srcObject = stream;
  try { await video.play(); } catch (_) {}
  await tune();
}

async function startScan() {
  status.textContent = "";
  try {
    stream = await openCamera(localStorage.getItem("sp_cam") || null);
  } catch (e) {
    try { localStorage.removeItem("sp_cam"); stream = await openCamera(); }
    catch (e2) {
      status.textContent = "Brak dostępu do aparatu. Zezwól na aparat w Ustawieniach albo wpisz numer poniżej.";
      return;
    }
  }
  track = stream.getVideoTracks()[0];
  video.srcObject = stream;
  try { await video.play(); } catch (_) {}
  scanner.classList.add("on");
  hintEl.hidden = false;
  btnScan.textContent = "Zatrzymaj skaner";
  btnScan.classList.remove("primary");
  try {
    cams = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === "videoinput" && !/front|przedni|facetime/i.test(d.label));
    const curId = track.getSettings && track.getSettings().deviceId;
    camIdx = Math.max(0, cams.findIndex(c => c.deviceId === curId));
  } catch (_) { cams = []; }
  await tune();
  status.textContent = "Ładowanie skanera…";
  try { getDetector(); } catch (e) { status.textContent = "Nie udało się uruchomić skanera."; return; }
  let firstOk = false, frame = 0;
  const tick = async () => {
    if (!stream) return;
    if (!busy && video.readyState >= 2 && video.videoWidth) {
      busy = true;
      try {
        // co drugą klatkę skanujemy środek obrazu (powiększony), co drugą cały obraz
        const vw = video.videoWidth, vh = video.videoHeight;
        let src = video;
        if (frame++ % 2 === 0) {
          const cw = Math.round(vw * 0.8), ch = Math.round(vh * 0.5);
          canvas.width = cw; canvas.height = ch;
          ctx2d.drawImage(video, (vw - cw) / 2, (vh - ch) / 2, cw, ch, 0, 0, cw, ch);
          src = canvas;
        }
        const res = await detector.detect(src);
        if (!firstOk) { firstOk = true; status.textContent = ""; }
        const hit = res.find(r => /^\d{8,14}$/.test(r.rawValue.replace(/\D/g, "")));
        if (hit) {
          const code = hit.rawValue.replace(/\D/g, "");
          if (navigator.vibrate) navigator.vibrate(60);
          const curId = track && track.getSettings && track.getSettings().deviceId;
          if (cams.length > 1 && curId) localStorage.setItem("sp_cam", curId);
          stopScan();
          openProduct(code);
          busy = false;
          return;
        }
      } catch (e) {
        if (!firstOk) status.textContent = "Ładowanie skanera…";
      }
      busy = false;
    }
    loopTimer = setTimeout(tick, 60);
  };
  tick();
}
function stopScan() {
  clearTimeout(loopTimer); loopTimer = null;
  if (stream) { stream.getTracks().forEach(t => t.stop()); stream = null; }
  track = null; torchOn = false;
  video.srcObject = null;
  scanner.classList.remove("on");
  controls.hidden = true; hintEl.hidden = true;
  status.textContent = "";
  btnScan.textContent = "Włącz skaner";
  btnScan.classList.add("primary");
}
btnScan.addEventListener("click", () => stream ? stopScan() : startScan());
document.addEventListener("visibilitychange", () => { if (document.hidden) stopScan(); });

$("#manual-form").addEventListener("submit", e => {
  e.preventDefault();
  const code = $("#manual-code").value.replace(/\D/g, "");
  if (code.length < 8) { $("#manual-code").focus(); return; }
  $("#manual-code").blur();
  stopScan();
  openProduct(code);
});

/* ---------- pobieranie produktu ---------- */
async function openProduct(code, cached) {
  show("result");
  const box = $("#result");
  if (cached) { renderProduct(box, cached, code, true); }
  else box.innerHTML = `<div class="loading"><div class="spinner"></div>Szukam produktu ${esc(code)}…</div>`;
  try {
    const r = await fetch(`${API}${encodeURIComponent(code)}.json?fields=${FIELDS}&lc=pl`, { headers: { "Accept": "application/json" } });
    const data = await r.json().catch(() => ({}));
    if (!data.product || data.status === 0) {
      const m = /different product type: (\w+)/.exec(data.status_verbose || "");
      const host = m && OTHER_DB[m[1]];
      if (host) {
        try {
          const r2 = await fetch(`https://${host[0]}/api/v2/product/${encodeURIComponent(code)}.json?fields=${FIELDS}&lc=pl`);
          const d2 = await r2.json();
          if (d2.product) { d2.product._type = host[1]; saveHistory(code, d2.product); if (current === "result") renderProduct(box, d2.product, code, false); return; }
        } catch (_) {}
      }
      if (!cached) renderNotFound(box, code);
      return;
    }
    saveHistory(code, data.product);
    if (current === "result") renderProduct(box, data.product, code, false);
  } catch (e) {
    if (cached) return;
    const h = loadHistory().find(x => x.code === code);
    if (h) renderProduct(box, h.p, code, true);
    else box.innerHTML = `<div class="card center"><p><b>Brak internetu</b></p><p class="muted">Nie udało się pobrać danych. Spróbuj ponownie, gdy będziesz mieć zasięg.</p><button class="btn primary" id="retry">Spróbuj ponownie</button></div>`;
    const rb = $("#retry"); if (rb) rb.onclick = () => openProduct(code);
  }
}

/* ---------- pomocnicze ---------- */
const OTHER_DB = {
  beauty: ["world.openbeautyfacts.org", "Kosmetyk"],
  petfood: ["world.openpetfoodfacts.org", "Karma dla zwierząt"],
  product: ["world.openproductsfacts.org", "Produkt nie spożywczy"]
};
const MKEY = "sp_manual_v1";
const loadManual = () => { try { return JSON.parse(localStorage.getItem(MKEY)) || {}; } catch (_) { return {}; } };

// Szacunkowy Nutri-Score (algorytm z 2017 r.) liczony z wartości na 100 g.
// Używany tylko, gdy w bazie nie ma oficjalnej oceny.
function estimateNutri(p, code) {
  const n = Object.assign({}, p.nutriments || {}, loadManual()[code] || {});
  const g = k => { const v = n[k + "_100g"]; return v === undefined || v === null || v === "" || isNaN(+v) ? null : +v; };
  const kcal = g("energy-kcal");
  const kj = g("energy-kj") ?? (kcal != null ? kcal * 4.184 : g("energy"));
  const sugar = g("sugars"), sat = g("saturated-fat");
  const salt = g("salt") ?? (g("sodium") != null ? g("sodium") * 2.5 : null);
  const missing = [];
  if (kj == null) missing.push("kalorie"); if (sugar == null) missing.push("cukry");
  if (sat == null) missing.push("tłuszcze nasycone"); if (salt == null) missing.push("sól");
  if (missing.length) return { missing };
  const fiber = g("fiber"), prot = g("proteins");
  const fv = g("fruits-vegetables-legumes-estimate-from-ingredients") ?? g("fruits-vegetables-nuts-estimate-from-ingredients") ?? 0;
  const pts = (v, th) => th.filter(t => v > t).length;
  const sod = salt * 400;
  const cats = p.categories_tags || [];
  const isBev = cats.includes("en:beverages") && !cats.some(c => /milk|dairies|dairy|yogurt/.test(c));
  let grade;
  if (isBev) {
    if (cats.includes("en:waters") && kj < 1 && sugar === 0) grade = "a";
    else {
      const N = pts(kj, [0, 30, 60, 90, 120, 150, 180, 210, 240, 270]) + pts(sugar, [0, 1.5, 3, 4.5, 6, 7.5, 9, 10.5, 12, 13.5]) +
        pts(sat, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]) + pts(sod, [90, 180, 270, 360, 450, 540, 630, 720, 810, 900]);
      const P = (fv > 80 ? 10 : fv > 60 ? 4 : fv > 40 ? 2 : 0) + pts(fiber || 0, [0.9, 1.9, 2.8, 3.7, 4.7]) + pts(prot || 0, [1.6, 3.2, 4.8, 6.4, 8]);
      const sc = N - P;
      grade = sc <= 1 ? "b" : sc <= 5 ? "c" : sc <= 9 ? "d" : "e";
    }
  } else {
    const N = pts(kj, [335, 670, 1005, 1340, 1675, 2010, 2345, 2680, 3015, 3350]) + pts(sugar, [4.5, 9, 13.5, 18, 22.5, 27, 31, 36, 40, 45]) +
      pts(sat, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]) + pts(sod, [90, 180, 270, 360, 450, 540, 630, 720, 810, 900]);
    const fvp = fv > 80 ? 5 : fv > 60 ? 2 : fv > 40 ? 1 : 0;
    const fib = pts(fiber || 0, [0.9, 1.9, 2.8, 3.7, 4.7]), pr = pts(prot || 0, [1.6, 3.2, 4.8, 6.4, 8]);
    const sc = (N >= 11 && fvp < 5) ? N - fib - fvp : N - fib - fvp - pr;
    grade = sc <= -1 ? "a" : sc <= 2 ? "b" : sc <= 10 ? "c" : sc <= 18 ? "d" : "e";
  }
  return { grade, partial: fiber == null || prot == null };
}
const stripTag = t => String(t).replace(/^[a-z]{2}:/, "");
function countryName(tag) {
  const k = stripTag(tag);
  return PL.countries[k] || k.replace(/-/g, " ").replace(/^\w/, c => c.toUpperCase());
}
function gs1Country(code) {
  if (code.length === 12) return "USA / Kanada";
  if (code.length < 8) return null;
  const p = parseInt(code.slice(0, 3), 10);
  if (p >= 200 && p <= 299) return "kod wewnętrzny sklepu";
  if (p === 977) return "czasopismo"; if (p === 978 || p === 979) return "książka";
  const hit = PL.gs1.find(([a, b]) => p >= a && p <= b);
  return hit ? hit[2] : null;
}
function verdict(ns, nova) {
  if (ns === "a" || ns === "b") {
    if (nova === 4) return ["v-ok", "👍", "Niezły wybór", "Dobre wartości odżywcze, ale produkt jest mocno przetworzony."];
    return ["v-good", "✅", "Dobry wybór", "Dobre wartości odżywcze."];
  }
  if (ns === "c") return ["v-mid", "⚠️", "Umiarkowanie zdrowy", "Jedz z umiarem."];
  if (ns === "d" || ns === "e") return ["v-bad", "⛔", "Jedz rzadko", "Dużo cukru, soli lub tłuszczu w stosunku do wartości odżywczych."];
  if (nova === 4) return ["v-mid", "⚠️", "Produkt ultraprzetworzony", "Brak oceny Nutri-Score, ale produkt jest mocno przetworzony."];
  if (nova === 1) return ["v-good", "✅", "Nieprzetworzony", "Brak oceny Nutri-Score, ale to żywność nieprzetworzona."];
  return ["v-unk", "❔", "Brak oceny zdrowotnej", "W bazie brakuje danych, żeby ocenić produkt."];
}
const fmt = n => (Math.round(n * 10) / 10).toLocaleString("pl-PL");
const ecoGrade = g => { g = String(g || "").toLowerCase(); return ["a-plus","a","b","c","d","e","f"].includes(g) ? g : null; };
const ecoLabel = g => g === "a-plus" ? "A+" : g.toUpperCase();
const ecoCls = g => g === "a-plus" ? "a" : g === "f" ? "e" : g;
const grade = g => { g = String(g || "").toLowerCase(); return "abcde".includes(g) && g.length === 1 ? g : null; };

function renderProduct(box, p, code, offline) {
  const rawP = p;
  const name = p.product_name_pl || p.product_name || p.generic_name_pl || "Produkt bez nazwy";
  const official = grade(p.nutriscore_grade);
  const est = official || p._type ? null : estimateNutri(p, code);
  const ns = official || (est && est.grade) || null;
  const manualVals = loadManual()[code];
  if (manualVals) p = { ...p, nutriments: { ...manualVals, ...(p.nutriments || {}) } };
  const nova = parseInt(p.nova_group, 10) || null;
  const eco = ecoGrade(p.environmental_score_grade || p.ecoscore_grade);
  let [vc, ve, vt, vd] = verdict(ns, nova);
  if (p._type) [vc, ve, vt, vd] = ["v-unk", "🧴", p._type, "To nie jest żywność, więc nie ma oceny zdrowotnej."];
  else if (!official && ns) vd += " Ocena szacunkowa, wyliczona z wartości odżywczych" + (manualVals ? " wpisanych przez Ciebie." : ".");
  const addN = (p.additives_tags || []).length;
  if (!p._type && addN >= 5) vd += ` Zawiera dużo dodatków E (${addN}).`;
  const img = p.image_front_url || p.image_front_small_url;
  const sub = [p.brands, p.quantity].filter(Boolean).map(esc).join(" · ");

  const allergens = (p.allergens_tags || []).map(t => PL.allergens[stripTag(t)] || stripTag(t));
  const traces = (p.traces_tags || []).map(t => PL.allergens[stripTag(t)] || stripTag(t)).filter(t => !allergens.includes(t));
  const additives = (p.additives_tags || []).map(t => stripTag(t).toUpperCase());
  const an = p.ingredients_analysis_tags || [];
  const diet = [];
  if (an.includes("en:vegan")) diet.push(["good", "🌱 Wegański"]);
  else if (an.includes("en:non-vegan")) diet.push(["", "Niewegański"]);
  if (an.includes("en:vegetarian") && !an.includes("en:vegan")) diet.push(["good", "🥕 Wegetariański"]);
  else if (an.includes("en:non-vegetarian")) diet.push(["", "Niewegetariański"]);
  if (an.includes("en:palm-oil")) diet.push(["warn", "Zawiera olej palmowy"]);
  else if (an.includes("en:palm-oil-free")) diet.push(["good", "Bez oleju palmowego"]);
  else if (an.includes("en:may-contain-palm-oil")) diet.push(["mid", "Może zawierać olej palmowy"]);
  const labels = p.labels_tags || [];
  if (labels.some(l => /organic|bio|eu-organic/.test(l))) diet.push(["good", "🌿 Ekologiczny (BIO)"]);
  if (labels.some(l => /gluten-free/.test(l))) diet.push(["good", "Bez glutenu"]);

  const sold = (p.countries_tags || []).map(countryName);
  const gs1 = gs1Country(code);
  const nm = p.nutriments || {}, lv = p.nutrient_levels || {};
  const nutRows = PL.nutrients.map(([k, label, unit, lk]) => {
    const v = nm[k + "_100g"];
    if (v === undefined || v === null || v === "") return "";
    const level = lk ? lv[lk] : null;
    return `<div class="nut-row"><span class="dot ${level || ""}" ${lk ? "" : 'style="visibility:hidden"'}></span><span class="name">${label}</span><span class="amt">${fmt(+v)} ${unit}</span><span class="lvl">${level ? PL.levels[level] || "" : ""}</span></div>`;
  }).join("");
  const ingredients = p.ingredients_text_pl || p.ingredients_text;

  const kv = (k, v, note) => v ? `<li><span class="k">${k}</span><span class="v">${esc(v)}${note ? `<span class="note">${note}</span>` : ""}</span></li>` : "";
  const origin = [
    kv("Pochodzenie składników", p.origins),
    kv("Miejsce produkcji", p.manufacturing_places, "wg Open Food Facts"),
    kv("Zakład produkcyjny", embCountry(p.emb_codes), "z kodu zakładu na opakowaniu"),
    kv("Kraj kodu kreskowego", gs1, "gdzie firma zarejestrowała kod"),
    kv("Sprzedawany w", sold.slice(0, 6).join(", ") + (sold.length > 6 ? ` i ${sold.length - 6} innych` : ""))
  ].join("");

  box.classList.toggle("nonfood", !!p._type);
  box.innerHTML = `
    ${offline ? '<p class="muted small center">Dane z historii (offline)</p>' : ""}
    <div class="card product-head">
      ${img ? `<img src="${esc(img)}" alt="" loading="lazy">` : '<div class="ph">🛒</div>'}
      <div><h2>${esc(name)}</h2><div class="sub">${sub}</div><div class="sub small">Kod: ${esc(code)}</div></div>
    </div>
    <div class="verdict ${vc}"><span class="big-emoji">${ve}</span><div>${vt}<small>${vd}</small></div></div>
    <div id="safety-box"></div>
    ${missingCard(p, code, ns, nova, est)}
    <div class="scores food-only">
      <div class="score"><div class="lbl">Nutri-Score</div><div class="val ${ns ? "g-" + ns : ""}">${ns ? (official ? "" : "≈") + ns.toUpperCase() : "?"}</div><div class="desc">${ns ? (official ? PL.nutriscore[ns] : "szacunkowa") : "brak danych"}</div></div>
      <div class="score"><div class="lbl">NOVA</div><div class="val ${nova ? "n-" + nova : ""}">${nova || "?"}</div><div class="desc">${nova ? PL.nova[nova] : "brak danych"}</div></div>
      <div class="score"><div class="lbl">Eko</div><div class="val ${eco ? "g-" + ecoCls(eco) : ""}">${eco ? ecoLabel(eco) : "?"}</div><div class="desc">${eco ? PL.eco[eco] : "brak danych"}</div></div>
    </div>
    <div class="section-title">Pochodzenie</div>
    <div class="card"><ul class="kv">${origin || '<li><span class="muted">Brak danych o kraju</span></li>'}</ul></div>
    ${p._type ? "" : '<div class="section-title">Czy to polska firma?</div><div class="card" id="pola-box"><p class="muted small" style="margin:0">Sprawdzam w aplikacji Pola…</p></div>'}
    <div class="section-title food-only">Alergeny</div>
    <div class="card food-only">
      ${allergens.length ? `<div class="chips">${allergens.map(a => `<span class="chip warn">${esc(a)}</span>`).join("")}</div>` : '<p class="muted" style="margin:0">Brak alergenów w bazie. Przy alergii sprawdź etykietę.</p>'}
      ${traces.length ? `<p class="muted small" style="margin:12px 0 6px">Może zawierać:</p><div class="chips">${traces.map(a => `<span class="chip mid">${esc(a)}</span>`).join("")}</div>` : ""}
    </div>
    ${diet.length ? `<div class="section-title">Dieta</div><div class="card"><div class="chips">${diet.map(([c, t]) => `<span class="chip ${c}">${t}</span>`).join("")}</div></div>` : ""}
    ${nutRows ? `<div class="section-title">Wartości odżywcze w 100 g</div><div class="card">${nutRows}</div>` : ""}
    <div class="section-title">Dodatki (E) ${additives.length ? "· " + additives.length : ""}</div>
    <div class="card">${additives.length ? `<p class="muted small" style="margin:0 0 8px">Stuknij dodatek, żeby zobaczyć, co to jest.</p><div class="chips" id="add-chips">${additives.map(a => `<button class="chip add-chip" data-e="${esc(a.replace(/[^A-Z0-9]/g, ""))}">${esc(a)}</button>`).join("")}</div><div id="add-info"></div>` : '<p class="muted" style="margin:0">Brak dodatków w bazie.</p>'}</div>
    ${riskyCard(additives, p)}
    ${ingredients ? `<div class="section-title">Skład</div><div class="card"><p class="ingredients">${esc(ingredients)}</p>
      ${p.ingredients_text_pl ? "" : `<button class="btn secondary" id="btn-translate" style="width:100%;margin-top:12px">🌐 Przetłumacz skład na polski</button><div id="translated"></div>`}</div>` : ""}
    <p class="center"><a class="link" href="https://pl.openfoodfacts.org/produkt/${encodeURIComponent(code)}" target="_blank" rel="noopener">Zobacz w Open Food Facts</a></p>
    <div id="alt-box"></div>
    <button class="btn secondary big" id="btn-compare">⚖️ Porównaj z innym produktem</button>
    <button class="btn secondary big" data-photos="1">📷 Dodaj / popraw zdjęcia produktu</button>
    <button class="btn primary big" id="scan-again">Skanuj kolejny</button>`;
  $("#scan-again").onclick = () => { show("scan"); startScan(); };
  $("#btn-compare").onclick = () => addToCompare(code, rawP);
  box.querySelectorAll("[data-photos]").forEach(b => b.onclick = () => renderPhotoForm(box, rawP, code));
  box.querySelectorAll(".add-chip").forEach(b => b.onclick = () => showAdditive(b));
  const tb = $("#btn-translate"); if (tb) tb.onclick = () => translateIngredients(tb, ingredients, p.lang);
  if (!p._type) { loadPola(code); loadSafety(code, p); if (!offline) loadAlternatives(code, p, ns); }
  const mb = $("#btn-manual"); if (mb) mb.onclick = () => { renderManualForm(box, rawP, code); window.scrollTo(0, 0); };
}

function missingCard(p, code, ns, nova, est) {
  if (p._type) return "";
  const miss = [];
  if (!ns) miss.push(est && est.missing ? "wartości odżywczych (" + est.missing.join(", ") + ")" : "wartości odżywczych");
  if (!(p.ingredients_text_pl || p.ingredients_text)) miss.push("składu");
  if (!nova) miss.push("stopnia przetworzenia (NOVA)");
  if (!miss.length) return "";
  return `<div class="card">
    <p style="margin:0 0 6px"><b>Czego brakuje w bazie:</b> ${miss.join(", ")}.</p>
    <p class="muted small" style="margin:0 0 10px">Nie zgadujemy. Możesz przepisać wartości z etykiety (tabela „Wartości odżywcze w 100 g”), a aplikacja policzy szacunkową ocenę. Możesz też dodać zdjęcia etykiety do Open Food Facts, wtedy dane pojawią się dla wszystkich.</p>
    ${!ns || loadManual()[code] ? `<button class="btn primary" id="btn-manual" style="width:100%;margin-bottom:8px">${loadManual()[code] ? "Popraw wpisane wartości" : "Wpisz wartości z etykiety"}</button>` : ""}
    <button class="btn secondary" style="width:100%" data-photos="1">📷 Dodaj zdjęcia do Open Food Facts</button>
  </div>`;
}

function renderManualForm(box, p, code) {
  const cur = loadManual()[code] || {};
  const n = p.nutriments || {};
  const f = [["energy-kcal", "Kalorie", "kcal"], ["saturated-fat", "Tłuszcze nasycone", "g"], ["sugars", "Cukry", "g"], ["salt", "Sól", "g"], ["fiber", "Błonnik", "g"], ["proteins", "Białko", "g"]];
  box.innerHTML = `<div class="card">
    <p style="margin:0 0 4px"><b>Wpisz wartości z etykiety</b></p>
    <p class="muted small" style="margin:0 0 12px">Przepisz liczby z kolumny „w 100 g” (lub 100 ml). Pierwsze cztery są potrzebne do oceny. Dane zostają tylko na Twoim telefonie.</p>
    <form id="manual-nut" class="manual-nut">
      ${f.map(([k, l, u]) => { const v = cur[k + "_100g"] ?? n[k + "_100g"] ?? ""; return `<label><span>${l}</span><input inputmode="decimal" name="${k}" value="${esc(v)}" placeholder="—"><em>${u}</em></label>`; }).join("")}
      <button class="btn primary big" type="submit" style="margin:14px 0 0">Policz ocenę</button>
    </form>
  </div>
  <button class="btn secondary big" id="manual-cancel">Anuluj</button>`;
  $("#manual-cancel").onclick = () => renderProduct(box, p, code, false);
  $("#manual-nut").onsubmit = e => {
    e.preventDefault();
    const vals = {};
    new FormData(e.target).forEach((v, k) => { v = String(v).replace(",", ".").trim(); if (v !== "" && !isNaN(+v)) vals[k + "_100g"] = +v; });
    const all = loadManual();
    if (Object.keys(vals).length) all[code] = vals; else delete all[code];
    localStorage.setItem(MKEY, JSON.stringify(all));
    renderProduct(box, p, code, false);
  };
}

function renderNotFound(box, code) {
  box.innerHTML = `<div class="card center">
    <p style="font-size:44px;margin:8px 0">🤷</p>
    <p><b>Nie znaleziono produktu</b></p>
    <p class="muted">Kodu ${esc(code)} nie ma jeszcze w bazie Open Food Facts. Możesz go dodać przez ich stronę lub aplikację.</p>
    <a class="btn secondary" style="display:inline-block;text-decoration:none" href="https://pl.openfoodfacts.org/cgi/product.pl?type=search_or_add&code=${encodeURIComponent(code)}" target="_blank" rel="noopener">Dodaj produkt</a>
  </div>
  <button class="btn primary big" id="scan-again">Skanuj kolejny</button>`;
  $("#scan-again").onclick = () => { show("scan"); startScan(); };
}

/* ---------- kraj z kodu zakładu (np. "PL 14611601 WE") ---------- */
const EMB = {PL:"Polska",DE:"Niemcy",FR:"Francja",IT:"Włochy",ES:"Hiszpania",NL:"Holandia",BE:"Belgia",CZ:"Czechy",SK:"Słowacja",AT:"Austria",
  HU:"Węgry",LT:"Litwa",LV:"Łotwa",EE:"Estonia",DK:"Dania",SE:"Szwecja",FI:"Finlandia",IE:"Irlandia",UK:"Wielka Brytania",GB:"Wielka Brytania",
  PT:"Portugalia",GR:"Grecja",EL:"Grecja",RO:"Rumunia",BG:"Bułgaria",HR:"Chorwacja",SI:"Słowenia",CY:"Cypr",LU:"Luksemburg",MT:"Malta",UA:"Ukraina",CH:"Szwajcaria",NO:"Norwegia"};
function embCountry(emb) {
  if (!emb) return null;
  const out = new Set();
  String(emb).split(",").forEach(c => { const m = /^\s*([A-Z]{2})[\s-]/.exec(c.toUpperCase()); if (m && EMB[m[1]]) out.add(EMB[m[1]]); });
  return out.size ? [...out].join(", ") : null;
}

/* ---------- Pola: czy firma jest polska ---------- */
function deviceId() {
  let id = localStorage.getItem("sp_dev");
  if (!id) { id = (crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2)); localStorage.setItem("sp_dev", id); }
  return id;
}
async function loadPola(code) {
  const box = $("#pola-box"); if (!box) return;
  try {
    const r = await fetch(`https://www.pola-app.pl/a/v4/get_by_code?code=${encodeURIComponent(code)}&device_id=${deviceId()}`);
    const j = await r.json();
    if (!$("#pola-box")) return;
    const c = (j.companies || [])[0];
    if (!c || (c.plScore == null && !c.name)) {
      box.innerHTML = `<p class="muted" style="margin:0">Pola nie zna jeszcze producenta tego produktu.</p>`;
      return;
    }
    const yn = (v, yes, no) => v == null ? "brak danych" : v >= 100 ? `✅ ${yes}` : v <= 0 ? `❌ ${no}` : `${v}%`;
    let html = `<ul class="kv">
      <li><span class="k">Producent</span><span class="v">${esc(c.name || j.name || "")}</span></li>`;
    if (c.plScore != null) html += `
      <li><span class="k">Ocena Pola</span><span class="v"><b>${c.plScore}/100</b><span class="note">im więcej, tym bardziej polska firma</span></span></li>
      <li><span class="k">Polski kapitał</span><span class="v">${c.plCapital == null ? "brak danych" : c.plCapital + "%"}</span></li>
      <li><span class="k">Produkuje w Polsce</span><span class="v">${yn(c.plWorkers, "tak", "nie")}</span></li>
      <li><span class="k">Zarejestrowana w Polsce</span><span class="v">${yn(c.plRegistered, "tak", "nie")}</span></li>
      <li><span class="k">Bez zagranicznego koncernu</span><span class="v">${yn(c.plNotGlobEnt, "tak", "nie, część koncernu")}</span></li>`;
    html += `</ul>`;
    if (c.description) html += `<p class="muted small" style="margin:8px 0 0">${esc(c.description).slice(0, 400)}</p>`;
    html += `<p class="muted small" style="margin:8px 0 0">Źródło: <a class="link small" href="https://www.pola-app.pl" target="_blank" rel="noopener">aplikacja Pola</a> (dane z KRS, sprawdzane przez wolontariuszy).</p>`;
    box.innerHTML = html;
  } catch (_) {
    box.innerHTML = `<p class="muted" style="margin:0">Nie udało się połączyć z bazą Pola.</p>`;
  }
}

/* ---------- dodatki, na które warto uważać ---------- */
const RISKY = {
  E171: ["Dwutlenek tytanu", "Zakazany w żywności w UE od 2022 r. (EFSA nie wykluczyła szkodliwości dla DNA)."],
  E249: ["Azotyn potasu", "Konserwant mięsa. Przetworzone mięso IARC uznaje za rakotwórcze (grupa 1), m.in. przez związki powstające z azotynów."],
  E250: ["Azotyn sodu", "Konserwant mięsa. Przetworzone mięso IARC uznaje za rakotwórcze (grupa 1), m.in. przez związki powstające z azotynów."],
  E251: ["Azotan sodu", "Konserwant mięsa, w organizmie zamienia się w azotyny. EFSA zaleca ograniczanie."],
  E252: ["Azotan potasu", "Konserwant mięsa, w organizmie zamienia się w azotyny. EFSA zaleca ograniczanie."],
  E150D: ["Karmel amoniakalno-siarczynowy", "Może zawierać 4-MEI, które IARC uznaje za możliwie rakotwórcze (grupa 2B)."],
  E951: ["Aspartam", "IARC w 2023 r.: możliwie rakotwórczy (grupa 2B). WHO/JECFA uznaje go za bezpieczny w normalnych ilościach."],
  E320: ["BHA", "IARC: możliwie rakotwórczy (grupa 2B)."],
  E102: ["Tartrazyna", "Barwnik, który może mieć szkodliwy wpływ na aktywność i skupienie uwagi u dzieci (ostrzeżenie wymagane w UE)."],
  E104: ["Żółcień chinolinowa", "Barwnik, który może mieć szkodliwy wpływ na aktywność i skupienie uwagi u dzieci (ostrzeżenie wymagane w UE)."],
  E110: ["Żółcień pomarańczowa", "Barwnik, który może mieć szkodliwy wpływ na aktywność i skupienie uwagi u dzieci (ostrzeżenie wymagane w UE)."],
  E122: ["Azorubina", "Barwnik, który może mieć szkodliwy wpływ na aktywność i skupienie uwagi u dzieci (ostrzeżenie wymagane w UE)."],
  E124: ["Czerwień koszenilowa A", "Barwnik, który może mieć szkodliwy wpływ na aktywność i skupienie uwagi u dzieci (ostrzeżenie wymagane w UE)."],
  E129: ["Czerwień Allura", "Barwnik, który może mieć szkodliwy wpływ na aktywność i skupienie uwagi u dzieci (ostrzeżenie wymagane w UE)."]
};
function riskyCard(additives, p) {
  if (p._type) return "";
  const hits = additives.map(a => a.replace(/[^A-Z0-9]/g, "")).filter((a, i, arr) => RISKY[a] && arr.indexOf(a) === i);
  if (!hits.length) return "";
  return `<div class="section-title">Dodatki, na które warto uważać</div><div class="card"><ul class="kv risky">
    ${hits.map(a => `<li><span class="k"><span class="chip warn">${a}</span></span><span class="v"><b>${RISKY[a][0]}</b><span class="note">${RISKY[a][1]}</span></span></li>`).join("")}
  </ul><p class="muted small" style="margin:8px 0 0">Źródła: IARC (WHO), EFSA, rozporządzenie UE 1333/2008. Dopuszczone dodatki są legalne w dozwolonych ilościach.</p></div>`;
}

/* ---------- ostrzeżenia GIS (wycofania żywności) ---------- */
const GKEY = "sp_gis_v1", GIS = "https://www.gov.pl";
const norm = t => String(t || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/ł/g, "l");
let gisPromise = null;
function loadGis() {
  if (gisPromise) return gisPromise;
  gisPromise = (async () => {
    try { const c = JSON.parse(localStorage.getItem(GKEY)); if (c && Date.now() - c.t < 12 * 3600e3) return c; } catch (_) {}
    const items = [];
    for (let page = 1; page <= 3; page++) {
      const html = await (await fetch(`${GIS}/web/gis/ostrzezenia?page=${page}&size=10`)).text();
      const d = new DOMParser().parseFromString(html, "text/html");
      (d.querySelector("main") || d.body).querySelectorAll('a[href*="/web/gis/"]').forEach(a => {
        const title = a.textContent.trim().replace(/\s+/g, " ");
        const href = a.getAttribute("href");
        if (/ostrze|wycof|komunikat/i.test(title) && title.length > 40 && !items.some(i => i.url === href)) items.push({ title, url: href });
      });
    }
    const queue = items.slice(0, 30);
    await Promise.all(Array.from({ length: 5 }, async () => {
      while (queue.length) {
        const it = queue.shift();
        try {
          const d = new DOMParser().parseFromString(await (await fetch(GIS + it.url)).text(), "text/html");
          const art = d.querySelector("article") || d.querySelector("main") || d.body;
          it.date = ((d.querySelector(".event-date, .date, time") || {}).textContent || "").trim();
          it.text = art.textContent.replace(/\s+/g, " ").slice(0, 4000);
        } catch (_) {}
      }
    }));
    const c = { t: Date.now(), items };
    try { localStorage.setItem(GKEY, JSON.stringify(c)); } catch (_) {}
    return c;
  })().catch(e => { gisPromise = null; throw e; });
  return gisPromise;
}
function gisMatches(code, p, items) {
  const brands = String(p.brands || "").split(",").map(b => norm(b).trim()).filter(b => b.length >= 3);
  const nameWords = norm(p.product_name_pl || p.product_name).split(/[^a-z0-9]+/).filter(w => w.length >= 5);
  const res = [];
  for (const it of items) {
    const t = norm(it.title + " " + (it.text || ""));
    if (code.length >= 8 && t.includes(code)) { res.push({ it, sure: true }); continue; }
    const brandHit = brands.some(b => new RegExp("(^|[^a-z])" + b.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "([^a-z]|$)").test(t));
    const wordHits = nameWords.filter(w => t.includes(w)).length;
    if (brandHit && wordHits >= 1) res.push({ it, sure: false });
  }
  return res;
}
async function loadSafety(code, p) {
  const box = $("#safety-box"); if (!box) return;
  box.innerHTML = `<div class="card safety"><p class="muted small" style="margin:0">🛡️ Sprawdzam ostrzeżenia GIS (Sanepid)…</p></div>`;
  try {
    const g = await loadGis();
    if (!$("#safety-box")) return;
    const m = gisMatches(code, p, g.items);
    const oldest = g.items.filter(i => i.date).map(i => i.date).pop();
    if (m.length) {
      box.innerHTML = m.map(({ it, sure }) => `<div class="card safety alert">
        <p style="margin:0 0 6px"><b>${sure ? "⛔ Ten produkt jest w ostrzeżeniu GIS" : "⚠️ Możliwe ostrzeżenie GIS dla tej marki"}</b></p>
        <p class="small" style="margin:0 0 6px">${esc(it.title)}${it.date ? ` (${esc(it.date)})` : ""}</p>
        <p class="muted small" style="margin:0 0 8px">${sure ? "Kod kreskowy pasuje do ostrzeżenia." : "Pasuje marka i nazwa, ale nie kod. Sprawdź, czy numer partii i data na Twoim opakowaniu są w ostrzeżeniu."}</p>
        <a class="link" href="${GIS + esc(it.url)}" target="_blank" rel="noopener">Otwórz ostrzeżenie na gov.pl</a></div>`).join("");
    } else {
      box.innerHTML = `<div class="card safety ok"><p style="margin:0"><b>🛡️ Brak w ostrzeżeniach GIS</b></p>
        <p class="muted small" style="margin:4px 0 0">Sprawdzono ${g.items.length} ostatnich ostrzeżeń Głównego Inspektoratu Sanitarnego${oldest ? ` (od ${esc(oldest)})` : ""}. To nie gwarantuje bezpieczeństwa: sprawdź też datę ważności i czy opakowanie jest całe.</p></div>`;
    }
  } catch (_) {
    box.innerHTML = `<div class="card safety"><p class="muted small" style="margin:0">🛡️ Nie udało się sprawdzić ostrzeżeń GIS (brak połączenia z gov.pl).</p></div>`;
  }
}

/* ---------- zdrowsze zamienniki ---------- */
async function loadAlternatives(code, p, ns) {
  const box = $("#alt-box"); if (!box) return;
  const cats = (p.categories_tags || []).filter(c => c.startsWith("en:"));
  if (!cats.length || ns === "a") return;
  const better = ["a", "b", "c", "d"].filter(g => !ns || g < ns);
  if (!better.length) return;
  box.innerHTML = `<div class="section-title">Zdrowsze zamienniki</div><div class="card"><p class="muted small" style="margin:0">Szukam…</p></div>`;
  const fields = "code,product_name,product_name_pl,brands,nutriscore_grade,image_front_small_url,categories";
  const found = new Map();
  const myName = norm(p.product_name_pl || p.product_name);
  try {
    outer: for (const country of [' AND countries:"en:poland"', ""]) {
      for (const cat of cats.slice(-3).reverse()) {
        const q = `categories:"${cat}"${country} AND nutriscore_grade:(${better.join(" OR ")})`;
        const j = await (await fetch(`https://search.openfoodfacts.org/search?q=${encodeURIComponent(q)}&page_size=12&sort_by=-unique_scans_n&fields=${fields}`)).json();
        (j.hits || []).forEach(x => {
          const nm = x.product_name_pl || x.product_name;
          if (x.code && x.code !== code && grade(x.nutriscore_grade) && nm && norm(nm) !== myName && (x.categories || []).includes(cat) && (x.categories || []).filter(c => cats.includes(c)).length >= Math.ceil(cats.length * 0.6)) {
            x.brands = (Array.isArray(x.brands) ? x.brands : String(x.brands || "").split(",")).map(b => String(b).replace(/^xx:/, "").trim()).filter(Boolean).join(", ");
            found.set(x.code, x);
          }
        });
        if (found.size >= 4) break outer;
      }
    }
  } catch (_) {}
  if (!$("#alt-box")) return;
  const list = [...found.values()].sort((a, b) => a.nutriscore_grade.localeCompare(b.nutriscore_grade)).slice(0, 6);
  lastAlts = { code, list };
  if (!list.length) { box.innerHTML = ""; return; }
  box.innerHTML = `<div class="section-title">Zdrowsze zamienniki</div><ul class="list card">${list.map(x => `
    <li data-code="${esc(x.code)}">${x.image_front_small_url ? `<img src="${esc(x.image_front_small_url)}" alt="" loading="lazy">` : '<div class="ph">🛒</div>'}
      <div class="t"><b>${esc(x.product_name_pl || x.product_name)}</b><span>${esc(x.brands || "")}</span></div>
      <button class="ctl-cmp" data-cmp="${esc(x.code)}" aria-label="Porównaj">⚖️</button>
      <span class="badge g-${grade(x.nutriscore_grade)}">${x.nutriscore_grade.toUpperCase()}</span></li>`).join("")}</ul>
    <p class="muted small" style="margin:-6px 16px 14px">Produkty z tej samej kategorii z lepszym Nutri-Score (Open Food Facts). ⚖️ porównuje z obecnym.</p>`;
  box.querySelectorAll("li").forEach(li => li.onclick = e => {
    const c = li.dataset.code;
    if (e.target.closest("[data-cmp]")) { e.stopPropagation(); compareCodes(code, p, c); return; }
    openProduct(c);
  });
}

/* ---------- porównanie ---------- */
let lastAlts = { code: null, list: [] };
const brandsTxt = b => (Array.isArray(b) ? b : String(b || "").split(",")).map(x => String(x).replace(/^xx:/, "").trim()).filter(Boolean).join(", ");
function pickRow(x, src) {
  const g = grade(x.nutriscore_grade);
  return `<li data-code="${esc(x.code)}" data-src="${src}">${x.image_front_small_url ? `<img src="${esc(x.image_front_small_url)}" alt="" loading="lazy">` : '<div class="ph">🛒</div>'}
    <div class="t"><b>${esc(x.product_name_pl || x.product_name || "Produkt bez nazwy")}</b><span>${esc(brandsTxt(x.brands))}</span></div>
    <span class="badge ${g ? "g-" + g : ""}">${g ? g.toUpperCase() : "?"}</span></li>`;
}
function addToCompare(code, p) {
  const box = $("#result");
  box.classList.remove("nonfood");
  const name = p.product_name_pl || p.product_name || "ten produkt";
  const hist = loadHistory().filter(x => x.code !== code).slice(0, 15);
  const alts = lastAlts.code === code ? lastAlts.list : [];
  box.innerHTML = `
    <div class="card"><p style="margin:0"><b>Porównaj „${esc(name)}” z…</b></p>
      <p class="muted small" style="margin:4px 0 0">Wybierz produkt z listy albo wyszukaj go po nazwie.</p></div>
    <form class="card manual" id="cmp-search" autocomplete="off">
      <div class="row"><input id="cmp-q" type="search" enterkeyhint="search" placeholder="Szukaj produktu"><button class="btn primary" type="submit">Szukaj</button></div>
    </form>
    <ul class="list card" id="cmp-results"></ul>
    ${alts.length ? `<div class="section-title">Zdrowsze zamienniki</div><ul class="list card">${alts.map(x => pickRow(x, "alt")).join("")}</ul>` : ""}
    ${hist.length ? `<div class="section-title">Z Twojej historii</div><ul class="list card">${hist.map(h => pickRow({ ...h.p, code: h.code }, "hist")).join("")}</ul>` : ""}
    <button class="btn secondary big" id="cmp-cancel">Anuluj</button>`;
  window.scrollTo(0, 0);
  const bind = root => root.querySelectorAll("li[data-code]").forEach(li => li.onclick = () => {
    const c = li.dataset.code;
    const h = loadHistory().find(x => x.code === c);
    if (h) renderCompare({ code, p }, { code: c, p: h.p }); else compareCodes(code, p, c);
  });
  bind(box);
  $("#cmp-cancel").onclick = () => renderProduct(box, p, code, false);
  $("#cmp-search").onsubmit = async e => {
    e.preventDefault();
    const q = $("#cmp-q").value.trim(); if (q.length < 2) return;
    $("#cmp-q").blur();
    const out = $("#cmp-results");
    out.innerHTML = `<li class="muted" style="cursor:default">Szukam…</li>`;
    try {
      const j = await (await fetch(`https://search.openfoodfacts.org/search?q=${encodeURIComponent(q)}&langs=pl,en&page_size=15&fields=code,product_name,product_name_pl,brands,nutriscore_grade,image_front_small_url`)).json();
      const hits = (j.hits || []).filter(h => h.code && h.code !== code && (h.product_name_pl || h.product_name));
      out.innerHTML = hits.length ? hits.map(h => pickRow(h, "search")).join("") : `<li class="muted" style="cursor:default">Nic nie znaleziono.</li>`;
      bind(out);
    } catch (_) { out.innerHTML = `<li class="muted" style="cursor:default">Brak połączenia z wyszukiwarką.</li>`; }
  };
}
async function compareCodes(codeA, pA, codeB) {
  const box = $("#result");
  box.innerHTML = `<div class="loading"><div class="spinner"></div>Pobieram produkt do porównania…</div>`;
  try {
    const j = await (await fetch(`${API}${encodeURIComponent(codeB)}.json?fields=${FIELDS}&lc=pl`)).json();
    if (!j.product) throw 0;
    renderCompare({ code: codeA, p: pA }, { code: codeB, p: j.product });
  } catch (_) { openProduct(codeA); }
}
function renderCompare(A, B) {
  show("result");
  const box = $("#result");
  box.classList.remove("nonfood");
  const info = x => {
    const p = x.p, off = grade(p.nutriscore_grade), est = off ? null : estimateNutri(p, x.code);
    const n = Object.assign({}, p.nutriments || {}, loadManual()[x.code] || {});
    const v = k => { const z = n[k + "_100g"]; return z === undefined || z === null || z === "" ? null : +z; };
    return { name: p.product_name_pl || p.product_name || "Produkt", ns: off || (est && est.grade) || null, nsEst: !off,
      nova: parseInt(p.nova_group, 10) || null, kcal: v("energy-kcal"), sugar: v("sugars"), sat: v("saturated-fat"), salt: v("salt"),
      fiber: v("fiber"), prot: v("proteins"), add: (p.additives_tags || []).length,
      allerg: (p.allergens_tags || []).map(t => PL.allergens[stripTag(t)] || stripTag(t)).join(", ") || "—",
      img: p.image_front_small_url || p.image_front_url };
  };
  const a = info(A), b = info(B);
  const win = (x, y, lowerBetter) => x == null || y == null || x === y ? ["", ""] : ((x < y) === lowerBetter ? ["win", ""] : ["", "win"]);
  const row = (label, x, y, fmtv, lowerBetter) => { const [wa, wb] = lowerBetter == null ? ["", ""] : win(x, y, lowerBetter);
    return `<tr><th>${label}</th><td class="${wa}">${x == null ? "—" : fmtv(x)}</td><td class="${wb}">${y == null ? "—" : fmtv(y)}</td></tr>`; };
  const g = (x, est) => `<span class="badge g-${x}">${(est ? "≈" : "") + x.toUpperCase()}</span>`;
  let score = 0;
  [[a.ns, b.ns, true], [a.ns, b.ns, true], [a.nova, b.nova, true], [a.sugar, b.sugar, true], [a.sat, b.sat, true], [a.salt, b.salt, true], [a.add, b.add, true]]
    .forEach(([x, y]) => { if (x != null && y != null && x !== y) score += x < y ? 1 : -1; });
  const verdictTxt = score > 0 ? `Lepszy wybór: <b>${esc(a.name)}</b>` : score < 0 ? `Lepszy wybór: <b>${esc(b.name)}</b>` : "Produkty wypadają podobnie";
  box.innerHTML = `
    <div class="card cmp-head">
      <div>${a.img ? `<img src="${esc(a.img)}" alt="">` : '<div class="ph">🛒</div>'}<b>${esc(a.name)}</b></div>
      <div class="vs">vs</div>
      <div>${b.img ? `<img src="${esc(b.img)}" alt="">` : '<div class="ph">🛒</div>'}<b>${esc(b.name)}</b></div>
    </div>
    <div class="verdict v-ok"><span class="big-emoji">⚖️</span><div>${verdictTxt}<small>Na podstawie Nutri-Score, przetworzenia, cukru, tłuszczów nasyconych, soli i liczby dodatków.</small></div></div>
    <div class="card" style="padding:6px 10px"><table class="cmp">
      ${row("Nutri-Score", a.ns, b.ns, x => g(x, x === a.ns ? a.nsEst : b.nsEst), true)}
      ${row("NOVA", a.nova, b.nova, x => x, true)}
      ${row("Kalorie / 100 g", a.kcal, b.kcal, x => fmt(x) + " kcal", true)}
      ${row("Cukry", a.sugar, b.sugar, x => fmt(x) + " g", true)}
      ${row("Tł. nasycone", a.sat, b.sat, x => fmt(x) + " g", true)}
      ${row("Sól", a.salt, b.salt, x => fmt(x) + " g", true)}
      ${row("Błonnik", a.fiber, b.fiber, x => fmt(x) + " g", false)}
      ${row("Białko", a.prot, b.prot, x => fmt(x) + " g", false)}
      ${row("Dodatki E", a.add, b.add, x => x, true)}
      ${row("Alergeny", a.allerg, b.allerg, x => esc(x), null)}
    </table></div>
    <p class="muted small center">Zielone pole = lepsza wartość.</p>
    <button class="btn secondary big" id="cmp-a">Otwórz: ${esc(a.name).slice(0, 30)}</button>
    <button class="btn secondary big" id="cmp-b">Otwórz: ${esc(b.name).slice(0, 30)}</button>`;
  $("#cmp-a").onclick = () => openProduct(A.code);
  $("#cmp-b").onclick = () => openProduct(B.code);
  window.scrollTo(0, 0);
}

let toastTimer = null;
function toast(msg) {
  let t = $("#toast");
  if (!t) { t = document.createElement("div"); t.id = "toast"; document.body.appendChild(t); }
  t.textContent = msg; t.classList.add("show");
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove("show"), 3500);
}

/* ---------- wyszukiwanie po nazwie ---------- */
$("#search-form").addEventListener("submit", async e => {
  e.preventDefault();
  const q = $("#search-q").value.trim();
  const out = $("#search-results");
  if (q.length < 2) return;
  $("#search-q").blur();
  stopScan();
  out.innerHTML = `<li class="muted" style="cursor:default">Szukam…</li>`;
  try {
    const url = `https://search.openfoodfacts.org/search?q=${encodeURIComponent(q)}&langs=pl,en&page_size=25&fields=code,product_name,product_name_pl,brands,nutriscore_grade,quantity`;
    const j = await (await fetch(url)).json();
    const hits = (j.hits || []).filter(h => h.code && (h.product_name_pl || h.product_name));
    if (!hits.length) { out.innerHTML = `<li class="muted" style="cursor:default">Nic nie znaleziono. Spróbuj innej nazwy, z polskimi znakami lub bez, albo dopisz markę.</li>`; return; }
    const bn = b => (Array.isArray(b) ? b : String(b || "").split(",")).map(x => String(x).replace(/^xx:/, "").trim()).filter(Boolean).join(", ");
    out.innerHTML = hits.map(h => { const g = grade(h.nutriscore_grade);
      return `<li data-code="${esc(h.code)}"><div class="t"><b>${esc(h.product_name_pl || h.product_name)}</b><span>${esc([bn(h.brands), h.quantity].filter(Boolean).join(" · "))}</span></div>
      <span class="badge ${g ? "g-" + g : ""}">${g ? g.toUpperCase() : "?"}</span></li>`; }).join("");
    out.querySelectorAll("li[data-code]").forEach(li => li.onclick = () => openProduct(li.dataset.code));
  } catch (_) {
    out.innerHTML = `<li class="muted" style="cursor:default">Brak połączenia z wyszukiwarką. Spróbuj ponownie.</li>`;
  }
});

// odśwież ostrzeżenia GIS w tle po uruchomieniu
setTimeout(() => { loadGis().catch(() => {}); }, 2500);

/* ---------- dodatki E po ludzku ---------- */
const CLASS_PL = { "preservative": "konserwant – wydłuża trwałość", "antioxidant": "przeciwutleniacz – chroni przed jełczeniem i utratą koloru",
  "colour": "barwnik – nadaje kolor", "emulsifier": "emulgator – łączy tłuszcz z wodą", "stabiliser": "stabilizator – utrzymuje konsystencję",
  "thickener": "zagęstnik", "sweetener": "słodzik", "flavour-enhancer": "wzmacniacz smaku", "acid": "kwas – nadaje kwaśny smak",
  "acidity-regulator": "regulator kwasowości", "raising-agent": "spulchniacz", "humectant": "substancja utrzymująca wilgoć",
  "sequestrant": "sekwestrant – wiąże metale, chroni przed psuciem", "anti-caking-agent": "przeciwzbrylacz", "gelling-agent": "substancja żelująca",
  "glazing-agent": "substancja glazurująca (połysk)", "firming-agent": "substancja wzmacniająca konsystencję", "carrier": "nośnik innych dodatków",
  "propellent-gas": "gaz nośny", "packaging-gas": "gaz do pakowania", "bulking-agent": "wypełniacz", "flour-treatment-agent": "polepszacz do mąki",
  "foaming-agent": "substancja spieniająca", "anti-foaming-agent": "środek przeciwpieniący", "coagulant": "koagulant (np. do tofu, sera)",
  "modified-starch": "skrobia modyfikowana", "emulsifying-salts": "sól emulgująca (np. w serach topionych)" };
const ADD_KEY = "sp_additives_v1";
let addPromise = null;
function loadAdditives() {
  if (addPromise) return addPromise;
  addPromise = (async () => {
    try { const c = JSON.parse(localStorage.getItem(ADD_KEY)); if (c && Date.now() - c.t < 30 * 864e5) return c.A; } catch (_) {}
    const tax = await (await fetch("https://static.openfoodfacts.org/data/taxonomies/additives.json")).json();
    const A = {};
    for (const [k, v] of Object.entries(tax)) {
      if (!/^en:e\d/.test(k)) continue;
      const nm = (v.name && (v.name.pl || v.name.en)) || "";
      A[k.slice(3).toUpperCase()] = [nm.replace(/^E\d+[a-z]*\s*-\s*/i, ""),
        ((v.additives_classes && v.additives_classes.en) || "").split(",").map(x => x.trim().replace(/^en:/, "")).filter(Boolean),
        ((v.efsa_evaluation_overexposure_risk && v.efsa_evaluation_overexposure_risk.en) || "").replace("en:", "")];
    }
    try { localStorage.setItem(ADD_KEY, JSON.stringify({ t: Date.now(), A })); } catch (_) {}
    return A;
  })().catch(e => { addPromise = null; throw e; });
  return addPromise;
}
async function showAdditive(btn) {
  const e = btn.dataset.e, box = $("#add-info");
  document.querySelectorAll(".add-chip").forEach(b => b.classList.toggle("sel", b === btn && !b.classList.contains("sel")));
  if (!btn.classList.contains("sel")) { box.innerHTML = ""; return; }
  box.innerHTML = `<p class="muted small" style="margin:10px 0 0">Ładuję opis…</p>`;
  let d = null;
  try { const A = await loadAdditives(); d = A[e] || A[e.replace(/[A-Z]+$/, "")] || null; } catch (_) {}
  const risky = RISKY[e] || RISKY[e.replace(/[A-Z]+$/, "")];
  const name = (risky && risky[0]) || (d && d[0]) || e;
  const roles = d && d[1].length ? d[1].map(c => CLASS_PL[c] || c).join("; ") : null;
  const risk = d && d[2];
  let level, lvlCls, why;
  if (risky) { level = "uważaj"; lvlCls = "warn"; why = risky[1]; }
  else if (risk === "high") { level = "wysokie"; lvlCls = "warn"; why = "EFSA ocenia, że część osób (zwłaszcza dzieci) może przekraczać bezpieczną dzienną dawkę tego dodatku przy typowej diecie."; }
  else if (risk === "moderate") { level = "średnie"; lvlCls = "mid"; why = "EFSA ocenia, że niektóre osoby mogą zbliżać się do bezpiecznej dziennej dawki."; }
  else if (risk === "no") { level = "niskie"; lvlCls = "good"; why = "EFSA nie widzi ryzyka przekroczenia bezpiecznej dziennej dawki."; }
  else { level = "brak oceny"; lvlCls = ""; why = "Brak oceny ryzyka w bazie. Dodatek jest dopuszczony w UE w określonych ilościach."; }
  box.innerHTML = `<div class="add-detail">
    <p style="margin:0 0 4px"><b>${esc(e)} – ${esc(name)}</b></p>
    <p style="margin:0 0 6px">${roles ? "Do czego służy: " + esc(roles) + "." : "Brak opisu funkcji w bazie."}</p>
    <p style="margin:0 0 6px">Ryzyko: <span class="chip ${lvlCls}">${level}</span></p>
    <p class="muted small" style="margin:0 0 6px">${esc(why)}</p>
    <p class="muted small" style="margin:0">Źródło: ${risky ? "IARC/EFSA (lista w aplikacji)" : "baza dodatków Open Food Facts (oceny EFSA)"} · <a class="link small" href="https://pl.openfoodfacts.org/dodatek/${esc(e.toLowerCase())}" target="_blank" rel="noopener">więcej</a></p>
  </div>`;
}

/* ---------- tłumaczenie składu ---------- */
async function translateIngredients(btn, text, lang) {
  const out = $("#translated");
  btn.disabled = true; btn.textContent = "Tłumaczę…";
  const src = /^[a-z]{2}$/.test(lang || "") && lang !== "pl" ? lang : "en";
  const parts = []; let cur = "";
  for (const piece of text.replace(/([,;.])\s+/g, "$1\n").split("\n")) {
    if ((cur + " " + piece).length > 450 && cur) { parts.push(cur); cur = piece; } else cur = cur ? cur + " " + piece : piece;
  }
  if (cur) parts.push(cur);
  try {
    const res = [];
    for (const part of parts.slice(0, 8)) {
      let t = null;
      try {
        const j = await (await fetch(`https://api.mymemory.translated.net/get?q=${encodeURIComponent(part)}&langpair=${src}|pl`)).json();
        if (j.responseStatus == 200 && j.responseData && j.responseData.translatedText && !/MYMEMORY WARNING|QUERY LENGTH/i.test(j.responseData.translatedText)) t = j.responseData.translatedText;
      } catch (_) {}
      if (!t) throw new Error("limit");
      res.push(t);
    }
    out.innerHTML = `<p class="ingredients" style="margin-top:12px">${esc(res.join(" "))}</p><p class="muted small" style="margin:6px 0 0">Tłumaczenie maszynowe (MyMemory). Przy alergii sprawdź oryginał na opakowaniu.</p>`;
    btn.remove();
  } catch (_) {
    btn.disabled = false; btn.textContent = "🌐 Przetłumacz skład na polski";
    out.innerHTML = `<p class="muted small" style="margin:8px 0 0">Nie udało się przetłumaczyć (brak internetu albo dzienny limit darmowego tłumacza). Spróbuj później.</p>`;
  }
}

/* ---------- dodawanie zdjęć do Open Food Facts ---------- */
function resizeImage(file, max = 1600) {
  return new Promise((ok, bad) => {
    const img = new Image(), url = URL.createObjectURL(file);
    img.onload = () => {
      const k = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement("canvas"); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      c.toBlob(b => b ? ok(b) : bad(new Error("blob")), "image/jpeg", 0.85);
    };
    img.onerror = () => { URL.revokeObjectURL(url); bad(new Error("img")); };
    img.src = url;
  });
}
function renderPhotoForm(box, p, code) {
  const slots = [["front", "Przód opakowania"], ["ingredients", "Skład"], ["nutrition", "Tabela wartości odżywczych"]];
  box.classList.remove("nonfood");
  box.innerHTML = `<div class="card">
      <p style="margin:0 0 4px"><b>📷 Dodaj zdjęcia produktu</b></p>
      <p class="muted small" style="margin:0">Kod: ${esc(code)}. Zrób wyraźne zdjęcia z bliska, przy dobrym świetle. Wystarczy jedno, ale najwięcej dają skład i tabela wartości.</p>
    </div>
    <div class="card photo-slots">${slots.map(([k, l]) => `
      <label class="photo-slot" data-k="${k}"><input type="file" accept="image/*" capture="environment" data-k="${k}" hidden>
        <span class="ph-prev" id="prev-${k}">📷</span><span class="ph-l"><b>${l}</b><span class="muted small" id="st-${k}">Stuknij, żeby zrobić zdjęcie</span></span></label>`).join("")}
    </div>
    <div class="card">
      <label class="consent"><input type="checkbox" id="ph-ok"> <span>Rozumiem, że zdjęcia trafią publicznie do bazy Open Food Facts (licencja CC BY-SA) i będą widoczne dla wszystkich. Nie fotografuję ludzi ani danych osobowych.</span></label>
    </div>
    <button class="btn primary big" id="ph-send" disabled>Wyślij zdjęcia</button>
    <button class="btn secondary big" id="ph-cancel">Wróć do produktu</button>
    <p class="muted small center" id="ph-msg"></p>`;
  const files = {};
  const upd = () => { $("#ph-send").disabled = !($("#ph-ok").checked && Object.keys(files).length); };
  box.querySelectorAll('input[type=file]').forEach(inp => inp.onchange = () => {
    const f = inp.files && inp.files[0]; if (!f) return;
    files[inp.dataset.k] = f;
    const pr = $("#prev-" + inp.dataset.k); pr.innerHTML = ""; const im = new Image(); im.src = URL.createObjectURL(f); pr.appendChild(im);
    $("#st-" + inp.dataset.k).textContent = "Gotowe do wysłania";
    upd();
  });
  $("#ph-ok").onchange = upd;
  $("#ph-cancel").onclick = () => renderProduct(box, p, code, false);
  $("#ph-send").onclick = async () => {
    const btn = $("#ph-send"); btn.disabled = true; btn.textContent = "Wysyłam…";
    let okN = 0; const errs = [];
    for (const [k, f] of Object.entries(files)) {
      try {
        const blob = await resizeImage(f);
        const fd = new FormData();
        fd.append("code", code);
        fd.append("imagefield", k + "_pl");
        fd.append("imgupload_" + k + "_pl", blob, k + ".jpg");
        const j = await (await fetch("https://world.openfoodfacts.org/cgi/product_image_upload.pl", { method: "POST", body: fd })).json();
        if (j.status === "status ok" || j.imgid > 0 || /already/i.test(j.error || "")) { okN++; $("#st-" + k).textContent = "✅ Wysłane"; }
        else { errs.push(j.error || "błąd"); $("#st-" + k).textContent = "❌ Nie wysłano"; }
      } catch (e) { errs.push("brak połączenia"); $("#st-" + k).textContent = "❌ Nie wysłano"; }
    }
    btn.textContent = "Wyślij zdjęcia";
    $("#ph-msg").innerHTML = okN && !errs.length
      ? "Dziękujemy! Zdjęcia są w Open Food Facts. Wolontariusze uzupełnią z nich dane, zwykle w ciągu kilku dni."
      : `Wysłano ${okN} z ${okN + errs.length}. Open Food Facts mógł wymagać logowania: możesz dodać zdjęcia na <a class="link" href="https://pl.openfoodfacts.org/cgi/product.pl?type=edit&code=${encodeURIComponent(code)}" target="_blank" rel="noopener">ich stronie</a> po zalogowaniu.`;
  };
}

/* ---------- historia ---------- */
function loadHistory() { try { return JSON.parse(localStorage.getItem(HKEY)) || []; } catch (_) { return []; } }
function saveHistory(code, p) {
  const keep = {}; FIELDS.split(",").concat("_type").forEach(f => { if (p[f] !== undefined) keep[f] = p[f]; });
  let h = loadHistory().filter(x => x.code !== code);
  h.unshift({ code, t: Date.now(), p: keep });
  h = h.slice(0, HMAX);
  try { localStorage.setItem(HKEY, JSON.stringify(h)); }
  catch (_) { localStorage.setItem(HKEY, JSON.stringify(h.slice(0, 30))); }
}
function renderHistory() {
  const h = loadHistory(), ul = $("#history-list");
  $("#history-empty").hidden = h.length > 0;
  $("#btn-clear").hidden = !h.length;
  ul.innerHTML = h.map((x, i) => {
    const p = x.p, est = !grade(p.nutriscore_grade) && !p._type ? estimateNutri(p, x.code) : null;
    const ns = grade(p.nutriscore_grade) || (est && est.grade);
    const img = p.image_front_small_url || p.image_front_url;
    const d = new Date(x.t).toLocaleString("pl-PL", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
    return `<li data-i="${i}">${img ? `<img src="${esc(img)}" alt="" loading="lazy">` : '<div class="ph">🛒</div>'}
      <div class="t"><b>${esc(p.product_name_pl || p.product_name || "Produkt bez nazwy")}</b><span>${esc(p.brands || x.code)} · ${d}</span></div>
      <span class="badge ${ns ? "g-" + ns : ""}">${ns ? ns.toUpperCase() : "?"}</span></li>`;
  }).join("");
  ul.querySelectorAll("li").forEach(li => li.onclick = () => { const x = h[+li.dataset.i]; openProduct(x.code, x.p); });
}
$("#btn-clear").addEventListener("click", () => {
  if (confirm("Usunąć całą historię?")) { localStorage.removeItem(HKEY); renderHistory(); }
});

/* ---------- service worker (działanie offline) ---------- */
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
})();
