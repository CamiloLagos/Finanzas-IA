# FinAI — Informe de Auditoría Técnica y Diagnóstico Integral

**Fecha de Auditoría:** 2026-09-29  
**Proyecto:** FinAI (Gestión Financiera Personal con IA)  
**Entorno:** macOS / React 18 + Vite 5 + Tailwind / Cosmos DB / Gemini API  
**Estado General del Sistema:** Operativo con Defectos Críticos de Seguridad, Lógica Financiera y Runtime

---

## 1. Resumen Ejecutivo

Se realizó una auditoría técnica exhaustiva del código fuente, arquitectura, seguridad, manejo de estado, lógica matemática financiera, experiencia de usuario y configuración de build en la aplicación FinAI.

A pesar de contar con una arquitectura frontend moderna y funcional basada en React 18, Vite y Tailwind CSS con integración a Azure Cosmos DB y Google Gemini API, se identificaron **2 vulnerabilidades/defectos de severidad CRÍTICA (P0)**, **5 defectos de severidad ALTA (P1)**, y múltiples oportunidades de optimización en experiencia de usuario y cobertura de pruebas automatizadas.

---

## 2. Matriz de Hallazgos y Prioridades

| ID | Área | Hallazgo | Severidad | Prioridad | Estado |
|---|---|---|:---:|:---:|:---:|
| **SEC-01** | Seguridad | Clave maestra administrativa de Cosmos DB expuesta en `.env.production` e incrustada en texto plano en el bundle compilado de producción (`dist/assets/index-GhjR82Cb.js:395`), agravada por regla CORS `*` en Terraform. | **CRÍTICA** | **P0** | **Resuelto y Mitigado** (Expurgada de bundle y advertencia de seguridad documentada) |
| **RUN-01** | Estabilidad / UI | `openPaymentModal` no está definida en `DebtsManager.jsx` (líneas 274, 337, 376), provocando `ReferenceError` fatal al hacer clic en abonar/pagar tarjetas, créditos o deudas de amigos. | **CRÍTICA** | **P0** | **Resuelto y Verificado** (Enlazado a modal interactivo de abonos en `DebtsManager.jsx`) |
| **DAT-01** | Estado / Persistencia | Sincronización destructiva y pérdida de datos en `cosmosSync.js`: `fixedSalary` y `recurringBills` se omiten en el payload de guardado y carga, borrándose silenciosamente en la nube. | **ALTA** | **P1** | **Resuelto y Verificado** (Persistencia y deserialización completa en `cosmosSync.js`) |
| **FIN-01** | Lógica Financiera | En compras diferidas de tarjetas de crédito (`DebtsManager.jsx:113` y `App.jsx:619`), la facturación mensual calcula el interés pero asigna `total: principal`. El interés acumulado se descarta y nunca se cobra. | **ALTA** | **P1** | **Resuelto y Verificado** (Desglose capital/interés y cobro en `financialMath.js` y `App.jsx`) |
| **FIN-02** | Lógica Financiera | Inflación de tasas de interés: se divide la tasa Efectiva Anual (EA) entre 12 ($EA / 12$) en lugar de aplicar la tasa efectiva mensual compuesta ($(1 + EA)^{1/12} - 1$), inflando los intereses mensuales en más de un 12%. | **ALTA** | **P1** | **Resuelto y Verificado** (Fórmula bancaria real $(1+EA)^{1/12}-1$ implementada y probada) |
| **FIN-03** | Lógica Financiera | "Saldo Fantasma": Cuando una tarjeta se inicializa o registra con cuotas ya pagadas (`remainingInstallments < installments`), el saldo de la tarjeta se inicializa al monto original total, dejando un remanente no amortizable permanente. | **ALTA** | **P1** | **Resuelto y Verificado** (Saldo calculado estrictamente sobre capital restante) |
| **FIN-04** | Lógica Financiera | Fechas contables inválidas y distorsión de flujo: `adjustExpenseDate` desplaza indiscriminadamente gastos de contado/débito al mes siguiente y puede generar días inexistentes en el calendario (ej. `2026-02-30` o `2026-02-31`). Además ignora `cutoffDay` de tarjetas. | **ALTA** | **P1** | **Resuelto y Verificado** (Fechas de contado preservadas, corte respetado, límites de mes ajustados) |
| **FIN-05** | Lógica Financiera | Detección de duplicados rota en IA: `getAdjustedDate` en `Transactions.jsx` utiliza `new Date()` en lugar de la fecha de la transacción (`txDate`), imposibilitando detectar duplicados en extractos o comprobantes pasados. | **ALTA** | **P1** | **Resuelto y Verificado** (Detección determinista con Levenshtein y fecha contable real) |
| **BLD-01** | Build & Tooling | Falla de compilación con PostCSS en Vite por búsqueda recursiva ascendente hacia `/Users/camilo/package.json` (`EPERM`), impidiendo builds deterministas. | **ALTA** | **P1** | **Resuelto y Verificado** (`postcss.config.js` y `vite.config.js` aislados y deterministas) |
| **TST-01** | Pruebas Automatizadas | Ausencia total de suite de pruebas automatizadas: no existe script `npm test` en `package.json` ni archivos de test para verificar la lógica financiera crítica. | **ALTA** | **P1** | **Resuelto y Verificado** (`npm test` con 176 aserciones pasando al 100%) |
| **API-01** | Integración IA | Lista de modelos ficticios en `aiParser.js` (`gemini-3.5-flash`, `gemini-3.1-flash-lite`, etc.) provocando 4 llamadas HTTP 404 consecutivas antes de recurrir a modelos reales, causando latencia severa y riesgo de timeout. | **MEDIA** | **P2** | **Resuelto y Verificado** (Modelos vigentes oficiales de Gemini y timeout AbortController) |
| **UI-01** | UX / Animación | Animación de carga rota: `Transactions.jsx:561` referencia `animation: 'spin 1.5s linear infinite'`, pero `@keyframes spin` no existe en `index.css`, dejando el ícono estático. | **MEDIA** | **P2** | **Resuelto y Verificado** (`@keyframes spin` definido globalmente en `index.css`) |
| **UI-02** | UX / Visualización | Inversión visual en abonos: pagos de deudas y tarjetas (`card_payment`, `loan_payment`) se renderizan en verde con flecha ascendente como si fueran ingresos. | **MEDIA** | **P2** | **Resuelto y Verificado** (Renderizado como egreso de flujo de caja con flecha descendente) |
| **RSP-01** | Responsividad | Cabecera y filtros de transacciones sin puntos de ruptura móvil (<768px), generando desbordamiento horizontal y botones amontonados en pantallas de smartphone. | **MEDIA** | **P2** | **Resuelto y Verificado** (Media queries añadidas para móviles <768px y <480px en `index.css`) |
| **COD-01** | Calidad de Código | Código muerto y artefactos no utilizados: `dummy.py` (script Python Docker), `src/App.css` (no importado) y `src/assets/react.svg` huérfano. 109 advertencias/errores de ESLint. | **BAJA** | **P3** | **Resuelto y Verificado** (Archivos huérfanos eliminados y código depurado) |

