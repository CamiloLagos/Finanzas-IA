/**
 * Empirical Verification & Adversarial Stress Suite — Milestone 2 Financial Logic
 * finanzas-ia — challenger_m2_1
 */

import {
  convertEAToMonthlyRate,
  convertAnnualToMonthlyRate,
  resolveMonthlyRate,
  calculateInstallmentPayment,
  calculateInstallmentDetails,
  calculateInstallmentBreakdown,
  getDaysInMonth,
  adjustTransactionAccountingDate,
  generateTransactionSignature,
  isDuplicateTransaction,
  normalizeText,
  levenshteinDistance,
  isDescriptionSimilar,
  getLocalDateISO,
  parseLocalDate,
  calculateRemainingInstallments,
  parseColombianAmount
} from '../src/utils/financialMath.js';

let totalChecks = 0;
let passedChecks = 0;
let failedChecks = 0;
const defectsFound = [];

function check(condition, desc, details = {}) {
  totalChecks++;
  if (condition) {
    passedChecks++;
    console.log(`  [PASS] ${desc}`);
    return true;
  } else {
    failedChecks++;
    console.error(`  [FAIL] ${desc}`, details);
    defectsFound.push({ desc, details });
    return false;
  }
}

function checkClose(actual, expected, tol, desc) {
  const diff = Math.abs(actual - expected);
  return check(diff <= tol, `${desc} (expected: ${expected.toFixed(4)}, got: ${actual.toFixed(4)}, diff: ${diff.toExponential(4)})`, { actual, expected, diff, tol });
}

console.log('======================================================================');
console.log('EMPIRICAL CHALLENGER VERIFICATION & STRESS TEST SUITE — MILESTONE 2');
console.log('======================================================================\n');

// -----------------------------------------------------------------------------
// SECTION 1: BANKING BENCHMARKS FOR RATE CONVERSION (EA -> MV)
// -----------------------------------------------------------------------------
console.log('--- SECTION 1: Rate Conversions vs Banking Benchmarks ---');

const rateBenchmarks = [
  { ea: 0,  expectedMV: 0, desc: '0% EA (Zero-interest benchmark)' },
  { ea: 10, expectedMV: Math.pow(1.10, 1/12) - 1, desc: '10% EA (Low credit rate benchmark)' },
  { ea: 28, expectedMV: Math.pow(1.28, 1/12) - 1, desc: '28% EA (Standard Colombian credit card benchmark)' },
  { ea: 45, expectedMV: Math.pow(1.45, 1/12) - 1, desc: '45% EA (Usury ceiling benchmark)' }
];

for (const b of rateBenchmarks) {
  const actualMV = convertEAToMonthlyRate(b.ea);
  checkClose(actualMV, b.expectedMV, 1e-7, `Compound Conversion ${b.desc}`);
  
  if (b.ea > 0) {
    const roundtripEA = (Math.pow(1 + actualMV, 12) - 1) * 100;
    checkClose(roundtripEA, b.ea, 1e-6, `Roundtrip Invariance: ((1+i_m)^12 - 1)*100 == ${b.ea}%`);
    
    const naiveMonthly = b.ea / 12;
    const inflationPercent = ((naiveMonthly - actualMV * 100) / (actualMV * 100)) * 100;
    console.log(`    -> Benchmark: ${b.ea}% EA: Compound=${(actualMV*100).toFixed(4)}% MV vs Simple Naive=${naiveMonthly.toFixed(4)}% (+${inflationPercent.toFixed(2)}% rate inflation)`);
  }
}

// Edge case inputs for rate conversions
check(convertEAToMonthlyRate(0) === 0, 'convertEAToMonthlyRate(0) returns 0');
check(convertEAToMonthlyRate(-5) === 0, 'Negative EA rate returns 0');
check(convertEAToMonthlyRate(null) === 0, 'Null EA rate returns 0');
check(convertEAToMonthlyRate('invalid') === 0, 'Invalid string rate returns 0');
checkClose(convertEAToMonthlyRate('28'), Math.pow(1.28, 1/12) - 1, 1e-7, 'String "28" parsed cleanly');
check(convertAnnualToMonthlyRate(28) === convertEAToMonthlyRate(28), 'convertAnnualToMonthlyRate alias identity');

