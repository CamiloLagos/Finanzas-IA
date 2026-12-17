// FinAI - Widget nativo para iPhone (App Scriptable - Gratis en App Store)
// Compatible con Modo Claro, Modo Oscuro y Modo Teñido (Tinted) de iOS 18+.
// 1. Pega o sincroniza este archivo en Scriptable (iCloud Drive/Scriptable).
// 2. La primera vez, ejecútalo dentro de Scriptable: te pide el WIDGET_TOKEN y lo guarda en el Llavero.
// 3. Agrega un widget de Scriptable (pequeño, mediano, grande o de Pantalla de Bloqueo).

const API_URL = "https://lively-mushroom-0ce55270f.7.azurestaticapps.net/api/widget";
const APP_URL = "https://lively-mushroom-0ce55270f.7.azurestaticapps.net";
const WIDGET_TOKEN = "PEGA_AQUI_TU_WIDGET_TOKEN";
const KEYCHAIN_KEY = "finai_widget_token";
const CACHE_FILE = "finai-widget-cache.json";
const REFRESH_MINUTES = 30;

// Colores nativos iOS (adaptables a Claro, Oscuro y Teñido / Tinted)
const BG = Color.dynamic(new Color("#f2f2f7"), new Color("#1c1c1e"));
const CARD = Color.dynamic(new Color("#ffffff"), new Color("#2c2c2e"));
const DIVIDER = Color.dynamic(new Color("#000000", 0.08), new Color("#ffffff", 0.12));
const LABEL = Color.dynamic(new Color("#000000"), new Color("#ffffff"));
const SECONDARY = Color.dynamic(new Color("#3c3c43", 0.72), new Color("#ebebf5", 0.68));
const TERTIARY = Color.dynamic(new Color("#3c3c43", 0.45), new Color("#ebebf5", 0.42));

const ACCENT = Color.dynamic(new Color("#9a6f1f"), new Color("#e2b963"));
const GREEN = Color.dynamic(new Color("#1d8f5f"), new Color("#34c759"));
const RED = Color.dynamic(new Color("#d70015"), new Color("#ff453a"));
const AMBER = Color.dynamic(new Color("#b25000"), new Color("#ff9f0a"));

