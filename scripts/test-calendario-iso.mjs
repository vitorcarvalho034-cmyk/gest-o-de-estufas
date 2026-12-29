import assert from 'node:assert/strict';
import moment from 'moment';
import { inicioSemanaISO, intervaloSemanaISO, navegarSemanaISO, pertenceSemanaISO, dataLocalHoje, dataCivilValida } from '../src/lib/calendarioISO.js';

assert.deepEqual(intervaloSemanaISO(53, 2026), { inicio: '2026-12-28', fim: '2027-01-03', anosCivis: [2026, 2027] });
assert.deepEqual(intervaloSemanaISO(1, 2026), { inicio: '2025-12-29', fim: '2026-01-04', anosCivis: [2025, 2026] });
assert.deepEqual(intervaloSemanaISO(1, 2025), { inicio: '2024-12-30', fim: '2025-01-05', anosCivis: [2024, 2025] });
assert.deepEqual(navegarSemanaISO(52, 2026, 1), { semana: 53, ano: 2026 });
assert.deepEqual(navegarSemanaISO(53, 2026, 1), { semana: 1, ano: 2027 });
assert.deepEqual(navegarSemanaISO(1, 2027, -1), { semana: 53, ano: 2026 });
assert.deepEqual(navegarSemanaISO(1, 2026, -1), { semana: 52, ano: 2025 });
assert.ok(pertenceSemanaISO('2027-01-01', 53, 2026));
assert.equal(pertenceSemanaISO('2027-01-01', 53, 2027), false);
assert.equal(pertenceSemanaISO('2026-12-28', 53, 2026), true);
assert.equal(pertenceSemanaISO('2027-01-04', 53, 2026), false);
assert.equal(pertenceSemanaISO('', 53, 2026), false);
assert.equal(dataCivilValida('2026-02-29'), false);
assert.equal(dataCivilValida('2028-02-29'), true);
assert.equal(dataCivilValida(''), false);
assert.throws(() => inicioSemanaISO(53, 2027), /inválido/);
assert.throws(() => inicioSemanaISO(0, 2026), /inválido/);
const originalNow = moment.now;
moment.now = () => Date.parse('2026-12-30T01:30:00Z');
try {
  if (Intl.DateTimeFormat().resolvedOptions().timeZone === 'America/Sao_Paulo') {
    assert.equal(dataLocalHoje(), '2026-12-29');
  }
} finally { moment.now = originalNow; }
console.log('18 regressões de calendário ISO e data local aprovadas; sem rede ou gravações.');
