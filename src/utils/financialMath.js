/**
 * Financial Business Logic & Core Mathematical Engine — FinAI
 * Pure mathematical functions for banking interest conversions,
 * installment amortizations, accounting date adjustments, and deterministic duplicate detection.
 */

/**
 * Returns local calendar date formatted as 'YYYY-MM-DD' without UTC shift.
 * @param {Date} [date=new Date()]
 * @returns {string}
 */
export function getLocalDateISO(date = new Date()) {
  const d = date instanceof Date && !isNaN(date) ? date : new Date();
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Parses an ISO date string ('YYYY-MM-DD' or 'YYYY-MM-DDTHH:mm...') in local timezone.
 * Prevents UTC midnight off-by-one day shifts in negative UTC offsets (e.g. America/Bogota).
 * @param {string} dateStr
 * @returns {Date|null}
 */
export function parseLocalDate(dateStr) {
  if (!dateStr) return null;
  const datePart = String(dateStr).split('T')[0].trim();
  const parts = datePart.split('-');
  if (parts.length !== 3) return null;

  const year = parseInt(parts[0], 10);
  const month = parseInt(parts[1], 10);
  const day = parseInt(parts[2], 10);
  if (isNaN(year) || isNaN(month) || isNaN(day) || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }

  const parsed = new Date(year, month - 1, day);
  if (
    isNaN(parsed) ||
    parsed.getFullYear() !== year ||
    parsed.getMonth() !== month - 1 ||
    parsed.getDate() !== day
  ) {
    return null;
  }
  return parsed;
}

/**
 * Calculates remaining installments relative to a reference date using local calendar months.
 * @param {string} purchaseDateStr - Original purchase date ('YYYY-MM-DD')
 * @param {number} totalInstallments
 * @param {Date} [referenceDate=new Date()]
 * @returns {number}
 */
export function calculateRemainingInstallments(purchaseDateStr, totalInstallments, referenceDate = new Date()) {
  const total = parseInt(totalInstallments, 10) || 1;
  const purchaseDate = parseLocalDate(purchaseDateStr);
  if (!purchaseDate) return total;

  const ref = referenceDate instanceof Date && !isNaN(referenceDate) ? referenceDate : new Date();
  const elapsedMonths =
    (ref.getFullYear() - purchaseDate.getFullYear()) * 12 +
    (ref.getMonth() - purchaseDate.getMonth());

  if (elapsedMonths <= 0) return total;
  return Math.max(0, total - elapsedMonths);
}

/**
 * Parses a positive currency amount strictly, supporting Colombian formats
 * (e.g. "150.000", "1.250.000", "COP201.800,00", "$ 1.250.000,50") and standard numbers.
 * Returns NaN for invalid, negative, zero, or malformed values.
 * @param {number|string} value
 * @returns {number}
 */
export function parseColombianAmount(value) {
  if (typeof value === 'number') {
    return Number.isFinite(value) && value > 0 ? value : NaN;
  }
  if (typeof value !== 'string') return NaN;

  const cleaned = value
    .replace(/cop/gi, '')
    .replace(/[$]/g, '')
    .replace(/\s+/g, '')
    .trim();

  if (!cleaned || /[^0-9.,]/.test(cleaned)) return NaN;

  const hasDot = cleaned.includes('.');
  const hasComma = cleaned.includes(',');
  let normalized = cleaned;

  if (hasDot && hasComma) {
    const lastDot = cleaned.lastIndexOf('.');
    const lastComma = cleaned.lastIndexOf(',');
    if (lastComma > lastDot) {
      // Colombian / European style: 201.800,00 or 1.250.000,50
      normalized = cleaned.replace(/\./g, '').replace(',', '.');
    } else {
      // US style: 1,250,000.50
      normalized = cleaned.replace(/,/g, '');
    }
  } else if (hasDot) {
    if (/^\d{1,3}(\.\d{3})+$/.test(cleaned)) {
      normalized = cleaned.replace(/\./g, '');
    } else if (/^\d+\.\d{1,2}$/.test(cleaned)) {
      normalized = cleaned;
    } else {
      return NaN;
    }
  } else if (hasComma) {
    if (/^\d{1,3}(,\d{3})+$/.test(cleaned)) {
      normalized = cleaned.replace(/,/g, '');
    } else if (/^\d+,\d{1,2}$/.test(cleaned)) {
      normalized = cleaned.replace(',', '.');
    } else {
      return NaN;
    }
  }

  const parsed = Number(normalized);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : NaN;
}

/**
 * Normalizes text by removing diacritics, lowercase, and removing non-alphanumeric chars.
 * @param {string} text
 * @returns {string}
 */
export function normalizeText(text) {
  if (!text) return '';
  return String(text)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]/g, '')
    .trim();
}