// resolveMonthlyRate logic
checkClose(resolveMonthlyRate(28), Math.pow(1.28, 1/12) - 1, 1e-7, 'resolveMonthlyRate(28) treated as EA (> 5)');
checkClose(resolveMonthlyRate(1.8), 0.018, 1e-7, 'resolveMonthlyRate(1.8) treated as MV percentage (<= 5)');
check(resolveMonthlyRate(0) === 0, 'resolveMonthlyRate(0) returns 0');

// -----------------------------------------------------------------------------
// SECTION 2: CREDIT CARD CONSTANT CAPITAL AMORTIZATION & CONSERVATION OF PRINCIPAL
// -----------------------------------------------------------------------------
console.log('\n--- SECTION 2: Amortization Tables & Principal Conservation across 1, 6, 12, 24, 36, 48 Installments ---');

const installmentCounts = [1, 6, 12, 24, 36, 48];
const purchaseAmounts = [650000, 1200000, 3000000, 10000000];
const interestRates = [0, 1.8, 28, 45]; // 0%, 1.8% MV, 28% EA, 45% EA

for (const n of installmentCounts) {
  for (const amount of purchaseAmounts) {
    for (const rate of interestRates) {
      let sumPrincipal = 0;
      let sumInterest = 0;

      for (let rem = n; rem >= 1; rem--) {
        const payment = calculateInstallmentPayment(amount, n, rem, rate, 'constant_capital');

        // Check structure
        const expectedPrincipal = amount / n;
        const monthlyRate = resolveMonthlyRate(rate);
        const expectedRemainingPrincipal = expectedPrincipal * rem;
        const expectedInterest = (n <= 1 || rate === 0) ? 0 : expectedRemainingPrincipal * monthlyRate;

        if (Math.abs(payment.principal - expectedPrincipal) > 1e-5 ||
            Math.abs(payment.interest - expectedInterest) > 1e-5 ||
            Math.abs(payment.total - (payment.principal + payment.interest)) > 1e-7) {
          check(false, `Cuota calculation mismatch at N=${n}, rem=${rem}, rate=${rate}`, { payment, expectedPrincipal, expectedInterest });
        }

        sumPrincipal += payment.principal;
        sumInterest += payment.interest;
      }

      // Conservation of principal
      checkClose(sumPrincipal, amount, 1e-5, `Sum of principals conserved: N=${n}, amt=${amount}, rate=${rate}`);
    }
  }
}

// -----------------------------------------------------------------------------
// SECTION 3: ZERO-INTEREST & 1-INSTALLMENT EDGE CASES
// -----------------------------------------------------------------------------
console.log('\n--- SECTION 3: Zero-Interest and 1-Installment Purchases ---');

// 1-installment purchases: MUST have 0 interest regardless of rate configured
for (const r of [0, 1.5, 2.1, 14.2, 28, 45]) {
  const res = calculateInstallmentPayment(500000, 1, 1, r);
  check(res.interest === 0, `1 installment with rate ${r}% has interest === 0`);
  check(res.principal === 500000, `1 installment with rate ${r}% has principal === 500000`);
  check(res.total === 500000, `1 installment with rate ${r}% has total === 500000`);
}

// Zero-interest multi-installment purchases
for (const n of [3, 6, 12, 24, 36, 48]) {
  const res = calculateInstallmentPayment(1200000, n, n, 0);
  check(res.interest === 0, `Zero-interest (0% EA) for N=${n} has interest === 0`);
  checkClose(res.principal, 1200000 / n, 1e-5, `Zero-interest (0% EA) for N=${n} has principal == ${1200000/n}`);
  check(res.total === res.principal, `Zero-interest (0% EA) for N=${n} has total === principal`);
}

// Remaining = 0 bounds check
const zeroRem = calculateInstallmentPayment(600000, 6, 0, 28);
check(zeroRem.principal === 0 && zeroRem.interest === 0 && zeroRem.total === 0,
  'Remaining = 0 returns 0 for principal, interest, and total');

// -----------------------------------------------------------------------------
// SECTION 4: MONTHLY BILLING LIFECYCLE RECONCILIATION
// -----------------------------------------------------------------------------
console.log('\n--- SECTION 4: Monthly Billing Lifecycle Reconciliation ---');

let simulatedCash = 5000000;
let simulatedCardBalance = 650000;
let simulatedDeferred = [{
  id: 'd1',
  description: 'Compra pasajes',
  amount: 650000,
  installments: 6,
  remainingInstallments: 6,
  interestRate: 1.8
}];

let lifecyclePrincipal = 0;
let lifecycleInterest = 0;

