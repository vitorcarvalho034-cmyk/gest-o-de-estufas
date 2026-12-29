import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import moment from 'moment';

// Não importa supabaseClient nem SDK. O esbuild substitui APIs antes de resolver o arquivo.
// Nem credenciais, navegador, rede, registros reais ou storage real participam dos testes.
const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pagina = path.join(raiz, 'src/pages/PrevisaoColheita.jsx');
const fonte = fs.readFileSync(pagina, 'utf8');
const relogioOriginal = moment.now;
moment.now = () => Date.parse('2026-12-29T12:00:00Z');
globalThis.fetch = () => { throw new Error('Rede proibida nos testes'); };
Object.defineProperty(globalThis, 'navigator', { value: { onLine: true }, configurable: true });
globalThis.window = { dispatchEvent() {} };
globalThis.__previsaoMocks = { moment };
const componentes = 'Button Input Label Card CardContent CardHeader CardTitle Dialog DialogContent DialogHeader DialogTitle DialogFooter Table TableBody TableCell TableHead TableHeader TableRow Select SelectContent SelectItem SelectTrigger SelectValue CalendarClock Plus ChevronLeft ChevronRight Trash2 Zap Clock Leaf'.split(' ');
const bundle = await build({
  entryPoints: [pagina], bundle: true, write: false, format: 'esm', platform: 'node',
  jsx: 'transform', jsxFactory: 'jsxMock', jsxFragment: 'FragmentMock',
  tsconfigRaw: { compilerOptions: { jsx: 'react', jsxFactory: 'jsxMock', jsxFragmentFactory: 'FragmentMock' } },
  banner: { js: "const FragmentMock='fragment'; const jsxMock=(tag,props,...children)=>({tag,props:props||{},children});" },
  plugins: [{ name: 'somente-mocks-em-memoria', setup(b) {
    b.onResolve({ filter: /^(@\/api\/supabaseClient|@\/lib\/offlineQueue|react|moment|sonner|lucide-react|@\/components\/ui\/.*)$/ }, args => ({ path: args.path, namespace: 'mock' }));
    b.onLoad({ filter: /.*/, namespace: 'mock' }, args => {
      let contents;
      if (args.path === '@/api/supabaseClient') contents = 'const api=globalThis.__previsaoMocks.api; export const previsaoColheitaAPI=api.previsao, plantiosAPI=api.plantios, canteirosAPI=api.canteiros, pautaSemanaAPI=api.pauta; export function obterStatusLeitura(k){return globalThis.__previsaoMocks.status.get(k)||null;}';
      else if (args.path === '@/lib/offlineQueue') contents = 'export function enqueue(...args){return globalThis.__previsaoMocks.enqueue(...args);}';
      else if (args.path === 'react') contents = 'export function useState(...a){return globalThis.__previsaoMocks.hooks.useState(...a);} export function useRef(...a){return globalThis.__previsaoMocks.hooks.useRef(...a);} export function useEffect(...a){return globalThis.__previsaoMocks.hooks.useEffect(...a);}';
      else if (args.path === 'moment') contents = 'export default globalThis.__previsaoMocks.moment;';
      else if (args.path === 'sonner') contents = 'export const toast={error:(...a)=>globalThis.__previsaoMocks.erros.push(a.join(" ")),success:(...a)=>globalThis.__previsaoMocks.sucessos.push(a.join(" "))};';
      else contents = componentes.map(nome => `export const ${nome}='${nome}';`).join('\n');
      return { contents, loader: 'js' };
    });
    b.onResolve({ filter: /^@\// }, args => ({ path: path.join(raiz, 'src', args.path.slice(2) + '.js') }));
    b.onLoad({ filter: /PrevisaoColheita\.jsx$/ }, () => {
      const instrumentada = fonte.replace('  return (\n    <div className="p-6', `  globalThis.__previsaoMocks.exposto = {
        handlers: { loadPrevisoes, loadMercado, loadVariedadesDisponiveis, loadCanteirosProximos, tentarNovamente, navigateWeek, handleSubmit, handleDelete, autoPopulate, confirmarMercado, editarMercado, updateForm, handleConcluir, liberarOperacaoConferida },
        estado: { semana, ano, leitura, previsoes, loading, mercado, form, ocupado, salvandoMercado, falhaOperacao, canteirosProximos, variedadesPlantadas, statusAuxiliar },
        metricas: { totalHastes, hastesAnast, hastesAnast80, hastesAnast60, cestosAnast80, cestosAnast60, hastesMercado, hastesOfertas, hastesBarracao, hastesOfertaComplemento, cestosOfertas, cestosBarracao }
      };
  return (\n    <div className="p-6`);
      assert.notEqual(instrumentada, fonte, 'Instrumentação deve atingir o componente real');
      return { contents: instrumentada + '\nexport { getCurrentWeek, getCurrentYear, getWeekDates, canonizarVariedade, quantidadePrevisao, isAnastasia, isAnast60, isAnast80, agruparEstimativas, lerMercadoLocal, salvarMercadoLocal, inicioSemanaISO, navegarSemanaISO };\n', loader: 'jsx' };
    });
  } }],
});
assert.equal(bundle.outputFiles.length, 1);
assert.ok(!bundle.outputFiles[0].text.includes('createClient'), 'SDK não deve entrar no bundle de teste');
const defer = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
let atual;
const api = {
  previsao: {
    list: (...args) => atual.list(...args),
    create: (...args) => atual.create(...args),
    update: (...args) => atual.update(...args),
    delete: (...args) => atual.remove(...args),
  },
  plantios: { listAll: () => atual.listPlantios(), list: () => { throw new Error('Leitura limitada proibida'); } },
  canteiros: { list: () => atual.listCanteiros() },
  pauta: { getBySemana: (...args) => atual.getPauta(...args), upsert: (...args) => atual.upsert(...args) },
};
globalThis.__previsaoMocks.api = api;
const mod = await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString('base64')}`);
function ambiente(rows = []) {
  navigator.onLine = true;
  const storage = new Map();
  globalThis.localStorage = { getItem: k => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, String(v)), removeItem: () => { throw new Error('Nenhum storage deve ser apagado'); } };
  const slots = [];
  let cursor = 0;
  let effects = [];
  const status = new Map(['cache_previsao_500', 'cache_canteiros', 'cache_plantios_completo_todos'].map(k => [k, { origem: 'servidor' }]));
  const env = {
    rows: structuredClone(rows), plantios: [], canteiros: [], pauta: null, calls: [], storage, status,
    async list() { env.calls.push(['list']); return structuredClone(env.rows); },
    async create(data) { env.calls.push(['create', structuredClone(data)]); const row = { ...data, id: `novo-${env.calls.length}` }; env.rows.push(row); return row; },
    async update(id, data) { env.calls.push(['update', id, structuredClone(data)]); Object.assign(env.rows.find(r => r.id === id), data); return data; },
    async remove(id) { env.calls.push(['delete', id]); env.rows = env.rows.filter(r => r.id !== id); return true; },
    async listPlantios() { env.calls.push(['listAll']); return structuredClone(env.plantios); },
    async listCanteiros() { return structuredClone(env.canteiros); },
    async getPauta() { return env.pauta; },
    async upsert(s, a, data) { env.calls.push(['upsert', s, a, data]); env.pauta = data; return data; },
    render() { cursor = 0; effects = []; env.tree = mod.default(); env.exposto = globalThis.__previsaoMocks.exposto; env.effects = effects; return env.exposto; },
    async load() { await env.exposto.handlers.loadPrevisoes(); return env.render(); },
    form(variedade, hastes, estufa = null) { const h = env.exposto.handlers; h.updateForm('variedade', variedade); h.updateForm('hastes_previstas', hastes); h.updateForm('estufa', estufa); return env.render(); },
    setSemana(dir) { env.exposto.handlers.navigateWeek(dir); return env.render(); },
  };
  atual = env;
  Object.assign(globalThis.__previsaoMocks, {
    status, erros: [], sucessos: [], enqueue: (entidade, data) => env.calls.push(['enqueue', entidade, structuredClone(data)]),
    hooks: {
      useState(initial) { const idx = cursor++; if (!(idx in slots)) slots[idx] = typeof initial === 'function' ? initial() : initial; return [slots[idx], next => { slots[idx] = typeof next === 'function' ? next(slots[idx]) : next; }]; },
      useRef(initial) { const idx = cursor++; if (!(idx in slots)) slots[idx] = { current: initial }; return slots[idx]; },
      useEffect(fn, deps) { effects.push({ fn, deps }); },
    },
  });
  env.render();
  return env;
}
function texto(node) {
  if (node == null || typeof node === 'boolean') return '';
  if (Array.isArray(node)) return node.map(texto).join(' ').replace(/\s+/g, ' ').trim();
  if (typeof node !== 'object') return String(node);
  return node.children.map(texto).join(' ').replace(/\s+/g, ' ').trim();
}
function encontrar(node, condicao, out = []) {
  if (Array.isArray(node)) node.forEach(n => encontrar(n, condicao, out));
  else if (node && typeof node === 'object') { if (condicao(node)) out.push(node); node.children.forEach(n => encontrar(n, condicao, out)); }
  return out;
}
const p = (id, variedade, quantidade, extra = {}) => ({ id, semana: 53, ano: 2026, variedade, pressas_previstas: quantidade, ...extra });
const gravacoes = env => env.calls.filter(c => ['create', 'update', 'delete', 'enqueue'].includes(c[0]));
const resultados = [];
async function check(nome, fn) { await fn(); resultados.push(nome); console.log(`OK ${nome}`); }
const warnOriginal = console.warn;
const avisosSimulados = [];
console.warn = (...args) => avisosSimulados.push(args.map(arg => arg instanceof Error ? arg.message : String(arg)).join(' '));
try {
  await check('ISO navega 52/2026 → 53/2026 → 1/2027 e retorna pela semana 53', () => {
    assert.deepEqual(mod.navegarSemanaISO(52, 2026, 1), { semana: 53, ano: 2026 });
    assert.deepEqual(mod.navegarSemanaISO(53, 2026, 1), { semana: 1, ano: 2027 });
    assert.deepEqual(mod.navegarSemanaISO(1, 2027, -1), { semana: 53, ano: 2026 });
    const e = ambiente(); e.setSemana(1); assert.equal(e.exposto.estado.ano, 2027); e.setSemana(-1); assert.equal(e.exposto.estado.semana, 53);
  });
  await check('Inicialização no ano novo usa ano ISO e intervalo não depende da data atual', () => {
    moment.now = () => Date.parse('2027-01-01T12:00:00Z');
    assert.equal(mod.getCurrentWeek(), 53); assert.equal(mod.getCurrentYear(), 2026);
    assert.deepEqual(mod.getWeekDates(1, 2025), { start: '30/12', end: '04/01' });
    assert.deepEqual(mod.getWeekDates(53, 2026), { start: '28/12', end: '02/01' });
    moment.now = () => Date.parse('2026-12-29T12:00:00Z');
  });
  await check('65 dias e 12 semanas preservados com classificação por ano ISO', async () => {
    const items = mod.agruparEstimativas([{ data_plantio: '2026-10-28', variedade: 'magnum', quantidade: 200 }], 53, 2026);
    assert.deepEqual(items, [{ variedade: 'ANASTASIA MAGNUM', hastes: 100 }]);
    const e = ambiente(); e.plantios = [{ data_plantio: '2026-10-09', variedade: 'magnum', estufa: 1, lado: 'A', vao: 1, canteiro: 1 }];
    await e.exposto.handlers.loadCanteirosProximos(); e.render();
    assert.equal(e.exposto.estado.canteirosProximos[0].anoColheita, 2026);
    assert.equal(e.exposto.estado.canteirosProximos[0].semColheita, 53);
  });
  await check('Aliases Anastasia 60/80 e fatores/destinos comerciais permanecem íntegros', async () => {
    for (const nome of ['magnum', 'FUEGO', 'fibre']) { assert.equal(mod.isAnastasia(nome), true); assert.equal(mod.isAnast60(nome), true); }
    assert.equal(mod.isAnast80('cipria'), true); assert.equal(mod.isAnastasia('CAL.PINK'), false);
    const e = ambiente([p('a', 'magnum', '1000'), p('b', 'CAL.PINK', '100')]); await e.load();
    assert.equal(e.exposto.metricas.totalHastes, 1100); assert.equal(e.exposto.metricas.hastesAnast, 1000);
    assert.equal(e.exposto.metricas.hastesOfertas, 1000); assert.equal(e.exposto.metricas.hastesBarracao, 100);
    assert.equal(e.exposto.metricas.cestosAnast60, 16); assert.equal(e.exposto.metricas.cestosOfertas, 16); assert.equal(e.exposto.metricas.cestosBarracao, 2);
    e.exposto.handlers.editarMercado('0.5'); e.render(); assert.equal(e.exposto.metricas.hastesMercado, 30); assert.equal(e.exposto.metricas.hastesBarracao, 70);
  });
  await check('Falha sem cache é indisponível, não total zero nem ausência legítima', async () => {
    const e = ambiente(); e.list = async () => { throw new TypeError('Failed to fetch'); };
    await e.load(); assert.equal(e.exposto.estado.leitura.disponivel, false);
    assert.ok(texto(e.tree).includes('Indisponível')); assert.ok(!texto(e.tree).includes('Nenhuma previsão para esta semana'));
    assert.ok(texto(e.tree).includes('Tentar atualizar novamente'));
  });
  await check('Status indisponível mesmo com retorno vazio não é tratado como zero', async () => {
    const e = ambiente(); e.status.set('cache_previsao_500', { origem: 'indisponivel' }); await e.load();
    assert.equal(e.exposto.estado.leitura.disponivel, false); assert.ok(e.exposto.estado.leitura.erro);
  });
  await check('Zero legítimo em servidor vazio tem total zero e Mercado permite confirmar zero', async () => {
    const e = ambiente(); await e.load(); await e.exposto.handlers.loadMercado(); e.render();
    assert.equal(e.exposto.estado.leitura.disponivel, true); assert.ok(texto(e.tree).includes('0 hastes'));
    assert.ok(texto(e.tree).includes('Nenhuma previsão para esta semana'));
    e.exposto.handlers.editarMercado('0'); e.render(); await e.exposto.handlers.confirmarMercado(); e.render();
    assert.equal(e.exposto.estado.mercado.confirmado, true); assert.equal(e.calls.find(c => c[0] === 'upsert')[3].cestos_mercado, 0);
  });
  await check('Falha após leitura válida mantém dados e total; retry recupera', async () => {
    const e = ambiente([p('a', 'CAL.PINK', 100)]); await e.load();
    const list = e.list; e.list = async () => { throw new Error('timeout'); }; await e.load();
    assert.equal(e.exposto.metricas.totalHastes, 100); assert.ok(e.exposto.estado.leitura.erro);
    e.list = list; await e.load(); assert.equal(e.exposto.estado.leitura.erro, '');
  });
  await check('Cache é sinalizado e continua válido; envio online em cache não grava cegamente', async () => {
    const e = ambiente([p('a', 'CAL.PINK', 100)]); e.status.set('cache_previsao_500', { origem: 'cache', stale: true }); await e.load();
    assert.ok(texto(e.tree).includes('cache')); e.form('CAL.PINK', '40'); await e.exposto.handlers.handleSubmit(); e.render();
    assert.equal(gravacoes(e).length, 0); assert.equal(e.exposto.estado.form.hastes_previstas, '40');
  });
  await check('Resposta antiga de previsão não sobrescreve semana nova nem loading', async () => {
    const e = ambiente(); const old = defer(); e.list = () => old.promise;
    const pending = e.exposto.handlers.loadPrevisoes(); e.setSemana(1);
    e.list = async () => [p('nova', 'CAL.PINK', 200, { semana: 1, ano: 2027 })]; await e.load();
    old.resolve([p('antiga', 'CAL.PINK', 100)]); await pending; e.render();
    assert.equal(e.exposto.estado.previsoes[0].id, 'nova'); assert.equal(e.exposto.estado.loading, false);
  });
  await check('Resposta atrasada de Mercado não substitui valor da semana atual', async () => {
    const e = ambiente(); const old = defer(); e.getPauta = () => old.promise;
    const pending = e.exposto.handlers.loadMercado(); e.setSemana(1); e.getPauta = async () => ({ cestos_mercado: 8 });
    await e.exposto.handlers.loadMercado(); e.render(); old.resolve({ cestos_mercado: 5 }); await pending; e.render();
    assert.equal(e.exposto.estado.mercado.valor, '8');
  });
  await check('Último token vence mesmo em duas leituras da mesma semana', async () => {
    const e = ambiente(); const old = defer(); e.list = () => old.promise; const pending = e.exposto.handlers.loadPrevisoes();
    e.list = async () => [p('nova', 'CAL.PINK', 200)]; await e.load(); old.resolve([p('antiga', 'CAL.PINK', 100)]); await pending; e.render();
    assert.equal(e.exposto.metricas.totalHastes, 200);
  });
  await check('Loads de variedades/canteiros também rejeitam resposta de outra semana', async () => {
    const e = ambiente(); const old = defer(); e.listPlantios = () => old.promise;
    const pv = e.exposto.handlers.loadVariedadesDisponiveis(), pc = e.exposto.handlers.loadCanteirosProximos();
    e.setSemana(1); e.listPlantios = async () => []; await e.exposto.handlers.loadVariedadesDisponiveis(); await e.exposto.handlers.loadCanteirosProximos();
    old.resolve([{ data_plantio: '2026-10-09', variedade: 'Variedade atrasada', estufa: 1 }]); await Promise.all([pv, pc]); e.render();
    assert.ok(!e.exposto.estado.variedadesPlantadas.includes('VARIEDADE ATRASADA')); assert.equal(e.exposto.estado.canteirosProximos.length, 0);
  });
  await check('Falha auxiliar preserva variedades e canteiros; cache informa origem', async () => {
    const e = ambiente(); e.plantios = [{ data_plantio: '2026-10-09', variedade: 'Nova variedade', estufa: 2 }];
    e.status.set('cache_plantios_completo_todos', { origem: 'cache' });
    await e.exposto.handlers.loadVariedadesDisponiveis(); await e.exposto.handlers.loadCanteirosProximos(); e.render();
    const anterior = structuredClone(e.exposto.estado.canteirosProximos); assert.ok(e.exposto.estado.statusAuxiliar.canteiros.includes('cache'));
    e.listPlantios = async () => { throw new Error('offline sem base'); };
    await e.exposto.handlers.loadVariedadesDisponiveis(); await e.exposto.handlers.loadCanteirosProximos(); e.render();
    assert.deepEqual(e.exposto.estado.canteirosProximos, anterior); assert.ok(e.exposto.estado.variedadesPlantadas.includes('NOVA VARIEDADE'));
  });
  await check('Soma online canônica por estufa preserva campo legado, inclusive zero', async () => {
    const e = ambiente([p('a', 'CAL.PINK', 100, { estufa: '1', hastes_previstas: 0 })]); await e.load();
    e.form('Calimero Pink', '40', 1); await e.exposto.handlers.handleSubmit(); e.render();
    assert.deepEqual(e.calls.find(c => c[0] === 'update'), ['update', 'a', { variedade: 'CALIMERO PINK', hastes_previstas: 40 }]);
    assert.equal(e.exposto.estado.form.variedade, ''); assert.equal(e.exposto.estado.form.estufa, 1);
    e.form('CAL.PINK', '10', 2); await e.exposto.handlers.handleSubmit(); assert.equal(e.calls.filter(c => c[0] === 'create').length, 1);
  });
  await check('Variedade vazia/inválida e quantidades zero/negativa/fracionária/infinita são rejeitadas', async () => {
    for (const [v, q] of [[' ', '1'], [null, '1'], [5, '1'], ['CAL.PINK', '0'], ['CAL.PINK', '-4'], ['CAL.PINK', '1.2'], ['CAL.PINK', 'Infinity'], ['CAL.PINK', 'NaN'], ['CAL.PINK', '4abc'], ['CAL.PINK', '']]) {
      const e = ambiente(); e.form(v, q); await e.exposto.handlers.handleSubmit(); assert.equal(gravacoes(e).length, 0, `${v}/${q}`);
    }
  });
  await check('Falha de envio online preserva formulário, não enfileira e bloqueia repetição cega', async () => {
    const e = ambiente(); e.form('CAL.PINK', '40');
    e.create = async data => { e.calls.push(['create', data]); throw new TypeError('Failed to fetch'); };
    const handler = e.exposto.handlers.handleSubmit; await handler(); await handler(); e.render();
    assert.equal(e.exposto.estado.form.hastes_previstas, '40'); assert.equal(e.exposto.estado.ocupado, false);
    assert.equal(e.calls.filter(c => c[0] === 'create').length, 1); assert.equal(e.calls.filter(c => c[0] === 'enqueue').length, 0);
    assert.ok(e.exposto.estado.falhaOperacao.includes('desconhecido'));
    e.exposto.handlers.handleConcluir(); e.render(); assert.equal(e.exposto.estado.form.hastes_previstas, '40');
    await e.load(); e.exposto.handlers.liberarOperacaoConferida(); e.render(); assert.equal(e.exposto.estado.falhaOperacao, null);
  });
  await check('Falha de update também é capturada sem perda do formulário', async () => {
    const e = ambiente([p('a', 'CAL.PINK', 100)]); e.form('CAL.PINK', '40');
    e.update = async () => { throw new Error('permissão simulada'); }; await e.exposto.handlers.handleSubmit(); e.render();
    assert.equal(e.exposto.estado.form.hastes_previstas, '40'); assert.equal(e.exposto.metricas.totalHastes, 100); assert.ok(e.exposto.estado.falhaOperacao);
  });
  await check('Offline explícito usa somente fila existente e não altera base do servidor', async () => {
    const e = ambiente([p('a', 'CAL.PINK', 100)]); await e.load(); e.form('CAL.PINK', '40'); navigator.onLine = false;
    await e.exposto.handlers.handleSubmit(); e.render();
    assert.equal(e.calls.filter(c => c[0] === 'enqueue').length, 1); assert.equal(e.rows[0].pressas_previstas, 100);
    assert.ok(globalThis.__previsaoMocks.sucessos[0].includes('não inclui pendentes'));
  });
  await check('Delete parcial para na falha, preserva linhas não removidas e informa incerteza', async () => {
    const e = ambiente([p('a', 'CAL.PINK', 100), p('b', 'CAL.PINK', 40), p('c', 'CAL.PINK', 10)]); await e.load();
    const remove = e.remove; e.remove = async id => { if (id === 'b') { e.calls.push(['delete', id]); throw new Error('timeout'); } return remove(id); };
    await e.exposto.handlers.handleDelete(['a', 'b', 'c']); e.render();
    assert.deepEqual(e.rows.map(r => r.id), ['b', 'c']); assert.equal(e.exposto.estado.ocupado, false); assert.ok(e.exposto.estado.falhaOperacao.includes('parcial'));
  });
  await check('AutoPopulate usa listAll e repetição preserva manual/aliases sem gerar de novo', async () => {
    const e = ambiente([p('manual', 'magnum', 77, { estufa: 2 })]);
    e.plantios = [{ data_plantio: '2026-10-28', variedade: 'MAGNUM', quantidade: 200 }, { data_plantio: '2026-10-28', variedade: 'CAL.PINK', quantidade: 100 }];
    await e.exposto.handlers.autoPopulate(); e.render(); await e.exposto.handlers.autoPopulate(); e.render();
    assert.equal(e.calls.filter(c => c[0] === 'create').length, 1); assert.equal(e.rows.find(r => r.id === 'manual').pressas_previstas, 77);
    assert.equal(e.rows.find(r => r.variedade === 'CALIMERO PINK').pressas_previstas, 50); assert.ok(e.calls.some(c => c[0] === 'listAll'));
  });
  await check('AutoPopulate simultâneo é bloqueado antes de carregar plantios', async () => {
    const e = ambiente(); const wait = defer(); e.listPlantios = () => { e.calls.push(['listAll']); return wait.promise; };
    const primeiro = e.exposto.handlers.autoPopulate(); await e.exposto.handlers.autoPopulate();
    wait.resolve([{ data_plantio: '2026-10-28', variedade: 'CAL.PINK', quantidade: 100 }]); await primeiro; e.render();
    assert.equal(e.calls.filter(c => c[0] === 'listAll').length, 1); assert.equal(e.calls.filter(c => c[0] === 'create').length, 1); assert.equal(e.exposto.estado.ocupado, false);
  });
  await check('AutoPopulate ignora quantidade zero/datas inválidas e trata falha parcial sem repetir cegamente', async () => {
    assert.deepEqual(mod.agruparEstimativas([{ data_plantio: '2026-10-28', variedade: 'CAL.PINK', quantidade: 0 }, { data_plantio: '2026-02-30', variedade: 'CAL.PINK', quantidade: 100 }], 53, 2026), []);
    const e = ambiente(); e.plantios = [{ data_plantio: '2026-10-28', variedade: 'CAL.PINK', quantidade: 100 }, { data_plantio: '2026-10-28', variedade: 'magnum', quantidade: 200 }];
    const create = e.create; e.create = data => { if (data.variedade === 'ANASTASIA MAGNUM') throw new Error('timeout'); return create(data); };
    await e.exposto.handlers.autoPopulate(); e.render(); assert.equal(e.rows.length, 1); assert.ok(e.exposto.estado.falhaOperacao); assert.equal(e.exposto.estado.ocupado, false);
    await e.exposto.handlers.autoPopulate(); assert.equal(e.rows.length, 1);
  });
  await check('Mercado falha no upsert: conserva local pendente, sem confirmação compartilhada; retry confirma', async () => {
    const e = ambiente(); await e.exposto.handlers.loadMercado(); e.render(); e.exposto.handlers.editarMercado('5'); e.render();
    const upsert = e.upsert; e.upsert = async () => { throw new TypeError('Failed to fetch'); };
    await e.exposto.handlers.confirmarMercado(); e.render();
    assert.equal(e.exposto.estado.mercado.confirmado, false); assert.equal(e.exposto.estado.mercado.pendente, true); assert.equal(e.storage.get('mercado_cestos_2026_53'), '5');
    assert.equal(JSON.parse(e.storage.get('mercado_cestos_2026_53_status')).pendente, true); assert.ok(e.exposto.estado.mercado.erro);
    e.pauta = { cestos_mercado: 2 }; await e.exposto.handlers.loadMercado(); e.render(); assert.equal(e.exposto.estado.mercado.valor, '5');
    e.upsert = upsert; await e.exposto.handlers.confirmarMercado(); e.render(); assert.equal(e.exposto.estado.mercado.confirmado, true);
    assert.equal(JSON.parse(e.storage.get('mercado_cestos_2026_53_status')).pendente, false); assert.equal(e.storage.get('mercado_cestos_2026_53'), '5');
  });
  await check('Mercado legado e leitura offline nunca alegam confirmação no servidor', async () => {
    const e = ambiente(); e.storage.set('mercado_cestos_2026_53', '5'); navigator.onLine = false;
    await e.exposto.handlers.loadMercado(); e.render(); assert.equal(e.exposto.estado.mercado.valor, '5'); assert.equal(e.exposto.estado.mercado.confirmado, false);
    assert.equal(e.exposto.estado.mercado.pendente, true);
  });
  await check('Mercado simultâneo e falha de storage são tratados, conservando formulário', async () => {
    const e = ambiente(); await e.exposto.handlers.loadMercado(); e.render(); e.exposto.handlers.editarMercado('5'); e.render();
    globalThis.localStorage.setItem = () => { throw new Error('SecurityError'); };
    const wait = defer(); e.upsert = () => { e.calls.push(['upsert']); return wait.promise; };
    const primeiro = e.exposto.handlers.confirmarMercado(); await e.exposto.handlers.confirmarMercado(); wait.reject(new Error('offline')); await primeiro; e.render();
    assert.equal(e.calls.filter(c => c[0] === 'upsert').length, 1); assert.equal(e.exposto.estado.mercado.valor, '5'); assert.equal(e.exposto.estado.salvandoMercado, false); assert.equal(e.exposto.estado.mercado.confirmado, false);
  });
  await check('Por Estufa separa Sem estufa e aceita campos numéricos textuais sem mudar total', async () => {
    const e = ambiente([p('sem', 'CAL.PINK', 100), p('e1', 'CAL.PINK', 40, { estufa: '1' })]); await e.load();
    const botao = encontrar(e.tree, n => n.tag === 'button' && texto(n) === 'Por Estufa')[0]; assert.ok(botao); botao.props.onClick(); e.render();
    const cards = encontrar(e.tree, n => n.tag === 'Card');
    const sem = cards.find(n => texto(n).includes('Sem estufa')), um = cards.find(n => texto(n).includes('Estufa 1'));
    assert.ok(sem); assert.ok(um); assert.ok(texto(sem).includes('100 hastes')); assert.ok(texto(um).includes('40 hastes')); assert.equal(e.exposto.metricas.totalHastes, 140);
  });
  await check('Cleanup do effect invalida todas as leituras pendentes', async () => {
    const e = ambiente(); const wait = defer(); e.list = () => wait.promise;
    const cleanup = e.effects[0].fn(); cleanup(); wait.resolve([p('atrasada', 'CAL.PINK', 100)]);
    await new Promise(resolve => setImmediate(resolve)); e.render(); assert.equal(e.exposto.estado.previsoes.length, 0);
  });
  await check('Envio em curso bloqueia repetição, edição de formulário e navegação', async () => {
    const e = ambiente(); e.form('CAL.PINK', '40'); const wait = defer();
    e.list = () => wait.promise; const primeiro = e.exposto.handlers.handleSubmit();
    await e.exposto.handlers.handleSubmit(); e.exposto.handlers.updateForm('hastes_previstas', '90'); e.exposto.handlers.navigateWeek(1); e.render();
    assert.equal(e.exposto.estado.semana, 53); assert.equal(e.exposto.estado.form.hastes_previstas, '40');
    wait.resolve([]); await primeiro; e.render(); assert.equal(e.calls.filter(c => c[0] === 'create').length, 1); assert.equal(e.exposto.estado.ocupado, false);
  });
  await check('Mercado mantém pendente em memória quando nenhum valor pôde ser salvo no storage', async () => {
    const e = ambiente(); await e.exposto.handlers.loadMercado(); e.render();
    globalThis.localStorage.setItem = () => { throw new Error('SecurityError'); };
    e.exposto.handlers.editarMercado('9'); e.render(); e.upsert = async () => { throw new Error('timeout'); };
    await e.exposto.handlers.confirmarMercado(); e.render(); e.pauta = { cestos_mercado: 1 };
    await e.exposto.handlers.loadMercado(); e.render(); assert.equal(e.exposto.estado.mercado.valor, '9'); assert.equal(e.exposto.estado.mercado.confirmado, false);
  });
  await check('Limite global de previsões continua detectável e registrado, sem simular nova API', async () => {
    const e = ambiente([...Array.from({ length: 500 }, (_, i) => p(String(i), 'CAL.PINK', 1)), p('fora-do-limite', 'CAL.PINK', 40, { semana: 52 })]);
    e.list = async () => e.rows.slice(0, 500); e.setSemana(-1); await e.load();
    assert.equal(e.exposto.estado.previsoes.length, 0); assert.ok(e.rows.some(r => r.semana === 52));
  });
  console.log(JSON.stringify({ testes: resultados.length, resultados, limites: ['Leitura de previsões continua limitada globalmente a 500 antes do filtro.', 'Fila offline existente não é combinada com totais e não possui nova política de merge.', 'Soma e upsert não oferecem idempotência remota ou proteção concorrente entre dispositivos.', 'Sem teste de rede, Supabase real, render visual ou build global.'] }, null, 2));
} finally {
  moment.now = relogioOriginal;
  console.warn = warnOriginal;
}
