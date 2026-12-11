import { useState, useEffect, useRef } from 'react';
import { Wallet, CreditCard, Users, Settings as SettingsIcon, MessageSquare, Bot } from 'lucide-react';
import Dashboard from './components/Dashboard';
import DebtsManager from './components/DebtsManager';
import Transactions from './components/Transactions';
import AiChat from './components/AiChat';
import IntegrationPanel from './components/IntegrationPanel';
import Settings from './components/Settings';
import { loadStateFromApi, saveStateToApi, getCurrentUser } from './services/apiSync';
import { calculateInstallmentPayment, getLocalDateISO } from './utils/financialMath';
import {
  applyTransaction,
  revertTransaction,
  mergeRemoteTransactions,
  upsertCardInList,
  upsertVehicleLoanInList
} from './utils/transactionEngine';

// Claves que versiones anteriores guardaban en el navegador. Los secretos ahora viven solo en la API.
const LEGACY_SECRET_KEYS = ['fin_cosmos_endpoint', 'fin_cosmos_key', 'fin_cosmos_user_id', 'fin_telegram_token', 'telegram_last_update_id'];

export default function App() {
  const [activeTab, setActiveTab] = useState('dashboard');
  const [initialLoadDone, setInitialLoadDone] = useState(false);
  const cosmosEtagRef = useRef(null);
  // true cuando la carga inicial desde la nube terminó (o no hay documento): habilita el autoguardado
  const [cloudReady, setCloudReady] = useState(false);
  // Estado de la sincronización con la API: loading | synced | saving | offline | unauthorized | error
  const [syncStatus, setSyncStatus] = useState({ status: 'loading', message: 'Conectando con la nube...', lastSyncedAt: null });
  const [currentUser, setCurrentUser] = useState(null);
  
  // Financial State
  const [balance, setBalance] = useState(0);
  const [transactions, setTransactions] = useState([]);
  const [cards, setCards] = useState([]);
  const [vehicleLoans, setVehicleLoans] = useState([]);
  const [friends, setFriends] = useState([]);
  const [fixedSalary, setFixedSalary] = useState(0);
  const [recurringBills, setRecurringBills] = useState([]);
  
  // Settings / Keys
  const [geminiApiKey, setGeminiApiKey] = useState('');

  // Chat History
  const [chatHistory, setChatHistory] = useState([]);

  // Último estado financiero conocido (incluye cambios aún no renderizados), para que varias
  // transacciones registradas en el mismo ciclo (p. ej. importación masiva) no se pisen entre sí.
  const financialRef = useRef({ balance: 0, transactions: [], cards: [], vehicleLoans: [], friends: [] });
  useEffect(() => {
    financialRef.current = { balance, transactions, cards, vehicleLoans, friends };
  }, [balance, transactions, cards, vehicleLoans, friends]);

  const commitFinancialState = (next) => {
    financialRef.current = next;
    setBalance(next.balance);
    setTransactions(next.transactions);
    setCards(next.cards);
    setVehicleLoans(next.vehicleLoans);
    setFriends(next.friends);
  };

  // 1. LOAD STATE FROM LOCALSTORAGE ON MOUNT & AUTO SYNC WITH COSMOS
  useEffect(() => {
    const localBalance = localStorage.getItem('fin_balance');
    const localTransactions = localStorage.getItem('fin_transactions');
    const localCards = localStorage.getItem('fin_cards');
    const localVehicles = localStorage.getItem('fin_vehicles');
    const localFriends = localStorage.getItem('fin_friends');
    const localGeminiKey = localStorage.getItem('fin_gemini_key');
    const localChatHistory = localStorage.getItem('fin_chat_history');
    const localFixedSalary = localStorage.getItem('fin_fixed_salary');
    
    // Borrar secretos que versiones anteriores dejaban en el navegador (clave de Cosmos, token del bot)
    LEGACY_SECRET_KEYS.forEach(k => localStorage.removeItem(k));

    if (localBalance) setBalance(parseFloat(localBalance));
    if (localTransactions) setTransactions(JSON.parse(localTransactions));
    if (localCards) setCards(JSON.parse(localCards));
    if (localVehicles) setVehicleLoans(JSON.parse(localVehicles));
    if (localFriends) setFriends(JSON.parse(localFriends));
    if (localGeminiKey) setGeminiApiKey(localGeminiKey);
    if (localChatHistory) setChatHistory(JSON.parse(localChatHistory));
    if (localFixedSalary) setFixedSalary(parseFloat(localFixedSalary));
    
    const localRecurringBills = localStorage.getItem('fin_recurring_bills');
    if (localRecurringBills) {
      setRecurringBills(JSON.parse(localRecurringBills));
    } else {
      const defaultBills = [
        { id: 'bill-arriendo', name: 'Arriendo / Alquiler', amount: 1200000, keyword: 'arriendo', category: 'Servicios' },
        { id: 'bill-luz', name: 'Servicios Públicos (Luz/Agua)', amount: 120000, keyword: 'luz', category: 'Servicios' },
        { id: 'bill-internet', name: 'Internet Claro / Movistar', amount: 110000, keyword: 'internet', category: 'Servicios' }
      ];
      setRecurringBills(defaultBills);
    }
    
    if (!localBalance && !localTransactions && !localCards && !localVehicles && !localFriends) {
      loadDemoData();
    }
    
    // Cargar los datos de la nube (API) al iniciar
    loadInitialDataFromCloud();
    getCurrentUser().then(setCurrentUser);

    setInitialLoadDone(true);
  }, []);

  // Carga inicial asíncrona desde la API (/api/state)
  const loadInitialDataFromCloud = async () => {
    setCloudReady(false);
    cosmosEtagRef.current = null;
    setSyncStatus({ status: 'loading', message: 'Conectando con la nube...', lastSyncedAt: null });
    const result = await loadStateFromApi();
    if (result.success) {
      cosmosEtagRef.current = result.etag || null;
      setBalance(result.state.balance);
      setTransactions(result.state.transactions);
      setCards(result.state.cards.map(c => ({ ...c, deferredPurchases: c.deferredPurchases || [] })));
      setVehicleLoans(result.state.vehicleLoans);
      setFriends(result.state.friends);
      if (result.state.fixedSalary !== undefined) setFixedSalary(result.state.fixedSalary);
      if (result.state.recurringBills) setRecurringBills(result.state.recurringBills);
      setCloudReady(true);
      setSyncStatus({ status: 'synced', message: 'Datos sincronizados con la nube.', lastSyncedAt: new Date().toISOString() });
    } else if (result.error === 'no_found') {
      setCloudReady(true);
      setSyncStatus({ status: 'synced', message: 'Sin datos previos en la nube: se creará el registro con tu próximo cambio.', lastSyncedAt: null });
    } else if (result.unauthorized) {
      setSyncStatus({ status: 'unauthorized', message: 'Tu sesión expiró o tu cuenta no tiene acceso. Inicia sesión de nuevo.', lastSyncedAt: null });
    } else {
      // Sin API (p. ej. `npm run dev` sin SWA) o error de red: modo local, sin autoguardado
      // para no sobrescribir la nube a ciegas.
      console.warn("No se pudo leer la nube; modo local:", result.error);
      setSyncStatus({ status: 'offline', message: 'Sin conexión con la nube: los cambios se guardan solo en este dispositivo.', lastSyncedAt: null });
    }
  };

  // 2. SAVE STATE TO LOCALSTORAGE WHEN IT CHANGES
  useEffect(() => {
    if (!initialLoadDone) return;
    localStorage.setItem('fin_balance', balance.toString());
  }, [balance, initialLoadDone]);

  useEffect(() => {
    if (!initialLoadDone) return;
    localStorage.setItem('fin_transactions', JSON.stringify(transactions));
  }, [transactions, initialLoadDone]);

  useEffect(() => {
    if (!initialLoadDone) return;
    localStorage.setItem('fin_cards', JSON.stringify(cards));
  }, [cards, initialLoadDone]);

  useEffect(() => {
    if (!initialLoadDone) return;
    localStorage.setItem('fin_vehicles', JSON.stringify(vehicleLoans));
  }, [vehicleLoans, initialLoadDone]);

  useEffect(() => {
    if (!initialLoadDone) return;
    localStorage.setItem('fin_friends', JSON.stringify(friends));
  }, [friends, initialLoadDone]);

  useEffect(() => {
    if (!initialLoadDone) return;
    localStorage.setItem('fin_gemini_key', geminiApiKey);
  }, [geminiApiKey, initialLoadDone]);

  useEffect(() => {
    if (!initialLoadDone) return;
    localStorage.setItem('fin_chat_history', JSON.stringify(chatHistory));
  }, [chatHistory, initialLoadDone]);

  useEffect(() => {
    if (!initialLoadDone) return;
    localStorage.setItem('fin_fixed_salary', fixedSalary.toString());
  }, [fixedSalary, initialLoadDone]);

  useEffect(() => {
    if (!initialLoadDone) return;
    localStorage.setItem('fin_recurring_bills', JSON.stringify(recurringBills));
  }, [recurringBills, initialLoadDone]);

  const markSynced = () => setSyncStatus({
    status: 'synced',
    message: 'Todos los cambios están guardados en la nube.',
    lastSyncedAt: new Date().toISOString()
  });

  // Sincronización automática de cambios con la nube vía /api/state (Debounced 1.2s)
  useEffect(() => {
    if (!initialLoadDone) return;

    // No guardar hasta que la carga inicial desde la nube termine: si no, un estado viejo de
    // localStorage podría sobrescribir (upsert sin etag) lo que se agregó desde otro proceso.
    if (!cloudReady) return;

    const timer = setTimeout(async () => {
      setSyncStatus(prev => ({ ...prev, status: 'saving', message: 'Guardando cambios...' }));
      const buildPayload = (fin) => ({
        balance: fin.balance,
        transactions: fin.transactions,
        cards: fin.cards,
        vehicleLoans: fin.vehicleLoans,
        friends: fin.friends,
        fixedSalary,
        recurringBills
      });
      try {
        const res = await saveStateToApi(buildPayload(financialRef.current), {
          etag: cosmosEtagRef.current
        });
        if (res.success) {
          cosmosEtagRef.current = res.etag || null;
          markSynced();
        } else if (res.unauthorized) {
          setSyncStatus({ status: 'unauthorized', message: 'Tu sesión expiró: inicia sesión de nuevo para guardar en la nube.', lastSyncedAt: null });
        } else if (res.conflict) {
          console.warn("Conflicto 412 al sincronizar; integrando cambios remotos...");
          const fresh = await loadStateFromApi();
          if (fresh.success) {
            cosmosEtagRef.current = fresh.etag || null;
            // Reaplica (con su efecto en saldos y tarjetas) las transacciones que solo existen en la nube.
            const { state: merged, mergedCount } = mergeRemoteTransactions(
              financialRef.current,
              fresh.state.transactions || []
            );
            if (mergedCount > 0) {
              commitFinancialState(merged);
            }
            const retryRes = await saveStateToApi(buildPayload(merged), { etag: cosmosEtagRef.current });
            if (retryRes.success) {
              cosmosEtagRef.current = retryRes.etag || null;
              markSynced();
            } else {
              console.error("No se pudo guardar tras integrar cambios remotos:", retryRes.error);
              setSyncStatus({ status: 'error', message: `No se pudo guardar: ${retryRes.error}`, lastSyncedAt: null });
            }
          } else {
            setSyncStatus({ status: 'error', message: `Conflicto al guardar y no se pudo recargar: ${fresh.error}`, lastSyncedAt: null });
          }
        } else {
          setSyncStatus({ status: 'error', message: `No se pudo guardar: ${res.error}`, lastSyncedAt: null });
        }
      } catch (err) {
        console.error("Auto-sync error:", err);
        setSyncStatus({ status: 'error', message: 'Error inesperado al guardar en la nube.', lastSyncedAt: null });
      }
    }, 1200);

    return () => clearTimeout(timer);
  }, [balance, transactions, cards, vehicleLoans, friends, fixedSalary, recurringBills, initialLoadDone, cloudReady]);

  // DEMO DATA SEEDER
  const loadDemoData = () => {
    const demoBalance = 2450000;
    const demoSalary = 3800000;
    const demoCards = [
      { 
        name: 'Visa Bancolombia', 
        limit: 4500000, 
        balance: Math.round((650000 / 6) * 5), 
        cutoffDay: 15, 
        paymentDay: 5,
        deferredPurchases: [
          {
            id: 'demo-deferred-1',
            description: 'Compra tiquetes aéreos',
            amount: 650000,
            installments: 6,
            remainingInstallments: 5,
            interestRate: 1.8,
            date: '2026-05-18'
          }
        ]
      },
      { 
        name: 'Mastercard Nubank', 
        limit: 2000000, 
        balance: 120000, 
        cutoffDay: 20, 
        paymentDay: 30,
        deferredPurchases: []
      }
    ];
    const demoVehicles = [
      { name: 'Crédito Chevrolet Tracker', totalAmount: 42000000, balance: 35400000, monthlyPayment: 680000, interestRate: 14.2 }
    ];
    const demoFriends = [
      { name: 'Juan Pérez', type: 'por_cobrar', balance: 150000 },
      { name: 'Carlos Gómez', type: 'por_pagar', balance: 80000 }
    ];
    const demoTransactions = [
      { id: '1', type: 'income', amount: 3800000, category: 'Ingresos', description: 'Pago Salario Fijo', date: '2026-05-15', targetName: '', installments: 1, interestRate: 0 },
      { id: '2', type: 'expense', amount: 150000, category: 'Alimentación', description: 'Mercado de la semana', date: '2026-05-16', targetName: '', installments: 1, interestRate: 0 },
      { id: '3', type: 'expense', amount: 650000, category: 'Otros', description: 'Compra tiquetes aéreos', date: '2026-05-18', targetName: 'Visa Bancolombia', installments: 6, interestRate: 1.8, deferredPurchaseId: 'demo-deferred-1' },
      { id: '4', type: 'expense', amount: 120000, category: 'Compras', description: 'Zapatos deportivos', date: '2026-05-19', targetName: 'Mastercard Nubank', installments: 1, interestRate: 0 },
      { id: '5', type: 'expense', amount: 45000, category: 'Transporte', description: 'Gasolina', date: '2026-05-20', targetName: '', installments: 1, interestRate: 0 },
      { id: '6', type: 'loan_payment', amount: 680000, category: 'Transporte', description: 'Pago cuota Crédito Vehículo: Chevrolet Tracker', date: '2026-05-22', targetName: 'Crédito Chevrolet Tracker', installments: 1, interestRate: 0 }
    ];
    const demoBills = [
      { id: 'bill-arriendo', name: 'Arriendo / Alquiler', amount: 1200000, keyword: 'arriendo', category: 'Servicios' },
      { id: 'bill-luz', name: 'Servicios Públicos (Luz/Agua)', amount: 120000, keyword: 'luz', category: 'Servicios' },
      { id: 'bill-internet', name: 'Internet Claro / Movistar', amount: 110000, keyword: 'internet', category: 'Servicios' }
    ];

    setBalance(demoBalance);
    setFixedSalary(demoSalary);
    setCards(demoCards);
    setVehicleLoans(demoVehicles);
    setFriends(demoFriends);
    setTransactions(demoTransactions);
    setRecurringBills(demoBills);
    
    setChatHistory([
      { sender: 'ai', text: '¡Hola! He cargado tus datos demo para que pruebes las deudas diferidas a cuotas.\n\nTienes un salario fijo configurado de $3.800.000 COP y una compra diferida en tu tarjeta Visa. ¿En qué te puedo asesorar hoy?' }
    ]);
  };

  const clearAllData = () => {
    setBalance(0);
    setFixedSalary(0);
    setTransactions([]);
    setCards([]);
    setVehicleLoans([]);
    setFriends([]);
    setChatHistory([]);
    setRecurringBills([]);
  };

  const importData = (importedState) => {
    setBalance(importedState.balance);
    setTransactions(importedState.transactions);
    setCards(importedState.cards.map(c => ({ ...c, deferredPurchases: c.deferredPurchases || [] })));
    setVehicleLoans(importedState.vehicleLoans);
    setFriends(importedState.friends);
    if (importedState.fixedSalary !== undefined) setFixedSalary(importedState.fixedSalary);
    if (importedState.chatHistory) setChatHistory(importedState.chatHistory);
    if (importedState.recurringBills) setRecurringBills(importedState.recurringBills);
  };


  // ADD / REMOVE TRANSACTIONS — lógica contable compartida con scripts/ (src/utils/transactionEngine.js)
  const handleAddTransaction = (tx) => {
    const result = applyTransaction(financialRef.current, tx);
    if (!result.ok) {
      console.warn(`Transacción no registrada (${result.reason}):`, tx);
      return;
    }
    commitFinancialState(result.state);
  };

  const handleRemoveTransaction = (id) => {
    const result = revertTransaction(financialRef.current, id);
    if (result.ok) {
      commitFinancialState(result.state);
    }
  };

  // CARD MANAGEMENT
  const handleAddCard = (newCard) => {
    const cleanLast4 = String(newCard.last4 || '').replace(/\D/g, '').slice(-4);
    const cardWithDeferred = {
      ...newCard,
      last4: cleanLast4.length === 4 ? cleanLast4 : '',
      deferredPurchases: newCard.deferredPurchases || []
    };
    setCards(prev => [...prev, cardWithDeferred]);
  };

  const handleUpdateCardLast4 = (cardName, last4) => {
    const cleanLast4 = String(last4 || '').replace(/\D/g, '').slice(-4);
    const normalized = cleanLast4.length === 4 ? cleanLast4 : '';
    setCards(prev => prev.map(c =>
      c.name === cardName ? { ...c, last4: normalized } : c
    ));
  };

  const handleUpsertCard = (cardData) => {
    let outcome = 'created';
    setCards(prev => {
      const res = upsertCardInList(prev, cardData);
      outcome = res.action;
      return res.cards;
    });
    return outcome;
  };

  const handleRemoveCard = (cardName) => {
    setCards(prev => prev.filter(c => c.name !== cardName));
  };

  const handlePayCard = (cardName, amount) => {
    handleAddTransaction({
      type: 'card_payment',
      amount,
      category: 'Servicios',
      description: `Pago Tarjeta: ${cardName}`,
      date: getLocalDateISO(),
      targetName: cardName,
      installments: 1,
      interestRate: 0
    });
  };

  // PROCESS MONTHLY CARD BILLING
  const handleProcessMonthlyBilling = (cardName, customMonth = null) => {
    const card = cards.find(c => c.name === cardName);
    if (!card) return;

    let totalPrincipalPaid = 0;
    let totalInterestPaid = 0;
    const updatedDeferredPurchases = [];

    (card.deferredPurchases || []).forEach(d => {
      const remaining = d.remainingInstallments;
      if (remaining > 0) {
        const details = calculateInstallmentPayment(d);
        totalPrincipalPaid += details.principal;
        totalInterestPaid += details.interest;

        const nextRemaining = remaining - 1;
        if (nextRemaining > 0) {
          updatedDeferredPurchases.push({
            ...d,
            remainingInstallments: nextRemaining
          });
        }
      }
    });

    const totalToPay = totalPrincipalPaid + totalInterestPaid;
    if (totalToPay <= 0) return;

    setBalance(prev => prev - totalToPay);
    setCards(prev => prev.map(c => {
      if (c.name.toLowerCase() === cardName.toLowerCase()) {
        const rawBalance = c.balance - totalPrincipalPaid;
        const newBalance = (updatedDeferredPurchases.length === 0 && rawBalance < 1) || Math.abs(rawBalance) < 0.01
          ? 0
          : Math.max(0, Math.round(rawBalance * 100) / 100);

        return {
          ...c,
          balance: newBalance,
          deferredPurchases: updatedDeferredPurchases
        };
      }
      return c;
    }));

    const dateStr = customMonth 
      ? `${customMonth}-${String(card.paymentDay || 10).padStart(2, '0')}` 
      : getLocalDateISO();

    const tx = {
      id: Date.now().toString(),
      type: 'card_payment',
      amount: totalToPay,
      principalAmount: totalPrincipalPaid,
      interestAmount: totalInterestPaid,
      category: 'Servicios',
      description: `Pago mensualidad tarjeta: ${cardName} (Abono a diferidos)`,
      date: dateStr,
      targetName: cardName,
      installments: 1,
      interestRate: 0
    };
    setTransactions(prev => [tx, ...prev]);
  };

  // VEHICLE LOAN MANAGEMENT
  const handleAddVehicleLoan = (newLoan) => {
    setVehicleLoans(prev => [...prev, newLoan]);
  };

  const handleUpsertVehicleLoan = (loanData) => {
    let outcome = 'created';
    setVehicleLoans(prev => {
      const res = upsertVehicleLoanInList(prev, loanData);
      outcome = res.action;
      return res.vehicleLoans;
    });
    return outcome;
  };

  const handleRemoveVehicleLoan = (loanName) => {
    setVehicleLoans(prev => prev.filter(v => v.name !== loanName));
  };

  const handlePayVehicleLoan = (loanName, amount, customMonth = null) => {
    handleAddTransaction({
      type: 'loan_payment',
      amount,
      category: 'Transporte',
      description: `Pago cuota Crédito Vehículo: ${loanName}`,
      date: customMonth ? `${customMonth}-10` : getLocalDateISO(),
      targetName: loanName,
      installments: 1,
      interestRate: 0
    });
  };

  // FRIENDS DEBT MANAGEMENT
  const handleAddFriendDebt = (newFriend) => {
    setFriends(prev => {
      const exists = prev.find(f => f.name.toLowerCase() === newFriend.name.toLowerCase());
      if (exists) {
        return prev.map(f => f.name.toLowerCase() === newFriend.name.toLowerCase() 
          ? { ...f, balance: f.balance + newFriend.balance } : f
        );
      }
      return [...prev, newFriend];
    });
  };

  const handleRemoveFriendDebt = (friendName) => {
    setFriends(prev => prev.filter(f => f.name !== friendName));
  };

  const handlePayFriendDebt = (friendName, amount) => {
    const friend = friends.find(f => f.name === friendName);
    if (!friend) return;

    const isPayingMyDebt = friend.type === 'por_pagar';
    handleAddTransaction({
      type: isPayingMyDebt ? 'friend_payback' : 'friend_receive_payback',
      amount,
      category: 'Otros',
      description: isPayingMyDebt ? `Pago de deuda a ${friendName}` : `${friendName} pagó de deuda`,
      date: getLocalDateISO(),
      targetName: friendName,
      installments: 1,
      interestRate: 0
    });
  };

  // REGISTER PARSED TRANSACTION FROM CHAT/TELEGRAM
  const handleRegisterParsedTransaction = (result) => {
    if (!result || !result.success) return;

    const tx = {
      id: Date.now().toString(),
      type: result.type,
      amount: result.amount,
      category: result.category || 'Otros',
      description: result.description || 'Transacción registrada',
      date: getLocalDateISO(),
      targetName: result.targetName || '',
      installments: result.installments || 1,
      interestRate: result.interestRate || 0
    };

    handleAddTransaction(tx);
  };

  const financialState = {
    balance,
    transactions,
    cards,
    vehicleLoans,
    friends,
    fixedSalary,
    recurringBills
  };

  return (
    <div className="app-container">
      {/* Cabecera */}
      <header className="app-header">
        <div className="logo-container">
          <Bot size={28} className="logo-icon" />
          <span className="logo-text">FinAI</span>
        </div>
        <nav className="nav-links">
          <button 
            className={`nav-btn ${activeTab === 'dashboard' ? 'active' : ''}`}
            onClick={() => setActiveTab('dashboard')}
          >
            <Wallet size={16} /> Dashboard
          </button>
          <button 
            className={`nav-btn ${activeTab === 'debts' ? 'active' : ''}`}
            onClick={() => setActiveTab('debts')}
          >
            <CreditCard size={16} /> Deudas y Créditos
          </button>
          <button 
            className={`nav-btn ${activeTab === 'transactions' ? 'active' : ''}`}
            onClick={() => setActiveTab('transactions')}
          >
            <Users size={16} /> Movimientos
          </button>
          <button 
            className={`nav-btn ${activeTab === 'chat' ? 'active' : ''}`}
            onClick={() => setActiveTab('chat')}
          >
            <MessageSquare size={16} /> Asesor Aura IA
          </button>
          <button 
            className={`nav-btn ${activeTab === 'integrations' ? 'active' : ''}`}
            onClick={() => setActiveTab('integrations')}
          >
            <Bot size={16} /> Integración Telegram
          </button>
          <button 
            className={`nav-btn ${activeTab === 'settings' ? 'active' : ''}`}
            onClick={() => setActiveTab('settings')}
          >
            <SettingsIcon size={16} /> Ajustes
          </button>
        </nav>
        <button
          type="button"
          className={`sync-pill sync-${syncStatus.status}`}
          title={syncStatus.message}
          onClick={() => setActiveTab('settings')}
        >
          <span className="sync-dot" />
          {{
            loading: 'Conectando',
            synced: 'Sincronizado',
            saving: 'Guardando',
            offline: 'Sin conexión',
            unauthorized: 'Sesión expirada',
            error: 'Error al guardar'
          }[syncStatus.status] || 'Nube'}
        </button>
      </header>

      {/* Contenido Principal */}
      <main className="main-content">
        {activeTab === 'dashboard' && (
          <Dashboard 
            transactions={transactions} 
            cards={cards} 
            vehicleLoans={vehicleLoans} 
            friends={friends} 
            balance={balance}
            fixedSalary={fixedSalary}
            onAddTransaction={handleAddTransaction}
            onProcessMonthlyBilling={handleProcessMonthlyBilling}
            onPayVehicleLoan={handlePayVehicleLoan}
            recurringBills={recurringBills}
          />
        )}
        
        {activeTab === 'debts' && (
          <DebtsManager
            cards={cards}
            vehicleLoans={vehicleLoans}
            friends={friends}
            balance={balance}
            onAddCard={handleAddCard}
            onRemoveCard={handleRemoveCard}
            onPayCard={handlePayCard}
            onUpdateCardLast4={handleUpdateCardLast4}
            onAddVehicleLoan={handleAddVehicleLoan}
            onRemoveVehicleLoan={handleRemoveVehicleLoan}
            onPayVehicleLoan={handlePayVehicleLoan}
            onAddFriendDebt={handleAddFriendDebt}
            onRemoveFriendDebt={handleRemoveFriendDebt}
            onPayFriendDebt={handlePayFriendDebt}
            onProcessMonthlyBilling={handleProcessMonthlyBilling}
            geminiApiKey={geminiApiKey}
            financialState={financialState}
            onUpsertCard={handleUpsertCard}
            onUpsertVehicleLoan={handleUpsertVehicleLoan}
          />
        )}

        {activeTab === 'transactions' && (
          <Transactions 
            transactions={transactions}
            cards={cards}
            onAddTransaction={handleAddTransaction}
            onRemoveTransaction={handleRemoveTransaction}
            geminiApiKey={geminiApiKey}
            financialState={financialState}
          />
        )}

        {activeTab === 'chat' && (
          <AiChat 
            chatHistory={chatHistory}
            onSendMessage={(msg) => setChatHistory(prev => [...prev, msg])}
            geminiApiKey={geminiApiKey}
            financialState={financialState}
          />
        )}

        {activeTab === 'integrations' && (
          <IntegrationPanel
            onRegisterParsedTransaction={handleRegisterParsedTransaction}
            geminiApiKey={geminiApiKey}
            financialState={financialState}
          />
        )}

        {activeTab === 'settings' && (
          <Settings 
            geminiApiKey={geminiApiKey}
            onSaveApiKey={(key) => setGeminiApiKey(key)}
            onLoadDemoData={loadDemoData}
            onClearAllData={clearAllData}
            onImportData={importData}
            financialState={financialState}
            // Sesión y sincronización con la nube
            syncStatus={syncStatus}
            currentUser={currentUser}
            onRetrySync={loadInitialDataFromCloud}
            // Props de Salario
            fixedSalary={fixedSalary}
            onSaveFixedSalary={(val) => setFixedSalary(val)}
            // Props de Gastos Recurrentes
            recurringBills={recurringBills}
            onAddRecurringBill={(bill) => setRecurringBills(prev => [...prev, bill])}
            onRemoveRecurringBill={(id) => setRecurringBills(prev => prev.filter(b => b.id !== id))}
          />
        )}
      </main>
    </div>
  );
}
