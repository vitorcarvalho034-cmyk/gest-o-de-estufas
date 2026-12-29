import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { transform } from 'esbuild';
import moment from 'moment';
import * as calendario from '../src/lib/calendarioISO.js';

// Transpila somente os dois JSX em memória. Nenhum import de SDK, .env ou chamada remota.
const sources = {};
for (const file of ['src/pages/Descarte.jsx', 'src/components/DescarteWizard.jsx']) {
  sources[file] = fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
}
const ui = new Proxy({}, { get: (_, name) => String(name) });
const jsx = (type, props, ...children) => ({ type, props: { ...props, children } });
const nodes = tree => {
  if (tree == null || typeof tree === 'boolean') return [];
  if (Array.isArray(tree)) return tree.flatMap(nodes);
  if (typeof tree !== 'object') return [tree];
  return [tree, ...nodes(tree.props?.children)];
};
const text = tree => nodes(tree).filter(n => typeof n === 'string' || typeof n === 'number').join(' ').replace(/\s+/g, ' ').trim();
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};

async function mount(file, { api = {}, online = true, onSaved, onClose, queue, emit } = {}) {
  const state = [], refs = [], effects = [], deps = [];
  const toasts = [], warnings = [];
  let stateCursor = 0, refCursor = 0, effectCursor = 0;
  const react = {
    useState(initial) {
      const i = stateCursor++;
      if (!(i in state)) state[i] = typeof initial === 'function' ? initial() : initial;
      return [state[i], value => { state[i] = typeof value === 'function' ? value(state[i]) : value; }];
    },
    useRef(initial) {
      const i = refCursor++;
      return refs[i] ||= { current: initial };
    },
    useEffect(callback, nextDeps) {
      const i = effectCursor++;
      if (!deps[i] || !nextDeps || nextDeps.some((value, j) => !Object.is(value, deps[i][j]))) effects.push(callback);
      deps[i] = nextDeps;
    },
  };
  const apiMock = {
    canteirosAPI: { list: async () => [] },
    descartesAPI: { listAll: async () => [], create: async () => ({ id: 'mock' }), ...api },
    obterStatusLeitura: key => api.status?.(key) ?? { origem: 'servidor' },
  };
  const navigator = { onLine: online };
  const pendingQueue = [];
  const imports = {
    react, moment, 'moment/locale/pt-br': {}, 'lucide-react': ui,
    sonner: { toast: { success: message => toasts.push(['success', message]), error: message => toasts.push(['error', message]) } },
    '@/api/supabaseClient': apiMock,
    '@/lib/calendarioISO': calendario,
    '@/lib/variedades': { VARIEDADES: ['Variedade de teste'] },
    '@/lib/estufasConfig': { getVaosArray: () => [1, 2] },
    '@/lib/offlineQueue': { enqueue: queue || ((entity, data) => pendingQueue.push({ entity, data: { ...data } })) },
  };
  const module = { exports: {} };
  const context = vm.createContext({
    module, exports: module.exports, __jsx: jsx, __Fragment: 'Fragment', navigator,
    window: { dispatchEvent: emit || (() => true) }, Event: class Event { constructor(type) { this.type = type; } },
    console: { warn: (...args) => warnings.push(args) },
    require: name => {
      if (name in imports) return imports[name];
      if (name.startsWith('@/components/ui/')) return ui;
      throw new Error(`Import não autorizado no teste: ${name}`);
    },
  });
  const code = (await transform(sources[file], { loader: 'jsx', format: 'cjs', jsxFactory: '__jsx', jsxFragment: '__Fragment' })).code;
  new vm.Script(code, { filename: file }).runInContext(context);
  const component = module.exports.default;
  const props = { open: true, onSaved: onSaved || (() => {}), onClose: onClose || (() => {}) };
  const harness = {
    state, refs, effects, toasts, warnings, navigator, pendingQueue, apiMock,
    render() { stateCursor = refCursor = effectCursor = 0; return component(props); },
    async flushEffects() { for (const effect of effects.splice(0)) effect(); await Promise.resolve(); await Promise.resolve(); },
    button(label) {
      const found = nodes(harness.render()).find(n => n?.type === 'Button' && text(n).includes(label));
      assert.ok(found, `Botão não encontrado: ${label}`);
      return found;
    },
    form() { return state.find(s => s && typeof s === 'object' && 'data_descarte' in s); },
    setForm(values) {
      const i = state.findIndex(s => s && typeof s === 'object' && 'data_descarte' in s);
      assert.notEqual(i, -1);
      state[i] = { ...state[i], ...values };
    },
    updateProps(values) { Object.assign(props, values); },
  };
  harness.render();
  return harness;
}

