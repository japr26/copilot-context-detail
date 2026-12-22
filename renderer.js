import { localizeDom, normalizeLang, translate } from "/i18n.js";

(() => {
  "use strict";

  const token = new URLSearchParams(location.search).get("token") || "";
  const $ = (id) => document.getElementById(id);
  const main = $("main");
  const barEl = $("bar");
  const summaryEl = $("summary");
  const capturedEl = $("captured");
  const connEl = $("conn");
  const connLabel = $("conn-label");
  const refreshBtn = $("refresh");
  const exportBtn = $("export");
  const basePill = $("base-pill");
  const langToggle = $("lang-toggle");
  const bannerEl = $("banner");
  const footerPathEl = $("evidence-path");

  const BASES = ["window", "provider"];
  const BASE_BUTTON_LABELS = { window: "Ventana actual", provider: "Última llamada" };
  const PROBE_LABELS = {
    attribution: "getContextAttribution",
    contextInfo: "metadata.contextInfo",
    heaviestMessages: "getContextHeaviestMessages",
    currentModel: "model.getCurrent",
    recomputeContextTokens: "recomputeContextTokens",
    tools: "tools.getCurrentMetadata",
    usage: "usage.getMetrics",
    metadataSnapshot: "metadata.snapshot",
    activity: "metadata.activity",
    commands: "commands.list",
    canvases: "canvas.list / listOpen",
    eventLogRead: "eventLog.read (backward)",
    eventLogTail: "eventLog.tail",
    eventLogUsage: "eventLog.read (usage types)",
    eventLogForward: "eventLog.read (forward)",
    instructions: "instructions.getSources",
    skills: "skills.list",
    skillsInvoked: "skills.getInvoked",
    mcp: "mcp.list"
  };

  let current = null;
  let busyBase = false;
  let busyHistory = false;
  let busyLang = false;
  let historyView = "chart";
  let currentLang = "es";

  const T = (text) => translate(currentLang, text);
  const numberLocale = () => (currentLang === "en" ? "en-US" : "es-ES");
  const timeLocale = () => (currentLang === "en" ? "en-GB" : "es-ES");

  function applyLanguage(lang) {
    currentLang = normalizeLang(lang);
    document.documentElement.lang = currentLang;
    if (langToggle) {
      langToggle.textContent = currentLang === "en" ? "ES" : "EN";
      langToggle.title = T("Cambiar a español");
      langToggle.setAttribute("aria-label", T(currentLang === "en" ? "Idioma: inglés. Cambiar a español" : "Idioma: español. Cambiar a English"));
      langToggle.disabled = busyLang;
    }
    localizeDom(document.getElementById("app"), currentLang);
  }

  const SVG_NS = "http://www.w3.org/2000/svg";

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function clear(node) {
    while (node.firstChild) node.removeChild(node.firstChild);
  }

  function textNode(value) {
    return document.createTextNode(String(value));
  }

  function safeNum(value) {
    if (value === null || value === undefined || value === "") return null;
    const number = Number(value);
    return Number.isFinite(number) ? number : null;
  }

  function fmtTokens(value) {
    const number = safeNum(value);
    if (number === null) return "—";
    const abs = Math.abs(number);
    if (abs >= 1000000) return `${(number / 1000000).toFixed(abs >= 10000000 ? 1 : 2).replace(/\.0+$/, "")}M`;
    if (abs >= 1000) return `${(number / 1000).toFixed(abs >= 100000 ? 0 : 1).replace(/\.0$/, "")}K`;
    return String(Math.round(number));
  }

  function fmtExact(value) {
    const number = safeNum(value);
    if (number === null) return "—";
    return Math.round(number).toLocaleString(numberLocale());
  }

  function fmtPct(ratio, digits = 1) {
    const number = safeNum(ratio);
    if (number === null) return "—";
    return `${(number * 100).toFixed(digits)}%`;
  }

  function fmtNumber(value) {
    const number = safeNum(value);
    if (number === null) return "—";
    return Number.isInteger(number) ? number.toLocaleString(numberLocale()) : number.toLocaleString(numberLocale(), { maximumFractionDigits: 2 });
  }

  function fmtMs(value) {
    const number = safeNum(value);
    if (number === null) return "—";
    if (number >= 1000) return `${(number / 1000).toFixed(2)} s`;
    return `${Math.round(number)} ms`;
  }

  function fmtRateValue(value, digits = 1) {
    const number = safeNum(value);
    if (number === null) return "—";
    const maxDigits = Math.abs(number) >= 1000 ? 0 : digits;
    return number.toLocaleString(numberLocale(), { minimumFractionDigits: 0, maximumFractionDigits: maxDigits });
  }

  function fmtRate(value, digits = 1) {
    const number = safeNum(value);
    if (number === null) return "—";
    return `${fmtRateValue(number, digits)} tk/s`;
  }

  function fmtTime(iso) {
    if (!iso) return "—";
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return String(iso);
    return date.toLocaleTimeString(timeLocale(), { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  }

  function shortModel(id) {
    const text = String(id || "");
    const parts = text.split("/").filter(Boolean);
    const tail = parts[parts.length - 1] || text;
    return tail.length > 30 ? `${tail.slice(0, 29)}…` : tail;
  }

  function fmtChars(value) {
    const number = safeNum(value);
    if (number === null) return "—";
    return `${fmtNumber(number)} ${currentLang === "en" ? "ch" : "c"}`;
  }

  function svgEl(tag, attrs = {}) {
    const node = document.createElementNS(SVG_NS, tag);
    for (const [key, value] of Object.entries(attrs)) {
      if (value === null || value === undefined) continue;
      node.setAttribute(key, String(value));
    }
    return node;
  }

  function approx(estimated, text) {
    return estimated ? `≈ ${text}` : text;
  }

  function dot(key) {
    return el("i", `cd-dot ${key}`);
  }

  function infoIcon(description, label = "Más información") {
    const note = el("span", "cd-i", "i");
    const desc = T(description);
    const lab = T(label);
    note.tabIndex = 0;
    note.setAttribute("role", "note");
    note.setAttribute("aria-label", `${lab}: ${desc}`);
    note.title = desc;
    return note;
  }

  function makeCard(id, title, subtitle) {
    const card = el("section", "cd-card");
    if (id) card.id = id;
    const head = el("div", "cd-card-head");
    head.append(el("h2", null, title));
    if (subtitle) head.append(el("span", "cd-card-sub", subtitle));
    card.append(head);
    return card;
  }

  function metricGrid(items) {
    const grid = el("div", "cd-metric-grid");
    for (const item of items) {
      if (!item) continue;
      const box = el("div", "cd-metric");
      if (item.title) box.title = item.title;
      box.append(el("div", "cd-metric-label", item.label));
      box.append(el("div", "cd-metric-value", item.value));
      if (item.sub) box.append(el("div", "cd-metric-sub", item.sub));
      grid.append(box);
    }
    return grid;
  }

  function rowsBlock(items) {
    const rows = el("div", "cd-rows");
    for (const item of items) {
      if (!item) continue;
      const row = el("div", "cd-row");
      const label = el("span", "cd-row-label", item.label);
      label.title = item.title || item.label;
      const value = el("span", "cd-row-value", item.value);
      if (item.valueTitle) value.title = item.valueTitle;
      row.append(label, value);
      rows.append(row);
    }
    return rows;
  }

  function badges(items) {
    const wrap = el("div", "cd-badges");
    for (const item of items) {
      const node = el("span", `cd-badge ${item.state || ""}`, item.label);
      if (item.title) node.title = item.title;
      wrap.append(node);
    }
    return wrap;
  }

  function detailsBlock(summary, contentNode, options = {}) {
    const details = el("details", `cd-details ${options.className || ""}`.trim());
    if (options.open === true) details.open = true;
    const summaryNode = el("summary", options.summaryClass || null);
    if (options.badgeDot) summaryNode.append(dot(options.badgeDot));
    summaryNode.append(textNode(summary));
    details.append(summaryNode);
    if (contentNode) details.append(contentNode);
    return details;
  }

  function showBanner(message) {
    bannerEl.textContent = T(message);
    bannerEl.hidden = false;
  }

  function hideBanner() {
    bannerEl.hidden = true;
    bannerEl.textContent = "";
  }

  function setConn(state, label) {
    connEl.dataset.state = state;
    connLabel.textContent = T(label);
  }

  function applyLangToDom() {
    applyLanguage(currentLang);
  }

  function sourceShort(sourceLabel) {
    const text = String(sourceLabel || "");
    return text.replace(" · en vivo", " (en vivo)");
  }

  // ── Header strip ───────────────────────────────────────────────────────

  function renderSegments(container, segments, tall = false) {
    clear(container);
    container.className = tall ? "cd-bar cd-bar-lg" : "cd-bar";
    for (const segment of segments) {
      const node = el("div", `cd-seg cd-seg-${segment.key}`);
      node.style.width = `${Math.max(0, Math.min(1, segment.widthShare)) * 100}%`;
      const kind = segment.kind === "family" ? T("familia") : segment.kind === "buffer" ? T("reserva") : segment.kind === "row" ? T("fila") : T("libre");
      const tooltip = `${segment.label} (${kind}): ${fmtExact(segment.tokens)} tok · ${fmtPct(segment.widthShare, 1)} de la capacidad mostrada`;
      node.title = tooltip;
      node.setAttribute("aria-label", tooltip);
      container.append(node);
    }
  }

  function renderStrip(snap) {
    const view = snap?.view;
    const active = view?.active;
    const hasActive = Boolean(view && active && active.available);
    const preferredBase = view?.base?.preferred || snap?.preferences?.base || "window";

    if (!hasActive) {
      clear(barEl);
      barEl.className = "cd-bar cd-bar-pending";
      clear(summaryEl);
      summaryEl.append(el("span", "cd-used", snap?.pending ? "Esperando primera captura…" : "Sin medición de contexto todavía"));
      basePill.textContent = `Base: ${BASE_BUTTON_LABELS[preferredBase] || preferredBase}`;
      basePill.disabled = true;
      capturedEl.textContent = snap?.pending ? "Captura en curso" : view ? `Actualizado ${fmtTime(view.generatedAt)}` : "";
      capturedEl.title = capturedEl.textContent;
      footerPathEl.textContent = view?.evidenceDir || snap?.evidenceDir || snap?.environment?.evidenceDir || "";
      return;
    }

    renderSegments(barEl, active.barSegments || []);

    clear(summaryEl);
    summaryEl.append(el("span", "cd-percent", active.occupancy !== null && active.occupancy !== undefined ? fmtPct(active.occupancy, 1) : "—"));
    const usedNode = el("span", "cd-used");
    usedNode.append(el("b", null, fmtTokens(active.total)), textNode(` / ${fmtTokens(active.limit)} tok`));
    usedNode.title = `≈ ${fmtExact(active.total)} / ${fmtExact(active.limit)} tokens · base ${active.label}`;
    summaryEl.append(usedNode);

    for (const family of active.families || []) {
      const chip = el("span", "cd-chip");
      chip.title = `${family.label}: ≈ ${fmtExact(family.tokens)} tok (${fmtPct(family.share, 1)} del total usado)`;
      chip.append(dot(family.dot), el("span", null, family.label), el("b", null, fmtTokens(family.tokens)));
      summaryEl.append(chip);
    }

    const usage = view.usage;
    if (usage) {
      const cacheChip = el("span", `cd-chip cd-chip-cache cd-hit-${usage.cacheHitBucket || "none"}`);
      cacheChip.title = `Caché de sesión: cacheReadTokens / inputTokens (${fmtExact(usage.totals.cacheReadTokens)} / ${fmtExact(usage.totals.inputTokens)})`;
      cacheChip.append(dot(usage.cacheHitBucket && usage.cacheHitBucket !== "none" ? "messages" : "buffer"), el("span", null, "Caché"), el("b", null, usage.cacheHit === null || usage.cacheHit === undefined ? "—" : fmtPct(usage.cacheHit, 1)));
      summaryEl.append(cacheChip);
      if (usage.lastTurn) {
        const lastChip = el("span", `cd-chip cd-hit-${usage.lastTurn.hitBucket || "none"}`);
        lastChip.title = `Caché de la última llamada (en vivo): ${fmtExact(usage.lastTurn.cacheReadTokens)} / ${fmtExact(usage.lastTurn.inputTokens)}`;
        lastChip.append(dot("toolCalls"), el("span", null, "Última"), el("b", null, usage.lastTurn.hit === null ? "—" : fmtPct(usage.lastTurn.hit, 1)));
        summaryEl.append(lastChip);
      } else if (usage.historyLastCall && usage.historyLastCall.hit !== null && usage.historyLastCall.hit !== undefined) {
        const lastChip = el("span", `cd-chip cd-hit-${usage.historyLastCall.hitBucket || "none"}`);
        lastChip.title = `Caché de la última llamada (events.jsonl, histórico local): ${fmtExact(usage.historyLastCall.cacheReadTokens)} / ${fmtExact(usage.historyLastCall.inputTokens)}`;
        lastChip.append(dot("toolCalls"), el("span", null, "Última"), el("b", null, fmtPct(usage.historyLastCall.hit, 1)));
        summaryEl.append(lastChip);
      } else if (usage.lastCall && usage.lastCall.inputTokens !== null && usage.lastCall.inputTokens !== undefined && usage.lastCall.inputTokens > 0) {
        const lastChip = el("span", "cd-chip");
        lastChip.title = `Última llamada conocida por usage.getMetrics: input ${fmtExact(usage.lastCall.inputTokens)} tok (sin desglose de caché)`;
        lastChip.append(dot("toolCalls"), el("span", null, "Última"), el("b", null, fmtTokens(usage.lastCall.inputTokens)));
        summaryEl.append(lastChip);
      }
      const throughput = usage.throughput || {};
      const lastTps = throughput.lastCall || {};
      const sessionTps = throughput.session || {};
      const lastRate = safeNum(lastTps.outputTps);
      const sessionRate = sessionTps.available ? safeNum(sessionTps.outputTps) : null;
      const shownRate = lastRate !== null ? lastRate : sessionRate;
      if (shownRate !== null) {
        const rateChip = el("span", "cd-chip cd-chip-rate");
        rateChip.title =
          lastRate !== null
            ? `Rendimiento de salida (última llamada): outputTokens / duración = ${fmtExact(lastTps.outputTokens)} tok / ${fmtMs(lastTps.durationMs)} = ${fmtRate(lastTps.outputTps, 2)}. Generación tras TTFT: ${fmtRate(lastTps.generationTps, 2)} · prompt: ${fmtRate(lastTps.prefillTps, 2)}.`
            : `Rendimiento medio de salida de la sesión: outputTokens totales / duración acumulada de API = ${fmtExact(sessionTps.outputTokens)} tok / ${fmtMs(sessionTps.durationMs)} = ${fmtRate(sessionTps.outputTps, 2)}.`;
        rateChip.append(dot("toolCalls"), el("span", null, "tk/s"), el("b", null, fmtRateValue(shownRate, 1)));
        summaryEl.append(rateChip);
      }
    }

    if (view.modelId) {
      const modelChip = el("span", "cd-chip cd-chip-model");
      modelChip.title = `Modelo: ${view.modelId}`;
      modelChip.append(dot("customInstructions"), el("span", null, shortModel(view.modelId)));
      summaryEl.append(modelChip);
    }

    const updated = view.generatedAt ? fmtTime(view.generatedAt) : fmtTime(snap?.capturedAt);
    capturedEl.textContent = view.trigger === "live" ? `En vivo ${updated}` : `Actualizado ${updated}`;
    capturedEl.title = `${view.generatedAt || snap?.capturedAt || ""}\nTrigger: ${view.trigger || "—"}\n${T(`Última recogida completa: ${fmtMs(view.collectMs)}`)}`;
    footerPathEl.textContent = view.evidenceDir || snap?.environment?.evidenceDir || "";

    const otherKey = preferredBase === "window" && active.key === "provider" ? "window" : active.key === "window" ? "provider" : "window";
    const otherBase = view.bases?.[otherKey];
    basePill.disabled = busyBase || !otherBase?.available;
    basePill.textContent = `Base: ${active.label}`;
    basePill.title = `${active.description}${otherBase?.available ? ` Clic para cambiar a ${otherBase.label}.` : ` ${BASE_BUTTON_LABELS[otherKey]} no tiene medición disponible.`}`;
    basePill.dataset.target = otherKey;
    basePill.setAttribute("aria-label", `Base activa: ${active.label}. ${otherBase?.available ? `Cambiar a ${otherBase.label}` : ""}`);
  }

  // ── Cards ──────────────────────────────────────────────────────────────

  function hitBlock(label, hit, bucket, detail, at) {
    const safeHit = safeNum(hit);
    const block = el("div", `cd-hit cd-hit-box cd-hit-${bucket || "none"}`);
    const head = el("div", "cd-hit-head");
    head.append(el("span", "cd-hit-label", label), el("b", "cd-hit-value", safeHit === null ? "—" : fmtPct(safeHit, 1)));
    block.append(head);
    const track = el("div", "cd-hit-track");
    const fill = el("div", "cd-hit-fill");
    fill.style.width = `${Math.max(0, Math.min(100, (safeHit ?? 0) * 100)).toFixed(2)}%`;
    track.append(fill);
    block.append(track);
    const foot = el("div", "cd-hit-detail", at ? `${detail} · ${at}` : detail);
    block.append(foot);
    return block;
  }

  function buildWindowCard(view) {
    const active = view.active;
    const card = makeCard("cd-window", "Ventana de contexto", null);
    card.querySelector(".cd-card-head").append(infoIcon(active.description, "Base de medición"));

    const switcher = el("div", "cd-base-switch");
    switcher.setAttribute("role", "group");
    switcher.setAttribute("aria-label", "Base de medición");
    for (const key of BASES) {
      const base = view.bases?.[key];
      const button = el("button", `cd-base-btn${active.key === key ? " is-active" : ""}`, BASE_BUTTON_LABELS[key]);
      button.type = "button";
      button.dataset.base = key;
      button.setAttribute("aria-pressed", active.key === key ? "true" : "false");
      button.disabled = busyBase || !base?.available;
      button.title = base?.description + (base?.available ? "" : " (sin medición disponible ahora mismo)");
      button.addEventListener("click", () => applyBase(key));
      switcher.append(button);
    }
    card.append(switcher);

    if (view.base?.fallback) {
      const fallback = el("p", "cd-alert-inline", view.base.fallback.reason);
      card.append(fallback);
    }

    const headline = el("div", "cd-headline");
    const pct = el("div", "cd-headline-pct", active.occupancy !== null && active.occupancy !== undefined ? fmtPct(active.occupancy, 1) : "—");
    pct.title = `≈ ${fmtExact(active.total)} / ${fmtExact(active.limit)} tokens`;
    const meta = el("div", "cd-headline-meta");
    meta.append(el("div", "cd-headline-used", `≈ ${fmtExact(active.total)} / ${fmtExact(active.limit)} tok`));
    const source = el("div", "cd-headline-source");
    source.append(el("span", "cd-src-dot"), textNode(sourceShort(active.sourceLabel) + (active.at ? ` · ${fmtTime(active.at)}` : "")));
    source.title = `Fuente del total: ${active.sourceLabel}${active.at ? ` (${active.at})` : ""}`;
    meta.append(source);
    if (view.modelId) {
      const modelNode = el("div", "cd-headline-model", shortModel(view.modelId));
      modelNode.title = view.modelId;
      meta.append(modelNode);
    }
    headline.append(pct, meta);
    card.append(headline);

    if (active.rescaled && active.factor) {
      card.append(el("p", "cd-note", `Composición reescalada ×${active.factor.toFixed(4)} desde la atribución bruta (${fmtExact(active.rawAttributionTotal)} tok) para sumar el total medido.`));
    } else if (active.key === "provider") {
      card.append(el("p", "cd-note", "El total es inputTokens de la última llamada principal: incluye lecturas y escrituras de caché."));
    }

    const detailSegments = Array.isArray(active.detailBarSegments) ? active.detailBarSegments : [];
    const hasDetailRows = detailSegments.some((segment) => segment.kind === "row");
    const barSegments = hasDetailRows ? detailSegments : active.barSegments || [];
    const innerBar = el("div", "cd-bar cd-bar-lg");
    renderSegments(innerBar, barSegments, true);
    innerBar.setAttribute("role", "img");
    innerBar.setAttribute("aria-label", hasDetailRows ? `Composición de la ventana por desglose según ${active.label}` : `Composición de la ventana según ${active.label}`);
    card.append(innerBar);

    const legend = el("div", "cd-legend");
    if (hasDetailRows) {
      const rowByKey = new Map((active.families || []).flatMap((family) => family.rows || []).map((row) => [row.key, row]));
      for (const segment of detailSegments.filter((item) => item.kind === "row")) {
        const row = rowByKey.get(segment.key) || segment;
        const item = el("div", "cd-legend-item");
        item.append(
          dot(row.dot || segment.dot),
          el("span", "cd-legend-label", row.label || segment.label),
          el("b", null, approx(active.estimated, fmtTokens(row.tokens ?? segment.tokens))),
          el("span", "cd-legend-pct", fmtPct(row.share ?? (active.total > 0 ? segment.tokens / active.total : null), 1)),
          infoIcon(row.note || "", row.label || segment.label)
        );
        legend.append(item);
      }
    } else {
      for (const family of active.families || []) {
        const item = el("div", "cd-legend-item");
        item.append(dot(family.dot), el("span", "cd-legend-label", family.label), el("b", null, approx(active.estimated, fmtTokens(family.tokens))), el("span", "cd-legend-pct", fmtPct(family.share, 1)), infoIcon(family.note, family.label));
        legend.append(item);
      }
    }
    if (legend.childNodes.length > 0) card.append(legend);
    else card.append(el("p", "cd-note", "Sin composición por origen disponible; se muestra solo el total medido."));

    card.append(
      metricGrid([
        {
          label: "Espacio libre",
          value: active.freeSpace !== null && active.freeSpace !== undefined ? fmtTokens(active.freeSpace) : "—",
          sub: active.freeSpace !== null && active.freeSpace !== undefined ? `${fmtExact(active.freeSpace)} tok · ${fmtPct(active.limit > 0 ? active.freeSpace / active.limit : null, 1)}` : "",
          title: "limit − usado − búfer"
        },
        {
          label: "Búfer reservado",
          value: active.buffer !== null && active.buffer !== undefined ? fmtTokens(active.buffer) : "—",
          sub: active.buffer !== null && active.buffer !== undefined ? `${fmtExact(active.buffer)} tok` : "",
          title: "Reserva de salida / búfer del runtime"
        },
        {
          label: "Umbral compactación",
          value: active.compactionThreshold !== null && active.compactionThreshold !== undefined ? fmtTokens(active.compactionThreshold) : "—",
          sub: active.compactionThreshold !== null && active.compactionThreshold !== undefined ? `${fmtExact(active.compactionThreshold)} tok` : "",
          title: "Token count en el que arranca la compactación en segundo plano"
        },
        {
          label: "Compactaciones",
          value: view.compactions.available ? fmtNumber(view.compactions.count) : "—",
          sub: "histórico de la sesión",
          title: view.compactions.note
        }
      ])
    );

    const rec = view.reconciliation;
    const rows = [
      { label: "Límite de la ventana (denominador)", value: `${fmtExact(active.limit)} tok`, valueTitle: `${fmtExact(active.limit)} tokens` },
      { label: "Prompt token limit", value: active.promptTokenLimit !== null && active.promptTokenLimit !== undefined ? `${fmtExact(active.promptTokenLimit)} tok` : "—" },
      { label: "Atribución bruta (getContextAttribution)", value: rec.attributionTotal !== null && rec.attributionTotal !== undefined ? `${fmtExact(rec.attributionTotal)} tok` : "—" }
    ];
    if (rec.windowTotal !== null && rec.attributionTotal !== null && Math.abs(rec.deltaWindowMinusAttribution) > 0.5) {
      rows.push({
        label: "Diferencia ventana − atribución bruta",
        value: `+${fmtNumber(rec.deltaWindowMinusAttribution)} tok`,
        valueTitle: rec.messagesOnlyDifference ? "La diferencia se concentra en el bucket de mensajes." : "Diferencia entre la medición del runtime y getContextAttribution."
      });
    }
    card.append(rowsBlock(rows));
    if (rec.messagesOnlyDifference) {
      const liveDelta = safeNum(rec.liveUsageInfoCurrentTokens) !== null && safeNum(rec.contextInfoTotal) !== null ? rec.liveUsageInfoCurrentTokens - rec.contextInfoTotal : null;
      const sampling = liveDelta !== null && Math.abs(liveDelta) > 0.5 ? `; el total en vivo (usage_info) difiere de contextInfo en ${fmtNumber(liveDelta)} tok por el muestreo` : "";
      card.append(el("p", "cd-note", `La diferencia entre metadata.contextInfo y getContextAttribution está solo en mensajes (${fmtNumber(rec.deltaConversationMinusMessages)} tok)${sampling}. El total mostrado es el medido y la composición solo se reescala.`));
    }
    return card;
  }

  function buildBreakdownCard(view) {
    const active = view.active;
    const card = makeCard("cd-breakdown", "Desglose", "Por familia y fila");
    card
      .querySelector(".cd-card-head")
      .append(
        infoIcon(
          active.estimated
            ? "Las filas son participaciones proporcionales de la composición de getContextAttribution reescaladas al total medido de la base activa. El total es la medición; cada fila es un reparto estimado."
            : "Las filas provienen de la composición de getContextAttribution y suman el total medido.",
          "Desglose"
        )
      );

    if (!active.families || active.families.length === 0) {
      card.append(el("p", "cd-note", "Sin composición por origen disponible en esta captura."));
      return card;
    }

    for (const family of active.families) {
      const group = el("details", "cd-group");
      group.open = true;
      const summary = el("summary", "cd-group-summary");
      summary.append(dot(family.dot), el("span", "cd-group-label", family.label), infoIcon(family.note, family.label), el("span", "cd-spacer"), el("span", "cd-group-tokens", approx(active.estimated, fmtTokens(family.tokens))), el("span", "cd-group-pct", fmtPct(family.share, 1)));
      group.append(summary);
      const body = el("div", "cd-group-body");
      for (const row of family.rows) {
        const item = el("div", "cd-rowitem");
        item.append(dot(row.dot), el("span", "cd-rowitem-label", row.label), infoIcon(row.note, row.label), el("span", "cd-spacer"), el("span", "cd-rowitem-tokens", approx(active.estimated, fmtTokens(row.tokens))), el("span", "cd-rowitem-pct", fmtPct(row.share, 1)));
        body.append(item);
      }
      group.append(body);
      card.append(group);
    }

    card.append(el("p", "cd-note", active.estimated ? "≈ Filas estimadas: el total es la medición de la base activa; la composición de getContextAttribution se reescala por un único factor para que las familias sumen ese total." : "Filas medidas por getContextAttribution; las familias suman el total."));
    card.append(el("p", "cd-note", "Herramientas = definiciones activas (sistema + MCP) + llamadas y resultados atribuidos (kind=tool), recortados de Mensajes. Mensajes incluye la conversación, otros avisos y las skills atribuidas."));
    return card;
  }

  function buildToolsCard(view) {
    const tools = view.tools;
    const active = view.active;
    const counts = tools.counts;
    const card = makeCard("cd-tools", "Herramientas y MCP", "tools.getCurrentMetadata · getContextAttribution");
    card
      .querySelector(".cd-card-head")
      .append(
        infoIcon(
          "Definiciones activas = systemTools + mcpTools. Las llamadas/resultados provienen de las entradas kind=tool y se cuentan en la familia Herramientas. Las herramientas diferidas (deferLoading=true) quedan fuera de la ventana.",
          "Herramientas y MCP"
        )
      );

    card.append(
      metricGrid([
        { label: "Activas", value: fmtNumber(counts.active), sub: `${fmtNumber(counts.activeNonMcp)} no MCP · ${fmtNumber(counts.activeMcp)} MCP`, title: "Herramientas con definición incluida en la petición" },
        { label: "Diferidas", value: fmtNumber(counts.deferred), sub: `${fmtNumber(counts.deferredMcp)} MCP · ${fmtNumber(counts.deferredNonMcp)} no MCP · fuera de la ventana`, title: "deferLoading=true; no entran en el total de contexto" },
        { label: "Catálogo total", value: fmtNumber(counts.catalogTotal), sub: `${fmtNumber(counts.calledTools)} con llamadas atribuidas`, title: "tools.getCurrentMetadata().tools.length" },
        { label: "Herramientas (familia)", value: approx(active.estimated, fmtTokens(tools.totals.total)), sub: `${fmtPct(tools.totals.share, 1)} del total · defs ${approx(active.estimated, fmtTokens(tools.totals.definitions))} + llamadas ${approx(active.estimated, fmtTokens(tools.totals.calls))}`, title: "Suma de definiciones activas + llamadas/resultados; coincide con la familia Herramientas" }
      ])
    );

    if (tools.warnings && tools.warnings.length) {
      for (const warning of tools.warnings) card.append(el("p", "cd-alert-inline", warning));
    }

    const breakdown = tools.breakdown;
    if (breakdown) {
      const bdWrap = el("div", "cd-tools-breakdown");
      const groupHead = el("div", "cd-subhead");
      groupHead.append(
        el("span", null, "Por servidor / grupo"),
        infoIcon(
          "Subdesglose estimado: reparte el presupuesto de definiciones (systemTools/mcpTools) y las llamadas kind=tool según los pesos de getContextAttribution. El contexto de servidores MCP (kind=mcpServer) se muestra aparte porque vive en Mensajes.",
          "Desglose por servidor y herramienta"
        )
      );
      bdWrap.append(groupHead);

      const groupList = el("div", "cd-minibars");
      for (const group of breakdown.groups || []) {
        const row = el("div", "cd-minibar-row");
        const head = el("div", "cd-minibar-head");
        head.append(el("span", "cd-minibar-label", group.label), el("span", "cd-minibar-value", `${fmtPct(group.shareOfTools, 1)} de herramientas`));
        const bar = el("div", "cd-minibar");
        const groupTotal = (group.defs || 0) + (group.calls || 0);
        if (groupTotal > 0) {
          if (group.defs > 0) {
            const seg = el("div", `cd-minibar-seg ${group.mcp ? "cd-minibar-defs-mcp" : "cd-minibar-defs"}`);
            seg.style.width = `${(group.defs / groupTotal) * 100}%`;
            seg.title = T(`Definiciones: ${fmtExact(group.defs)} tok · ${fmtPct(group.defs / groupTotal, 1)}`);
            bar.append(seg);
          }
          if (group.calls > 0) {
            const seg = el("div", "cd-minibar-seg cd-minibar-calls");
            seg.style.width = `${(group.calls / groupTotal) * 100}%`;
            seg.title = T(`Llamadas: ${fmtExact(group.calls)} tok · ${fmtPct(group.calls / groupTotal, 1)}`);
            bar.append(seg);
          }
        } else {
          bar.append(el("div", "cd-minibar-empty"));
        }
        const detailText = `${group.mcpServerTokens > 0 ? `${fmtExact(group.mcpServerTokens)} tok de servidor MCP · ` : ""}defs ${approx(active.estimated, fmtTokens(group.defs))} · llamadas ${approx(active.estimated, fmtTokens(group.calls))} · total ${approx(active.estimated, fmtTokens(group.total))}`;
        row.append(head, bar, el("div", "cd-minibar-detail", detailText));
        groupList.append(row);
      }
      bdWrap.append(groupList);

      if (Array.isArray(breakdown.mcpServers) && breakdown.mcpServers.length > 0) {
        const srvHead = el("div", "cd-subhead");
        srvHead.append(el("span", null, "Contexto de servidores MCP (kind=mcpServer)"));
        bdWrap.append(srvHead);
        const srvList = el("div", "cd-minibars");
        for (const server of breakdown.mcpServers) {
          const row = el("div", "cd-minibar-row");
          const head = el("div", "cd-minibar-head");
          head.append(el("span", "cd-minibar-label", server.label), el("span", "cd-minibar-value", `${fmtPct(server.share, 1)} del total`));
          const bar = el("div", "cd-minibar");
          const seg = el("div", "cd-minibar-seg cd-minibar-server");
          seg.style.width = `${breakdown.mcpServerTotal > 0 ? (server.tokens / breakdown.mcpServerTotal) * 100 : 100}%`;
          const detail = T(`Contexto MCP: ${fmtExact(server.tokens)} tok · ${fmtPct(server.share, 1)} del total`);
          seg.title = detail;
          bar.append(seg);
          row.append(head, bar, el("div", "cd-minibar-detail", detail));
          srvList.append(row);
        }
        bdWrap.append(srvList);
      }

      if (Array.isArray(breakdown.topTools) && breakdown.topTools.length > 0) {
        const topHead = el("div", "cd-subhead");
        topHead.append(el("span", null, "Top herramientas por coste"));
        bdWrap.append(topHead);
        const topList = el("div", "cd-minibars");
        for (const tool of breakdown.topTools) {
          const row = el("div", "cd-minibar-row");
          const head = el("div", "cd-minibar-head");
          const labelText = el("span", "cd-minibar-label mono", tool.name);
          labelText.title = tool.mcp ? `${tool.serverLabel || ""} · MCP` : tool.serverLabel || tool.name;
          head.append(labelText, el("span", "cd-minibar-value", `${fmtPct(tool.shareOfTools, 1)} de herramientas`));
          const bar = el("div", "cd-minibar");
          const seg = el("div", `cd-minibar-seg ${tool.mcp ? "cd-minibar-defs-mcp" : "cd-minibar-tool"}`);
          seg.style.width = `${Math.max(0, Math.min(100, (tool.shareOfTools || 0) * 100))}%`;
          bar.append(seg);
          const detail = `defs ${fmtTokens(tool.defs)} + llamadas ${fmtTokens(tool.calls)} · total ${fmtTokens(tool.total)}`;
          row.append(head, bar, el("div", "cd-minibar-detail", detail));
          topList.append(row);
        }
        if (breakdown.rest && breakdown.rest.total > 0) {
          const row = el("div", "cd-minibar-row");
          const head = el("div", "cd-minibar-head");
          head.append(el("span", "cd-minibar-label", `Resto (${breakdown.rest.count} herramientas)`), el("span", "cd-minibar-value", `${fmtPct(breakdown.rest.shareOfTools, 1)} de herramientas`));
          const bar = el("div", "cd-minibar");
          const seg = el("div", "cd-minibar-seg cd-minibar-rest");
          seg.style.width = `${Math.max(0, Math.min(100, (breakdown.rest.shareOfTools || 0) * 100))}%`;
          bar.append(seg);
          const detail = `defs ${fmtTokens(breakdown.rest.defs)} · llamadas ${fmtTokens(breakdown.rest.calls)} · total ${fmtTokens(breakdown.rest.total)}`;
          row.append(head, bar, el("div", "cd-minibar-detail", detail));
          topList.append(row);
        }
        bdWrap.append(topList);
      }
      card.append(bdWrap);
    }

    if (tools.groups.length > 0) {
      const container = el("div", "cd-tooltree");
      for (const group of tools.groups) {
        const block = el("div", "cd-toolgroup");
        const head = el("div", "cd-toolgroup-head");
        const title = el("div", "cd-toolgroup-title");
        title.append(el("strong", null, group.displayName || group.label));
        if (group.mcp && group.displayName && group.displayName !== group.label) title.append(el("span", "cd-toolgroup-key", `· ${group.label}`));
        title.append(el("span", "cd-toolgroup-count", `${fmtNumber(group.activeToolCount)} activas${group.totalToolCount > group.activeToolCount ? ` · ${fmtNumber(group.totalToolCount - group.activeToolCount)} llamadas fuera del catálogo activo` : ""}`));
        head.append(title);
        const totals = el("div", "cd-toolgroup-totals");
        totals.append(el("span", null, `defs ${approx(active.estimated, fmtTokens(group.defs))}`), el("span", null, `llamadas ${approx(active.estimated, fmtTokens(group.calls))}`), el("b", null, `total ${approx(active.estimated, fmtTokens(group.total))}`), el("span", "cd-toolgroup-pct", fmtPct(group.share, 1)));
        head.append(totals);
        block.append(head);

        const table = el("table", "cd-table cd-tool-table");
        const headRow = el("tr");
        for (const [label, cls] of [["Herramienta", ""], ["Defs", "num"], ["Llamadas", "num"], ["Total", "num"], ["%", "num"]]) headRow.append(el("th", cls, label));
        const thead = el("thead");
        thead.append(headRow);
        table.append(thead);
        const tbody = el("tbody");
        for (const tool of group.tools) {
          const tr = el("tr");
          const name = el("td", "mono", tool.name);
          name.title = tool.mcpToolName ? `${tool.mcpServerName || ""} / ${tool.mcpToolName}` : tool.name;
          if (!tool.active) {
            const tag = el("span", "cd-tooltag", tool.deferred ? "diferida" : "no activa");
            name.append(" ", tag);
          }
          const val = (value) => (value > 0 ? approx(active.estimated, fmtTokens(value)) : "—");
          tr.append(name, el("td", "num", val(tool.defs)), el("td", "num", val(tool.calls)), el("td", "num", val(tool.total)), el("td", "num", fmtPct(tool.share, 1)));
          tbody.append(tr);
        }
        table.append(tbody);
        block.append(table);
        container.append(block);
      }
      card.append(detailsBlock(`Árbol por servidor y herramienta (${tools.groups.length} grupos)`, container, { className: "cd-sub" }));
    }

    if (tools.deferred.length > 0) {
      const deferredTable = el("table", "cd-table cd-tool-table");
      const headRow = el("tr");
      for (const [label, cls] of [["Herramienta diferida", ""], ["Servidor MCP", ""], ["Params", "num"], ["Desc", "num"]]) headRow.append(el("th", cls, label));
      const thead = el("thead");
      thead.append(headRow);
      deferredTable.append(thead);
      const tbody = el("tbody");
      for (const tool of tools.deferred) {
        const tr = el("tr");
        tr.append(el("td", "mono", tool.name), el("td", null, tool.mcpServerName || "—"), el("td", "num", tool.paramCount === null ? "—" : fmtNumber(tool.paramCount)), el("td", "num", tool.descriptionLength === null ? "—" : `${fmtNumber(tool.descriptionLength)} c`));
        tbody.append(tr);
      }
      deferredTable.append(tbody);
      card.append(detailsBlock(`Herramientas diferidas (${tools.deferred.length}) · fuera de la ventana`, deferredTable, { className: "cd-sub" }));
    }
    card.append(el("p", "cd-note", "Las herramientas diferidas no suman en la ventana. Una herramienta que fue llamada pero ya no está en el catálogo activo aparece en el árbol con sus llamadas y sin definición."));
    return card;
  }

  function buildSkillsCard(view) {
    const skills = view.skills;
    const instructions = view.instructions;
    const active = view.active;
    const runtimeUpdates = view.history?.instructionUpdates || { count: 0, items: [], totalChars: 0 };
    const card = makeCard("cd-skills", "Skills e instrucciones", "skills.list · instructions.getSources · instruction.update");
    card
      .querySelector(".cd-card-head")
      .append(infoIcon("Skills disponibles en el catálogo, skills invocadas en la sesión y fuentes de instrucciones. Las skills atribuidas en el contexto (kind=skill) viven en el bucket de mensajes. De instruction.update solo se muestran metadatos, nunca el contenido.", "Skills e instrucciones"));

    card.append(
      metricGrid([
        { label: "Skills disponibles", value: fmtNumber(skills.catalogTotal), sub: `${fmtNumber(skills.enabled)} activas · ${fmtNumber(skills.disabled)} inactivas`, title: "skills.list(): catálogo completo" },
        { label: "Skills invocadas", value: fmtNumber(skills.invokedCount), sub: "skills.getInvoked()", title: "Skills invocadas durante la sesión" },
        { label: "Skills atribuidas", value: approx(active.estimated, fmtTokens(skills.attributedTokens)), sub: `${fmtPct(skills.attributedShare, 1)} del total`, title: "Entradas kind=skill dentro de Mensajes" },
        {
          label: "Fuentes de instrucciones",
          value: fmtNumber(instructions.count),
          sub: instructions.count > 0 ? Object.entries(instructions.byType || {}).map(([key, value]) => `${key} ${value}`).join(" · ") : runtimeUpdates.count > 0 ? `0 archivos · ${fmtNumber(runtimeUpdates.count)} avisos runtime` : "sin archivos en esta sesión",
          title: "instructions.getSources(): metadatos; el contenido nunca se guarda"
        }
      ])
    );

    if (skills.rows.length > 0) {
      const table = el("table", "cd-table");
      const headRow = el("tr");
      for (const [label, cls] of [["Skill en contexto", ""], ["Origen", ""], ["Turno", "num"], ["Tokens", "num"], ["%", "num"]]) headRow.append(el("th", cls, label));
      const thead = el("thead");
      thead.append(headRow);
      table.append(thead);
      const tbody = el("tbody");
      for (const row of skills.rows) {
        const tr = el("tr");
        const name = el("td", "mono", row.name);
        name.title = row.description || row.name;
        tr.append(
          name,
          el("td", null, row.source || "—"),
          el("td", "num", row.invokedAtTurn !== null && row.invokedAtTurn !== undefined ? fmtNumber(row.invokedAtTurn) : "—"),
          el("td", "num", row.inAttribution ? approx(active.estimated, fmtTokens(row.tokens)) : "—"),
          el("td", "num", row.inAttribution ? fmtPct(row.share, 1) : "—")
        );
        tbody.append(tr);
      }
      table.append(tbody);
      card.append(table);
    } else {
      card.append(el("p", "cd-note", "No hay skills invocadas ni entradas kind=skill en la atribución actual."));
    }

    const catalogDetails = (() => {
      if (skills.catalogTotal === 0) return null;
      const list = el("ul", "cd-list");
      const rows = [...(skills.catalog || [])].sort((left, right) => String(left.source || "").localeCompare(String(right.source || "")) || String(left.name).localeCompare(String(right.name)));
      let lastSource = null;
      for (const skill of rows) {
        if (skill.source !== lastSource) {
          lastSource = skill.source;
          list.append(el("li", "cd-list-heading", `${skill.source || T("otros")} · ${fmtNumber(skills.bySource?.[skill.source] || 0)}`));
        }
        const li = el("li");
        li.append(el("span", "cd-name", skill.name), el("span", "cd-grow"), el("span", "cd-muted", skill.enabled === false ? "inactiva" : "activa"));
        list.append(li);
      }
      return detailsBlock(`Skills disponibles (${skills.catalogTotal}) · por origen`, list, { className: "cd-sub" });
    })();
    if (catalogDetails) card.append(catalogDetails);

    if (instructions.count > 0) {
      const table = el("table", "cd-table");
      const headRow = el("tr");
      for (const [label, cls] of [["Fuente de instrucciones", ""], ["Tipo", ""], ["Ubicación", ""], ["Chars", "num"]]) headRow.append(el("th", cls, label));
      const thead = el("thead");
      thead.append(headRow);
      table.append(thead);
      const tbody = el("tbody");
      for (const source of instructions.sources) {
        const tr = el("tr");
        const label = el("td", "mono", source.label || "—");
        label.title = source.sourcePath || source.id || "";
        tr.append(label, el("td", null, source.type || "—"), el("td", null, source.location || "—"), el("td", "num", source.contentLength === null ? "—" : fmtNumber(source.contentLength)));
        tbody.append(tr);
      }
      table.append(tbody);
      card.append(detailsBlock(`Fuentes de instrucciones (${instructions.count})`, table, { className: "cd-sub" }));
    } else {
      card.append(el("p", "cd-note", "Sin archivos de instrucciones descubiertos por instructions.getSources en esta sesión de chat (0 fuentes). En un repositorio con AGENTS.md o .github/copilot-instructions.md se listarían aquí como metadatos; su coste quedaría dentro del prompt del sistema y esta API no separa tokens por fuente."));
    }

    if (runtimeUpdates.count > 0) {
      const list = el("div", "cd-rows");
      for (const item of runtimeUpdates.items || []) {
        const row = el("div", "cd-row");
        const label = el("span", "cd-row-label", `${item.name || "instrucción"} · ${item.authority || "runtime"} · ${item.lifetime || "—"}`);
        label.title = `${item.name || ""} · boundary ${item.boundary || "—"} · fallback ${item.fallback || "—"}`;
        const value = el("span", "cd-row-value", `${fmtChars(item.chars)} · ${fmtTime(item.at)}`);
        row.append(label, value);
        list.append(row);
      }
      card.append(
        detailsBlock(
          `Avisos de instrucciones del runtime (${fmtNumber(runtimeUpdates.count)}) · ${fmtNumber(runtimeUpdates.totalChars)} chars`,
          list,
          { className: "cd-sub", open: false }
        )
      );
      card.append(el("p", "cd-note", "instruction.update en events.jsonl: solo nombre, autoridad, vigencia, longitud y hora; el contenido nunca se guarda. Pueden contribuir al residuo del bucket de mensajes, sin reparto demostrado."));
    }
    return card;
  }

  function buildUsageCard(view) {
    const usage = view.usage;
    const historyLast = usage.historyLastCall || null;
    const card = makeCard("cd-usage", "Uso de la sesión y caché", "usage.getMetrics · assistant.usage · events.jsonl");
    card
      .querySelector(".cd-card-head")
      .append(infoIcon("Datos del proveedor; no cambian con la base de medición. inputTokens incluye lecturas y escrituras de caché; hit = cacheReadTokens / inputTokens. La última llamada usa assistant.usage en vivo y, tras reabrir, el último session.usage_record del histórico local.", "Uso y caché"));

    const hits = el("div", "cd-hits");
    hits.append(
      hitBlock(
        "Caché de sesión",
        usage.cacheHit,
        usage.cacheHitBucket,
        usage.sessionAvailable ? `${fmtExact(usage.totals.cacheReadTokens)} / ${fmtExact(usage.totals.inputTokens)} tok` : T("usage.getMetrics sin datos todavía")
      )
    );
    if (usage.lastTurn) {
      hits.append(
        hitBlock(
          "Caché · última llamada",
          usage.lastTurn.hit,
          usage.lastTurn.hitBucket,
          `${fmtExact(usage.lastTurn.cacheReadTokens)} / ${fmtExact(usage.lastTurn.inputTokens)} tok`,
          usage.lastTurn.at ? T(`en vivo ${fmtTime(usage.lastTurn.at)}`) : ""
        )
      );
    } else if (historyLast) {
      hits.append(
        hitBlock(
          "Caché · última llamada",
          historyLast.hit,
          historyLast.hitBucket,
          `${fmtExact(historyLast.cacheReadTokens)} / ${fmtExact(historyLast.inputTokens)} tok`,
          historyLast.at ? `events.jsonl ${fmtTime(historyLast.at)}` : T("events.jsonl (histórico local)")
        )
      );
    } else {
      hits.append(hitBlock("Caché · última llamada", null, "none", T("Sin assistant.usage en vivo ni session.usage_record en el histórico local.")));
    }
    card.append(hits);

    const totals = usage.totals || {};
    const lastCallInput = usage.lastTurn
      ? usage.lastTurn.inputTokens
      : historyLast
        ? historyLast.inputTokens
        : usage.lastCall.inputTokens;
    const lastCallSource = usage.lastTurn
      ? T("assistant.usage en vivo")
      : historyLast
        ? T("session.usage_record · histórico local")
        : usage.lastCall.inputTokens
          ? "usage.getMetrics"
          : T("sin dato");
    const throughput = usage.throughput || {};
    const lastTps = throughput.lastCall || {};
    const sessionTps = throughput.session || {};
    const lastRateSource =
      lastTps.source === "live-assistant-usage"
        ? T("assistant.usage en vivo")
        : lastTps.source === "history-usage-record"
          ? T("session.usage_record · histórico local")
          : T("sin dato");
    const perf = el("div", "cd-perf");
    perf.append(el("div", "cd-subhead", T("Tokens por segundo (tk/s)")));
    perf.append(
      metricGrid([
        {
          label: T("Última llamada · salida (tk/s)"),
          value: fmtRate(lastTps.outputTps),
          sub: safeNum(lastTps.durationMs) === null ? lastRateSource : T(`salida: ${fmtExact(lastTps.outputTokens)} tok / ${fmtMs(lastTps.durationMs)}`),
          title: `outputTokens / duración total de la llamada (incluye TTFT). ${T("Fuente")}: ${lastRateSource}${lastTps.at ? ` · ${lastTps.at}` : ""}`
        },
        {
          label: T("Última llamada · generación (tk/s)"),
          value: fmtRate(lastTps.generationTps),
          sub: safeNum(lastTps.timeToFirstTokenMs) === null ? T("sin TTFT") : T(`TTFT ${fmtMs(lastTps.timeToFirstTokenMs)} · ${fmtExact(lastTps.generationMs)} ms generando`),
          title: "outputTokens / (duración − timeToFirstTokenMs): velocidad tras el primer token"
        },
        {
          label: T("Última llamada · prompt (tk/s)"),
          value: fmtRate(lastTps.prefillTps),
          sub: safeNum(lastTps.timeToFirstTokenMs) === null ? T("sin TTFT") : T(`${fmtExact(lastTps.inputTokens)} tok / TTFT ${fmtMs(lastTps.timeToFirstTokenMs)}`),
          title: "inputTokens / timeToFirstTokenMs: procesamiento del prompt antes del primer token"
        },
        {
          label: T("Sesión · salida media (tk/s)"),
          value: fmtRate(sessionTps.available ? sessionTps.outputTps : null),
          sub: sessionTps.available ? T(`${fmtNumber(sessionTps.requests)} solicitudes · ${fmtMs(sessionTps.durationMs)}`) : T("sin duración acumulada"),
          title: "outputTokens totales / totalApiDurationMs de usage.getMetrics"
        }
      ])
    );
    perf.append(
      el(
        "p",
        "cd-note",
        T(
          `tk/s de salida = outputTokens / duración; generación = outputTokens / (duración − TTFT); prompt = inputTokens / TTFT; sesión = outputTokens totales / duración acumulada de API (${fmtRate(sessionTps.totalTps)} total in+out).`
        )
      )
    );
    card.append(perf);
    card.append(
      metricGrid([
        { label: "Input total", value: fmtTokens(totals.inputTokens), sub: `${fmtExact(totals.inputTokens)} tok`, title: "Incluye cacheReadTokens y cacheWriteTokens" },
        { label: "Lecturas de caché", value: fmtTokens(totals.cacheReadTokens), sub: `${fmtExact(totals.cacheReadTokens)} tok`, title: "cacheReadTokens (incluidas en inputTokens)" },
        { label: "Escrituras de caché", value: fmtTokens(totals.cacheWriteTokens), sub: `${fmtExact(totals.cacheWriteTokens)} tok`, title: "cacheWriteTokens (incluidas en inputTokens)" },
        { label: "Input sin caché", value: fmtTokens(usage.uncachedInput), sub: `${fmtExact(usage.uncachedInput)} tok`, title: "inputTokens − cacheReadTokens − cacheWriteTokens" },
        { label: "Output", value: fmtTokens(totals.outputTokens), sub: `${fmtExact(totals.outputTokens)} tok` },
        { label: "Razonamiento", value: fmtTokens(totals.reasoningTokens), sub: "reasoningTokens del proveedor", title: "Incluido en output o reportado aparte según el proveedor" },
        { label: "Solicitudes", value: fmtNumber(totals.requests), sub: `${fmtNumber(usage.totalUserRequests)} iniciadas por usuario`, title: "API requests acumuladas por modelo" },
        {
          label: "Última llamada · input",
          value: fmtTokens(lastCallInput),
          sub: lastCallSource,
          title: "inputTokens de la última llamada principal"
        }
      ])
    );

    const detailRows = [];
    if (usage.lastTurn) {
      detailRows.push({ label: "Última llamada · output", value: `${fmtExact(usage.lastTurn.outputTokens)} tok` });
      detailRows.push({ label: "Última llamada · escrituras de caché", value: `${fmtExact(usage.lastTurn.cacheWriteTokens)} tok` });
      detailRows.push({ label: "Última llamada · razonamiento", value: `${fmtExact(usage.lastTurn.reasoningTokens)} tok` });
      detailRows.push({ label: "Última llamada · modelo", value: usage.lastTurn.model || shortModel(view.modelId) || "—", valueTitle: usage.lastTurn.model || "" });
      detailRows.push({ label: "Última llamada · duración", value: fmtMs(usage.lastTurn.duration) });
      detailRows.push({ label: "Última llamada · primer token (TTFT)", value: fmtMs(usage.lastTurn.timeToFirstTokenMs) });
      if (usage.lastTurn.toolTokenCount !== null && usage.lastTurn.toolTokenCount !== undefined) {
        detailRows.push({ label: "Última llamada · herramientas", value: `${fmtExact(usage.lastTurn.toolTokenCount)} tok · ${fmtNumber(usage.lastTurn.availableToolCount)} herramientas disponibles`, valueTitle: `toolTokenCount / availableToolCount (assistant.usage)` });
      }
    } else if (historyLast) {
      detailRows.push({ label: "Última llamada · origen", value: `events.jsonl (session.usage_record)${historyLast.at ? ` · ${fmtTime(historyLast.at)}` : ""}` });
      detailRows.push({ label: "Última llamada · output", value: `${fmtExact(historyLast.outputTokens)} tok` });
      detailRows.push({ label: "Última llamada · escrituras de caché", value: `${fmtExact(historyLast.cacheWriteTokens)} tok` });
      detailRows.push({ label: "Última llamada · razonamiento", value: `${fmtExact(historyLast.reasoningTokens)} tok` });
      detailRows.push({ label: "Última llamada · modelo", value: historyLast.model || shortModel(view.modelId) || "—", valueTitle: historyLast.model || "" });
      detailRows.push({ label: "Última llamada · initiator / fin", value: `${historyLast.initiator || "—"} / ${historyLast.finishReason || "—"}` });
      detailRows.push({ label: "Última llamada · duración", value: fmtMs(historyLast.duration) });
      detailRows.push({ label: "Última llamada · primer token (TTFT)", value: fmtMs(historyLast.timeToFirstTokenMs) });
      if (historyLast.toolTokenCount !== null && historyLast.toolTokenCount !== undefined) {
        detailRows.push({ label: "Última llamada · herramientas", value: `${fmtExact(historyLast.toolTokenCount)} tok · ${fmtNumber(historyLast.availableToolCount)} herramientas disponibles`, valueTitle: `toolTokenCount / availableToolCount (session.usage_record)` });
      }
    } else if (usage.lastCall.inputTokens !== null && usage.lastCall.inputTokens !== undefined) {
      detailRows.push({ label: "Última llamada · output (métricas)", value: `${fmtExact(usage.lastCall.outputTokens)} tok` });
      detailRows.push({ label: "Última llamada", value: "sin desglose de caché en vivo (se muestra solo el agregado de sesión)", valueTitle: "assistant.usage no estaba presente al abrir el panel" });
    }
    detailRows.push({ label: "Última llamada · tk/s (total in+out)", value: fmtRate(lastTps.totalTps) });
    detailRows.push({ label: "Sesión · tk/s (total in+out)", value: sessionTps.available ? fmtRate(sessionTps.totalTps) : "—" });
    detailRows.push({ label: "Modelo actual", value: usage.currentModel || shortModel(view.modelId) || "—", valueTitle: usage.currentModel || "" });
    detailRows.push({ label: "Duración acumulada de API", value: fmtMs(usage.totalApiDurationMs) });
    if (usage.sessionStartTime) detailRows.push({ label: "Inicio de sesión", value: usage.sessionStartTime });
    if (usage.totalPremiumRequestCost !== null) detailRows.push({ label: "Coste premium total", value: fmtNumber(usage.totalPremiumRequestCost) });
    card.append(rowsBlock(detailRows));

    if (!usage.sessionAvailable) card.append(el("p", "cd-alert-inline", "usage.getMetrics no devolvió todavía métricas de sesión."));
    if (usage.cacheTokensExceedInput) card.append(el("p", "cd-alert-inline", "Aviso: cacheRead + cacheWrite supera inputTokens; revisar la contabilidad del proveedor."));
    if (!usage.lastTurn && historyLast && safeNum(usage.lastCall.inputTokens) !== null && safeNum(historyLast.inputTokens) !== safeNum(usage.lastCall.inputTokens)) {
      card.append(el("p", "cd-note", `El último session.usage_record en disco (${fmtExact(historyLast.inputTokens)} tok) difiere de usage.getMetrics().lastCallInputTokens (${fmtExact(usage.lastCall.inputTokens)} tok) en ${fmtNumber(safeNum(historyLast.inputTokens) - safeNum(usage.lastCall.inputTokens))} tok; puede faltar un registro por volcar.`));
    }
    card.append(el("p", "cd-note", `Fórmula de caché: ${usage.cacheDenominatorNote}. La serie de crecimiento por petición y la caché de la última llamada tras reabrir están en la tarjeta Histórico y crecimiento (events.jsonl, solo lectura).`));

    if (Array.isArray(usage.models) && usage.models.length > 0) {
      const table = el("table", "cd-table");
      const headRow = el("tr");
      for (const [label, cls] of [["Modelo", ""], ["Req", "num"], ["Input", "num"], ["Caché R", "num"], ["Caché W", "num"], ["Output", "num"]]) headRow.append(el("th", cls, label));
      const thead = el("thead");
      thead.append(headRow);
      table.append(thead);
      const tbody = el("tbody");
      for (const model of usage.models) {
        const tr = el("tr");
        const name = el("td", "mono", model.model);
        name.title = model.model;
        tr.append(name, el("td", "num", fmtNumber(model.requests)), el("td", "num", fmtTokens(model.inputTokens)), el("td", "num", fmtTokens(model.cacheReadTokens)), el("td", "num", fmtTokens(model.cacheWriteTokens)), el("td", "num", fmtTokens(model.outputTokens)));
        tbody.append(tr);
      }
      table.append(tbody);
      card.append(detailsBlock(`Por modelo (${usage.models.length})`, table, { className: "cd-sub" }));
    }
    return card;
  }

  function buildSeriesChart(series, compactions, options = {}) {
    const metric = options.metric === "tools" ? "tools" : "input";
    const wrap = el("div", "cd-chart-wrap");
    if (!Array.isArray(series) || series.length === 0) {
      wrap.append(el("p", "cd-note", "Sin registros session.usage_record todavía."));
      return wrap;
    }
    const width = 300;
    const height = 96;
    const top = 4;
    const left = 1;
    const right = 1;
    const bottom = 2;
    const plotW = width - left - right;
    const plotH = height - top - bottom;
    const valueOf = (item) => (metric === "tools" ? safeNum(item?.toolTokenCount) || 0 : safeNum(item?.inputTokens) || 0);
    const maxValue = Math.max(...series.map(valueOf), 1);
    const slot = plotW / series.length;
    const barW = Math.max(1, Math.min(5, slot * 0.72));
    const svg = svgEl("svg", {
      viewBox: `0 0 ${width} ${height}`,
      class: "cd-chart",
      role: "img",
      "aria-label": metric === "tools" ? `Serie de ${series.length} llamadas; toolTokenCount máximo ${fmtExact(maxValue)} tokens` : `Serie de ${series.length} llamadas; input máximo ${fmtExact(maxValue)} tokens`
    });
    svg.append(svgEl("line", { x1: left, y1: top + plotH, x2: width - right, y2: top + plotH, class: "cd-chart-axis" }));

    for (const compaction of compactions || []) {
      const markerTs = compaction.completedAt || compaction.startedAt || compaction.at;
      if (!markerTs || (series[0].at && markerTs < series[0].at)) continue;
      let index = series.findIndex((item) => item.at && item.at >= markerTs);
      if (index < 0) index = series.length;
      const x = left + index * slot;
      const marker = svgEl("line", { x1: x, y1: top, x2: x, y2: top + plotH, class: "cd-chart-marker" });
      const markerTitle = svgEl("title");
      markerTitle.textContent = `Compactación${compaction.trigger ? ` (${compaction.trigger})` : ""}: ${fmtExact(compaction.preCompactionTokens)} → ${fmtExact(compaction.postCompactionTokens)} tokens`;
      marker.append(markerTitle);
      svg.append(marker);
    }

    series.forEach((item, index) => {
      const value = valueOf(item);
      const barHeight = Math.max(1, (value / maxValue) * plotH);
      const x = left + index * slot + (slot - barW) / 2;
      const y = top + plotH - barHeight;
      const rect = svgEl("rect", {
        x: x.toFixed(2),
        y: y.toFixed(2),
        width: barW.toFixed(2),
        height: barHeight.toFixed(2),
        rx: Math.min(1.2, barW / 2).toFixed(2),
        class: metric === "tools" ? "cd-chart-bar cd-chart-tools" : `cd-chart-bar cd-chart-hit-${item.hitBucket || "none"}`
      });
      const barTitle = svgEl("title");
      const tpsSuffix = safeNum(item.outputTps) === null ? "" : ` · ${fmtRate(item.outputTps, 1)}`;
      barTitle.textContent =
        metric === "tools"
          ? T(`${fmtTime(item.at)} · ${fmtExact(value)} tok en herramientas · ${fmtNumber(item.availableToolCount)} herramientas disponibles · input ${fmtExact(item.inputTokens)} · caché ${item.hit === null || item.hit === undefined ? "—" : fmtPct(item.hit, 1)}`)
          : `${fmtTime(item.at)} · ${fmtExact(value)} input · caché ${item.hit === null || item.hit === undefined ? "—" : fmtPct(item.hit, 1)} · ${fmtExact(item.outputTokens)} output · ${fmtMs(item.duration)}${item.finishReason ? ` · ${item.finishReason}` : ""}${tpsSuffix}`;
      rect.append(barTitle);
      svg.append(rect);
    });
    wrap.append(svg);

    const meta = el("div", "cd-chart-meta");
    meta.append(el("span", null, `0 → ${fmtTokens(maxValue)} tok · ${fmtNumber(series.length)} llamadas`));
    if (metric === "tools") {
      const toolsItems = series.filter((item) => item.toolTokenCount !== null && item.toolTokenCount !== undefined);
      const lastTools = toolsItems.at(-1);
      meta.append(el("span", null, lastTools ? `${fmtTokens(lastTools.toolTokenCount)} tok · ${fmtNumber(lastTools.availableToolCount)} herramientas disponibles` : "—"));
    } else {
      meta.append(el("span", null, series[0]?.at && series.at(-1)?.at ? `${fmtTime(series[0].at)} → ${fmtTime(series.at(-1).at)}` : ""));
    }
    wrap.append(meta);

    const legend = el("div", "cd-chart-legend");
    if (metric === "tools") {
      const chip = el("span", "cd-chart-legend-item");
      chip.append(el("i", "cd-chart-swatch cd-chart-swatch-tools"), el("span", null, "toolTokenCount por llamada"));
      legend.append(chip);
    } else {
      for (const [bucket, label] of [
        ["green", "≥90%"],
        ["lime", "80–90%"],
        ["yellow", "70–80%"],
        ["orange", "60–70%"],
        ["red", "<60%"]
      ]) {
        const chip = el("span", "cd-chart-legend-item");
        chip.append(el("i", `cd-chart-swatch cd-chart-swatch-${bucket}`), el("span", null, label));
        legend.append(chip);
      }
      legend.append(el("span", "cd-chart-legend-note", "color = caché"));
    }
    wrap.append(legend);
    return wrap;
  }

  function buildSeriesTable(series) {
    const wrap = el("div", "cd-history-table-wrap");
    if (!Array.isArray(series) || series.length === 0) {
      wrap.append(el("p", "cd-note", "Sin registros session.usage_record todavía."));
      return wrap;
    }
    const table = el("table", "cd-table cd-history-table");
    const headRow = el("tr");
    for (const [label, cls] of [["Hora", ""], ["Input", "num"], ["Caché", "num"], ["Out", "num"], ["Herramientas", "num"], ["tk/s", "num"], ["ms", "num"]]) headRow.append(el("th", cls, label));
    const thead = el("thead");
    thead.append(headRow);
    table.append(thead);
    const tbody = el("tbody");
    const rows = [...series].reverse().slice(0, 60);
    for (const item of rows) {
      const tr = el("tr");
      const time = el("td", null, fmtTime(item.at));
      time.title = `${item.at || ""} · ${item.model || ""} · ${item.initiator || ""}${item.finishReason ? ` · ${item.finishReason}` : ""}`;
      const toolsCell = el("td", "num", item.toolTokenCount === null || item.toolTokenCount === undefined ? "—" : fmtTokens(item.toolTokenCount));
      toolsCell.title = item.toolTokenCount === null || item.toolTokenCount === undefined ? "" : T(`${fmtExact(item.toolTokenCount)} tok · ${fmtNumber(item.availableToolCount)} herramientas disponibles`);
      const tpsCell = el("td", "num", fmtRateValue(item.outputTps, 1));
      tpsCell.title = safeNum(item.outputTps) === null ? "" : T(`${fmtRate(item.outputTps, 2)} de salida · ${fmtRate(item.generationTps, 2)} generación · ${fmtRate(item.prefillTps, 2)} prompt`);
      tr.append(
        time,
        el("td", "num", fmtTokens(item.inputTokens)),
        el("td", "num", item.hit === null || item.hit === undefined ? "—" : fmtPct(item.hit, 1)),
        el("td", "num", fmtTokens(item.outputTokens)),
        toolsCell,
        tpsCell,
        el("td", "num", item.duration === null || item.duration === undefined ? "—" : fmtMillisecondsShort(item.duration))
      );
      tbody.append(tr);
    }
    table.append(tbody);
    wrap.append(table);
    if (series.length > rows.length) {
      wrap.append(el("p", "cd-note", `Mostrando las últimas ${rows.length} de ${fmtNumber(series.length)} llamadas.`));
    }
    return wrap;
  }

  function fmtMillisecondsShort(value) {
    const number = safeNum(value);
    if (number === null) return "—";
    return number >= 1000 ? `${(number / 1000).toFixed(1)}s` : `${Math.round(number)}`;
  }

  function buildHistoryCard(view) {
    const history = view.history;
    const usage = history.usage;
    const rec = view.reconciliation;
    const card = makeCard("cd-history", "Histórico y crecimiento", "events.jsonl · solo lectura · experimental");
    card
      .querySelector(".cd-card-head")
      .append(
        infoIcon(
          "Adaptador incremental de solo lectura sobre el log persistido de la sesión (events.jsonl). Extrae únicamente métricas de session.usage_record, metadatos de compactación, instrucciones del runtime y reanudaciones; nunca guarda mensajes, resúmenes ni contenido de instrucciones. El formato es interno y puede cambiar.",
          "Histórico local"
        )
      );

    const topRow = el("div", "cd-history-top");
    const toggle = el("button", "cd-mini-btn", history.disabled ? "Activar histórico local" : "Desactivar histórico local");
    toggle.type = "button";
    toggle.disabled = busyHistory;
    toggle.title = history.disabled
      ? "Volver a leer events.jsonl en solo lectura para recuperar serie, caché y compactaciones"
      : "Dejar de leer events.jsonl; el panel seguirá funcionando solo con las RPC de la sesión";
    toggle.addEventListener("click", () => applyHistoryEnabled(Boolean(history.disabled)));
    topRow.append(toggle);
    if (history.file.exists) {
      topRow.append(el("span", "cd-history-file", `${history.file.name} · ${fmtNumber(Math.round(history.file.sizeBytes / 1024))} KB · ${fmtMs(history.lastReadMs)}`));
    }
    card.append(topRow);

    if (history.disabled) {
      card.append(el("p", "cd-note", "Histórico local desactivado en preferences.json. La serie de crecimiento, la caché tras reabrir y el detalle de compactaciones no se consultan; el resto del panel sigue operativo con las RPC de la sesión."));
      return card;
    }
    if (!history.available) {
      card.append(el("p", "cd-note", history.error ? `Histórico local no disponible: ${history.error}` : "events.jsonl todavía no existe o no contiene eventos relevantes; se reintentará en la próxima recarga."));
      return card;
    }

    const last = usage.last;
    card.append(
      metricGrid([
        {
          label: "Llamadas registradas",
          value: fmtNumber(usage.count),
          sub: usage.seriesTruncated ? `serie: últimas ${fmtNumber(usage.seriesLimit)} (${fmtNumber(usage.seriesDropped)} omitidas)` : `${fmtNumber(usage.series.length)} en la serie`,
          title: "session.usage_record en events.jsonl; los totales cuentan todas las llamadas"
        },
        {
          label: "Última llamada · input",
          value: last ? fmtTokens(last.inputTokens) : "—",
          sub: last?.at ? `${fmtTime(last.at)} · ${last.initiator || "—"}` : "sin registros",
          title: last ? `${fmtExact(last.inputTokens)} tokens · ${last.model || ""} · ${last.at || ""}` : ""
        },
        {
          label: "Caché · última llamada",
          value: last && last.hit !== null && last.hit !== undefined ? fmtPct(last.hit, 1) : "—",
          sub: last ? `${fmtTokens(last.cacheReadTokens)} / ${fmtTokens(last.inputTokens)} tok` : "—",
          title: "Recuperada de session.usage_record aunque assistant.usage ya no esté en vivo (reabrir/recargar)"
        },
        {
          label: "Pico de input",
          value: usage.maxInput ? fmtTokens(usage.maxInput.inputTokens) : "—",
          sub: usage.maxInput?.at ? fmtTime(usage.maxInput.at) : "—",
          title: usage.maxInput ? `${fmtExact(usage.maxInput.inputTokens)} tokens · ${usage.maxInput.model || ""}` : ""
        },
        {
          label: "Herramientas · última llamada",
          value: last && last.toolTokenCount !== null && last.toolTokenCount !== undefined ? fmtTokens(last.toolTokenCount) : "—",
          sub: last && last.toolTokenCount !== null && last.toolTokenCount !== undefined ? `${fmtNumber(last.availableToolCount)} herramientas disponibles` : "—",
          title: "toolTokenCount y availableToolCount de la última llamada (session.usage_record)"
        },
        {
          label: "tk/s · última llamada",
          value: last ? fmtRate(last.outputTps) : "—",
          sub: last ? T(`generación ${fmtRate(last.generationTps)}`) : "—",
          title: "outputTokens / duración y outputTokens / (duración − TTFT) de la última llamada (session.usage_record)"
        }
      ])
    );

    const compactionsForChart = view.compactions.items || [];
    const chartWrap = buildSeriesChart(usage.series, compactionsForChart);
    const toolsChartWrap = buildSeriesChart(usage.series, compactionsForChart, { metric: "tools" });
    const tableWrap = buildSeriesTable(usage.series);
    chartWrap.hidden = historyView !== "chart";
    toolsChartWrap.hidden = historyView !== "tools";
    tableWrap.hidden = historyView !== "table";

    const toolsItems = usage.series.filter((item) => item.toolTokenCount !== null && item.toolTokenCount !== undefined);
    const toolsLast = toolsItems.at(-1);
    const toolsMaxAvailable = toolsItems.reduce((best, item) => {
      const count = safeNum(item.availableToolCount);
      return count !== null && (best === null || count > best) ? count : best;
    }, null);
    const inputNote = el(
      "p",
      "cd-note",
      `Altura = inputTokens por llamada; cada barra es un session.usage_record y la línea discontinua marca una compactación. ${usage.byInitiator && Object.keys(usage.byInitiator).length ? `Iniciadas por: ${Object.entries(usage.byInitiator).map(([key, value]) => `${key} ${fmtNumber(value.count)}`).join(" · ")}.` : ""}`
    );
    const toolsNote = el(
      "p",
      "cd-note",
      toolsItems.length > 0
        ? `Altura = toolTokenCount por llamada; cada barra es un session.usage_record y la línea discontinua marca una compactación. Herramientas disponibles: última ${fmtNumber(toolsLast.availableToolCount)} · máx ${fmtNumber(toolsMaxAvailable)}.`
        : "Sin datos de toolTokenCount en los registros."
    );
    inputNote.hidden = historyView !== "chart";
    toolsNote.hidden = historyView !== "tools";

    const viewSwitch = el("div", "cd-history-views");
    viewSwitch.setAttribute("role", "group");
    viewSwitch.setAttribute("aria-label", "Vista de la serie de llamadas");
    for (const [key, label] of [["chart", "Barras"], ["tools", "Herramientas"], ["table", "Tabla"]]) {
      const button = el("button", `cd-mini-btn${historyView === key ? " is-active" : ""}`, label);
      button.type = "button";
      button.dataset.historyView = key;
      button.setAttribute("aria-pressed", historyView === key ? "true" : "false");
      button.addEventListener("click", () => {
        historyView = key;
        chartWrap.hidden = key !== "chart";
        toolsChartWrap.hidden = key !== "tools";
        tableWrap.hidden = key !== "table";
        inputNote.hidden = key !== "chart";
        toolsNote.hidden = key !== "tools";
        for (const sibling of viewSwitch.querySelectorAll("button")) {
          const active = sibling.dataset.historyView === key;
          sibling.classList.toggle("is-active", active);
          sibling.setAttribute("aria-pressed", active ? "true" : "false");
        }
      });
      viewSwitch.append(button);
    }
    card.append(viewSwitch, chartWrap, toolsChartWrap, tableWrap, inputNote, toolsNote);

    const deltas = rec.historyVsMetrics;
    if (deltas && deltas.available) {
      const inSync = [deltas.requestsDelta, deltas.inputTokensDelta, deltas.outputTokensDelta, deltas.cacheReadTokensDelta, deltas.reasoningTokensDelta].every((value) => Math.abs(value || 0) <= 1);
      const summary = `usage_record vs usage.getMetrics: Δ solicitudes ${fmtNumber(deltas.requestsDelta)} · Δ input ${fmtNumber(deltas.inputTokensDelta)} tok · Δ output ${fmtNumber(deltas.outputTokensDelta)} tok · Δ caché R ${fmtNumber(deltas.cacheReadTokensDelta)} tok`;
      if (inSync) {
        card.append(el("p", "cd-note", `${summary}. Ambos miden la misma sesión (Δ ≤ 1 tok).`));
      } else {
        card.append(el("p", "cd-alert-inline", `${summary}. Diferencia posiblemente por un registro aún sin volcar o por contabilidad distinta.`));
      }
    }
    return card;
  }

  function buildCompactionsCard(view) {
    const compactions = view.compactions;
    const items = Array.isArray(compactions.items) ? compactions.items : [];
    const latest = compactions.latest || items.at(-1) || null;
    const card = makeCard("cd-compactions", "Compactaciones", "getContextAttribution · session.compaction_* · events.jsonl");
    card
      .querySelector(".cd-card-head")
      .append(
        infoIcon(
          "El contador viene de getContextAttribution().compactions.count. El detalle se reconstruye emparejando session.compaction_start y session.compaction_complete en events.jsonl (solo lectura): tokens antes/después, mensajes eliminados, checkpoint y llamada de compactación. El resumen generado y las instrucciones personalizadas nunca se guardan; solo su longitud.",
          "Compactaciones"
        )
      );

    card.append(
      metricGrid([
        { label: "Contador (atribución)", value: compactions.available ? fmtNumber(compactions.count) : "—", sub: "getContextAttribution().compactions.count", title: "Contador que reporta el runtime" },
        { label: "En histórico", value: fmtNumber(compactions.historyCount ?? 0), sub: compactions.startedCount || compactions.completedCount ? `${fmtNumber(compactions.startedCount)} start · ${fmtNumber(compactions.completedCount)} complete` : view.history.disabled ? "histórico desactivado" : "eventos emparejados", title: "Compactaciones reconstruidas de events.jsonl" },
        {
          label: "Última · reducción",
          value: latest && latest.tokensRemoved !== null && latest.tokensRemoved !== undefined ? `−${fmtTokens(latest.tokensRemoved)}` : "—",
          sub: latest ? `${latest.preCompactionTokens !== null ? fmtTokens(latest.preCompactionTokens) : "—"} → ${latest.postCompactionTokens !== null ? fmtTokens(latest.postCompactionTokens) : "—"} tok` : "sin compactación",
          title: latest ? `−${fmtExact(latest.tokensRemoved)} tokens · ${fmtNumber(latest.messagesRemoved)} mensajes eliminados` : ""
        },
        {
          label: "Checkpoint / resultado",
          value: latest && latest.checkpointNumber !== null && latest.checkpointNumber !== undefined ? `#${fmtNumber(latest.checkpointNumber)}` : "—",
          sub: latest ? `${latest.outcome || (latest.inProgress ? T("en curso") : "—")} · ${latest.trigger || "—"}` : "—",
          title: latest?.tokenAccountingBasis || ""
        }
      ])
    );

    if (compactions.mismatch !== null && compactions.mismatch !== 0 && view.history.available) {
      card.append(el("p", "cd-alert-inline", `getContextAttribution informa ${fmtNumber(compactions.count)} compactaciones y events.jsonl contiene ${fmtNumber(compactions.historyCount)}; puede haber eventos anteriores al log actual o aún sin volcar.`));
    }

    if (items.length > 0) {
      const list = el("div", "cd-compaction-list");
      const ordered = [...items].reverse();
      ordered.forEach((item, index) => {
        const details = el("details", "cd-compaction");
        details.open = index === 0 || ordered.length === 1;
        const summary = el("summary", "cd-compaction-summary");
        const when = item.completedAt || item.startedAt || item.at;
        const outcome = item.inProgress ? T("en curso") : item.outcome || (item.success ? "ok" : item.success === false ? T("fallida") : "—");
        summary.append(
          el("span", "cd-compaction-when", when ? fmtTime(when) : "—"),
          el("span", "cd-compaction-tag", `${item.trigger || "—"} · ${outcome}`),
          el("span", "cd-spacer"),
          el("b", "cd-compaction-delta", item.preCompactionTokens !== null || item.postCompactionTokens !== null ? `${fmtTokens(item.preCompactionTokens)} → ${fmtTokens(item.postCompactionTokens)}` : "—")
        );
        details.append(summary);

        const rows = [];
        if (item.startedAt || item.completedAt) rows.push({ label: "Inicio / fin", value: `${item.startedAt ? fmtTime(item.startedAt) : "—"} → ${item.completedAt ? fmtTime(item.completedAt) : T("en curso")}` });
        rows.push({ label: "Disparo / ejecución", value: `${item.trigger || "—"} · ${item.execution || "—"}` });
        if (item.outcome || item.success !== null) {
          const result = `${item.success === true ? "ok" : item.success === false ? T("fallida") : "—"} · ${item.outcome || "—"}${item.outcomeReason ? ` (${item.outcomeReason})` : ""}${item.failureReason ? ` · ${item.failureReason}` : ""}${item.hasError ? ` · ${T("con error")}` : ""}`;
          rows.push({ label: "Resultado", value: result });
        }
        if (item.model) rows.push({ label: "Modelo", value: shortModel(item.model), valueTitle: item.model });
        if (item.preCompactionTokens !== null || item.postCompactionTokens !== null) {
          const removed = item.tokensRemoved;
          const pct = item.preCompactionTokens > 0 && removed !== null ? fmtPct(removed / item.preCompactionTokens, 1) : null;
          rows.push({ label: "Tokens antes → después", value: `${fmtExact(item.preCompactionTokens)} → ${fmtExact(item.postCompactionTokens)}${removed !== null ? ` (−${fmtExact(removed)}${pct ? `, ${pct}` : ""})` : ""}` });
        }
        const beforeParts = [item.systemTokensBefore, item.conversationTokensBefore, item.toolDefinitionsTokensBefore];
        if (beforeParts.some((value) => value !== null && value !== undefined)) {
          rows.push({ label: "Antes: sist / conv / tools", value: beforeParts.map((value) => (value === null || value === undefined ? "—" : fmtTokens(value))).join(" · ") });
        }
        const afterParts = [item.systemTokensAfter, item.conversationTokensAfter, item.toolDefinitionsTokensAfter];
        if (afterParts.some((value) => value !== null && value !== undefined)) {
          rows.push({ label: "Después: sist / conv / tools", value: afterParts.map((value) => (value === null || value === undefined ? "—" : fmtTokens(value))).join(" · ") });
        }
        if (item.preCompactionMessagesLength !== null || item.messagesRemoved !== null) {
          rows.push({ label: "Mensajes: antes / quitados", value: `${fmtNumber(item.preCompactionMessagesLength)} / ${fmtNumber(item.messagesRemoved)}${item.preCompactionMessagesLength ? ` (${fmtPct(item.messagesRemoved ? item.messagesRemoved / item.preCompactionMessagesLength : null, 1)})` : ""}` });
        }
        if (item.checkpointNumber !== null || item.tokenAccountingBasis) {
          rows.push({ label: "Checkpoint / base contable", value: `${item.checkpointNumber !== null ? `#${fmtNumber(item.checkpointNumber)}` : "—"}${item.tokenAccountingBasis ? ` · ${item.tokenAccountingBasis}` : ""}` });
        }
        if (item.durationMs !== null) rows.push({ label: "Duración", value: fmtMs(item.durationMs) });
        const used = item.compactionTokensUsed;
        if (used) {
          const parts = [];
          if (used.inputTokens !== null) parts.push(`input ${fmtExact(used.inputTokens)}`);
          if (used.outputTokens !== null) parts.push(`output ${fmtExact(used.outputTokens)}`);
          if (used.cacheReadTokens !== null) parts.push(T(`caché R ${fmtExact(used.cacheReadTokens)}`));
          if (used.requestCount !== null) parts.push(`${fmtNumber(used.requestCount)} req`);
          if (parts.length > 0) rows.push({ label: "Llamada de compactación", value: parts.join(" · ") });
        }
        if (item.summaryChars !== null) rows.push({ label: "Resumen generado", value: `${fmtNumber(item.summaryChars)} chars (contenido no almacenado)` });
        if (item.customInstructionsChars) rows.push({ label: "Instrucciones /compact", value: `${fmtNumber(item.customInstructionsChars)} chars (contenido no almacenado)` });
        details.append(rowsBlock(rows));
        list.append(details);
      });
      card.append(list);
    } else if (view.history.disabled) {
      card.append(el("p", "cd-note", `Detalle desactivado con el histórico local. El contador de atribución marca ${fmtNumber(compactions.count)} compactación(es).`));
    } else if (compactions.count > 0 && view.history.available) {
      card.append(el("p", "cd-note", `getContextAttribution informa ${fmtNumber(compactions.count)} compactación(es), pero no hay eventos session.compaction_start/complete en el histórico local accesible.`));
    }
    card.append(el("p", "cd-note", compactions.note));
    return card;
  }

  function buildMessagesCard(view) {
    const heaviest = view.heaviestMessages;
    if (!heaviest || !Array.isArray(heaviest.messages) || heaviest.messages.length === 0) return null;
    const card = makeCard("cd-messages", "Mensajes más pesados", "getContextHeaviestMessages");
    card
      .querySelector(".cd-card-head")
      .append(infoIcon("Lista informativa de los mensajes individuales más pesados según el tokenizador. No se suma al desglose de familias; úsala para localizar qué mensajes ocupan más contexto.", "Mensajes más pesados"));

    const roleLabels = { user: "Usuario", assistant: "Asistente", tool: "Herramienta", system: "Sistema", other: "Otro" };
    const countLabel = (count) => `${fmtNumber(count)} ${count === 1 ? "mensaje" : "mensajes"}`;
    const byRole = Array.isArray(heaviest.byRole) ? heaviest.byRole.filter((item) => item && item.count > 0) : [];
    const topCount = heaviest.count || heaviest.messages.length;
    const topSum = heaviest.topTokens || heaviest.messages.reduce((sum, message) => sum + (safeNum(message.tokens) || 0), 0);
    if (byRole.length > 0) {
      const roleBox = el("div", "cd-role-breakdown");
      const roleBar = el("div", "cd-role-bar");
      roleBar.setAttribute("role", "img");
      roleBar.setAttribute("aria-label", `Desglose por rol de los ${topCount} mensajes más pesados`);
      for (const role of byRole) {
        const label = T(roleLabels[role.role] || roleLabels.other);
        const seg = el("div", `cd-role-seg cd-role-${role.role}`);
        seg.style.width = `${Math.max(0, Math.min(100, (role.shareOfTop || 0) * 100))}%`;
        seg.title = T(`${label}: ${countLabel(role.count)} · ${fmtExact(role.tokens)} tok · ${fmtPct(role.shareOfTop, 1)} del top ${fmtNumber(topCount)}`);
        roleBar.append(seg);
      }
      roleBox.append(roleBar);
      const roleRows = el("div", "cd-role-rows");
      for (const role of byRole) {
        const label = T(roleLabels[role.role] || roleLabels.other);
        const row = el("div", "cd-role-row");
        row.append(el("i", `cd-role-dot cd-role-${role.role}`));
        row.append(el("span", "cd-role-name", `${label}: ${countLabel(role.count)}`));
        row.append(el("span", "cd-role-value", `${fmtExact(role.tokens)} tok · ${fmtPct(role.shareOfTop, 1)} del top`));
        roleRows.append(row);
      }
      roleBox.append(roleRows);
      card.append(roleBox);
      card.append(el("p", "cd-note", `Desglose por rol de los ${fmtNumber(topCount)} mensajes más pesados (top ${fmtNumber(topCount)}). Los porcentajes de rol son relativos a la suma de ese top (${fmtExact(topSum)} tok), no al total de la ventana.`));
    }

    const table = el("table", "cd-table");
    const headRow = el("tr");
    for (const [label, cls] of [["Mensaje", ""], ["Rol", ""], ["Tokens", "num"], ["%", "num"]]) headRow.append(el("th", cls, label));
    const thead = el("thead");
    thead.append(headRow);
    table.append(thead);
    const tbody = el("tbody");
    for (const message of heaviest.messages) {
      const tr = el("tr");
      const label = el("td", "mono", message.label || message.id || "—");
      label.title = message.id || "";
      tr.append(label, el("td", null, message.role || "—"), el("td", "num", fmtExact(message.tokens)), el("td", "num", fmtPct(message.share, 1)));
      tbody.append(tr);
    }
    table.append(tbody);
    card.append(
      detailsBlock(
        heaviest.messages.length > 5 ? `Ver los ${heaviest.messages.length} mensajes más pesados` : `Ver ${heaviest.messages.length} mensajes más pesados`,
        table,
        { className: "cd-sub", open: false }
      )
    );
    card.append(el("p", "cd-note", `Total de referencia de la lista: ${fmtExact(heaviest.totalTokens)} tok. Los porcentajes son relativos a ese total de la lista, no al total de la ventana.`));
    return card;
  }

  function buildDiagnosticsCard(snap) {
    const view = snap.view;
    const probes = snap.probes || {};
    const checks = snap.checks || {};
    const entries = Object.entries(probes);
    const okCount = entries.filter(([, value]) => value.ok).length;
    const card = makeCard("cd-diag", "Diagnóstico y fuentes", "sonda local · solo lectura");
    card.append(
      badges([
        { label: `RPC ${okCount}/${entries.length} ok`, state: entries.length > 0 && okCount === entries.length ? "ok" : "warn" },
        { label: `Base activa: ${view.base.active}`, state: view.base.fallback ? "warn" : "ok" },
        { label: `Contexto en vivo: ${fmtMs(view.collectMs)}`, state: "" },
        { label: `Sesión ${view.sessionId ? String(view.sessionId).slice(0, 8) : "—"}`, state: "" }
      ])
    );

    const rec = view.reconciliation;
    const history = view.history;
    const deltas = rec.historyVsMetrics || {};
    const recRows = [
      { label: "Ventana actual · total / fuente", value: view.bases.window.available ? `${fmtExact(view.bases.window.total)} · ${view.bases.window.source}` : "—", valueTitle: view.bases.window.sourceLabel },
      { label: "Última llamada · total / fuente", value: view.bases.provider.available ? `${fmtExact(view.bases.provider.total)} · ${view.bases.provider.source}` : "—", valueTitle: view.bases.provider.sourceLabel },
      { label: "metadata.contextInfo.totalTokens", value: rec.contextInfoTotal !== null ? fmtExact(rec.contextInfoTotal) : "—" },
      { label: "session.usage_info.currentTokens", value: rec.liveUsageInfoCurrentTokens !== null ? fmtExact(rec.liveUsageInfoCurrentTokens) : "—" },
      { label: "getContextAttribution.totalTokens", value: rec.attributionTotal !== null ? fmtExact(rec.attributionTotal) : "—" },
      { label: "Δ ventana − atribución", value: rec.deltaWindowMinusAttribution !== null ? fmtNumber(rec.deltaWindowMinusAttribution) : "—" },
      { label: "Δ mensajes (contextInfo − atribución)", value: rec.deltaConversationMinusMessages !== null ? fmtNumber(rec.deltaConversationMinusMessages) : "—" },
      { label: "Δ system prompt", value: rec.deltaSystemMinusSystemPrompt !== null ? fmtNumber(rec.deltaSystemMinusSystemPrompt) : "—" },
      { label: "Δ definiciones de herramientas", value: rec.deltaToolDefinitionsMinusDefinitions !== null ? fmtNumber(rec.deltaToolDefinitionsMinusDefinitions) : "—" },
      { label: "Histórico local · events.jsonl", value: history.disabled ? "desactivado" : history.available ? `${view.history.file.name} · ${fmtNumber(view.history.file.sizeBytes)} B · ${fmtNumber(history.usage.count)} usage_record` : "no disponible", valueTitle: history.error || view.history.readAt || "" },
      { label: "Δ usage_record − usage.getMetrics (solicitudes)", value: deltas.available ? fmtNumber(deltas.requestsDelta) : "—" },
      { label: "Δ usage_record − usage.getMetrics (input)", value: deltas.available ? `${fmtNumber(deltas.inputTokensDelta)} tok` : "—" },
      { label: "Δ usage_record − usage.getMetrics (output)", value: deltas.available ? `${fmtNumber(deltas.outputTokensDelta)} tok` : "—" },
      { label: "Compactaciones atribución / histórico", value: `${fmtNumber(view.compactions.count)} / ${fmtNumber(view.compactions.historyCount ?? 0)}` },
      { label: "instruction.update (avisos runtime)", value: history.disabled ? "desactivado" : `${fmtNumber(history.instructionUpdates.count)} · ${fmtNumber(history.instructionUpdates.totalChars)} chars` },
      { label: "session.resume observados", value: history.disabled ? "desactivado" : `${fmtNumber(history.resumes.count)}${history.resumes.last?.at ? ` · ${fmtTime(history.resumes.last.at)}` : ""}`, valueTitle: history.resumes.last ? `${history.resumes.last.at || ""} · eventCount ${history.resumes.last.eventCount ?? "—"} · ${history.resumes.last.eventsFileSizeBytes ?? "—"} B` : "" },
      { label: "session.shutdown observados", value: history.disabled ? "desactivado" : fmtNumber(history.shutdowns.count), valueTitle: history.shutdowns.last ? `${history.shutdowns.last.at || ""} · ${history.shutdowns.last.shutdownType || ""}` : "" },
      { label: "Evidencia", value: view.evidenceDir || snap.environment?.evidenceDir || "—", valueTitle: view.evidenceDir || "" }
    ];
    card.append(el("p", "cd-note", rec.note));
    card.append(detailsBlock("Reconciliación de totales y fuentes", rowsBlock(recRows), { className: "cd-sub", open: false }));

    const probeList = el("ul", "cd-list");
    for (const [key, value] of entries) {
      const li = el("li");
      const name = el("span", "cd-name", PROBE_LABELS[key] || key);
      name.title = value.ok ? "correcto" : `${value.error?.name || "Error"}: ${value.error?.message || "sin detalle"}`;
      li.append(el("span", `cd-probe-dot ${value.ok ? "ok" : "fail"}`), name, el("span", "cd-grow"), el("span", "cd-muted", value.ok ? fmtMs(value.ms) : "error"));
      probeList.append(li);
    }
    card.append(detailsBlock(`Sonda de APIs (${okCount}/${entries.length} correctas)`, probeList, { className: "cd-sub", open: false }));

    const eventRows = [
      { label: "Eventos en vivo (esta conexión)", value: fmtNumber(checks.liveEventCount), valueTitle: `${(checks.liveEventTypes || []).length} tipos distintos` },
      { label: "getEvents / getRawEvents", value: `${fmtNumber(checks.historyEventsCount)} / ${fmtNumber(checks.historyRawCount)}` },
      { label: "eventLog.read (backward)", value: `${fmtNumber(checks.eventLogReadCount)} · hasMore=${checks.eventLogReadHasMore === null || checks.eventLogReadHasMore === undefined ? "—" : checks.eventLogReadHasMore ? T("sí") : T("no")}` },
      { label: "eventLog.read (forward)", value: fmtNumber(checks.eventLogForwardCount) },
      { label: "usage_record vía RPC", value: checks.historyHasUsageRecord ? T("sí") : `no por RPC · ${fmtNumber(checks.historyUsageRecordsCount)} en events.jsonl (solo lectura)` },
      { label: "events.jsonl · archivo", value: checks.historyDisabled ? "lectura desactivada" : checks.historyFileExists ? `${fmtNumber(checks.historyFileSizeBytes)} B · ${fmtMs(checks.historyReadMs)}` : "no existe todavía", valueTitle: checks.historyError || "" },
      { label: "usage_record vs usage.getMetrics", value: checks.diskVsMetrics ? `Δ req ${fmtNumber(checks.diskVsMetrics.requestsDelta)} · Δ input ${fmtNumber(checks.diskVsMetrics.inputTokensDelta)}` : "—" },
      { label: "Errores de parseo del histórico", value: fmtNumber(checks.historyMalformedLines) },
      { label: "assistant.usage en vivo", value: checks.liveHasAssistantUsage ? T("sí") : T("no (efímero)") },
      { label: "Eventos de compactación (RPC / disco)", value: `${checks.historyHasCompactionEvents ? T("sí") : T("no")} / ${checks.historyCompactionStartedCount ?? 0} start · ${checks.historyCompactionCompletedCount ?? 0} complete` }
    ];
    card.append(detailsBlock("Eventos y persistencia", rowsBlock(eventRows), { className: "cd-sub", open: false }));

    const notesList = el("ul", "cd-list cd-notes-list");
    for (const note of view.notes || []) {
      const li = el("li");
      li.append(el("span", "cd-note-bullet", "•"), el("span", null, note));
      notesList.append(li);
    }
    card.append(detailsBlock(`Notas y límites (${(view.notes || []).length})`, notesList, { className: "cd-sub", open: false }));
    return card;
  }

  function showPending(message = "Recolectando contexto de solo lectura…") {
    clear(main);
    const wrap = el("div", "cd-empty");
    wrap.append(el("div", "cd-spinner"), el("p", null, message));
    main.append(wrap);
  }

  function render(snap) {
    if (!snap || typeof snap !== "object") return;
    current = snap;
    applyLanguage(snap.preferences?.lang ?? snap.view?.lang ?? currentLang);
    renderStrip(snap);
    if (snap.pending || !snap.view) {
      showPending(snap.pending ? "Recolectando contexto de solo lectura…" : "Preparando la primera medición…");
      if (snap.viewError) showBanner(`No se pudo construir la vista: ${snap.viewError.message || snap.viewError}`);
      applyLangToDom();
      return;
    }
    const view = snap.view;
    hideBanner();
    clear(main);
    const alerts = [];
    if (view.base?.fallback) alerts.push(view.base.fallback.reason);
    for (const warning of view.warnings || []) if (!alerts.includes(warning)) alerts.push(warning);
    if (alerts.length > 0) {
      const box = el("div", "cd-alert-box");
      box.setAttribute("role", "status");
      for (const alert of alerts) box.append(el("p", null, alert));
      main.append(box);
    }
    main.append(buildWindowCard(view));
    main.append(buildBreakdownCard(view));
    main.append(buildToolsCard(view));
    main.append(buildSkillsCard(view));
    main.append(buildUsageCard(view));
    main.append(buildHistoryCard(view));
    main.append(buildCompactionsCard(view));
    const messagesCard = buildMessagesCard(view);
    if (messagesCard) main.append(messagesCard);
    main.append(buildDiagnosticsCard(snap));
    if (view.viewError) showBanner(`Aviso del modelo: ${view.viewError.message || view.viewError}`);
    applyLangToDom();
  }

  // ── Transport ──────────────────────────────────────────────────────────

  async function fetchState() {
    try {
      const response = await fetch(`/state?token=${encodeURIComponent(token)}`);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const snap = await response.json();
      if (!current?.view || snap.view) render(snap);
    } catch (error) {
      showBanner(`No se pudo leer el estado: ${error.message}`);
      setConn("error", "Sin conexión");
    }
  }

  function connectEvents() {
    if (!window.EventSource) {
      setConn("error", "SSE no soportado");
      return;
    }
    const source = new EventSource(`/events?token=${encodeURIComponent(token)}`);
    source.onopen = () => setConn("live", "En vivo");
    source.onmessage = (event) => {
      try {
        const snap = JSON.parse(event.data);
        render(snap);
        setConn("live", "En vivo");
      } catch (error) {
        showBanner(`Mensaje SSE inválido: ${error.message}`);
      }
    };
    source.onerror = () => setConn("reconnecting", "Reconectando…");
  }

  async function applyBase(baseKey) {
    if (busyBase) return;
    const view = current?.view;
    const base = view?.bases?.[baseKey];
    if (!base || !base.available) return;
    if (view.base?.preferred === baseKey && view.base?.active === baseKey) return;
    busyBase = true;
    renderStrip(current);
    if (current?.view) render(current);
    try {
      const response = await fetch(`/prefer-base?token=${encodeURIComponent(token)}&base=${encodeURIComponent(baseKey)}`, { method: "POST" });
      const payload = await response.json();
      if (!response.ok || !payload.ok) throw new Error(payload.error || `HTTP ${response.status}`);
      const stateResponse = await fetch(`/state?token=${encodeURIComponent(token)}`);
      if (stateResponse.ok) render(await stateResponse.json());
      else if (current) render(current);
    } catch (error) {
      showBanner(`No se pudo cambiar la base: ${error.message}`);
    } finally {
      busyBase = false;
      if (current) render(current);
    }
  }

  basePill.addEventListener("click", () => {
    const target = basePill.dataset.target;
    if (target) applyBase(target);
  });

  async function applyHistoryEnabled(enabled) {
    if (busyHistory) return;
    busyHistory = true;
    if (current?.view) render(current);
    try {
      const response = await fetch(`/prefer-history?token=${encodeURIComponent(token)}&enabled=${enabled ? "true" : "false"}`, { method: "POST" });
      const payload = await response.json();
      if (!response.ok || !payload.ok) throw new Error(payload.error || `HTTP ${response.status}`);
      const stateResponse = await fetch(`/state?token=${encodeURIComponent(token)}`);
      if (stateResponse.ok) render(await stateResponse.json());
      else if (current) render(current);
    } catch (error) {
      showBanner(`No se pudo cambiar el histórico local: ${error.message}`);
    } finally {
      busyHistory = false;
      if (current) render(current);
    }
  }

  exportBtn.addEventListener("click", async () => {
    if (exportBtn.disabled) return;
    exportBtn.disabled = true;
    exportBtn.textContent = T("Exportando…");
    try {
      const response = await fetch(`/export?token=${encodeURIComponent(token)}`, { method: "POST" });
      const payload = await response.json();
      if (!response.ok || !payload.ok) throw new Error(payload.error || `HTTP ${response.status}`);
      exportBtn.textContent = T(`Exportado (${fmtNumber(payload.bytes)} B)`);
      exportBtn.title = payload.path || T("Snapshot exportado");
      setTimeout(() => {
        exportBtn.textContent = T("Exportar");
        exportBtn.title = T("Guardar una copia del snapshot saneado en la carpeta de evidencia");
      }, 2200);
    } catch (error) {
      showBanner(`No se pudo exportar: ${error.message}`);
      exportBtn.textContent = T("Exportar");
    } finally {
      exportBtn.disabled = false;
    }
  });

  refreshBtn.addEventListener("click", async () => {
    if (refreshBtn.disabled) return;
    refreshBtn.disabled = true;
    refreshBtn.textContent = T("Actualizando…");
    try {
      const response = await fetch(`/refresh?token=${encodeURIComponent(token)}`, { method: "POST" });
      const snapshot = await response.json();
      if (!response.ok) throw new Error(snapshot.error || `HTTP ${response.status}`);
      render(snapshot);
    } catch (error) {
      showBanner(`No se pudo actualizar: ${error.message}`);
    } finally {
      refreshBtn.disabled = false;
      refreshBtn.textContent = T("Actualizar");
    }
  });

  async function applyLanguagePreference(nextLang) {
    if (busyLang) return;
    const target = normalizeLang(nextLang);
    if (target === currentLang) return;
    busyLang = true;
    if (langToggle) langToggle.disabled = true;
    try {
      const response = await fetch(`/prefer-lang?token=${encodeURIComponent(token)}&lang=${encodeURIComponent(target)}`, { method: "POST" });
      const payload = await response.json();
      if (!response.ok || !payload.ok) throw new Error(payload.error || `HTTP ${response.status}`);
      location.reload();
    } catch (error) {
      busyLang = false;
      showBanner(`No se pudo cambiar el idioma: ${error.message}`);
      if (langToggle) langToggle.disabled = false;
    }
  }

  langToggle.addEventListener("click", () => applyLanguagePreference(currentLang === "en" ? "es" : "en"));

  setConn("connecting", "Conectando…");
  fetchState();
  connectEvents();
})();
