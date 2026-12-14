// FinAI - Semáforo Financiero para iPhone (App Scriptable - Gratis en App Store)
// 1. Pega este código completo en un nuevo script en Scriptable.
// 2. La primera vez, ejecútalo dentro de Scriptable: te pide el WIDGET_TOKEN y lo guarda en el Llavero.
//    (También sirve ponerlo en "Parameter" del widget, o pegarlo abajo en WIDGET_TOKEN.)
// 3. Agrega un widget de Scriptable (pequeño, mediano, grande o de Pantalla de Bloqueo).

const API_URL = "https://lively-mushroom-0ce55270f.7.azurestaticapps.net/api/widget";
const APP_URL = "https://lively-mushroom-0ce55270f.7.azurestaticapps.net";
const WIDGET_TOKEN = "PEGA_AQUI_TU_WIDGET_TOKEN";
const KEYCHAIN_KEY = "finai_widget_token";
const CACHE_FILE = "finai-widget-cache.json";
const REFRESH_MINUTES = 30;

const STATUS_STYLE = {
  red:    { dot: "🔴", accent: new Color("#ef4444"), bg: new Color("#ef4444", 0.16) },
  yellow: { dot: "🟡", accent: new Color("#f59e0b"), bg: new Color("#f59e0b", 0.16) },
  green:  { dot: "🟢", accent: new Color("#10b981"), bg: new Color("#10b981", 0.16) }
};
const MUTED = new Color("#9ca3af");
const TEXT = new Color("#f3f4f6");
const CYAN = new Color("#00f2fe");
const RED = new Color("#ef4444");
const GREEN = new Color("#10b981");
const MONTHS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];

/* ---------------------------- formato ---------------------------- */

function formatCOP(val) {
  const num = Math.round(Number(val) || 0);
  const sign = num < 0 ? "-" : "";
  const absStr = Math.abs(num).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `${sign}$${absStr}`;
}

// $3,4 M · $850 mil · $12.000 — para espacios chicos.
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

// "Visa LifeMiles: pago mínimo" → "Visa LifeMiles"
function shortLabel(label) {
  return String(label || "").replace(/: (pago mínimo|cuota|extracto del corte .*)$/i, "");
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
  grad.colors = [new Color("#0a0e1a"), new Color("#131a2e")];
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
  t.minimumScaleFactor = 0.75;
  return t;
}

function addHeader(w, data, stale) {
  const st = STATUS_STYLE[data.status] || STATUS_STYLE.yellow;
  const header = w.addStack();
  header.layoutHorizontally();
  header.centerAlignContent();
  const pill = header.addStack();
  pill.backgroundColor = st.bg;
  pill.cornerRadius = 6;
  pill.setPadding(3, 7, 3, 7);
  addText(pill, `${st.dot} FINAI · ${data.label}`, Font.boldSystemFont(10), st.accent);
  header.addSpacer();
  const when = new Date(data.generatedAt || Date.now());
  const hh = String(when.getHours()).padStart(2, "0");
  const mm = String(when.getMinutes()).padStart(2, "0");
  addText(header, `${stale ? "⚠︎ " : ""}${hh}:${mm}`, Font.systemFont(10), stale ? new Color("#f59e0b") : new Color("#6b7280"));
}

function addMetric(row, label, value, color) {
  const col = row.addStack();
  col.layoutVertically();
  addText(col, label, Font.systemFont(10), MUTED);
  addText(col, value, Font.boldSystemFont(14), color);
}

// Métrica principal: lo vencido si hay, si no cuánto se puede gastar con tarjetas.
function headline(data) {
  const f = data.forecast;
  if (f && f.overdueTotal > 0) return { label: "Vencido", value: shortCOP(f.overdueTotal), color: RED };
  if (f) return { label: "Gastar con tarjetas", value: shortCOP(f.spendingCapacity), color: f.spendingCapacity > 0 ? GREEN : MUTED };
  return { label: "Pendiente mes", value: shortCOP(data.pendingObligations), color: TEXT };
}

function paydayLine(data) {
  const p = data.forecast && data.forecast.nextPayday;
  if (!p || !p.payments.length) return null;
  const items = p.payments.slice(0, 2).map(x => `${shortLabel(x.label)} ${shortCOP(x.amount)}`).join(" · ");
  return `💵 Nómina ${shortDate(p.date)}: ${items}`;
}

/* ---------------------------- tamaños ---------------------------- */