const pageFile = 'src/pages/Descarte.jsx';
const wizardFile = 'src/components/DescarteWizard.jsx';
const valid = { estufa: '1', lado: 'A', vao: '1', canteiro: '1', variedade: 'Variedade de teste', quantidade: '50', motivo: 'Praga', observacao: 'Preservar', data_descarte: '2026-12-29' };
const setupWizard = async options => {
  const h = await mount(wizardFile, options);
  await h.flushEffects();
  h.setForm(valid);
  h.state[0] = 3;
  return h;
};
let total = 0;
const test = async (name, fn) => { await fn(); total++; console.log(`OK ${name}`); };

await test('leitura completa acima de 1000, sem chamar list limitada', async () => {
  let calls = 0;
  const rows = Array.from({ length: 1201 }, (_, i) => ({ id: String(i), data_descarte: '2026-12-29', variedade: 'Teste', motivo: 'Praga', quantidade: 1 }));
  const h = await mount(pageFile, { api: { list: () => { throw new Error('Não usar list limitada'); }, listAll: async () => { calls++; return rows; } } });
  await h.flushEffects();
  assert.equal(calls, 1);
  assert.equal(h.state[0].length, 1201);
  assert.match(text(h.render()), /1\.201/);
});

await test('erro de leitura persistente e retry; nunca exibe vazio em falha', async () => {
  let calls = 0;
  const retry = deferred();
  const h = await mount(pageFile, { api: { listAll: () => { calls++; return calls === 1 ? Promise.reject(new Error('Falha simulada')) : retry.promise; } } });
  await h.flushEffects();
  assert.match(text(h.render()), /Não foi possível carregar os descartes/);
  assert.doesNotMatch(text(h.render()), /Nenhum descarte encontrado/);
  const running = h.button('Tentar novamente').props.onClick();
  assert.match(text(h.render()), /Falha simulada/);
  assert.doesNotMatch(text(h.render()), /Nenhum descarte encontrado/);
  retry.resolve([]);
  await running;
  assert.match(text(h.render()), /Nenhum descarte encontrado/);
  assert.doesNotMatch(text(h.render()), /Não foi possível carregar/);
});

await test('resposta inválida não se converte em lista vazia e última lista é preservada', async () => {
  const row = { id: '1', data_descarte: '2026-12-29', variedade: 'Preservado', motivo: 'Praga', quantidade: 50 };
  const h = await mount(pageFile, { api: { listAll: async () => [row], status: () => ({ origem: 'cache', motivo: 'offline' }) } });
  await h.flushEffects();
  assert.match(text(h.render()), /cache/);
  assert.match(text(h.render()), /Sem conexão/);
  h.apiMock.descartesAPI.listAll = async () => null;
  await h.button('Atualizar dados').props.onClick();
  assert.equal(h.state[0][0].variedade, 'Preservado');
  assert.match(text(h.render()), /última lista disponível foi mantida/);
});

await test('cache vazio sinalizado explicitamente e retry ao servidor', async () => {
  const h = await mount(pageFile, { api: { status: key => { assert.equal(key, 'cache_descartes_completo_todos'); return { origem: 'cache', motivo: 'falha_conexao' }; } } });
  await h.flushEffects();
  assert.match(text(h.render()), /base salva/);
  assert.match(text(h.render()), /Não foi possível confirmar os dados no servidor/);
  assert.doesNotMatch(text(h.render()), /Nenhum descarte encontrado/);
  h.apiMock.obterStatusLeitura = () => ({ origem: 'servidor' });
  await h.button('Atualizar dados').props.onClick();
  assert.match(text(h.render()), /Nenhum descarte encontrado/);
  assert.doesNotMatch(text(h.render()), /\(cache\)/);
});