/**
 * Computes Levenshtein distance between two strings.
 * @param {string} a
 * @param {string} b
 * @returns {number}
 */
export function levenshteinDistance(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;

  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = i;
    for (let j = 1; j <= b.length; j++) {
      const val = a[i - 1] === b[j - 1] ? row[j - 1] : Math.min(row[j - 1], prev, row[j]) + 1;
      row[j - 1] = prev;
      prev = val;
    }
    row[b.length] = prev;
  }
  return row[b.length];
}

/**
 * Checks description similarity avoiding false positives from small generic substrings.
 * @param {string} desc1
 * @param {string} desc2
 * @returns {boolean}
 */
export function isDescriptionSimilar(desc1, desc2) {
  const c1 = normalizeText(desc1);
  const c2 = normalizeText(desc2);
  if (!c1 && !c2) return true;
  if (!c1 || !c2) return false;
  if (c1 === c2) return true;

  // If one contains the other and length difference is small (e.g. max 3 chars)
  if ((c1.includes(c2) || c2.includes(c1)) && Math.abs(c1.length - c2.length) <= 3 && Math.min(c1.length, c2.length) >= 4) {
    return true;
  }

  // Levenshtein edit distance check
  const minLen = Math.min(c1.length, c2.length);
  if (minLen >= 5) {
    const dist = levenshteinDistance(c1, c2);
    if (dist <= 2) return true;
  }

  return false;
}

/**
 * Converts Annual Effective Rate (EA) to Monthly Effective Rate (Mes Vencido - MV)
 * Formula: i_m = (1 + EA / 100)^(1/12) - 1
 *
 * Example: 28% EA -> (1 + 0.28)^(1/12) - 1 ≈ 0.02078438 (2.078% monthly)
 *
 * @param {number|string} eaRate - Annual Effective rate in percentage (e.g. 28)
 * @returns {number} Monthly rate as decimal (e.g. 0.020784)
 */
export function convertEAToMonthlyRate(eaRate) {
  const rate = parseFloat(eaRate);
  if (!rate || isNaN(rate) || rate <= 0) return 0;
  return Math.pow(1 + rate / 100, 1 / 12) - 1;
}

/**
 * Alias for convertEAToMonthlyRate for compatibility.
 */
export function convertAnnualToMonthlyRate(annualRate) {
  return convertEAToMonthlyRate(annualRate);
}

/**
 * Resolves the monthly decimal rate from an input interest rate.
 * If rate > 5, it is treated as Annual Effective (EA) and converted via compound formula.
 * If 0 < rate <= 5, it is treated as a monthly rate in percentage (e.g. 1.8% -> 0.018).
 *
 * @param {number|string} rate
 * @returns {number} Monthly decimal rate
 */
export function resolveMonthlyRate(rate) {
  const r = parseFloat(rate);
  if (!r || isNaN(r) || r <= 0) return 0;
  if (r > 5) {
    return convertEAToMonthlyRate(r);
  }
  return r / 100;
}

