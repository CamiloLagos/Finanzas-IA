// Servicio de procesamiento de lenguaje natural para transacciones financieras en español (Con soporte de compras diferidas)
import { findAnnualPaymentByText } from '../utils/commitments.js';
import { buildForecast, forecastToText } from '../utils/forecast.js';

/**
 * Normaliza y limpia texto en español
 */
function normalizeText(text) {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "") // Quitar acentos
    .trim();
}

/**
 * Modelos de Gemini en orden de preferencia. `gemini-flash-latest` es el alias oficial que Google
 * actualiza solo (avisa por correo 2 semanas antes de cambiarlo); los siguientes son versiones
 * estables fijas de respaldo por si el alias falla. Revisar https://ai.google.dev/gemini-api/docs/deprecations
 * (gemini-1.5-* y gemini-2.0-flash ya fueron retirados).
 */
export const GEMINI_MODELS = Object.freeze([
  'gemini-flash-latest',
  'gemini-3.8-flash',
  'gemini-3.6-flash',
  'gemini-flash-lite-latest',
  'gemini-3.5-flash-lite'
]);

/**
 * Modelos rápidos para textos cortos (mensajes de Telegram/chat): Flash-Lite responde en ~1 s y
 * basta para extraer un movimiento; Flash queda de respaldo. Los documentos usan GEMINI_MODELS.
 */
export const GEMINI_FAST_MODELS = Object.freeze([
  'gemini-flash-lite-latest',
  'gemini-3.5-flash-lite',
  'gemini-flash-latest'
]);

/**
 * Realiza peticiones a la API de Gemini intentando los modelos en orden cuando uno no existe
 * (404/410), está saturado (503/429) o tarda más de timeoutMs.
 */
async function callGeminiAPI(apiKey, contents, generationConfig = {}, timeoutMs = 20000, models = GEMINI_MODELS) {

  let lastError = null;

  for (const model of models) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

    try {
      console.log(`Intentando conectar con el modelo Gemini: ${model}...`);
      // La clave va en un encabezado, no en la URL, para que no quede en logs ni historiales.
      const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
        body: JSON.stringify({
          contents,
          generationConfig
        }),
        signal: controller.signal
      });

      if (response.status === 404 || response.status === 410) {
        console.warn(`El modelo ${model} retornó ${response.status} (no disponible o retirado). Intentando el siguiente...`);
        lastError = new Error(`El modelo ${model} no está disponible (${response.status}).`);
        continue;
      }

      if (response.status === 429) {
        throw new Error("Límite de cuota excedido para Gemini API (429). Por favor, espera unos momentos o verifica los límites de tu clave.");
      }

      if (!response.ok) {
        const errText = await response.text();
        throw new Error(`Error en la API de Gemini (${response.status}): ${errText}`);
      }

      const data = await response.json();
      const responseText = data.candidates?.[0]?.content?.parts?.[0]?.text;
      if (responseText !== undefined) {
        return responseText;
      }
    } catch (error) {
      if (error.name === 'AbortError') {
        const timeoutError = new Error(`Tiempo de espera agotado (${timeoutMs / 1000}s) al consultar el modelo ${model}.`);
        console.error(timeoutError);
        lastError = timeoutError;
      } else {
        console.error(`Error con el modelo ${model}:`, error);
        lastError = error;
      }
    } finally {
      clearTimeout(timeoutId);
    }
  }

  throw lastError || new Error("No se pudo obtener respuesta de ningún modelo de Gemini. Verifica tu conexión de red o API key.");
}

/**
 * Extrae el primer monto de un texto normalizado (minúsculas, sin tildes), entendiendo formatos
 * colombianos: separador de miles con punto, decimales con coma y multiplicadores hablados
 * ("mil", "k", "lucas" = ×1.000; "millón/millones", "palos" = ×1.000.000).
 * @param {string} norm
 * @returns {number} Monto o NaN si no hay ninguno
 */
const AMOUNT_REGEX = /(?:\$|usd|eur|cop)?\s*(\d+(?:[.,]\d+)*)\s*(millones|mill[oó]n|palos?|mil|lucas?|k)?\b/i;

export function extractAmountFromText(norm) {
  const match = norm.match(AMOUNT_REGEX);
  if (!match) return NaN;

  const raw = match[1];
  const unit = (match[2] || '').toLowerCase();
  const multiplier = /^(millones|mill[oó]n|palos?)$/.test(unit) ? 1e6 : unit ? 1e3 : 1;

  let numStr;
  if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(raw)) {
    numStr = raw.replace(/\./g, '').replace(',', '.');      // 1.250.000,50
  } else if (/^\d{1,3}(,\d{3})+$/.test(raw) && multiplier === 1) {
    numStr = raw.replace(/,/g, '');                          // 1,250,000
  } else {
    numStr = raw.replace(',', '.');                          // 15000 · 1,5 · 1.5
  }

  const amount = parseFloat(numStr) * multiplier;
  return Number.isFinite(amount) && amount > 0 ? Math.round(amount * 100) / 100 : NaN;
}

