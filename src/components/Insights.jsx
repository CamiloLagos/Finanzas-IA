import { useMemo, useState } from 'react';
import {
  Target,
  Flame,
  Repeat,
  Landmark,
  Plus,
  Trash2,
  AlertTriangle,
  CheckCircle2,
  TrendingDown,
  Coffee
} from 'lucide-react';
import {
  EXPENSE_CATEGORIES,
  INVESTMENT_TYPES,
  simulateDebtPayoff,
  evaluateCategoryBudgets,
  detectSubscriptionsAndAntExpenses,
  calculateRealNetWorth
} from '../utils/insights';
import { getLocalDateISO } from '../utils/financialMath';

const SUB_TABS = [
  { id: 'budgets', label: 'Presupuestos', icon: Target },
  { id: 'simulator', label: 'Simulador deudas', icon: Flame },
  { id: 'subscriptions', label: 'Suscripciones y hormiga', icon: Repeat },
  { id: 'investments', label: 'Patrimonio e inversiones', icon: Landmark }
];

const QUICK_EXTRA_AMOUNTS = [300000, 500000, 1000000, 2000000];

const formatMoney = (val) =>
  new Intl.NumberFormat('es-CO', {
    style: 'currency',
    currency: 'COP',
    maximumFractionDigits: 0
  }).format(Math.round(Number(val) || 0));

