import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { carregarAPIEmMemoria, storageEmMemoria } from './test-leitura-completa.mjs';

let total = 0;
async function check(nome, testar) {
  await testar();
  total++;
  console.log(`OK ${nome}`);
}
const plain = valor => JSON.parse(JSON.stringify(valor));
const salvarCache = (store, chave, data, extra = {}) => store.set(chave, JSON.stringify({ ts: Date.now(), data, ...extra }));
function mockClient(responder = () => ({ data: [], error: null })) {
  const chamadas = [];
  return {
    chamadas,
    from(tabela) {
      const detalhes = { tabela, operacao: 'leitura', payload: null, filtros: [], ordens: [] };
      const q = {
        select: () => q,
        order: (campo, opcoes) => { detalhes.ordens.push([campo, opcoes]); return q; },
        gte: (campo, valor) => { detalhes.filtros.push(['gte', campo, valor]); return q; },
        lte: (campo, valor) => { detalhes.filtros.push(['lte', campo, valor]); return q; },
        eq: (campo, valor) => { detalhes.filtros.push(['eq', campo, valor]); return q; },
        limit: valor => { detalhes.limit = valor; return q; },
        insert: payload => { detalhes.operacao = 'insert'; detalhes.payload = payload; return q; },
        update: payload => { detalhes.operacao = 'update'; detalhes.payload = payload; return q; },
        upsert: (payload, opcoes) => { detalhes.operacao = 'upsert'; detalhes.payload = payload; detalhes.opcoes = opcoes; return q; },
        delete: () => { detalhes.operacao = 'delete'; return q; },
        single: () => executar(), maybeSingle: () => executar(),
        range: (inicio, fim) => { detalhes.range = [inicio, fim]; return executar(); },
        then: (resolve, reject) => executar().then(resolve, reject),
      };
      function executar() { chamadas.push(plain(detalhes)); return Promise.resolve().then(() => responder(detalhes)); }
      return q;
    },
  };
}
function montarAPI(opcoes = {}) {
  const store = new Map();
  const storage = storageEmMemoria(store);
  const client = opcoes.client ?? mockClient();
  return { store, storage, client, ...carregarAPIEmMemoria({ ...opcoes, client, storage: opcoes.storage ?? storage }) };
}

