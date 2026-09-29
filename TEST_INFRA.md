# E2E Test Infra: FinAI

## Test Philosophy
- Opaque-box, requirement-driven derived from `ORIGINAL_REQUEST.md`.
- Systematic 4-tier methodology:
  - **Tier 1**: Feature Coverage (≥5 test cases per feature in isolation).
  - **Tier 2**: Boundary & Corner Cases (zero amounts, negative balances, leap years, month-end 28/29/30/31, 1-installment vs max-installment, rate boundaries).
  - **Tier 3**: Cross-Feature Combinations (card purchases + payment deductions + interest billing + AI duplicate detection).
  - **Tier 4**: Real-World Application Scenarios (end-of-month salary + credit card cutoffs + cashflow reconciliation + cloud sync).

## Feature Inventory
| # | Feature | Source (requirement) | Tier 1 | Tier 2 | Tier 3 |
|---|---------|---------------------|:------:|:------:|:------:|
| 1 | Compound Interest Rate Conversion | R2 § Reglas Financieras | 5 | 5 | ✓ |
| 2 | CC Installment Amortization & Billing | R2 § Cuotas y Amortización | 5 | 5 | ✓ |
| 3 | Capital vs Interest Breakdown | R2 § Desglose Capital e Intereses | 5 | 5 | ✓ |
| 4 | Phantom Balance Reconciliation | R2 § Inconsistencias de Negocio | 5 | 5 | ✓ |
| 5 | Accounting Date & Cutoff Adjustments | R2 & R4 § Ajuste Fechas Contables | 5 | 5 | ✓ |
| 6 | AI Scan Duplicate Detection | R2 & R4 § Prevención Duplicados | 5 | 5 | ✓ |
| 7 | Abonos / Payments vs Expenses Handling | R2 § Asignación Correcta Abonos | 5 | 5 | ✓ |
| 8 | Cloud Sync Schema Preservation | R1 & Acceptance Criteria | 5 | 5 | ✓ |

## Test Architecture
- Test runner: Vitest (`npm test` $\rightarrow$ `vitest run`)
- Assertions: `expect` / standard Node assertions
- Directory layout:
  - `tests/unit/financialMath.test.js`
  - `tests/unit/dateAdjustments.test.js`
  - `tests/unit/duplicateDetection.test.js`
  - `tests/integration/billingAndPayments.test.js`
  - `tests/integration/cosmosSync.test.js`
  - `tests/scenarios/monthlyCycle.test.js`

## Real-World Application Scenarios (Tier 4)
| # | Scenario | Features Exercised | Complexity |
|---|----------|--------------------|------------|
| 1 | Monthly Salary Ingestion & Deferred Card Installment Billing | F05, F06, F07, F10 | Medium |
| 2 | Bank Statement AI Scan with Duplicate Receipt Ingestion | F08, F09 | Medium |
| 3 | Leap Year Month-End Expense posted on Feb 29 | F08 | High |
| 4 | Partial Debt Amortization with Extra Abono Payment | F06, F07 | High |
| 5 | Full Multi-device Cloud Sync State Lifecycle | F02, F08 | Medium |

## Coverage Thresholds
- Tier 1: ≥40 test cases across 8 core features (≥5 each)
- Tier 2: ≥40 boundary and extreme input cases
- Tier 3: ≥10 cross-feature interaction suites
- Tier 4: ≥5 realistic end-to-end user scenarios
- Total Target: ≥95 test cases passing with exit code 0.