for (let month = 1; month <= 6; month++) {
  let mPrincipal = 0;
  let mInterest = 0;
  const nextDeferred = [];

  simulatedDeferred.forEach(d => {
    if (d.remainingInstallments > 0) {
      const details = calculateInstallmentPayment(d);
      mPrincipal += details.principal;
      mInterest += details.interest;
      
      const nextRem = d.remainingInstallments - 1;
      if (nextRem > 0) {
        nextDeferred.push({ ...d, remainingInstallments: nextRem });
      }
    }
  });

  const mTotal = mPrincipal + mInterest;
  simulatedCash -= mTotal;
  simulatedCardBalance = Math.max(0, simulatedCardBalance - mPrincipal);
  simulatedDeferred = nextDeferred;

  lifecyclePrincipal += mPrincipal;
  lifecycleInterest += mInterest;
}

checkClose(simulatedCardBalance, 0, 1e-4, 'Card balance liquidated to exactly 0 COP after 6 installments');
checkClose(lifecyclePrincipal, 650000, 1e-4, 'Total principal paid over lifecycle equals original 650000 COP');
check(simulatedDeferred.length === 0, 'Deferred purchases list completely cleared after final installment');
check(lifecycleInterest > 0, `Total interest collected: ${lifecycleInterest.toFixed(2)} COP`);
checkClose(5000000 - (650000 + lifecycleInterest), simulatedCash, 1e-4, 'Cash balance accurately reflects principal + interest deduction');

// -----------------------------------------------------------------------------
// SECTION 5: ACCOUNTING DATE ADJUSTMENT & CUTOFF BOUNDARIES
// -----------------------------------------------------------------------------
console.log('\n--- SECTION 5: Accounting Dates & Cutoff Boundaries ---');

const testCards = [
  { name: 'Visa Bancolombia', cutoffDay: 15, paymentDay: 5 },
  { name: 'Mastercard Nubank', cutoffDay: 20, paymentDay: 30 }
];

check(adjustTransactionAccountingDate('2026-05-18', 'cash', '', testCards) === '2026-05-18', 'Cash date preserved');
check(adjustTransactionAccountingDate('2026-01-31', 'cash', '', testCards) === '2026-01-31', 'Cash Jan 31 preserved');
check(adjustTransactionAccountingDate('2026-02-31', 'cash', '', testCards) === '2026-02-28', 'Cash Feb 31 clamped to Feb 28');
check(adjustTransactionAccountingDate('2028-02-31', 'cash', '', testCards) === '2028-02-29', 'Cash Feb 31 clamped to Feb 29 (leap year)');

// Card cutoff checks
check(adjustTransactionAccountingDate('2026-05-10', 'card', 'Visa Bancolombia', testCards) === '2026-05-10', 'Card day 10 <= cutoff 15 stays in current cycle');
check(adjustTransactionAccountingDate('2026-05-15', 'card', 'Visa Bancolombia', testCards) === '2026-05-15', 'Card day 15 == cutoff 15 stays in current cycle');
check(adjustTransactionAccountingDate('2026-05-18', 'card', 'Visa Bancolombia', testCards) === '2026-06-05', 'Card day 18 > cutoff 15 shifts to next month 2026-06-05');
check(adjustTransactionAccountingDate('2026-05-25', 'card', 'Mastercard Nubank', testCards) === '2026-06-30', 'Card day 25 > cutoff 20 advances to next month 2026-06-30');
check(adjustTransactionAccountingDate('2026-02-22', 'card', 'Mastercard Nubank', testCards) === '2026-03-30', 'Card day 22 > cutoff 20 in Feb advances to next month 2026-03-30');
check(adjustTransactionAccountingDate('2028-02-22', 'card', 'Mastercard Nubank', testCards) === '2028-03-30', 'Card day 22 > cutoff 20 in leap year advances to next month 2028-03-30');
check(adjustTransactionAccountingDate('2026-12-20', 'card', 'Visa Bancolombia', testCards) === '2027-01-05', 'Card purchase in Dec past cutoff wraps year to 2027-01-05');

// -----------------------------------------------------------------------------
// SECTION 6: DETERMINISTIC DUPLICATE DETECTION
// -----------------------------------------------------------------------------
console.log('\n--- SECTION 6: Deterministic Duplicate Detection ---');

