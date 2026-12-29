import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { build } from 'esbuild';
import moment from 'moment';

// Somente fixtures e mocks em memória. Nunca importa o SDK/API real, lê .env,
// base real, consulta banco ou escreve cache/storage/artefatos do projeto.
const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(raiz, 'package.json'));
const importar = (bundle) => import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'));
const alias = (args) => ({ path: path.join(raiz, 'src', args.path.slice(2) + '.js') });
const bloquearAPI = (args) => ({ errors: [{ text: 'API real proibida no teste: ' + args.path }] });
const puro = await build({
  stdin: { contents: "export * from './src/lib/colheitaHastes.js'; export * from './src/lib/calendarioISO.js'; export {classificarCultura,construirAnaliseColheita} from './src/lib/dadosColheita.js';", resolveDir: raiz },
  bundle: true, write: false, format: 'esm', platform: 'node', metafile: true, logLevel: 'error',
  plugins: [{ name: 'somente-puro', setup(b) {
    b.onResolve({ filter: /supabase|(?:^|\/)api\//i }, bloquearAPI);
    b.onResolve({ filter: /^@\// }, alias);
  } }],
});
const p = await importar(puro);
const hooks = `
export function useState(initial) {
  const h = globalThis.__dashboardTeste, i = h.stateIndex++;
  if (!(i in h.state)) h.state[i] = typeof initial === 'function' ? initial() : initial;
  return [h.state[i], value => { h.state[i] = typeof value === 'function' ? value(h.state[i]) : value; }];
}
export function useMemo(fn, deps) {
  const h = globalThis.__dashboardTeste, i = h.memoIndex++, old = h.memo[i];
  if (old && deps.every((v, j) => Object.is(v, old.deps[j]))) return old.value;
  const value = fn(); h.memo[i] = { deps, value }; return value;
}
export function useEffect(fn, deps) {
  const h = globalThis.__dashboardTeste, i = h.effectIndex++, old = h.effects[i];
  if (old && deps.every((v, j) => Object.is(v, old.deps[j]))) return;
  old?.cleanup?.(); h.effects[i] = { deps }; h.pending.push(() => { h.effects[i].cleanup = fn(); });
}`;
const apiMock = `
const ler = campo => { const h = globalThis.__dashboardTeste; h.calls.push(campo); const f = h.fontes[campo]; if (f.erro) return Promise.reject(new Error(f.erro)); return f.promise || Promise.resolve(f.registros); };
export const canteirosAPI = { list: () => ler('canteiros') };
export const colheitasAPI = { listAllRaw: () => ler('colheitas'), listAll: () => { throw new Error('Dashboard deve usar listAllRaw'); } };
export const descartesAPI = { listAll: () => ler('descartes') }, plantiosAPI = { listAll: () => ler('plantios') };
export const previsaoColheitaAPI = { list: limit => { if (limit !== 1000) throw new Error('Chave de previsão divergente'); return ler('previsoes'); } };
export const obterStatusLeitura = chave => { const h = globalThis.__dashboardTeste; h.statusCalls.push(chave); const campo = h.chaves[chave]; return h.fontes[campo]?.status ?? null; };
`;
const dashBundle = await build({
  entryPoints: [path.join(raiz, 'src/pages/Dashboard.jsx')], bundle: true, write: false,
  format: 'esm', platform: 'node', jsx: 'automatic', metafile: true, logLevel: 'error',
  plugins: [{ name: 'dashboard-isolado', setup(b) {
    b.onResolve({ filter: /^react$/ }, () => ({ path: 'hooks', namespace: 'mock' }));
    b.onResolve({ filter: /^react\/jsx-runtime$/ }, () => ({ path: 'jsx', namespace: 'mock' }));
    b.onResolve({ filter: /^moment$/ }, () => ({ path: pathToFileURL(require.resolve('moment')).href, external: true }));
    b.onResolve({ filter: /^(lucide-react|recharts)$/ }, args => ({ path: args.path, namespace: 'mock' }));
    b.onResolve({ filter: /^@\/(api|components)\// }, args => ({ path: args.path, namespace: 'mock' }));
    b.onResolve({ filter: /supabase|(?:^|\/)api\//i }, bloquearAPI);
    b.onLoad({ filter: /.*/, namespace: 'mock' }, args => {
      let contents;
      if (args.path === 'hooks') contents = hooks;
      else if (args.path === 'jsx') contents = 'export const jsx=(type,props)=>({type,props}); export const jsxs=jsx;';
      else if (args.path.includes('/api/')) contents = apiMock;
      else {
        const nomes = args.path === 'lucide-react' ? ['BarChart3','CalendarDays','Check','Flower2','Ruler','Scissors','Target','Trash2','TrendingUp']
          : args.path === 'recharts' ? ['LineChart','Line','XAxis','YAxis','Tooltip','ResponsiveContainer','CartesianGrid']
          : args.path.endsWith('/card') ? ['Card','CardContent','CardHeader','CardTitle']
          : ['Select','SelectContent','SelectItem','SelectTrigger','SelectValue'];
        contents = nomes.map(n => `export const ${n}=${JSON.stringify(n)};`).join('\n');
      }
      return { contents, loader: 'js' };
    });
    b.onResolve({ filter: /^@\// }, alias);
  } }],
});
const Dashboard = (await importar(dashBundle)).default;
const chaves = {
  cache_canteiros: 'canteiros', cache_colheitas_completo_todos: 'colheitas',
  cache_descartes_completo_todos: 'descartes', cache_plantios_completo_todos: 'plantios', cache_previsao_1000: 'previsoes',
};
const loc = { estufa: 1, lado: 'A', vao: 1, canteiro: 1 };
const dados = {
  canteiros: [],
  plantios: [{ ...loc, id: 'p1', variedade: 'Vespa White', quantidade: 1000, data_plantio: '2026-12-01' }],
  colheitas: [
    { ...loc, id: 'h1', variedade: 'Vespa White', data_colheita: '2026-12-28', hastes: 100 },
    { ...loc, id: 'h2', variedade: 'Vespa White', data_colheita: '2027-01-04', hastes: 200 },
    { estufa: 5, lado: 'Quadra 1', id: 'h3', variedade: 'Photinia', data_colheita: '2026-12-29', hastes: 75 },
  ],
  descartes: [{ ...loc, id: 'd1', variedade: 'Vespa White', data_descarte: '2026-12-28', quantidade: 10 }],
  previsoes: [
    { semana: 53, ano: 2026, variedade: 'Vespa White', pressas_previstas: 1000 },
    { semana: 1, ano: 2027, variedade: 'Vespa White', hastes_previstas: 2000 },
    { semana: 53, ano: 2026, variedade: 'Macarron White', pressas_previstas: 6000 },
  ],
};
const original = JSON.stringify(dados);
function iniciar(overrides = {}) {
  globalThis.__dashboardTeste = {
    state: [], memo: [], effects: [], pending: [], calls: [], statusCalls: [], chaves,
    fontes: Object.fromEntries(Object.entries(dados).map(([campo, registros]) => [campo, { registros, status: { origem: 'servidor' }, ...overrides[campo] }])),
  };
}
function render(date = '2026-12-29') {
  moment.now = () => new Date(date + 'T12:00:00Z').valueOf();
  const h = globalThis.__dashboardTeste;
  h.stateIndex = h.memoIndex = h.effectIndex = 0;
  const tree = Dashboard();
  for (const effect of h.pending.splice(0)) effect();
  return tree;
}
function walk(tree, fn) {
  if (Array.isArray(tree)) tree.forEach(item => walk(item, fn));
  else if (tree && typeof tree === 'object' && tree.props) { fn(tree); walk(tree.props.children, fn); }
}
function texto(tree) {
  if (Array.isArray(tree)) return tree.map(texto).join('');
  if (tree && typeof tree === 'object') return texto(tree.props?.children);
  return typeof tree === 'string' || typeof tree === 'number' ? String(tree) : '';
}
function inspect(tree) {
  const result = { cards: [], graph: null, pe: null, alerts: [], buttons: [], texts: [] };
  walk(tree, node => {
    if (node.type?.name === 'CardIndicador') result.cards.push(node.props);
    if (node.type?.name === 'CardProdutividadePorPe') result.pe = node;
    if (node.type === 'LineChart') result.graph = node.props.data;
    if (node.props.role === 'alert') result.alerts.push(texto(node));
    if (node.type === 'button') result.buttons.push(node);
    if (node.type === 'p') result.texts.push(texto(node));
  });
  return result;
}
async function flush() { for (let i = 0; i < 10; i++) await Promise.resolve(); }
async function carregar(overrides = {}, date = '2026-12-29') { iniciar(overrides); render(date); await flush(); return inspect(render(date)); }
const testes = [];
async function check(nome, fn) { await fn(); testes.push(nome); console.log('OK ' + nome); }
const resumoCards = x => x.cards.map(({ titulo, valor, detalhe }) => ({ titulo, valor, detalhe }));
const warn = console.warn;
const oldNow = moment.now;
console.warn = () => {}; // Falhas esperadas são testadas explicitamente abaixo.
try {
  await check('isolamento: nenhum módulo real de API/SDK no bundle', () => {
    for (const bundle of [puro, dashBundle]) assert.ok(Object.keys(bundle.metafile.inputs).every(f => f.startsWith('mock:') || !/supabase|(?:^|\/)api\//i.test(f)));
  });
  await check('Macarron fixa: seis variedades e alias a 40, independente do destino', () => {
    for (const variedade of ['Macarron Pink','Macarron Scarlat','Macarron Deep Blue','Macarron White','Macarron Rose','Macarron Blue',' MACARRON BLUEE '])
      for (const destino of ['Barracão','Mercado','Oferta 80',undefined]) assert.equal(p.getHastesPorCesto({ variedade, destino }), 40);
  });
  await check('Girassol e aliases aprovados a 50; Statice/Limonium a 40', () => {
    for (const variedade of ['Girassol','Girrasol','Girrassol','Girasssol','Sunflower','Helianthus','Girassol — Área 5']) assert.equal(p.getHastesPorCesto({ variedade, destino: 'Mercado' }), 50);
    for (const variedade of ['Sinzii White','Tasmania Rose','Klara Skylight','Limonium','Piuma Dark Blue']) assert.equal(p.getHastesPorCesto({ variedade, destino: 'Oferta 80' }), 40);
  });
  await check('controle positivo: maior hastes/pressas salvo permanece prioritário', () => {
    for (const variedade of ['Macarron White','Girrasol','Photinia']) {
      assert.equal(p.getHastesColheita({ variedade, hastes: 70, pressas: 60, cestos: 999, hastes_avulsas: 10 }), 70);
      assert.equal(p.getHastesColheita({ variedade, hastes: 60, pressas: 70, cestos: 999, hastes_avulsas: 10 }), 70);
      assert.equal(p.getHastesColheita({ variedade, hastes: null, pressas: '70', cestos: 999 }), 70);
    }
  });
  await check('fallback legado e Área 5 preservam cestos/avulsas e destino das folhagens', () => {
    assert.equal(p.getHastesColheita({ variedade: 'Macarron White', hastes: 0, pressas: null, cestos: 2, hastes_avulsas: 5, destino: 'Mercado' }), 85);
    assert.equal(p.getHastesColheita({ estufa: 5, variedade: 'Girrasol', hastes: 0, cestos: 2, destino: 'Oferta 80' }), 100);
    assert.equal(p.getHastesColheita({ estufa: 5, variedade: 'Photinia', cestos: 2, hastes_avulsas: 5, destino: 'Mercado' }), 125);
    for (const [destino, fator] of [['Barracão',50],['Mercado',60],['Oferta 60',60],['Oferta 80',80]]) assert.equal(p.getHastesPorCesto({ variedade: 'Vespa White', destino }), fator);
    assert.equal(p.getHastesColheita({ cestos: -1, hastes: Infinity, pressas: NaN, hastes_avulsas: -3 }), 0);
  });
  await check('contrato ISO separa 2026-53/2027-1 e rejeita data inválida', () => {
    assert.equal(p.pertenceSemanaISO('2027-01-03',53,2026), true);
    assert.equal(p.pertenceSemanaISO('2027-01-04',53,2026), false);
    assert.equal(p.pertenceSemanaISO('2026-02-30',9,2026), false);
    assert.deepEqual(p.intervaloSemanaISO(53,2026), { inicio: '2026-12-28', fim: '2027-01-03', anosCivis: [2026,2027] });
  });
  await check('controle positivo: cálculos existentes e listAllRaw mantidos', async () => {
    const x = await carregar();
    assert.equal(x.cards[0].valor, '1.000 hastes'); assert.equal(x.cards[1].valor, '100');
    assert.equal(x.cards[4].valor, '10,0%'); assert.equal(x.cards[6].valor, '75 hastes');
    const a = p.construirAnaliseColheita([dados.colheitas[0],dados.colheitas[2]],dados.descartes,{},dados.plantios);
    assert.equal(x.cards[2].valor, a.resumo.descarte_pct.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + '%');
    assert.equal(x.cards[2].detalhe, '10 hastes descartadas · todas as culturas');
    assert.equal(x.alerts.length, 0); assert.equal(x.graph.at(-1).crisantemo,100);
    assert.deepEqual(globalThis.__dashboardTeste.calls.sort(),Object.keys(dados).sort());
    assert.deepEqual(globalThis.__dashboardTeste.statusCalls.sort(),Object.keys(chaves).sort());
  });
  await check('filtros de cultura/período só alteram gráfico, não indicadores', async () => {
    const inicial = await carregar();
    globalThis.__dashboardTeste.state[0] = 'statice'; globalThis.__dashboardTeste.state[1] = '4';
    const x = inspect(render()); assert.deepEqual(resumoCards(x),resumoCards(inicial));
    assert.equal(x.graph.length,4); assert.equal(x.graph.at(-1).crisantemo,0);
    assert.equal(globalThis.__dashboardTeste.calls.length,5);
  });
  await check('cabeçalho usa ano ISO em 01/01/2027', async () => {
    const x = await carregar({},'2027-01-01'); assert.ok(x.texts.includes('Visão geral da produção — Semana 53 / 2026'));
  });
  await check('novo render na virada renova semanas memoizadas sem timer', async () => {
    await carregar({},'2027-01-03'); const x = inspect(render('2027-01-04'));
    assert.ok(x.texts.includes('Visão geral da produção — Semana 1 / 2027'));
    assert.equal(x.cards[0].detalhe,'Semana 1'); assert.equal(x.cards[0].valor,'2.000 hastes');
    assert.equal(x.cards[1].valor,'200'); assert.equal(x.graph.at(-1).semana,'S1');
    assert.equal(x.pe.props.analise.semana_referencia,'2027-01');
  });
  await check('previsão sem cache/status confiável não vira zero; outras fontes continuam', async () => {
    for (const fonte of [{ registros: [], status: null },{ registros: [], status: { origem: 'indisponivel' } },{ erro: 'offline sem cache' },{ registros: null }]) {
      const x = await carregar({ previsoes: fonte }); assert.equal(x.cards[0].valor,'—'); assert.equal(x.cards[1].valor,'100');
      assert.ok(x.alerts.some(t => /previsões/.test(t))); assert.ok(x.buttons.some(b => texto(b)==='Tentar novamente'));
    }
  });
  await check('vazio confirmado no servidor é zero legítimo, não indisponível', async () => {
    const x = await carregar({ previsoes: { registros: [] } }); assert.equal(x.cards[0].valor,'0 hastes'); assert.equal(x.alerts.length,0);
  });
  await check('cache válido mantém números e alerta que podem estar desatualizados', async () => {
    const x = await carregar({ previsoes: { status: { origem: 'cache', motivo: 'offline', stale: true, desatualizado: true } }, colheitas: { status: { origem: 'cache', motivo: 'falha_conexao' } } });
    assert.equal(x.cards[0].valor,'1.000 hastes'); assert.equal(x.cards[1].valor,'100');
    assert.ok(x.alerts.some(t=>/cache.*colheitas.*previsões/.test(t))); assert.ok(x.alerts.some(t=>/desatualizados/.test(t)));
  });
  await check('cache vazio válido é base conhecida e exibe zero com aviso', async () => {
    const x = await carregar({ previsoes: { registros: [], status: { origem: 'cache', motivo: 'offline', quantidade: 0 } } });
    assert.equal(x.cards[0].valor,'0 hastes'); assert.ok(x.alerts.some(t=>/cache.*previsões/.test(t)));
  });
  await check('colheitas ausentes bloqueiam gráfico e produtividade por pé sem falsos zeros', async () => {
    const x = await carregar({ colheitas: { erro: 'sem base completa' } });
    for (const index of [1,2,3,4,5,6]) assert.equal(x.cards[index].valor,'—');
    assert.equal(x.cards[0].valor,'1.000 hastes'); assert.equal(x.graph,null); assert.equal(x.pe.props.indisponivel,true);
    assert.ok(texto(x.pe.type(x.pe.props)).includes('Base de colheitas indisponível'));
    assert.ok(x.texts.some(t=>t.includes('Gráfico indisponível')));
  });
  await check('falha de plantios/descarte bloqueia somente os indicadores dependentes', async () => {
    let x = await carregar({ plantios: { erro: 'sem base' } });
    for (const index of [3,4,5]) assert.equal(x.cards[index].valor,'—');
    assert.equal(x.cards[1].valor,'100'); assert.equal(x.pe.props.indisponivel,false); assert.ok(x.graph);
    x = await carregar({ descartes: { erro: 'sem base' } }); assert.equal(x.cards[2].valor,'—'); assert.equal(x.cards[4].valor,'10,0%');
  });
  await check('canteiros sem base são alertados sem inutilizar fontes independentes', async () => {
    const x = await carregar({ canteiros: { registros: [], status: null } });
    assert.ok(x.alerts.some(t=>/canteiros/.test(t))); assert.equal(x.cards[1].valor,'100');
  });
  await check('retry limpa erro anterior, relê fontes e restaura indicador', async () => {
    const x = await carregar({ previsoes: { erro: 'falha' } });
    globalThis.__dashboardTeste.fontes.previsoes = { registros: dados.previsoes, status: { origem: 'servidor' } };
    x.buttons.find(b=>texto(b)==='Tentar novamente').props.onClick(); render(); await flush();
    const final = inspect(render()); assert.equal(final.alerts.length,0); assert.equal(final.cards[0].valor,'1.000 hastes');
    assert.equal(globalThis.__dashboardTeste.calls.length,10);
  });
  await check('unmount impede resposta tardia de substituir estado', async () => {
    let resolver; const promise = new Promise(resolve=>{ resolver=resolve; });
    iniciar({ previsoes: { promise } }); render();
    const h = globalThis.__dashboardTeste; h.effects.forEach(e=>e.cleanup?.()); const antes=JSON.stringify(h.state);
    resolver(dados.previsoes); await flush(); assert.equal(JSON.stringify(h.state),antes);
  });
  await check('fixtures e normalizações de leitura não mutam registros', () => {
    assert.equal(JSON.stringify(dados),original);
    const r = Object.freeze({ variedade:'Macarron White',cestos:2,hastes:0,pressas:0,destino:'Mercado' });
    assert.equal(p.normalizarColheitaParaLeitura(r).hastes,80); assert.equal(r.hastes,0); assert.equal(r.pressas,0);
  });
} finally { console.warn = warn; moment.now = oldNow; delete globalThis.__dashboardTeste; }

// Regressões legadas com bloqueio de API. O teste de gráfico é executado somente
// até o fim de seu trecho sintético; seu benchmark opcional de base real não roda.
const loader = `import {pathToFileURL} from 'node:url'; import path from 'node:path';
export async function resolve(specifier,context,nextResolve){
 if (/supabase|(?:^|\\/)api\\//i.test(specifier)) throw new Error('API proibida: '+specifier);
 if(specifier.startsWith('@/')) return {url:pathToFileURL(path.join(${JSON.stringify(raiz)},'src',specifier.slice(2)+'.js')).href,shortCircuit:true};
 return nextResolve(specifier,context);
}`;
const registrar = `import {register} from 'node:module'; register(${JSON.stringify('data:text/javascript;base64,'+Buffer.from(loader).toString('base64'))});`;
for (const nome of ['test-analise-colheita.mjs','test-area5.mjs','test-produtividade-por-pe.mjs']) {
  const arquivo = path.join(raiz,'scripts',nome);
  const output = execFileSync(process.execPath,['--input-type=module','--eval',registrar+'\nawait import('+JSON.stringify(pathToFileURL(arquivo).href)+');'],{cwd:raiz,encoding:'utf8',timeout:60000});
  console.log('\nLEGADO '+nome+'\n'+output.trim());
}
const graphFile = path.join(raiz,'scripts/test-grafico-dashboard.mjs');
const graphSource = readFileSync(graphFile,'utf8');
const marcador = "const arquivo='/tmp/flores-ui/base-real.json';";
assert.ok(graphSource.includes(marcador),'Limite sintético do teste legado mudou; revisar antes de executar.');
const graphSynthetic = graphSource.split(marcador)[0].replace("const raiz=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');",'const raiz='+JSON.stringify(raiz)+';');
const graphOutput = execFileSync(process.execPath,['--input-type=module','--eval',registrar+'\n'+graphSynthetic],{cwd:raiz,encoding:'utf8',timeout:60000});
console.log('\nLEGADO test-grafico-dashboard.mjs (somente trecho sintético)\n'+graphOutput.trim());
console.log('\n'+JSON.stringify({id:'dashboard',testes_locais:testes.length,legados_sinteticos:4,resultado:'passou',limites:['Sem SDK real, rede, banco, credenciais ou base real','Virada atualiza em novo render; nenhum timer foi adicionado','Build global e navegador não executados']}));
