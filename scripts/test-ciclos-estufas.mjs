import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { construirHistoricoCiclosEstufas as historico, estimarPrevisaoColheita as prever, construirIndiceCiclosEstufas, culturaFixaCiclo, chaveVariedadeCiclo, dataCivilCiclo } from '../src/lib/ciclosEstufas.js';

// O bundle usa mocks do Dialog e do JSX: nenhum import da API/Supabase, render de
// browser ou gravação em serviços. Todos os testes funcionais usam fixtures.
const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const bundle = await build({
  entryPoints: [path.join(raiz, 'src/components/VaoResumoDialog.jsx')], bundle: true, write: false, format: 'esm', platform: 'node',
  jsx: 'transform', jsxFactory: 'jsxMock', jsxFragment: 'FragmentMock',
  banner: { js: "const FragmentMock = 'fragment'; const jsxMock = (tag, props, ...children) => ({tag, props:props || {}, children});" },
  plugins: [{ name: 'mocks-somente-leitura', setup(b) {
    b.onResolve({ filter: /^@\/components\/ui\/dialog$/ }, (args) => ({ path: args.path, namespace: 'mock' }));
    b.onLoad({ filter: /.*/, namespace: 'mock' }, () => ({ contents: 'export const Dialog="Dialog", DialogContent="DialogContent", DialogDescription="DialogDescription", DialogHeader="DialogHeader", DialogTitle="DialogTitle";' }));
    b.onResolve({ filter: /^@\// }, (args) => ({ path: path.join(raiz, 'src', args.path.slice(2) + '.js') }));
  } }],
});
const resumoModulo = await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString('base64')}`);
const { calcularResumoEstufas: resumo, ResumoMetricas, NotaMetricas, formatarPercentual, formatarCiclo, dentroPeriodo } = resumoModulo;
const local = { estufa: 1, lado: 'A', vao: 1, canteiro: 1 };
const p = (id, data_plantio, variedade = 'Cal.Pink', quantidade = 100, extra = {}) => ({ ...local, id, data_plantio, variedade, quantidade, ...extra });
const h = (id, data_colheita, variedade = 'Calimero Pink', hastes = 50, extra = {}) => ({ ...local, id, data_colheita, variedade, hastes, ...extra });
const d = (id, data_descarte, variedade = 'Cal.Pink', quantidade = 10, extra = {}) => ({ ...local, id, data_descarte, variedade, quantidade, motivo: 'Qualidade', ...extra });
const c = (extra = {}) => ({ estufa: 1, lado: 'A', vao: 1, numero: 1, variedades: [{ nome: 'Calimero Pink', quantidade: 20 }], total_mudas: 20, ...extra });
const hoje = '2026-12-01';
let testes = 0;
function check(nome, funcao) { funcao(); testes += 1; console.log(`OK ${nome}`); }
const plantios = [p('p1', '2026-01-01'), p('p1b', '2026-01-01', 'Vespa White', 100), p('p2', '2026-04-01', 'Vespa White', 200), p('p3', '2026-07-01', 'CAL.PINK', 300), p('p4', '2026-01-01', 'Calimero Pink', 100, { vao: 2 }), p('p5', '2026-01-01', 'Calimero Pink', 100, { vao: 3 })];
const colheitas = [h('h1', '2026-01-31'), h('h2', '2026-02-10', 'CAL.PINK', 25), h('h3', '2026-04-10', 'Cal.Pink', 20), h('h4', '2026-07-11', 'Calimero Pink', 150), h('h5', '2026-01-31', 'Calimero Pink', 50, { vao: 2 }), h('h6', '2026-01-31', 'Calimero Pink', 50, { vao: 3 })];
const descartes = [d('d1', '2026-02-10'), d('d2', '2026-07-11', 'CAL.PINK', 30)];
const entrada = { plantios, colheitas, descartes, hoje, estufa: 1, vaos: [1, 2] };
const antes = JSON.stringify(entrada);
const linhas = historico(entrada);
check('múltiplos vãos excluem terceiro e agregam por vão/data sem duplicar variedades', () => { assert.equal(linhas.length, 4); assert.ok(linhas.every((l) => l.vao !== 3)); const jan = linhas.find((l) => l.vao === 1 && l.data_plantio === '2026-01-01'); assert.equal(jan.canteiros, 1); assert.equal(jan.plantado, 200); assert.equal(jan.variedades, 'Calimero Pink, Vespa White'); assert.equal(jan.hastes, 75); });
check('aliases canônicos respeitam variedade e plantado', () => { const l = historico({ ...entrada, variedade: 'cal. pink' }).find((l) => l.vao === 1 && l.data_plantio === '2026-01-01'); assert.equal(l.plantado, 100); assert.equal(l.produtividade, 75); assert.equal(l.variedades, 'Calimero Pink'); });
check('próximo plantio de outra variedade delimita anterior sem vazamento', () => { const l = linhas.find((l) => l.vao === 1 && l.data_plantio === '2026-01-01'); assert.equal(l.data_fim, '2026-03-31'); assert.equal(l.origem_fechamento, 'replantio'); assert.match(l.situacao, /replantio/); assert.equal(l.hastes, 75); assert.equal(linhas.find((l) => l.data_plantio === '2026-04-01').hastes, 0); });
check('mesmo vão/data agrega locais A/B com totais completos', () => { const l = historico({ plantios: [p('a', '2026-01-01'), p('b', '2026-01-01', 'CAL.PINK', 100, { lado: 'B' })], colheitas: [h('a', '2026-02-01'), h('b', '2026-02-01', 'CAL.PINK', 25, { lado: 'B' })], hoje, estufa: 1 })[0]; assert.equal(l.canteiros, 2); assert.equal(l.plantado, 200); assert.equal(l.hastes, 75); assert.equal(l.variedades, 'Calimero Pink'); });
check('fechamento explícito snapshot só fecha último início correspondente', () => { const ls = historico({ ...entrada, canteiros: [c({ data_plantio_ultimo: '2026-07-01', data_finalizacao: '2026-08-01', total_colhido_pressas: 9999 })] }); const ultimo = ls.find((l) => l.data_plantio === '2026-07-01'); assert.equal(ultimo.origem_fechamento, 'explicito'); assert.equal(ultimo.data_fim, '2026-08-01'); assert.equal(ultimo.hastes, 150); assert.equal(ls.find((l) => l.vao === 1 && l.data_plantio === '2026-01-01').origem_fechamento, 'replantio'); });
check('snapshot sem início confiável não inventa data exata', () => { const l = historico({ plantios: [p('a', '2026-01-01')], canteiros: [c({ data_finalizacao: '2026-02-01' })], hoje })[0]; assert.equal(l.data_fim, null); assert.equal(l.origem_fechamento, null); });
check('evento depois de fechamento explícito não entra no ciclo', () => { const l = historico({ plantios: [p('a', '2026-01-01', 'Cal.Pink', 100, { data_finalizacao: '2026-02-01' })], colheitas: [h('a', '2026-02-01'), h('b', '2026-02-02')], hoje })[0]; assert.equal(l.hastes, 50); });
check('situações futura, ativa/parcial e parcialmente encerrada', () => { assert.equal(historico({ plantios: [p('f', '2027-01-01')], hoje })[0].situacao, 'Futuro'); assert.match(linhas.find((l) => l.data_plantio === '2026-07-01').situacao, /Ativo.*parcial/); const l = historico({ plantios: [p('a', '2026-01-01', 'Cal.Pink', 100, { data_finalizacao: '2026-02-01' }), p('b', '2026-01-01', 'Cal.Pink', 100, { lado: 'B' })], hoje })[0]; assert.equal(l.data_fim, null); assert.match(l.situacao, /Parcial/); });
check('histórico não aplica período da UI e tem zero% com plantado válido sem produção', () => { assert.equal(historico({ ...entrada, periodo: { inicio: '2026-07-01' } }).find((l) => l.data_plantio === '2026-01-01' && l.vao === 1).hastes, 75); assert.equal(historico({ plantios: [p('a', '2026-01-01')], hoje })[0].produtividade, 0); assert.equal(historico({ plantios: [p('a', '2026-01-01', 'Cal.Pink', 0)], colheitas: [h('a', '2026-02-01')], hoje })[0].produtividade, null); });
check('fixas excluídas, Girassol não herda flag fixo em canteiro misto', () => { assert.equal(culturaFixaCiclo(c({ tipo_cultura: 'fixo', variedades: [{ nome: 'Macarron Blue' }, { nome: 'Girassol' }] })), false); const l = historico({ plantios: [p('f', '2026-01-01', 'Statice', 100), p('g', '2026-01-01', 'Girrasol', 100, { tipo_cultura: 'fixo' })], colheitas: [h('f', '2026-02-01', 'Statice', 300), h('g', '2026-02-01', 'Girassol', 50)], hoje })[0]; assert.equal(l.plantado, 100); assert.equal(l.hastes, 50); assert.equal(l.produtividade, 50); });
check('sem variedade não cria associação, sem plantio não cria ciclo', () => { const i = construirIndiceCiclosEstufas({ plantios: [p('a', '2026-01-01')], colheitas: [h('a', '2026-02-01', '')] }); assert.equal(i.localizar(h('a', '2026-02-01', ''), 'data_colheita'), null); assert.equal(historico({ colheitas: [h('a', '2026-02-01')], hoje }).length, 0); });
check('contrato sem mutação de IDs, objetos ou coleções', () => assert.equal(JSON.stringify(entrada), antes));

const periodo = { inicio: '2026-01-01', fim: '2026-12-31' };
const rs = resumo({ ...entrada, canteiros: [c()], periodo });
check('resumo múltiplo: base única dos ciclos com colheita, não estoque mortalidade nem descarte-only', () => { assert.equal(rs.baseMudas, 600); assert.equal(rs.hastesAssociadas, 275); assert.equal(rs.hastes, 295); assert.equal(rs.semBase, 1); assert.equal(rs.produtividade, 275 / 600 * 100); assert.equal(rs.totalMudas, 20); assert.equal(rs.capacidade, 16); });
check('compatibilidade vao antigo e vaos novo', () => { assert.equal(resumo({ ...entrada, vaos: [], vao: 1 }).hastes, resumo({ ...entrada, vaos: [1] }).hastes); });
check('descartes não expandem denominador de produtividade', () => { const r = resumo({ estufa: 1, plantios: [p('a', '2026-01-01'), p('b', '2026-04-01', 'Cal.Pink', 1000)], colheitas: [h('a', '2026-02-01')], descartes: [d('b', '2026-05-01')] }); assert.equal(r.baseMudas, 100); assert.equal(r.produtividade, 50); });
check('parcial sem base mantém taxa e cobertura, tudo sem base => null', () => { assert.ok(rs.cobertura < 100 && rs.cobertura > 0); const r = resumo({ estufa: 1, colheitas: [h('a', '2026-02-01')] }); assert.equal(r.produtividade, null); assert.equal(r.hastes, 50); assert.equal(r.semBase, 1); assert.equal(r.cobertura, 0); });
check('período usa só colhido selecionado mas plantado completo; ciclo usa primeira antes do filtro', () => { const r = resumo({ ...entrada, vaos: [1], periodo: { inicio: '2026-02-01', fim: '2026-02-28' }, variedade: 'CAL.PINK' }); assert.equal(r.hastes, 25); assert.equal(r.baseMudas, 100); assert.equal(r.produtividade, 25); assert.equal(r.amostrasCiclo, 0); });
check('motivos preservados e agrupados sem inventar causas', () => { const r = resumo({ estufa: 1, descartes: [d('a', '2026-02-01'), d('b', '2026-02-01', 'Cal.Pink', 20, { motivo: 'qualidade' }), d('c', '2026-02-01', 'Cal.Pink', 5, { motivo: null })] }); assert.equal(r.descartadas, 35); assert.equal(r.motivos.length, 2); assert.equal(r.motivos[0].motivo, 'Qualidade'); assert.equal(r.motivos[0].quantidade, 30); });
check('fixas não entram no rendimento ou estoque de ciclo misto', () => { const r = resumo({ estufa: 1, canteiros: [c({ tipo_cultura: 'fixo', total_mudas: 200, variedades: [{ nome: 'Macarron Blue', quantidade: 100 }, { nome: 'Girassol', quantidade: 100 }] })], plantios: [p('f', '2026-01-01', 'Macarron Blue'), p('g', '2026-01-01', 'Girassol')], colheitas: [h('f', '2026-02-01', 'Macarron Blue', 300), h('g', '2026-02-01', 'Girassol', 50)] }); assert.equal(r.baseMudas, 100); assert.equal(r.hastesAssociadas, 50); assert.equal(r.produtividade, 50); assert.equal(r.totalMudas, 100); assert.equal(r.ocupados, 1); });
function texto(no) { if (no === null || no === undefined || no === false) return ''; if (Array.isArray(no)) return no.map(texto).join(' '); if (typeof no === 'object') return texto(no.children ?? no.props?.children); return String(no); }
check('UI estática sem cestos; descarte em hastes e mudas continuam no plantado', () => { const t = texto(ResumoMetricas({ resumo: rs })); assert.doesNotMatch(t, /cestos/i); assert.match(t, /mudas cadastradas/); assert.match(t, /Base parcial/); assert.match(t, /Colhido associado.*plantado/); assert.match(texto(NotaMetricas({ resumo: rs })), /originalmente plantadas/); assert.doesNotMatch(t, /Descarte no período 40 mudas/); });
check('nulos, datas inválidas, percentuais não finitos e bases vazias são seguros', () => { assert.deepEqual(historico({ plantios: null, colheitas: null, descartes: null, canteiros: null }), []); assert.equal(resumo({ canteiros: null, plantios: null, colheitas: null, descartes: null }).produtividade, null); assert.equal(prever({ canteiro: null }).data_estimada, null); assert.equal(dataCivilCiclo('2026-02-30'), null); assert.equal(formatarPercentual(undefined), '—'); assert.equal(formatarPercentual(NaN), '—'); assert.equal(formatarCiclo(null), '—'); assert.equal(dentroPeriodo('2026-01-01', { invalido: true }), false); assert.equal(chaveVariedadeCiclo('CAL.PINK'), 'calimero pink'); });

const treinamento = [p('a', '2026-01-01'), p('b', '2026-04-01'), p('atual', '2026-07-01')];
const colsTreino = [h('a1', '2026-01-31'), h('a2', '2026-02-20'), h('b1', '2026-05-01')];
check('previsão usa primeira dos ciclos encerrados e aliases, sem ciclo atual', () => { const pr = prever({ canteiro: c(), plantios: treinamento, colheitas: colsTreino, hoje }); assert.equal(pr.media_dias, 30); assert.equal(pr.amostras, 2); assert.equal(pr.data_estimada, '2026-07-31'); assert.equal(pr.fonte, 'mesmo_canteiro_replantio_inferido'); assert.match(pr.explicacao, /inferido/); });
check('previsão prefere fechamentos explícitos no nível local', () => { const ps = treinamento.map((t) => t.id === 'a' ? { ...t, data_finalizacao: '2026-03-01' } : t); const pr = prever({ canteiro: c(), plantios: ps, colheitas: [...colsTreino.filter((h) => h.id !== 'b1'), h('b1', '2026-05-31')], hoje }); assert.equal(pr.amostras, 1); assert.equal(pr.media_dias, 30); assert.match(pr.fonte, /explicito/); });
check('previsão hierarquia mesmo canteiro -> vão -> estufa', () => { const ps = [p('hist', '2026-01-01', 'Cal.Pink', 100, { canteiro: 2, data_finalizacao: '2026-03-01' }), p('atual', '2026-07-01')]; const hs = [h('h', '2026-01-31', 'Cal.Pink', 50, { canteiro: 2 })]; assert.match(prever({ canteiro: c(), plantios: ps, colheitas: hs, hoje }).fonte, /^mesmo_vao/); assert.match(prever({ canteiro: c(), plantios: ps.map((p) => p.id === 'hist' ? { ...p, vao: 2 } : p), colheitas: hs.map((h) => ({ ...h, vao: 2 })), hoje }).fonte, /^mesma_estufa/); });
check('treinamento não usa colheita após replantio, outra variedade ou futuro', () => { const ps = [p('a', '2026-01-01'), p('b', '2026-04-01', 'Vespa White'), p('atual', '2026-07-01')]; const pr = prever({ canteiro: c(), plantios: ps, colheitas: [h('errada', '2026-04-10'), h('futura', '2027-01-01'), h('outra', '2026-02-01', 'Vespa White')], hoje }); assert.equal(pr.amostras, 0); assert.equal(pr.fonte, 'referencia_84_dias'); assert.equal(pr.data_estimada, '2026-09-23'); assert.match(pr.explicacao, /Sem base histórica/); });
check('ciclo com fechamento futuro não vira amostra', () => { const pr = prever({ canteiro: c(), plantios: [p('a', '2026-01-01', 'Cal.Pink', 100, { canteiro: 2, data_finalizacao: '2027-01-01' }), p('atual', '2026-07-01')], colheitas: [h('a', '2026-01-31', 'Cal.Pink', 50, { canteiro: 2 })], hoje }); assert.equal(pr.amostras, 0); });
check('primeira colheita atual observada não é treinamento nem segunda previsão', () => { const pr = prever({ canteiro: c(), plantios: treinamento, colheitas: [...colsTreino, h('atual', '2026-07-15')], hoje }); assert.equal(pr.fonte, 'colheita_registrada'); assert.equal(pr.amostras, 0); assert.equal(pr.data_estimada, '2026-07-15'); });
check('fallback usa data real mais recente, campo seguro sem reais e nunca data inválida', () => { assert.equal(prever({ canteiro: c({ data_plantio_ultimo: '2025-01-01' }), plantios: [p('atual', '2026-07-01')], hoje }).data_estimada, '2026-09-23'); assert.equal(prever({ canteiro: c({ data_plantio_ultimo: '2026-07-01' }), hoje }).data_estimada, '2026-09-23'); assert.equal(prever({ canteiro: c({ data_plantio_ultimo: '2026-02-30' }), hoje }).data_estimada, null); });
check('cultura contínua sem previsão e misto usa data mais próxima por variedade', () => { assert.equal(prever({ canteiro: c({ data_plantio_ultimo: '2026-07-01', variedades: [{ nome: 'Statice' }] }), hoje }).fonte, 'cultura_continua'); const pr = prever({ canteiro: c(), plantios: [p('f', '2026-07-01', 'Macarron Blue'), p('g', '2026-07-01', 'Girassol')], hoje }); assert.equal(pr.por_variedade.length, 2); assert.equal(pr.por_variedade.find((p) => p.variedade === 'Macarron Blue').data_estimada, null); assert.equal(pr.data_estimada, '2026-09-23'); assert.match(pr.explicacao, /data mais próxima/); });
check('previsão ciclo encerrado não inventa próximo ciclo', () => { const pr = prever({ canteiro: c({ data_plantio_ultimo: '2026-07-01', data_finalizacao: '2026-08-01' }), plantios: [p('atual', '2026-07-01')], hoje }); assert.equal(pr.data_estimada, null); assert.equal(pr.fonte, 'encerrado'); });

check('resumo inclui volume sem variedade mas não inventa associação', () => { const r = resumo({ estufa: 1, plantios: [p('a', '2026-01-01')], colheitas: [h('a', '2026-02-01'), h('b', '2026-02-02', '', 25)] }); assert.equal(r.hastes, 75); assert.equal(r.hastesAssociadas, 50); assert.equal(r.semBase, 1); assert.equal(r.produtividade, 50); });
check('histórico sem plantio identificado não inventa rendimento; linha parcial tem base válida', () => { const ls = historico({ plantios: [p('a', '2026-01-01', '', 100)], colheitas: [h('a', '2026-02-01')], hoje }); assert.equal(ls[0].sem_base, 1); assert.equal(ls[0].produtividade, null); const l = historico({ plantios: [p('a', '2026-01-01'), p('b', '2026-01-01', 'Vespa White', 0)], colheitas: [h('a', '2026-02-01'), h('b', '2026-02-01', 'Vespa White')], hoje })[0]; assert.equal(l.hastes, 100); assert.equal(l.hastes_associadas, 50); assert.equal(l.sem_base, 1); assert.equal(l.produtividade, 50); });
check('histórico traduz fechamento misto sem afirmar registro explícito para todos', () => { const l = historico({ plantios: [p('a', '2026-01-01', 'Cal.Pink', 100, { data_finalizacao: '2026-02-01' }), p('b', '2026-01-01', 'Cal.Pink', 100, { lado: 'B' }), p('novo', '2026-04-01', 'Vespa White', 100, { lado: 'B' })], hoje }) .find((l) => l.data_plantio === '2026-01-01'); assert.equal(l.origem_fechamento, 'misto'); assert.match(l.situacao, /misto/); });
check('previsão mista treina por variedade sem misturar médias e escolhe a mais próxima', () => { const ps = [p('ha', '2026-01-01'), p('hb', '2026-01-01', 'Vespa White'), p('ca', '2026-07-01'), p('cb', '2026-07-01', 'Vespa White')]; const hs = [h('a', '2026-01-21'), h('b', '2026-02-10', 'Vespa White')]; const pr = prever({ canteiro: c(), plantios: ps, colheitas: hs, hoje }); assert.equal(pr.por_variedade.find((v) => v.variedade === 'Calimero Pink').media_dias, 20); assert.equal(pr.por_variedade.find((v) => v.variedade === 'Vespa White').media_dias, 40); assert.equal(pr.data_estimada, '2026-07-21'); assert.equal(pr.amostras, 1); });
check('previsão não usa mesma variedade de outra estufa nem coleta futura de histórico', () => { const pr = prever({ canteiro: c(), plantios: [p('outro', '2026-01-01', 'Cal.Pink', 100, { estufa: 2, data_finalizacao: '2026-03-01' }), p('hist', '2026-01-01'), p('atual', '2026-07-01')], colheitas: [h('outro', '2026-01-31', 'Cal.Pink', 50, { estufa: 2 }), h('futura', '2027-01-01')], hoje }); assert.equal(pr.amostras, 0); assert.equal(pr.fonte, 'referencia_84_dias'); });
check('fechamento inválido e replantio futuro não encerram ciclo atual hoje', () => { const l = historico({ plantios: [p('a', '2026-01-01', 'Cal.Pink', 100, { data_finalizacao: '2025-12-01' }), p('b', '2027-01-01')], hoje }) .find((l) => l.data_plantio === '2026-01-01'); assert.equal(l.data_fim, null); assert.equal(l.situacao, 'Ativo'); });

console.log(`${testes} testes passaram. Fixtures/mocks, sem acesso ao Supabase.`);
if (process.argv.includes('--benchmark')) {
  const arquivo = process.env.CICLOS_BENCHMARK_PATH || '/tmp/flores-ui/base-real.json';
  const real = JSON.parse(fs.readFileSync(arquivo, 'utf8'));
  const before = JSON.stringify(real);
  const contagens = Object.fromEntries(['plantios', 'colheitas', 'descartes'].map((k) => [k, real[k]?.length || 0]));
  const tempos = [];
  for (let i = 0; i < 6; i++) {
    const t = performance.now();
    for (const estufa of [1, 2, 3, 4]) {
      historico({ ...real, estufa, hoje: '2026-12-23' });
      resumo({ ...real, estufa, vaos: [1, 2, 3] });
    }
    tempos.push(performance.now() - t);
  }
  assert.equal(JSON.stringify(real), before, 'Benchmark não pode mutar registros');
  const ordenados = tempos.slice(1).sort((a, b) => a - b);
  console.log(JSON.stringify({ benchmark: 'somente leitura; 4 estufas, histórico + resumo', contagens, mediana_ms: Number(ordenados[2].toFixed(2)), max_ms: Number(Math.max(...tempos).toFixed(2)) }));
}