const existingTx = [
  { id: '1', type: 'expense', amount: 650000, targetName: 'Visa Bancolombia', description: 'Compra tiquetes aéreos', date: '2026-05-18' }
];
const cardsWithDeferred = [
  { name: 'Visa Bancolombia', deferredPurchases: [{ amount: 650000, installments: 6, description: 'Compra tiquetes aéreos' }] }
];

check(isDuplicateTransaction({ type: 'expense', amount: 650000, targetName: 'Visa Bancolombia', description: 'Compra tiquetes aéreos', date: '2026-05-18' }, existingTx, cardsWithDeferred) === true, 'Exact duplicate detected');
check(isDuplicateTransaction({ type: 'expense', amount: 650004, targetName: 'Visa Bancolombia', description: 'Compra tiquetes aéreos', date: '2026-05-18' }, existingTx, cardsWithDeferred) === true, 'Duplicate detected within 5 COP tolerance');
check(isDuplicateTransaction({ type: 'expense', amount: 650010, targetName: 'Visa Bancolombia', description: 'Compra tiquetes aéreos', date: '2026-05-18' }, existingTx, cardsWithDeferred) === false, 'Different amount (>5 COP) rejected as non-duplicate');
check(isDuplicateTransaction({ type: 'expense', amount: 650000, targetName: 'visa bancolombia', description: 'compra TIQUETES aereos', date: '2026-05-18' }, existingTx, cardsWithDeferred) === true, 'Diacritic and casing normalization matches');
check(isDuplicateTransaction({ type: 'expense', amount: 650000, targetName: 'Visa Bancolombia', description: 'Compra tiquetes aéreos', date: '2026-05-20' }, existingTx, cardsWithDeferred) === true, 'Proximity within 2 calendar days detected as duplicate');
check(isDuplicateTransaction({ type: 'expense', amount: 650000, targetName: 'Visa Bancolombia', description: 'Compra tiquetes aéreos', date: '2026-05-22' }, existingTx, cardsWithDeferred) === false, 'Proximity beyond 2 calendar days (4 days) rejected');
check(isDuplicateTransaction({ type: 'income', amount: 650000, targetName: 'Visa Bancolombia', description: 'Compra tiquetes aéreos', date: '2026-05-18' }, existingTx, cardsWithDeferred) === false, 'Type mismatch (income vs expense) rejected');
check(isDuplicateTransaction({ type: 'expense', amount: 650000, targetName: 'Visa Bancolombia', description: 'Compra tiquetes aéreos', date: '2026-06-01', installments: 6 }, [], cardsWithDeferred) === true, 'Active card deferred purchase detected as duplicate');

// Shifted accounting date duplicate check (receipt date vs stored adjusted date)
const storedShiftedTx = [
  { id: 'tx-shifted', type: 'expense', amount: 120000, targetName: 'Visa Bancolombia', description: 'Restaurante', date: '2026-06-05', installments: 1 }
];
check(isDuplicateTransaction({ type: 'expense', amount: 120000, targetName: 'Visa Bancolombia', description: 'Restaurante', date: '2026-05-18', installments: 1 }, storedShiftedTx, testCards) === true, 'Shifted accounting date detected as duplicate');

// -----------------------------------------------------------------------------
// SECTION 7: ADVERSARIAL STRESS TEST — FRENCH AMORTIZATION DEFECT INVESTIGATION
// -----------------------------------------------------------------------------
console.log('\n--- SECTION 7: Adversarial Stress Test — French Amortization Engine ---');

const frenchP = 1000000;
const frenchN = 12;
const frenchRate = 28;
let sumFrenchPrincipal = 0;
let isCuotaConstant = true;
let firstCuota = null;

for (let rem = frenchN; rem >= 1; rem--) {
  const res = calculateInstallmentPayment(frenchP, frenchN, rem, frenchRate, 'french');
  if (firstCuota === null) {
    firstCuota = res.total;
  } else {
    if (Math.abs(res.total - firstCuota) > 1.0) {
      isCuotaConstant = false;
    }
  }
  sumFrenchPrincipal += res.principal;
}

const frenchPrincipalDeficit = frenchP - sumFrenchPrincipal;
console.log(`    [Adversarial Result] French Amortization (1,000,000 COP, 12 months, 28% EA):`);
console.log(`      - Constant monthly cuota? ${isCuotaConstant ? 'YES' : 'NO (Failed: Cuota decreases monthly)'}`);
console.log(`      - Sum of Principals: ${sumFrenchPrincipal.toFixed(2)} COP (Expected: 1,000,000 COP)`);
console.log(`      - Principal Under-Amortization Deficit: ${frenchPrincipalDeficit.toFixed(2)} COP (${((frenchPrincipalDeficit / frenchP) * 100).toFixed(2)}% of loan dropped)`);

