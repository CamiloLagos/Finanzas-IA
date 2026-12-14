import { useMemo, useState } from 'react';
import { Home, CalendarClock, PiggyBank, Plus, Trash2, Pencil, CheckCircle2, AlertTriangle, X } from 'lucide-react';
import {
  ANNUAL_PAYMENT_PRESETS,
  FREQUENCY_OPTIONS,
  summarizeHousingProject,
  summarizeAnnualPayments
} from '../utils/commitments';
import { getLocalDateISO } from '../utils/financialMath';

const CATEGORIES = ['Transporte', 'Servicios', 'Salud', 'Educación', 'Vivienda', 'Compras', 'Otros'];

const formatMoney = (val) => new Intl.NumberFormat('es-CO', {
  style: 'currency', currency: 'COP', maximumFractionDigits: 0
}).format(Number(val) || 0);

const formatDate = (iso) => {
  if (!iso) return '—';
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('es-CO', { day: 'numeric', month: 'short', year: 'numeric' });
};

const REASON_TEXT = {
  no_housing_project: 'Primero crea el proyecto de vivienda.',
  unknown_target: 'No se encontró el proyecto o la tarjeta seleccionada.',
  invalid_amount: 'El monto no es válido.'
};

const HOUSING_STATUS = {
  al_dia: { label: 'Al día', color: 'var(--color-green)' },
  atrasado: { label: 'La cuota no alcanza', color: 'var(--color-orange)' },
  vencido: { label: 'Plazo cumplido con saldo pendiente', color: 'var(--color-red)' },
  completado: { label: 'Cuota inicial completa', color: 'var(--color-green)' },
  sin_fecha: { label: 'Sin fecha final', color: 'var(--text-muted)' }
};

const ANNUAL_STATUS = {
  vencido: { label: 'Vencido', className: 'badge-expense' },
  proximo: { label: 'Próximo', className: 'badge-payment' },
  al_dia: { label: 'Al día', className: 'badge-income' },
  sin_fecha: { label: 'Sin fecha', className: 'badge-transfer' }
};

const EMPTY_HOUSING = {
  name: '', developer: '', propertyValue: '', downPaymentTotal: '', paidAmount: '',
  monthlyInstallment: '', paymentDay: '5', endDate: '', deliveryDate: '', subsidyAmount: '', notes: ''
};

const EMPTY_ANNUAL = { name: '', category: 'Transporte', amount: '', dueDate: '', frequencyMonths: '12', notes: '' };

function Field({ label, hint, children }) {
  return (
    <div className="form-group">
      <label>{label}</label>
      {children}
      {hint && <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '4px' }}>{hint}</div>}
    </div>
  );
}

function Metric({ label, value, color }) {
  return (
    <div>
      <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>{label}</div>
      <div style={{ fontSize: '16px', fontWeight: 700, color }}>{value}</div>
    </div>
  );
}

