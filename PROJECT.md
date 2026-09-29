# Project: FinAI — Refactorización, Lógica Financiera, UX/UI y Testing

## Architecture
- **Frontend Stack**: React 18 + Vite 5 + Tailwind CSS (via PostCSS / index.css) + Lucide React icons.
- **State Management**: Centralized React state in `App.jsx` with persistent dual storage (`localStorage` + Azure Cosmos DB via `cosmosSync.js`).
- **External Integrations**:
  - Azure Cosmos DB NoSQL API: JSON document persistence for multi-device sync.
  - Google Gemini API: Multimodal transaction extraction from tickets, invoices, and bank statements (`aiParser.js`).
  - Telegram Bot Webhook / Polling: Automated transaction logging via chat (`telegramBot.js`).
- **Pure Financial Engine**: `src/utils/financialMath.js` (isolated pure functions for rate conversions, amortizations, installment billing, cutoff dates, and composite duplicate detection).
- **Testing Engine**: Vitest 2.x configured in `vite.config.js` with comprehensive coverage of pure financial math, state transitions, duplicate prevention, and date normalization.

## Feature Inventory
| # | Feature | Description | Milestone | Source |
|---|---------|-------------|-----------|--------|
| F01 | Secrets Sanitization & Security Hardening | Remove hardcoded Cosmos DB primary master key from `.env.production` and prevent secret bundling in client assets. | M1 | Survey (SEC-01) |
| F02 | Cosmos DB Sync Schema Fix | Persist `fixedSalary` and `recurringBills` in `doc` and extract in `loadStateFromCosmos` to prevent budget data loss. | M1 | Survey (DAT-01) |
| F03 | Build Configuration Hardening | Configure local PostCSS in Vite config to avoid upward traversal `EPERM` issues during `npm run build`. | M1 | Survey (BLD-01) |
| F04 | Code Cleanup & Dead Code Removal | Remove unused `dummy.py`, unimported `App.css`, orphaned `react.svg`, and clean critical ESLint warnings. | M1 | Survey (COD-01) |
| F05 | Compound Monthly Interest Rate Conversion | Implement true effective compound interest conversion: $i_m = (1+EA)^{1/12}-1$ instead of naive division $EA/12$. | M2 | Survey (FIN-02) |
| F06 | Credit Card Installment Amortization & Billing | Correct `calculateInstallmentPayment` and `handleProcessMonthlyBilling` to properly bill and deduct principal AND interest. | M2 | Survey (FIN-01) |
| F07 | Phantom Installment Balance Reconciliation | Correctly initialize and reconcile card balances when `remainingInstallments < installments` to unpaid principal. | M2 | Survey (FIN-03) |
| F08 | Robust Accounting Date & Cutoff Adjustment | Adjust expense dates to next billing cycle ONLY for credit card purchases past `cutoffDay`, clamp invalid dates (Feb 30/31), preserve cash/debit dates. | M2 | Survey (FIN-04) |
| F09 | AI Scan & Ingestion Duplicate Detection | Deterministic composite hash/key (`txDate_type_amount_target_desc`) using actual transaction date instead of `new Date()`. | M2 | Survey (FIN-05) |
| F10 | Obligations Checklist 1-Installment Purchases | Ensure 1-installment credit card purchases appear in monthly dashboard obligations checklist. | M2 | Survey (Survey-2) |
| F11 | DebtsManager Runtime Crash Fix | Define `openPaymentModal` in `DebtsManager.jsx` and wire state to interactive payment modal. | M3 | Survey (RUN-01) |
| F12 | Cash Flow Color & Icon Semantics | Style debt payments (`card_payment`, `loan_payment`, `friend_payback`) as outflows (red, downward icon) instead of green. | M3 | Survey (UI-02) |
| F13 | UI Loading Feedback & Keyframe Spin | Define `@keyframes spin` in `index.css` and guarantee visual spinners during AI scans, syncs, and form submits. | M3 | Survey (UI-01) |
| F14 | Gemini API Resilience & Model Pruning | Prune nonexistent models from `aiParser.js` to real endpoints (`gemini-1.5-flash`), add request timeout (`AbortController`), and display clear error banners. | M3 | Survey (API-01) |
| F15 | Mobile & Desktop Responsive Layout | Add responsive CSS breakpoints (<768px, <480px), responsive navigation header/bar, and fluid transaction filters. | M3 | Survey (RSP-01) |
| F16 | Automated Test Framework Setup (Vitest) | Install Vitest, configure test script `npm test`, configure `vite.config.js`. | M4 | Survey (TST-01) |
| F17 | Financial Logic Unit & Integration Test Suite | Comprehensive tests for rates, amortizations, remaining installments, capital vs interest, duplicate detection, and dates. | M4 | Survey (R4) |
| F18 | Production Build Verification | Guarantee `npm run build` succeeds cleanly with zero type or syntax errors. | M4 | Survey (Acceptance) |