await test('resposta antiga não sobrescreve tentativa de leitura mais recente', async () => {
  const first = deferred();
  const h = await mount(pageFile, { api: { listAll: () => first.promise } });
  await h.flushEffects();
  h.state[1] = false;
  h.state[2] = 'Retry de teste';
  h.apiMock.descartesAPI.listAll = async () => [{ id: 'novo', data_descarte: '2026-12-29', motivo: 'Praga', quantidade: 1 }];
  await h.button('Tentar novamente').props.onClick();
  first.resolve([{ id: 'antigo', data_descarte: '2025-01-01' }]);
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(h.state[0][0].id, 'novo');
});

await test('agrupamento ano ISO e ordenação de semanas 10 antes de 2', async () => {
  const rows = [
    ['2025-12-29', 1], ['2026-01-01', 2], ['2021-01-01', 3], ['2026-01-05', 4], ['2026-03-02', 5],
  ].map(([data_descarte, quantidade], i) => ({ id: String(i), data_descarte, quantidade, motivo: 'Praga' }));
  const h = await mount(pageFile, { api: { listAll: async () => rows } });
  await h.flushEffects();
  const result = text(h.render());
  assert.match(result, /Semana 1 \/ 2026/);
  assert.match(result, /Semana 53 \/ 2020/);
  assert.doesNotMatch(result, /Semana 1 \/ 2025/);
  assert.equal((result.match(/Semana 1 \/ 2026/g) || []).length, 1);
  assert.ok(result.indexOf('Semana 10 / 2026') < result.indexOf('Semana 2 / 2026'));
  assert.match(result, /3 mudas descartadas/);
});

await test('data local na inicialização e reset, inclusive à noite UTC-03', async () => {
  const oldNow = moment.now;
  const oldTZ = process.env.TZ;
  process.env.TZ = 'America/Sao_Paulo';
  moment.now = () => Date.parse('2026-12-30T01:30:00Z');
  try {
    const wizard = await mount(wizardFile);
    const page = await mount(pageFile);
    assert.equal(wizard.form().data_descarte, '2026-12-29');
    assert.equal(page.form().data_descarte, '2026-12-29');
    moment.now = () => Date.parse('2026-12-31T01:30:00Z');
    const dialog = nodes(wizard.render()).find(n => n?.type === 'Dialog');
    dialog.props.onOpenChange(false);
    assert.equal(wizard.form().data_descarte, '2026-12-30');
    page.state[1] = false;
    page.button('Novo Descarte').props.onClick();
    assert.equal(page.form().data_descarte, '2026-12-30');
  } finally {
    moment.now = oldNow;
    if (oldTZ === undefined) delete process.env.TZ; else process.env.TZ = oldTZ;
  }
});

await test('data civil inválida bloqueia save no wizard e página', async () => {
  let creates = 0;
  const api = { create: async () => { creates++; } };
  const wizard = await setupWizard({ api });
  for (const date of ['', '2026-02-30', '2026-2-3', '2026-12-29T00:00:00Z']) {
    wizard.setForm({ data_descarte: date });
    const button = wizard.button('Confirmar Descarte');
    assert.equal(button.props.disabled, true);
    await button.props.onClick();
  }
  const page = await mount(pageFile, { api });
  page.state[1] = false;
  page.setForm({ ...valid, data_descarte: '2026-02-30' });
  await page.button('Registrar Descarte').props.onClick();
  assert.equal(creates, 0);
  assert.equal(wizard.pendingQueue.length, 0);
});