/**
 * Analizador local basado en reglas heurísticas y expresiones regulares
 */
export function parseTransactionTextLocal(text, financialState) {
  const norm = normalizeText(text);
  const result = {
    success: false,
    type: 'expense', // 'expense', 'income', 'card_payment', 'loan_payment', 'friend_lend', 'friend_borrow', 'friend_payback', 'friend_receive_payback'
    amount: 0,
    category: 'Otros',
    description: '',
    targetName: '',
    installments: 1,      // NUEVO: Número de cuotas (por defecto 1)
    interestRate: 0,      // NUEVO: Tasa de interés mensual (por defecto 0)
    replyMessage: ''
  };

  // 1. Extraer Monto (soporta "15000", "240.000", "240 mil", "1,5 millones", "2 palos", "50 lucas", "30k")
  result.amount = extractAmountFromText(norm);

  if (!result.amount || isNaN(result.amount)) {
    return {
      success: false,
      replyMessage: "No pude identificar el monto de la transacción. Intenta escribir el número claramente, por ejemplo: 'Gasté 15000 en comida'."
    };
  }

  // NUEVO: Extraer Cuotas (ej: "a 12 cuotas", "a 6 meses")
  const installmentsRegex = /\ba\s*(\d+)\s*(?:cuotas|meses)\b/i;
  const matchInstallments = norm.match(installmentsRegex);
  if (matchInstallments) {
    result.installments = parseInt(matchInstallments[1], 10);
  }

  // NUEVO: Extraer Tasa de Interés (ej: "con interes del 2.5%", "con 2% de interes", "tasa del 1.8%")
  const interestRegex = /(?:interes\s*(?:del)?\s*|tasa\s*(?:del)?\s*|con\s*)(\d+(?:\.\d+)?)\s*%/i;
  const matchInterest = norm.match(interestRegex);
  if (matchInterest) {
    result.interestRate = parseFloat(matchInterest[1]);
  }

  // 2. Identificar el tipo de operación y destinatarios (Tarjetas, Créditos, Amigos)
  const cards = financialState?.cards || [];
  const vehicleLoans = financialState?.vehicleLoans || [];
  const friends = financialState?.friends || [];

  let foundCard = null;
  for (const card of cards) {
    if (norm.includes(normalizeText(card.name)) || (card.name.toLowerCase() === 'visa' && norm.includes('visa')) || (card.name.toLowerCase() === 'mastercard' && norm.includes('mastercard'))) {
      foundCard = card;
      break;
    }
  }

  let foundVehicle = null;
  for (const loan of vehicleLoans) {
    if (norm.includes(normalizeText(loan.name)) || norm.includes('carro') || norm.includes('vehiculo') || norm.includes('auto')) {
      foundVehicle = loan;
      break;
    }
  }

  let foundFriend = null;
  for (const friend of friends) {
    if (norm.includes(normalizeText(friend.name))) {
      foundFriend = friend;
      break;
    }
  }

  // Proyecto de vivienda: por nombre, o por palabras clave si solo hay un proyecto.
  // "casa" sola no basta (p. ej. "mercado para la casa"): debe ir con "cuota".
  const housingProjects = financialState?.housingProjects || [];
  const housingKeyword = /\b(cuota inicial|apartamento|apto|constructora|vivienda|separacion)\b/.test(norm) ||
    /\bcuota de (la|mi) casa\b/.test(norm);
  const payKeyword = /\b(pague|pago|abono|abone|abonar|cuota|consigne|transferi|cesantias|subsidio)\b/.test(norm);
  const foundHousing = housingProjects.find(p => p?.name && norm.includes(normalizeText(p.name))) ||
    (housingProjects.length === 1 && housingKeyword ? housingProjects[0] : null);
  const externalFunds = /\b(cesantias|subsidio|prima)\b/.test(norm);
  const annualIndex = findAnnualPaymentByText(financialState?.annualPayments || [], norm);

  // Determinar Tipo de Operación
  if (foundHousing && !foundCard && (payKeyword || housingKeyword)) {
    result.type = 'housing_payment';
    result.targetName = foundHousing.name;
    result.category = 'Vivienda';
    result.description = `Abono cuota inicial: ${foundHousing.name}${externalFunds ? ' (fondos externos)' : ''}`;
    if (externalFunds) result.fundingSource = 'external';
  } else if (norm.includes('pague') || norm.includes('abono') || norm.includes('abonar') || norm.includes('pago')) {
    if (foundCard) {
      result.type = 'card_payment';
      result.targetName = foundCard.name;
      result.category = 'Servicios';
      result.description = `Abono a Tarjeta ${foundCard.name}`;
    } else if (foundVehicle) {
      result.type = 'loan_payment';
      result.targetName = foundVehicle.name;
      result.category = 'Transporte';
      result.description = `Pago cuota Crédito Vehículo: ${foundVehicle.name}`;
    } else if (foundFriend) {
      result.type = 'friend_payback';
      result.targetName = foundFriend.name;
      result.category = 'Otros';
      result.description = `Pago de deuda a ${foundFriend.name}`;
    } else {
      if (norm.includes('tarjeta')) {
        result.type = 'card_payment';
        result.targetName = cards[0]?.name || '';
        result.description = 'Pago de tarjeta de crédito';
      } else {
        result.type = 'expense';
        result.description = 'Pago general';
      }
    }
  } else if (norm.includes('preste') || norm.includes('prestado a')) {
    result.type = 'friend_lend';
    result.targetName = foundFriend ? foundFriend.name : (friends[0]?.name || 'Amigo');
    result.category = 'Otros';
    result.description = `Préstamo realizado a ${result.targetName}`;
  } else if (norm.includes('me presto') || norm.includes('debiendo a') || norm.includes('debo a')) {
    result.type = 'friend_borrow';
    result.targetName = foundFriend ? foundFriend.name : (friends[0]?.name || 'Amigo');
    result.category = 'Otros';
    result.description = `Préstamo recibido de ${result.targetName}`;
  } else if (norm.includes('me pago') || norm.includes('me devolvio')) {
    result.type = 'friend_receive_payback';
    result.targetName = foundFriend ? foundFriend.name : (friends[0]?.name || 'Amigo');
    result.category = 'Otros';
    result.description = `${result.targetName} me pagó deuda`;
  } else if (norm.includes('recibi') || norm.includes('gane') || norm.includes('ingreso') || norm.includes('sueldo') || norm.includes('nomina') || norm.includes('pago de')) {
    result.type = 'income';
    result.category = 'Ingresos';
    result.description = 'Ingreso de dinero';
  } else {
    result.type = 'expense';
    if (foundCard) {
      result.targetName = foundCard.name;
      result.description = 'Compra con tarjeta';
    } else {
      result.description = 'Gasto registrado';
    }
  }

  // 3. Categorización del gasto
  if (result.type === 'expense' || (result.type === 'expense' && foundCard)) {
    if (norm.includes('restaurante') || norm.includes('almuerzo') || norm.includes('cena') || norm.includes('desayuno') || norm.includes('cafe') || norm.includes('bar') || norm.includes('cerveza') || norm.includes('domicilio') || norm.includes('salida') || norm.includes('hamburguesa') || norm.includes('pizza') || norm.includes('sushi')) {
      result.category = 'Salidas';
    } else if (norm.includes('mercado') || norm.includes('supermercado') || norm.includes('comida') || norm.includes('d1') || norm.includes('exito') || norm.includes('carulla') || norm.includes('jumbo')) {
      result.category = 'Alimentación';
    } else if (norm.includes('uber') || norm.includes('taxi') || norm.includes('gasolina') || norm.includes('transporte') || norm.includes('bus') || norm.includes('peaje') || norm.includes('parqueadero') || norm.includes('metro')) {
      result.category = 'Transporte';
    } else if (norm.includes('cine') || norm.includes('rumba') || norm.includes('fiesta') || norm.includes('netflix') || norm.includes('concierto') || norm.includes('juego')) {
      result.category = 'Entretenimiento';
    } else if (norm.includes('luz') || norm.includes('agua') || norm.includes('internet') || norm.includes('gas') || norm.includes('arriendo') || norm.includes('alquiler') || norm.includes('suscripcion') || norm.includes('celular') || norm.includes('telefono')) {
      result.category = 'Servicios';
    } else if (norm.includes('ropa') || norm.includes('camisa') || norm.includes('zapatos') || norm.includes('mall') || norm.includes('amazon') || norm.includes('compras') || norm.includes('regalo')) {
      result.category = 'Compras';
    } else if (norm.includes('medico') || norm.includes('droga') || norm.includes('farmacia') || norm.includes('salud') || norm.includes('doctor') || norm.includes('clinica')) {
      result.category = 'Salud';
    } else if (norm.includes('curso') || norm.includes('libro') || norm.includes('colegio') || norm.includes('universidad') || norm.includes('educacion')) {
      result.category = 'Educación';
    }
  }

  // 4. Perfeccionar descripción
  let descRaw = text.replace(AMOUNT_REGEX, '')
    .replace(installmentsRegex, '')
    .replace(interestRegex, '')
    .replace(/\b(gaste|pague|recibi|gane|preste|abone|ingreso|gasto|comprando|compre|con la|con mi|en mi)\b/gi, '')
    .trim();
  if (descRaw.length > 3) {
    result.description = descRaw.charAt(0).toUpperCase() + descRaw.slice(1);
  }

  // Descripción y categoría fijas para abonos de vivienda y pagos anuales (SOAT, predial...)
  if (result.type === 'housing_payment') {
    result.description = `Abono cuota inicial: ${foundHousing.name}${externalFunds ? ' (fondos externos)' : ''}`;
  } else if (result.type === 'expense' && annualIndex !== -1) {
    const annual = financialState.annualPayments[annualIndex];
    result.annualPaymentName = annual.name;
    result.category = annual.category || result.category;
    result.description = `Pago ${annual.name}`;
  }

  result.success = true;

  const formatMoney = (val) => new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 }).format(val);
  const formattedAmount = formatMoney(result.amount);

  switch (result.type) {
    case 'expense':
      if (result.targetName) {
        if (result.installments > 1) {
          result.replyMessage = `✅ Registrado gasto diferido de ${formattedAmount} en "${result.category}" (${result.description}) con tarjeta ${result.targetName} a ${result.installments} cuotas${result.interestRate > 0 ? ` con ${result.interestRate}% de interés` : ''}.`;
        } else {
          result.replyMessage = `✅ Registrado gasto de ${formattedAmount} en "${result.category}" (${result.description}) pagado con tu tarjeta ${result.targetName}.`;
        }
      } else {
        result.replyMessage = `✅ Registrado gasto de ${formattedAmount} en "${result.category}" (${result.description}).`;
      }
      break;
    case 'income':
      result.replyMessage = `💵 ¡Excelente! Registrado un nuevo ingreso de ${formattedAmount} (${result.description}).`;
      break;
    case 'card_payment':
      result.replyMessage = `💳 Registrado abono de ${formattedAmount} a tu tarjeta de crédito ${result.targetName || 'de crédito'}. ¡Tu deuda disminuye!`;
      break;
    case 'loan_payment':
      result.replyMessage = `🚗 Registrado pago de cuota de ${formattedAmount} al crédito de vehículo ${result.targetName}. ¡Un paso más cerca de pagarlo por completo!`;
      break;
    case 'friend_lend':
      result.replyMessage = `🤝 Registrado préstamo de ${formattedAmount} realizado a ${result.targetName}. Se ha creado una cuenta por cobrar.`;
      break;
    case 'friend_borrow':
      result.replyMessage = `⚠️ Registrada deuda de ${formattedAmount} que te prestó ${result.targetName}. Se ha creado una cuenta por pagar.`;
      break;
    case 'friend_payback':
      result.replyMessage = `👍 Registrado abono/pago de ${formattedAmount} a la deuda que tenías con ${result.targetName}.`;
      break;
    case 'friend_receive_payback':
      result.replyMessage = `🤑 ¡Genial! Registrado pago de ${formattedAmount} que te debía ${result.targetName}. Tu cuenta por cobrar se redujo.`;
      break;
    case 'housing_payment':
      result.replyMessage = `🏠 Registrado abono de ${formattedAmount} a la cuota inicial de ${result.targetName}` +
        (result.fundingSource === 'external' ? ' (con fondos externos: no se descuenta de tu saldo).' : '.');
      break;
  }
  if (result.annualPaymentName) {
    result.replyMessage = `📅 Registrado el pago de ${result.annualPaymentName} por ${formattedAmount}. Moví su vencimiento al siguiente ciclo.`;
  }

  return result;
}

