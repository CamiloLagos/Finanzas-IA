import { useMemo, useState } from 'react';
import { TrendingDown, CalendarClock, AlertTriangle, CreditCard, Wallet, Pencil, X, CheckCircle2, Settings2, Lightbulb } from 'lucide-react';
import { buildForecast } from '../utils/forecast';

const formatMoney = (val) => new Intl.NumberFormat('es-CO', {
  style: 'currency', currency: 'COP', maximumFractionDigits: 0
}).format(Number(val) || 0);

const formatDate = (iso) => {
  if (!iso) return '—';
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('es-CO', { day: 'numeric', month: 'short' });
};

const formatMonth = (key) => {
  const [y, m] = key.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('es-CO', { month: 'long', year: 'numeric' });
};

const STATUS = {
  vencido: { label: 'Vencido', className: 'badge-expense' },
  pendiente: { label: 'Pendiente', className: 'badge-payment' },
  minimo_pagado: { label: 'Mínimo pagado', className: 'badge-transfer' },
  pagado: { label: 'Pagado', className: 'badge-income' }
};

const LEVEL_COLOR = { alta: 'var(--color-red)', media: 'var(--color-orange)', baja: 'var(--color-green)' };

const muted = { fontSize: '12px', color: 'var(--text-muted)' };

function StatementForm({ title, initial, withPaymentDay, onSave, onClose }) {
  const [form, setForm] = useState({
    cutoffDate: initial.lastStatement?.cutoffDate || '',
    dueDate: initial.lastStatement?.dueDate || '',
    totalDue: initial.lastStatement?.totalDue ?? '',
    minDue: initial.lastStatement?.minDue ?? '',
    paymentDay: initial.paymentDay ?? ''
  });
  const set = (k) => (e) => setForm(f => ({ ...f, [k]: e.target.value }));
  const submit = (e) => {
    e.preventDefault();
    const totalDue = Number(form.totalDue) || 0;
    const patch = {
      lastStatement: form.dueDate ? {
        cutoffDate: form.cutoffDate || form.dueDate,
        dueDate: form.dueDate,
        totalDue,
        minDue: Number(form.minDue) || totalDue
      } : null
    };
    if (withPaymentDay && form.paymentDay) patch.paymentDay = parseInt(form.paymentDay, 10);
    onSave(patch);
  };
  return (
    <form className="glass-card" onSubmit={submit} style={{ marginBottom: '16px' }}>
      <div className="flex-between" style={{ marginBottom: '12px' }}>
        <h3>{title}</h3>
        <X size={18} style={{ cursor: 'pointer' }} onClick={onClose} />
      </div>
      <p style={{ ...muted, marginBottom: '12px' }}>
        Copia los datos del último extracto o cuenta de cobro. Los pagos que registres después de la fecha de corte se descuentan solos.
      </p>
      <div className="form-row">
        <div className="form-group">
          <label>Fecha de corte</label>
          <input type="date" className="form-control" value={form.cutoffDate} onChange={set('cutoffDate')} />
        </div>
        <div className="form-group">
          <label>Fecha límite de pago</label>
          <input type="date" className="form-control" value={form.dueDate} onChange={set('dueDate')} />
        </div>
      </div>
      <div className="form-row">
        <div className="form-group">
          <label>Pago total</label>
          <input type="number" className="form-control" value={form.totalDue} onChange={set('totalDue')} />
        </div>
        <div className="form-group">
          <label>Pago mínimo</label>
          <input type="number" className="form-control" value={form.minDue} onChange={set('minDue')} />
        </div>
      </div>
      {withPaymentDay && (
        <div className="form-group">
          <label>Día de pago de la cuota</label>
          <input type="number" min="1" max="31" className="form-control" value={form.paymentDay} onChange={set('paymentDay')} />
        </div>
      )}
      <button type="submit" className="btn btn-primary" style={{ width: '100%' }}>
        <CheckCircle2 size={16} /> Guardar
      </button>
    </form>
  );
}

