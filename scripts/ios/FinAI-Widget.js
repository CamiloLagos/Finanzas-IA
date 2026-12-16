// FinAI - Semáforo Financiero para iPhone (App Scriptable - Gratis en App Store)
// 1. Pega o sincroniza este archivo en Scriptable (iCloud Drive/Scriptable).
// 2. La primera vez, ejecútalo dentro de Scriptable: te pide el WIDGET_TOKEN y lo guarda en el Llavero.
//    (También sirve ponerlo en "Parameter" del widget, o pegarlo abajo en WIDGET_TOKEN.)
// 3. Agrega un widget de Scriptable (pequeño, mediano, grande o de Pantalla de Bloqueo).

const API_URL = "https://lively-mushroom-0ce55270f.7.azurestaticapps.net/api/widget";
const APP_URL = "https://lively-mushroom-0ce55270f.7.azurestaticapps.net";
const WIDGET_TOKEN = "PEGA_AQUI_TU_WIDGET_TOKEN";
const KEYCHAIN_KEY = "finai_widget_token";
const CACHE_FILE = "finai-widget-cache.json";
const REFRESH_MINUTES = 30;

// Paleta FinAI — Obsidian Slate & Burnished Gold
const BG_TOP = new Color("#141b23");
const BG_BOTTOM = new Color("#0c1117");
const SURFACE = new Color("#1a232e", 0.92);
const BORDER = new Color("#edf2f7", 0.08);
const GOLD = new Color("#d4a853");
const TEXT = new Color("#edf2f7");
const MUTED = new Color("#8b9bb0");
const DIM = new Color("#64748b");
const GREEN = new Color("#2fb380");
const RED = new Color("#e05d5d");
const AMBER = new Color("#d99b38");

const STATUS_STYLE = {
  red:    { dot: "●", accent: RED,   bg: new Color("#e05d5d", 0.16) },
  yellow: { dot: "●", accent: AMBER, bg: new Color("#d99b38", 0.16) },
  green:  { dot: "●", accent: GREEN, bg: new Color("#2fb380", 0.16) }
};

const MONTHS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];

/* ---------------------------- formato ---------------------------- */

function formatCOP(val) {
  const num = Math.round(Number(val) || 0);
  const sign = num < 0 ? "-" : "";
  const absStr = Math.abs(num).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `${sign}$${absStr}`;
}

function shortCOP(val) {
  const num = Math.round(Number(val) || 0);
  const abs = Math.abs(num);
  const sign = num < 0 ? "-" : "";
  if (abs >= 1000000) return `${sign}$${(abs / 1000000).toFixed(abs >= 10000000 ? 0 : 1).replace(".", ",")} M`;
  if (abs >= 100000) return `${sign}$${Math.round(abs / 1000)} mil`;
  return formatCOP(num);
}

function shortDate(iso) {
  if (!iso) return "";
  const [, m, d] = iso.split("-").map(Number);
  return `${d} ${MONTHS[m - 1]}`;
}

function shortLabel(label) {
  return String(label || "").replace(/: (pago mínimo|cuota|extracto del corte .*)$/i, "");
}

function sentenceCase(str) {
  const s = String(str || "").trim().toLowerCase();
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : "";
}

/* ---------------------------- token y datos ---------------------------- */

async function resolveToken() {
  const param = (args.widgetParameter || "").trim();
  if (param) {
    Keychain.set(KEYCHAIN_KEY, param);
    return param;
  }
  if (Keychain.contains(KEYCHAIN_KEY)) return Keychain.get(KEYCHAIN_KEY);
  if (WIDGET_TOKEN && WIDGET_TOKEN !== "PEGA_AQUI_TU_WIDGET_TOKEN") return WIDGET_TOKEN;
  if (!config.runsInWidget) {
    const alert = new Alert();
    alert.title = "Token de FinAI";
    alert.message = "Pega tu WIDGET_TOKEN. Se guarda en el Llavero de este iPhone.";
    alert.addSecureTextField("WIDGET_TOKEN", "");
    alert.addAction("Guardar");
    alert.addCancelAction("Cancelar");
    if ((await alert.present()) === 0) {
      const value = alert.textFieldValue(0).trim();
      if (value) {
        Keychain.set(KEYCHAIN_KEY, value);
        return value;
      }
    }
  }
  return "";
}

function cachePath() {
  const fm = FileManager.local();
  return fm.joinPath(fm.documentsDirectory(), CACHE_FILE);
}