await check('listas legadas offline sem cache rejeitam e registram indisponível', async () => {
  const { api, client } = montarAPI({ online: false });
  for (const [executar, chave] of [[() => api.canteirosAPI.list(), 'cache_canteiros'], [() => api.previsaoColheitaAPI.list(1000), 'cache_previsao_1000']]) {
    await assert.rejects(executar, /Sem base salva confiável/);
    assert.deepEqual(plain(api.obterStatusLeitura(chave)), { origem: 'indisponivel', motivo: 'offline', quantidade: null });
  }
  assert.equal(client.chamadas.length, 0);
});
await check('falha de conexão sem cache relança o erro original, não retorna zero', async () => {
  const erro = new Error('ERR_FAILED simulado');
  const { api } = montarAPI({ client: mockClient(() => ({ data: null, error: erro })) });
  await assert.rejects(() => api.canteirosAPI.list(), erro);
  assert.deepEqual(plain(api.obterStatusLeitura('cache_canteiros')), { origem: 'indisponivel', motivo: 'falha_conexao', quantidade: null });
});
await check('resposta vazia válida de servidor gera cache vazio e status com quantidade zero', async () => {
  const { api, store, navigator } = montarAPI();
  assert.equal((await api.canteirosAPI.list()).length, 0);
  assert.equal(api.obterStatusLeitura('cache_canteiros').origem, 'servidor');
  assert.equal(api.obterStatusLeitura('cache_canteiros').quantidade, 0);
  assert.deepEqual(JSON.parse(store.get('cache_canteiros')).data, []);
  navigator.onLine = false;
  assert.equal((await api.canteirosAPI.list()).length, 0);
  assert.equal(api.obterStatusLeitura('cache_canteiros').origem, 'cache');
});
await check('respostas null, objeto e string não são consultas vazias válidas', async () => {
  for (const data of [null, {}, '']) {
    const { api } = montarAPI({ client: mockClient(() => ({ data, error: null })) });
    await assert.rejects(() => api.previsaoColheitaAPI.list(), /Resposta inválida/);
    assert.equal(api.obterStatusLeitura('cache_previsao_500').origem, 'indisponivel');
  }
});
await check('cache JSON inválido, null ou data não array nunca vira lista vazia', async () => {
  for (const raw of ['{truncado', 'null', '{}', '{"data":null}', '{"data":{}}']) {
    const { api, store } = montarAPI({ online: false });
    store.set('cache_canteiros', raw);
    await assert.rejects(() => api.canteirosAPI.list(), /Sem base salva confiável/);
    assert.equal(store.get('cache_canteiros'), raw);
  }
});
await check('fallback legado preserva cache expirado, motivo e quantidade', async () => {
  const { api, store } = montarAPI({ client: mockClient(() => { throw new Error('rede simulada'); }) });
  salvarCache(store, 'cache_previsao_2000', [{ id: 'anterior' }], { ts: 1 });
  assert.equal((await api.previsaoColheitaAPI.list(2000))[0].id, 'anterior');
  const status = api.obterStatusLeitura('cache_previsao_2000');
  assert.equal(status.origem, 'cache');
  assert.equal(status.motivo, 'falha_conexao');
  assert.equal(status.quantidade, 1);
  assert.equal(status.stale, true);
});
await check('cache completo todos atende o ano filtrando o campo de cada tabela, nunca semana', async () => {
  const { api, store } = montarAPI({ online: false });
  for (const [tabela, campo, servico] of [['colheitas', 'data_colheita', api.colheitasAPI], ['descartes', 'data_descarte', api.descartesAPI]]) {
    salvarCache(store, `cache_${tabela}_completo_todos`, [
      { id: '2025', [campo]: '2025-12-31', semana: 1, ano: 2026 },
      { id: '2026', [campo]: '2026-12-31', semana: 53, ano: 2027 },
      { id: '2027', [campo]: '2027-01-01', semana: 53, ano: 2026 },
      { id: 'sem-data' },
    ]);
    assert.deepEqual(plain(await servico.listByAno(2026)).map(item => item.id), ['2026']);
    const status = api.obterStatusLeitura(`cache_${tabela}_completo_2026`);
    assert.equal(status.chaveCache, `cache_${tabela}_completo_todos`);
    assert.equal(status.motivo, 'offline');
    assert.equal(status.quantidade, 1);
    assert.equal(store.has(`cache_${tabela}_completo_2026`), false);
  }
});
await check('cache completo geral vazio atende ano vazio e cache anual vazio tem prioridade', async () => {
  const { api, store } = montarAPI({ online: false });
  salvarCache(store, 'cache_descartes_completo_todos', []);
  assert.equal((await api.descartesAPI.listByAno(2026)).length, 0);
  salvarCache(store, 'cache_descartes_completo_todos', [{ data_descarte: '2026-01-01' }]);
  salvarCache(store, 'cache_descartes_completo_2026', []);
  assert.equal((await api.descartesAPI.listByAno(2026)).length, 0);
  assert.equal(api.obterStatusLeitura('cache_descartes_completo_2026').chaveCache, 'cache_descartes_completo_2026');
});
await check('falha online anual usa geral completa, mas cache limitado não atende relatório', async () => {
  const { api, store, navigator } = montarAPI({ client: mockClient(() => ({ error: new Error('falha anual') })) });
  salvarCache(store, 'cache_colheitas_completo_todos', [{ id: 'a', data_colheita: '2026-01-01' }]);
  assert.equal((await api.colheitasAPI.listByAno(2026)).length, 1);
  assert.equal(api.obterStatusLeitura('cache_colheitas_completo_2026').motivo, 'falha_conexao');
  salvarCache(store, 'cache_descartes_500', [{ data_descarte: '2026-01-01' }]);
  navigator.onLine = false;
  await assert.rejects(() => api.descartesAPI.listByAno(2026), /Sem base completa/);
  assert.equal(api.obterStatusLeitura('cache_descartes_completo_2026').origem, 'indisponivel');
});
await check('listAllRaw conserva bruto e listAll continua normalizando sem mutar o cache', async () => {
  const raw = { id: 'bruto', data_colheita: '2026-01-01', cestos: 2, destino: 'Barracão', hastes: 0, pressas: 0 };
  const { api, store, navigator } = montarAPI({ client: mockClient(() => ({ data: [raw], error: null })) });
  assert.deepEqual(plain(await api.colheitasAPI.listAllRaw()), [raw]);
  assert.equal((await api.colheitasAPI.listAll())[0].hastes, 100);
  assert.equal(JSON.parse(store.get('cache_colheitas_completo_todos')).data[0].hastes, 0);
  navigator.onLine = false;
  assert.equal((await api.colheitasAPI.listAllRaw())[0].hastes, 0);
});
await check('create/update/delete preservam todos os caches da entidade com staleness', async () => {
  for (const [nome, prefixo] of [['canteirosAPI', 'cache_canteiros'], ['plantiosAPI', 'cache_plantios'], ['colheitasAPI', 'cache_colheitas'], ['descartesAPI', 'cache_descartes'], ['previsaoColheitaAPI', 'cache_previsao_']]) {
    for (const operacao of ['create', 'update', 'delete']) {
      const { api, store } = montarAPI({ client: mockClient(() => ({ data: { id: 'confirmado' }, error: null })) });
      const chaves = prefixo === 'cache_previsao_' ? [500, 1000, 2000].map(n => prefixo + n) : [prefixo, `${prefixo}_completo_todos`, `${prefixo}_completo_2026`];
      const rows = [{ id: 'anterior' }];
      chaves.forEach(chave => salvarCache(store, chave, rows));
      salvarCache(store, 'outro_aplicativo', rows);
      if (operacao === 'create') assert.equal((await api[nome].create({})).id, 'confirmado');
      if (operacao === 'update') assert.equal((await api[nome].update('id', {})).id, 'confirmado');
      if (operacao === 'delete') assert.equal(await api[nome].delete('id'), true);
      for (const chave of chaves) {
        const cached = JSON.parse(store.get(chave));
        assert.deepEqual(cached.data, rows);
        assert.equal(cached.stale, true);
        assert.ok(cached.invalidatedAt);
      }
      assert.equal(JSON.parse(store.get('outro_aplicativo')).stale, undefined);
    }
  }
});
await check('mutações auxiliares também preservam cópias sem erro de cache propagado', async () => {
  const { api, store } = montarAPI({ client: mockClient(d => ({ data: d.operacao === 'leitura' ? null : { id: 'ok' }, error: null })) });
  for (const chave of ['cache_mudas_sobradas', 'cache_pauta_semana', 'cache_colhido_recebido', 'cache_plano_separacao_2026_53']) salvarCache(store, chave, [{ id: 'anterior' }]);
  await api.mudasSobradasAPI.create({});
  await api.mudasSobradasAPI.delete('id');
  await api.pautaSemanaAPI.upsert(53, 2026, {});
  await api.colhidoRecebidoAPI.upsert('2026-12-31', {});
  await api.planoSeparacaoAPI.upsert(53, 2026, 'Variedade', {});
  await api.planoSeparacaoAPI.delete('id', 53, 2026);
  for (const raw of store.values()) assert.equal(JSON.parse(raw).stale, true);
});
await check('falha remota não invalida cache e mutação confirmada mantém fallback completo offline', async () => {
  let falhar = true;
  const { api, store, navigator } = montarAPI({ client: mockClient(() => ({ data: { id: 'ok' }, error: falhar ? new Error('negado') : null })) });
  salvarCache(store, 'cache_colheitas_completo_todos', [{ id: 'antes', data_colheita: '2026-01-01' }]);
  const antes = store.get('cache_colheitas_completo_todos');
  await assert.rejects(() => api.colheitasAPI.create({}), /negado/);
  assert.equal(store.get('cache_colheitas_completo_todos'), antes);
  falhar = false;
  await api.colheitasAPI.create({});
  navigator.onLine = false;
  assert.equal((await api.colheitasAPI.listAll())[0].id, 'antes');
  assert.equal(api.obterStatusLeitura('cache_colheitas_completo_todos').stale, true);
});
await check('SecurityError na enumeração/leitura/escrita local não rejeita sucesso remoto', async () => {
  const security = () => { throw Object.assign(new Error('storage bloqueado'), { name: 'SecurityError' }); };
  for (const storage of [
    { get length() { return security(); }, key: () => null, getItem: security, setItem: security },
    { length: 1, key: () => 'cache_colheitas_completo_todos', getItem: security, setItem: security },
    { length: 1, key: () => 'cache_colheitas_completo_todos', getItem: () => '{"data":[]}', setItem: security },
    new Proxy({}, { ownKeys: security }),
  ]) {
    const { api } = montarAPI({ storage, client: mockClient(() => ({ data: { id: 'confirmado' }, error: null })) });
    for (const servico of [api.canteirosAPI, api.plantiosAPI, api.colheitasAPI, api.descartesAPI, api.previsaoColheitaAPI]) {
      assert.equal((await servico.create({})).id, 'confirmado');
      assert.equal((await servico.update('id', {})).id, 'confirmado');
      assert.equal(await servico.delete('id'), true);
    }
  }
});
await check('falha ao salvar cache de leitura não rejeita servidor e leitura completa renova staleness', async () => {
  const { api, store, storage, client } = montarAPI();
  salvarCache(store, 'cache_plantios_completo_todos', [{ id: 'velho' }], { stale: true });
  assert.equal((await api.plantiosAPI.listAll()).length, 0);
  assert.equal(JSON.parse(store.get('cache_plantios_completo_todos')).stale, false);
  storage.setItem = () => { throw new Error('quota'); };
  assert.equal((await api.canteirosAPI.list()).length, 0);
  assert.equal(api.obterStatusLeitura('cache_canteiros').origem, 'servidor');
  assert.equal(client.chamadas.length, 2);
});
await check('marca em memória sinaliza cache desatualizado mesmo sem permissão de escrita e nova leitura o renova', async () => {
  const { api, store, storage, navigator } = montarAPI({ client: mockClient(d => ({ data: d.operacao === 'leitura' ? [] : { id: 'ok' }, error: null })) });
  salvarCache(store, 'cache_previsao_1000', [{ id: 'anterior' }]);
  const raw = store.get('cache_previsao_1000');
  const setItem = storage.setItem;
  storage.setItem = () => { throw new Error('SecurityError'); };
  await api.previsaoColheitaAPI.create({});
  assert.equal(store.get('cache_previsao_1000'), raw);
  navigator.onLine = false;
  assert.equal((await api.previsaoColheitaAPI.list(1000))[0].id, 'anterior');
  assert.equal(api.obterStatusLeitura('cache_previsao_1000').stale, true);
  storage.setItem = setItem;
  navigator.onLine = true;
  assert.equal((await api.previsaoColheitaAPI.list(1000)).length, 0);
  navigator.onLine = false;
  assert.equal((await api.previsaoColheitaAPI.list(1000)).length, 0);
  assert.equal(api.obterStatusLeitura('cache_previsao_1000').stale, false);
});
await check('timeout simulado usa cache e libera timer também em leitura completa', async () => {
  for (const completo of [false, true]) {
    const timers = new Map();
    let removidos = 0;
    const { api, store } = montarAPI({
      client: mockClient(() => new Promise(() => {})),
      timers: { setTimeout: fn => { const id = {}; timers.set(id, fn); return id; }, clearTimeout: id => { timers.delete(id); removidos++; } },
    });
    const chave = completo ? 'cache_plantios_completo_todos' : 'cache_canteiros';
    salvarCache(store, chave, [{ id: 'offline' }]);
    const pendente = completo ? api.plantiosAPI.listAll() : api.canteirosAPI.list();
    await Promise.resolve();
    assert.equal(timers.size, 1);
    [...timers.values()][0]();
    assert.equal((await pendente)[0].id, 'offline');
    assert.equal(api.obterStatusLeitura(chave).motivo, 'falha_conexao');
    assert.equal(removidos, 1);
  }
});