export default function Forecast({ financialState, onPatchCard, onPatchLoan, onPatchBill, onSaveForecastSettings }) {
  const [editing, setEditing] = useState(null); // { kind: 'card'|'loan', item }
  const [showSettings, setShowSettings] = useState(false);
  const [payDaysText, setPayDaysText] = useState((financialState.forecastSettings?.payDays || [15, 30]).join(', '));

  const forecast = useMemo(() => buildForecast(financialState), [financialState]);
  const cards = financialState.cards || [];
  const salary = Number(financialState.fixedSalary) || 0;

  const savePayDays = () => {
    const days = payDaysText.split(/[,\s]+/).map(d => parseInt(d, 10)).filter(d => d >= 1 && d <= 31);
    if (days.length) onSaveForecastSettings({ ...(financialState.forecastSettings || {}), payDays: days });
  };

  return (
    <div className="fade-in">
      <div className="flex-between" style={{ marginBottom: '16px', flexWrap: 'wrap', gap: '8px' }}>
        <div>
          <h2>Pronóstico de pagos</h2>
          <p style={muted}>Del {formatDate(forecast.today)} al {formatDate(forecast.horizonEnd)} · nómina {forecast.payDays.join(' y ')} de cada mes ({formatMoney(salary / forecast.payDays.length)} por pago)</p>
        </div>
        <button className="btn" onClick={() => setShowSettings(s => !s)}>
          <Settings2 size={16} /> Ajustes
        </button>
      </div>

      {showSettings && (
        <div className="glass-card" style={{ marginBottom: '16px' }}>
          <h3 style={{ marginBottom: '12px' }}>Ajustes del pronóstico</h3>
          <div className="form-row">
            <div className="form-group">
              <label>Días de pago de nómina</label>
              <input type="text" className="form-control" value={payDaysText} onChange={e => setPayDaysText(e.target.value)} onBlur={savePayDays} placeholder="15, 30" />
              <div style={{ ...muted, marginTop: '4px' }}>El salario de Configuración ({formatMoney(salary)}) se reparte entre estos días.</div>
            </div>
          </div>
          <h4 style={{ margin: '12px 0 8px' }}>Servicios fijos</h4>
          {(financialState.recurringBills || []).map(bill => (
            <div key={bill.id} className="form-row" style={{ alignItems: 'end' }}>
              <div className="form-group" style={{ flex: 2 }}>
                <label>{bill.name} · {formatMoney(bill.amount)}</label>
                <select className="form-control" value={bill.cardName || ''} onChange={e => onPatchBill(bill.id, { cardName: e.target.value || undefined })}>
                  <option value="">Se paga de la cuenta</option>
                  {cards.map(c => <option key={c.name} value={c.name}>Se carga a {c.name}</option>)}
                </select>
              </div>
              <div className="form-group" style={{ flex: 1 }}>
                <label>Día</label>
                <input type="number" min="1" max="31" className="form-control" value={bill.day || ''} placeholder="10"
                  onChange={e => onPatchBill(bill.id, { day: e.target.value ? parseInt(e.target.value, 10) : undefined })} />
              </div>
            </div>
          ))}
        </div>
      )}

      {editing && (
        <StatementForm
          key={`${editing.kind}-${editing.item.name}`}
          title={editing.kind === 'card' ? `Extracto de ${editing.item.name}` : `Cuenta de cobro de ${editing.item.name}`}
          initial={editing.item}
          withPaymentDay={editing.kind === 'loan'}
          onClose={() => setEditing(null)}
          onSave={(patch) => {
            (editing.kind === 'card' ? onPatchCard : onPatchLoan)(editing.item.name, patch);
            setEditing(null);
          }}
        />
      )}

      <div className="summary-grid" style={{ marginBottom: '16px' }}>
        <div className="glass-card stat-card">
          <div className="stat-header"><span className="stat-title">Vencido hoy</span><div className="stat-icon icon-orange"><AlertTriangle size={18} /></div></div>
          <div className="stat-value" style={{ color: forecast.overdueTotal > 0 ? 'var(--color-red)' : undefined }}>{formatMoney(forecast.overdueTotal)}</div>
          <div className="stat-footer">{forecast.overdue.length} pago(s) atrasado(s)</div>
        </div>
        <div className="glass-card stat-card">
          <div className="stat-header"><span className="stat-title">Punto más bajo</span><div className="stat-icon icon-teal"><TrendingDown size={18} /></div></div>
          <div className="stat-value" style={{ color: forecast.lowest.amount < 0 ? 'var(--color-red)' : 'var(--color-green)' }}>{formatMoney(forecast.lowest.amount)}</div>
          <div className="stat-footer">el {formatDate(forecast.lowest.date)} si pagas todo a tiempo</div>
        </div>
        <div className="glass-card stat-card">
          <div className="stat-header"><span className="stat-title">Puedes gastar con tarjetas</span><div className="stat-icon icon-teal"><CreditCard size={18} /></div></div>
          <div className="stat-value">{formatMoney(forecast.spendingCapacity)}</div>
          <div className="stat-footer">este ciclo, sin quedar en rojo al pagar</div>
        </div>
      </div>

      {forecast.recommendations.length > 0 && (
        <div className="glass-card" style={{ marginBottom: '16px' }}>
          <h3 style={{ marginBottom: '12px', display: 'flex', alignItems: 'center', gap: '8px' }}><Lightbulb size={18} /> Qué hacer con la plata</h3>
          {forecast.recommendations.map((r, i) => (
            <div key={i} style={{ borderLeft: `3px solid ${LEVEL_COLOR[r.level]}`, paddingLeft: '10px', marginBottom: '10px', fontSize: '14px' }}>{r.text}</div>
          ))}
        </div>
      )}

      <div className="glass-card" style={{ marginBottom: '16px' }}>
        <h3 style={{ marginBottom: '4px', display: 'flex', alignItems: 'center', gap: '8px' }}><Wallet size={18} /> Plan por quincena</h3>
        <p style={{ ...muted, marginBottom: '12px' }}>Primero lo vencido (crédito, SOAT, tarjetas en mora), luego lo que vence antes de la siguiente nómina. Lo que no alcanza pasa a la siguiente.</p>
        {forecast.plan.map(w => (
          <div key={w.date} style={{ borderTop: '1px solid var(--border-color, rgba(255,255,255,0.08))', padding: '10px 0' }}>
            <div className="flex-between">
              <strong>{w.income > 0 ? `${formatDate(w.date)} · entra ${formatMoney(w.income)}` : w.label}</strong>
              <span style={muted}>queda {formatMoney(w.leftover)}</span>
            </div>
            {w.payments.length === 0 && <div style={muted}>Sin plata para pagos en este punto.</div>}
            {w.payments.map((p, i) => (
              <div key={i} className="flex-between" style={{ fontSize: '14px', marginTop: '4px' }}>
                <span>{p.overdue && <span className="badge badge-expense" style={{ marginRight: '6px' }}>Vencido</span>}{p.label}{p.partial ? ' (abono parcial)' : ''}</span>
                <span>{formatMoney(p.amount)}</span>
              </div>
            ))}
            {w.unpaid.length > 0 && (
              <div style={{ ...muted, marginTop: '6px', color: 'var(--color-orange)' }}>
                Queda pendiente: {w.unpaid.map(u => `${u.label} ${formatMoney(u.amount)}`).join(' · ')}
              </div>
            )}
          </div>
        ))}
      </div>

      <div className="glass-card" style={{ marginBottom: '16px' }}>
        <h3 style={{ marginBottom: '12px', display: 'flex', alignItems: 'center', gap: '8px' }}><CreditCard size={18} /> Tarjetas: lo que llega en el próximo extracto</h3>
        {forecast.cards.length === 0 && <p style={muted}>No hay tarjetas registradas.</p>}
        {forecast.cards.map(c => {
          const source = cards.find(x => x.name === c.name) || { name: c.name };
          const capacity = forecast.cardCapacity.find(x => x.name === c.name)?.capacity || 0;
          return (
            <div key={c.name} style={{ borderTop: '1px solid var(--border-color, rgba(255,255,255,0.08))', padding: '10px 0' }}>
              <div className="flex-between">
                <strong>{c.name}{c.last4 ? ` *${c.last4}` : ''}</strong>
                <button className="btn" style={{ padding: '4px 10px', fontSize: '12px' }} onClick={() => setEditing({ kind: 'card', item: source })}>
                  <Pencil size={12} /> Extracto
                </button>
              </div>
              <div style={muted}>Deuda {formatMoney(c.balance)} · disponible {formatMoney(c.available)} · puedes usar {formatMoney(capacity)} sin descuadrarte</div>
              {c.pending ? (
                <div className="flex-between" style={{ fontSize: '14px', marginTop: '6px' }}>
                  <span><span className={`badge ${STATUS[c.pending.status]?.className}`} style={{ marginRight: '6px' }}>{STATUS[c.pending.status]?.label}</span>Extracto del corte {formatDate(c.pending.cutoffDate)}, paga antes del {formatDate(c.pending.dueDate)}</span>
                  <span>mín. {formatMoney(c.pending.pendingMin)} · total {formatMoney(c.pending.pendingTotal)}</span>
                </div>
              ) : (
                <div style={{ ...muted, marginTop: '6px' }}>Sin extracto cargado: agrega el último para saber cuánto debes pagar.</div>
              )}
              {c.cycles.filter(cy => !c.pending || cy.cutoffDate !== c.pending.cutoffDate).map(cy => (
                <div key={cy.cutoffDate} className="flex-between" style={{ fontSize: '14px', marginTop: '4px' }}>
                  <span>Corte {formatDate(cy.cutoffDate)} → paga el {formatDate(cy.dueDate)}{cy.open ? '' : ' (ya cerró)'}</span>
                  <span title={`Compras a 1 cuota ${formatMoney(cy.singlePurchases)} + cuotas de diferidos ${formatMoney(cy.deferredInstallments)}`}>
                    ≈ {formatMoney(cy.estimatedMin)}
                  </span>
                </div>
              ))}
            </div>
          );
        })}
      </div>

      {forecast.loans.length > 0 && (
        <div className="glass-card" style={{ marginBottom: '16px' }}>
          <h3 style={{ marginBottom: '12px' }}>Créditos</h3>
          {forecast.loans.map(l => {
            const source = (financialState.vehicleLoans || []).find(x => x.name === l.name) || { name: l.name };
            return (
              <div key={l.name} style={{ padding: '6px 0' }}>
                <div className="flex-between">
                  <strong>{l.name}</strong>
                  <button className="btn" style={{ padding: '4px 10px', fontSize: '12px' }} onClick={() => setEditing({ kind: 'loan', item: source })}>
                    <Pencil size={12} /> Cuenta de cobro
                  </button>
                </div>
                {l.pending && (
                  <div className="flex-between" style={{ fontSize: '14px', marginTop: '4px' }}>
                    <span><span className={`badge ${STATUS[l.pending.status]?.className}`} style={{ marginRight: '6px' }}>{STATUS[l.pending.status]?.label}</span>Cuenta de cobro, vence {formatDate(l.pending.dueDate)}</span>
                    <span>{formatMoney(l.pending.pendingMin)}</span>
                  </div>
                )}
                {l.upcoming.map(u => (
                  <div key={u.dueDate} className="flex-between" style={{ fontSize: '14px', marginTop: '4px' }}>
                    <span>Cuota del {formatDate(u.dueDate)}</span><span>{formatMoney(u.amount)}</span>
                  </div>
                ))}
              </div>
            );
          })}
        </div>
      )}

      <div className="glass-card" style={{ marginBottom: '16px' }}>
        <h3 style={{ marginBottom: '12px' }}>Mes a mes</h3>
        {forecast.months.map(m => (
          <div key={m.month} className="flex-between" style={{ fontSize: '14px', padding: '4px 0' }}>
            <span style={{ textTransform: 'capitalize' }}>{formatMonth(m.month)}</span>
            <span>entra {formatMoney(m.income)} · sale {formatMoney(m.outflow)} · <strong style={{ color: m.net >= 0 ? 'var(--color-green)' : 'var(--color-red)' }}>{m.net >= 0 ? 'sobran' : 'faltan'} {formatMoney(Math.abs(m.net))}</strong></span>
          </div>
        ))}
      </div>

      <div className="glass-card">
        <h3 style={{ marginBottom: '12px', display: 'flex', alignItems: 'center', gap: '8px' }}><CalendarClock size={18} /> Calendario</h3>
        <div className="table-container">
          <table>
            <thead><tr><th>Fecha</th><th>Concepto</th><th style={{ textAlign: 'right' }}>Monto</th><th style={{ textAlign: 'right' }}>Saldo después</th></tr></thead>
            <tbody>
              {forecast.timeline.map((t, i) => (
                <tr key={i}>
                  <td>{t.overdue ? <span className="badge badge-expense">Vencido</span> : formatDate(t.date)}</td>
                  <td>{t.label}{t.estimated ? <span style={muted}> (estimado)</span> : ''}</td>
                  <td style={{ textAlign: 'right', color: t.kind === 'income' ? 'var(--color-green)' : undefined }}>{t.kind === 'income' ? '+' : '−'}{formatMoney(t.amount)}</td>
                  <td style={{ textAlign: 'right', color: t.balanceAfter < 0 ? 'var(--color-red)' : undefined }}>{formatMoney(t.balanceAfter)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