function readCache() {
  try {
    const fm = FileManager.local();
    const path = cachePath();
    return fm.fileExists(path) ? JSON.parse(fm.readString(path)) : null;
  } catch (e) {
    return null;
  }
}

function writeCache(data) {
  try {
    FileManager.local().writeString(cachePath(), JSON.stringify(data));
  } catch (e) {
    // sin caché no pasa nada
  }
}

async function fetchSummary(token) {
  const req = new Request(API_URL);
  req.timeoutInterval = 12;
  req.headers = { "X-Widget-Token": token };
  const data = await req.loadJSON();
  return { data, status: req.response ? req.response.statusCode : 0 };
}

/* ---------------------------- piezas comunes ---------------------------- */

function createDarkGradient() {
  const grad = new LinearGradient();
  grad.locations = [0, 1];
  grad.colors = [BG_TOP, BG_BOTTOM];
  grad.startPoint = new Point(0, 0);
  grad.endPoint = new Point(1, 1);
  return grad;
}

function baseWidget(padding) {
  const w = new ListWidget();
  w.backgroundGradient = createDarkGradient();
  w.url = APP_URL;
  w.setPadding(...padding);
  w.refreshAfterDate = new Date(Date.now() + REFRESH_MINUTES * 60 * 1000);
  return w;
}

function addText(stack, text, font, color, lines = 1) {
  const t = stack.addText(text);
  t.font = font;
  t.textColor = color;
  t.lineLimit = lines;
  t.minimumScaleFactor = 0.78;
  return t;
}

function addHeader(w, data, stale) {
  const st = STATUS_STYLE[data.status] || STATUS_STYLE.yellow;
  const header = w.addStack();
  header.layoutHorizontally();
  header.centerAlignContent();

  const brand = header.addStack();
  brand.layoutHorizontally();
  brand.centerAlignContent();
  brand.spacing = 6;
  addText(brand, "FinAI", Font.boldSystemFont(12), GOLD);

  const pill = brand.addStack();
  pill.backgroundColor = st.bg;
  pill.cornerRadius = 6;
  pill.setPadding(2, 7, 2, 7);
  addText(pill, `${st.dot} ${sentenceCase(data.label)}`, Font.semiboldSystemFont(10), st.accent);

  header.addSpacer();
  const when = new Date(data.generatedAt || Date.now());
  const hh = String(when.getHours()).padStart(2, "0");
  const mm = String(when.getMinutes()).padStart(2, "0");
  addText(header, `${stale ? "⚠︎ " : ""}${hh}:${mm}`, Font.systemFont(10), stale ? AMBER : DIM);
}

function addMetricBox(row, label, value, color) {
  const box = row.addStack();
  box.layoutVertically();
  box.backgroundColor = SURFACE;
  box.cornerRadius = 9;
  box.borderColor = BORDER;
  box.borderWidth = 1;
  box.setPadding(7, 9, 7, 9);
  box.size = new Size(0, 44);
  addText(box, label, Font.mediumSystemFont(9.5), MUTED);
  box.addSpacer(2);
  addText(box, value, Font.boldSystemFont(13.5), color);
  return box;
}

function addCardBox(parent, padding = [9, 11, 9, 11]) {
  const box = parent.addStack();
  box.layoutVertically();
  box.backgroundColor = SURFACE;
  box.cornerRadius = 10;
  box.borderColor = BORDER;
  box.borderWidth = 1;
  box.setPadding(...padding);
  return box;
}

function headline(data) {
  const f = data.forecast;
  if (f && f.overdueTotal > 0) return { label: "Vencido", value: shortCOP(f.overdueTotal), color: RED };
  if (f) return { label: "Cupo tarjetas", value: shortCOP(f.spendingCapacity), color: f.spendingCapacity > 0 ? GREEN : MUTED };
  return { label: "Pendiente mes", value: shortCOP(data.pendingObligations), color: TEXT };
}

function paydayLine(data) {
  const p = data.forecast && data.forecast.nextPayday;
  if (!p || !p.payments.length) return null;
  const items = p.payments.slice(0, 2).map(x => `${shortLabel(x.label)} ${shortCOP(x.amount)}`).join(" · ");
  return `Nómina ${shortDate(p.date)}: ${items}`;
}

/* ---------------------------- tamaños ---------------------------- */

