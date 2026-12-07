(() => {
"use strict";
const $ = s => document.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const API = "https://world.openfoodfacts.org/api/v2/product/";
const FIELDS = ["code","product_name","product_name_pl","generic_name_pl","brands","quantity","image_front_small_url","image_front_url",
  "nutriscore_grade","nova_group","ecoscore_grade","environmental_score_grade","countries_tags","origins","manufacturing_places",
  "allergens_tags","traces_tags","additives_tags","ingredients_text_pl","ingredients_text","ingredients_analysis_tags",
  "nutriments","nutrient_levels","labels_tags","categories_tags"].join(",");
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
    kv("Miejsce produkcji", p.manufacturing_places),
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
    ${missingCard(p, code, ns, nova, est)}
    <div class="scores food-only">
      <div class="score"><div class="lbl">Nutri-Score</div><div class="val ${ns ? "g-" + ns : ""}">${ns ? (official ? "" : "≈") + ns.toUpperCase() : "?"}</div><div class="desc">${ns ? (official ? PL.nutriscore[ns] : "szacunkowa") : "brak danych"}</div></div>
      <div class="score"><div class="lbl">NOVA</div><div class="val ${nova ? "n-" + nova : ""}">${nova || "?"}</div><div class="desc">${nova ? PL.nova[nova] : "brak danych"}</div></div>
      <div class="score"><div class="lbl">Eko</div><div class="val ${eco ? "g-" + ecoCls(eco) : ""}">${eco ? ecoLabel(eco) : "?"}</div><div class="desc">${eco ? PL.eco[eco] : "brak danych"}</div></div>
    </div>
    <div class="section-title">Pochodzenie</div>
    <div class="card"><ul class="kv">${origin || '<li><span class="muted">Brak danych o kraju</span></li>'}</ul></div>
    <div class="section-title food-only">Alergeny</div>
    <div class="card food-only">
      ${allergens.length ? `<div class="chips">${allergens.map(a => `<span class="chip warn">${esc(a)}</span>`).join("")}</div>` : '<p class="muted" style="margin:0">Brak alergenów w bazie. Przy alergii sprawdź etykietę.</p>'}
      ${traces.length ? `<p class="muted small" style="margin:12px 0 6px">Może zawierać:</p><div class="chips">${traces.map(a => `<span class="chip mid">${esc(a)}</span>`).join("")}</div>` : ""}
    </div>
    ${diet.length ? `<div class="section-title">Dieta</div><div class="card"><div class="chips">${diet.map(([c, t]) => `<span class="chip ${c}">${t}</span>`).join("")}</div></div>` : ""}
    ${nutRows ? `<div class="section-title">Wartości odżywcze w 100 g</div><div class="card">${nutRows}</div>` : ""}
    <div class="section-title">Dodatki (E) ${additives.length ? "· " + additives.length : ""}</div>
    <div class="card">${additives.length ? `<div class="chips">${additives.map(a => `<span class="chip">${esc(a)}</span>`).join("")}</div>` : '<p class="muted" style="margin:0">Brak dodatków w bazie.</p>'}</div>
    ${ingredients ? `<div class="section-title">Skład</div><div class="card"><p class="ingredients">${esc(ingredients)}</p></div>` : ""}
    <p class="center"><a class="link" href="https://pl.openfoodfacts.org/produkt/${encodeURIComponent(code)}" target="_blank" rel="noopener">Zobacz w Open Food Facts</a></p>
    <button class="btn primary big" id="scan-again">Skanuj kolejny</button>`;
  $("#scan-again").onclick = () => { show("scan"); startScan(); };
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
    <a class="btn secondary" style="display:block;text-align:center;text-decoration:none" href="https://pl.openfoodfacts.org/cgi/product.pl?type=edit&code=${encodeURIComponent(code)}" target="_blank" rel="noopener">Dodaj zdjęcia do Open Food Facts</a>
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
