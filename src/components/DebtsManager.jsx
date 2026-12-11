import { useState } from 'react';
import { CreditCard as CardIcon, Car, Users, Plus, Trash2, CheckCircle2, DollarSign, Calendar, Sparkles, Upload, RefreshCw } from 'lucide-react';
import { calculateInstallmentPayment } from '../utils/financialMath';
import { parseDebtStatementWithGemini } from '../services/aiParser';
import { findCardIndex, isSameName } from '../utils/transactionEngine';

export default function DebtsManager({
  cards,
  vehicleLoans,
  friends,
  balance,
  onAddCard,
  onRemoveCard,
  onPayCard,
  onUpdateCardLast4,
  onAddVehicleLoan,
  onRemoveVehicleLoan,
  onPayVehicleLoan,
  onAddFriendDebt,
  onRemoveFriendDebt,
  onPayFriendDebt,
  onProcessMonthlyBilling, // NUEVO: Callback de liquidación
  geminiApiKey,
  financialState,
  onUpsertCard,
  onUpsertVehicleLoan
}) {
  const [activeTab, setActiveTab] = useState('cards'); // 'cards', 'vehicle', 'friends'

  // Card Form State
  const [cardName, setCardName] = useState('');
  const [cardLimit, setCardLimit] = useState('');
  const [cardBalance, setCardBalance] = useState('');
  const [cardCutoff, setCardCutoff] = useState('');
  const [cardPayment, setCardPayment] = useState('');
  const [cardLast4, setCardLast4] = useState('');

  // Quick inline edit for card last4
  const [editingLast4Card, setEditingLast4Card] = useState(null);
  const [editingLast4Value, setEditingLast4Value] = useState('');

  // Statement AI importer state ('manual' | 'ai_statement')
  const [entryMode, setEntryMode] = useState('manual');
  const [stmtFile, setStmtFile] = useState(null);
  const [stmtBase64, setStmtBase64] = useState('');
  const [stmtText, setStmtText] = useState('');
  const [stmtIsText, setStmtIsText] = useState(false);
  const [stmtMime, setStmtMime] = useState('');
  const [stmtScanning, setStmtScanning] = useState(false);
  const [stmtError, setStmtError] = useState('');
  const [stmtPreview, setStmtPreview] = useState(null);
  const [stmtSuccess, setStmtSuccess] = useState('');

  // Vehicle Form State
  const [vehName, setVehName] = useState('');
  const [vehTotal, setVehTotal] = useState('');
  const [vehBalance, setVehBalance] = useState('');
  const [vehQuota, setVehQuota] = useState('');
  const [vehRate, setVehRate] = useState('');

  // Friend Form State
  const [friendName, setFriendName] = useState('');
  const [friendType, setFriendType] = useState('por_cobrar');
  const [friendBalance, setFriendBalance] = useState('');

  // Payment states
  const [payTargetName, setPayTargetName] = useState(null); // { type: 'card'|'vehicle'|'friend', name: string }
  const [paymentAmount, setPaymentAmount] = useState('');

  // Format Helper
  const formatMoney = (val) => new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 }).format(val);

  // Form Submissions
  const handleCardSubmit = (e) => {
    e.preventDefault();
    if (!cardName || !cardLimit) return;
    const cleanLast4 = cardLast4.replace(/\D/g, '').slice(-4);
    onAddCard({
      name: cardName,
      limit: parseFloat(cardLimit),
      balance: parseFloat(cardBalance || 0),
      cutoffDay: parseInt(cardCutoff || 1),
      paymentDay: parseInt(cardPayment || 10),
      last4: cleanLast4.length === 4 ? cleanLast4 : ''
    });
    setCardName(''); setCardLimit(''); setCardBalance(''); setCardCutoff(''); setCardPayment(''); setCardLast4('');
  };

  const handleVehicleSubmit = (e) => {
    e.preventDefault();
    if (!vehName || !vehTotal || !vehBalance || !vehQuota) return;
    onAddVehicleLoan({
      name: vehName,
      totalAmount: parseFloat(vehTotal),
      balance: parseFloat(vehBalance),
      monthlyPayment: parseFloat(vehQuota),
      interestRate: parseFloat(vehRate || 0)
    });
    setVehName(''); setVehTotal(''); setVehBalance(''); setVehQuota(''); setVehRate('');
  };

  const handleFriendSubmit = (e) => {
    e.preventDefault();
    if (!friendName || !friendBalance) return;
    onAddFriendDebt({
      name: friendName,
      type: friendType,
      balance: parseFloat(friendBalance)
    });
    setFriendName(''); setFriendBalance('');
  };

  const handlePaymentSubmit = (e) => {
    e.preventDefault();
    if (!paymentAmount || parseFloat(paymentAmount) <= 0 || !payTargetName) return;
    const amount = parseFloat(paymentAmount);

    if (payTargetName.type === 'card') {
      onPayCard(payTargetName.name, amount);
    } else if (payTargetName.type === 'vehicle') {
      onPayVehicleLoan(payTargetName.name, amount);
    } else if (payTargetName.type === 'friend') {
      onPayFriendDebt(payTargetName.name, amount);
    }

    setPayTargetName(null);
  };
  const executePayment = handlePaymentSubmit;

  const openPaymentModal = (type, name) => {
    setPayTargetName({ type, name });
    setPaymentAmount('');
  };

  const handleStatementFileChange = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setStmtFile(file);
    setStmtError('');
    setStmtSuccess('');
    setStmtPreview(null);

    if (file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')) {
      const checkReader = new FileReader();
      checkReader.onload = (checkEvent) => {
        const data = new Uint8Array(checkEvent.target.result);
        let pdfHeader = '';
        for (let i = 0; i < Math.min(data.length, 8192); i++) {
          pdfHeader += String.fromCharCode(data[i]);
        }
        if (/\/Encrypt\s*\d+\s+\d+\s+R/.test(pdfHeader) || pdfHeader.includes('/Encrypt')) {
          setStmtError('⚠️ El archivo PDF está protegido con contraseña (encriptado). Remueve la contraseña antes de cargarlo o sube una captura de pantalla/imagen del extracto.');
        }
      };
      checkReader.readAsArrayBuffer(file);
    }

    const isText = file.name.toLowerCase().endsWith('.csv') || file.name.toLowerCase().endsWith('.txt');
    setStmtIsText(isText);

    let typeOfFile = file.type;
    if (!typeOfFile) {
      const lower = file.name.toLowerCase();
      if (lower.endsWith('.pdf')) typeOfFile = 'application/pdf';
      else if (lower.endsWith('.png')) typeOfFile = 'image/png';
      else if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) typeOfFile = 'image/jpeg';
      else if (lower.endsWith('.webp')) typeOfFile = 'image/webp';
      else if (lower.endsWith('.csv')) typeOfFile = 'text/csv';
      else if (lower.endsWith('.txt')) typeOfFile = 'text/plain';
    }
    setStmtMime(typeOfFile);

    const reader = new FileReader();
    reader.onload = (event) => {
      if (isText) {
        setStmtText(event.target.result);
      } else {
        const dataUrl = event.target.result;
        setStmtBase64((dataUrl || '').split(',')[1] || '');
      }
    };
    if (isText) reader.readAsText(file);
    else reader.readAsDataURL(file);
  };

  const handleAnalyzeStatement = async () => {
    if (!stmtFile || stmtScanning) return;
    if (stmtError && stmtError.includes('protegido')) return;
    if (!geminiApiKey) {
      setStmtError('⚠️ Configura tu clave de Gemini API en Ajustes para analizar extractos con IA.');
      return;
    }

    setStmtScanning(true);
    setStmtError('');
    setStmtSuccess('');

    try {
      const payload = stmtIsText ? stmtText : stmtBase64;
      const parsed = await parseDebtStatementWithGemini(payload, stmtMime, stmtIsText, geminiApiKey, financialState);
      if (parsed.kind === 'credit_card' && parsed.card) {
        setStmtPreview({
          kind: 'credit_card',
          card: {
            ...parsed.card,
            deferredPurchases: (parsed.card.deferredPurchases || []).map((dp, idx) => ({
              ...dp,
              _tempId: idx,
              checked: true
            }))
          }
        });
      } else if (parsed.kind === 'vehicle_loan' && parsed.vehicleLoan) {
        setStmtPreview({
          kind: 'vehicle_loan',
          vehicleLoan: parsed.vehicleLoan
        });
      } else {
        setStmtError('No se pudo extraer información de tarjeta o crédito del documento.');
      }
    } catch (err) {
      setStmtError(err.message || 'Error al analizar el extracto. Intenta con otra imagen o PDF.');
    } finally {
      setStmtScanning(false);
    }
  };

  const handleSaveStatementPreview = () => {
    if (!stmtPreview) return;

    if (stmtPreview.kind === 'credit_card' && onUpsertCard) {
      const cardData = stmtPreview.card;
      const selectedDeferred = (cardData.deferredPurchases || [])
        .filter(dp => dp.checked)
        .map(dp => ({
          description: dp.description,
          amount: dp.amount,
          installments: dp.installments,
          remainingInstallments: dp.remainingInstallments,
          interestRate: dp.interestRate,
          date: dp.date
        }));

      onUpsertCard({
        ...cardData,
        deferredPurchases: selectedDeferred
      });
      setStmtSuccess(`✅ Tarjeta "${cardData.name}" guardada correctamente en FinAI.`);
    } else if (stmtPreview.kind === 'vehicle_loan' && onUpsertVehicleLoan) {
      const loanData = stmtPreview.vehicleLoan;
      onUpsertVehicleLoan(loanData);
      setStmtSuccess(`✅ Crédito "${loanData.name}" guardado correctamente en FinAI.`);
    }

    setStmtFile(null);
    setStmtPreview(null);
  };

  return (
    <div style={{ animation: 'slideIn 0.3s cubic-bezier(0.4, 0, 0.2, 1)' }}>
      {/* Selector de Pestañas */}
      <div style={{ display: 'flex', gap: '10px', marginBottom: '25px' }}>
        <button 
          className={`nav-btn ${activeTab === 'cards' ? 'active' : ''}`}
          onClick={() => { setActiveTab('cards'); setPayTargetName(null); }}
        >
          <CardIcon size={16} />
          Tarjetas de Crédito
        </button>
        <button 
          className={`nav-btn ${activeTab === 'vehicle' ? 'active' : ''}`}
          onClick={() => { setActiveTab('vehicle'); setPayTargetName(null); }}
        >
          <Car size={16} />
          Créditos de Vehículos
        </button>
        <button 
          className={`nav-btn ${activeTab === 'friends' ? 'active' : ''}`}
          onClick={() => { setActiveTab('friends'); setPayTargetName(null); }}
        >
          <Users size={16} />
          Préstamos de Amigos
        </button>
      </div>

      {/* Grid: Contenidos */}
      <div className="dashboard-grid">
        
        {/* LADO DE LISTADOS */}
        <div>
          {activeTab === 'cards' && (
            <div>
              <h2 style={{ marginBottom: '20px' }}>Mis Tarjetas de Crédito</h2>
              {cards.length === 0 ? (
                <div className="glass-card" style={{ textAlign: 'center', padding: '40px', color: 'var(--text-muted)' }}>
                  Aún no has registrado ninguna tarjeta de crédito.
                </div>
              ) : (
                <div style={{ display: 'grid', gridTemplateColumns: '1fr', gap: '20px' }}>
                  {cards.map((card, index) => {
                    const percentUsed = card.limit > 0 ? (card.balance / card.limit) * 100 : 0;
                    
                    // Calcular facturación mensual de diferidos de esta tarjeta
                    let totalMonthlyInstallment = 0;
                    const deferredItems = card.deferredPurchases || [];
                    
                    deferredItems.forEach(d => {
                      totalMonthlyInstallment += calculateInstallmentPayment(d).total;
                    });

                    return (
                      <div key={index} className="glass-card" style={{ padding: '24px' }}>
                        {/* Cabecera Tarjeta */}
                        <div style={{ display: 'flex', gap: '20px', flexWrap: 'wrap', marginBottom: '20px', borderBottom: '1px solid var(--card-border)', paddingBottom: '15px' }}>
                          {/* Tarjeta Visual de Crédito */}
                          <div className="credit-card-item" style={{ margin: 0, width: '280px', flexShrink: 0 }}>
                            <div className="flex-between">
                              <span className="credit-card-name" style={{ fontSize: '15px', fontWeight: '700' }}>{card.name}</span>
                              <Trash2 
                                size={15} 
                                style={{ cursor: 'pointer', opacity: 0.8 }}
                                onClick={() => onRemoveCard(card.name)}
                              />
                            </div>
                            <div className="credit-card-chip"></div>
                            <div className="credit-card-number">•••• •••• •••• {card.last4 || '••••'}</div>
                            <div className="credit-card-limit-info">
                              <span>Corte: Día {card.cutoffDay} | Pago: Día {card.paymentDay}</span>
                            </div>
                          </div>

                          {/* Estadísticas de la Tarjeta */}
                          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
                            <div className="flex-between" style={{ fontSize: '14px', marginBottom: '8px' }}>
                              <span style={{ color: 'var(--text-muted)' }}>Cupo Utilizado:</span>
                              <span style={{ fontWeight: '700' }}>{formatMoney(card.balance)}</span>
                            </div>
                            <div className="flex-between" style={{ fontSize: '14px', marginBottom: '8px' }}>
                              <span style={{ color: 'var(--text-muted)' }}>Cupo Disponible:</span>
                              <span style={{ fontWeight: '700', color: 'var(--color-green)' }}>{formatMoney(card.limit - card.balance)}</span>
                            </div>
                            <div className="flex-between" style={{ fontSize: '14px', marginBottom: '12px' }}>
                              <span style={{ color: 'var(--text-muted)' }}>Límite Total:</span>
                              <span style={{ fontWeight: '700' }}>{formatMoney(card.limit)}</span>
                            </div>
                            {onUpdateCardLast4 && (
                              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '10px', fontSize: '12px', flexWrap: 'wrap' }}>
                                {editingLast4Card === card.name ? (
                                  <>
                                    <input
                                      type="text"
                                      inputMode="numeric"
                                      maxLength={4}
                                      placeholder="Ej: 9351"
                                      className="form-control"
                                      style={{ width: '92px', padding: '4px 8px', fontSize: '12px' }}
                                      value={editingLast4Value}
                                      onChange={e => setEditingLast4Value(e.target.value.replace(/\D/g, '').slice(0, 4))}
                                    />
                                    <button
                                      type="button"
                                      className="btn btn-primary"
                                      style={{ padding: '4px 10px', fontSize: '11px' }}
                                      onClick={() => {
                                        onUpdateCardLast4(card.name, editingLast4Value);
                                        setEditingLast4Card(null);
                                        setEditingLast4Value('');
                                      }}
                                    >
                                      Guardar
                                    </button>
                                    <button
                                      type="button"
                                      className="btn"
                                      style={{ padding: '4px 8px', fontSize: '11px' }}
                                      onClick={() => {
                                        setEditingLast4Card(null);
                                        setEditingLast4Value('');
                                      }}
                                    >
                                      Cancelar
                                    </button>
                                  </>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingLast4Card(card.name);
                                      setEditingLast4Value(card.last4 || '');
                                    }}
                                    style={{
                                      background: 'transparent',
                                      border: 'none',
                                      padding: 0,
                                      color: 'var(--color-teal)',
                                      cursor: 'pointer',
                                      fontSize: '12px',
                                      textDecoration: 'underline'
                                    }}
                                  >
                                    {card.last4 ? `Últimos 4: *${card.last4} (Cambiar)` : '+ Vincular últimos 4 dígitos (correos)'}
                                  </button>
                                )}
                              </div>
                            )}
                            <div className="progress-bar-container">
                              <div 
                                className="progress-bar-fill" 
                                style={{ 
                                  width: `${Math.min(100, percentUsed)}%`,
                                  background: percentUsed > 80 ? 'var(--color-red)' : percentUsed > 50 ? 'var(--color-orange)' : 'var(--color-purple)' 
                                }}
                              ></div>
                            </div>
                          </div>
                        </div>

                        {/* Listado de Compras Diferidas (Si existen) */}
                        {deferredItems.length > 0 && (
                          <div style={{ marginTop: '20px', background: 'rgba(255,255,255,0.01)', padding: '15px', borderRadius: '12px', border: '1px solid var(--card-border)' }}>
                            <h4 style={{ fontSize: '14px', color: 'var(--color-purple)', marginBottom: '12px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                              <Calendar size={15} /> Compras Diferidas (a Cuotas)
                            </h4>
                            <div style={{ display: 'grid', gap: '8px' }}>
                              {deferredItems.map((item, idx) => {
                                const details = calculateInstallmentPayment(item);
                                return (
                                  <div key={idx} className="flex-between" style={{ padding: '8px 12px', background: 'rgba(0,0,0,0.15)', borderRadius: '8px', fontSize: '13px' }}>
                                    <div>
                                      <strong>{item.description}</strong>
                                      <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '2px' }}>
                                        Monto: {formatMoney(item.amount)} | Restan {item.remainingInstallments} de {item.installments} cuotas | Int: {item.interestRate}%
                                      </div>
                                    </div>
                                    <div style={{ textAlign: 'right' }}>
                                      <div style={{ fontWeight: '600' }}>{formatMoney(details.total)} / mes</div>
                                      <span style={{ fontSize: '10px', color: 'var(--text-muted)' }}>
                                        (Cap: {formatMoney(details.principal)} + Int: {formatMoney(details.interest)})
                                      </span>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        )}

                        {/* Acciones de Pago */}
                        <div className="flex-between" style={{ marginTop: '20px', paddingTop: '15px', borderTop: '1px solid var(--card-border)' }}>
                          <div>
                            {totalMonthlyInstallment > 0 && (
                              <div style={{ fontSize: '13px' }}>
                                <span style={{ color: 'var(--text-muted)' }}>Facturación de cuotas este mes:</span>{' '}
                                <strong style={{ color: 'var(--color-orange)', fontSize: '14px' }}>{formatMoney(totalMonthlyInstallment)}</strong>
                              </div>
                            )}
                          </div>
                          
                          <div style={{ display: 'flex', gap: '10px' }}>
                            {totalMonthlyInstallment > 0 && (
                              <button 
                                className="btn" 
                                style={{ borderColor: 'var(--color-orange)', color: 'var(--color-orange)', fontSize: '12.5px' }}
                                onClick={() => {
                                  if (window.confirm(`¿Deseas pagar la cuota de este mes de tus compras diferidas por un valor total de ${formatMoney(totalMonthlyInstallment)}? Esto deducirá el valor de tu saldo disponible.`)) {
                                    onProcessMonthlyBilling(card.name);
                                  }
                                }}
                              >
                                Cobrar Mes ({formatMoney(totalMonthlyInstallment)})
                              </button>
                            )}
                            <button 
                              className="btn btn-primary" 
                              style={{ fontSize: '12.5px' }}
                              onClick={() => openPaymentModal('card', card.name)}
                            >
                              Abono Directo Deuda
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {activeTab === 'vehicle' && (
            <div>
              <h2 style={{ marginBottom: '20px' }}>Mis Créditos de Vehículos</h2>
              {vehicleLoans.length === 0 ? (
                <div className="glass-card" style={{ textAlign: 'center', padding: '40px', color: 'var(--text-muted)' }}>
                  Aún no has registrado ningún crédito de vehículo.
                </div>
              ) : (
                <div>
                  {vehicleLoans.map((loan, index) => {
                    const progress = loan.totalAmount > 0 ? ((loan.totalAmount - loan.balance) / loan.totalAmount) * 100 : 0;
                    return (
                      <div key={index} className="auto-loan-item">
                        <div className="flex-between" style={{ marginBottom: '10px' }}>
                          <span style={{ fontSize: '18px', fontWeight: '700' }}>{loan.name}</span>
                          <Trash2 
                            size={16} 
                            style={{ cursor: 'pointer', opacity: 0.7 }}
                            onClick={() => onRemoveVehicleLoan(loan.name)}
                          />
                        </div>
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '15px', fontSize: '14px', marginBottom: '15px' }}>
                          <div>
                            <div style={{ opacity: 0.8, fontSize: '12px' }}>Saldo Restante</div>
                            <div style={{ fontSize: '16px', fontWeight: '700' }}>{formatMoney(loan.balance)}</div>
                          </div>
                          <div>
                            <div style={{ opacity: 0.8, fontSize: '12px' }}>Cuota Mensual</div>
                            <div style={{ fontSize: '16px', fontWeight: '700' }}>{formatMoney(loan.monthlyPayment)}</div>
                          </div>
                          <div>
                            <div style={{ opacity: 0.8, fontSize: '12px' }}>Financiado Total</div>
                            <div style={{ fontSize: '16px', fontWeight: '700' }}>{formatMoney(loan.totalAmount)}</div>
                          </div>
                        </div>
                        <div style={{ margin: '10px 0' }}>
                          <div className="flex-between" style={{ fontSize: '12px', opacity: 0.9, marginBottom: '4px' }}>
                            <span>Progreso de Pago: {progress.toFixed(1)}%</span>
                            <span>Tasa de interés: {loan.interestRate}% EA</span>
                          </div>
                          <div className="progress-bar-container" style={{ background: 'rgba(255,255,255,0.2)' }}>
                            <div className="progress-bar-fill" style={{ width: `${progress}%`, background: 'white' }}></div>
                          </div>
                        </div>
                        <div className="flex-between" style={{ marginTop: '15px' }}>
                          <span style={{ fontSize: '12px', opacity: 0.8 }}>Pago automático restará de tu Saldo Disponible.</span>
                          <button 
                            className="btn" 
                            style={{ padding: '6px 12px', fontSize: '12px', background: 'white', color: 'var(--color-orange)', border: 'none', fontWeight: '600' }}
                            onClick={() => openPaymentModal('vehicle', loan.name)}
                          >
                            Pagar Cuota ({formatMoney(loan.monthlyPayment)})
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {activeTab === 'friends' && (
            <div>
              <h2 style={{ marginBottom: '20px' }}>Préstamos de Amigos / Conocidos</h2>
              {friends.length === 0 ? (
                <div className="glass-card" style={{ textAlign: 'center', padding: '40px', color: 'var(--text-muted)' }}>
                  Aún no tienes deudas registradas con amigos.
                </div>
              ) : (
                <div style={{ display: 'grid', gap: '15px' }}>
                  {friends.map((friend, index) => (
                    <div key={index} className="glass-card" style={{ borderLeft: `5px solid ${friend.type === 'por_cobrar' ? 'var(--color-green)' : 'var(--color-red)'}` }}>
                      <div className="flex-between">
                        <div>
                          <h3 style={{ fontSize: '16px' }}>{friend.name}</h3>
                          <span className={`badge ${friend.type === 'por_cobrar' ? 'badge-income' : 'badge-expense'}`} style={{ marginTop: '4px', display: 'inline-block' }}>
                            {friend.type === 'por_cobrar' ? 'Cuentas por Cobrar (Me debe)' : 'Cuentas por Pagar (Le debo)'}
                          </span>
                        </div>
                        <div style={{ textAlign: 'right' }}>
                          <div style={{ fontSize: '20px', fontWeight: '700', color: friend.type === 'por_cobrar' ? 'var(--color-green)' : 'var(--color-red)' }}>
                            {formatMoney(friend.balance)}
                          </div>
                          <div style={{ display: 'flex', gap: '10px', marginTop: '8px', justifyContent: 'flex-end' }}>
                            <button 
                              className="btn" 
                              style={{ padding: '4px 10px', fontSize: '11px' }}
                              onClick={() => openPaymentModal('friend', friend.name)}
                            >
                              Abonar
                            </button>
                            <button 
                              className="btn btn-red" 
                              style={{ padding: '4px 10px', fontSize: '11px', background: 'transparent', border: '1px solid rgba(239, 68, 68, 0.3)', color: 'var(--color-red)' }}
                              onClick={() => onRemoveFriendDebt(friend.name)}
                            >
                              Eliminar
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* LADO DE FORMULARIOS / MODAL DE PAGO */}
        <div>
          {payTargetName ? (
            <div className="glass-card" style={{ border: '1px solid var(--color-teal)' }}>
              <div className="flex-between" style={{ marginBottom: '15px' }}>
                <h3 style={{ fontSize: '18px' }}>Registrar Pago / Abono</h3>
                <button className="btn" style={{ padding: '2px 8px', fontSize: '12px' }} onClick={() => setPayTargetName(null)}>
                  Cancelar
                </button>
              </div>
              <p style={{ marginBottom: '15px', fontSize: '13px' }}>
                Registra un pago para: <strong>{payTargetName.name}</strong>. Esto deducirá el monto de tu Saldo Disponible ({formatMoney(balance)}) y reducirá la deuda correspondiente.
              </p>
              <form onSubmit={handlePaymentSubmit}>
                <div className="form-group">
                  <label>Monto del Abono (COP)</label>
                  <div style={{ position: 'relative' }}>
                    <DollarSign size={16} style={{ position: 'absolute', left: '12px', top: '12px', color: 'var(--text-muted)' }} />
                    <input
                      type="number"
                      className="form-control"
                      style={{ paddingLeft: '32px' }}
                      placeholder="Ej: 50000"
                      value={paymentAmount}
                      onChange={(e) => setPaymentAmount(e.target.value)}
                      required
                    />
                  </div>
                </div>
                <button type="submit" className="btn btn-primary" style={{ width: '100%' }}>
                  <CheckCircle2 size={16} /> Confirmar Pago
                </button>
              </form>
            </div>
          ) : (
            <div className="glass-card">
              {(activeTab === 'cards' || activeTab === 'vehicle') && (
                <div style={{ display: 'flex', gap: '8px', marginBottom: '20px' }}>
                  <button
                    type="button"
                    className={`btn ${entryMode === 'manual' ? 'btn-primary' : ''}`}
                    style={{ flex: 1, padding: '8px', fontSize: '13px' }}
                    onClick={() => { setEntryMode('manual'); setStmtError(''); setStmtSuccess(''); }}
                  >
                    Registro Manual
                  </button>
                  <button
                    type="button"
                    className={`btn ${entryMode === 'ai_statement' ? 'btn-primary' : ''}`}
                    style={{ flex: 1, padding: '8px', fontSize: '13px', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px' }}
                    onClick={() => { setEntryMode('ai_statement'); setStmtSuccess(''); }}
                  >
                    <Sparkles size={14} /> Extracto con IA
                  </button>
                </div>
              )}

              {(activeTab === 'cards' || activeTab === 'vehicle') && entryMode === 'ai_statement' ? (
                <div>
                  <h3 style={{ marginBottom: '16px', display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <Sparkles size={18} color="var(--color-teal)" />
                    Importar Tarjeta o Crédito desde Extracto
                  </h3>

                  <div className="form-group" style={{
                    textAlign: 'center',
                    border: '2px dashed rgba(0, 242, 254, 0.2)',
                    padding: '26px 18px',
                    borderRadius: '12px',
                    cursor: 'pointer',
                    background: 'rgba(255,255,255,0.01)',
                    position: 'relative'
                  }}>
                    <input
                      type="file"
                      accept="image/*,application/pdf,.csv,.txt"
                      onChange={handleStatementFileChange}
                      style={{ position: 'absolute', top: 0, left: 0, width: '100%', height: '100%', opacity: 0, cursor: 'pointer' }}
                    />
                    <Upload size={32} color="var(--color-teal)" style={{ margin: '0 auto 10px', opacity: 0.8 }} />
                    {stmtFile ? (
                      <div>
                        <strong style={{ fontSize: '13px', color: 'var(--text-main)' }}>{stmtFile.name}</strong>
                        <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '4px' }}>
                          {(stmtFile.size / 1024).toFixed(1)} KB
                        </div>
                      </div>
                    ) : (
                      <div>
                        <strong style={{ fontSize: '13px', display: 'block', marginBottom: '4px', color: 'var(--text-main)' }}>
                          Sube tu extracto o pantallazo
                        </strong>
                        <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                          Soporta PDF (sin clave), JPG/PNG, CSV o TXT
                        </span>
                      </div>
                    )}
                  </div>

                  {stmtFile && (
                    <button
                      type="button"
                      className="btn btn-primary"
                      style={{ width: '100%', marginTop: '10px', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px' }}
                      onClick={handleAnalyzeStatement}
                      disabled={stmtScanning || (stmtError && stmtError.includes('protegido'))}
                    >
                      {stmtScanning ? (
                        <>
                          <RefreshCw size={15} className="spin" /> Analizando extracto...
                        </>
                      ) : (
                        <>
                          <Sparkles size={15} /> Analizar Extracto con Aura IA
                        </>
                      )}
                    </button>
                  )}

                  {stmtError && (
                    <div style={{ marginTop: '12px', padding: '10px 12px', background: 'rgba(239, 68, 68, 0.08)', border: '1px solid rgba(239, 68, 68, 0.25)', borderRadius: '8px', fontSize: '12px', color: 'var(--color-red)' }}>
                      {stmtError}
                    </div>
                  )}

                  {stmtSuccess && (
                    <div style={{ marginTop: '12px', padding: '10px 12px', background: 'rgba(16, 185, 129, 0.1)', border: '1px solid rgba(16, 185, 129, 0.3)', borderRadius: '8px', fontSize: '12px', color: 'var(--color-green)' }}>
                      {stmtSuccess}
                    </div>
                  )}

                  {stmtPreview && stmtPreview.kind === 'credit_card' && (() => {
                    const c = stmtPreview.card;
                    const existsByNameOrLast4 = findCardIndex(cards, c.name) !== -1 || (c.last4 ? findCardIndex(cards, c.last4) !== -1 : false);
                    return (
                      <div style={{ marginTop: '18px', borderTop: '1px solid var(--card-border)', paddingTop: '14px' }}>
                        <div className="flex-between" style={{ marginBottom: '12px' }}>
                          <strong style={{ fontSize: '13.5px', color: 'var(--color-teal)' }}>Vista previa: Tarjeta de Crédito</strong>
                          <span style={{
                            fontSize: '11px',
                            padding: '2px 8px',
                            borderRadius: '6px',
                            background: existsByNameOrLast4 ? 'rgba(245, 158, 11, 0.15)' : 'rgba(16, 185, 129, 0.15)',
                            color: existsByNameOrLast4 ? '#f59e0b' : 'var(--color-green)',
                            fontWeight: '600'
                          }}>
                            {existsByNameOrLast4 ? 'Actualizará existente' : 'Creará nueva tarjeta'}
                          </span>
                        </div>

                        <div className="form-group">
                          <label>Nombre de la Tarjeta</label>
                          <input
                            type="text"
                            className="form-control"
                            value={c.name}
                            onChange={e => setStmtPreview(prev => ({ ...prev, card: { ...prev.card, name: e.target.value } }))}
                          />
                        </div>
                        <div className="form-row">
                          <div className="form-group">
                            <label>Últimos 4 dígitos</label>
                            <input
                              type="text"
                              inputMode="numeric"
                              maxLength={4}
                              className="form-control"
                              value={c.last4}
                              onChange={e => setStmtPreview(prev => ({
                                ...prev,
                                card: { ...prev.card, last4: e.target.value.replace(/\D/g, '').slice(0, 4) }
                              }))}
                            />
                          </div>
                          <div className="form-group">
                            <label>Cupo Total (COP)</label>
                            <input
                              type="number"
                              className="form-control"
                              value={c.limit}
                              onChange={e => setStmtPreview(prev => ({ ...prev, card: { ...prev.card, limit: parseFloat(e.target.value) || 0 } }))}
                            />
                          </div>
                        </div>
                        <div className="form-row">
                          <div className="form-group">
                            <label>Deuda / Saldo Actual (COP)</label>
                            <input
                              type="number"
                              className="form-control"
                              value={c.balance}
                              onChange={e => setStmtPreview(prev => ({ ...prev, card: { ...prev.card, balance: parseFloat(e.target.value) || 0 } }))}
                            />
                          </div>
                          <div className="form-group">
                            <label>Día Corte / Día Pago</label>
                            <div style={{ display: 'flex', gap: '6px' }}>
                              <input
                                type="number"
                                min="1" max="31"
                                className="form-control"
                                value={c.cutoffDay}
                                onChange={e => setStmtPreview(prev => ({ ...prev, card: { ...prev.card, cutoffDay: parseInt(e.target.value, 10) || 15 } }))}
                              />
                              <input
                                type="number"
                                min="1" max="31"
                                className="form-control"
                                value={c.paymentDay}
                                onChange={e => setStmtPreview(prev => ({ ...prev, card: { ...prev.card, paymentDay: parseInt(e.target.value, 10) || 5 } }))}
                              />
                            </div>
                          </div>
                        </div>

                        {(c.deferredPurchases || []).length > 0 && (
                          <div style={{ marginTop: '10px', marginBottom: '12px' }}>
                            <div style={{ fontSize: '12px', color: 'var(--text-muted)', marginBottom: '6px' }}>
                              Diferidos detectados ({c.deferredPurchases.filter(d => d.checked).length}/{c.deferredPurchases.length}):
                            </div>
                            <div style={{ display: 'grid', gap: '6px', maxHeight: '180px', overflowY: 'auto' }}>
                              {c.deferredPurchases.map((dp, idx) => (
                                <label key={dp._tempId ?? idx} style={{ display: 'flex', gap: '8px', alignItems: 'flex-start', padding: '8px', background: 'rgba(255,255,255,0.03)', borderRadius: '6px', fontSize: '11.5px', cursor: 'pointer' }}>
                                  <input
                                    type="checkbox"
                                    checked={dp.checked}
                                    onChange={e => setStmtPreview(prev => ({
                                      ...prev,
                                      card: {
                                        ...prev.card,
                                        deferredPurchases: prev.card.deferredPurchases.map((item, i) =>
                                          i === idx ? { ...item, checked: e.target.checked } : item
                                        )
                                      }
                                    }))}
                                    style={{ marginTop: '2px' }}
                                  />
                                  <div style={{ flex: 1 }}>
                                    <div className="flex-between">
                                      <strong>{dp.description}</strong>
                                      <span>{formatMoney(dp.amount)}</span>
                                    </div>
                                    <div style={{ color: 'var(--text-muted)', fontSize: '10.5px' }}>
                                      Restan {dp.remainingInstallments} de {dp.installments} cuotas | Int: {dp.interestRate}%
                                    </div>
                                  </div>
                                </label>
                              ))}
                            </div>
                          </div>
                        )}

                        <button
                          type="button"
                          className="btn btn-primary"
                          style={{ width: '100%', background: 'var(--grad-green)' }}
                          onClick={handleSaveStatementPreview}
                        >
                          Guardar en FinAI
                        </button>
                      </div>
                    );
                  })()}

                  {stmtPreview && stmtPreview.kind === 'vehicle_loan' && (() => {
                    const loan = stmtPreview.vehicleLoan;
                    const existsLoan = vehicleLoans.some(v => isSameName(v.name, loan.name));
                    return (
                      <div style={{ marginTop: '18px', borderTop: '1px solid var(--card-border)', paddingTop: '14px' }}>
                        <div className="flex-between" style={{ marginBottom: '12px' }}>
                          <strong style={{ fontSize: '13.5px', color: 'var(--color-teal)' }}>Vista previa: Crédito</strong>
                          <span style={{
                            fontSize: '11px',
                            padding: '2px 8px',
                            borderRadius: '6px',
                            background: existsLoan ? 'rgba(245, 158, 11, 0.15)' : 'rgba(16, 185, 129, 0.15)',
                            color: existsLoan ? '#f59e0b' : 'var(--color-green)',
                            fontWeight: '600'
                          }}>
                            {existsLoan ? 'Actualizará existente' : 'Creará nuevo crédito'}
                          </span>
                        </div>

                        <div className="form-group">
                          <label>Nombre del Crédito</label>
                          <input
                            type="text"
                            className="form-control"
                            value={loan.name}
                            onChange={e => setStmtPreview(prev => ({ ...prev, vehicleLoan: { ...prev.vehicleLoan, name: e.target.value } }))}
                          />
                        </div>
                        <div className="form-row">
                          <div className="form-group">
                            <label>Monto Financiado</label>
                            <input
                              type="number"
                              className="form-control"
                              value={loan.totalAmount}
                              onChange={e => setStmtPreview(prev => ({ ...prev, vehicleLoan: { ...prev.vehicleLoan, totalAmount: parseFloat(e.target.value) || 0 } }))}
                            />
                          </div>
                          <div className="form-group">
                            <label>Saldo Pendiente</label>
                            <input
                              type="number"
                              className="form-control"
                              value={loan.balance}
                              onChange={e => setStmtPreview(prev => ({ ...prev, vehicleLoan: { ...prev.vehicleLoan, balance: parseFloat(e.target.value) || 0 } }))}
                            />
                          </div>
                        </div>
                        <div className="form-row">
                          <div className="form-group">
                            <label>Cuota Mensual</label>
                            <input
                              type="number"
                              className="form-control"
                              value={loan.monthlyPayment}
                              onChange={e => setStmtPreview(prev => ({ ...prev, vehicleLoan: { ...prev.vehicleLoan, monthlyPayment: parseFloat(e.target.value) || 0 } }))}
                            />
                          </div>
                          <div className="form-group">
                            <label>Tasa Anual (%)</label>
                            <input
                              type="number"
                              step="0.01"
                              className="form-control"
                              value={loan.interestRate}
                              onChange={e => setStmtPreview(prev => ({ ...prev, vehicleLoan: { ...prev.vehicleLoan, interestRate: parseFloat(e.target.value) || 0 } }))}
                            />
                          </div>
                        </div>

                        <button
                          type="button"
                          className="btn btn-primary"
                          style={{ width: '100%', background: 'var(--grad-green)' }}
                          onClick={handleSaveStatementPreview}
                        >
                          Guardar en FinAI
                        </button>
                      </div>
                    );
                  })()}
                </div>
              ) : (
                <>
                  <h3 style={{ marginBottom: '20px', display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <Plus size={18} color="var(--color-teal)" />
                    Agregar Nuevo Registro
                  </h3>

              {activeTab === 'cards' && (
                <form onSubmit={handleCardSubmit}>
                  <div className="form-group">
                    <label>Nombre de la Tarjeta</label>
                    <input 
                      type="text" 
                      className="form-control" 
                      placeholder="Ej: Visa Bancolombia, Mastercard..." 
                      value={cardName}
                      onChange={e => setCardName(e.target.value)}
                      required
                    />
                  </div>
                  <div className="form-group">
                    <label>Últimos 4 dígitos (opcional, para vincular correos)</label>
                    <input 
                      type="text" 
                      inputMode="numeric"
                      maxLength={4}
                      className="form-control" 
                      placeholder="Ej: 9351" 
                      value={cardLast4}
                      onChange={e => setCardLast4(e.target.value.replace(/\D/g, '').slice(0, 4))}
                    />
                  </div>
                  <div className="form-group">
                    <label>Límite de Crédito (Cupo Total COP)</label>
                    <input 
                      type="number" 
                      className="form-control" 
                      placeholder="Ej: 5000000" 
                      value={cardLimit}
                      onChange={e => setCardLimit(e.target.value)}
                      required
                    />
                  </div>
                  <div className="form-group">
                    <label>Cupo Utilizado Actual (Deuda Actual COP)</label>
                    <input 
                      type="number" 
                      className="form-control" 
                      placeholder="Ej: 450000 (Opcional)" 
                      value={cardBalance}
                      onChange={e => setCardBalance(e.target.value)}
                    />
                  </div>
                  <div className="form-row">
                    <div className="form-group">
                      <label>Día de Corte</label>
                      <input 
                        type="number" 
                        min="1" max="31" 
                        className="form-control" 
                        placeholder="Ej: 15" 
                        value={cardCutoff}
                        onChange={e => setCardCutoff(e.target.value)}
                      />
                    </div>
                    <div className="form-group">
                      <label>Día de Pago</label>
                      <input 
                        type="number" 
                        min="1" max="31" 
                        className="form-control" 
                        placeholder="Ej: 5" 
                        value={cardPayment}
                        onChange={e => setCardPayment(e.target.value)}
                      />
                    </div>
                  </div>
                  <button type="submit" className="btn btn-primary" style={{ width: '100%', marginTop: '10px' }}>
                    Crear Tarjeta
                  </button>
                </form>
              )}

              {activeTab === 'vehicle' && (
                <form onSubmit={handleVehicleSubmit}>
                  <div className="form-group">
                    <label>Nombre del Crédito</label>
                    <input 
                      type="text" 
                      className="form-control" 
                      placeholder="Ej: Crédito Chevrolet tracker, Moto..." 
                      value={vehName}
                      onChange={e => setVehName(e.target.value)}
                      required
                    />
                  </div>
                  <div className="form-row">
                    <div className="form-group">
                      <label>Monto Total Financiado</label>
                      <input 
                        type="number" 
                        className="form-control" 
                        placeholder="Ej: 40000000" 
                        value={vehTotal}
                        onChange={e => setVehTotal(e.target.value)}
                        required
                      />
                    </div>
                    <div className="form-group">
                      <label>Saldo Pendiente Actual</label>
                      <input 
                        type="number" 
                        className="form-control" 
                        placeholder="Ej: 35000000" 
                        value={vehBalance}
                        onChange={e => setVehBalance(e.target.value)}
                        required
                      />
                    </div>
                  </div>
                  <div className="form-row">
                    <div className="form-group">
                      <label>Cuota Mensual (COP)</label>
                      <input 
                        type="number" 
                        className="form-control" 
                        placeholder="Ej: 600000" 
                        value={vehQuota}
                        onChange={e => setVehQuota(e.target.value)}
                        required
                      />
                    </div>
                    <div className="form-group">
                      <label>Tasa Interés Anual (%)</label>
                      <input 
                        type="number" 
                        step="0.01" 
                        className="form-control" 
                        placeholder="Ej: 14.5" 
                        value={vehRate}
                        onChange={e => setVehRate(e.target.value)}
                      />
                    </div>
                  </div>
                  <button type="submit" className="btn btn-primary" style={{ width: '100%', marginTop: '10px' }}>
                    Crear Crédito de Vehículo
                  </button>
                </form>
              )}

              {activeTab === 'friends' && (
                <form onSubmit={handleFriendSubmit}>
                  <div className="form-group">
                    <label>Nombre del Amigo / Conocido</label>
                    <input 
                      type="text" 
                      className="form-control" 
                      placeholder="Ej: Juan Pérez, Carlos..." 
                      value={friendName}
                      onChange={e => setFriendName(e.target.value)}
                      required
                    />
                  </div>
                  <div className="form-group">
                    <label>Tipo de Cuenta</label>
                    <select 
                      className="form-control"
                      value={friendType}
                      onChange={e => setFriendType(e.target.value)}
                    >
                      <option value="por_cobrar">Cuentas por Cobrar (Me debe dinero)</option>
                      <option value="por_pagar">Cuentas por Pagar (Le debo dinero)</option>
                    </select>
                  </div>
                  <div className="form-group">
                    <label>Monto de la Deuda (COP)</label>
                    <input 
                      type="number" 
                      className="form-control" 
                      placeholder="Ej: 150000" 
                      value={friendBalance}
                      onChange={e => setFriendBalance(e.target.value)}
                      required
                    />
                  </div>
                  <button type="submit" className="btn btn-primary" style={{ width: '100%', marginTop: '10px' }}>
                    Agregar Registro
                  </button>
                </form>
              )}
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