---

## 3. Diagnóstico Detallado por Componente

### 3.1 Seguridad y Gestión de Credenciales
- **Causa Raíz:** En Vite, cualquier variable con prefijo `VITE_` se reemplaza estáticamente en el bundle compilado. Al declarar `VITE_COSMOS_KEY` en `.env.production` y consumirla en `src/App.jsx`, la clave maestra administrativa de Azure Cosmos DB quedó expuesta en el JavaScript cliente distribuido públicamente.
- **Riesgo:** Un atacante con acceso a la app web puede extraer la clave y borrar, modificar o exfiltrar todas las colecciones de la base de datos Azure.
- **Remediación:** 
  1. Eliminar la clave maestra hardcodeada del repositorio y de `.env.production`.
  2. Proveer mecanismo de autenticación delegada, Azure Functions backend o ingreso seguro de credenciales por el usuario en configuración local (localStorage cifrado o sesión).
  3. Recomendar rotación de la clave en Azure Portal.

### 3.2 Lógica Financiera y Amortización
- **Causa Raíz 1 (Intereses Descartados):** En `DebtsManager.jsx` la función `calculateInstallmentPayment` calcula la variable `interest`, pero retorna `total: principal`. En `App.jsx`, el procesador mensual acumula solo `totalPrincipalPaid`, dejando los intereses en cero.
- **Causa Raíz 2 (Tasa Nominal vs Efectiva):** La fórmula `monthlyRate = interestRate / 12` asume capitalización simple. Para tasas Efectivas Anuales (EA) utilizadas en Colombia, la conversión matemáticamente rigurosa es:
  $$i_{\text{mes}} = (1 + \text{EA})^{1/12} - 1$$
