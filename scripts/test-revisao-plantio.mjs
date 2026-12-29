import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

// Nenhum cliente real é carregado: API, React e controles visuais são mocks.
// O bundle é produzido em memória (não usa Vite, .env ou dist).
const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const arquivos = ['src/pages/Plantio.jsx', 'src/components/PlantioEstufaDialog.jsx', 'src/components/CroquiPrint.jsx'];
const controles = 'Button Input Label Card CardContent Dialog DialogContent DialogHeader DialogTitle DialogFooter Table TableBody TableCell TableHead TableHeader TableRow Select SelectContent SelectItem SelectTrigger SelectValue';
const icones = 'Sprout Plus LayoutGrid FileText ClipboardList Printer Pencil ChevronDown ChevronRight Info Trash2 AlertCircle AlertTriangle CheckCircle2 RotateCcw ArrowRightLeft X';
const elementos = (nomes) => nomes.split(' ').map(n => `export const ${n} = '${n}';`).join('\n');
const mocks = {
  react: `export const useState = (...a) => globalThis.__plantioHooks.useState(...a);
export const useRef = (...a) => globalThis.__plantioHooks.useRef(...a);
export const useEffect = (...a) => globalThis.__plantioHooks.useEffect(...a);`,
  jsx: `export const Fragment = 'Fragment'; export const jsx = (type, props) => ({type, props}); export const jsxs = jsx;`,
  api: `export const supabase = {from: (...a) => globalThis.__plantioMocks.from(...a)};
export const plantiosAPI = {listAll: (...a) => globalThis.__plantioMocks.listAll(...a), create: () => {throw Error('Gravação proibida no teste');}, update: () => {throw Error('Gravação proibida no teste');}};
export const canteirosAPI = {create: () => {throw Error('Gravação proibida no teste');}, update: () => {throw Error('Gravação proibida no teste');}};
export const obterStatusLeitura = (...a) => globalThis.__plantioMocks.status(...a);`,
  toast: `export const toast = Object.fromEntries(['error','success','info'].map(tipo => [tipo, msg => globalThis.__plantioMocks.avisos.push([tipo,msg])]));`,
  controles: elementos(controles),
  icones: elementos(icones),
  componente: `export default 'ComponenteMock';`,
};
async function carregar(arquivo) {
  const resultado = await build({
    entryPoints: [path.join(raiz, arquivo)], bundle: true, write: false, metafile: true,
    platform: 'node', format: 'esm', jsx: 'automatic', jsxImportSource: 'test-react', logLevel: 'silent',
    plugins: [{name: 'somente-fixtures', setup(b) {
      b.onResolve({filter: /.*/}, args => {
        let mock;
        if (args.path === 'react') mock = 'react';
        else if (args.path === 'test-react/jsx-runtime') mock = 'jsx';
        else if (args.path === 'sonner') mock = 'toast';
        else if (args.path === 'lucide-react') mock = 'icones';
        else if (args.path === '@/api/supabaseClient') mock = 'api';
        else if (args.path.startsWith('@/components/ui/')) mock = 'controles';
        else if (/\/(LocationSelect|PlantioVaoDialog|NotaFiscalDialog|PlantioEstufaDialog)$/.test(args.path)) mock = 'componente';
        if (mock) return {path: mock, namespace: 'fixture'};
        if (/supabase|(?:^|\/)api\//i.test(args.path)) return {errors: [{text: `Cliente/API real proibido: ${args.path}`}]};
        if (args.path.startsWith('@/')) return {path: path.join(raiz, 'src', `${args.path.slice(2)}.${args.path.includes('/components/') ? 'jsx' : 'js'}`)};
      });
      b.onLoad({filter: /.*/, namespace: 'fixture'}, args => ({contents: mocks[args.path], loader: 'js'}));
    }}],
  });
  assert.ok(Object.keys(resultado.metafile.inputs).every(f => !/node_modules\/@supabase|src\/api\//.test(f)), 'SDK/API real não pode entrar no bundle');
  return import(`data:text/javascript;base64,${Buffer.from(resultado.outputFiles[0].text).toString('base64')}`);
}
function montar(Componente, props = {}) {
  const slots = [];
  let indice = 0;
  const efeitos = [];
  const hooks = {
    useState(inicial) {
      const i = indice++;
      if (!(i in slots)) slots[i] = typeof inicial === 'function' ? inicial() : inicial;
      return [slots[i], valor => { slots[i] = typeof valor === 'function' ? valor(slots[i]) : valor; }];
    },
    useRef(inicial) {
      const i = indice++;
      if (!(i in slots)) slots[i] = {current: inicial};
      return slots[i];
    },
    useEffect(fn, deps) {
      const i = indice++;
      if (!(i in slots) || deps.some((d, j) => !Object.is(d, slots[i][j]))) {
        slots[i] = deps.slice(); efeitos.push(fn);
      }
    },
  };
  return {
    render() { indice = 0; globalThis.__plantioHooks = hooks; return Componente(props); },
    efeitos() { globalThis.__plantioHooks = hooks; while (efeitos.length) efeitos.shift()(); },
  };
}
function nos(no) {
  if (!no || typeof no !== 'object') return [];
  if (Array.isArray(no)) return no.flatMap(nos);
  return [no, ...nos(no.props?.children)];
}
function texto(no) {
  if (no == null || no === false) return '';
  if (Array.isArray(no)) return no.map(texto).join('');
  if (typeof no === 'object') return texto(no.props?.children);
  return String(no);
}
function botao(arvore, nome) {
  const b = nos(arvore).find(n => ['Button', 'button'].includes(n.type) && texto(n).trim() === nome);
  assert.ok(b, `Botão não encontrado: ${nome}`); return b;
}
const tick = () => new Promise(resolve => setImmediate(resolve));
const pendente = () => { let resolve, reject; const promise = new Promise((r, j) => {resolve = r; reject = j;}); return {promise, resolve, reject}; };
let fixtures;
function preparar() {
  fixtures = {avisos: [], statusCalls: [], leituras: [], rows: {plantios: [], canteiros: []}, statusAtual: {origem: 'servidor'}, range: null};
  fixtures.listAll = async () => [];
  fixtures.status = chave => {fixtures.statusCalls.push(chave); return fixtures.statusAtual;};
  fixtures.from = tabela => {
    const filtros = [];
    const q = {select: () => q, eq: (campo, valor) => {filtros.push([campo, valor]); return q;}, order: () => q,
      range: async (a, b) => {
        fixtures.leituras.push({tabela, filtros: filtros.slice()});
        if (fixtures.range) return fixtures.range(tabela, filtros);
        return {data: (fixtures.rows[tabela] || []).filter(r => filtros.every(([campo, valor]) => String(r[campo]) === String(valor))).slice(a, b + 1), error: null};
      },
    }; return q;
  };
  globalThis.__plantioMocks = fixtures;
}
const registro = {id: 'id-preservado', estufa: 1, lado: 'A', vao: 1, canteiro: 1, variedade: 'Cal.Pink', quantidade: 100, data_plantio: '2025-12-29'};
const [pagina, dialogo, impressao] = await Promise.all(arquivos.map(carregar));
const fetchAnterior = globalThis.fetch;
globalThis.fetch = () => {throw new Error('Rede proibida no teste');};
const warnAnterior = console.warn;
console.warn = () => {};
let testes = 0;
async function check(nome, fn) {await fn(); testes++; console.log(`OK ${nome}`);}
try {
  await check('falha inicial persiste, não anuncia vazio e retry mantém erro até sucesso', async () => {
    preparar(); fixtures.listAll = async () => {throw Error('Falha simulada');};
    const h = montar(pagina.default); h.render(); h.efeitos(); await tick();
    let a = h.render(); assert.match(texto(a), /histórico está indisponível/); assert.doesNotMatch(texto(a), /Nenhum plantio/);
    assert.ok(nos(a).some(n => n.props?.role === 'alert'));
    const d = pendente(); fixtures.listAll = () => d.promise;
    const tentativa = botao(a, 'Tentar novamente').props.onClick();
    a = h.render(); assert.match(texto(a), /Falha simulada/); assert.equal(botao(a, 'Carregando...').props.disabled, true);
    d.resolve([]); await tentativa; a = h.render();
    assert.doesNotMatch(texto(a), /Falha simulada/); assert.match(texto(a), /Nenhum plantio registrado/);
    assert.deepEqual(fixtures.statusCalls, ['cache_plantios_completo_todos']);
  });
  await check('falha de atualização preserva leitura anterior, inclusive após novas tentativas', async () => {
    preparar(); fixtures.listAll = async () => [registro];
    const h = montar(pagina.default); h.render(); h.efeitos(); await tick();
    let a = h.render(); assert.match(texto(a), /Semana 1 \/ 2026/);
    fixtures.listAll = async () => {throw Error('Atualização falhou');};
    await botao(a, 'Atualizar histórico').props.onClick(); a = h.render();
    assert.match(texto(a), /última leitura foi preservada/); assert.match(texto(a), /Semana 1 \/ 2026/);
    await botao(a, 'Tentar novamente').props.onClick(); a = h.render();
    assert.match(texto(a), /Atualização falhou/); assert.doesNotMatch(texto(a), /Nenhum plantio/);
    const card = nos(a).find(n => n.type === 'Card'); card.props.children[0].props.onClick();
    assert.match(texto(h.render()), /Cal.Pink/);
  });
  await check('cache completo é identificado e vazio em cache não anuncia ausência confirmada', async () => {
    preparar(); fixtures.statusAtual = {origem: 'cache', motivo: 'offline'};
    const h = montar(pagina.default); h.render(); h.efeitos(); await tick();
    let a = h.render(); assert.match(texto(a), /Histórico em cache local.*última leitura completa/);
    assert.match(texto(a), /Sem conexão/); assert.doesNotMatch(texto(a), /Nenhum plantio/);
    fixtures.statusAtual = {origem: 'cache', motivo: 'falha_conexao'};
    await botao(a, 'Tentar novamente').props.onClick(); a = h.render();
    assert.match(texto(a), /Não foi possível atualizar a partir do servidor/);
    fixtures.statusAtual = {origem: 'servidor'};
    await botao(a, 'Tentar novamente').props.onClick(); a = h.render();
    assert.doesNotMatch(texto(a), /Histórico em cache/); assert.match(texto(a), /Nenhum plantio registrado/);
  });
  await check('resposta inválida não substitui histórico e resposta atrasada não vence nova leitura', async () => {
    preparar(); fixtures.listAll = async () => [registro];
    const h = montar(pagina.default); h.render(); h.efeitos(); await tick();
    let a = h.render(); fixtures.listAll = async () => null;
    await botao(a, 'Atualizar histórico').props.onClick(); a = h.render(); assert.match(texto(a), /Resposta inválida/);
    const d = pendente(); fixtures.listAll = () => d.promise;
    const recarregar = nos(a).find(n => n.type === 'ComponenteMock' && n.props.onSaved)?.props.onSaved;
    const antiga = recarregar(); fixtures.listAll = async () => [];
    await recarregar(); d.resolve([registro]); await antiga;
    assert.match(texto(h.render()), /Nenhum plantio registrado/); assert.doesNotMatch(texto(h.render()), /Resposta inválida/);
  });
  await check('impressão usa ano ISO nas duas viradas e escapa texto sem alterar nome/cores/layout', async () => {
    preparar(); let html, prints = 0;
    globalThis.window = {open: () => ({document: {write: valor => {html = valor;}, close() {}}, focus() {}, print: () => prints++})};
    const nome = `Girassol <img src=x onerror="alert(1)"> & 'Flor'`;
    const entrada = [{...registro, variedade: nome}]; const antes = JSON.stringify(entrada);
    impressao.printCroquiFromPlantios(entrada, '2025-12-29', false);
    assert.match(html, /<title>Croqui de Plantio — SEM 01\/2026<\/title>/);
    assert.match(html, /SEM 01 \/ 2026/); assert.match(html, /Girassol &lt;img src=x onerror=&quot;alert\(1\)&quot;&gt; &amp; &#39;Flor&#39;/);
    assert.doesNotMatch(html, /<img|<script/); assert.match(html, /color:#dc2626;font-weight:700/);
    assert.match(html, /A3 landscape/); assert.match(html, /background:#c6efce/); assert.match(html, /height:170px/);
    assert.equal(JSON.stringify(entrada), antes); assert.equal(prints, 0);
    impressao.printCroquiFromPlantios([{...registro, variedade: 'Cal.Pink'}], '2021-01-01', false);
    assert.match(html, /<title>Croqui de Plantio — SEM 53\/2020<\/title>/); assert.match(html, /color:#111827;font-weight:600/);
  });
  await check('popup bloqueado e lista vazia conservam avisos públicos de impressão', async () => {
    const avisos = []; globalThis.alert = msg => avisos.push(msg); globalThis.window = {open: () => null};
    impressao.printCroquiFromPlantios([], null, false); impressao.printCroquiFromPlantios([registro], null, false);
    assert.match(avisos[0], /Nenhum plantio para gerar croqui/); assert.match(avisos[1], /Popup bloqueado/);
  });
  await check('seleção de estufa bloqueada enquanto croqui carrega, inclusive em handler forçado', async () => {
    preparar(); const h = montar(dialogo.default, {open: true, onClose() {}, onSaved() {}});
    let a = h.render(); botao(a, 'EST 1').props.onClick(); a = h.render();
    const d = pendente(); fixtures.range = () => d.promise;
    botao(a, 'Croqui em Branco').props.onClick(); a = h.render();
    for (const n of [1, 2, 3, 4]) assert.equal(botao(a, `EST ${n}`).props.disabled, true);
    botao(a, 'EST 2').props.onClick(); d.resolve({data: [], error: null}); await tick(); a = h.render();
    assert.match(texto(a), /Estufa 1 —/); assert.doesNotMatch(texto(a), /Estufa 2 —/);
  });
  await check('troca em edição bloqueada durante loading/saving e preserva IDs/confirmacão', async () => {
    preparar(); fixtures.rows.plantios = [registro];
    const h = montar(dialogo.default, {open: true, initialPlantios: [registro], initialEstufa: 1, onClose() {}, onSaved() {}});
    h.render(); h.efeitos(); await tick(); let a = h.render();
    const vao = () => nos(h.render()).find(n => n.type?.name === 'VaoBlock').props.vaoData;
    const id = () => vao().ladoA.canteiros[0][0].plantioId;
    assert.equal(id(), registro.id);
    const d = pendente(); fixtures.range = () => d.promise;
    const troca = botao(a, 'E2').props.onClick(); a = h.render();
    for (const n of [1, 2, 3, 4]) assert.equal(botao(a, `E${n}`).props.disabled, true);
    await botao(a, 'E3').props.onClick(); d.resolve({data: [], error: null}); await troca; a = h.render();
    assert.match(texto(a), /Estufa 2 —/); assert.equal(id(), registro.id); assert.equal(vao().data, registro.data_plantio);
    let confirmacao; globalThis.window = {confirm: msg => {confirmacao = msg; return false;}};
    await botao(a, 'Confirmar Plantio').props.onClick(); assert.match(confirmacao, /mesmos IDs; nenhum plantio histórico será apagado/);
    globalThis.window.confirm = () => true;
    const salvar = pendente(); fixtures.range = () => salvar.promise;
    const gravacao = botao(h.render(), 'Confirmar Plantio').props.onClick(); a = h.render();
    for (const n of [1, 2, 3, 4]) assert.equal(botao(a, `E${n}`).props.disabled, true);
    await botao(a, 'E4').props.onClick(); assert.match(texto(h.render()), /Estufa 2 —/);
    salvar.resolve({data: null, error: Error('Bloqueio simulado antes de gravar')}); await gravacao;
    assert.equal(id(), registro.id); assert.ok(fixtures.avisos.some(([, msg]) => msg.includes('Bloqueio simulado antes de gravar')));
  });
} finally {
  globalThis.fetch = fetchAnterior; console.warn = warnAnterior;
  delete globalThis.__plantioHooks; delete globalThis.__plantioMocks; delete globalThis.window; delete globalThis.alert;
}
console.log(`${testes} regressões passaram. Somente fixtures/mocks em memória; sem rede, SDK real, credenciais ou escrita de registros.`);