function carregarFila(storage) {
  const codigo = readFileSync(new URL('../src/lib/offlineQueue.js', import.meta.url), 'utf8')
    .replace(/export (?=(?:function|const) )/g, '').replace(/export \{ ENTITIES \};?/g, '');
  const eventos = [];
  const contexto = vm.createContext({ localStorage: storage, window: { dispatchEvent: evento => eventos.push(evento.type) }, Event });
  const fila = new vm.Script(`${codigo}\n;({ enqueue, getQueue, removeFromQueue, getTotalPending, getQueueStatus, getQueueErrors, ENTITIES });`).runInContext(contexto);
  return { fila, eventos };
}
await check('fila inválida preserva integralmente chave bruta e bloqueia enqueue/remove', async () => {
  for (const raw of ['[{"registro":"anterior"', '', 'null', '{}', '[null]', '[1]', '[[]]', '[{"_offlineId":1}]', '[{"registro":"sem-id"}]']) {
    const store = new Map([['offline_queue_Colheita', raw]]);
    const { fila, eventos } = carregarFila(storageEmMemoria(store));
    assert.throws(() => fila.getQueue('Colheita'), /inválida/);
    assert.throws(() => fila.enqueue('Colheita', { registro: 'novo' }), /inválida/);
    assert.throws(() => fila.removeFromQueue('Colheita', 'antigo'), /inválida/);
    assert.equal(store.get('offline_queue_Colheita'), raw);
    assert.equal(fila.getQueueStatus('Colheita').quantidade, null);
    assert.equal(fila.getQueueErrors().length, 1);
    assert.equal(fila.getTotalPending(), 0);
    assert.equal(eventos.length, 2);
    assert.equal(store.size, 1);
  }
});
await check('fila válida mantém operações normais e recuperação externa não é automática', async () => {
  const store = new Map();
  const { fila } = carregarFila(storageEmMemoria(store));
  fila.enqueue('Colheita', { cestos: 2 });
  const item = fila.getQueue('Colheita')[0];
  assert.equal(item.cestos, 2);
  assert.equal(typeof item._offlineId, 'string');
  fila.enqueue('Descarte', { quantidade: 1 });
  assert.equal(fila.getTotalPending(), 2);
  fila.removeFromQueue('Colheita', item._offlineId);
  assert.equal(fila.getTotalPending(), 1);
  assert.equal(fila.getQueueErrors().length, 0);
  store.set('offline_queue_Colheita', 'null');
  assert.throws(() => fila.enqueue('Colheita', {}), /inválida/);
  assert.equal(store.get('offline_queue_Colheita'), 'null');
  // Simula uma recuperação explícita pelo responsável, não uma migração do código.
  store.set('offline_queue_Colheita', JSON.stringify([{ _offlineId: 'recuperado', cestos: 7 }]));
  assert.equal(fila.getQueue('Colheita')[0].cestos, 7);
});
await check('storage inacessível na fila é sinalizado sem erro em leitura segura da UI', async () => {
  const storage = { getItem: () => { throw new Error('SecurityError'); }, setItem: () => { throw new Error('SecurityError'); } };
  const { fila } = carregarFila(storage);
  assert.equal(fila.getTotalPending(), 0);
  assert.equal(fila.getQueueErrors().length, 3);
  assert.throws(() => fila.enqueue('Colheita', {}), /acessar a fila/);
  assert.throws(() => fila.removeFromQueue('Colheita', 'id'), /acessar a fila/);
});
await check('entidade desconhecida e payload não objeto não escrevem storage', async () => {
  const store = new Map();
  const { fila } = carregarFila(storageEmMemoria(store));
  assert.throws(() => fila.enqueue('Plantio', {}), /não suportada/);
  for (const data of [null, [], 5]) assert.throws(() => fila.enqueue('Colheita', data), /Registro offline inválido/);
  assert.equal(store.size, 0);
});