/**
 * Calculates credit card deferred purchase breakdown: principal, interest, and total monthly payment.
 * Supports both positional parameters and a single purchase object parameter.
 *
 * Models:
 * - 'constant_capital' (default): Colombian banking standard for credit cards.
 *   Principal = Amount / Installments
 *   Interest = RemainingPrincipal * MonthlyRate
 *   Total = Principal + Interest
 * - 'french': Fixed monthly payment.
 *   Total = RemainingPrincipal * (i / (1 - (1+i)^-n))
 *   Interest = RemainingPrincipal * MonthlyRate
 *   Principal = Total - Interest
 *
 * @param {number|object} amountOrPurchase - Total purchase amount or purchase object
 * @param {number} [installments] - Total installments (n)
 * @param {number} [remainingInstallments] - Remaining installments
 * @param {number} [eaRate] - Interest rate (EA or MV)
 * @param {'constant_capital'|'french'} [mode='constant_capital']
 * @returns {{ principal: number, interest: number, total: number, remainingPrincipal: number, remainingBalance: number }}
 */
export function calculateInstallmentPayment(
  amountOrPurchase,
  installments,
  remainingInstallments,
  eaRate,
  mode = 'constant_capital'
) {
  let amount = 0;
  let totalInstallments = 1;
  let remaining = 1;
  let rate = 0;
  let calculationMode = mode;

  if (typeof amountOrPurchase === 'object' && amountOrPurchase !== null) {
    const p = amountOrPurchase;
    amount = parseFloat(p.amount) || 0;
    totalInstallments = parseInt(p.installments, 10) || 1;
    remaining = (p.remainingInstallments !== undefined && p.remainingInstallments !== null)
      ? parseInt(p.remainingInstallments, 10)
      : totalInstallments;
    rate = parseFloat(p.interestRate ?? p.eaRate) || 0;
    if (p.mode) calculationMode = p.mode;
  } else {
    amount = parseFloat(amountOrPurchase) || 0;
    totalInstallments = parseInt(installments, 10) || 1;
    remaining = (remainingInstallments !== undefined && remainingInstallments !== null)
      ? parseInt(remainingInstallments, 10)
      : totalInstallments;
    rate = parseFloat(eaRate) || 0;
  }

  if (totalInstallments <= 1) {
    return {
      principal: amount,
      interest: 0,
      total: amount,
      remainingPrincipal: amount,
      remainingBalance: amount
    };
  }

  // Ensure remaining is bounded between 0 and totalInstallments
  const safeRemaining = Math.max(0, Math.min(remaining, totalInstallments));
  const principalPerInstallment = amount / totalInstallments;
  const remainingPrincipal = principalPerInstallment * safeRemaining;
  const monthlyRate = resolveMonthlyRate(rate);

  if (safeRemaining === 0) {
    return {
      principal: 0,
      interest: 0,
      total: 0,
      remainingPrincipal: 0,
      remainingBalance: 0
    };
  }

  if (calculationMode === 'french') {
    const monthlyRate = resolveMonthlyRate(rate);
    if (monthlyRate <= 0) {
      return calculateInstallmentPayment(amount, totalInstallments, safeRemaining, 0, 'constant_capital');
    }
    const fixedPayment = (amount * monthlyRate) / (1 - Math.pow(1 + monthlyRate, -totalInstallments));
    const elapsed = totalInstallments - safeRemaining;
    let balance = amount;
    let currentInterest = 0;
    let currentPrincipal = 0;
    for (let i = 0; i <= elapsed; i++) {
      currentInterest = balance * monthlyRate;
      currentPrincipal = fixedPayment - currentInterest;
      balance = Math.max(0, balance - currentPrincipal);
    }
    return {
      principal: currentPrincipal,
      interest: currentInterest,
      total: fixedPayment,
      remainingPrincipal: balance + currentPrincipal,
      remainingBalance: balance + currentPrincipal
    };
  }

  // Constant Capital Amortization (Colombian banking standard)
  const principal = principalPerInstallment;
  const interest = remainingPrincipal * monthlyRate;
  const total = principal + interest;

  return {
    principal,
    interest,
    total,
    remainingPrincipal,
    remainingBalance: remainingPrincipal
  };
}

/**
 * Alias for calculateInstallmentPayment.
 */
export function calculateInstallmentDetails(amount, installments, remainingInstallments, eaRate, mode) {
  return calculateInstallmentPayment(amount, installments, remainingInstallments, eaRate, mode);
}

/**
 * Alias for calculateInstallmentPayment.
 */
export function calculateInstallmentBreakdown(purchase, mode) {
  return calculateInstallmentPayment(purchase, null, null, null, mode);
}