/**
 * Analizador avanzado usando la API de Gemini
 */
export async function parseTransactionTextGemini(text, apiKey, financialState) {
  if (!apiKey) {
    return parseTransactionTextLocal(text, financialState);
  }

  const cardsList = (financialState?.cards || []).map(c => `- ${c.name} (Límite: ${c.limit}, Deuda actual: ${c.balance})`).join('\n');
  const vehiclesList = (financialState?.vehicleLoans || []).map(v => `- ${v.name} (Saldo pendiente: ${v.balance}, Cuota: ${v.monthlyPayment})`).join('\n');
  const friendsList = (financialState?.friends || []).map(f => `- ${f.name} (Tipo: ${f.type === 'por_cobrar' ? 'Me debe' : 'Le debo'}, Saldo: ${f.balance})`).join('\n');
  const housingList = (financialState?.housingProjects || []).map(p => `- ${p.name} (Cuota inicial: ${p.downPaymentTotal}, Pagado: ${p.paidAmount}, Cuota mensual: ${p.monthlyInstallment})`).join('\n');
  const annualList = (financialState?.annualPayments || []).map(p => `- ${p.name} (Valor aprox.: ${p.amount}, Vence: ${p.dueDate})`).join('\n');
  const currentBalance = financialState?.balance || 0;

  const prompt = `Actúa como un procesador y extractor de transacciones financieras personales en español de alta precisión.
Tu tarea es analizar el siguiente texto enviado por un usuario y clasificarlo dentro de sus finanzas.

TEXTO DEL USUARIO: "${text}"

ESTADO FINANCIERO ACTUAL DEL USUARIO:
- Saldo en cuenta (débito/efectivo): $${currentBalance}
- Tarjetas de crédito existentes:
${cardsList || 'Ninguna tarjeta configurada.'}
- Créditos de vehículo existentes:
${vehiclesList || 'Ningún crédito de vehículo configurado.'}
- Deudas con amigos/conocidos:
${friendsList || 'Ninguna deuda con amigos configurada.'}
- Proyectos de vivienda (cuota inicial con constructora):
${housingList || 'Ningún proyecto de vivienda configurado.'}
- Pagos anuales registrados (SOAT, impuestos, seguros...):
${annualList || 'Ningún pago anual configurado.'}

Categorías válidas de gastos: "Alimentación" (solo mercado y supermercados), "Salidas" (restaurantes, cafés, bares, domicilios y salidas), "Transporte", "Entretenimiento", "Servicios", "Compras", "Salud", "Educación", "Vivienda", "Otros".

Tipos de operación válidos:
- "expense": Un gasto común (se resta del saldo disponible, a menos que sea con tarjeta de crédito, en cuyo caso aumenta el saldo utilizado de la tarjeta).
- "income": Un ingreso de dinero (se suma al saldo disponible).
- "card_payment": El usuario paga/abona a su tarjeta de crédito.
- "loan_payment": El usuario paga la cuota de su crédito de vehículo.
- "friend_lend": El usuario le presta dinero a un amigo.
- "friend_borrow": Un amigo le presta dinero al usuario.
- "friend_payback": El usuario le devuelve dinero a un amigo.
- "friend_receive_payback": Un amigo le devuelve dinero al usuario.
- "housing_payment": El usuario abona o paga la cuota inicial de su proyecto de vivienda (cuota del apartamento/casa a la constructora). Solo si existe un proyecto de vivienda configurado.

INSTRUCCIONES EXTRA:
1. Si el usuario menciona una tarjeta de crédito o a un amigo, asócialo al nombre registrado. Si no existe, pon el nombre sugerido en "targetName".
2. Si la compra es con tarjeta de crédito y especifica diferir a cuotas (ej: "a 12 cuotas", "a 6 meses"), extrae el número de cuotas en "installments" y la tasa de interés mensual (si la menciona, ej: "interés del 2.1%") en "interestRate".
3. Si el texto no representa una transacción, pon "success": false.
3b. Para "housing_payment" pon en "targetName" el nombre exacto del proyecto. Si el dinero sale de cesantías, subsidio, prima u otra fuente que no es su cuenta, pon "fundingSource": "external"; si no, "balance".
3c. Si es un gasto que corresponde a uno de los pagos anuales registrados (ej: "pagué el SOAT"), usa type "expense" y pon su nombre exacto en "annualPaymentName"; si no, deja "annualPaymentName" vacío.
4. Devuelve una respuesta JSON estrictamente con la estructura indicada abajo, sin añadir texto externo.

ESTRUCTURA DE RESPUESTA REQUERIDA (JSON):
{
  "success": true,
  "type": "expense" | "income" | "card_payment" | "loan_payment" | "friend_lend" | "friend_borrow" | "friend_payback" | "friend_receive_payback" | "housing_payment",
  "amount": number,
  "category": "NombreCategoria",
  "description": "concepto claro y corto",
  "targetName": "Nombre exacto de la tarjeta de crédito, crédito de vehículo, amigo o proyecto de vivienda (si aplica)",
  "fundingSource": "balance" | "external" (solo para housing_payment),
  "annualPaymentName": "Nombre exacto del pago anual (si aplica) o vacío",
  "installments": number (por defecto 1),
  "interestRate": number (tasa mensual %, ej: 2.1. Por defecto 0),
  "replyMessage": "Un mensaje corto de confirmación súper amigable y dinámico en español, comentando el efecto financiero y cuotas si aplica."
}`;

  try {
    const responseText = await callGeminiAPI(apiKey, [{ parts: [{ text: prompt }] }], {
      responseMimeType: "application/json",
      temperature: 0.1
    }, 10000, GEMINI_FAST_MODELS);

    if (responseText) {
      const resultObj = JSON.parse(responseText);
      return resultObj;
    }
  } catch (error) {
    console.error("Error calling Gemini API:", error);
  }

  return parseTransactionTextLocal(text, financialState);
}

