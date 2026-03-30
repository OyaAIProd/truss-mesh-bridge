import { runImportEvals } from './eval-import.js';
import { runCallEvals } from './eval-call.js';

console.log('========================================');
console.log('  Mesh Bridge MCP — Evaluation Suite');
console.log('========================================\n');

// ── Import Evals ────────────────────────────────────────────────────

console.log('--- Import Evals ---\n');

const importResults = await runImportEvals();

for (const r of importResults.results) {
  const icon = r.passed ? 'PASS' : 'FAIL';
  console.log(`  [${icon}] ${r.name}`);
  console.log(`         ${r.details}`);
}

console.log(`\n  Import: ${importResults.passed}/${importResults.passed + importResults.failed} passed\n`);

// ── Call / Registry Evals ───────────────────────────────────────────

console.log('--- Call / Registry Evals ---\n');

const callResults = await runCallEvals();

for (const r of callResults.results) {
  const icon = r.passed ? 'PASS' : 'FAIL';
  console.log(`  [${icon}] ${r.name}`);
  console.log(`         ${r.details}`);
}

console.log(`\n  Call: ${callResults.passed}/${callResults.passed + callResults.failed} passed\n`);

// ── Summary ─────────────────────────────────────────────────────────

const totalPassed = importResults.passed + callResults.passed;
const totalFailed = importResults.failed + callResults.failed;
const total = totalPassed + totalFailed;

console.log('========================================');
console.log(`  TOTAL: ${totalPassed}/${total} passed`);

if (totalFailed > 0) {
  console.log(`  ${totalFailed} failure(s)`);
}

console.log('========================================');

process.exit(totalFailed > 0 ? 1 : 0);