await test('falha online libera saving, mantém formulário, avisa incerteza e permite retry manual', async () => {
  let creates = 0, closed = 0, saved = 0;
  const h = await setupWizard({ api: { create: async data => { creates++; assert.equal(data.quantidade, 50); if (creates === 1) throw new Error('Failed to fetch'); return { id: 'confirmado' }; } }, onClose: () => { closed++; }, onSaved: () => { saved++; } });
  const before = JSON.stringify(h.form());
  await h.button('Confirmar Descarte').props.onClick();
  assert.equal(h.state[1], false);
  assert.equal(JSON.stringify(h.form()), before);
  assert.equal(h.pendingQueue.length, 0);
  assert.equal(closed, 0);
  assert.equal(saved, 0);
  assert.match(text(h.render()), /Operação não confirmada/);
  assert.match(text(h.render()), /servidor pode ter recebido/);
  const retry = h.button('Tentar novamente');
  assert.equal(retry.props.disabled, false);
  await retry.props.onClick();
  assert.equal(creates, 2);
  assert.equal(saved, 1);
  assert.equal(closed, 1);
});

await test('erro online não vira enqueue após navegador passar a offline', async () => {
  let creates = 0;
  const h = await setupWizard({ api: { create: async () => { creates++; throw new Error('Timeout'); } } });
  await h.button('Confirmar Descarte').props.onClick();
  h.navigator.onLine = false;
  await h.button('Tentar novamente').props.onClick();
  assert.equal(creates, 1);
  assert.equal(h.pendingQueue.length, 0);
  assert.match(text(h.render()), /não será adicionada à fila offline/);
});

await test('save offline mantém enqueue existente e confirmação única', async () => {
  let creates = 0, closed = 0, saved = 0;
  const h = await setupWizard({ online: false, api: { create: () => { creates++; throw new Error('Nunca chamar online'); } }, onClose: () => { closed++; }, onSaved: () => { saved++; } });
  const click = h.button('Confirmar Descarte').props.onClick;
  await click();
  await click();
  assert.equal(creates, 0);
  assert.equal(h.pendingQueue.length, 1);
  assert.equal(h.pendingQueue[0].entity, 'Descarte');
  assert.equal(h.pendingQueue[0].data.quantidade, 50);
  assert.equal(closed, 1);
  assert.equal(saved, 1);
  assert.ok(h.toasts.some(([kind, message]) => kind === 'success' && message.includes('salvas offline')));
});

await test('falha da fila offline mantém formulário e permite tentar novamente', async () => {
  const h = await setupWizard({ online: false, queue: () => { throw new Error('Quota excedida'); } });
  const before = JSON.stringify(h.form());
  await h.button('Confirmar Descarte').props.onClick();
  assert.equal(h.state[1], false);
  assert.equal(JSON.stringify(h.form()), before);
  assert.match(text(h.render()), /Não foi possível salvar na fila offline/);
  assert.equal(h.button('Tentar novamente').props.disabled, false);
});

await test('duplo clique e fechamento durante requisição não causam envio ou reset extra', async () => {
  let creates = 0, closed = 0;
  const request = deferred();
  const h = await setupWizard({ api: { create: () => { creates++; return request.promise; } }, onClose: () => { closed++; } });
  const click = h.button('Confirmar Descarte').props.onClick;
  const running = click();
  await click();
  nodes(h.render()).find(n => n?.type === 'Dialog').props.onOpenChange(false);
  assert.equal(creates, 1);
  assert.equal(closed, 0);
  assert.equal(h.form().observacao, 'Preservar');
  assert.equal(h.state[1], true);
  request.resolve({ id: 'ok' });
  await running;
  assert.equal(h.state[1], false);
  assert.equal(closed, 1);
});

await test('onSaved com falha síncrona ou assíncrona não se confunde com erro remoto nem reenvia', async () => {
  for (const onSaved of [() => { throw new Error('Render falhou'); }, async () => { throw new Error('Refresh falhou'); }]) {
    let creates = 0, closed = 0;
    const h = await setupWizard({ api: { create: async () => { creates++; return { id: 'ok' }; } }, onSaved, onClose: () => { closed++; } });
    const click = h.button('Confirmar Descarte').props.onClick;
    await click();
    await click();
    assert.equal(creates, 1);
    assert.equal(closed, 1);
    assert.equal(h.state[1], false);
    assert.equal(h.pendingQueue.length, 0);
    assert.ok(h.toasts.some(([kind, message]) => kind === 'error' && message.includes('confirmado no servidor') && message.includes('Não envie novamente')));
    assert.ok(!h.toasts.some(([, message]) => message.includes('Operação não confirmada')));
  }
});