/**
 * Chat interactivo con el asesor financiero
 */
export async function getFinancialAdvisorResponse(chatHistory, apiKey, financialState) {
  if (!apiKey) {
    return "⚠️ Para recibir análisis financieros personalizados y de nivel profesional con Inteligencia Artificial, configura tu Gemini API Key en los Ajustes de la aplicación. \n\nPor el momento, te recomiendo mantener bajo control el cupo utilizado de tus tarjetas de crédito y programar abonos a tus deudas activas.";
  }

  const cardsList = (financialState?.cards || []).map(c => {
    const deferredList = (c.deferredPurchases || []).map(d => `  - Compra deferred: ${d.description}, Saldo: ${d.amount}, Cuotas restantes: ${d.remainingInstallments}, Interés: ${d.interestRate}%`).join('\n');
    return `- Tarjeta ${c.name}: Límite: ${c.limit}, Deuda actual: ${c.balance}, Corte: Día ${c.cutoffDay}, Pago: Día ${c.paymentDay}\n${deferredList || '  No tiene compras diferidas.'}`;
  }).join('\n');
  
  const vehiclesList = (financialState?.vehicleLoans || []).map(v => `- Crédito de ${v.name}: Saldo pendiente de ${v.balance}, Cuota mensual de ${v.monthlyPayment}, Tasa de ${v.interestRate}%`).join('\n');
  const friendsList = (financialState?.friends || []).map(f => `- Con ${f.name}: Tipo "${f.type === 'por_cobrar' ? 'Él me debe' : 'Yo le debo'}", Saldo de ${f.balance}`).join('\n');
  const transactionsList = (financialState?.transactions || []).slice(0, 30).map(t => `- [${t.date}] [${t.type}] ${t.category}: $${t.amount} (${t.description}) ${t.installments > 1 ? `(A ${t.installments} cuotas)` : ''}`).join('\n');
  const currentBalance = financialState?.balance || 0;
  let forecastText = 'No disponible.';
  try {
    forecastText = forecastToText(buildForecast(financialState || {}), { maxEvents: 20 });
  } catch (err) {
    console.warn('No se pudo calcular el pronóstico para el asesor:', err);
  }

  const systemInstructions = `Actúa como Aura, una asesora financiera inteligente, experta en finanzas personales, reducción de deudas y optimización del dinero en español.
Tu tono es motivador, profesional, claro y empático.

ESTADO FINANCIERO DEL USUARIO EN TIEMPO REAL:
- Saldo Disponible en Débito/Efectivo: $${currentBalance}
- Tarjetas de Crédito Activas (con sus compras diferidas a cuotas si tienen):
${cardsList || 'Ninguna tarjeta configurada.'}
- Créditos de Vehículo Activos:
${vehiclesList || 'Ningún crédito de vehículo configurado.'}
- Préstamos con Amigos/Terceros:
${friendsList || 'Ningún préstamo configurado.'}
- Proyecto de Vivienda (cuota inicial con constructora):
${(financialState?.housingProjects || []).map(p => `- ${p.name}: Cuota inicial ${p.downPaymentTotal}, Pagado ${p.paidAmount}, Cuota mensual ${p.monthlyInstallment}, Última cuota ${p.endDate || 'sin fecha'}, Valor inmueble ${p.propertyValue}`).join('\n') || 'Ninguno.'}
- Pagos Anuales (SOAT, impuestos, seguros):
${(financialState?.annualPayments || []).map(p => `- ${p.name}: ${p.amount} cada ${p.frequencyMonths || 12} meses, próximo vencimiento ${p.dueDate}`).join('\n') || 'Ninguno.'}
- Últimos 30 Movimientos Registrados:
${transactionsList || 'Sin transacciones recientes.'}
- Pronóstico de pagos calculado por la app (extractos según fecha de corte, cuotas, servicios y nómina quincenal):
${forecastText}

INSTRUCCIONES DE RESPUESTA:
1. Responde a la pregunta del usuario analizando con detalle y precisión matemática su estado financiero.
2. Da consejos accionables de cómo optimizar su saldo, ahorrar, pagar menos intereses, amortizar créditos o cobrar deudas.
3. Si el usuario te pregunta sobre sus compras diferidas a cuotas, explícale la cuota mensual aproximada y el efecto de los intereses (utilizando el interés mensual de cada tarjeta si existe).
4. Si pregunta qué pagar, cuánto puede gastar con tarjetas o qué hacer con el salario, básate en el pronóstico de arriba: no inventes otras fechas ni montos, y prioriza lo vencido (mora, reporte a centrales, SOAT) antes que abonos extra.
5. Mantén las respuestas fluidas, claras y bien estructuradas en markdown, sin ser excesivamente largas.`;

  try {
    const apiContents = [
      { role: "user", parts: [{ text: systemInstructions }] }
    ];

    chatHistory.forEach(msg => {
      apiContents.push({
        role: msg.sender === 'user' ? 'user' : 'model',
        parts: [{ text: msg.text }]
      });
    });

    const responseText = await callGeminiAPI(apiKey, apiContents, {
      temperature: 0.7
    });

    if (responseText) {
      return responseText;
    }
  } catch (error) {
    console.error(error);
    return "Lo siento, tuve un problema al conectarme con la IA de Gemini. Por favor, verifica tu API Key y tu conexión de red.";
  }
}