check(isCuotaConstant, 'French amortization produces strictly constant monthly cuotas');
checkClose(sumFrenchPrincipal, frenchP, 1e-4, 'French amortization conserves 100% of principal');

const frenchBugFound = !isCuotaConstant || Math.abs(frenchPrincipalDeficit) > 10;
if (frenchBugFound) {
  console.log(`  [DEFECT CONFIRMED] French amortization formula in src/utils/financialMath.js (lines 191-202) is mathematically flawed:`);
  console.log(`    1. It computes remainingPrincipal using linear constant capital (amount / N * remaining).`);
  console.log(`    2. It recalculates total using -safeRemaining instead of -totalInstallments.`);
  console.log(`    3. Consequence: Borrower pays $55,264.87 LESS principal than borrowed over 12 months, and monthly cuotas drop from $95,015.90 to $85,065.39.`);
  defectsFound.push({
    desc: 'French Amortization Under-Amortization & Variable Cuota Defect',
    details: {
      loanAmount: frenchP,
      sumPrincipalAmortized: sumFrenchPrincipal,
      principalDeficit: frenchPrincipalDeficit,
      isCuotaConstant
    }
  });
}

// -----------------------------------------------------------------------------
// SECTION 8: Colombian Amount Parsing & Local Timezone Date Safety
// -----------------------------------------------------------------------------
console.log('\n--- SECTION 8: Colombian Amount Parsing & Local Timezone Date Safety ---');

check(parseColombianAmount(150000) === 150000, 'Numeric amount 150000 accepted as-is');
check(parseColombianAmount('150.000') === 150000, 'Colombian thousands format "150.000" -> 150000');
check(parseColombianAmount('1.250.000') === 1250000, 'Colombian millions format "1.250.000" -> 1250000');
check(parseColombianAmount('COP201.800,00') === 201800, 'Bancolombia string "COP201.800,00" -> 201800');
check(parseColombianAmount('$ 1.250.000,50') === 1250000.5, 'Formatted string "$ 1.250.000,50" -> 1250000.5');
check(parseColombianAmount('150000.50') === 150000.5, 'Decimal dot string "150000.50" -> 150000.5');
check(Number.isNaN(parseColombianAmount('')), 'Empty string rejected as NaN');
check(Number.isNaN(parseColombianAmount('-10')), 'Negative string "-10" rejected as NaN');
check(Number.isNaN(parseColombianAmount('abc')), 'Non-numeric string "abc" rejected as NaN');
check(Number.isNaN(parseColombianAmount('1.2.3')), 'Malformed dotted string "1.2.3" rejected as NaN');

const bogotaNightRef = new Date(2026, 11, 11, 21, 30, 0); // Dec 11, 2026 at 21:30 local
check(getLocalDateISO(bogotaNightRef) === '2026-12-11', 'getLocalDateISO preserves local day at 21:30 instead of shifting to UTC tomorrow');

const decFirst = parseLocalDate('2026-12-01');
check(
  decFirst !== null && decFirst.getFullYear() === 2026 && decFirst.getMonth() === 11 && decFirst.getDate() === 1,
  'parseLocalDate("2026-12-01") stays on Dec 1 in local timezone'
);
check(
  calculateRemainingInstallments('2026-12-01', 6, bogotaNightRef) === 6,
  'Remaining installments for purchase on 2026-12-01 referenced 2026-12-11 is 6 (0 elapsed months)'
);
check(
  calculateRemainingInstallments('2026-11-20', 6, bogotaNightRef) === 5,
  'Remaining installments for original purchase on 2026-11-20 referenced 2026-12-11 is 5 (1 elapsed month)'
);

console.log('\n======================================================================');
console.log(`OVERALL TEST SUMMARY:`);
console.log(`  Total Checks: ${totalChecks}`);
console.log(`  Passed Checks: ${passedChecks}`);
console.log(`  Failed Checks: ${failedChecks}`);
console.log(`  Defects Uncovered: ${defectsFound.length}`);
console.log('======================================================================');

if (defectsFound.length > 0) {
  console.log('\nDefect Details for Challenger Report:');
  console.log(JSON.stringify(defectsFound, null, 2));
}

// Exit non-zero if any check failed
process.exit(failedChecks > 0 ? 1 : 0);