function buildLockScreenWidget(data) {
  const st = STATUS_STYLE[data.status] || STATUS_STYLE.yellow;
  const w = new ListWidget();
  w.url = APP_URL;
  w.refreshAfterDate = new Date(Date.now() + REFRESH_MINUTES * 60 * 1000);
  const h = headline(data);

  const top = w.addText(`${st.dot} FinAI · ${sentenceCase(data.label)}`);
  top.font = Font.boldSystemFont(11);
  top.lineLimit = 1;

  const line1 = w.addText(`${h.label}: ${h.value}`);
  line1.font = Font.semiboldSystemFont(11);
  line1.lineLimit = 1;

  const p = data.forecast && data.forecast.nextPayday;
  const first = p && p.payments[0];
  const line2 = w.addText(first
    ? `${shortDate(p.date)}: ${shortLabel(first.label)}`
    : `Libre/día: ${formatCOP(data.dailySafeSpend)}`);
  line2.font = Font.systemFont(10);
  line2.textOpacity = 0.85;
  line2.lineLimit = 1;
  return w;
}

function buildSmallWidget(data, stale) {
  const st = STATUS_STYLE[data.status] || STATUS_STYLE.yellow;
  const w = baseWidget([12, 13, 12, 13]);

  const top = w.addStack();
  top.layoutHorizontally();
  top.centerAlignContent();
  addText(top, "FinAI", Font.boldSystemFont(11), GOLD);
  top.addSpacer();
  addText(top, `${st.dot} ${sentenceCase(data.label)}${stale ? " ⚠︎" : ""}`, Font.semiboldSystemFont(9.5), st.accent);

  w.addSpacer(6);
  addText(w, shortCOP(data.balance), Font.boldSystemFont(20), TEXT);
  addText(w, "Disponible hoy", Font.systemFont(9.5), MUTED);

  w.addSpacer(6);
  addText(w, data.advice || "", Font.regularSystemFont(10.5), TEXT, 3);

  w.addSpacer();
  const h = headline(data);
  const foot = w.addStack();
  foot.layoutHorizontally();
  addText(foot, h.label, Font.mediumSystemFont(9.5), MUTED);
  foot.addSpacer();
  addText(foot, h.value, Font.boldSystemFont(11), h.color);
  return w;
}

function buildMediumWidget(data, stale) {
  const w = baseWidget([13, 15, 13, 15]);
  addHeader(w, data, stale);

  w.addSpacer(8);
  addText(w, data.advice || "", Font.mediumSystemFont(12), TEXT, 2);

  w.addSpacer(9);
  const row = w.addStack();
  row.layoutHorizontally();
  row.spacing = 8;
  addMetricBox(row, "Disponible", shortCOP(data.balance), GOLD);
  const h = headline(data);
  addMetricBox(row, h.label, h.value, h.color);
  if (data.forecast) {
    const net = data.forecast.monthNet;
    addMetricBox(row, "Balance mes", `${net >= 0 ? "+" : ""}${shortCOP(net)}`, net >= 0 ? GREEN : RED);
  } else {
    addMetricBox(row, "Libre / día", shortCOP(data.dailySafeSpend), GREEN);
  }

  w.addSpacer(8);
  const line = paydayLine(data);
  const fallback = (data.upcomingPayments || []).map(p => `${p.name} (día ${p.paymentDay})`).join(" · ");
  addText(
    w,
    line || (fallback ? `Próximos: ${fallback}` : `Deuda tarjetas: ${shortCOP(data.totalCardDebt)} · Libre/día: ${shortCOP(data.dailySafeSpend)}`),
    Font.mediumSystemFont(10.5),
    MUTED
  );
  return w;
}