/**
 * Analizador multimodal de documentos (recibos en imagen, extractos en PDF o archivos CSV/texto)
 */
export async function parseDocumentWithGemini(fileData, mimeType, isText, apiKey, financialState) {
  if (!apiKey) {
    throw new Error("Se requiere una API Key de Gemini.");
  }

  const cardsList = (financialState?.cards || []).map(c => `- ${c.name}`).join('\n');
  
  const prompt = `Analiza el documento adjunto (puede ser un extracto bancario, factura, recibo o CSV) y extrae todas las transacciones financieras que encuentres.
  
  ESTADO FINANCIERO:
  - Tarjetas de crédito existentes para mapear si aplica:
  ${cardsList || 'Ninguna'}
  
  Categorías válidas de gastos: "Alimentación" (solo mercado/supermercados), "Salidas" (restaurantes, cafés, bares, domicilios), "Transporte", "Entretenimiento", "Servicios", "Compras", "Salud", "Educación", "Otros".
  
  Tipos de operación válidos:
  - "expense": Gasto (compras, cargos, comisiones, retiros, compras diferidas).
  - "income": Ingreso (salario, transferencias recibidas, devoluciones, intereses ganados).
  - "card_payment": Pago de tarjeta (abonos, pagos realizados para disminuir el saldo de la tarjeta de crédito, usualmente identificados en el extracto como "Su pago", "Abono", "Pago recibido", "Pago por sucursal", etc.).
  - "loan_payment": Pago de cuota de vehículo o crédito.
  
  INSTRUCCIONES:
  1. Si encuentras múltiples transacciones, extráelas todas.
  2. Para cada transacción, determina el tipo, monto, categoría, descripción (concepto corto) y nombre de la tarjeta/crédito si aplica (mapeado de las existentes).
  3. Establece la fecha de la transacción de forma lógica basada en el documento en formato YYYY-MM-DD. Si no tiene fecha, usa la fecha de hoy.
  4. Devuelve la información estrictamente como un arreglo JSON con objetos transacciones, usando el siguiente esquema JSON:
  {
    "transactions": [
      {
        "type": "expense" | "income" | "card_payment" | "loan_payment",
        "amount": number,
        "category": "NombreCategoria",
        "description": "concepto corto",
        "targetName": "Nombre de la tarjeta (si aplica)",
        "date": "YYYY-MM-DD",
        "installments": number (por defecto 1),
        "remainingInstallments": number (opcional: número de cuotas restantes por pagar. Si el extracto dice algo como "cuota 3 de 24" o "003/024", calcula las restantes incluyendo la actual: total - cuota_actual + 1, ej: 24 - 3 + 1 = 22 cuotas restantes),
        "interestRate": number (por defecto 0)
      }
    ]
  }
  No incluyas explicaciones externas, markdown (ej. \`\`\`json), solo el JSON puro.`;

  let parts = [];
  if (isText) {
    parts.push({ text: prompt + "\n\nCONTENIDO DEL ARCHIVO:\n" + fileData });
  } else {
    parts.push({
      inlineData: {
        mimeType: mimeType,
        data: fileData // base64
      }
    });
    parts.push({ text: prompt });
  }

  const responseText = await callGeminiAPI(apiKey, [{ parts: parts }], {
    responseMimeType: "application/json",
    temperature: 0.1
  });

  if (!responseText) {
    throw new Error("No se pudo obtener una respuesta legible de la IA.");
  }

  // Limpiar si el modelo de todas formas retorna con tags ```json
  let cleanText = responseText.trim();
  if (cleanText.startsWith("```json")) {
    cleanText = cleanText.substring(7);
  }
  if (cleanText.endsWith("```")) {
    cleanText = cleanText.substring(0, cleanText.length - 3);
  }

  const result = JSON.parse(cleanText.trim());
  return result.transactions || [];
}