await test('falha de notificação offline posterior a enqueue não duplica fila', async () => {
  const h = await setupWizard({ online: false, emit: () => { throw new Error('Evento falhou'); } });
  const click = h.button('Confirmar Descarte').props.onClick;
  await click();
  await click();
  assert.equal(h.pendingQueue.length, 1);
  assert.ok(h.toasts.some(([, message]) => message.includes('salvo na fila offline')));
});

await test('falha da página ao salvar preserva formulário e retry, sem enqueue', async () => {
  let creates = 0;
  const h = await mount(pageFile, { api: { create: async () => { creates++; throw new Error('Falha simulada'); } } });
  h.state[1] = false;
  h.setForm(valid);
  h.state[4] = true;
  const before = JSON.stringify(h.form());
  await h.button('Registrar Descarte').props.onClick();
  assert.equal(h.state[7], false);
  assert.equal(h.state[4], true);
  assert.equal(JSON.stringify(h.form()), before);
  assert.match(text(h.render()), /Operação não confirmada/);
  assert.equal(h.button('Tentar novamente').props.disabled, false);
  assert.equal(creates, 1);
  assert.equal(h.pendingQueue.length, 0);
});

await test('duplo clique da página antes de rerender envia uma única tentativa', async () => {
  let creates = 0;
  const request = deferred();
  const h = await mount(pageFile, { api: { create: () => { creates++; return request.promise; } } });
  h.state[1] = false;
  h.setForm(valid);
  const click = h.button('Registrar Descarte').props.onClick;
  const running = click();
  await click();
  assert.equal(creates, 1);
  request.reject(new Error('Falha simulada'));
  await running;
  assert.equal(h.state[7], false);
  assert.equal(h.form().observacao, 'Preservar');
});

await test('falha ao editar mantém ID, formulário e quantidade em mudas sem criar outro registro', async () => {
  let updates = 0, creates = 0;
  const h = await mount(pageFile, { api: {
    create: async () => { creates++; },
    update: async (id, data) => { updates++; assert.equal(id, 'edicao'); assert.equal(data.quantidade, 50); throw new Error('Falha update'); },
  } });
  h.state[1] = false;
  h.state[5] = { id: 'edicao' };
  h.setForm(valid);
  const before = JSON.stringify(h.form());
  await h.button('Salvar Alterações').props.onClick();
  assert.equal(updates, 1);
  assert.equal(creates, 0);
  assert.equal(JSON.stringify(h.form()), before);
  assert.equal(h.state[5].id, 'edicao');
  assert.equal(h.button('Tentar novamente').props.disabled, false);
});

await test('nova abertura libera confirmação anterior sem reaproveitar formulário salvo', async () => {
  let creates = 0;
  const h = await setupWizard({ api: { create: async () => { creates++; return { id: String(creates) }; } } });
  await h.button('Confirmar Descarte').props.onClick();
  assert.equal(h.form().variedade, '');
  h.updateProps({ open: false });
  h.render();
  await h.flushEffects();
  h.updateProps({ open: true });
  h.render();
  await h.flushEffects();
  h.setForm(valid);
  h.state[0] = 3;
  assert.equal(h.button('Confirmar Descarte').props.disabled, false);
  await h.button('Confirmar Descarte').props.onClick();
  assert.equal(creates, 2);
});

assert.doesNotMatch(sources[wizardFile], /toISOString\(\)/);
assert.doesNotMatch(sources[pageFile], /descartesAPI\.list\(/);
console.log(`${total} regressões de descarte passaram. JSX isolado, hooks/APIs/fila em memória; sem rede, SDK, credenciais, SQL ou storage real.`);
