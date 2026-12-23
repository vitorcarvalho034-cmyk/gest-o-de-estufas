import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

// Bundle apenas dos módulos puros. Sem browser, credenciais, consultas, inserts,
// schema ou qualquer import de cliente/API. Todas as entradas são fictícias.
const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const bundle = await build({
  entryPoints: [path.join(raiz, 'src/lib/area5.js')], bundle: true, write: false,
  format: 'esm', platform: 'node', metafile: true,
  plugins: [{ name: 'somente-modulos-puros', setup(b) {
    b.onResolve({ filter: /supabase|(?:^|\/)api\//i }, (args) => ({ errors: [{ text: `API proibida no teste: ${args.path}` }] }));
    b.onResolve({ filter: /^@\// }, (args) => ({ path: path.join(raiz, 'src', args.path.slice(2) + '.js') }));
  } }],
});
const { SETORES_AREA5, nomeSetorArea5: nome, construirResumoArea5: construir } = await import(
  `data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString('base64')}`
);
const campos = ['hastes_colhidas', 'hastes_descartadas', 'registros_colheita', 'registros_descarte', 'area_m2', 'produtividade_m2', 'aproveitamento_pct', 'descarte_pct'];
const h = (id, data_colheita = '2026-01-05', lado = 'Quadra 1', variedade = 'Photinia', hastes = 100, extra = {}) => ({ id, estufa: 5, lado, variedade, hastes, data_colheita, ...extra });
const d = (id, data_descarte = '2026-01-05', lado = 'Quadra 1', variedade = 'Photinia', quantidade = 20, extra = {}) => ({ id, estufa: 5, lado, variedade, quantidade, data_descarte, ...extra });
const setor = (r, nomeSetor = 'Quadra 1') => r.porSetor.find((item) => item.setor === nomeSetor);
const ids = (itens) => itens.map((item) => item.id).sort();
let testes = 0;
function check(titulo, testar) { testar(); testes += 1; console.log(`OK ${titulo}`); }

check('bundle não inclui API nem Supabase', () => {
  assert.ok(Object.keys(bundle.metafile.inputs).every((arquivo) => !/supabase|(?:^|\/)api\//i.test(arquivo)));
});
check('12 setores canônicos, todos presentes mesmo sem registros', () => {
  const esperado = [...Array.from({ length: 9 }, (_, i) => `Quadra ${i + 1}`), 'Telado', 'Viveiro', 'Estufa 5'];
  assert.deepEqual(SETORES_AREA5, esperado);
  const r = construir();
  assert.deepEqual(r.porSetor.map((item) => item.setor), esperado);
  assert.deepEqual(r.bases, { colheitas: [], descartes: [] });
  assert.deepEqual(r.porVariedade, []);
  assert.deepEqual(r.porSemana, []);
  assert.deepEqual(r.setoresSemLocal, []);
  for (const item of [r.resumo, ...r.porSetor]) {
    assert.ok(campos.every((campo) => Object.hasOwn(item, campo)));
    assert.equal(item.hastes_colhidas, 0);
    assert.equal(item.produtividade_m2, null);
    assert.equal(item.area_m2, null);
    assert.equal(item.aproveitamento_pct, null);
    assert.equal(item.descarte_pct, null);
  }
});
check('normaliza somente case, acentos e espaços dos setores conhecidos', () => {
  assert.equal(nome(h('a', undefined, '  QUÁDRA    1 ')), 'Quadra 1');
  assert.equal(nome(h('a', undefined, ' TÉLADO ')), 'Telado');
  assert.equal(nome(h('a', undefined, ' viveiro ')), 'Viveiro');
  assert.equal(nome(h('a', undefined, ' ÉSTUFA    5 ')), 'Estufa 5');
  assert.equal(nome(h('a', undefined, 'Quadra 01')), 'Quadra 01');
  assert.equal(nome(h('a', undefined, 'Quadra 10')), 'Quadra 10');
});
check('Área 5 genérica nunca vira Estufa 5; missing/local e precedência conservadora', () => {
  assert.equal(nome({ estufa: 5 }), 'Local não informado');
  assert.equal(nome({ estufa: 5, lado: '  ' }), 'Local não informado');
  assert.equal(nome({ estufa: 5, lado: ' ÁREA   5 ' }), 'Local não informado');
  assert.equal(nome({ estufa: 5, lado: 'Área 5', local: ' ESTUFA 5 ' }), 'Estufa 5');
  assert.equal(nome({ estufa: 5, lado: '', local: ' quadra 2 ' }), 'Quadra 2');
  assert.equal(nome({ estufa: 5, lado: 'Quadra 1', local: 'Quadra 2' }), 'Quadra 1');
  assert.equal(nome({ estufa: 5, lado: 'Local não informado', local: 'Telado' }), 'Telado');
  assert.equal(nome({ estufa: 5, lado: 'Área 5 antiga', local: 'Quadra 1' }), 'Área 5 antiga');
});
check('nome de outra origem não é atribuído à Área 5', () => {
  assert.equal(nome({ estufa: 1, lado: 'Quadra 1' }), '');
  assert.equal(nome({ estufa: 'Estufa 5', lado: 'Telado' }), '');
  assert.equal(nome(null), '');
  assert.equal(nome(), '');
});
check('nomes desconhecidos preservados e linhas extras nunca substituem os 12 setores', () => {
  const original = '  Anexo Árvore  ';
  assert.equal(nome(h('u', undefined, original)), original);
  const r = construir({ colheitas: [h('u', undefined, original), h('m', undefined, 'Área 5')] });
  assert.equal(r.porSetor.length, 14);
  assert.deepEqual(r.setoresSemLocal.map((item) => item.setor).sort(), [original, 'Local não informado'].sort());
  assert.equal(setor(r, original).hastes_colhidas, 100);
  assert.equal(setor(r, 'Local não informado').hastes_colhidas, 100);
  assert.equal(setor(r, 'Estufa 5').hastes_colhidas, 0);
});
check('mesma variedade em outra origem não contamina os volumes', () => {
  const r = construir({ colheitas: [h('a'), h('b', undefined, 'Quadra 1', 'Photinia', 9999, { estufa: 1 }), h('c', undefined, 'Estufa 5', 'Photinia', 50, { estufa: '5' }), h('d', undefined, 'Telado', 'Photinia', 9999, { estufa: 'Área 5' })], descartes: [d('x'), d('y', undefined, 'Quadra 1', 'Photinia', 9999, { estufa: 2 })] });
  assert.equal(r.resumo.hastes_colhidas, 150);
  assert.equal(r.resumo.hastes_descartadas, 20);
  assert.deepEqual(ids(r.bases.colheitas), ['a', 'c']);
  assert.deepEqual(ids(r.bases.descartes), ['x']);
  assert.equal(r.porVariedade.length, 1);
});
check('todos os 12 locais aceitam registros sem se confundir entre si', () => {
  const r = construir({ colheitas: SETORES_AREA5.map((local, i) => h(String(i), undefined, local, 'Photinia', i + 1)) });
  assert.equal(r.porSetor.length, 12);
  assert.ok(r.porSetor.every((item, i) => item.hastes_colhidas === i + 1 && item.registros_colheita === 1));
  assert.equal(r.resumo.hastes_colhidas, SETORES_AREA5.reduce((soma, _, i) => soma + i + 1, 0));
});
check('aliases existentes agrupam variedade canônica sem perder registros', () => {
  const r = construir({ colheitas: [h('a', undefined, 'Quadra 1', 'CAL.PINK'), h('b', undefined, 'Quadra 1', 'cal. pink'), h('c', undefined, 'Quadra 2', 'Calimero Pink')], filtros: { variedade: ' cal.pink ' } });
  assert.equal(r.porVariedade.length, 1);
  assert.equal(r.porVariedade[0].variedade, 'Calimero Pink');
  assert.equal(r.resumo.hastes_colhidas, 300);
  assert.equal(r.resumo.registros_colheita, 3);
});
check('folhagens com case/acentos equivalentes adotam rótulo canônico', () => {
  const r = construir({ colheitas: [h('a', undefined, 'Quadra 1', ' AVENCÃO '), h('b', undefined, 'Quadra 1', 'avencao')], filtros: { variedade: 'avencão' } });
  assert.equal(r.porVariedade.length, 1);
  assert.equal(r.porVariedade[0].variedade, 'Avencão');
  assert.equal(r.resumo.hastes_colhidas, 200);
});
check('Girassol da Área 5 e alias Girrasol permanecem girassol, não folhagens', () => {
  const r = construir({ colheitas: [h('a', undefined, 'Quadra 1', 'Girassol — Área 5'), h('b', undefined, 'Quadra 2', 'Girrasol'), h('c')], filtros: { cultura: 'girassol' } });
  assert.equal(r.resumo.hastes_colhidas, 200);
  assert.ok(r.porVariedade.every((item) => item.cultura === 'girassol'));
  assert.deepEqual(ids(r.bases.colheitas), ['a', 'b']);
});
check('classificação existente respeita statice, limonium e folhagens', () => {
  const r = construir({ colheitas: [h('a', undefined, 'Quadra 1', 'Sinzii Blueish'), h('b', undefined, 'Quadra 1', 'Klara Skylight'), h('c')] });
  assert.deepEqual(r.porVariedade.map((item) => item.cultura).sort(), ['folhagens', 'limonium', 'statice']);
});
check('hastes são volume, não quantidade de registros; descarte quantidade já é hastes', () => {
  const r = construir({ colheitas: [h('a'), h('b', undefined, 'Quadra 1', 'Photinia', 200)], descartes: [d('a', undefined, 'Quadra 1', 'Photinia', 30, { cestos: 999 })] });
  assert.equal(r.resumo.hastes_colhidas, 300);
  assert.equal(r.resumo.hastes_descartadas, 30);
  assert.equal(r.resumo.registros_colheita, 2);
  assert.equal(r.resumo.registros_descarte, 1);
  assert.equal(r.resumo.aproveitamento_pct, 300 / 330 * 100);
  assert.equal(r.resumo.descarte_pct, 30 / 330 * 100);
});
check('getHastesColheita max legado e fallback cestos/avulsas são preservados', () => {
  const colheitas = [h('a', undefined, 'Quadra 1', 'Photinia', 10, { pressas: 80, cestos: 999 }), h('b', undefined, 'Quadra 1', 'Photinia', 0, { pressas: 0, cestos: 2, destino: 'Mercado', hastes_avulsas: 5 }), h('c', undefined, 'Quadra 1', 'Girassol — Área 5', 0, { cestos: 2, destino: 'Oferta 80' }), h('d', undefined, 'Quadra 1', 'Sinzii Blueish', 0, { cestos: 2, destino: 'Mercado' })];
  assert.equal(construir({ colheitas }).resumo.hastes_colhidas, 80 + 2 * 60 + 5 + 2 * 50 + 2 * 40);
});
check('valores negativos, NaN e Infinity não viram volumes', () => {
  const r = construir({ colheitas: [h('a', undefined, undefined, undefined, -10), h('b', undefined, undefined, undefined, Infinity), h('c', undefined, undefined, undefined, 'inválido')], descartes: [d('a', undefined, undefined, undefined, -10), d('b', undefined, undefined, undefined, Infinity), d('c', undefined, undefined, undefined, 'inválido')] });
  assert.equal(r.resumo.hastes_colhidas, 0);
  assert.equal(r.resumo.hastes_descartadas, 0);
  assert.equal(r.resumo.registros_colheita, 3);
  assert.equal(r.resumo.registros_descarte, 3);
  assert.equal(r.resumo.aproveitamento_pct, null);
});
const periodos = [h('jan25', '2025-01-06'), h('jan26w1', '2026-01-01'), h('jan26w2', '2026-01-05'), h('jan26w3', '2026-01-12'), h('feb26', '2026-02-02'), h('jan27', '2027-01-04')];
check('ano civil e mês combinam filtros também nos descartes', () => {
  const r = construir({ colheitas: periodos, descartes: [d('jan', '2026-01-05'), d('fev', '2026-02-02'), d('ano', '2025-01-06')], filtros: { ano: '2026', mes: '1' } });
  assert.deepEqual(ids(r.bases.colheitas), ['jan26w1', 'jan26w2', 'jan26w3']);
  assert.deepEqual(ids(r.bases.descartes), ['jan']);
  assert.equal(r.resumo.hastes_colhidas, 300);
  assert.deepEqual(r.porSemana.map((item) => item.semana), ['2026-01', '2026-02', '2026-03']);
});
check('seleção de múltiplas semanas ISO é união e mantém ano/mês', () => {
  const r = construir({ colheitas: periodos, descartes: [d('w2', '2026-01-05'), d('w3', '2026-01-12')], filtros: { ano: 2026, mes: 1, semanas: ['1', 3] } });
  assert.deepEqual(ids(r.bases.colheitas), ['jan26w1', 'jan26w3']);
  assert.deepEqual(ids(r.bases.descartes), ['w3']);
  assert.deepEqual(r.porSemana.map((item) => item.semana), ['2026-01', '2026-03']);
});
check('semana vazia/all e mês all não restringem; ano omitido vem do chamador', () => {
  const r = construir({ colheitas: periodos, filtros: { ano: 2026, mes: 'all', semanas: [] } });
  assert.equal(r.resumo.registros_colheita, 4);
  assert.equal(construir({ colheitas: periodos }).resumo.registros_colheita, periodos.length);
});
check('ano da semana ISO difere do ano civil sem colidir entre períodos', () => {
  const colheitas = [h('a', '2025-12-29'), h('b', '2026-01-01'), h('c', '2026-12-31'), h('d', '2027-01-01')];
  const r = construir({ colheitas, filtros: { ano: 2026, semanas: [1, 53] } });
  assert.deepEqual(ids(r.bases.colheitas), ['b', 'c']);
  assert.deepEqual(r.porSemana.map((item) => item.semana), ['2026-01', '2026-53']);
  assert.deepEqual(ids(construir({ colheitas, filtros: { semanas: ['2026-W01'] } }).bases.colheitas), ['a', 'b']);
});
check('datas civis inválidas, rollover, timestamps e formato incompleto são excluídos', () => {
  const datas = ['2026-02-30', '2026-02-29', '2026-13-01', '2026-00-01', '2026-01-00', '2026-04-31', '2026-1-05', '2026-01-05T12:00:00Z', ' 2026-01-05 ', '', null, undefined, 20260105, 'texto'];
  const r = construir({ colheitas: [...datas.map((data, i) => ({ ...h(`i${i}`), data_colheita: data })), h('leap', '2024-02-29')], descartes: [...datas.map((data, i) => ({ ...d(`i${i}`), data_descarte: data })), d('leap', '2024-02-29')] });
  assert.deepEqual(ids(r.bases.colheitas), ['leap']);
  assert.deepEqual(ids(r.bases.descartes), ['leap']);
  assert.equal(r.porSemana.length, 1);
});
const mapaEntrada = { colheitas: [h('q1a'), h('q1b', '2026-01-12', 'Quadra 1', 'Girassol — Área 5', 40), h('q2', undefined, 'Quadra 2', 'Photinia', 200), h('q2fora', '2025-01-06', 'Quadra 2', 'Photinia', 999)], descartes: [d('d1'), d('d2', undefined, 'Quadra 2', 'Photinia', 30)] };
check('setor selecionado restringe resumo, variedades, semanas e bases, não porSetor', () => {
  const r = construir({ ...mapaEntrada, filtros: { ano: 2026, setor: ' QUÁDRA   1 ' } });
  const completo = construir({ ...mapaEntrada, filtros: { ano: 2026 } });
  assert.deepEqual(r.porSetor, completo.porSetor);
  assert.equal(r.resumo.hastes_colhidas, 140);
  assert.equal(r.resumo.hastes_descartadas, 20);
  assert.equal(setor(r, 'Quadra 2').hastes_colhidas, 200);
  assert.deepEqual(ids(r.bases.colheitas), ['q1a', 'q1b']);
  assert.deepEqual(ids(r.bases.descartes), ['d1']);
  assert.equal(r.porVariedade.reduce((soma, item) => soma + item.hastes_colhidas, 0), 140);
  assert.equal(r.porSemana.reduce((soma, item) => soma + item.hastes_colhidas, 0), 140);
});
check('mapa aplica todos os outros filtros mesmo ao ignorar setor', () => {
  const r = construir({ ...mapaEntrada, filtros: { ano: 2026, mes: 1, semanas: [2], setor: 'Quadra 1', variedade: 'photinia', cultura: 'folhagens' } });
  assert.equal(setor(r).hastes_colhidas, 100);
  assert.equal(setor(r, 'Quadra 2').hastes_colhidas, 200);
  assert.deepEqual(setor(r).variedades, ['Photinia']);
  assert.equal(r.resumo.hastes_colhidas, 100);
  assert.deepEqual(r.porSemana.map((item) => item.semana), ['2026-02']);
});
check('seleção de local ausente/desconhecido funciona sem remover comparativo', () => {
  const colheitas = [h('a'), h('m', undefined, ''), h('u', undefined, '  Outro  ')];
  for (const [filtro, esperado] of [['Local não informado', 'm'], ['  Outro  ', 'u']]) {
    const r = construir({ colheitas, filtros: { setor: filtro } });
    assert.deepEqual(ids(r.bases.colheitas), [esperado]);
    assert.equal(r.porSetor.length, 14);
    assert.equal(r.setoresSemLocal.length, 2);
  }
});
check('lista de variedades reúne colheitas e descartes; última colheita usa só datas selecionadas', () => {
  const r = construir({ colheitas: [h('a', '2026-01-05'), h('b', '2026-01-12'), h('c', '2025-12-31')], descartes: [d('d', '2026-02-02', 'Quadra 1', 'Ivone')], filtros: { ano: 2026 } });
  assert.deepEqual(setor(r).variedades, ['Ivone', 'Photinia']);
  assert.equal(setor(r).ultima_colheita, '2026-01-12');
  assert.equal(setor(r, 'Telado').ultima_colheita, null);
  assert.equal(r.porVariedade.find((item) => item.variedade === 'Ivone').hastes_descartadas, 20);
});
check('nenhuma área fornecida: não inventa área nem produtividade em qualquer linha', () => {
  const r = construir(mapaEntrada);
  for (const item of [r.resumo, ...r.porSetor, ...r.porVariedade, ...r.porSemana]) {
    assert.equal(item.area_m2, null);
    assert.equal(item.produtividade_m2, null);
  }
});
check('áreas confirmadas: soma uma vez por setor contribuinte e fórmula hastes/m²', () => {
  const r = construir({ ...mapaEntrada, filtros: { ano: 2026 }, areas: { 'Quadra 1': 10, 'Quadra 2': '20', Telado: 1000 } });
  assert.equal(r.resumo.area_m2, 10 + 20);
  assert.equal(r.resumo.produtividade_m2, (100 + 40 + 200) / (10 + 20));
  assert.equal(setor(r).area_m2, 10);
  assert.equal(setor(r).produtividade_m2, (100 + 40) / 10);
  assert.equal(setor(r, 'Telado').area_m2, 1000);
  assert.equal(setor(r, 'Telado').produtividade_m2, 0);
  assert.equal(r.porSemana.find((item) => item.semana === '2026-02').area_m2, 30);
  assert.equal(r.porSemana.find((item) => item.semana === '2026-03').produtividade_m2, 40 / 10);
  assert.ok(r.porVariedade.every((item) => item.area_m2 === null && item.produtividade_m2 === null));
});
check('área positiva pode ser Map; seleção de setor limita a área consolidada', () => {
  const r = construir({ ...mapaEntrada, filtros: { ano: 2026, setor: 'Quadra 1' }, areas: new Map([['Quadra 1', 10], ['Quadra 2', 20]]) });
  assert.equal(r.resumo.area_m2, 10);
  assert.equal(r.resumo.produtividade_m2, 140 / 10);
  assert.equal(setor(r, 'Quadra 2').produtividade_m2, 200 / 20);
});
check('base de área parcial: total e semana sem produtividade parcial enganosa', () => {
  const r = construir({ ...mapaEntrada, filtros: { ano: 2026 }, areas: { 'Quadra 1': 10 } });
  assert.equal(r.resumo.area_m2, null);
  assert.equal(r.resumo.produtividade_m2, null);
  assert.equal(r.porSemana.find((item) => item.semana === '2026-02').produtividade_m2, null);
  assert.equal(r.porSemana.find((item) => item.semana === '2026-03').produtividade_m2, 40 / 10);
  assert.equal(setor(r).produtividade_m2, 140 / 10);
  assert.equal(setor(r, 'Quadra 2').produtividade_m2, null);
});
check('local desconhecido/missing nunca ganha área mesmo com chave cadastrada', () => {
  for (const local of ['Área 5', 'Anexo']) {
    const r = construir({ colheitas: [h('a'), h('b', undefined, local)], areas: { 'Quadra 1': 10, 'Local não informado': 100, Anexo: 100 } });
    assert.equal(r.resumo.area_m2, null);
    assert.equal(r.resumo.produtividade_m2, null);
    assert.equal(r.setoresSemLocal[0].area_m2, null);
    assert.equal(r.setoresSemLocal[0].produtividade_m2, null);
  }
});
check('setor apenas com descarte também exige confirmação de área', () => {
  const entrada = { colheitas: [h('a')], descartes: [d('b', undefined, 'Quadra 2')] };
  assert.equal(construir({ ...entrada, areas: { 'Quadra 1': 10 } }).resumo.produtividade_m2, null);
  const r = construir({ ...entrada, areas: { 'Quadra 1': 10, 'Quadra 2': 20 } });
  assert.equal(r.resumo.produtividade_m2, 100 / 30);
  assert.equal(setor(r, 'Quadra 2').produtividade_m2, 0);
  assert.equal(setor(r, 'Quadra 2').ultima_colheita, null);
});
check('áreas negativas, zero, não finitas, booleanas e inválidas não são aceitas', () => {
  for (const area of [-10, 0, NaN, Infinity, 'Infinity', '-10', '0', '', '  ', 'inválido', null, undefined, true, false, [], {}]) {
    const r = construir({ colheitas: [h('a')], areas: { 'Quadra 1': area } });
    assert.equal(r.resumo.area_m2, null);
    assert.equal(r.resumo.produtividade_m2, null);
    assert.equal(setor(r).area_m2, null);
  }
});
check('recorte por variedade/cultura não afirma ocupação por área de todo setor', () => {
  for (const filtros of [{ variedade: 'Photinia' }, { cultura: 'folhagens' }]) {
    const r = construir({ ...mapaEntrada, filtros: { ano: 2026, ...filtros }, areas: { 'Quadra 1': 10, 'Quadra 2': 20 } });
    assert.equal(r.resumo.area_m2, 30);
    assert.equal(r.resumo.produtividade_m2, null);
    assert.ok([...r.porSetor, ...r.porSemana, ...r.porVariedade].every((item) => item.produtividade_m2 === null));
    assert.match(r.criterio.produtividade_m2, /variedade\/cultura/);
  }
});
check('bases, setores, variedades e semanas mantêm o contrato de campos', () => {
  const r = construir(mapaEntrada);
  assert.ok([r.resumo, ...r.porSetor, ...r.porVariedade, ...r.porSemana].every((item) => campos.every((campo) => Object.hasOwn(item, campo))));
  assert.ok(r.porSetor.every((item) => Array.isArray(item.variedades) && item.variedades.every((nomeVar) => typeof nomeVar === 'string') && Object.hasOwn(item, 'ultima_colheita')));
  assert.ok(r.porVariedade.every((item) => typeof item.variedade === 'string' && typeof item.cultura === 'string'));
  assert.ok(r.porSemana.every((item) => /^\d{4}-\d{2}$/.test(item.semana)));
});
check('sem mutação de objetos, arrays, filtros, áreas ou IDs; aceita entradas congeladas', () => {
  const entrada = { colheitas: [h('a', undefined, '  QUÁDRA 1 ', 'CAL.PINK')], descartes: [d('b')], filtros: { ano: 2026, semanas: [2], setor: 'Quadra 1' }, areas: { 'Quadra 1': 10 } };
  const antes = JSON.stringify(entrada);
  function congelar(valor) { if (valor && typeof valor === 'object') { Object.values(valor).forEach(congelar); Object.freeze(valor); } return valor; }
  congelar(entrada);
  const r = construir(entrada);
  assert.equal(JSON.stringify(entrada), antes);
  assert.equal(r.bases.colheitas[0], entrada.colheitas[0]);
  assert.equal(r.bases.descartes[0], entrada.descartes[0]);
  assert.equal(r.bases.colheitas[0].lado, '  QUÁDRA 1 ');
});
check('listas/filtros/áreas nulos e itens inválidos são seguros', () => {
  assert.equal(construir({ colheitas: null, descartes: null, filtros: null, areas: null }).porSetor.length, 12);
  assert.equal(construir({ colheitas: [null, undefined, {}, 'texto'], descartes: [null, {}] }).resumo.registros_colheita, 0);
  assert.equal(construir({ colheitas: [h('a')], filtros: { setor: 'Quadra 99' }, areas: { 'Quadra 1': 10 } }).resumo.produtividade_m2, null);
});

console.log(`${testes} testes passaram. Somente fixtures e bundle em memória; sem acesso ao Supabase e sem escrita de dados.`);