function cleanJsonMarkdown(rawText) {
  let cleanText = (rawText || '').trim();
  if (cleanText.startsWith('```json')) {
    cleanText = cleanText.substring(7);
  } else if (cleanText.startsWith('```')) {
    cleanText = cleanText.substring(3);
  }
  if (cleanText.endsWith('```')) {
    cleanText = cleanText.substring(0, cleanText.length - 3);
  }
  return cleanText.trim();
}

/**
 * Extrae la estructura completa de una tarjeta de crédito (incluyendo cupo, saldo,
 * fechas de corte/pago, últimos 4 dígitos y compras diferidas) o un crédito de vehículo
 * a partir de un extracto bancario.
 */
export async function parseDebtStatementWithGemini(fileData, mimeType, isText, apiKey, financialState) {
  if (!apiKey) {
    throw new Error('Se requiere una API Key de Gemini.');
  }

  const cardsList = (financialState?.cards || [])
    .map(c => `- ${c.name}${c.last4 ? ` (*${c.last4})` : ''} (Cupo: ${c.limit}, Saldo: ${c.balance})`)
    .join('\n');
  const vehiclesList = (financialState?.vehicleLoans || [])
    .map(v => `- ${v.name} (Saldo: ${v.balance}, Cuota: ${v.monthlyPayment})`)
    .join('\n');

  const prompt = `Actúa como un analizador financiero experto en extractos bancarios colombianos (Bancolombia, Banco Falabella, RappiCard, Banco de Occidente, Nu, Davivienda, etc.).
Analiza el extracto adjunto y extrae los datos maestros de la TARJETA DE CRÉDITO o CRÉDITO DE VEHÍCULO/LIBRE INVERSIÓN.

PRODUCTOS YA REGISTRADOS EN FINAI (úsalos para mapear el nombre exacto si corresponde al mismo producto):
Tarjetas:
${cardsList || 'Ninguna'}
Créditos:
${vehiclesList || 'Ninguno'}

REGLAS DE EXTRACCIÓN:
1. Determina si el documento corresponde a una tarjeta de crédito ("credit_card") o a un crédito amortizable ("vehicle_loan").
2. Para "credit_card":
   - "name": nombre claro de la tarjeta (si coincide con una ya registrada arriba, usa exactamente ese nombre; si es nueva, ej: "Banco Falabella", "RappiCard", "Visa Bancolombia").
   - "last4": exactamente 4 dígitos finales de la tarjeta si aparecen en el extracto (ej: "9351"), o "" si no aparecen.
   - "limit": cupo total aprobado en número (sin puntos ni símbolos).
   - "balance": deuda/saldo total actual en número (o pago total si es el único disponible).
   - "cutoffDay": día numérico del mes de corte (1..31; por defecto 15 si no aparece).
   - "paymentDay": día numérico del mes límite de pago (1..31; por defecto 5 si no aparece).
   - "deferredPurchases": arreglo con TODAS las compras a cuotas o compras de cartera que tengan más de 1 cuota pendiente:
     * "description": nombre corto del comercio/concepto
     * "amount": valor original total de la compra en número
     * "installments": total de cuotas pactadas (entero >= 2)
     * "remainingInstallments": cuotas restantes incluyendo la cuota actual por pagar (ej. si dice "03/24" o "cuota 3 de 24", calcula 24 - 3 + 1 = 22)
     * "interestRate": tasa efectiva anual o mensual numérica (ej. 28.5 o 0 si no aparece)
     * "date": fecha de la compra en formato YYYY-MM-DD
3. Para "vehicle_loan":
   - "name": nombre del crédito (si coincide con uno existente, usa el mismo).
   - "totalAmount": monto original desembolsado o financiado.
   - "balance": saldo de capital pendiente actual.
   - "monthlyPayment": valor de la cuota mensual actual.
   - "interestRate": tasa de interés numérica (por defecto 0).

Devuelve ESTRICTAMENTE un JSON válido con uno de los objetos ("card" o "vehicleLoan") lleno según "kind":
{
  "kind": "credit_card" | "vehicle_loan",
  "card": {
    "name": "string",
    "last4": "string",
    "limit": number,
    "balance": number,
    "cutoffDay": number,
    "paymentDay": number,
    "deferredPurchases": [
      {
        "description": "string",
        "amount": number,
        "installments": number,
        "remainingInstallments": number,
        "interestRate": number,
        "date": "YYYY-MM-DD"
      }
    ]
  },
  "vehicleLoan": {
    "name": "string",
    "totalAmount": number,
    "balance": number,
    "monthlyPayment": number,
    "interestRate": number
  }
}
No agregues markdown ni explicaciones fuera del JSON.`;

  const parts = [];
  if (isText) {
    parts.push({ text: prompt + '\n\nCONTENIDO DEL ARCHIVO:\n' + fileData });
  } else {
    parts.push({
      inlineData: {
        mimeType,
        data: fileData
      }
    });
    parts.push({ text: prompt });
  }

  const responseText = await callGeminiAPI(apiKey, [{ parts }], {
    responseMimeType: 'application/json',
    temperature: 0.1
  });

  if (!responseText) {
    throw new Error('No se pudo obtener una respuesta legible de la IA.');
  }

  const parsed = JSON.parse(cleanJsonMarkdown(responseText));
  const kind = parsed.kind === 'vehicle_loan' ? 'vehicle_loan' : 'credit_card';

  if (kind === 'vehicle_loan') {
    const loan = parsed.vehicleLoan || {};
    return {
      kind: 'vehicle_loan',
      vehicleLoan: {
        name: String(loan.name || 'Crédito Bancario').trim(),
        totalAmount: Math.max(0, Number(loan.totalAmount) || 0),
        balance: Math.max(0, Number(loan.balance) || 0),
        monthlyPayment: Math.max(0, Number(loan.monthlyPayment) || 0),
        interestRate: Math.max(0, Number(loan.interestRate) || 0)
      }
    };
  }

  const card = parsed.card || {};
  const rawLast4 = String(card.last4 || '').replace(/\D/g, '').slice(-4);
  const clampDay = (val, fallback) => {
    const n = parseInt(val, 10);
    return Number.isInteger(n) && n >= 1 && n <= 31 ? n : fallback;
  };

  return {
    kind: 'credit_card',
    card: {
      name: String(card.name || 'Tarjeta de Crédito').trim(),
      last4: rawLast4.length === 4 ? rawLast4 : '',
      limit: Math.max(0, Number(card.limit) || 0),
      balance: Math.max(0, Number(card.balance) || 0),
      cutoffDay: clampDay(card.cutoffDay, 15),
      paymentDay: clampDay(card.paymentDay, 5),
      deferredPurchases: Array.isArray(card.deferredPurchases)
        ? card.deferredPurchases
            .map(dp => {
              const installments = Math.max(2, parseInt(dp.installments, 10) || 2);
              const rawRem = parseInt(dp.remainingInstallments, 10);
              const remainingInstallments = Number.isInteger(rawRem)
                ? Math.max(0, Math.min(rawRem, installments))
                : installments;
              return {
                description: String(dp.description || 'Compra diferida').trim(),
                amount: Math.max(0, Number(dp.amount) || 0),
                installments,
                remainingInstallments,
                interestRate: Math.max(0, Number(dp.interestRate) || 0),
                date: typeof dp.date === 'string' && dp.date ? dp.date.split('T')[0] : ''
              };
            })
            .filter(dp => dp.amount > 0 && dp.remainingInstallments > 0)
        : []
    }
  };
}