/**
 * Returns the maximum days in a given year and month (1-indexed).
 * @param {number} year
 * @param {number} month - 1 to 12
 * @returns {number}
 */
export function getDaysInMonth(year, month) {
  return new Date(year, month, 0).getDate();
}

/**
 * Adjusts transaction accounting date:
 * - Cash, debit, transfer, income: preserves txDate exactly (clamping invalid calendar dates).
 * - Credit cards: looks up card cutoffDay and paymentDay.
 *   - If txDay <= cutoffDay: remains in current billing cycle.
 *   - If txDay > cutoffDay: shifts to next billing cycle payment date.
 *   - Clamps paymentDay to valid calendar days in target month (e.g. Feb 28/29, April 30).
 *
 * @param {string} txDate - Original transaction date 'YYYY-MM-DD'
 * @param {string} paymentMethod - 'cash' | 'debit' | 'card' | 'transfer' | etc.
 * @param {string} targetName - Card or target name
 * @param {Array<{ name: string, cutoffDay: number, paymentDay: number }>} cards
 * @returns {string} Safe ISO date string 'YYYY-MM-DD'
 */
export function adjustTransactionAccountingDate(txDate, paymentMethod, targetName, cards = []) {
  const baseDate = txDate || getLocalDateISO();
  const parts = baseDate.split('-');
  let year = parseInt(parts[0], 10);
  let month = parseInt(parts[1], 10);
  let day = parseInt(parts[2], 10);

  if (isNaN(year) || isNaN(month) || isNaN(day)) {
    return baseDate;
  }

  // Support flexible arguments: if targetName is array, (txDate, targetName, cards)
  let method = paymentMethod;
  let target = targetName;
  let cardsList = cards;

  if (Array.isArray(targetName) && (!cards || cards.length === 0)) {
    cardsList = targetName;
    target = paymentMethod;
    method = 'card';
  }

  const maxDaysCurrentMonth = getDaysInMonth(year, month);
  const clampedDay = Math.min(Math.max(1, day), maxDaysCurrentMonth);

  // Check whether this transaction is paid via a credit card
  const matchingCard = (cardsList || []).find(
    c => target && c.name && c.name.toLowerCase() === target.toLowerCase()
  );

  const isCard = method === 'card' || method === 'credit_card' || !!matchingCard;

  // Non-credit card transactions: preserve txDate, ensuring valid day
  if (!isCard || !matchingCard) {
    return `${year}-${String(month).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}`;
  }

  const cutoffDay = parseInt(matchingCard.cutoffDay, 10) || 15;
  const paymentDay = parseInt(matchingCard.paymentDay, 10) || 5;

  // If purchase occurred on or before cutoffDay: stays in current billing cycle
  if (day <= cutoffDay) {
    return `${year}-${String(month).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}`;
  }

  // Purchase occurred after cutoffDay: shifts to next billing cycle payment date
  let targetYear = year;
  let targetMonth = month + 1;
  if (targetMonth > 12) {
    targetMonth = 1;
    targetYear += 1;
  }

  const maxDaysInTargetMonth = getDaysInMonth(targetYear, targetMonth);
  const safePaymentDay = Math.min(paymentDay, maxDaysInTargetMonth);

  return `${targetYear}-${String(targetMonth).padStart(2, '0')}-${String(safePaymentDay).padStart(2, '0')}`;
}

/**
 * Generates deterministic canonical signature for duplicate prevention.
 * @param {{ date: string, type: string, amount: number, targetName?: string, description?: string }} tx
 * @returns {string}
 */
export function generateTransactionSignature(tx) {
  if (!tx) return '';
  const dateStr = (tx.date || '').split('T')[0];
  const typeStr = (tx.type || 'expense').toLowerCase().trim();
  const roundedAmount = Math.round(parseFloat(tx.amount) || 0);
  const targetStr = normalizeText(tx.targetName || '');
  const cleanDesc = normalizeText(tx.description || '').slice(0, 20);

  return `${dateStr}_${typeStr}_${roundedAmount}_${targetStr}_${cleanDesc}`;
}

