# Original User Request

## 2026-09-29T18:07:08Z

Auditar exhaustivamente la aplicación FinAI, generar un diagnóstico técnico estructurado, e implementar de forma directa las mejoras críticas prioritarias en lógica financiera, arquitectura de código, experiencia de usuario y pruebas automatizadas.

Working directory: /Users/camilo/Desktop/MyProjects/finanzas-ia
Integrity mode: development

## Requirements

### R1. Auditoría Técnica y Diagnóstico Integral
Analizar la arquitectura del proyecto, la gestión del estado global, la seguridad en el manejo de credenciales/claves, y el rendimiento del empaquetado de producción, documentando los hallazgos en un informe estructurado con severidad y orden de prioridad.

### R2. Validación y Perfeccionamiento de la Lógica Financiera
Revisar y corregir posibles inconsistencias en las reglas de negocio: cálculo de cuotas restantes y amortización de compras diferidas, desglose de capital vs. intereses en tarjetas de crédito, prevención de registros duplicados en escaneo con IA y asignación correcta de abonos/pagos frente a gastos.

### R3. Mejoras de UX/UI y Experiencia de Usuario
Optimizar la respuesta visual en formularios de carga, la claridad en el reporte de errores al comunicarse con APIs externas (Gemini y Cosmos DB), y la adaptación fluida en pantallas móviles y de escritorio.

### R4. Suite de Verificación Automatizada
Incorporar un entorno de pruebas automatizadas independientes y reproducibles para validar las funciones críticas de negocio (cálculos financieros, normalización y detección de duplicados, ajuste de fechas contables) garantizando que no existan regresiones.

## Acceptance Criteria

### Informe de Diagnóstico
- [ ] Documento de auditoría con matriz de hallazgos categorizados por impacto (crítico, medio, bajo) y el estado de su resolución.

### Calidad y Reglas de Negocio
- [ ] La lógica de cálculo de cuotas e intereses de tarjetas de crédito opera de acuerdo a las reglas financieras estipuladas sin inflar intereses ni cuotas pasadas.
- [ ] La detección de transacciones duplicadas previene reimportaciones accidentales en el historial y en las compras diferidas de tarjetas.
- [ ] No existen dependencias rotas ni advertencias críticas de compilación en el build de producción.

### Suite de Pruebas y Verificación
- [ ] Un comando de pruebas (`npm test` o script equivalente documentado) ejecuta todas las pruebas unitarias y de integración de lógica financiera finalizando con código de salida 0 (100% aprobadas).
- [ ] `npm run build` completa exitosamente sin errores de sintaxis ni de tipos.