const STATUS_STYLE = {
  red:    { symbol: "exclamationmark.circle.fill", color: RED },
  yellow: { symbol: "clock.fill",                  color: AMBER },
  green:  { symbol: "checkmark.circle.fill",       color: GREEN }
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

/* ---------------------------- componentes estilo iOS ---------------------------- */

function baseWidget(padding) {
  const w = new ListWidget();
  w.backgroundColor = BG;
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

function addSymbol(stack, name, size, color) {
  const sf = SFSymbol.named(name);
  sf.applyFont(Font.semiboldSystemFont(size));
  const img = stack.addImage(sf.image);
  img.imageSize = new Size(size, size);
  img.tintColor = color;
  return img;
}

function addDivider(parent) {
  const line = parent.addStack();
  line.backgroundColor = DIVIDER;
  line.size = new Size(0, 1);
}

function addHeader(w, data, stale) {
  const st = STATUS_STYLE[data.status] || STATUS_STYLE.yellow;
  const header = w.addStack();
  header.layoutHorizontally();
  header.centerAlignContent();
  header.spacing = 5;

  addSymbol(header, st.symbol, 13, st.color);
  addText(header, "FinAI", Font.boldSystemFont(13), LABEL);
  addText(header, "·", Font.mediumSystemFont(12), TERTIARY);
  addText(header, sentenceCase(data.label), Font.semiboldSystemFont(12), st.color);

  header.addSpacer();
  const when = new Date(data.generatedAt || Date.now());
  const hh = String(when.getHours()).padStart(2, "0");
  const mm = String(when.getMinutes()).padStart(2, "0");
  addText(header, `${stale ? "⚠︎ " : ""}${hh}:${mm}`, Font.mediumSystemFont(11), stale ? AMBER : TERTIARY);
}

function addMetricCol(row, label, value, color, align = "left") {
  const col = row.addStack();
  col.layoutVertically();
  if (align === "right") col.addSpacer(0);
  addText(col, label, Font.mediumSystemFont(10.5), SECONDARY);
  col.addSpacer(2);
  addText(col, value, Font.boldRoundedSystemFont(15), color);
  return col;
}

function headline(data) {
  const f = data.forecast;
  if (f && f.overdueTotal > 0) return { label: "Vencido", value: shortCOP(f.overdueTotal), color: RED };
  if (f) return { label: "Cupo tarjetas", value: shortCOP(f.spendingCapacity), color: f.spendingCapacity > 0 ? GREEN : SECONDARY };
  return { label: "Pendiente mes", value: shortCOP(data.pendingObligations), color: LABEL };
}

function paydayLine(data) {
  const p = data.forecast && data.forecast.nextPayday;
  if (!p || !p.payments.length) return null;
  const items = p.payments.slice(0, 2).map(x => `${shortLabel(x.label)} ${shortCOP(x.amount)}`).join(" · ");
  return `Nómina ${shortDate(p.date)}: ${items}`;
}

/* ---------------------------- tamaños ---------------------------- */

function buildLockScreenCircular(data) {
  const st = STATUS_STYLE[data.status] || STATUS_STYLE.yellow;
  const w = new ListWidget();
  w.url = APP_URL;
  w.setPadding(4, 4, 4, 4);
  w.refreshAfterDate = new Date(Date.now() + REFRESH_MINUTES * 60 * 1000);

  const stack = w.addStack();
  stack.layoutVertically();
  stack.centerAlignContent();

  const iconRow = stack.addStack();
  iconRow.layoutHorizontally();
  iconRow.addSpacer();
  addSymbol(iconRow, st.symbol, 13, Color.white());
  iconRow.addSpacer();

  stack.addSpacer(2);

  const h = headline(data);
  const val = (data.forecast && data.forecast.overdueTotal > 0)
    ? shortCOP(data.forecast.overdueTotal)
    : shortCOP(data.balance);

  const valRow = stack.addStack();
  valRow.layoutHorizontally();
  valRow.addSpacer();
  const vt = addText(valRow, val.replace(" ", ""), Font.boldRoundedSystemFont(13), Color.white());
  vt.minimumScaleFactor = 0.55;
  valRow.addSpacer();

  const subRow = stack.addStack();
  subRow.layoutHorizontally();
  subRow.addSpacer();
  const stxt = addText(subRow, data.forecast && data.forecast.overdueTotal > 0 ? "Vencido" : "FinAI", Font.mediumSystemFont(8.5), Color.white());
  stxt.textOpacity = 0.78;
  subRow.addSpacer();

  return w;
}

function buildLockScreenInline(data) {
  const st = STATUS_STYLE[data.status] || STATUS_STYLE.yellow;
  const w = new ListWidget();
  w.url = APP_URL;
  w.refreshAfterDate = new Date(Date.now() + REFRESH_MINUTES * 60 * 1000);
  const h = headline(data);
  const row = w.addStack();
  row.layoutHorizontally();
  row.centerAlignContent();
  row.spacing = 4;
  addSymbol(row, st.symbol, 12, Color.white());
  addText(row, `FinAI · ${h.label}: ${h.value}`, Font.semiboldSystemFont(12), Color.white());
  return w;
}

function buildLockScreenWidget(data) {
  const st = STATUS_STYLE[data.status] || STATUS_STYLE.yellow;
  const w = new ListWidget();
  w.url = APP_URL;
  w.setPadding(2, 0, 2, 0);
  w.refreshAfterDate = new Date(Date.now() + REFRESH_MINUTES * 60 * 1000);
  const h = headline(data);

  const topRow = w.addStack();
  topRow.layoutHorizontally();
  topRow.centerAlignContent();
  topRow.spacing = 4;
  addSymbol(topRow, st.symbol, 12, Color.white());
  addText(topRow, `FinAI · ${sentenceCase(data.label)}`, Font.boldSystemFont(12), Color.white());

  w.addSpacer(2);
  addText(w, `${h.label}: ${h.value}`, Font.boldRoundedSystemFont(13), Color.white());

  const p = data.forecast && data.forecast.nextPayday;
  const first = p && p.payments[0];
  const line2 = addText(
    w,
    first ? `${shortDate(p.date)}: ${shortLabel(first.label)}` : `Disponible: ${shortCOP(data.balance)}`,
    Font.regularSystemFont(11),
    Color.white()
  );
  line2.textOpacity = 0.82;
  return w;
}

function buildSmallWidget(data, stale) {
  const st = STATUS_STYLE[data.status] || STATUS_STYLE.yellow;
  const w = baseWidget([14, 14, 14, 14]);

  const top = w.addStack();
  top.layoutHorizontally();
  top.centerAlignContent();
  top.spacing = 4;
  addSymbol(top, st.symbol, 12, st.color);
  addText(top, "FinAI", Font.boldSystemFont(12), LABEL);
  top.addSpacer();
  if (stale) addText(top, "⚠︎", Font.semiboldSystemFont(11), AMBER);

  w.addSpacer(6);
  addText(w, shortCOP(data.balance), Font.boldRoundedSystemFont(22), LABEL);
  addText(w, "Disponible", Font.mediumSystemFont(10.5), SECONDARY);

  w.addSpacer(6);
  addText(w, data.advice || sentenceCase(data.label), Font.regularSystemFont(11), SECONDARY, 3);

  w.addSpacer();
  addDivider(w);
  w.addSpacer(6);

  const h = headline(data);
  const foot = w.addStack();
  foot.layoutHorizontally();
  foot.centerAlignContent();
  addText(foot, h.label, Font.mediumSystemFont(10.5), SECONDARY);
  foot.addSpacer();
  addText(foot, h.value, Font.boldRoundedSystemFont(12), h.color);
  return w;
}

function buildMediumWidget(data, stale) {
  const w = baseWidget([14, 16, 14, 16]);
  addHeader(w, data, stale);

  w.addSpacer(8);
  addText(w, data.advice || "", Font.mediumSystemFont(12.5), LABEL, 2);

  w.addSpacer(10);
  addDivider(w);
  w.addSpacer(9);

  const row = w.addStack();
  row.layoutHorizontally();
  addMetricCol(row, "Disponible", shortCOP(data.balance), LABEL);
  row.addSpacer();
  const h = headline(data);
  addMetricCol(row, h.label, h.value, h.color);
  row.addSpacer();
  if (data.forecast) {
    const net = data.forecast.monthNet;
    addMetricCol(row, "Balance mes", `${net >= 0 ? "+" : ""}${shortCOP(net)}`, net >= 0 ? GREEN : RED);
  } else {
    addMetricCol(row, "Libre / día", shortCOP(data.dailySafeSpend), GREEN);
  }

  w.addSpacer();
  const line = paydayLine(data);
  const fallback = (data.upcomingPayments || []).map(p => `${p.name} (día ${p.paymentDay})`).join(" · ");
  addText(
    w,
    line || (fallback ? `Próximos: ${fallback}` : `Deuda tarjetas: ${shortCOP(data.totalCardDebt)} · Libre/día: ${shortCOP(data.dailySafeSpend)}`),
    Font.mediumSystemFont(11),
    SECONDARY
  );
  return w;
}

function buildLargeWidget(data, stale) {
  const w = baseWidget([16, 16, 16, 16]);
  addHeader(w, data, stale);

  w.addSpacer(10);
  addText(w, data.advice || "Tus finanzas están al día.", Font.mediumSystemFont(13), LABEL, 3);

  w.addSpacer(12);
  addDivider(w);
  w.addSpacer(10);

  const row = w.addStack();
  row.layoutHorizontally();
  addMetricCol(row, "Disponible", shortCOP(data.balance), LABEL);
  row.addSpacer();
  const h = headline(data);
  addMetricCol(row, h.label, h.value, h.color);
  row.addSpacer();
  const f = data.forecast;
  if (f && f.lowest) {
    addMetricCol(row, "Punto bajo", shortCOP(f.lowest.amount), f.lowest.amount < 0 ? RED : GREEN);
  } else {
    addMetricCol(row, "Libre / día", shortCOP(data.dailySafeSpend), GREEN);
  }

  if (f && f.nextPayday && f.nextPayday.payments && f.nextPayday.payments.length) {
    w.addSpacer(12);
    addDivider(w);
    w.addSpacer(10);
    addText(
      w,
      `Nómina del ${shortDate(f.nextPayday.date)} · ${shortCOP(f.nextPayday.income)}`,
      Font.semiboldSystemFont(11),
      ACCENT
    );
    w.addSpacer(6);
    f.nextPayday.payments.slice(0, 4).forEach(p => {
      const line = w.addStack();
      line.layoutHorizontally();
      line.centerAlignContent();
      addText(line, `${p.overdue ? "• " : ""}${shortLabel(p.label)}${p.partial ? " (abono)" : ""}`, Font.regularSystemFont(12), p.overdue ? RED : LABEL);
      line.addSpacer();
      addText(line, shortCOP(p.amount), Font.semiboldSystemFont(12), LABEL);
      w.addSpacer(3);
    });
    if (f.nextPayday.unpaidTotal > 0) {
      addText(w, `Pendiente después de nómina: ${shortCOP(f.nextPayday.unpaidTotal)}`, Font.mediumSystemFont(10.5), AMBER);
    }
  }

  w.addSpacer(10);
  addDivider(w);
  w.addSpacer(10);

  if (f && f.nextStatements && f.nextStatements.length) {
    addText(w, "Próximos extractos", Font.semiboldSystemFont(11), SECONDARY);
    w.addSpacer(5);
    f.nextStatements.slice(0, 3).forEach(s => {
      const line = w.addStack();
      line.layoutHorizontally();
      addText(line, `${s.card} · ${shortDate(s.dueDate)}`, Font.regularSystemFont(12), LABEL);
      line.addSpacer();
      addText(line, shortCOP(s.amount), Font.semiboldSystemFont(12), LABEL);
      w.addSpacer(2);
    });
  } else {
    const l1 = w.addStack();
    l1.layoutHorizontally();
    addText(l1, "Deuda total tarjetas", Font.regularSystemFont(12), SECONDARY);
    l1.addSpacer();
    addText(l1, shortCOP(data.totalCardDebt), Font.semiboldSystemFont(12), LABEL);
    w.addSpacer(4);
    const l2 = w.addStack();
    l2.layoutHorizontally();
    addText(l2, "Cupo libre diario", Font.regularSystemFont(12), SECONDARY);
    l2.addSpacer();
    addText(l2, formatCOP(data.dailySafeSpend), Font.semiboldSystemFont(12), GREEN);
  }

  w.addSpacer();
  return w;
}

function buildErrorWidget(title, detail) {
  const w = baseWidget([14, 16, 14, 16]);
  const top = w.addStack();
  top.layoutHorizontally();
  top.centerAlignContent();
  top.spacing = 6;
  addSymbol(top, "exclamationmark.triangle.fill", 14, AMBER);
  addText(top, title, Font.boldSystemFont(13), LABEL);
  w.addSpacer(6);
  addText(w, detail, Font.regularSystemFont(11.5), SECONDARY, 4);
  return w;
}

function buildForFamily(data, stale) {
  switch (config.widgetFamily) {
    case "accessoryCircular": return buildLockScreenCircular(data);
    case "accessoryInline": return buildLockScreenInline(data);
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