function montarBanner(fila, servicos = {}) {
  const origem = readFileSync(new URL('../src/components/OfflineBanner.jsx', import.meta.url), 'utf8').replace(/^import .*;\r?\n/gm, '');
  const codigo = ts.transpileModule(origem, { compilerOptions: { jsx: ts.JsxEmit.React, module: ts.ModuleKind.CommonJS } }).outputText;
  let cursor = 0;
  const estados = [];
  const efeitos = [];
  const listeners = new Map();
  const timers = [];
  const avisos = [];
  const mockAPI = { create: async () => {} };
  const contexto = vm.createContext({
    exports: {}, React: { createElement: (tipo, props, ...children) => ({ tipo, props: props ?? {}, children }) },
    useState: inicial => {
      const indice = cursor++;
      if (!(indice in estados)) estados[indice] = typeof inicial === 'function' ? inicial() : inicial;
      return [estados[indice], valor => { estados[indice] = valor; }];
    },
    useRef: inicial => { const indice = cursor++; if (!(indice in estados)) estados[indice] = { current: inicial }; return estados[indice]; },
    useEffect: fn => efeitos.push(fn),
    navigator: { onLine: true },
    window: { addEventListener: (nome, fn) => listeners.set(nome, fn), removeEventListener: nome => listeners.delete(nome) },
    setTimeout: fn => { timers.push(fn); return fn; }, clearTimeout: () => {},
    toast: { error: texto => avisos.push(texto), success: texto => avisos.push(texto) },
    console: { warn: () => {} },
    WifiOff: 'WifiOff', Wifi: 'Wifi', RefreshCw: 'RefreshCw',
    colheitasAPI: servicos.colheitas ?? mockAPI, descartesAPI: servicos.descartes ?? mockAPI, previsaoColheitaAPI: servicos.previsoes ?? mockAPI,
    ...fila,
  });
  new vm.Script(codigo).runInContext(contexto);
  return { render: () => { cursor = 0; return contexto.exports.default(); }, efeitos, listeners, timers, avisos };
}
function texto(node) { return node && typeof node === 'object' ? node.children.map(texto).join(' ') : String(node ?? ''); }
function localizar(node, tipo) { if (!node || typeof node !== 'object') return null; return node.tipo === tipo ? node : node.children.map(child => localizar(child, tipo)).find(Boolean); }
await check('banner monta online com fila inválida e quantidade desconhecida sem derrubar app', async () => {
  const store = new Map([['offline_queue_Colheita', 'null']]);
  const { fila } = carregarFila(storageEmMemoria(store));
  const banner = montarBanner(fila);
  const node = banner.render();
  assert.equal(node.props.role, 'alert');
  assert.match(texto(node), /Dados preservados/);
  assert.match(texto(node), /quantidade total é desconhecida/);
  assert.equal(localizar(node, 'button'), undefined);
  banner.efeitos[0]();
  assert.equal(banner.timers.length, 0);
  assert.equal(store.get('offline_queue_Colheita'), 'null');
});
await check('banner não inicia sync quando fila se torna inválida após renderização', async () => {
  const store = new Map([['offline_queue_Colheita', JSON.stringify([{ _offlineId: 'a', cestos: 2 }])]]);
  const { fila } = carregarFila(storageEmMemoria(store));
  let inserts = 0;
  const banner = montarBanner(fila, { colheitas: { create: async () => { inserts++; } } });
  const botao = localizar(banner.render(), 'button');
  store.set('offline_queue_Colheita', '{truncado');
  await botao.props.onClick();
  assert.equal(inserts, 0);
  assert.match(texto(banner.render()), /Dados preservados/);
  assert.equal(store.get('offline_queue_Colheita'), '{truncado');
});
await check('sync do banner remove somente após sucesso, preserva rejeição e não envia _offlineId', async () => {
  const rows = [{ _offlineId: 'a', cestos: 2 }, { _offlineId: 'b', cestos: 3 }];
  const store = new Map([['offline_queue_Colheita', JSON.stringify(rows)]]);
  const { fila } = carregarFila(storageEmMemoria(store));
  const enviados = [];
  const banner = montarBanner(fila, { colheitas: { create: async data => { enviados.push(plain(data)); if (data.cestos === 3) throw new Error('falha simulada'); } } });
  await localizar(banner.render(), 'button').props.onClick();
  assert.deepEqual(enviados, [{ cestos: 2 }, { cestos: 3 }]);
  assert.deepEqual(plain(fila.getQueue('Colheita')), [rows[1]]);
  assert.match(texto(banner.render()), /1 registro\(s\) aguardando/);
  assert.equal(banner.avisos.length, 2);
});

