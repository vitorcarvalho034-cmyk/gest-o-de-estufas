import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

// Regressões locais: não importa cliente/API/SDK; nenhum storage ou serviço real.
// Os hooks abaixo reproduzem deps e cleanup, mas não substituem ReactDOM/E2E.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
process.env.TZ = 'America/Sao_Paulo';
const require = createRequire(path.join(root, 'package.json'));
const { buildSync, transformSync } = require('esbuild');
const moment = require('moment');
function puro(arquivo) {
  const code = buildSync({ entryPoints: [path.join(root, 'src/lib', arquivo)], bundle: true, write: false,
    platform: 'node', format: 'cjs', external: ['moment'], alias: { '@': path.join(root, 'src') } }).outputFiles[0].text;
  assert.doesNotMatch(code, /supabaseClient|createClient\(/);
  const module = { exports: {} };
  new Function('require', 'module', 'exports', code)(require, module, module.exports);
  return module.exports;
}
const helpers = { ...puro('colheitaHastes.js'), ...puro('coresVariedades.js'), ...puro('estufasConfig.js'), ...puro('calendarioISO.js') };
const resultados = [];
const flush = async () => { for (let i = 0; i < 24; i++) await Promise.resolve(); };
function deferred() {
  let resolve, reject;
  const promise = new Promise((a, b) => { resolve = a; reject = b; });
  return { promise, resolve, reject };
}
function harness(file, name, seed = {}, overrides = {}) {
  const states = [], refs = [], dependencies = [], cleanups = [];
  let index = 0, pendingEffects = [], props = {};
  const calls = [], notices = [], queue = [], events = [], storage = new Map();
  const jsx = (type, props, ...children) => ({ type, props: props || {}, children: children.flat(Infinity) });
  const env = {
    React: { createElement: jsx }, moment, ...helpers,
    useState(init) {
      const i = index++;
      if (!(i in states)) states[i] = i in seed ? seed[i] : typeof init === 'function' ? init() : init;
      return [states[i], value => { states[i] = typeof value === 'function' ? value(states[i]) : value; }];
    },
    useEffect(fn, deps) {
      const i = index++, previous = dependencies[i];
      if (!previous || !deps || deps.length !== previous.length || deps.some((d, j) => !Object.is(d, previous[j]))) pendingEffects.push([i, fn]);
      dependencies[i] = deps;
    },
    useMemo(fn) { index++; return fn(); },
    useRef(init) { const i = index++; return refs[i] ||= { current: init }; },
    colheitasAPI: {
      listByAno: async ano => { calls.push(['listByAno', ano]); return []; },
      create: async d => { calls.push(['create', d]); return { ...d, id: 'mock' }; },
      update: async (id, d) => { calls.push(['update', id, d]); return d; },
    },
    canteirosAPI: { list: async () => [] },
    previsaoColheitaAPI: { list: async () => { calls.push(['previsao']); return []; } },
    descartesAPI: { create: async d => { calls.push(['descarte', d]); return d; } },
    obterStatusLeitura: () => ({ origem: 'servidor' }),
    toast: new Proxy({}, { get: (_, k) => (...args) => notices.push([k, ...args]) }),
    navigator: { onLine: true },
    window: { dispatchEvent: e => events.push(e.type), addEventListener() {}, removeEventListener() {} },
    Event: class { constructor(type) { this.type = type; } },
    localStorage: { getItem: k => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, String(v)) },
    enqueue: (entity, d) => queue.push([entity, d]),
    console: { warn: (...a) => calls.push(['warn', ...a]), log() {} },
    setTimeout, requestAnimationFrame: fn => fn(),
    ...overrides,
  };
  const original = fs.readFileSync(path.join(root, 'src', file), 'utf8');
  for (const line of original.match(/^import .*;$/gm) || []) {
    const match = line.match(/^import \{(.*?)\} from/);
    if (match) for (const part of match[1].split(',')) {
      const id = part.trim(); if (id && !(id in env)) env[id] = id;
    }
    const def = line.match(/^import ([A-Za-z_$][\w$]*) from/);
    if (def && !(def[1] in env)) env[def[1]] = def[1];
  }
  const source = original.replace(/^import .*;\n/gm, '').replace('export default function ' + name, 'function ' + name) + '\nthis.Component=' + name + ';';
  const js = transformSync(source, { loader: 'jsx', jsxFactory: 'React.createElement', target: 'es2022' }).code;
  vm.runInNewContext(js, env, { filename: file });
  const h = {
    states, refs, env, calls, notices, queue, storage, events,
    render(p = props) { props = p; index = 0; return env.Component(props); },
    effects() {
      const effects = pendingEffects; pendingEffects = [];
      for (const [i, fn] of effects) { cleanups[i]?.(); cleanups[i] = fn(); }
    },
    unmount() { for (const cleanup of cleanups) cleanup?.(); },
    async settle(p = props) { let tree; for (let i = 0; i < 4; i++) { tree = h.render(p); h.effects(); await flush(); } return h.render(p); },
  };
  return h;
}
function nodes(tree, out = []) {
  if (!tree || typeof tree !== 'object') return out;
  if (tree.type) out.push(tree);
  for (const child of tree.children || []) nodes(child, out);
  return out;
}
function text(tree) { return tree == null ? '' : typeof tree !== 'object' ? String(tree) : (tree.children || []).map(text).join(' '); }
function button(tree, label) {
  const found = nodes(tree).find(n => n.props.onClick && text(n).includes(label));
  assert.ok(found, 'Botão não encontrado: ' + label);
  return found;
}
const statValues = tree => nodes(tree).filter(n => typeof n.type === 'function' && n.type.name === 'StatCard').map(n => n.props.value);
const page = (seed = {}, overrides = {}) => harness('pages/Colheita.jsx', 'Colheita', { 11: 53, 12: 2026, ...seed }, overrides);
const lote = (seed = {}, overrides = {}) => harness('components/ColheitaLoteDialog.jsx', 'ColheitaLoteDialog', { 0: '1', 1: 'Mercado', 2: '2026-12-28', ...seed }, overrides);
const wizard = (seed = {}, overrides = {}) => harness('components/ColheitaWizard.jsx', 'ColheitaWizard', seed, overrides);
const rapido = (seed = {}, overrides = {}) => harness('components/ColheitaRapidaDialog.jsx', 'ColheitaRapidaDialog', seed, overrides);
const props = { open: true, onClose() {}, onSaved() {}, onOpenCompleto() {} };
const form = { estufa: '1', lado: 'A', vao: '1', canteiro: '1', variedade: 'Calimero Pink', destino: 'Mercado', cestos: '1', macos: '2', hastes_avulsas: '', data_colheita: '2026-12-28' };
const c1 = { id: 'e1', estufa: 1, lado: 'A', vao: 1, numero: 1, variedades: [{ nome: 'Calimero Pink' }] };
const c3 = { ...c1, id: 'e3', estufa: 3 };
const registro = (id, dia, extra = {}) => ({ id, data_colheita: dia, semana: moment(dia).isoWeek(), ...c1, id, variedade: 'Calimero Pink', destino: 'Mercado', hastes: 60, cestos: 1, ...extra });
async function test(nome, fn) {
  try { await fn(); resultados.push({ teste: nome, status: 'passou' }); console.log('OK', nome); }
  catch (error) { resultados.push({ teste: nome, status: 'falhou', erro: error.stack }); console.error('FALHOU', nome, error); process.exitCode = 1; }
}