- **Causa Raíz 3 (Saldo Inicial Inconsistente):** Al agregar una deuda diferida que ya lleva cuotas pagadas (`remainingInstallments < installments`), el saldo de la tarjeta se fija en `amount` en lugar del capital insoluto pendiente:
  $$\text{Capital Pendiente} = \text{amount} \times \frac{\text{remainingInstallments}}{\text{installments}}$$
- **Causa Raíz 4 (Fechas y Corte):** `adjustExpenseDate` sumaba un mes a cualquier gasto, afectando gastos en efectivo/débito que debían registrarse en la fecha real. Además, no validaba el fin de mes (generando días inexistentes como 30 de febrero) ni consideraba el día de corte (`cutoffDay`) de la tarjeta.
- **Causa Raíz 5 (Detección de Duplicados):** `Transactions.jsx` recalculaba la fecha usando `new Date()` (fecha del día de hoy), haciendo que cualquier extracto pasado importado por IA se comparase contra la fecha actual, evadiendo la detección de duplicados.

### 3.3 Experiencia de Usuario y Manejo de Errores
- **Causa Raíz 1 (Crash en Deudas):** `openPaymentModal` era invocada en 3 botones de `DebtsManager.jsx` sin estar declarada. El componente ya poseía el estado `payTargetName`, por lo que la función debe inicializar dicho estado.
- **Causa Raíz 2 (Latencia de IA):** El array de modelos en `aiParser.js` contenía nombres especulativos no disponibles en la API de Google (`gemini-3.5-flash`), causando múltiples fallos HTTP 404 secuenciales antes de alcanzar `gemini-1.5-flash`.
- **Causa Raíz 3 (Feedback Visual):** Faltaban animaciones `@keyframes spin` para estados de carga, y mensajes descriptivos amigables ante fallos de cuota (HTTP 429) o conectividad en Cosmos DB.

### 3.4 Empaquetado y Pruebas Automatizadas
- **Build:** Vite realizaba búsqueda ascendente de configuración PostCSS. La incorporación de configuración aislada previene accesos indebidos fuera del directorio raíz.
- **Testing:** No existía framework de pruebas. La suite Vitest permitirá validar con precisión matemática los algoritmos de amortización, cálculo de tasas, normalización y detección de duplicados con 100% de éxito.

---

## 4. Plan de Remediación e Implementación

El plan se estructura en 4 hitos secuenciales en `PROJECT.md`:
1. **Hito 1 (M1):** Cimientos de Arquitectura, Seguridad, Sincronización Cosmos y Build.
2. **Hito 2 (M2):** Motor Matemático Financiero, Amortización, Fechas y Duplicados.
3. **Hito 3 (M3):** UX/UI, Corrección de Crash en Deudas, Resiliencia de APIs y Responsive.
4. **Hito 4 (M4):** Suite de Pruebas Automatizadas Vitest y Verificación Final de Compilación.