function buildLargeWidget(data, stale) {
  const w = baseWidget([14, 15, 14, 15]);
  addHeader(w, data, stale);

  w.addSpacer(9);
  const adviceCard = addCardBox(w, [9, 11, 9, 11]);
  addText(adviceCard, data.advice || "Tus finanzas están al día.", Font.mediumSystemFont(12), TEXT, 3);

  w.addSpacer(9);
  const row = w.addStack();
  row.layoutHorizontally();
  row.spacing = 8;
  addMetricBox(row, "Disponible", shortCOP(data.balance), GOLD);
  const h = headline(data);
  addMetricBox(row, h.label, h.value, h.color);
  const f = data.forecast;
  if (f && f.lowest) {
    addMetricBox(row, "Punto bajo", shortCOP(f.lowest.amount), f.lowest.amount < 0 ? RED : GREEN);
  } else {
    addMetricBox(row, "Libre / día", shortCOP(data.dailySafeSpend), GREEN);
  }

  if (f && f.nextPayday && f.nextPayday.payments && f.nextPayday.payments.length) {
    w.addSpacer(9);
    const payCard = addCardBox(w, [9, 11, 9, 11]);
    addText(
      payCard,
      `Plan con nómina del ${shortDate(f.nextPayday.date)} (${shortCOP(f.nextPayday.income)})`,
      Font.semiboldSystemFont(10.5),
      GOLD
    );
    payCard.addSpacer(5);
    f.nextPayday.payments.slice(0, 4).forEach(p => {
      const line = payCard.addStack();
      line.layoutHorizontally();
      addText(line, `${p.overdue ? "● " : "• "}${shortLabel(p.label)}${p.partial ? " (abono)" : ""}`, Font.systemFont(11), p.overdue ? RED : TEXT);
      line.addSpacer();
      addText(line, shortCOP(p.amount), Font.semiboldSystemFont(11), TEXT);
      payCard.addSpacer(2);
    });
    if (f.nextPayday.unpaidTotal > 0) {
      addText(payCard, `Queda pendiente: ${shortCOP(f.nextPayday.unpaidTotal)}`, Font.mediumSystemFont(10), AMBER);
    }
  }

  w.addSpacer(9);
  const bottomCard = addCardBox(w, [9, 11, 9, 11]);
  if (f && f.nextStatements && f.nextStatements.length) {
    addText(bottomCard, "Próximos extractos estimados", Font.semiboldSystemFont(10.5), MUTED);
    bottomCard.addSpacer(5);
    f.nextStatements.slice(0, 3).forEach(s => {
      const line = bottomCard.addStack();
      line.layoutHorizontally();
      addText(line, `${s.card} · ${shortDate(s.dueDate)}`, Font.systemFont(11), TEXT);
      line.addSpacer();
      addText(line, shortCOP(s.amount), Font.semiboldSystemFont(11), TEXT);
      bottomCard.addSpacer(2);
    });
  } else {
    addText(bottomCard, "Resumen rápido", Font.semiboldSystemFont(10.5), MUTED);
    bottomCard.addSpacer(5);
    const l1 = bottomCard.addStack();
    l1.layoutHorizontally();
    addText(l1, "Deuda total tarjetas", Font.systemFont(11), TEXT);
    l1.addSpacer();
    addText(l1, shortCOP(data.totalCardDebt), Font.semiboldSystemFont(11), TEXT);
    bottomCard.addSpacer(3);
    const l2 = bottomCard.addStack();
    l2.layoutHorizontally();
    addText(l2, "Cupo libre diario", Font.systemFont(11), TEXT);
    l2.addSpacer();
    addText(l2, formatCOP(data.dailySafeSpend), Font.semiboldSystemFont(11), GREEN);
  }

  w.addSpacer();
  return w;
}

function buildErrorWidget(title, detail) {
  const w = baseWidget([14, 16, 14, 16]);
  addText(w, `⚠︎ ${title}`, Font.boldSystemFont(13), AMBER);
  w.addSpacer(6);
  addText(w, detail, Font.systemFont(11), MUTED, 4);
  return w;
}

function buildForFamily(data, stale) {
  switch (config.widgetFamily) {
    case "accessoryRectangular": return buildLockScreenWidget(data);
    case "small": return buildSmallWidget(data, stale);
    case "large":
    case "extraLarge": return buildLargeWidget(data, stale);
    default: return buildMediumWidget(data, stale);
  }
}

/* ---------------------------- main ---------------------------- */

const token = await resolveToken();
let widget;

if (!token) {
  widget = buildErrorWidget(
    "Falta WIDGET_TOKEN",
    "Abre el script en Scriptable para pegarlo, o ponlo en 'Parameter' del widget."
  );
} else {
  try {
    const { data, status } = await fetchSummary(token);
    if (status === 401) {
      if (Keychain.contains(KEYCHAIN_KEY)) Keychain.remove(KEYCHAIN_KEY);
      widget = buildErrorWidget("Token inválido", "El WIDGET_TOKEN no coincide. Ábrelo en Scriptable para pegarlo de nuevo.");
    } else if (data.error) {
      widget = buildErrorWidget("Error de FinAI", data.error);
    } else {
      writeCache(data);
      widget = buildForFamily(data, false);
    }
  } catch (err) {
    const cached = readCache();
    widget = cached
      ? buildForFamily(cached, true)
      : buildErrorWidget("Sin conexión", "No pude consultar FinAI. Toca para abrir la app.");
  }
}

if (config.runsInWidget) {
  Script.setWidget(widget);
} else {
  await widget.presentLarge();
}
Script.complete();