## Milestones
| # | Name | Scope | Dependencies | Status |
|---|------|-------|-------------|--------|
| M1 | Architecture, Security & Build Foundation | F01, F02, F03, F04 | none | DONE (Build isolated, secrets purged, schema synced, dead files removed) |
| M2 | Financial Business Logic & Core Math Engine | F05, F06, F07, F08, F09, F10 | M1 | PLANNED |
| M3 | UX/UI Resilience, Error Handling & Mobile Layout | F11, F12, F13, F14, F15 | M1, M2 | PLANNED |
| M4 | Automated Testing Suite & Final Build Verification | F16, F17, F18 | M1, M2, M3 | PLANNED |

## Interface Contracts

### `src/utils/financialMath.js` ↔ `App.jsx`, `DebtsManager.jsx`, `Transactions.jsx`
- `convertEAToMonthlyRate(eaPercentage: number): number`
  - Input: Annual Effective Rate (e.g. 28 for 28% EA).
  - Output: Monthly effective rate as a decimal (e.g. 0.02078).
- `calculateInstallmentDetails(amount: number, installments: number, remainingInstallments: number, eaRate: number, mode?: 'constant_capital' | 'french')`:
  - Output: `{ principal: number, interest: number, total: number, remainingPrincipal: number }`.
- `adjustTransactionAccountingDate(txDate: string, paymentMethod: string, targetName: string, cards: Array<{ name: string, cutoffDay: number, paymentDay: number }>): string`:
  - Rules:
    - If `paymentMethod !== 'card'`, return clamped `txDate` (no month shift).
    - If `paymentMethod === 'card'`, look up card: if `txDay > cutoffDay`, shift to next cycle; set day to `paymentDay` clamped to last day of target month (e.g. Feb 28/29).
- `generateTransactionSignature(tx: { date: string, type: string, amount: number, targetName?: string, description?: string }): string`:
  - Returns canonical lowercase string for duplicate prevention.
- `isDuplicateTransaction(newTx: object, existingTransactions: Array<object>): boolean`:
  - Evaluates matching signature within +/- 2 calendar days and same amount/target.

### `src/services/cosmosSync.js` ↔ `App.jsx`
- Document schema:
  ```typescript
  interface FinAIDocument {
    id: string;
    userId: string;
    balance: number;
    fixedSalary: number;
    recurringBills: Array<{ id: string, name: string, amount: number, dueDate: number, category: string, isPaid: boolean }>;
    transactions: Array<Transaction>;
    cards: Array<CreditCard>;
    vehicleLoans: Array<Loan>;
    friends: Array<FriendDebt>;
    updatedAt: string;
  }
  ```

## Code Layout
- `src/utils/financialMath.js`: Pure mathematical and financial logic.
- `src/services/cosmosSync.js`: Azure Cosmos DB cloud persistence and schema synchronization.
- `src/services/aiParser.js`: Gemini multimodal parsing, fallback model sequence, error handling.
- `src/components/DebtsManager.jsx`: Credit cards, vehicle loans, and friend debts management.
- `src/components/Transactions.jsx`: Transaction list, filters, AI scan modal, and duplicate detection.
- `src/components/Dashboard.jsx`: Financial overview, monthly obligations checklist, and expense tracking.
- `src/index.css`: Global design tokens, responsive breakpoints, animations (`@keyframes spin`).
- `tests/`: Automated Vitest test suites:
  - `tests/financialMath.test.js`: Rate conversion, amortization tables, and installment calculations.
  - `tests/dateAdjustment.test.js`: Accounting dates, card cutoffs, and calendar boundaries.
  - `tests/duplicateDetection.test.js`: Duplicate detection across manual entries and AI scans.
  - `tests/cosmosSync.test.js`: Serialization/deserialization and schema preservation.
- `vite.config.js`: Vite & Vitest configuration, PostCSS isolation.