export default function Insights({
  financialState,
  categoryBudgets = {},
  onSaveCategoryBudgets,
  investments = [],
  onSaveInvestments
}) {
  const [subTab, setSubTab] = useState('budgets');
  const currentMonth = getLocalDateISO().slice(0, 7);

  // --- Presupuestos ---
  const [draftBudgets, setDraftBudgets] = useState(() => ({ ...categoryBudgets }));
  const [budgetSavedNote, setBudgetSavedNote] = useState(false);

  const budgetSummary = useMemo(
    () => evaluateCategoryBudgets(financialState.transactions || [], categoryBudgets, currentMonth),
    [financialState.transactions, categoryBudgets, currentMonth]
  );

  const handleSaveBudgets = (e) => {
    e.preventDefault();
    const cleaned = {};
    for (const cat of EXPENSE_CATEGORIES) {
      const val = Math.round(Number(draftBudgets[cat]) || 0);
      if (val > 0) cleaned[cat] = val;
    }
    onSaveCategoryBudgets(cleaned);
    setBudgetSavedNote(true);
    setTimeout(() => setBudgetSavedNote(false), 2500);
  };

  // --- Simulador Deudas ---
  const [extraAmount, setExtraAmount] = useState('1000000');
  const [simMode, setSimMode] = useState('one_time'); // 'one_time' | 'monthly'

  const simResult = useMemo(
    () =>
      simulateDebtPayoff({
        cards: financialState.cards || [],
        vehicleLoans: financialState.vehicleLoans || [],
        extraPayment: Number(extraAmount) || 0,
        mode: simMode
      }),
    [financialState.cards, financialState.vehicleLoans, extraAmount, simMode]
  );

  // --- Suscripciones y Hormiga ---
  const [antThreshold, setAntThreshold] = useState(50000);
  const subAndAnt = useMemo(
    () =>
      detectSubscriptionsAndAntExpenses(financialState.transactions || [], {
        yearMonth: currentMonth,
        antThreshold: Number(antThreshold) || 50000
      }),
    [financialState.transactions, currentMonth, antThreshold]
  );

  // --- Patrimonio e Inversiones ---
  const [invName, setInvName] = useState('');
  const [invInstitution, setInvInstitution] = useState('');
  const [invType, setInvType] = useState('cesantias');
  const [invBalance, setInvBalance] = useState('');

  const netWorth = useMemo(
    () => calculateRealNetWorth({ ...financialState, investments }),
    [financialState, investments]
  );

  const handleAddInvestment = (e) => {
    e.preventDefault();
    const amount = Math.round(Number(invBalance) || 0);
    if (!invName.trim() || amount < 0) return;
    const next = [
      ...investments,
      {
        id: `inv-${Date.now()}`,
        name: invName.trim(),
        institution: invInstitution.trim(),
        type: invType,
        balance: amount,
        updatedAt: getLocalDateISO()
      }
    ];
    onSaveInvestments(next);
    setInvName('');
    setInvInstitution('');
    setInvBalance('');
  };

  const handleUpdateInvestmentBalance = (id, newBalance) => {
    const parsed = Math.max(0, Math.round(Number(newBalance) || 0));
    onSaveInvestments(
      investments.map(item =>
        item.id === id ? { ...item, balance: parsed, updatedAt: getLocalDateISO() } : item
      )
    );
  };

  const handleRemoveInvestment = (id) => {
    onSaveInvestments(investments.filter(item => item.id !== id));
  };

  return (
    <div style={{ animation: 'slideIn 0.2s ease' }}>
      {/* Barra segmentada de herramientas */}
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          gap: '8px',
          marginBottom: '22px',
          padding: '6px',
          background: 'var(--bg-secondary)',
          border: '1px solid var(--card-border)',
          borderRadius: '10px',
          width: 'fit-content',
          maxWidth: '100%'
        }}
        role="tablist"
        aria-label="Herramientas de análisis"
      >
        {SUB_TABS.map(({ id, label, icon: Icon }) => {
          const active = subTab === id;
          return (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setSubTab(id)}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '7px',
                padding: '8px 14px',
                borderRadius: '7px',
                border: active ? '1px solid rgba(212, 168, 83, 0.35)' : '1px solid transparent',
                background: active ? 'rgba(212, 168, 83, 0.12)' : 'transparent',
                color: active ? 'var(--color-teal)' : 'var(--text-muted)',
                fontSize: '13.5px',
                fontWeight: active ? 600 : 500,
                cursor: 'pointer'
              }}
            >
              <Icon size={15} />
              {label}
            </button>
          );
        })}
      </div>

      {/* 1. PRESUPUESTOS POR CATEGORÍA */}
      {subTab === 'budgets' && (
        <div className="dashboard-grid">
          <div className="glass-card">
            <div className="panel-header">
              <div>
                <h3 style={{ fontSize: '17px' }}>Avance del mes ({currentMonth})</h3>
                <p style={{ marginTop: '3px', fontSize: '13px' }}>
                  Las alertas a Telegram se envían automáticamente cuando un gasto cruza el 80% o 100%.
                </p>
              </div>
              {budgetSummary.totalLimit > 0 && (
                <div style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                  <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>Total presupuestado</div>
                  <div style={{ fontSize: '18px', fontWeight: 700, color: 'var(--text-main)' }}>
                    {formatMoney(budgetSummary.totalSpentInBudgeted)}{' '}
                    <span style={{ fontSize: '13px', fontWeight: 400, color: 'var(--text-muted)' }}>
                      / {formatMoney(budgetSummary.totalLimit)}
                    </span>
                  </div>
                </div>
              )}
            </div>

            {budgetSummary.rows.length === 0 ? (
              <div style={{ padding: '40px 16px', textAlign: 'center', color: 'var(--text-muted)' }}>
                Aún no has definido topes mensuales. Configura al menos una categoría a la derecha para activar el seguimiento y las alertas.
              </div>
            ) : (
              <div style={{ display: 'grid', gap: '14px' }}>
                {budgetSummary.rows.map(row => {
                  const barColor =
                    row.status === 'exceeded'
                      ? 'var(--color-red)'
                      : row.status === 'warning'
                      ? 'var(--color-orange)'
                      : 'var(--color-green)';
                  return (
                    <div
                      key={row.category}
                      style={{
                        padding: '14px 16px',
                        borderRadius: '10px',
                        background: 'var(--bg-primary)',
                        border: '1px solid var(--card-border)'
                      }}
                    >
                      <div className="flex-between" style={{ gap: '12px', marginBottom: '6px' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                          <strong style={{ fontSize: '14px' }}>{row.category}</strong>
                          {row.status === 'exceeded' && (
                            <span className="badge badge-expense">Superado ({row.percent}%)</span>
                          )}
                          {row.status === 'warning' && (
                            <span className="badge badge-payment">Cerca del tope ({row.percent}%)</span>
                          )}
                        </div>
                        <div style={{ fontSize: '13.5px', fontVariantNumeric: 'tabular-nums' }}>
                          <strong>{formatMoney(row.spent)}</strong>{' '}
                          <span style={{ color: 'var(--text-muted)' }}>/ {formatMoney(row.limit)}</span>
                        </div>
                      </div>
                      <div className="progress-bar-container">
                        <div
                          className="progress-bar-fill"
                          style={{
                            width: `${Math.min(100, row.percent)}%`,
                            background: barColor
                          }}
                        />
                      </div>
                      <div style={{ marginTop: '6px', fontSize: '12px', color: 'var(--text-muted)', fontVariantNumeric: 'tabular-nums' }}>
                        {row.remaining >= 0
                          ? `Te quedan ${formatMoney(row.remaining)} disponibles este mes.`
                          : `Excedido por ${formatMoney(Math.abs(row.remaining))}.`}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <form className="glass-card" onSubmit={handleSaveBudgets} style={{ height: 'fit-content' }}>
            <h3 style={{ fontSize: '16px', marginBottom: '6px' }}>Topes mensuales</h3>
            <p style={{ fontSize: '12.5px', marginBottom: '16px' }}>
              Deja en blanco o en 0 las categorías que no quieras controlar.
            </p>
            <div style={{ display: 'grid', gap: '10px' }}>
              {EXPENSE_CATEGORIES.map(cat => (
                <div key={cat} className="flex-between" style={{ gap: '10px' }}>
                  <label htmlFor={`budget-${cat}`} style={{ fontSize: '13px', color: 'var(--text-main)', minWidth: '120px' }}>
                    {cat}
                  </label>
                  <input
                    id={`budget-${cat}`}
                    type="number"
                    min="0"
                    step="10000"
                    className="form-control"
                    placeholder="Sin tope"
                    value={draftBudgets[cat] ?? ''}
                    onChange={(e) => setDraftBudgets(prev => ({ ...prev, [cat]: e.target.value }))}
                    style={{ maxWidth: '160px', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}
                  />
                </div>
              ))}
            </div>
            <button type="submit" className="btn btn-primary" style={{ width: '100%', marginTop: '18px' }}>
              {budgetSavedNote ? (
                <>
                  <CheckCircle2 size={15} /> Topes guardados
                </>
              ) : (
                'Guardar topes mensuales'
              )}
            </button>
          </form>
        </div>
      )}

      {/* 2. SIMULADOR DE ABONOS EXTRA (AVALANCHA VS BOLA DE NIEVE) */}
      {subTab === 'simulator' && (
        <div style={{ display: 'grid', gap: '20px' }}>
          <div className="glass-card">
            <div className="flex-between" style={{ flexWrap: 'wrap', gap: '16px' }}>
              <div>
                <h3 style={{ fontSize: '17px' }}>Simulador de abono extra a deudas</h3>
                <p style={{ marginTop: '4px', fontSize: '13px' }}>
                  Compara <strong>Avalancha</strong> (tasa más alta primero, máximo ahorro) contra <strong>Bola de Nieve</strong> (saldo más bajo primero, libera flujo rápido).
                </p>
              </div>
              <div style={{ display: 'flex', gap: '6px' }}>
                <button
                  type="button"
                  className={`btn ${simMode === 'one_time' ? 'btn-primary' : ''}`}
                  onClick={() => setSimMode('one_time')}
                >
                  Abono único hoy
                </button>
                <button
                  type="button"
                  className={`btn ${simMode === 'monthly' ? 'btn-primary' : ''}`}
                  onClick={() => setSimMode('monthly')}
                >
                  Extra cada mes
                </button>
              </div>
            </div>

            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '12px', marginTop: '18px' }}>
              <div style={{ minWidth: '220px' }}>
                <label htmlFor="extra-amount" style={{ display: 'block', fontSize: '12.5px', color: 'var(--text-muted)', marginBottom: '5px' }}>
                  Monto extra disponible (COP)
                </label>
                <input
                  id="extra-amount"
                  type="number"
                  min="0"
                  step="50000"
                  className="form-control"
                  value={extraAmount}
                  onChange={(e) => setExtraAmount(e.target.value)}
                  style={{ fontVariantNumeric: 'tabular-nums', fontWeight: 600 }}
                />
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginTop: '18px' }}>
                {QUICK_EXTRA_AMOUNTS.map(amt => (
                  <button
                    key={amt}
                    type="button"
                    className="btn"
                    style={{ padding: '7px 11px', fontSize: '12.5px', fontVariantNumeric: 'tabular-nums' }}
                    onClick={() => setExtraAmount(String(amt))}
                  >
                    {formatMoney(amt)}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {!simResult.hasDebts ? (
            <div className="glass-card" style={{ textAlign: 'center', padding: '42px 20px', color: 'var(--text-muted)' }}>
              No tienes tarjetas ni créditos con saldo pendiente. ¡Estás libre de deudas!
            </div>
          ) : (
            <>
              {simResult.bestAction && (
                <div
                  className="glass-card"
                  style={{
                    borderLeft: '3px solid var(--color-teal)',
                    display: 'flex',
                    flexWrap: 'wrap',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: '12px'
                  }}
                >
                  <div>
                    <div style={{ fontSize: '12.5px', color: 'var(--color-teal)', fontWeight: 600 }}>
                      Recomendación principal ({simResult.recommended === 'avalanche' ? 'Avalancha' : 'Bola de Nieve'})
                    </div>
                    <div style={{ fontSize: '15px', marginTop: '4px', color: 'var(--text-main)' }}>
                      Abona <strong>{formatMoney(simResult.bestAction.amount)}</strong> a{' '}
                      <strong>{simResult.bestAction.label}</strong>
                    </div>
                  </div>
                  <div style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                    <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>Intereses ahorrados</div>
                    <div style={{ fontSize: '20px', fontWeight: 700, color: 'var(--color-green)' }}>
                      {formatMoney(simResult[simResult.recommended].interestSaved)}
                    </div>
                  </div>
                </div>
              )}

              <div className="summary-grid">
                <div className="glass-card stat-card">
                  <span className="stat-title">Sin abono extra (base)</span>
                  <div className="stat-value" style={{ marginTop: '8px' }}>
                    {simResult.baseline.months} meses
                  </div>
                  <div className="stat-footer">
                    Intereses estimados: {formatMoney(simResult.baseline.totalInterest)}
                  </div>
                </div>

                <div className="glass-card stat-card" style={{ borderColor: simResult.recommended === 'avalanche' ? 'rgba(212, 168, 83, 0.4)' : undefined }}>
                  <div className="flex-between">
                    <span className="stat-title">Estrategia Avalancha</span>
                    {simResult.recommended === 'avalanche' && <span className="badge badge-income">Mejor ahorro</span>}
                  </div>
                  <div className="stat-value" style={{ marginTop: '8px', color: 'var(--color-green)' }}>
                    {simResult.avalanche.months} meses
                  </div>
                  <div className="stat-footer" style={{ fontVariantNumeric: 'tabular-nums' }}>
                    Ahorras {formatMoney(simResult.avalanche.interestSaved)} en intereses ({simResult.avalanche.monthsSaved} meses menos)
                  </div>
                </div>

                <div className="glass-card stat-card" style={{ borderColor: simResult.recommended === 'snowball' ? 'rgba(212, 168, 83, 0.4)' : undefined }}>
                  <div className="flex-between">
                    <span className="stat-title">Estrategia Bola de Nieve</span>
                    {simResult.recommended === 'snowball' && <span className="badge badge-income">Recomendada</span>}
                  </div>
                  <div className="stat-value" style={{ marginTop: '8px', color: 'var(--color-teal)' }}>
                    {simResult.snowball.months} meses
                  </div>
                  <div className="stat-footer" style={{ fontVariantNumeric: 'tabular-nums' }}>
                    Ahorras {formatMoney(simResult.snowball.interestSaved)} en intereses ({simResult.snowball.monthsSaved} meses menos)
                  </div>
                </div>
              </div>

              <div className="glass-card">
                <h4 style={{ fontSize: '15px', marginBottom: '12px' }}>Orden sugerido de pago (Avalancha)</h4>
                <div className="table-container" style={{ marginTop: 0 }}>
                  <table>
                    <thead>
                      <tr>
                        <th>Prioridad</th>
                        <th>Deuda</th>
                        <th>Tasa</th>
                        <th>Saldo restante</th>
                      </tr>
                    </thead>
                    <tbody>
                      {simResult.avalanche.order.map((item, idx) => (
                        <tr key={item.id}>
                          <td style={{ color: 'var(--color-teal)', fontWeight: 600 }}>#{idx + 1}</td>
                          <td>{item.label}</td>
                          <td style={{ color: 'var(--text-muted)' }}>{item.annualRateLabel}</td>
                          <td style={{ fontWeight: 600 }}>{formatMoney(item.balance)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* 3. SUSCRIPCIONES Y GASTOS HORMIGA */}
      {subTab === 'subscriptions' && (
        <div className="dashboard-grid">
          <div className="glass-card">
            <div className="panel-header">
              <div>
                <h3 style={{ fontSize: '17px' }}>Suscripciones y cobros recurrentes</h3>
                <p style={{ marginTop: '3px', fontSize: '13px' }}>
                  Detectados automáticamente en tu historial de movimientos.
                </p>
              </div>
              <div style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>Costo anual estimado</div>
                <div style={{ fontSize: '19px', fontWeight: 700, color: 'var(--color-orange)' }}>
                  {formatMoney(subAndAnt.totalAnnualSubscriptions)}
                </div>
              </div>
            </div>

            {subAndAnt.subscriptions.length === 0 ? (
              <div style={{ padding: '36px 12px', textAlign: 'center', color: 'var(--text-muted)' }}>
                Aún no se detectan cobros repetidos en varios meses. Conforme entren más movimientos del correo, aparecerán aquí automáticamente.
              </div>
            ) : (
              <div className="table-container" style={{ marginTop: 0 }}>
                <table>
                  <thead>
                    <tr>
                      <th>Servicio</th>
                      <th>Promedio mensual</th>
                      <th>Costo anual</th>
                      <th>Último cobro</th>
                    </tr>
                  </thead>
                  <tbody>
                    {subAndAnt.subscriptions.map((sub, i) => (
                      <tr key={i}>
                        <td>
                          <div style={{ fontWeight: 500 }}>{sub.name}</div>
                          <div style={{ fontSize: '11.5px', color: 'var(--text-muted)' }}>
                            {sub.category} · {sub.monthsDetected} {sub.monthsDetected === 1 ? 'mes' : 'meses'}
                          </div>
                        </td>
                        <td style={{ fontWeight: 600 }}>
                          {formatMoney(sub.avgAmount)}
                          {sub.priceDelta > 0 && (
                            <div style={{ fontSize: '11px', color: 'var(--color-red)' }}>
                              +{formatMoney(sub.priceDelta)} último mes
                            </div>
                          )}
                        </td>
                        <td style={{ color: 'var(--color-orange)', fontWeight: 600 }}>{formatMoney(sub.annualCost)}</td>
                        <td style={{ color: 'var(--text-muted)' }}>{sub.lastDate}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="glass-card" style={{ height: 'fit-content' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '6px' }}>
              <Coffee size={17} color="var(--color-teal)" />
              <h3 style={{ fontSize: '16px' }}>Gastos hormiga ({currentMonth})</h3>
            </div>
            <p style={{ fontSize: '12.5px', marginBottom: '14px' }}>
              Compras pequeñas que suman silenciosamente durante el mes.
            </p>

            <div className="form-group">
              <label htmlFor="ant-threshold">Considerar gasto hormiga hasta (COP)</label>
              <select
                id="ant-threshold"
                className="form-control"
                value={antThreshold}
                onChange={(e) => setAntThreshold(Number(e.target.value))}
              >
                <option value={30000}>$30.000</option>
                <option value={50000}>$50.000</option>
                <option value={80000}>$80.000</option>
                <option value={100000}>$100.000</option>
              </select>
            </div>

            <div
              style={{
                padding: '14px 16px',
                borderRadius: '10px',
                background: 'var(--bg-primary)',
                border: '1px solid var(--card-border)',
                marginBottom: '14px',
                fontVariantNumeric: 'tabular-nums'
              }}
            >
              <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>Total acumulado este mes</div>
              <div style={{ fontSize: '24px', fontWeight: 700, color: 'var(--color-red)', marginTop: '2px' }}>
                {formatMoney(subAndAnt.antExpenses.total)}
              </div>
              <div style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '4px' }}>
                {subAndAnt.antExpenses.count} compras · {subAndAnt.antExpenses.shareOfMonthPercent}% de tus gastos del mes
              </div>
            </div>

            {subAndAnt.antExpenses.topMerchants.length > 0 && (
              <div>
                <div style={{ fontSize: '12.5px', color: 'var(--text-muted)', marginBottom: '8px', fontWeight: 500 }}>
                  Donde más se van
                </div>
                <div style={{ display: 'grid', gap: '6px' }}>
                  {subAndAnt.antExpenses.topMerchants.map((m, i) => (
                    <div
                      key={i}
                      className="flex-between"
                      style={{
                        padding: '8px 10px',
                        borderRadius: '8px',
                        background: 'rgba(237, 242, 247, 0.025)',
                        fontSize: '13px',
                        fontVariantNumeric: 'tabular-nums'
                      }}
                    >
                      <span>
                        {m.name}{' '}
                        <span style={{ color: 'var(--text-muted)', fontSize: '11.5px' }}>({m.count}×)</span>
                      </span>
                      <strong>{formatMoney(m.total)}</strong>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* 4. PATRIMONIO E INVERSIONES */}
      {subTab === 'investments' && (
        <div style={{ display: 'grid', gap: '20px' }}>
          <div className="summary-grid">
            <div className="glass-card stat-card">
              <span className="stat-title">Patrimonio neto real</span>
              <div className="stat-value" style={{ marginTop: '8px', color: netWorth.realNetWorth >= 0 ? 'var(--color-green)' : 'var(--color-red)' }}>
                {formatMoney(netWorth.realNetWorth)}
              </div>
              <div className="stat-footer">Activos totales menos pasivos</div>
            </div>
            <div className="glass-card stat-card">
              <span className="stat-title">Inversiones y fondos</span>
              <div className="stat-value" style={{ marginTop: '8px', color: 'var(--color-teal)' }}>
                {formatMoney(netWorth.investmentsTotal)}
              </div>
              <div className="stat-footer">{investments.length} cuentas registradas</div>
            </div>
            <div className="glass-card stat-card">
              <span className="stat-title">Activos totales</span>
              <div className="stat-value" style={{ marginTop: '8px' }}>
                {formatMoney(netWorth.totalAssets)}
              </div>
              <div className="stat-footer">
                Liquidez + inversiones + vivienda ({formatMoney(netWorth.housingPaid)})
              </div>
            </div>
            <div className="glass-card stat-card">
              <span className="stat-title">Pasivos totales</span>
              <div className="stat-value" style={{ marginTop: '8px', color: 'var(--color-red)' }}>
                {formatMoney(netWorth.totalLiabilities)}
              </div>
              <div className="stat-footer">Tarjetas + créditos + por pagar</div>
            </div>
          </div>

          <div className="dashboard-grid">
            <div className="glass-card">
              <h3 style={{ fontSize: '17px', marginBottom: '12px' }}>Tus cuentas de ahorro e inversión</h3>
              {investments.length === 0 ? (
                <div style={{ padding: '32px 12px', textAlign: 'center', color: 'var(--text-muted)' }}>
                  Registra tus saldos de Protección, Porvenir, Skandia, Alianza Fiduciaria o CDTs para ver tu patrimonio neto real.
                </div>
              ) : (
                <div className="table-container" style={{ marginTop: 0 }}>
                  <table>
                    <thead>
                      <tr>
                        <th>Cuenta</th>
                        <th>Tipo</th>
                        <th>Saldo actual</th>
                        <th>Actualizado</th>
                        <th style={{ width: '36px' }}></th>
                      </tr>
                    </thead>
                    <tbody>
                      {investments.map(inv => {
                        const typeLabel = INVESTMENT_TYPES.find(t => t.id === inv.type)?.label || inv.type;
                        return (
                          <tr key={inv.id}>
                            <td>
                              <div style={{ fontWeight: 500 }}>{inv.name}</div>
                              {inv.institution && (
                                <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>{inv.institution}</div>
                              )}
                            </td>
                            <td>
                              <span className="badge badge-transfer">{typeLabel}</span>
                            </td>
                            <td>
                              <input
                                type="number"
                                min="0"
                                step="10000"
                                className="form-control"
                                value={inv.balance}
                                onChange={(e) => handleUpdateInvestmentBalance(inv.id, e.target.value)}
                                style={{ maxWidth: '150px', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}
                              />
                            </td>
                            <td style={{ color: 'var(--text-muted)', fontSize: '12.5px' }}>{inv.updatedAt || '—'}</td>
                            <td>
                              <Trash2
                                size={15}
                                style={{ cursor: 'pointer', color: 'var(--color-red)', opacity: 0.75 }}
                                onClick={() => handleRemoveInvestment(inv.id)}
                              />
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <form className="glass-card" onSubmit={handleAddInvestment} style={{ height: 'fit-content' }}>
              <h3 style={{ fontSize: '16px', marginBottom: '14px' }}>Agregar activo o fondo</h3>
              <div className="form-group">
                <label htmlFor="inv-name">Nombre</label>
                <input
                  id="inv-name"
                  type="text"
                  className="form-control"
                  placeholder="Ej. Cesantías Protección"
                  value={invName}
                  onChange={(e) => setInvName(e.target.value)}
                  required
                />
              </div>
              <div className="form-group">
                <label htmlFor="inv-inst">Entidad (opcional)</label>
                <input
                  id="inv-inst"
                  type="text"
                  className="form-control"
                  placeholder="Ej. Protección, Skandia, Alianza..."
                  value={invInstitution}
                  onChange={(e) => setInvInstitution(e.target.value)}
                />
              </div>
              <div className="form-group">
                <label htmlFor="inv-type">Tipo</label>
                <select
                  id="inv-type"
                  className="form-control"
                  value={invType}
                  onChange={(e) => setInvType(e.target.value)}
                >
                  {INVESTMENT_TYPES.map(t => (
                    <option key={t.id} value={t.id}>{t.label}</option>
                  ))}
                </select>
              </div>
              <div className="form-group">
                <label htmlFor="inv-balance">Saldo actual (COP)</label>
                <input
                  id="inv-balance"
                  type="number"
                  min="0"
                  step="10000"
                  className="form-control"
                  placeholder="0"
                  value={invBalance}
                  onChange={(e) => setInvBalance(e.target.value)}
                  required
                />
              </div>
              <button type="submit" className="btn btn-primary" style={{ width: '100%' }}>
                <Plus size={15} /> Agregar al patrimonio
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