/**
 * Deterministically checks whether newTx is a duplicate of any existing transaction or deferred purchase.
 *
 * @param {object} newTx - Candidate transaction to check
 * @param {Array<object>} existingTransactions - Stored transactions
 * @param {Array<object>} [cardsList=[]] - Stored credit cards
 * @returns {boolean}
 */
export function isDuplicateTransaction(newTx, existingTransactions = [], cardsList = []) {
  if (!newTx) return false;

  const newAmount = parseFloat(newTx.amount) || 0;
  const newType = newTx.type || 'expense';
  const newDescription = newTx.description || '';
  const newTargetName = newTx.targetName || '';
  const newInstallments = parseInt(newTx.installments, 10) || 1;
  const newDateStr = (newTx.date || '').split('T')[0];

  // 1. Check against active credit card deferred purchases
  if (newTargetName && newInstallments > 1 && cardsList && cardsList.length > 0) {
    const card = cardsList.find(
      c => c.name && normalizeText(c.name) === normalizeText(newTargetName)
    );
    if (card && card.deferredPurchases) {
      const isDeferredDup = card.deferredPurchases.some(dp => {
        const dpAmount = parseFloat(dp.amount) || 0;
        const dpInstallments = parseInt(dp.installments, 10) || 1;
        const amountMatch = Math.abs(dpAmount - newAmount) <= 5;
        const descMatch = isDescriptionSimilar(dp.description, newDescription);
        return amountMatch && descMatch && dpInstallments === newInstallments;
      });
      if (isDeferredDup) return true;
    }
  }

  if (!existingTransactions || existingTransactions.length === 0) return false;

  // 2. Check against stored transactions
  return existingTransactions.some(t => {
    if (!t) return false;

    // Type match
    if (t.type !== newType) return false;

    // Amount match within tolerance
    const tAmount = parseFloat(t.amount) || 0;
    if (Math.abs(tAmount - newAmount) > 5) return false;

    // Target match
    if (normalizeText(t.targetName) !== normalizeText(newTargetName)) return false;

    // Description similarity
    if (!isDescriptionSimilar(t.description, newDescription)) return false;

    // Date match: direct match within 2 calendar days, or cross-match with adjusted accounting date
    const tDateStr = (t.date || '').split('T')[0];
    if (tDateStr && newDateStr) {
      if (tDateStr === newDateStr) return true;

      // 1. Direct proximity check between transaction dates (within 2 calendar days)
      const d1 = new Date(tDateStr);
      const d2 = new Date(newDateStr);
      if (!isNaN(d1) && !isNaN(d2)) {
        const diffMs = Math.abs(d1.getTime() - d2.getTime());
        const diffDays = diffMs / (1000 * 60 * 60 * 24);
        if (diffDays <= 2) return true;
      }

      // 2. Check original purchase dates if present
      if (t.originalDate || newTx.originalDate) {
        const origT = new Date((t.originalDate || tDateStr).split('T')[0]);
        const origNew = new Date((newTx.originalDate || newDateStr).split('T')[0]);
        if (!isNaN(origT) && !isNaN(origNew)) {
          const diffDays = Math.abs(origT.getTime() - origNew.getTime()) / (1000 * 60 * 60 * 24);
          if (diffDays <= 2) return true;
        }
        return false;
      }

      // 3. Cross-comparison with adjusted dates (when legacy transaction lacks originalDate):
      const newAdjusted = adjustTransactionAccountingDate(
        newDateStr,
        newType === 'expense' && newTargetName ? 'card' : 'cash',
        newTargetName,
        cardsList
      );
      const tAdjusted = adjustTransactionAccountingDate(
        tDateStr,
        t.type === 'expense' && t.targetName ? 'card' : 'cash',
        t.targetName,
        cardsList
      );

      // Check if candidate adjusted date matches stored date
      if (newAdjusted && newAdjusted !== newDateStr && newAdjusted === tDateStr) {
        return true;
      }

      // Check if candidate date matches stored adjusted date
      if (tAdjusted && tAdjusted !== tDateStr && tAdjusted === newDateStr) {
        return true;
      }
    }

    return false;
  });
}