const ORIGIN = 'https://flores.test';
const CACHE_V3 = 'flores-da-terra-shell-v3';
const html = (textoHTML, opcoes = {}) => new Response(textoHTML, { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' }, ...opcoes });
function mockSW({ fetcher = async () => html('<html>novo</html>'), falharPut = false } = {}) {
  const handlers = new Map();
  const armazenados = new Map();
  const apagados = [];
  const chamadas = [];
  let skip = 0;
  let claim = 0;
  const chave = req => typeof req === 'string' ? new URL(req, ORIGIN).href : req.url;
  const caches = {
    async open(nome) {
      if (!armazenados.has(nome)) armazenados.set(nome, new Map());
      const dados = armazenados.get(nome);
      return {
        async put(req, res) { if (falharPut) throw new Error('quota simulada'); dados.set(chave(req), res.clone()); },
        async match(req) { return dados.get(chave(req))?.clone(); },
      };
    },
    keys: async () => [...armazenados.keys()],
    delete: async nome => { apagados.push(nome); return armazenados.delete(nome); },
  };
  const contexto = vm.createContext({
    caches, URL, Response,
    fetch: async (req, opcoes) => { chamadas.push([typeof req === 'string' ? req : req.url, opcoes]); return fetcher(req, opcoes); },
    self: { location: { origin: ORIGIN }, addEventListener: (nome, fn) => handlers.set(nome, fn), skipWaiting: async () => { skip++; }, clients: { claim: async () => { claim++; } } },
  });
  new vm.Script(readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8')).runInContext(contexto);
  function disparar(nome, request) {
    const pendentes = [];
    let resposta;
    handlers.get(nome)({ request, waitUntil: promise => pendentes.push(promise), respondWith: promise => { resposta = promise; } });
    return { resposta, concluir: () => Promise.all(pendentes) };
  }
  return { caches, armazenados, apagados, chamadas, disparar, get skip() { return skip; }, get claim() { return claim; } };
}
const navegar = (path = '/relatorios') => ({ method: 'GET', mode: 'navigate', url: ORIGIN + path, destination: 'document' });
await check('SW salva JavaScript e CSS essenciais antes de substituir o HTML', async () => {
  const conteudo = '<html><script type="module" src="/assets/novo.js"></script><link rel="stylesheet" href="/assets/novo.css"></html>';
  const sw = mockSW({ fetcher: async req => req === '/' ? html(conteudo) : new Response('asset', { status: 200 }) });
  await sw.disparar('install').concluir();
  const cache = await sw.caches.open(CACHE_V3);
  assert.equal(await (await cache.match('/assets/novo.js')).text(), 'asset');
  assert.equal(await (await cache.match('/assets/novo.css')).text(), 'asset');
  assert.equal(await (await cache.match('/')).text(), conteudo);
  assert.equal(sw.skip, 1);
});
await check('SW falha em asset essencial mantém HTML anterior e não ativa atualização', async () => {
  const sw = mockSW({ fetcher: async req => req === '/' ? html('<html><script src="/assets/novo.js"></script></html>') : new Response('erro', { status: 503 }) });
  const cache = await sw.caches.open(CACHE_V3);
  await cache.put('/', html('anterior'));
  await assert.rejects(() => sw.disparar('install').concluir(), /essencial/);
  assert.equal(await (await cache.match('/')).text(), 'anterior');
  assert.equal(sw.skip, 0);
});
await check('SW shell essencial falho rejeita instalação sem skipWaiting e preserva shell anterior', async () => {
  for (const fetcher of [async () => { throw new Error('offline'); }, async () => html('erro', { status: 500 }), async () => new Response('não HTML')]) {
    const sw = mockSW({ fetcher });
    await (await sw.caches.open('flores-da-terra-shell-v2')).put('/', html('anterior'));
    await assert.rejects(() => sw.disparar('install').concluir());
    assert.equal(sw.skip, 0);
    await sw.disparar('activate').concluir();
    assert.deepEqual(sw.apagados, []);
    assert.equal(await (await (await sw.caches.open('flores-da-terra-shell-v2')).match('/')).text(), 'anterior');
    assert.equal(sw.claim, 0);
  }
});
await check('SW mapa opcional falho não impede shell v3, limpa só prefixo próprio e reivindica clientes', async () => {
  const sw = mockSW({ fetcher: async req => { if (req !== '/') throw new Error('mapa ausente'); return html('novo'); } });
  for (const nome of ['flores-da-terra-shell-v1', 'flores-da-terra-shell-v2', 'outro-aplicativo', 'flores-dados']) await sw.caches.open(nome);
  await sw.disparar('install').concluir();
  assert.equal(sw.skip, 1);
  assert.equal(await (await (await sw.caches.open(CACHE_V3)).match('/')).text(), 'novo');
  await sw.disparar('activate').concluir();
  assert.deepEqual(sw.apagados.sort(), ['flores-da-terra-shell-v1', 'flores-da-terra-shell-v2']);
  assert.equal(sw.armazenados.has('outro-aplicativo'), true);
  assert.equal(sw.armazenados.has('flores-dados'), true);
  assert.equal(sw.claim, 1);
});
await check('SW quota ao salvar shell essencial rejeita instalação', async () => {
  const sw = mockSW({ falharPut: true });
  await assert.rejects(() => sw.disparar('install').concluir(), /quota/);
  assert.equal(sw.skip, 0);
});
await check('SW navegação network-first renova / e offline subsequente usa HTML novo', async () => {
  let online = true;
  const sw = mockSW({ fetcher: async () => { if (!online) throw new Error('offline'); return html('novo'); } });
  await (await sw.caches.open(CACHE_V3)).put('/', html('anterior'));
  const evento = sw.disparar('fetch', navegar());
  assert.equal(await (await evento.resposta).text(), 'novo');
  await evento.concluir();
  assert.equal(sw.chamadas[0][1].cache, 'no-store');
  online = false;
  const offline = sw.disparar('fetch', navegar());
  assert.equal(await (await offline.resposta).text(), 'novo');
  await offline.concluir();
});
await check('SW navegação não cacheia erro HTTP, conteúdo não HTML ou redirecionamento externo', async () => {
  const externo = html('externo');
  Object.defineProperty(externo, 'url', { value: 'https://externo.test/login' });
  for (const resposta of [html('erro', { status: 500 }), new Response('json', { headers: { 'Content-Type': 'application/json' } }), externo]) {
    const sw = mockSW({ fetcher: async () => resposta });
    await (await sw.caches.open(CACHE_V3)).put('/', html('anterior'));
    const evento = sw.disparar('fetch', navegar('/index.html'));
    assert.equal(await (await evento.resposta).text(), 'anterior');
    await evento.concluir();
    assert.equal(await (await (await sw.caches.open(CACHE_V3)).match('/')).text(), 'anterior');
  }
});
await check('SW falha local no cache de navegação não transforma sucesso de rede em falha', async () => {
  const sw = mockSW({ falharPut: true, fetcher: async () => html('novo') });
  const evento = sw.disparar('fetch', navegar());
  assert.equal(await (await evento.resposta).text(), 'novo');
  await evento.concluir();
});
await check('SW não intercepta Supabase, POST nem endpoint próprio não estático', async () => {
  const sw = mockSW();
  for (const request of [
    { ...navegar(), url: 'https://supabase.test/rest/v1/colheitas' },
    { ...navegar(), method: 'POST' },
    { method: 'GET', mode: 'cors', url: ORIGIN + '/api/dados', destination: '' },
  ]) {
    const evento = sw.disparar('fetch', request);
    assert.equal(evento.resposta, undefined);
    await evento.concluir();
  }
  assert.equal(sw.chamadas.length, 0);
});
await check('SW assets próprios bem-sucedidos têm cache; erros nunca são guardados', async () => {
  let sucesso = false;
  const sw = mockSW({ fetcher: async () => new Response(sucesso ? 'asset válido' : 'erro', { status: sucesso ? 200 : 404 }) });
  const request = { method: 'GET', mode: 'cors', url: ORIGIN + '/assets/app.js', destination: 'script' };
  assert.equal((await sw.disparar('fetch', request).resposta).status, 404);
  assert.equal(await (await sw.caches.open(CACHE_V3)).match(request), undefined);
  sucesso = true;
  assert.equal(await (await sw.disparar('fetch', request).resposta).text(), 'asset válido');
  assert.equal(await (await sw.disparar('fetch', request).resposta).text(), 'asset válido');
  assert.equal(sw.chamadas.length, 2);
});
await check('SW offline sem shell responde indisponível explícito em vez de resposta inexistente', async () => {
  const sw = mockSW({ fetcher: async () => { throw new Error('offline'); } });
  const evento = sw.disparar('fetch', navegar());
  assert.equal((await evento.resposta).status, 503);
  await evento.concluir();
});

console.log(`${total} regressões de revisão API/offline passaram. Mocks em memória; nenhuma rede, SDK real ou credencial.`);