await test('falha de colheita não vira zero; aviso persistente e retry', async () => {
  const h = page({}, { colheitasAPI: { listByAno: async () => { throw Error('falha mock'); } } });
  let tree = await h.settle();
  assert.ok(statValues(tree).every(v => v === '—'));
  assert.doesNotMatch(text(tree), /Nenhuma colheita registrada/);
  assert.match(text(tree), /Não foi possível carregar/);
  h.render(); assert.match(text(h.render()), /Não foi possível carregar/);
  h.env.colheitasAPI.listByAno = async () => [];
  button(tree, 'Tentar novamente').props.onClick(); tree = await h.settle();
  assert.ok(statValues(tree).every(v => String(v) === '0'));
  assert.match(text(tree), /Nenhuma colheita registrada/);
});
await test('único efeito anual, bordas civis necessárias e sem reload por semana', async () => {
  const h = page(); await h.settle();
  assert.deepEqual(h.calls.filter(c => c[0] === 'listByAno').map(c => c[1]), [2026, 2025, 2027]);
  assert.equal(h.calls.filter(c => c[0] === 'previsao').length, 1);
  const total = h.calls.length;
  h.states[11] = 52; await h.settle(); assert.equal(h.calls.length, total);
  const semBorda = page({ 11: 20, 12: 2018 }); await semBorda.settle();
  assert.deepEqual(semBorda.calls.filter(c => c[0] === 'listByAno').map(c => c[1]), [2018]);
});
await test('erro da previsão não esconde colheita válida nem inventa meta zero', async () => {
  const h = page({}, { colheitasAPI: { listByAno: async () => [registro('valida', '2026-12-28')] }, previsaoColheitaAPI: { list: async () => { throw Error('previsão mock'); } } });
  const tree = await h.settle();
  assert.equal(h.states[0].length, 1); assert.equal(statValues(tree)[1], '60');
  assert.match(text(tree), /Previsão indisponível/); assert.match(text(tree), /Meta e percentual: —/);
  assert.doesNotMatch(text(tree), /Meta da Semana/);
});
await test('cache de colheita e previsão é identificado', async () => {
  const h = page({}, { obterStatusLeitura: () => ({ origem: 'cache', motivo: 'offline' }) });
  const tree = await h.settle(); assert.match(text(tree), /Colheitas em cache/); assert.match(text(tree), /Previsões em cache/);
});
await test('previsão fallback indisponível com [] não é leitura vazia válida', async () => {
  const h = page({}, { obterStatusLeitura: key => ({ origem: key.includes('previsao') ? 'indisponivel' : 'servidor' }) });
  const tree = await h.settle(); assert.equal(h.states[14].previsoes, 'erro'); assert.match(text(tree), /Previsão indisponível/);
});
await test('dedupe só por ID e filtro do ano ISO derivado da data', async () => {
  const dados = [registro('a', '2025-12-29'), registro('b', '2027-01-01'), registro('fora', '2027-01-04'), registro('c', '2026-05-01'), registro('d', '2026-05-01')];
  const h = page({}, { colheitasAPI: { listByAno: async () => dados } }); const tree = await h.settle();
  assert.deepEqual(Array.from(h.states[0], r => r.id), ['a', 'b', 'c', 'd']);
  assert.equal(statValues(tree)[2], 1); // S53 tem só b: a pertence à S1, embora ambos sejam ISO 2026.
});
await test('resposta de ano anterior e de efeito desmontado é ignorada', async () => {
  const jobs = [];
  const h = page({}, { colheitasAPI: { listByAno: ano => { const d = deferred(); jobs.push({ ano, ...d }); return d.promise; } } });
  h.render(); h.effects(); h.states[11] = 52; h.states[12] = 2025; h.render(); h.effects();
  for (const j of jobs.slice(3)) j.resolve([registro('atual', '2025-12-22')]); await flush();
  for (const j of jobs.slice(0, 3)) j.resolve([registro('antiga', '2026-12-28')]); await flush();
  assert.deepEqual(Array.from(h.states[0], r => r.id), ['atual']); assert.equal(h.states[14].ano, 2025);
  const d = deferred(); const outro = page({}, { colheitasAPI: { listByAno: () => d.promise } });
  outro.render(); outro.effects(); outro.unmount(); d.resolve([registro('desmontado', '2026-12-28')]); await flush(); assert.equal(outro.states[0].length, 0);
});
await test('retry mantém base anterior somente do mesmo ano ISO', async () => {
  const h = page({}, { colheitasAPI: { listByAno: async () => [registro('anterior', '2026-12-28')] } });
  await h.settle(); h.env.colheitasAPI.listByAno = async () => { throw Error('retry mock'); };
  h.states[13]++; let tree = await h.settle(); assert.equal(h.states[0][0].id, 'anterior'); assert.match(text(tree), /dados anteriores deste ano ISO/);
  h.states[12] = 2025; h.states[11] = 52;
  assert.ok(statValues(h.render()).every(v => v === '—')); // Mesmo antes do efeito, não mostra ano antigo.
  tree = await h.settle(); assert.equal(h.states[0].length, 0); assert.ok(statValues(tree).every(v => v === '—'));
});
await test('navegação S1 e S53 usa calendário ISO sem soma fixa 52', async () => {
  assert.deepEqual(helpers.navegarSemanaISO(1, 2026, -1), { semana: 52, ano: 2025 });
  assert.deepEqual(helpers.navegarSemanaISO(1, 2027, -1), { semana: 53, ano: 2026 });
  assert.deepEqual(helpers.navegarSemanaISO(53, 2026, 1), { semana: 1, ano: 2027 });
  const h = page({ 11: 1, 12: 2026 }); const tree = h.render();
  nodes(tree).find(n => n.type === 'button' && n.props.onClick).props.onClick();
  assert.equal(h.states[11], 52); assert.equal(h.states[12], 2025);
  assert.equal(helpers.intervaloSemanaISO(53, 2026).inicio, '2026-12-28');
  assert.equal(helpers.intervaloSemanaISO(53, 2026).fim, '2027-01-03');
});
await test('tendência em janeiro inclui S53 por datas e não fabrica zeros de outro ano', async () => {
  const antes = moment.now; moment.now = () => Date.parse('2027-01-04T12:00:00-03:00');
  try {
    const h = page({ 11: 1, 12: 2027 }); const tree = await h.settle();
    const chart = nodes(tree).find(n => n.type === 'BarChart');
    assert.deepEqual(Array.from(chart.props.data, r => r.semana), ['S47/2026', 'S48/2026', 'S49/2026', 'S50/2026', 'S51/2026', 'S52/2026', 'S53/2026', 'S1/2027']);
    assert.equal(chart.props.data[6].hastes, null);
  } finally { moment.now = antes; }
});
await test('ano inicial ISO e dia padrão local à noite nos três diálogos', async () => {
  const antes = moment.now; moment.now = () => Date.parse('2027-01-01T22:30:00-03:00');
  try {
    const h = harness('pages/Colheita.jsx', 'Colheita'); h.render(); assert.equal(h.states[11], 53); assert.equal(h.states[12], 2026);
    const q = rapido(); q.render(props); const w = wizard(); w.render(props);
    // Sem seed undefined para testar o inicializador verdadeiro.
    const semSeed = harness('components/ColheitaLoteDialog.jsx', 'ColheitaLoteDialog'); semSeed.render(props);
    assert.equal(q.states[0].data_colheita, '2027-01-01'); assert.equal(w.states[3].data_colheita, '2027-01-01'); assert.equal(semSeed.states[2], '2027-01-01');
  } finally { moment.now = antes; }
});
await test('lote mostra conversão por variedade sem referência indefinida', async () => {
  const fixa = { ...c1, estufa: 2, variedades: [{ nome: 'Sinzii White' }] };
  const h = lote({ 0: '2' }, { canteirosAPI: { list: async () => [fixa] } }); await h.settle(props);
  h.states[4].e1.cestos = '2'; const tree = h.render(); assert.match(text(tree), /80\s+h/);
  await button(tree, 'Salvar').props.onClick(); assert.equal(h.calls.find(c => c[0] === 'create')[1].hastes, 80);
});
await test('lote troca estufa; resposta antiga não apaga entradas atuais', async () => {
  const jobs = []; const h = lote({}, { canteirosAPI: { list: () => { const d = deferred(); jobs.push(d); return d.promise; } } });
  h.render(props); h.effects(); h.states[0] = '3'; let tree = h.render(); h.effects();
  assert.equal(button(h.render(), 'Salvar').props.disabled, true); assert.doesNotMatch(text(h.render()), /Lado A — Vão/);
  jobs[1].resolve([c1, c3]); await flush(); h.render(); h.states[4].e3.cestos = '2';
  jobs[0].resolve([c1, c3]); await flush(); tree = h.render();
  assert.equal(h.states[3][0].estufa, 3); assert.equal(h.states[4].e3.cestos, '2'); assert.equal(h.states[4].e1, undefined);
});
await test('lote offline usa cache próprio antes de API e não sobrescreve com vazio', async () => {
  let consultas = 0; const h = lote({}, { navigator: { onLine: false }, canteirosAPI: { list: async () => { consultas++; return []; } } });
  h.storage.set('canteiros_cache', JSON.stringify([c1])); const tree = await h.settle(props);
  assert.equal(consultas, 0); assert.deepEqual(JSON.parse(h.storage.get('canteiros_cache')), [c1]); assert.equal(h.states[3].length, 1); assert.match(text(tree), /cache local/);
});
await test('lote fallback [] indisponível preserva cache e não mostra falso vazio', async () => {
  const h = lote({}, { obterStatusLeitura: () => ({ origem: 'indisponivel' }) }); h.storage.set('canteiros_cache', JSON.stringify([c1]));
  let tree = await h.settle(props); assert.equal(h.states[3].length, 1); assert.deepEqual(JSON.parse(h.storage.get('canteiros_cache')), [c1]); assert.match(text(tree), /cache local/);
  const vazio = lote({}, { obterStatusLeitura: () => ({ origem: 'indisponivel' }) }); tree = await vazio.settle(props);
  assert.match(text(tree), /Canteiros indisponíveis/); assert.equal(button(tree, 'Salvar').props.disabled, true); assert.equal(vazio.storage.has('canteiros_cache'), false);
});
await test('retry do lote preserva entradas do mesmo contexto e bloqueia edição durante leitura', async () => {
  const h = lote({}, { canteirosAPI: { list: async () => [c1] } }); let tree = await h.settle(props); h.states[4].e1.cestos = '2';
  const d = deferred(); h.env.canteirosAPI.list = () => d.promise; h.states[10]++; h.render(); h.effects(); tree = h.render();
  assert.equal(button(tree, 'Salvar').props.disabled, true); assert.ok(nodes(tree).some(n => n.type === 'fieldset' && n.props.disabled));
  d.resolve([c1]); await flush(); h.render(); assert.equal(h.states[4].e1.cestos, '2');
});
await test('lote: cache vazio confiável é zero real, não indisponibilidade', async () => {
  const h = lote({}, { obterStatusLeitura: () => ({ origem: 'cache', motivo: 'offline' }) });
  const tree = await h.settle(props);
  assert.match(text(tree), /Canteiros em cache/);
  assert.equal(h.states[3].length, 0);
  assert.doesNotMatch(text(tree), /Canteiros indisponíveis/);
});
await test('lote: handler não grava nem enfileira enquanto canteiros carregam', async () => {
  const h = lote({}, { canteirosAPI: { list: async () => [c1] } }); await h.settle(props);
  h.states[4].e1.cestos = '2'; h.states[6] = true;
  await button(h.render(), 'Salvar').props.onClick();
  assert.equal(h.calls.filter(c => c[0] === 'create').length, 0); assert.equal(h.queue.length, 0);
});
await test('wizard: descarte falha após colheita confirmada; só descarte entra na fila', async () => {
  const h = wizard({ 0: 3, 3: { ...form, descarte_motivo: 'Doença', descarte_quantidade: '2' } }, { descartesAPI: { create: async () => { throw Error('descarte mock'); } } });
  h.queue.push(['Colheita', { id: 'anterior' }]); await button(h.render(props), 'Confirmar Colheita').props.onClick();
  assert.equal(h.calls.filter(c => c[0] === 'create').length, 1); assert.equal(h.queue.length, 2); assert.equal(h.queue[0][1].id, 'anterior'); assert.equal(h.queue[1][0], 'Descarte');
});
await test('wizard: colheita falha, descarte confirma; só colheita entra na fila', async () => {
  const h = wizard({ 0: 3, 3: { ...form, descarte_motivo: 'Doença', descarte_quantidade: '2' } }, { colheitasAPI: { create: async () => { throw Error('colheita mock'); } } });
  await button(h.render(props), 'Confirmar Colheita').props.onClick(); assert.equal(h.queue.length, 1); assert.equal(h.queue[0][0], 'Colheita'); assert.equal(h.calls.filter(c => c[0] === 'descarte').length, 1);
});
await test('wizard: fila falha após create; retry não reenvia colheita já confirmada', async () => {
  let tentativas = 0; const h = wizard({ 0: 3, 3: { ...form, descarte_motivo: 'Doença', descarte_quantidade: '2' } }, {
    descartesAPI: { create: async () => { throw Error('descarte mock'); } }, enqueue: () => { if (++tentativas === 1) throw Error('quota mock'); },
  });
  await button(h.render(props), 'Confirmar Colheita').props.onClick(); assert.equal(h.calls.filter(c => c[0] === 'create').length, 1);
  await button(h.render(), 'Confirmar Colheita').props.onClick(); assert.equal(h.calls.filter(c => c[0] === 'create').length, 1); assert.equal(tentativas, 2);
});
await test('edição mantém residual das hastes legadas de maços, sem coluna macos no payload', async () => {
  const q = rapido({ 0: form, 3: true }); button(q.render(props), 'Adicionar à lista').props.onClick();
  const salvo = q.states[6][0]; assert.equal(salvo.hastes, 72); assert.equal(salvo.macos, undefined);
  let fechou = 0; const h = wizard(); await h.settle({ ...props, onClose() { fechou++; }, editingColheita: { ...salvo, id: 'legado', pressas: 72 } });
  assert.equal(h.states[3].hastes_residuais, 12); assert.equal(h.states[3].macos, ''); h.states[3].cestos = '2'; h.states[0] = 3;
  await button(h.render(), 'Salvar Alterações').props.onClick(); const update = h.calls.find(c => c[0] === 'update')[2];
  assert.equal(update.hastes, 132); assert.equal(update.macos, undefined); assert.equal(update.hastes_residuais, undefined); assert.equal(fechou, 1);
});
await test('residual não fica negativo; macos explícito não é contado duas vezes', async () => {
  const h = wizard(); await h.settle({ ...props, editingColheita: { ...form, id: 'explícito', cestos: 1, macos: 2, hastes: 72 } });
  assert.equal(h.states[3].hastes_residuais, 0); h.states[0] = 3; await button(h.render(), 'Salvar Alterações').props.onClick(); assert.equal(h.calls.find(c => c[0] === 'update')[2].hastes, 72);
  const negativo = wizard(); await negativo.settle({ ...props, editingColheita: { ...form, id: 'sem-saldo', macos: undefined, hastes: 10, cestos: 1 } }); assert.equal(negativo.states[3].hastes_residuais, 0);
});
await test('sugestões do wizard com cleanup, catch e limpeza de local incompleto', async () => {
  const jobs = []; const h = wizard({ 3: form }, { canteirosAPI: { list: () => { const d = deferred(); jobs.push(d); return d.promise; } } });
  const p = { ...props, editingColheita: form }; h.render(p); h.effects(); h.states[3].canteiro = '2'; h.render(p); h.effects();
  const lista = [{ ...c1, variedades: [{ nome: 'C1' }] }, { ...c1, numero: 2, variedades: [{ nome: 'C2' }] }];
  jobs[1].resolve(lista); await flush(); jobs[0].resolve(lista); await flush(); assert.equal(h.states[2][0], 'C2');
  h.states[3].canteiro = ''; h.render(p); h.effects(); assert.equal(h.states[2].length, 0);
  h.states[3].canteiro = '3'; h.render(p); h.effects(); jobs[2].reject(Error('mock')); await flush();
  assert.match(h.states[4], /Digite a variedade manualmente/); assert.equal(h.states[2].length, 0);
});
await test('datas inválidas nunca são enviadas nem enfileiradas nos três diálogos', async () => {
  for (const data of ['', '2026-02-30', '2026-2-03', '2026-13-01']) {
    assert.equal(helpers.dataCivilValida(data), false);
    const q = rapido({ 0: { ...form, data_colheita: data }, 3: true }); let tree = q.render(props); const add = button(tree, 'Adicionar à lista'); assert.equal(add.props.disabled, true); add.props.onClick(); assert.equal(q.states[6].length, 0);
    const w = wizard({ 0: 3, 3: { ...form, data_colheita: data } }); await button(w.render(props), 'Confirmar Colheita').props.onClick(); assert.equal(w.calls.filter(c => c[0] === 'create').length, 0); assert.equal(w.queue.length, 0);
    const l = lote({}, { canteirosAPI: { list: async () => [c1] } }); await l.settle(props); l.states[2] = data; l.states[4].e1.cestos = '1'; tree = l.render(); assert.equal(button(tree, 'Salvar').props.disabled, true); await button(tree, 'Salvar').props.onClick(); assert.equal(l.calls.filter(c => c[0] === 'create').length, 0); assert.equal(l.queue.length, 0);
  }
});
await test('rápido valida todas as datas pendentes antes de confirmar ou enfileirar', async () => {
  const h = rapido({ 6: [{ ...form, _draftId: 'válido', hastes: 72 }, { ...form, data_colheita: '', _draftId: 'inválido', hastes: 72 }] });
  await button(h.render(props), 'Confirmar tudo').props.onClick(); assert.equal(h.calls.filter(c => c[0] === 'create').length, 0); assert.equal(h.queue.length, 0); assert.equal(h.states[6].length, 2);
});
await test('rápido: falha da fila após progresso parcial deixa somente item não concluído', async () => {
  let tentativas = 0; const h = rapido({ 6: ['a', 'b'].map(id => ({ ...form, _draftId: id, hastes: 72 })) }, { colheitasAPI: { create: async () => { if (++tentativas === 2) throw Error('rede mock'); } }, enqueue: () => { throw Error('quota mock'); } });
  await button(h.render(props), 'Confirmar tudo').props.onClick(); assert.equal(tentativas, 2); assert.deepEqual(Array.from(h.states[6], r => r._draftId), ['b']); assert.equal(h.states[5], false);
});
await test('rápido: callback visual falha sem deixar colheita para reenvio', async () => {
  const h = rapido({ 6: [{ ...form, _draftId: 'a', hastes: 72 }] }); await button(h.render({ ...props, onSaved: async () => { throw Error('visual mock'); } }), 'Confirmar tudo').props.onClick();
  assert.equal(h.states[6].length, 0); assert.equal(h.calls.filter(c => c[0] === 'create').length, 1); assert.equal(h.queue.length, 0);
});
await test('rápido: leitura de abertura obsoleta não substitui canteiros da nova janela', async () => {
  const jobs = []; const h = rapido({}, { canteirosAPI: { list: () => { const d = deferred(); jobs.push(d); return d.promise; } } });
  h.render(props); h.effects(); h.render({ ...props, open: false }); h.effects(); h.render(props); h.effects();
  jobs[1].resolve([c3]); await flush(); jobs[0].resolve([c1]); await flush(); assert.equal(h.states[1][0].estufa, 3);
});
await test('enqueue puro mantém fila anterior em armazenamento Map', async () => {
  const offline = puro('offlineQueue.js'); const store = new Map([['offline_queue_Colheita', JSON.stringify([{ _offlineId: 'anterior', hastes: 10 }])]]);
  const anterior = globalThis.localStorage;
  globalThis.localStorage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  try { offline.enqueue('Colheita', { hastes: 20 }); const fila = JSON.parse(store.get('offline_queue_Colheita')); assert.equal(fila.length, 2); assert.equal(fila[0]._offlineId, 'anterior'); }
  finally { if (anterior === undefined) delete globalThis.localStorage; else globalThis.localStorage = anterior; }
});

const resumo = { total: resultados.length, passou: resultados.filter(r => r.status === 'passou').length, resultados,
  limites: ['Mocks de hooks/API e funções puras; não é ReactDOM/E2E.', 'Nenhuma rede, credencial, SQL, Supabase real, build global ou alteração de schema.'] };
if (process.argv.includes('--json')) console.log(JSON.stringify(resumo, null, 2));
console.log(`${resumo.passou}/${resumo.total} regressões locais passaram. Nenhum acesso ao Supabase.`);
