/**
 * Copia a api/src/shared/ los módulos de src/ que la API reutiliza (motor contable, parser IA, Cosmos),
 * porque Azure Static Web Apps despliega la carpeta api/ por separado y no puede importar ../src.
 *
 * Uso: npm run build:api
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEST = path.join(ROOT, 'api', 'src', 'shared');

const SHARED_FILES = [
  'src/utils/financialMath.js',
  'src/utils/transactionEngine.js',
  'src/utils/commitments.js',
  'src/utils/forecast.js',
  'src/utils/insights.js',
  'src/services/aiParser.js',
  'src/services/cosmosSync.js',
  'src/services/pushStore.js'
];

const ALLOWED_PACKAGES = new Set(['@azure/cosmos']);

fs.rmSync(DEST, { recursive: true, force: true });
fs.mkdirSync(DEST, { recursive: true });

const copied = new Set(SHARED_FILES.map(f => path.basename(f)));
const problems = [];

for (const rel of SHARED_FILES) {
  const source = fs.readFileSync(path.join(ROOT, rel), 'utf8');
  const header = `// ⚠️ ARCHIVO GENERADO por scripts/build-api.mjs desde ${rel}. No editar aquí.\n`;
  // En shared/ todos los módulos quedan en la misma carpeta: '../utils/x.js' pasa a './x.js'.
  const flattened = source.replace(
    /(^\s*import\s[^'"]*['"])\.{1,2}\/(?:[^'"]*\/)?([^'"/]+\.js)(['"])/gm,
    '$1./$2$3'
  );
  fs.writeFileSync(path.join(DEST, path.basename(rel)), header + flattened);

  // Toda importación debe resolverse dentro de shared/ o ser un paquete instalado en api/.
  for (const [, spec] of source.matchAll(/^\s*import\s[^'"]*['"]([^'"]+)['"]/gm)) {
    if (spec.startsWith('.')) {
      if (!copied.has(path.basename(spec))) problems.push(`${rel} importa "${spec}", que no se copia a api/`);
    } else if (!ALLOWED_PACKAGES.has(spec)) {
      problems.push(`${rel} importa el paquete "${spec}": agrégalo a api/package.json y a ALLOWED_PACKAGES`);
    }
  }
}

if (problems.length) {
  console.error('❌ build:api encontró importaciones que la API no puede resolver:\n- ' + problems.join('\n- '));
  process.exit(1);
}
console.log(`✅ ${SHARED_FILES.length} módulos copiados a api/src/shared/`);