function buildLockScreenWidget(data) {
  const st = STATUS_STYLE[data.status] || STATUS_STYLE.yellow;
  const w = new ListWidget();
  w.url = APP_URL;
  w.refreshAfterDate = new Date(Date.now() + REFRESH_MINUTES * 60 * 1000);
  const h = headline(data);

  const top = w.addText(`${st.dot} FinAI · ${data.label}`);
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
  addText(w, `${st.dot} ${data.label}${stale ? " ⚠︎" : ""}`, Font.boldSystemFont(10), st.accent);
  w.addSpacer(6);
  addText(w, data.advice || "", Font.mediumSystemFont(11), TEXT, 4);
  w.addSpacer();
  const h = headline(data);
  addText(w, h.label, Font.systemFont(9), MUTED);
  addText(w, h.value, Font.boldSystemFont(15), h.color);
  return w;
}

function buildMediumWidget(data, stale) {
  const w = baseWidget([14, 16, 12, 16]);
  addHeader(w, data, stale);
  w.addSpacer(8);
  addText(w, data.advice || "", Font.semiboldSystemFont(12), TEXT, 2);
  w.addSpacer(8);

  const row = w.addStack();
  row.layoutHorizontally();
  addMetric(row, "Disponible", shortCOP(data.balance), CYAN);
  row.addSpacer();
  const h = headline(data);
  addMetric(row, h.label, h.value, h.color);
  if (data.forecast) {
    row.addSpacer();
    const net = data.forecast.monthNet;
    addMetric(row, "Mes", `${net >= 0 ? "+" : ""}${shortCOP(net)}`, net >= 0 ? GREEN : RED);
  }

  w.addSpacer();
  const line = paydayLine(data);
  const fallback = (data.upcomingPayments || []).map(p => `${p.name} (día ${p.paymentDay})`).join(" · ");
  addText(w, line || (fallback ? `⏰ Próx: ${fallback}` : `💳 Deuda tarjetas: ${shortCOP(data.totalCardDebt)}`), Font.systemFont(10), MUTED);
  return w;
}

function buildLargeWidget(data, stale) {
  const w = baseWidget([14, 16, 14, 16]);
  addHeader(w, data, stale);
  w.addSpacer(8);
  addText(w, data.advice || "", Font.semiboldSystemFont(12), TEXT, 3);
  w.addSpacer(10);

  const row = w.addStack();
  row.layoutHorizontally();
  addMetric(row, "Disponible", shortCOP(data.balance), CYAN);
  row.addSpacer();
  const h = headline(data);
  addMetric(row, h.label, h.value, h.color);
  row.addSpacer();
  const f = data.forecast;
  if (f) addMetric(row, "Punto más bajo", shortCOP(f.lowest.amount), f.lowest.amount < 0 ? RED : GREEN);

  if (f && f.nextPayday) {
    w.addSpacer(12);
    addText(w, `💵 CON LA NÓMINA DEL ${shortDate(f.nextPayday.date).toUpperCase()} (${shortCOP(f.nextPayday.income)})`, Font.boldSystemFont(10), MUTED);
    w.addSpacer(4);
    f.nextPayday.payments.forEach(p => {
      const line = w.addStack();
      line.layoutHorizontally();
      addText(line, `${p.overdue ? "🔴 " : "• "}${shortLabel(p.label)}${p.partial ? " (abono)" : ""}`, Font.systemFont(11), TEXT);
      line.addSpacer();
      addText(line, shortCOP(p.amount), Font.semiboldSystemFont(11), TEXT);
    });
    if (f.nextPayday.unpaidTotal > 0) {
      addText(w, `Queda pendiente: ${shortCOP(f.nextPayday.unpaidTotal)}`, Font.systemFont(10), new Color("#f59e0b"));
    }
  }

  if (f && f.nextStatements && f.nextStatements.length) {
    w.addSpacer(10);
    addText(w, "💳 PRÓXIMOS EXTRACTOS (ESTIMADO)", Font.boldSystemFont(10), MUTED);
    w.addSpacer(4);
    f.nextStatements.forEach(s => {
      const line = w.addStack();
      line.layoutHorizontally();
      addText(line, `${s.card} · ${shortDate(s.dueDate)}`, Font.systemFont(11), TEXT);
      line.addSpacer();
      addText(line, shortCOP(s.amount), Font.semiboldSystemFont(11), TEXT);
    });
  }

  w.addSpacer();
  return w;
}

function buildErrorWidget(title, detail) {
  const w = baseWidget([14, 16, 14, 16]);
  addText(w, `⚠️ ${title}`, Font.boldSystemFont(13), new Color("#f59e0b"));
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
    // Sin internet: muestra lo último que se descargó, marcado como desactualizado.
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