export default function Commitments({
  housingProjects = [],
  annualPayments = [],
  cards = [],
  balance = 0,
  transactions = [],
  onSaveHousingProject,
  onRemoveHousingProject,
  onPayHousing,
  onSaveAnnualPayment,
  onRemoveAnnualPayment,
  onPayAnnual
}) {
  const today = new Date();

  // Formularios del panel derecho: { kind: 'housing' | 'annual', data } o pagos en línea
  const [housingForm, setHousingForm] = useState(null);
  const [annualForm, setAnnualForm] = useState(null);
  const [payHousing, setPayHousing] = useState(null); // { projectName, amount, fundingSource, description, date }
  const [payAnnual, setPayAnnual] = useState(null);   // { item, amount, cardName, date }
  const [message, setMessage] = useState(null);       // { type: 'ok' | 'error', text }

  const annualSummary = useMemo(() => summarizeAnnualPayments(annualPayments, today), [annualPayments]); // eslint-disable-line react-hooks/exhaustive-deps
  const housingSummaries = useMemo(
    () => housingProjects.map(p => ({ project: p, summary: summarizeHousingProject(p, today) })),
    [housingProjects] // eslint-disable-line react-hooks/exhaustive-deps
  );

  const totalPending = housingSummaries.reduce((s, h) => s + h.summary.pending, 0);
  const totalPaid = housingSummaries.reduce((s, h) => s + h.summary.paid, 0);
  const totalDownPayment = housingSummaries.reduce((s, h) => s + h.summary.downPaymentTotal, 0);
  const monthlyHousing = housingSummaries.reduce((s, h) => s + (h.summary.pending > 0 ? h.summary.monthlyInstallment : 0), 0);
  const nextAnnual = annualSummary.items.find(i => i.daysUntilDue !== null);

  const flash = (type, text) => {
    setMessage({ type, text });
    setTimeout(() => setMessage(null), 5000);
  };

  // ---------- Vivienda ----------
  const submitHousing = (e) => {
    e.preventDefault();
    const d = housingForm;
    if (!d.name.trim() || !(Number(d.downPaymentTotal) > 0)) {
      flash('error', 'Ponle un nombre al proyecto y el valor total de la cuota inicial.');
      return;
    }
    onSaveHousingProject(d);
    setHousingForm(null);
    flash('ok', d.id ? 'Proyecto actualizado.' : 'Proyecto de vivienda creado.');
  };

  const submitHousingPayment = (e) => {
    e.preventDefault();
    const amount = Number(payHousing.amount);
    if (!(amount > 0)) return flash('error', 'Escribe el monto del abono.');
    const result = onPayHousing({ ...payHousing, amount });
    if (result && !result.ok) return flash('error', REASON_TEXT[result.reason] || `No se pudo registrar (${result.reason}).`);
    setPayHousing(null);
    flash('ok', `Abono de ${formatMoney(amount)} registrado${payHousing.fundingSource === 'external' ? ' (sin descontar de tu saldo)' : ''}.`);
  };

  // ---------- Anuales ----------
  const submitAnnual = (e) => {
    e.preventDefault();
    const d = annualForm;
    if (!d.name.trim() || !(Number(d.amount) > 0) || !d.dueDate) {
      flash('error', 'Completa nombre, valor y fecha de vencimiento.');
      return;
    }
    onSaveAnnualPayment(d);
    setAnnualForm(null);
    flash('ok', d.id ? 'Pago anual actualizado.' : `${d.name} agregado a tus pagos anuales.`);
  };

  const submitAnnualPayment = (e) => {
    e.preventDefault();
    const amount = Number(payAnnual.amount);
    if (!(amount > 0)) return flash('error', 'Escribe el valor pagado.');
    const result = onPayAnnual({ ...payAnnual, amount });
    if (result && !result.ok) return flash('error', REASON_TEXT[result.reason] || `No se pudo registrar (${result.reason}).`);
    setPayAnnual(null);
    flash('ok', `${payAnnual.item.name} pagado. Se movió el vencimiento al siguiente ciclo.`);
  };

  const housingPaymentsOf = (name) => transactions
    .filter(t => t.type === 'housing_payment' && t.targetName === name)
    .slice(0, 6);

  // ---------- Panel derecho ----------
  const renderSidePanel = () => {
    if (payHousing) {
      return (
        <form className="glass-card" onSubmit={submitHousingPayment}>
          <div className="flex-between" style={{ marginBottom: '16px' }}>
            <h3>Abono a {payHousing.projectName}</h3>
            <X size={18} style={{ cursor: 'pointer' }} onClick={() => setPayHousing(null)} />
          </div>
          <Field label="Monto (COP)">
            <input type="number" className="form-control" value={payHousing.amount}
              onChange={e => setPayHousing(p => ({ ...p, amount: e.target.value }))} required autoFocus />
          </Field>
          <Field label="¿De dónde sale el dinero?"
            hint={payHousing.fundingSource === 'external'
              ? 'Suma al avance de la cuota inicial sin descontar de tu saldo disponible.'
              : `Se descuenta de tu saldo disponible (${formatMoney(balance)}).`}>
            <select className="form-control" value={payHousing.fundingSource}
              onChange={e => setPayHousing(p => ({ ...p, fundingSource: e.target.value }))}>
              <option value="balance">Mi cuenta / efectivo</option>
              <option value="external">Cesantías, subsidio, prima u otro dinero externo</option>
            </select>
          </Field>
          <Field label="Descripción">
            <input type="text" className="form-control" value={payHousing.description}
              onChange={e => setPayHousing(p => ({ ...p, description: e.target.value }))} />
          </Field>
          <Field label="Fecha">
            <input type="date" className="form-control" value={payHousing.date}
              onChange={e => setPayHousing(p => ({ ...p, date: e.target.value }))} />
          </Field>
          <button type="submit" className="btn btn-primary" style={{ width: '100%' }}>
            <CheckCircle2 size={16} /> Registrar abono
          </button>
        </form>
      );
    }

    if (payAnnual) {
      return (
        <form className="glass-card" onSubmit={submitAnnualPayment}>
          <div className="flex-between" style={{ marginBottom: '16px' }}>
            <h3>Pagar {payAnnual.item.name}</h3>
            <X size={18} style={{ cursor: 'pointer' }} onClick={() => setPayAnnual(null)} />
          </div>
          <Field label="Valor pagado (COP)">
            <input type="number" className="form-control" value={payAnnual.amount}
              onChange={e => setPayAnnual(p => ({ ...p, amount: e.target.value }))} required autoFocus />
          </Field>
          <Field label="Medio de pago">
            <select className="form-control" value={payAnnual.cardName}
              onChange={e => setPayAnnual(p => ({ ...p, cardName: e.target.value }))}>
              <option value="">Mi cuenta / efectivo</option>
              {cards.map(c => <option key={c.name} value={c.name}>Tarjeta {c.name}</option>)}
            </select>
          </Field>
          <Field label="Fecha de pago">
            <input type="date" className="form-control" value={payAnnual.date}
              onChange={e => setPayAnnual(p => ({ ...p, date: e.target.value }))} />
          </Field>
          <button type="submit" className="btn btn-primary" style={{ width: '100%' }}>
            <CheckCircle2 size={16} /> Registrar pago
          </button>
        </form>
      );
    }

    if (housingForm) {
      const set = (k) => (e) => setHousingForm(f => ({ ...f, [k]: e.target.value }));
      return (
        <form className="glass-card" onSubmit={submitHousing}>
          <div className="flex-between" style={{ marginBottom: '16px' }}>
            <h3>{housingForm.id ? 'Editar proyecto' : 'Nuevo proyecto de vivienda'}</h3>
            <X size={18} style={{ cursor: 'pointer' }} onClick={() => setHousingForm(null)} />
          </div>
          <div className="form-row">
            <Field label="Nombre del proyecto">
              <input type="text" className="form-control" placeholder="Ej: Apto Torre 2" value={housingForm.name} onChange={set('name')} required />
            </Field>
            <Field label="Constructora">
              <input type="text" className="form-control" placeholder="Opcional" value={housingForm.developer} onChange={set('developer')} />
            </Field>
          </div>
          <div className="form-row">
            <Field label="Valor del inmueble">
              <input type="number" className="form-control" placeholder="Ej: 280000000" value={housingForm.propertyValue} onChange={set('propertyValue')} />
            </Field>
            <Field label="Cuota inicial total">
              <input type="number" className="form-control" placeholder="Ej: 84000000" value={housingForm.downPaymentTotal} onChange={set('downPaymentTotal')} required />
            </Field>
          </div>
          <div className="form-row">
            <Field label="Ya pagado hasta hoy" hint="Lo abonado antes de empezar a usar FinAI.">
              <input type="number" className="form-control" placeholder="0" value={housingForm.paidAmount} onChange={set('paidAmount')} />
            </Field>
            <Field label="Subsidio (si aplica)" hint="Mi Casa Ya, caja de compensación...">
              <input type="number" className="form-control" placeholder="0" value={housingForm.subsidyAmount} onChange={set('subsidyAmount')} />
            </Field>
          </div>
          <div className="form-row">
            <Field label="Cuota mensual">
              <input type="number" className="form-control" placeholder="Ej: 1500000" value={housingForm.monthlyInstallment} onChange={set('monthlyInstallment')} />
            </Field>
            <Field label="Día de pago">
              <input type="number" min="1" max="31" className="form-control" value={housingForm.paymentDay} onChange={set('paymentDay')} />
            </Field>
          </div>
          <div className="form-row">
            <Field label="Fin de la cuota inicial" hint="Fecha de la última cuota con la constructora.">
              <input type="date" className="form-control" value={housingForm.endDate} onChange={set('endDate')} />
            </Field>
            <Field label="Entrega estimada">
              <input type="date" className="form-control" value={housingForm.deliveryDate} onChange={set('deliveryDate')} />
            </Field>
          </div>
          <Field label="Notas">
            <input type="text" className="form-control" placeholder="Ej: crédito preaprobado con Bancolombia" value={housingForm.notes} onChange={set('notes')} />
          </Field>
          <button type="submit" className="btn btn-primary" style={{ width: '100%' }}>
            <CheckCircle2 size={16} /> {housingForm.id ? 'Guardar cambios' : 'Crear proyecto'}
          </button>
        </form>
      );
    }

    if (annualForm) {
      const set = (k) => (e) => setAnnualForm(f => ({ ...f, [k]: e.target.value }));
      return (
        <form className="glass-card" onSubmit={submitAnnual}>
          <div className="flex-between" style={{ marginBottom: '16px' }}>
            <h3>{annualForm.id ? 'Editar pago anual' : 'Nuevo pago anual'}</h3>
            <X size={18} style={{ cursor: 'pointer' }} onClick={() => setAnnualForm(null)} />
          </div>
          {!annualForm.id && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginBottom: '16px' }}>
              {ANNUAL_PAYMENT_PRESETS.map(p => (
                <button key={p.name} type="button" className="btn" style={{ padding: '4px 10px', fontSize: '12px' }}
                  onClick={() => setAnnualForm(f => ({ ...f, name: p.name, category: p.category }))}>
                  {p.name}
                </button>
              ))}
            </div>
          )}
          <Field label="Nombre" hint="Si tienes varios vehículos, sé específico: «SOAT Moto», «SOAT Carro».">
            <input type="text" className="form-control" placeholder="Ej: SOAT Carro" value={annualForm.name} onChange={set('name')} required />
          </Field>
          <div className="form-row">
            <Field label="Valor aproximado">
              <input type="number" className="form-control" placeholder="Ej: 950000" value={annualForm.amount} onChange={set('amount')} required />
            </Field>
            <Field label="Próximo vencimiento">
              <input type="date" className="form-control" value={annualForm.dueDate} onChange={set('dueDate')} required />
            </Field>
          </div>
          <div className="form-row">
            <Field label="Frecuencia">
              <select className="form-control" value={annualForm.frequencyMonths} onChange={set('frequencyMonths')}>
                {FREQUENCY_OPTIONS.map(o => <option key={o.months} value={o.months}>{o.label}</option>)}
              </select>
            </Field>
            <Field label="Categoría">
              <select className="form-control" value={annualForm.category} onChange={set('category')}>
                {CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}
              </select>
            </Field>
          </div>
          <button type="submit" className="btn btn-primary" style={{ width: '100%' }}>
            <CheckCircle2 size={16} /> {annualForm.id ? 'Guardar cambios' : 'Agregar'}
          </button>
        </form>
      );
    }

    return (
      <div className="glass-card">
        <h3 style={{ marginBottom: '12px' }}>¿Qué quieres agregar?</h3>
        <p style={{ fontSize: '13px', color: 'var(--text-muted)', marginBottom: '16px' }}>
          Registra tu proyecto de vivienda para ver cuánto te falta de la cuota inicial, y tus pagos
          anuales (SOAT, tecnomecánica, impuestos, seguros) para que no te tomen por sorpresa.
        </p>
        <button className="btn btn-primary" style={{ width: '100%', marginBottom: '10px' }}
          onClick={() => setHousingForm({ ...EMPTY_HOUSING })}>
          <Home size={16} /> {housingProjects.length ? 'Otro proyecto de vivienda' : 'Crear proyecto de vivienda'}
        </button>
        <button className="btn" style={{ width: '100%' }} onClick={() => setAnnualForm({ ...EMPTY_ANNUAL })}>
          <Plus size={16} /> Agregar pago anual
        </button>
        <p style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '16px' }}>
          💡 También puedes registrar desde Telegram: «pagué la cuota del apartamento, 1.5 millones»,
          «abono de cesantías a la cuota inicial, 6 millones» o «pagué el SOAT, 950 mil».
        </p>
      </div>
    );
  };

  return (
    <div className="fade-in">
      {/* Resumen */}
      <div className="summary-grid" style={{ marginBottom: '25px' }}>
        <div className="glass-card stat-card">
          <div className="stat-header">
            <span className="stat-title">Cuota inicial pagada</span>
            <div className="stat-icon icon-teal"><Home size={20} /></div>
          </div>
          <div className="stat-value">{formatMoney(totalPaid)}</div>
          <div className="stat-footer">
            {totalDownPayment > 0
              ? `${((totalPaid / totalDownPayment) * 100).toFixed(1)}% · faltan ${formatMoney(totalPending)}`
              : 'Sin proyecto registrado'}
          </div>
        </div>
        <div className="glass-card stat-card">
          <div className="stat-header">
            <span className="stat-title">Compromiso mensual</span>
            <div className="stat-icon icon-orange"><PiggyBank size={20} /></div>
          </div>
          <div className="stat-value">{formatMoney(monthlyHousing + annualSummary.monthlyProvision)}</div>
          <div className="stat-footer">
            Vivienda {formatMoney(monthlyHousing)} + apartar {formatMoney(annualSummary.monthlyProvision)} para anuales
          </div>
        </div>
        <div className="glass-card stat-card">
          <div className="stat-header">
            <span className="stat-title">Próximo pago anual</span>
            <div className={`stat-icon ${annualSummary.overdue.length ? 'icon-red' : 'icon-green'}`}><CalendarClock size={20} /></div>
          </div>
          <div className="stat-value" style={{ fontSize: '22px' }}>{nextAnnual ? nextAnnual.name : '—'}</div>
          <div className="stat-footer">
            {nextAnnual
              ? `${formatMoney(nextAnnual.amount)} · ${nextAnnual.daysUntilDue < 0 ? `vencido hace ${-nextAnnual.daysUntilDue} días` : `en ${nextAnnual.daysUntilDue} días`}`
              : 'Agrega SOAT, impuestos, seguros...'}
          </div>
        </div>
      </div>

      {message && (
        <div className="glass-card" style={{
          marginBottom: '20px', padding: '12px 16px',
          borderColor: message.type === 'ok' ? 'var(--color-green)' : 'var(--color-red)',
          color: message.type === 'ok' ? 'var(--color-green)' : 'var(--color-red)'
        }}>
          {message.text}
        </div>
      )}

      <div className="dashboard-grid">
        <div>
          {/* Proyecto de vivienda */}
          <h2 style={{ marginBottom: '16px' }}>🏠 Proyecto de vivienda</h2>
          {housingSummaries.length === 0 ? (
            <div className="glass-card" style={{ textAlign: 'center', padding: '40px', color: 'var(--text-muted)', marginBottom: '30px' }}>
              Aún no has registrado tu proyecto de vivienda.
              <div style={{ marginTop: '14px' }}>
                <button className="btn btn-primary" onClick={() => setHousingForm({ ...EMPTY_HOUSING })}>
                  <Plus size={16} /> Crear proyecto
                </button>
              </div>
            </div>
          ) : housingSummaries.map(({ project, summary }) => {
            const status = HOUSING_STATUS[summary.status];
            const history = housingPaymentsOf(project.name);
            return (
              <div key={project.id} className="glass-card" style={{ marginBottom: '20px' }}>
                <div className="flex-between" style={{ marginBottom: '6px' }}>
                  <div>
                    <div style={{ fontSize: '18px', fontWeight: 700 }}>{project.name}</div>
                    {project.developer && <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>{project.developer}</div>}
                  </div>
                  <div style={{ display: 'flex', gap: '10px', alignItems: 'center' }}>
                    <span style={{ fontSize: '12px', fontWeight: 600, color: status.color }}>{status.label}</span>
                    <Pencil size={16} style={{ cursor: 'pointer', opacity: 0.7 }}
                      onClick={() => setHousingForm({ ...EMPTY_HOUSING, ...project })} />
                    <Trash2 size={16} style={{ cursor: 'pointer', opacity: 0.7 }}
                      onClick={() => {
                        if (window.confirm(`¿Eliminar el proyecto ${project.name}? Los abonos ya registrados se quedan en Movimientos.`)) {
                          onRemoveHousingProject(project.id);
                        }
                      }} />
                  </div>
                </div>

                <div style={{ margin: '14px 0' }}>
                  <div className="flex-between" style={{ fontSize: '12px', marginBottom: '4px' }}>
                    <span>Cuota inicial: {summary.progress.toFixed(1)}%</span>
                    <span>{formatMoney(summary.paid)} de {formatMoney(summary.downPaymentTotal)}</span>
                  </div>
                  <div className="progress-bar-container">
                    <div className="progress-bar-fill" style={{ width: `${summary.progress}%`, background: 'var(--grad-teal)' }} />
                  </div>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: '14px', marginBottom: '14px' }}>
                  <Metric label="Falta por pagar" value={formatMoney(summary.pending)} color="var(--color-orange)" />
                  <Metric label="Cuota mensual" value={formatMoney(summary.monthlyInstallment)} />
                  <Metric label="Meses restantes" value={summary.monthsLeft ?? '—'} />
                  <Metric label="Cuota necesaria" value={summary.monthsLeft ? formatMoney(summary.requiredMonthly) : '—'}
                    color={summary.requiredMonthly > summary.monthlyInstallment ? 'var(--color-orange)' : undefined} />
                  {summary.mortgageEstimate > 0 && (
                    <Metric label="Crédito hipotecario estimado" value={formatMoney(summary.mortgageEstimate)} />
                  )}
                  {project.deliveryDate && (
                    <Metric label="Entrega" value={formatDate(project.deliveryDate)} />
                  )}
                </div>

                {summary.status === 'atrasado' && (
                  <div style={{ display: 'flex', gap: '8px', alignItems: 'flex-start', fontSize: '13px', color: 'var(--color-orange)', marginBottom: '14px' }}>
                    <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: '2px' }} />
                    <span>
                      Con la cuota actual llegarías a {formatDate(project.endDate)} debiendo {formatMoney(summary.gapAtEnd)}.
                      Necesitas {formatMoney(summary.requiredMonthly)} al mes o abonos extra (primas, cesantías).
                    </span>
                  </div>
                )}

                <div className="flex-between" style={{ gap: '10px', flexWrap: 'wrap' }}>
                  <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
                    {project.paymentDay ? `Pagas el día ${project.paymentDay} de cada mes` : ''}
                    {project.endDate ? ` · última cuota ${formatDate(project.endDate)}` : ''}
                  </span>
                  <button className="btn btn-primary" style={{ padding: '6px 14px', fontSize: '13px' }}
                    disabled={summary.pending <= 0}
                    onClick={() => {
                      setPayAnnual(null); setHousingForm(null); setAnnualForm(null);
                      setPayHousing({
                        projectName: project.name,
                        amount: String(Math.min(summary.monthlyInstallment || summary.pending, summary.pending)),
                        fundingSource: 'balance',
                        description: `Cuota inicial ${project.name}`,
                        date: getLocalDateISO()
                      });
                    }}>
                    Registrar abono
                  </button>
                </div>

                {history.length > 0 && (
                  <div style={{ marginTop: '16px', borderTop: '1px solid var(--card-border)', paddingTop: '12px' }}>
                    <div style={{ fontSize: '12px', color: 'var(--text-muted)', marginBottom: '6px' }}>Últimos abonos</div>
                    {history.map(t => (
                      <div key={t.id} className="flex-between" style={{ fontSize: '13px', padding: '3px 0' }}>
                        <span>{formatDate(t.originalDate || t.date)} · {t.description}{t.fundingSource === 'external' ? ' (externo)' : ''}</span>
                        <span style={{ fontWeight: 600 }}>{formatMoney(t.amount)}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}

          {/* Pagos anuales */}
          <div className="flex-between" style={{ margin: '30px 0 16px' }}>
            <h2>📅 Pagos anuales</h2>
            <button className="btn" style={{ padding: '6px 12px', fontSize: '13px' }}
              onClick={() => { setPayHousing(null); setPayAnnual(null); setHousingForm(null); setAnnualForm({ ...EMPTY_ANNUAL }); }}>
              <Plus size={14} /> Agregar
            </button>
          </div>
          {annualSummary.items.length === 0 ? (
            <div className="glass-card" style={{ textAlign: 'center', padding: '40px', color: 'var(--text-muted)' }}>
              Agrega tus pagos de cada año (SOAT, tecnomecánica, impuesto vehicular, predial, seguros)
              y te digo cuánto apartar cada mes.
            </div>
          ) : (
            <div className="glass-card" style={{ padding: '8px 16px' }}>
              {annualSummary.items.map(item => {
                const st = ANNUAL_STATUS[item.status];
                return (
                  <div key={item.id} style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: '10px', padding: '12px 0', borderBottom: '1px solid var(--card-border)' }}>
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                        <span style={{ fontWeight: 700 }}>{item.name}</span>
                        <span className={`badge ${st.className}`}>{st.label}</span>
                      </div>
                      <div style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '4px' }}>
                        {formatMoney(item.amount)} · vence {formatDate(item.dueDate)}
                        {item.daysUntilDue !== null && (item.daysUntilDue < 0 ? ` (hace ${-item.daysUntilDue} días)` : ` (en ${item.daysUntilDue} días)`)}
                        {' · '}aparta {formatMoney(item.monthlyToReachDue)}/mes
                        {item.lastPaidDate ? ` · último pago ${formatDate(item.lastPaidDate)}` : ''}
                      </div>
                    </div>
                    <div style={{ display: 'flex', gap: '10px', alignItems: 'center' }}>
                      <button className="btn btn-primary" style={{ padding: '5px 12px', fontSize: '12px' }}
                        onClick={() => {
                          setPayHousing(null); setHousingForm(null); setAnnualForm(null);
                          setPayAnnual({ item, amount: String(item.amount), cardName: '', date: getLocalDateISO() });
                        }}>
                        Pagar
                      </button>
                      <Pencil size={15} style={{ cursor: 'pointer', opacity: 0.7 }}
                        onClick={() => {
                          setPayHousing(null); setPayAnnual(null); setHousingForm(null);
                          setAnnualForm({ ...EMPTY_ANNUAL, ...item, amount: String(item.amount), frequencyMonths: String(item.frequencyMonths) });
                        }} />
                      <Trash2 size={15} style={{ cursor: 'pointer', opacity: 0.7 }}
                        onClick={() => {
                          if (window.confirm(`¿Eliminar ${item.name} de tus pagos anuales?`)) onRemoveAnnualPayment(item.id);
                        }} />
                    </div>
                  </div>
                );
              })}
              <div className="flex-between" style={{ padding: '12px 0', fontSize: '13px' }}>
                <span style={{ color: 'var(--text-muted)' }}>Total al año</span>
                <span style={{ fontWeight: 700 }}>{formatMoney(annualSummary.totalYearly)} · {formatMoney(annualSummary.monthlyProvision)}/mes</span>
              </div>
            </div>
          )}
        </div>

        <div>{renderSidePanel()}</div>
      </div>
    </div>
  );
}
