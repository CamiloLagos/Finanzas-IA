import React, { useEffect, useState } from 'react';
import { Key, Download, Upload, RefreshCw, Trash2, ShieldAlert, Sparkles, Check, Database, Landmark, PiggyBank, Bell, BellOff, Send } from 'lucide-react';

function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export default function Settings({
  geminiApiKey,
  onSaveApiKey,
  onLoadDemoData,
  onClearAllData,
  onImportData,
  financialState,
  // Sesión y sincronización con la nube
  syncStatus = { status: 'loading', message: '' },
  currentUser,
  onRetrySync,
  // Props para Salario Fijo
  fixedSalary,
  onSaveFixedSalary,
  // Props para Gastos Recurrentes
  recurringBills = [],
  onAddRecurringBill,
  onRemoveRecurringBill
}) {
  const [apiKeyInput, setApiKeyInput] = useState(geminiApiKey || '');
  const [saveSuccess, setSaveSuccess] = useState(false);
  const [importError, setImportError] = useState('');
  const [importSuccess, setImportSuccess] = useState(false);



  // Estados de Salario Fijo
  const [salaryInput, setSalaryInput] = useState(fixedSalary || '');
  const [salarySuccess, setSalarySuccess] = useState(false);

  // Estados de Notificaciones Push (PWA)
  const [pushState, setPushState] = useState({
    supported: typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window,
    serverEnabled: false,
    publicKey: '',
    subscribed: false,
    endpoint: '',
    devicesCount: 0,
    busy: false,
    message: '',
    error: ''
  });

  const isIOS = typeof navigator !== 'undefined' && /iPad|iPhone|iPod/.test(navigator.userAgent);
  const isStandalone = typeof window !== 'undefined' && (window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true);

  useEffect(() => {
    let cancelled = false;
    async function inspectPush() {
      try {
        const res = await fetch('/api/push', { credentials: 'same-origin' });
        if (!res.ok) return;
        const data = await res.json();
        let currentSub = null;
        if ('serviceWorker' in navigator && 'PushManager' in window) {
          const reg = await navigator.serviceWorker.ready;
          currentSub = await reg.pushManager.getSubscription();
        }
        if (!cancelled) {
          setPushState(prev => ({
            ...prev,
            serverEnabled: Boolean(data.enabled),
            publicKey: data.publicKey || '',
            devicesCount: Number(data.count) || 0,
            subscribed: Boolean(currentSub),
            endpoint: currentSub?.endpoint || ''
          }));
        }
      } catch {
        // Sin API (entorno local sin SWA)
      }
    }
    inspectPush();
    return () => { cancelled = true; };
  }, []);

  const handleEnablePush = async () => {
    setPushState(prev => ({ ...prev, busy: true, message: '', error: '' }));
    try {
      if (!pushState.publicKey) {
        throw new Error('El servidor aún no tiene configuradas las claves de notificaciones.');
      }
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') {
        throw new Error('Permiso de notificaciones denegado. Habilítalo en los ajustes del navegador o iOS.');
      }
      const reg = await navigator.serviceWorker.ready;
      const existing = await reg.pushManager.getSubscription();
      const subscription = existing || await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(pushState.publicKey)
      });

      const deviceLabel = isIOS ? 'iPhone PWA' : (navigator.platform || 'Navegador');
      const res = await fetch('/api/push', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ subscription: subscription.toJSON(), deviceLabel })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'No se pudo registrar la suscripción.');

      setPushState(prev => ({
        ...prev,
        busy: false,
        subscribed: true,
        endpoint: subscription.endpoint,
        devicesCount: data.count ?? prev.devicesCount,
        message: 'Notificaciones activadas en este dispositivo.'
      }));
    } catch (err) {
      setPushState(prev => ({ ...prev, busy: false, error: err.message || 'No se pudieron activar las notificaciones.' }));
    }
  };

  const handleDisablePush = async () => {
    setPushState(prev => ({ ...prev, busy: true, message: '', error: '' }));
    try {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      const ep = sub?.endpoint || pushState.endpoint;
      if (sub) await sub.unsubscribe();
      if (ep) {
        await fetch('/api/push', {
          method: 'DELETE',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ endpoint: ep })
        });
      }
      setPushState(prev => ({
        ...prev,
        busy: false,
        subscribed: false,
        endpoint: '',
        devicesCount: Math.max(0, prev.devicesCount - 1),
        message: 'Notificaciones desactivadas en este dispositivo.'
      }));
    } catch (err) {
      setPushState(prev => ({ ...prev, busy: false, error: err.message || 'No se pudieron desactivar.' }));
    }
  };

  const handleTestPush = async () => {
    setPushState(prev => ({ ...prev, busy: true, message: '', error: '' }));
    try {
      const res = await fetch('/api/push', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'test', endpoint: pushState.endpoint || undefined })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'No se pudo enviar la prueba.');
      setPushState(prev => ({
        ...prev,
        busy: false,
        message: `Notificación de prueba enviada (${data.sent}/${data.total}).`
      }));
    } catch (err) {
      setPushState(prev => ({ ...prev, busy: false, error: err.message || 'Error enviando prueba.' }));
    }
  };

  const handleSaveKey = (e) => {
    e.preventDefault();
    onSaveApiKey(apiKeyInput.trim());
    setSaveSuccess(true);
    setTimeout(() => setSaveSuccess(false), 3000);
  };

  const handleSaveSalary = (e) => {
    e.preventDefault();
    onSaveFixedSalary(parseFloat(salaryInput || 0));
    setSalarySuccess(true);
    setTimeout(() => setSalarySuccess(false), 3000);
  };

  const handleExport = () => {
    const dataStr = "data:text/json;charset=utf-8," + encodeURIComponent(JSON.stringify(financialState, null, 2));
    const downloadAnchor = document.createElement('a');
    downloadAnchor.setAttribute("href", dataStr);
    downloadAnchor.setAttribute("download", `FinAI_Data_${new Date().toISOString().split('T')[0]}.json`);
    document.body.appendChild(downloadAnchor);
    downloadAnchor.click();
    downloadAnchor.remove();
  };

  const handleImport = (e) => {
    const fileReader = new FileReader();
    const file = e.target.files[0];
    if (!file) return;

    fileReader.onload = (event) => {
      try {
        const importedState = JSON.parse(event.target.result);
        
        if (
          typeof importedState.balance !== 'number' ||
          !Array.isArray(importedState.transactions) ||
          !Array.isArray(importedState.cards) ||
          !Array.isArray(importedState.vehicleLoans) ||
          !Array.isArray(importedState.friends)
        ) {
          throw new Error("El archivo JSON no contiene el formato financiero válido de FinAI.");
        }

        onImportData(importedState);
        setImportSuccess(true);
        setImportError('');
        setTimeout(() => setImportSuccess(false), 3000);
      } catch (err) {
        setImportError(err.message || "Error al parsear el archivo JSON.");
        setImportSuccess(false);
      }
    };
    fileReader.readAsText(file);
  };

  return (
    <div style={{ animation: 'slideIn 0.3s cubic-bezier(0.4, 0, 0.2, 1)' }} className="dashboard-grid">
      
      {/* Columna Izquierda: Notificaciones, Salario, claves y cuenta en la nube */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
        
        {/* Notificaciones Push en la PWA */}
        <div className="glass-card">
          <h2 style={{ marginBottom: '10px', display: 'flex', alignItems: 'center', gap: '8px', fontSize: '18px' }}>
            <Bell size={19} color="var(--color-teal)" />
            Alertas en la app (Push)
          </h2>
          <p style={{ fontSize: '13px', marginBottom: '14px' }}>
            Recibe a las <strong>8:00 AM</strong> cuánto puedes gastar ese día y si vas mejorando, además de alertas de presupuesto y resumen semanal.
          </p>

          {isIOS && !isStandalone ? (
            <div style={{ padding: '12px 14px', borderRadius: '8px', background: 'rgba(217, 155, 56, 0.1)', border: '1px solid rgba(217, 155, 56, 0.25)', fontSize: '13px', color: 'var(--text-main)' }}>
              En iPhone, instala FinAI en tu pantalla de inicio (<strong>Compartir → Agregar a pantalla de inicio</strong>) y ábrela desde ese ícono para activar notificaciones.
            </div>
          ) : !pushState.supported ? (
            <p style={{ fontSize: '13px', color: 'var(--text-muted)' }}>
              Este navegador no soporta notificaciones Web Push.
            </p>
          ) : (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', alignItems: 'center' }}>
              {!pushState.subscribed ? (
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={pushState.busy || !pushState.serverEnabled}
                  onClick={handleEnablePush}
                >
                  <Bell size={15} />
                  {pushState.busy ? 'Activando...' : 'Activar notificaciones en este dispositivo'}
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={pushState.busy}
                    onClick={handleTestPush}
                  >
                    <Send size={15} /> Enviar notificación de prueba
                  </button>
                  <button
                    type="button"
                    className="btn"
                    disabled={pushState.busy}
                    onClick={handleDisablePush}
                  >
                    <BellOff size={15} /> Desactivar
                  </button>
                </>
              )}
              {pushState.devicesCount > 0 && (
                <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
                  {pushState.devicesCount} {pushState.devicesCount === 1 ? 'dispositivo conectado' : 'dispositivos conectados'}
                </span>
              )}
            </div>
          )}

          {pushState.message && (
            <div style={{ marginTop: '10px', fontSize: '12.5px', color: 'var(--color-green)' }}>
              {pushState.message}
            </div>
          )}
          {pushState.error && (
            <div style={{ marginTop: '10px', fontSize: '12.5px', color: 'var(--color-red)' }}>
              {pushState.error}
            </div>
          )}
        </div>

        {/* NUEVO: Configuración de Salario y Presupuesto */}
        <div className="glass-card">
          <h2 style={{ marginBottom: '15px', display: 'flex', alignItems: 'center', gap: '8px' }}>
            <PiggyBank size={22} color="var(--color-teal)" />
            Presupuesto e Ingresos
          </h2>
          <p style={{ marginBottom: '20px', fontSize: '13.5px' }}>
            Registra tu salario mensual recurrente. Esto habilitará un botón de registro rápido en tu dashboard y permitirá a la IA evaluar tus metas de ahorro mensuales.
          </p>

          <form onSubmit={handleSaveSalary} style={{ marginBottom: '10px' }}>
            <div className="form-group">
              <label>Salario Fijo Mensual (COP)</label>
              <div style={{ position: 'relative' }}>
                <Landmark size={16} style={{ position: 'absolute', left: '12px', top: '12px', color: 'var(--text-muted)' }} />
                <input 
                  type="number" 
                  className="form-control" 
                  style={{ paddingLeft: '32px' }}
                  placeholder="Ej: 3500000"
                  value={salaryInput}
                  onChange={(e) => setSalaryInput(e.target.value)}
                  required
                />
              </div>
            </div>
            <button type="submit" className="btn btn-primary" style={{ width: '100%' }}>
              {salarySuccess ? (
                <>
                  <Check size={16} /> ¡Salario Guardado!
                </>
              ) : (
                <>
                  <Check size={16} /> Guardar Salario
                </>
              )}
            </button>
          </form>
        </div>

        {/* NUEVO: Configuración de Gastos Recurrentes */}
        <div className="glass-card">
          <h2 style={{ marginBottom: '15px', display: 'flex', alignItems: 'center', gap: '8px' }}>
            <Landmark size={22} color="var(--color-teal)" />
            Gastos Recurrentes Mensuales
          </h2>
          <p style={{ marginBottom: '15px', fontSize: '13.5px' }}>
            Define tus obligaciones fijas mensuales. El sistema las mostrará en el checklist del Dashboard y buscará la palabra clave en tus movimientos para marcarlas como pagadas automáticamente.
          </p>

          {/* Listado de Gastos Recurrentes */}
          <div style={{ display: 'grid', gap: '10px', marginBottom: '20px' }}>
            {recurringBills.length === 0 ? (
              <div style={{ fontSize: '13px', color: 'var(--text-muted)', textAlign: 'center', padding: '15px', background: 'rgba(255,255,255,0.01)', borderRadius: '10px' }}>
                No tienes gastos recurrentes configurados.
              </div>
            ) : (
              recurringBills.map((bill) => (
                <div key={bill.id} className="flex-between" style={{ padding: '10px 14px', background: 'rgba(255,255,255,0.02)', borderRadius: '8px', border: '1px solid var(--card-border)', fontSize: '13.5px' }}>
                  <div>
                    <strong>{bill.name}</strong>
                    <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '2px' }}>
                      Monto: {new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 }).format(bill.amount)} | Clave: "{bill.keyword}" | Cat: {bill.category}
                    </div>
                  </div>
                  <button 
                    type="button"
                    className="btn btn-red" 
                    style={{ padding: '4px 8px', fontSize: '11px', background: 'transparent', border: 'none', color: 'var(--color-red)' }}
                    onClick={() => onRemoveRecurringBill(bill.id)}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              ))
            )}
          </div>

          {/* Formulario para agregar Gasto Recurrente */}
          <form onSubmit={(e) => {
            e.preventDefault();
            const name = e.target.billName.value;
            const amount = parseFloat(e.target.billAmount.value);
            const keyword = e.target.billKeyword.value.toLowerCase().trim();
            const category = e.target.billCategory.value;
            if (!name || !amount || !keyword) return;

            onAddRecurringBill({
              id: 'bill-' + Date.now(),
              name,
              amount,
              keyword,
              category
            });

            e.target.reset();
          }} style={{ borderTop: '1px solid var(--card-border)', paddingTop: '15px' }}>
            <h4 style={{ fontSize: '13.5px', marginBottom: '12px' }}>Agregar Gasto Recurrente</h4>
            <div className="form-group">
              <label>Nombre del Gasto</label>
              <input type="text" name="billName" className="form-control" placeholder="Ej: Netflix, Gimnasio, Seguro..." required />
            </div>
            <div className="form-row">
              <div className="form-group">
                <label>Monto Mensual (COP)</label>
                <input type="number" name="billAmount" className="form-control" placeholder="Ej: 50000" required />
              </div>
              <div className="form-group">
                <label>Palabra Clave (Filtro)</label>
                <input type="text" name="billKeyword" className="form-control" placeholder="Ej: netflix" required />
              </div>
            </div>
            <div className="form-group">
              <label>Categoría</label>
              <select name="billCategory" className="form-control">
                <option value="Servicios">Servicios</option>
                <option value="Alimentación">Alimentación</option>
                <option value="Transporte">Transporte</option>
                <option value="Entretenimiento">Entretenimiento</option>
                <option value="Compras">Compras</option>
                <option value="Salud">Salud</option>
                <option value="Educación">Educación</option>
                <option value="Otros">Otros</option>
              </select>
            </div>
            <button type="submit" className="btn btn-primary" style={{ width: '100%', marginTop: '5px' }}>
              Agregar Gasto Recurrente
            </button>
          </form>
        </div>

        {/* Gemini API Card */}
        <div className="glass-card">
          <h2 style={{ marginBottom: '15px', display: 'flex', alignItems: 'center', gap: '8px' }}>
            <Key size={22} color="var(--color-teal)" />
            Inteligencia Artificial (Gemini)
          </h2>
          <p style={{ marginBottom: '20px', fontSize: '13.5px' }}>
            Configura tu clave de API de Gemini para habilitar el motor conversacional avanzado y el análisis financiero inteligente profundo.
          </p>

          <form onSubmit={handleSaveKey} style={{ marginBottom: '20px' }}>
            <div className="form-group">
              <label>Google Gemini API Key</label>
              <input 
                type="password" 
                className="form-control" 
                placeholder="AIzaSy..."
                value={apiKeyInput}
                onChange={(e) => setApiKeyInput(e.target.value)}
              />
            </div>
            <button type="submit" className="btn btn-primary" style={{ width: '100%' }}>
              {saveSuccess ? (
                <>
                  <Check size={16} /> ¡Clave Guardada!
                </>
              ) : (
                <>
                  <Sparkles size={16} /> Guardar API Key
                </>
              )}
            </button>
          </form>

          <div style={{ fontSize: '12px', background: 'rgba(0, 242, 254, 0.03)', padding: '12px', borderRadius: '10px', border: '1px solid rgba(0, 242, 254, 0.08)' }}>
            <span style={{ color: 'var(--color-teal)', fontWeight: '600' }}>Tip:</span> Consigue tu clave API gratis en <a href="https://aistudio.google.com/" target="_blank" rel="noopener noreferrer" style={{ color: 'var(--color-teal)' }}>Google AI Studio</a>.
          </div>
        </div>

        {/* Cuenta y sincronización con la nube */}
        <div className="glass-card">
          <h2 style={{ marginBottom: '15px', display: 'flex', alignItems: 'center', gap: '8px' }}>
            <Database size={22} color="var(--color-purple)" />
            Cuenta y Nube
          </h2>
          <p style={{ marginBottom: '15px', fontSize: '13.5px' }}>
            Tus datos se guardan automáticamente en la nube del hogar y se comparten entre los dispositivos
            de la familia. Las claves de la base de datos viven solo en el servidor, nunca en este navegador.
          </p>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', fontSize: '13px' }}>
            <div className="flex-between">
              <span style={{ color: 'var(--text-muted)' }}>Sesión</span>
              <span style={{ fontWeight: '600' }}>
                {currentUser
                  ? `${currentUser.userDetails} (${currentUser.identityProvider === 'aad' ? 'Microsoft' : currentUser.identityProvider === 'github' ? 'GitHub' : currentUser.identityProvider})`
                  : 'Sin sesión (modo local)'}
              </span>
            </div>
            <div className="flex-between">
              <span style={{ color: 'var(--text-muted)' }}>Estado</span>
              <span className={`sync-pill sync-${syncStatus.status}`} style={{ cursor: 'default' }}>
                <span className="sync-dot" />
                {syncStatus.message || '—'}
              </span>
            </div>
            {syncStatus.lastSyncedAt && (
              <div className="flex-between">
                <span style={{ color: 'var(--text-muted)' }}>Última sincronización</span>
                <span>{new Date(syncStatus.lastSyncedAt).toLocaleString('es-CO')}</span>
              </div>
            )}
          </div>

          <div style={{ display: 'flex', gap: '10px', marginTop: '18px', flexWrap: 'wrap' }}>
            {syncStatus.status === 'unauthorized' || !currentUser ? (
              <a href="/login" className="btn btn-primary" style={{ flex: 1, textAlign: 'center', textDecoration: 'none' }}>
                Iniciar sesión
              </a>
            ) : (
              <a href="/logout" className="btn" style={{ flex: 1, textAlign: 'center', textDecoration: 'none' }}>
                Cerrar sesión
              </a>
            )}
            {(syncStatus.status === 'offline' || syncStatus.status === 'error') && onRetrySync && (
              <button
                type="button"
                className="btn"
                style={{ flex: 1 }}
                onClick={() => {
                  if (window.confirm('Se recargarán los datos desde la nube. Los cambios hechos sin conexión en este dispositivo se reemplazarán. ¿Continuar?')) {
                    onRetrySync();
                  }
                }}
              >
                <RefreshCw size={14} /> Reconectar
              </button>
            )}
          </div>
        </div>

      </div>

      {/* Columna Derecha: Gestión de Datos e Importar/Exportar */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
        
        {/* Backup */}
        <div className="glass-card">
          <h3 style={{ marginBottom: '15px', display: 'flex', alignItems: 'center', gap: '8px' }}>
            <Download size={18} color="var(--color-teal)" />
            Copia de Seguridad (Backup)
          </h3>
          <p style={{ marginBottom: '15px', fontSize: '13px' }}>
            Exporta tus datos en formato JSON para guardarlos localmente o importarlos en otro navegador.
          </p>
          <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
            <button className="btn" onClick={handleExport} style={{ flex: 1 }}>
              <Download size={15} /> Exportar Datos JSON
            </button>
            
            <label className="btn" style={{ flex: 1, justifyContent: 'center', cursor: 'pointer', margin: 0 }}>
              <Upload size={15} /> Importar Datos JSON
              <input 
                type="file" 
                accept=".json" 
                onChange={handleImport} 
                style={{ display: 'none' }}
              />
            </label>
          </div>
          {importSuccess && <div style={{ color: 'var(--color-green)', fontSize: '12px', marginTop: '8px', fontWeight: '500' }}>✅ Datos importados correctamente.</div>}
          {importError && <div style={{ color: 'var(--color-red)', fontSize: '12px', marginTop: '8px', fontWeight: '500' }}>❌ {importError}</div>}
        </div>

        {/* Demo Data & Reset */}
        <div className="glass-card" style={{ border: '1px solid rgba(239, 68, 68, 0.15)' }}>
          <h3 style={{ marginBottom: '15px', color: 'var(--color-orange)', display: 'flex', alignItems: 'center', gap: '8px' }}>
            <ShieldAlert size={18} color="var(--color-orange)" />
            Zona de Administración
          </h3>
          <p style={{ marginBottom: '15px', fontSize: '13px' }}>
            ¿Quieres probar la aplicación de inmediato con datos ficticios? Puedes sembrar datos de prueba con tarjetas, un crédito de vehículo y deudas de amigos preestablecidas.
          </p>

          <div style={{ display: 'flex', gap: '10px', flexDirection: 'column' }}>
            <button 
              className="btn" 
              style={{ background: 'rgba(245, 158, 11, 0.1)', borderColor: 'rgba(245, 158, 11, 0.2)', color: 'var(--color-orange)', justifyContent: 'center' }}
              onClick={onLoadDemoData}
            >
              <RefreshCw size={15} /> Cargar Datos de Demostración
            </button>
            
            <button 
              className="btn btn-red" 
              style={{ justifyContent: 'center' }}
              onClick={() => {
                if (window.confirm("¿Estás seguro de que deseas borrar absolutamente todos tus datos financieros de FinAI? Esta acción no se puede deshacer.")) {
                  onClearAllData();
                }
              }}
            >
              <Trash2 size={15} /> Borrar Todos los Datos
            </button>
          </div>
        </div>


      </div>

    </div>
  );
}
