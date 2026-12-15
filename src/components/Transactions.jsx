import { Fragment, useState } from 'react';
import { Plus, Search, Filter, Trash2, Calendar, ArrowUpRight, ArrowDownLeft, ArrowDownRight, Upload, Sparkles, CheckCircle, RefreshCw, ChevronDown, ChevronUp, Receipt, Pencil, Check, X } from 'lucide-react';
import { parseDocumentWithGemini } from '../services/aiParser';
import { isDuplicateTransaction, getLocalDateISO } from '../utils/financialMath';

export default function Transactions({ 
  transactions, 
  cards, 
  onAddTransaction, 
  onUpdateTransaction,
  onRemoveTransaction,
  geminiApiKey,
  financialState
}) {
  
  // Form state
  const [type, setType] = useState('expense');
  const [amount, setAmount] = useState('');
  const [category, setCategory] = useState('Alimentación');
  const [description, setDescription] = useState('');
  const [date, setDate] = useState(getLocalDateISO());
  const [selectedCard, setSelectedCard] = useState('');
  const [installments, setInstallments] = useState(1);
  const [interestRate, setInterestRate] = useState(0);

  // Filters state
  const [searchTerm, setSearchTerm] = useState('');
  const [filterType, setFilterType] = useState('all');
  const [filterCategory, setFilterCategory] = useState('all');
  const [expandedTxIds, setExpandedTxIds] = useState({});
  const [editingTxId, setEditingTxId] = useState(null);
  const [editDraft, setEditDraft] = useState({ date: '', description: '', category: 'Otros' });

  const toggleExpandTx = (rowKey) => {
    setExpandedTxIds(prev => ({ ...prev, [rowKey]: !prev[rowKey] }));
  };

  const startEditTx = (tx) => {
    setEditingTxId(tx.id);
    setEditDraft({
      date: tx.date || '',
      description: tx.description || '',
      category: tx.category || 'Otros'
    });
  };

  const cancelEditTx = () => {
    setEditingTxId(null);
  };

  const saveEditTx = (id) => {
    if (onUpdateTransaction) {
      onUpdateTransaction(id, editDraft);
    }
    setEditingTxId(null);
  };

  // Scanner state
  const [activeMode, setActiveMode] = useState('manual'); // 'manual' or 'ai_scan'
  const [selectedFile, setSelectedFile] = useState(null);
  const [fileBase64, setFileBase64] = useState('');
  const [fileText, setFileText] = useState('');
  const [isTextFile, setIsTextFile] = useState(false);
  const [mimeType, setMimeType] = useState('');
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState('');
  const [previewTransactions, setPreviewTransactions] = useState([]);
  const [ignorePayments, setIgnorePayments] = useState(false);

  // Handlers
  const handleFileChange = (e) => {
    const file = e.target.files[0];
    if (!file) return;

    setSelectedFile(file);
    setScanError('');
    setPreviewTransactions([]);

    // Verificar si el PDF está protegido con contraseña
    if (file.type === 'application/pdf' || file.name.endsWith('.pdf')) {
      const checkReader = new FileReader();
      checkReader.onload = (checkEvent) => {
        const data = new Uint8Array(checkEvent.target.result);
        let pdfHeader = '';
        for (let i = 0; i < Math.min(data.length, 8192); i++) {
          pdfHeader += String.fromCharCode(data[i]);
        }
        const isEncrypted = /\/Encrypt\s*\d+\s+\d+\s+R/.test(pdfHeader) || pdfHeader.includes('/Encrypt');
        if (isEncrypted) {
          setScanError("⚠️ El archivo PDF está protegido con contraseña (encriptado). Aura no puede leer documentos protegidos. Por favor, remueve la contraseña del PDF antes de cargarlo, o sube una captura de pantalla/imagen del documento.");
        }
      };
      checkReader.readAsArrayBuffer(file);
    }

    const reader = new FileReader();
    const isText = file.name.endsWith('.csv') || file.name.endsWith('.txt');
    setIsTextFile(isText);

    let typeOfFile = file.type;
    if (!typeOfFile) {
      if (file.name.endsWith('.pdf')) typeOfFile = 'application/pdf';
      else if (file.name.endsWith('.png')) typeOfFile = 'image/png';
      else if (file.name.endsWith('.jpg') || file.name.endsWith('.jpeg')) typeOfFile = 'image/jpeg';
      else if (file.name.endsWith('.webp')) typeOfFile = 'image/webp';
      else if (file.name.endsWith('.csv')) typeOfFile = 'text/csv';
      else if (file.name.endsWith('.txt')) typeOfFile = 'text/plain';
    }
    setMimeType(typeOfFile);

    reader.onload = (event) => {
      if (isText) {
        setFileText(event.target.result);
      } else {
        const dataUrl = event.target.result;
        const base64 = dataUrl.split(',')[1];
        setFileBase64(base64);
      }
    };

    if (isText) {
      reader.readAsText(file);
    } else {
      reader.readAsDataURL(file);
    }
  };

  const handleScanDocument = async () => {
    if (!selectedFile || scanning) return;
    if (scanError && scanError.includes("protegido")) return;
    
    if (!geminiApiKey) {
      setScanError("⚠️ Por favor configura tu clave de Gemini API en la pestaña Ajustes para poder escanear con IA.");
      return;
    }

    setScanning(true);
    setScanError('');

    try {
      const dataToSend = isTextFile ? fileText : fileBase64;
      const extracted = await parseDocumentWithGemini(dataToSend, mimeType, isTextFile, geminiApiKey, financialState);
      
      if (extracted && extracted.length > 0) {
        setPreviewTransactions(extracted.map((tx, idx) => {
          const isDuplicate = isDuplicateTransaction(tx, transactions, cards);
          return {
            ...tx,
            id: Date.now().toString() + idx,
            isDuplicate,
            checked: isDuplicate ? false : (ignorePayments ? (tx.type !== 'card_payment' && tx.type !== 'loan_payment') : true)
          };
        }));
      } else {
        setScanError("No se encontraron transacciones en el documento. Asegúrate de que los montos e ingresos/gastos estén legibles.");
      }
    } catch (err) {
      console.error(err);
      setScanError(err.message || "Error al procesar el archivo. Intenta con otra imagen o PDF.");
    } finally {
      setScanning(false);
    }
  };

  const handleImportTransactions = () => {
    const selectedTxs = previewTransactions.filter(t => t.checked);
    if (selectedTxs.length === 0) return;

    selectedTxs.forEach(t => {
      onAddTransaction({
        id: Date.now().toString() + Math.random().toString(36).substr(2, 5),
        type: t.type,
        amount: t.amount,
        category: t.category || 'Otros',
        description: t.description || 'Gasto importado',
        date: t.date || getLocalDateISO(),
        targetName: t.targetName || '',
        installments: t.installments || 1,
        remainingInstallments: t.remainingInstallments,
        interestRate: t.interestRate || 0
      });
    });

    setSelectedFile(null);
    setPreviewTransactions([]);
    alert(`¡Se importaron ${selectedTxs.length} transacciones correctamente!`);
  };

  // Format Helper
  const formatMoney = (val) => new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 }).format(val);

  const handleSubmit = (e) => {
    e.preventDefault();
    if (!amount || parseFloat(amount) <= 0 || !description) return;

    const isCard = type === 'expense' && selectedCard !== '';
    const isPayment = type === 'card_payment' || type === 'loan_payment';

    const candidateTx = {
      type,
      amount: parseFloat(amount),
      category: type === 'income' ? 'Ingresos' : (isPayment ? 'Servicios' : category),
      description,
      date,
      targetName: (type === 'expense' || isPayment) ? selectedCard : '',
      installments: isCard ? parseInt(installments, 10) : 1,
      interestRate: isCard ? parseFloat(interestRate) : 0
    };

    if (isDuplicateTransaction(candidateTx, transactions, cards)) {
      const confirmAdd = window.confirm("Esta transacción parece estar duplicada (mismo concepto, monto y fecha aproximada). ¿Deseas registrarla de todas formas?");
      if (!confirmAdd) return;
    }

    onAddTransaction({
      id: Date.now().toString(),
      ...candidateTx
    });

    // Reset Form
    setAmount('');
    setDescription('');
    setSelectedCard('');
    setInstallments(1);
    setInterestRate(0);
  };

  // Filtered transactions
  const filteredTransactions = transactions.filter(t => {
    const q = searchTerm.toLowerCase();
    const matchesItems = Array.isArray(t.items) && t.items.some(item =>
      (item?.name || '').toLowerCase().includes(q)
    );
    const matchesSearch = t.description.toLowerCase().includes(q) || 
                          t.category.toLowerCase().includes(q) ||
                          matchesItems;
    const matchesType = filterType === 'all' || t.type === filterType;
    const matchesCategory = filterCategory === 'all' || t.category === filterCategory;
    
    return matchesSearch && matchesType && matchesCategory;
  });

  return (
    <div style={{ animation: 'slideIn 0.3s cubic-bezier(0.4, 0, 0.2, 1)' }} className="dashboard-grid">
      
      {/* Lado Izquierdo: Formulario Manual vs Escáner IA */}
      <div className="glass-card" style={{ height: 'fit-content' }}>
        <div style={{ display: 'flex', gap: '8px', marginBottom: '20px' }}>
          <button 
            type="button" 
            className={`btn ${activeMode === 'manual' ? 'btn-primary' : ''}`}
            style={{ flex: 1, padding: '8px', fontSize: '13px' }}
            onClick={() => setActiveMode('manual')}
          >
            Registro Manual
          </button>
          <button 
            type="button" 
            className={`btn ${activeMode === 'ai_scan' ? 'btn-primary' : ''}`}
            style={{ flex: 1, padding: '8px', fontSize: '13px', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px' }}
            onClick={() => setActiveMode('ai_scan')}
          >
            <Sparkles size={14} /> Escanear con IA
          </button>
        </div>

        {activeMode === 'manual' ? (
          <>
            <h3 style={{ marginBottom: '20px', display: 'flex', alignItems: 'center', gap: '8px' }}>
              <Plus size={18} color="var(--color-teal)" />
              Registrar Movimiento Manual
            </h3>
            <form onSubmit={handleSubmit}>
              <div className="form-group">
                <label>Tipo de Operación</label>
                <select 
                  className="form-control"
                  value={type}
                  onChange={(e) => {
                    setType(e.target.value);
                    setSelectedCard('');
                    setDescription('');
                  }}
                >
                  <option value="expense">Gasto</option>
                  <option value="income">Ingreso</option>
                  <option value="card_payment">Pago de Tarjeta de Crédito</option>
                  <option value="loan_payment">Pago de Crédito de Vehículo</option>
                </select>
              </div>

              <div className="form-group">
                <label>Monto (COP)</label>
                <input 
                  type="number" 
                  className="form-control"
                  placeholder="Ej: 25000"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  required
                />
              </div>

              {type === 'expense' && (
                <>
                  <div className="form-group">
                    <label>Categoría</label>
                    <select 
                      className="form-control"
                      value={category}
                      onChange={(e) => setCategory(e.target.value)}
                    >
                      <option value="Alimentación">Alimentación (mercado)</option>
                      <option value="Salidas">Salidas (restaurantes / cafés)</option>
                      <option value="Transporte">Transporte</option>
                      <option value="Entretenimiento">Entretenimiento</option>
                      <option value="Servicios">Servicios</option>
                      <option value="Compras">Compras</option>
                      <option value="Salud">Salud</option>
                      <option value="Educación">Educación</option>
                      <option value="Otros">Otros</option>
                    </select>
                  </div>

                  <div className="form-group">
                    <label>Método de Pago (Cargar a)</label>
                    <select 
                      className="form-control"
                      value={selectedCard}
                      onChange={(e) => setSelectedCard(e.target.value)}
                    >
                      <option value="">Saldo Disponible (Efectivo/Débito)</option>
                      {cards.map((card, idx) => (
                        <option key={idx} value={card.name}>
                          Tarjeta de Crédito: {card.name} (Cupo disp: {formatMoney(card.limit - card.balance)})
                        </option>
                      ))}
                    </select>
                  </div>

                  {selectedCard !== '' && (
                    <div className="form-row" style={{ animation: 'slideIn 0.2s ease-out' }}>
                      <div className="form-group">
                        <label>Diferir a cuotas</label>
                        <input 
                          type="number" 
                          min="1" 
                          className="form-control" 
                          value={installments}
                          onChange={(e) => setInstallments(e.target.value)}
                          required
                        />
                      </div>
                      <div className="form-group">
                        <label>Interés mensual %</label>
                        <input 
                          type="number" 
                          step="0.01" 
                          min="0" 
                          className="form-control" 
                          placeholder="Ej: 1.8"
                          value={interestRate}
                          onChange={(e) => setInterestRate(e.target.value)}
                          required
                        />
                      </div>
                    </div>
                  )}
                </>
              )}

              {type === 'card_payment' && (
                <div className="form-group" style={{ animation: 'slideIn 0.2s ease-out' }}>
                  <label>Selecciona la Tarjeta a Pagar</label>
                  <select 
                    className="form-control"
                    value={selectedCard}
                    onChange={(e) => {
                      setSelectedCard(e.target.value);
                      if (e.target.value) {
                        setDescription(`Pago Tarjeta: ${e.target.value}`);
                      }
                    }}
                    required
                  >
                    <option value="">-- Seleccionar Tarjeta --</option>
                    {cards.map((card, idx) => (
                      <option key={idx} value={card.name}>
                        {card.name} (Deuda actual: {formatMoney(card.balance)})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {type === 'loan_payment' && (
                <div className="form-group" style={{ animation: 'slideIn 0.2s ease-out' }}>
                  <label>Selecciona el Crédito a Abonar</label>
                  <select 
                    className="form-control"
                    value={selectedCard}
                    onChange={(e) => {
                      setSelectedCard(e.target.value);
                      if (e.target.value) {
                        setDescription(`Pago Crédito: ${e.target.value}`);
                      }
                    }}
                    required
                  >
                    <option value="">-- Seleccionar Crédito --</option>
                    {(financialState?.vehicleLoans || []).map((loan, idx) => (
                      <option key={idx} value={loan.name}>
                        {loan.name} (Saldo: {formatMoney(loan.balance)})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="form-group">
                <label>Concepto / Descripción</label>
                <input 
                  type="text" 
                  className="form-control"
                  placeholder="Ej: Almuerzo ejecutivo, Pago nómina..."
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  required
                />
              </div>

              <div className="form-group">
                <label>Fecha</label>
                <input 
                  type="date" 
                  className="form-control"
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                  required
                />
              </div>

              <button type="submit" className="btn btn-primary" style={{ width: '100%', marginTop: '10px' }}>
                Registrar Movimiento
              </button>
            </form>
          </>
        ) : (
          <>
            <h3 style={{ marginBottom: '20px', display: 'flex', alignItems: 'center', gap: '8px' }}>
              <Sparkles size={18} color="var(--color-teal)" />
              Escanear Factura o Extracto
            </h3>
            
            <div className="form-group" style={{ 
              textAlign: 'center', 
              border: '2px dashed rgba(0, 242, 254, 0.2)', 
              padding: '30px 20px', 
              borderRadius: '12px', 
              cursor: 'pointer', 
              background: 'rgba(255,255,255,0.01)', 
              position: 'relative',
              transition: 'all 0.2s'
            }}>
              <input 
                type="file" 
                accept="image/*,application/pdf,.csv,.txt"
                onChange={handleFileChange} 
                style={{ position: 'absolute', top: 0, left: 0, width: '100%', height: '100%', opacity: 0, cursor: 'pointer' }}
              />
              <Upload size={36} color="var(--color-teal)" style={{ margin: '0 auto 12px', opacity: 0.8 }} />
              {selectedFile ? (
                <div>
                  <strong style={{ fontSize: '13.5px', color: 'var(--text-main)' }}>{selectedFile.name}</strong>
                  <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '4px' }}>
                    {(selectedFile.size / 1024).toFixed(1)} KB | Tipo: {selectedFile.type || 'Desconocido'}
                  </div>
                </div>
              ) : (
                <div>
                  <strong style={{ fontSize: '13.5px', display: 'block', marginBottom: '4px', color: 'var(--text-main)' }}>Arrastra o selecciona tu archivo</strong>
                  <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>Soporta fotos (JPG/PNG), PDF, CSV o TXT</span>
                </div>
              )}
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '14px', marginBottom: '12px', fontSize: '12px', color: 'var(--text-muted)' }}>
              <input 
                type="checkbox" 
                id="ignore-payments-toggle"
                checked={ignorePayments} 
                onChange={(e) => setIgnorePayments(e.target.checked)}
                style={{ cursor: 'pointer' }}
              />
              <label htmlFor="ignore-payments-toggle" style={{ cursor: 'pointer', userSelect: 'none', color: 'var(--text-muted)' }}>
                Desmarcar abonos y pagos de deuda por defecto
              </label>
            </div>

            {selectedFile && (
              <button 
                type="button" 
                className="btn btn-primary" 
                style={{ width: '100%', marginTop: '10px', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px' }}
                onClick={handleScanDocument}
                disabled={scanning || (scanError && scanError.includes("protegido"))}
              >
                {scanning ? (
                  <>
                    <RefreshCw size={15} style={{ animation: 'spin 1.5s linear infinite' }} /> Aura está leyendo tu documento...
                  </>
                ) : (
                  <>
                    <Sparkles size={15} /> Analizar con Aura IA
                  </>
                )}
              </button>
            )}

            {scanError && (
              <div style={{ marginTop: '15px', padding: '10px 14px', background: 'rgba(239, 68, 68, 0.08)', border: '1px solid rgba(239, 68, 68, 0.2)', borderRadius: '10px', fontSize: '12.5px', color: 'var(--color-red)' }}>
                {scanError}
              </div>
            )}

            {previewTransactions.length > 0 && (
              <div style={{ marginTop: '25px', borderTop: '1px solid var(--card-border)', paddingTop: '15px' }}>
                <h4 style={{ fontSize: '13.5px', display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '15px', color: 'var(--color-green)' }}>
                  <CheckCircle size={16} /> Movimientos Detectados por la IA
                </h4>
                
                <div style={{ display: 'grid', gap: '8px', maxHeight: '250px', overflowY: 'auto', paddingRight: '4px', marginBottom: '15px' }}>
                  {previewTransactions.map((tx, idx) => (
                    <div key={tx.id || idx} style={{ display: 'flex', gap: '10px', alignItems: 'flex-start', padding: '10px 12px', background: 'rgba(255,255,255,0.02)', border: '1px solid var(--card-border)', borderRadius: '8px', fontSize: '12.5px' }}>
                      <input 
                        type="checkbox" 
                        checked={tx.checked} 
                        onChange={(e) => {
                          setPreviewTransactions(prev => prev.map(item => item.id === tx.id ? { ...item, checked: e.target.checked } : item));
                        }} 
                        style={{ marginTop: '3px', cursor: 'pointer' }}
                      />
                      <div style={{ flex: 1 }}>
                        <div className="flex-between" style={{ gap: '8px' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                            <strong style={{ color: 'var(--text-main)' }}>{tx.description}</strong>
                            {tx.isDuplicate && (
                              <span style={{ 
                                display: 'inline-flex', 
                                alignItems: 'center', 
                                padding: '2px 6px', 
                                background: 'rgba(245, 158, 11, 0.15)', 
                                border: '1px solid rgba(245, 158, 11, 0.3)', 
                                borderRadius: '4px', 
                                fontSize: '10px', 
                                fontWeight: '600', 
                                color: '#f59e0b' 
                              }}>
                                Ya registrado
                              </span>
                            )}
                          </div>
                          <span style={{ fontWeight: '700', color: tx.type === 'income' ? 'var(--color-green)' : 'var(--color-red)' }}>
                            {formatMoney(tx.amount)}
                          </span>
                        </div>
                        <div style={{ display: 'flex', gap: '8px', marginTop: '4px', fontSize: '11px', color: 'var(--text-muted)', flexWrap: 'wrap' }}>
                          <span>Mes: {tx.date.substring(0, 7)}</span>
                          <span>Cat: {tx.category}</span>
                          {tx.targetName && <span style={{ color: 'var(--color-purple)' }}>{tx.targetName}</span>}
                          {tx.installments > 1 && <span>({tx.installments} cuotas)</span>}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>

                <button 
                  type="button" 
                  className="btn btn-primary" 
                  style={{ width: '100%', background: 'var(--grad-green)' }}
                  onClick={handleImportTransactions}
                >
                  Confirmar e Importar {previewTransactions.filter(t => t.checked).length} Movimientos
                </button>
              </div>
            )}
          </>
        )}
      </div>

      {/* Lado Derecho: Historial */}
      <div className="glass-card">
        <h3 style={{ marginBottom: '20px' }}>Historial de Movimientos</h3>

        <div className="transaction-filters-grid">
          <div style={{ position: 'relative' }}>
            <Search size={16} style={{ position: 'absolute', left: '10px', top: '12px', color: 'var(--text-muted)' }} />
            <input 
              type="text" 
              className="form-control"
              style={{ paddingLeft: '32px' }}
              placeholder="Buscar por descripción..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
            />
          </div>

          <div style={{ position: 'relative' }}>
            <Filter size={14} style={{ position: 'absolute', left: '10px', top: '13px', color: 'var(--text-muted)' }} />
            <select 
              className="form-control"
              style={{ paddingLeft: '28px' }}
              value={filterType}
              onChange={(e) => setFilterType(e.target.value)}
            >
              <option value="all">Tipos</option>
              <option value="expense">Gasto</option>
              <option value="income">Ingreso</option>
              <option value="card_payment">Pago Tarjeta</option>
              <option value="loan_payment">Pago Vehículo</option>
              <option value="housing_payment">Cuota inicial vivienda</option>
              <option value="friend_lend">Préstamo dado</option>
              <option value="friend_borrow">Deuda recibida</option>
              <option value="friend_payback">Abono deuda</option>
              <option value="friend_receive_payback">Cobro deuda</option>
            </select>
          </div>

          <select 
            className="form-control"
            value={filterCategory}
            onChange={(e) => setFilterCategory(e.target.value)}
          >
            <option value="all">Categorías</option>
            <option value="Alimentación">Alimentación</option>
            <option value="Salidas">Salidas</option>
            <option value="Transporte">Transporte</option>
            <option value="Entretenimiento">Entretenimiento</option>
            <option value="Servicios">Servicios</option>
            <option value="Compras">Compras</option>
            <option value="Salud">Salud</option>
            <option value="Educación">Educación</option>
            <option value="Ingresos">Ingresos</option>
            <option value="Otros">Otros</option>
          </select>
        </div>

        {filteredTransactions.length === 0 ? (
          <div style={{ padding: '60px 0', textAlign: 'center', color: 'var(--text-muted)' }}>
            No se encontraron movimientos con los filtros aplicados.
          </div>
        ) : (
          <div className="table-container">
            <table>
              <thead>
                <tr>
                  <th>Fecha</th>
                  <th>Descripción</th>
                  <th>Categoría</th>
                  <th>Monto</th>
                  <th>Cuenta/Método</th>
                  <th style={{ width: '74px' }}></th>
                </tr>
              </thead>
              <tbody>
                {filteredTransactions.map((tx, idx) => {
                  const rowKey = tx.id || idx;
                  const items = Array.isArray(tx.items) ? tx.items : [];
                  const hasItems = items.length > 0;
                  const isExpanded = Boolean(expandedTxIds[rowKey]);
                  const isEditing = editingTxId !== null && editingTxId === tx.id;
                  return (
                    <Fragment key={rowKey}>
                      <tr>
                        <td style={{ whiteSpace: 'nowrap' }}>
                          {isEditing ? (
                            <input
                              type="date"
                              className="form-control"
                              style={{ padding: '4px 6px', fontSize: '12.5px', width: '132px' }}
                              value={editDraft.date}
                              onChange={(e) => setEditDraft(prev => ({ ...prev, date: e.target.value }))}
                            />
                          ) : (
                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                              <Calendar size={14} color="var(--text-muted)" />
                              {tx.date}
                            </div>
                          )}
                        </td>
                        <td>
                          {isEditing ? (
                            <input
                              type="text"
                              className="form-control"
                              style={{ padding: '5px 8px', fontSize: '13px', minWidth: '160px' }}
                              value={editDraft.description}
                              onChange={(e) => setEditDraft(prev => ({ ...prev, description: e.target.value }))}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') saveEditTx(tx.id);
                                if (e.key === 'Escape') cancelEditTx();
                              }}
                              autoFocus
                            />
                          ) : (
                            <>
                              <div style={{ fontWeight: '500' }}>
                                {tx.description}
                                {tx.type === 'housing_payment' && tx.fundingSource === 'external' && (
                                  <span style={{ fontSize: '11px', color: 'var(--text-muted)', marginLeft: '8px' }}>(cesantías / externo: no afecta el saldo)</span>
                                )}
                                {tx.installments > 1 && (
                                  <span style={{ fontSize: '11px', color: 'var(--color-purple)', marginLeft: '8px', fontWeight: 'bold' }}>
                                    ({tx.installments} cuotas {tx.interestRate > 0 ? `@ ${tx.interestRate}%` : ''})
                                  </span>
                                )}
                              </div>
                              {hasItems && (
                                <button
                                  type="button"
                                  onClick={() => toggleExpandTx(rowKey)}
                                  aria-expanded={isExpanded}
                                  style={{
                                    marginTop: '5px',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '4px',
                                    padding: '2px 8px',
                                    fontSize: '11px',
                                    fontWeight: '500',
                                    color: 'var(--color-purple)',
                                    background: 'rgba(139, 92, 246, 0.1)',
                                    border: '1px solid rgba(139, 92, 246, 0.25)',
                                    borderRadius: '999px',
                                    cursor: 'pointer'
                                  }}
                                >
                                  <Receipt size={11} />
                                  {isExpanded ? 'Ocultar detalle' : `Detalle (${items.length} ${items.length === 1 ? 'ítem' : 'ítems'})`}
                                  {isExpanded ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                                </button>
                              )}
                            </>
                          )}
                        </td>
                        <td>
                          {isEditing ? (
                            <select
                              className="form-control"
                              style={{ padding: '4px 6px', fontSize: '12.5px', minWidth: '126px' }}
                              value={editDraft.category}
                              onChange={(e) => setEditDraft(prev => ({ ...prev, category: e.target.value }))}
                            >
                              <option value="Alimentación">Alimentación</option>
                              <option value="Salidas">Salidas</option>
                              <option value="Transporte">Transporte</option>
                              <option value="Entretenimiento">Entretenimiento</option>
                              <option value="Servicios">Servicios</option>
                              <option value="Compras">Compras</option>
                              <option value="Salud">Salud</option>
                              <option value="Educación">Educación</option>
                              <option value="Vivienda">Vivienda</option>
                              <option value="Ingresos">Ingresos</option>
                              <option value="Otros">Otros</option>
                            </select>
                          ) : (
                            <span className={`badge badge-${(tx.type === 'income' || tx.type === 'friend_receive_payback') ? 'income' : (tx.type === 'card_payment' || tx.type === 'loan_payment' || tx.type === 'friend_payback' || tx.type === 'housing_payment') ? 'payment' : 'expense'}`}>
                              {tx.category}
                            </span>
                          )}
                        </td>
                        <td>
                          <div style={{ 
                            fontWeight: '600', 
                            display: 'flex', 
                            alignItems: 'center', 
                            gap: '4px',
                            color: (tx.type === 'income' || tx.type === 'friend_receive_payback') ? 'var(--color-green)' : 'var(--color-red)'
                          }}>
                            {(tx.type === 'income' || tx.type === 'friend_receive_payback') ? (
                              <ArrowUpRight size={14} />
                            ) : (
                              <ArrowDownRight size={14} />
                            )}
                            {formatMoney(tx.amount)}
                          </div>
                        </td>
                        <td>
                          <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
                            {tx.targetName ? `Tarjeta: ${tx.targetName}` : 'Efectivo / Débito'}
                          </span>
                        </td>
                        <td>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                            {isEditing ? (
                              <>
                                <Check
                                  size={16}
                                  title="Guardar cambios"
                                  style={{ cursor: 'pointer', color: 'var(--color-green)' }}
                                  onClick={() => saveEditTx(tx.id)}
                                />
                                <X
                                  size={16}
                                  title="Cancelar"
                                  style={{ cursor: 'pointer', color: 'var(--text-muted)' }}
                                  onClick={cancelEditTx}
                                />
                              </>
                            ) : (
                              <>
                                {tx.id && onUpdateTransaction && (
                                  <Pencil
                                    size={14}
                                    title="Editar categoría o descripción"
                                    style={{ cursor: 'pointer', color: 'var(--text-muted)' }}
                                    onClick={() => startEditTx(tx)}
                                  />
                                )}
                                <Trash2 
                                  size={15} 
                                  title="Eliminar movimiento"
                                  style={{ cursor: 'pointer', color: 'var(--color-red)', opacity: 0.7 }}
                                  onClick={() => onRemoveTransaction(tx.id || idx)}
                                />
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                      {hasItems && isExpanded && (
                        <tr>
                          <td colSpan={6} style={{ padding: '0 14px 12px 14px', borderTop: 'none' }}>
                            <div style={{
                              background: 'rgba(255, 255, 255, 0.03)',
                              border: '1px solid var(--card-border)',
                              borderRadius: '10px',
                              padding: '10px 14px',
                              fontSize: '12px'
                            }}>
                              <div style={{ fontSize: '12px', color: 'var(--text-muted)', marginBottom: '6px', fontWeight: '500' }}>
                                Productos en factura o pedido
                              </div>
                              <div style={{ display: 'grid', gap: '4px' }}>
                                {items.map((item, i) => (
                                  <div key={i} className="flex-between" style={{ gap: '12px', padding: '3px 0', borderBottom: i < items.length - 1 ? '1px solid rgba(255,255,255,0.04)' : 'none' }}>
                                    <span style={{ color: 'var(--text-main)' }}>
                                      {item.qty && item.qty !== 1 ? <strong style={{ color: 'var(--text-muted)', marginRight: '6px' }}>{item.qty}×</strong> : null}
                                      {item.name}
                                    </span>
                                    {item.price > 0 && (
                                      <span style={{ color: 'var(--text-muted)', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
                                        {formatMoney(item.price)}
                                      </span>
                                    )}
                                  </div>
                                ))}
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
