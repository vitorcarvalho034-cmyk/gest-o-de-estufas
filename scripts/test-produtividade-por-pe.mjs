import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

// Somente módulos puros, bundle em memória e fixtures ARTIFICIAIS destes testes.
// Não importa cliente/API, não consulta banco e não cria plantios ou colheitas no app.
// Não lê base real, não grava artefatos e não usa credenciais, Supabase ou browser.
const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const bundle = await build({
  entryPoints: [path.join(raiz, 'src/lib/produtividadePorPe.js')],
  bundle: true, write: false, format: 'esm', platform: 'node', metafile: true,
  plugins: [{ name: 'somente-modulos-puros', setup(b) {
    b.onResolve({ filter: /supabase|(?:^|\/)api\//i }, (args) => ({ errors: [{ text: `API proibida no teste: ${args.path}` }] }));
    b.onResolve({ filter: /^@\// }, (args) => ({ path: path.join(raiz, 'src', args.path.slice(2) + '.js') }));
  } }],
});
const { construirProdutividadePorPe, BASE_PES_ESTUFA2, DATA_BASE_PES_ESTUFA2 } = await import(
  `data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString('base64')}`
);

// Oráculo independente: dados confirmados, não derivados da exportação do módulo.
// Cada quantidade representa o VÃO INTEIRO, não cada um dos quatro canteiros.
const staticeConfirmada = [
  [13, 500], [14, 500], [15, 500], [16, 500], [17, 500], [18, 500],
  [19, 475], [20, 475], [21, 425], [22, 425], [23, 450], [24, 500],
  [25, 475], [26, 475], [27, 450], [28, 450], [29, 500], [30, 500],
];
const limoniumConfirmada = [
  [18, 576], [19, 648], [20, 475], [21, 475], [22, 525], [23, 525],
  [24, null], [25, null], [26, 504], [27, 600], [28, 600], [29, 600], [30, 512],
];
const somar = (valores) => valores.reduce((total, valor) => total + valor, 0);
const denominador = (base) => somar(base.filter(([, quantidade]) => quantidade !== null).map(([, quantidade]) => quantidade));
const pesStatice = denominador(staticeConfirmada);
const pesLimonium = denominador(limoniumConfirmada);
const construir = (colheitas = [], filtros = {}, dataReferencia = '2026-12-23') => construirProdutividadePorPe(colheitas, { dataReferencia, filtros });
const h = (id, extra = {}) => ({ id, estufa: 2, lado: 'A', vao: 18, canteiro: 1, variedade: 'Sinzii Blueish', data_colheita: '2026-12-23', hastes: 100, ...extra });
const l = (id, extra = {}) => h(id, { lado: 'B', variedade: 'Piuma Sky', ...extra });
const cultura = (resultado, nome = 'statice') => {
  const linha = resultado.porCultura.find((item) => item.cultura === nome);
  assert.ok(linha, `Cultura ${nome} deve estar presente`);
  return linha;
};
const vao = (resultado, numero = 18, nome = 'statice') => {
  const linha = resultado.porVao.find((item) => item.cultura === nome && item.vao === numero);
  assert.ok(linha, `Vão ${numero} / ${nome} deve estar presente`);
  return linha;
};
const ids = (registros) => registros.map((item) => item.id).sort();
const congelar = (valor) => {
  if (valor && typeof valor === 'object') { Object.values(valor).forEach(congelar); Object.freeze(valor); }
  return valor;
};
function indisponivel(resultado, motivo) {
  assert.equal(resultado.disponivel, false);
  assert.match(resultado.motivo, motivo);
  for (const linha of resultado.porCultura) {
    for (const campo of ['hastes_com_base', 'hastes_sem_base', 'hastes_totais', 'produtividade_pe', 'cobertura_pct']) assert.equal(linha[campo], null, campo);
  }
  for (const linha of resultado.porVao) {
    assert.equal(linha.hastes_colhidas, null);
    assert.equal(linha.produtividade_pe, null);
  }
  assert.deepEqual(resultado.validacoes, []);
}
let testes = 0;
const falhas = [];
function check(titulo, testar) {
  testes += 1;
  try { testar(); console.log(`OK ${String(testes).padStart(2, '0')} ${titulo}`); }
  catch (erro) { falhas.push({ titulo, erro }); console.error(`FALHOU ${String(testes).padStart(2, '0')} ${titulo}\n${erro.stack.split('\n').slice(0, 10).join('\n')}`); }
}

check('bundle puro: sem cliente/API, Supabase, rede ou escrita de dados', () => {
  assert.ok(Object.keys(bundle.metafile.inputs).every((arquivo) => !/supabase|(?:^|\/)api\//i.test(arquivo)));
  assert.ok(Object.keys(bundle.metafile.inputs).some((arquivo) => arquivo.endsWith('src/lib/produtividadePorPe.js')));
});
check('base exata: 31 locais, 18 Statice A13–30 e 13 Limonium B18–30, todos Estufa 2', () => {
  assert.equal(DATA_BASE_PES_ESTUFA2, '2026-12-23');
  assert.equal(BASE_PES_ESTUFA2.length, staticeConfirmada.length + limoniumConfirmada.length);
  const esperado = [
    ...staticeConfirmada.map(([numero, quantidade]) => ({ cultura: 'statice', estufa: 2, lado: 'A', vao: numero, quantidade })),
    ...limoniumConfirmada.map(([numero, quantidade]) => ({ cultura: 'limonium', estufa: 2, lado: 'B', vao: numero, quantidade })),
  ];
  assert.deepEqual(BASE_PES_ESTUFA2.map(({ cultura: nome, estufa, lado, vao: numero, quantidade }) => ({ cultura: nome, estufa, lado, vao: numero, quantidade })), esperado);
  assert.equal(new Set(BASE_PES_ESTUFA2.map((item) => `${item.estufa}|${item.lado}|${item.vao}`)).size, esperado.length);
  assert.ok(BASE_PES_ESTUFA2.every((item) => typeof item.variedade_referencia === 'string' && item.variedade_referencia.length > 0));
});
check('Statice 13–17 já inclui 500 pés e pode receber produção atual', () => {
  const primeiros = staticeConfirmada.filter(([numero]) => numero >= 13 && numero <= 17);
  const colheitas = primeiros.map(([numero], i) => h(`novo-${numero}`, { vao: numero, variedade: 'Statice', hastes: i + 1 }));
  const r = construir(colheitas);
  assert.ok(primeiros.every(([, quantidade]) => quantidade === 500));
  for (const item of colheitas) {
    assert.equal(vao(r, item.vao).quantidade, 500);
    assert.equal(vao(r, item.vao).hastes_colhidas, item.hastes);
    assert.equal(vao(r, item.vao).produtividade_pe, item.hastes / 500);
  }
  assert.equal(cultura(r).hastes_com_base, somar(colheitas.map((item) => item.hastes)));
  assert.equal(cultura(r).pes_confirmados, pesStatice);
});
check('Limonium 24/25 permanece null, nunca zero; base positiva sem colheita produz taxa zero', () => {
  const r = construir();
  assert.equal(r.disponivel, true);
  assert.equal(r.semana_referencia, '2026-52');
  assert.equal(r.periodo_inicio, '2026-12-21');
  assert.equal(r.periodo_fim, '2026-12-27');
  for (const [nome, base] of [['statice', staticeConfirmada], ['limonium', limoniumConfirmada]]) {
    const total = cultura(r, nome);
    assert.equal(total.pes_confirmados, denominador(base));
    assert.equal(total.hastes_com_base, 0);
    assert.equal(total.hastes_sem_base, 0);
    assert.equal(total.hastes_totais, 0);
    assert.equal(total.produtividade_pe, 0);
    assert.equal(total.cobertura_pct, null);
    for (const [numero, quantidade] of base) {
      assert.equal(vao(r, numero, nome).quantidade, quantidade);
      assert.equal(vao(r, numero, nome).hastes_colhidas, 0);
      assert.equal(vao(r, numero, nome).produtividade_pe, quantidade === null ? null : 0);
    }
  }
  assert.ok([24, 25].every((numero) => /replantio/i.test(vao(r, numero, 'limonium').situacao)));
});
check('cumulativo: quatro canteiros e duas datas na mesma semana somam sem multiplicar pés', () => {
  const colheitas = ['2026-12-21', '2026-12-23'].flatMap((data, indice) => [1, 2, 3, 4].flatMap((canteiro) => [
    h(`s-${indice}-${canteiro}`, { data_colheita: data, canteiro, hastes: (indice + 1) * canteiro * 10 }),
    l(`l-${indice}-${canteiro}`, { data_colheita: data, canteiro, hastes: (indice + 1) * canteiro * 7 }),
  ]));
  const r = construir(colheitas);
  for (const [nome, lado, quantidade, pes] of [['statice', 'A', 500, pesStatice], ['limonium', 'B', 576, pesLimonium]]) {
    const total = somar(colheitas.filter((item) => item.lado === lado).map((item) => item.hastes));
    assert.equal(vao(r, 18, nome).quantidade, quantidade);
    assert.equal(vao(r, 18, nome).hastes_colhidas, total);
    assert.equal(vao(r, 18, nome).produtividade_pe, total / quantidade);
    assert.equal(cultura(r, nome).pes_confirmados, pes);
    assert.equal(cultura(r, nome).hastes_com_base, total);
    assert.equal(cultura(r, nome).produtividade_pe, total / pes);
  }
  assert.deepEqual(r.validacoes, []);
});
check('todos os vãos confirmados sem colheita continuam no denominador; não média de taxas', () => {
  const colheitas = [h('s18', { hastes: 1000 }), h('s19', { vao: 19, hastes: 1 }), l('l18', { hastes: 1000 }), l('l19', { vao: 19, hastes: 1 })];
  const r = construir(colheitas);
  for (const [nome, base] of [['statice', staticeConfirmada], ['limonium', limoniumConfirmada]]) {
    const total = cultura(r, nome);
    assert.equal(total.vaos_confirmados, base.filter(([, quantidade]) => quantidade !== null).length);
    assert.equal(total.pes_confirmados, denominador(base));
    assert.equal(total.produtividade_pe, somar([1000, 1]) / denominador(base));
    const linhas = r.porVao.filter((item) => item.cultura === nome && item.quantidade !== null);
    assert.equal(linhas.filter((item) => item.hastes_colhidas === 0).length, linhas.length - 2);
    assert.notEqual(total.produtividade_pe, somar(linhas.map((item) => item.produtividade_pe)) / linhas.length);
  }
});
check('taxa é hastes/pé, não percentual; volume e cobertura usam somas independentes', () => {
  const r = construir([h('alto', { hastes: pesStatice * 2 })]);
  assert.equal(cultura(r).produtividade_pe, 2);
  assert.equal(cultura(r).hastes_totais, pesStatice * 2);
  assert.equal(cultura(r).cobertura_pct, 100);
});
check('volume Limonium 24/25 preservado, sem numerador e com taxa local null', () => {
  const colheitas = [l('conhecido', { hastes: 100 }), l('pend24', { vao: 24, variedade: 'Oshi Pink', hastes: 200 }), l('pend25', { vao: 25, variedade: 'White Delight', hastes: 300 })];
  const r = construir(colheitas);
  const total = cultura(r, 'limonium');
  assert.equal(total.hastes_com_base, 100);
  assert.equal(total.hastes_sem_base, somar([200, 300]));
  assert.equal(total.hastes_totais, somar(colheitas.map((item) => item.hastes)));
  assert.equal(total.produtividade_pe, 100 / pesLimonium);
  assert.equal(total.cobertura_pct, 100 / somar(colheitas.map((item) => item.hastes)) * 100);
  for (const [numero, hastes] of [[24, 200], [25, 300]]) {
    assert.equal(vao(r, numero, 'limonium').hastes_colhidas, hastes);
    assert.equal(vao(r, numero, 'limonium').produtividade_pe, null);
    assert.equal(vao(r, numero, 'limonium').quantidade, null);
  }
  assert.deepEqual(ids(r.validacoes), ['pend24', 'pend25']);
  assert.ok(r.validacoes.every((item) => /quantidade.*replantio/i.test(item.motivo_base_pe)));
});
check('dois vãos pendentes tornam Limonium parcial mesmo sem colheita nesses vãos', () => {
  for (const colheitas of [[], [l('somente-confirmado')]]) {
    const r = construir(colheitas);
    assert.equal(cultura(r, 'limonium').vaos_pendentes, limoniumConfirmada.filter(([, quantidade]) => quantidade === null).length);
    assert.equal(cultura(r, 'limonium').parcial, true);
    assert.equal(cultura(r).vaos_pendentes, 0);
    assert.equal(cultura(r).parcial, false);
    assert.deepEqual(r.validacoes, []);
  }
});
check('associação estrita estufa/lado/vão/cultura: locais errados não entram no numerador', () => {
  const semBase = [
    h('outro-lado', { lado: 'B' }), h('outro-vao', { vao: 12 }),
    h('sem-lado', { lado: '' }), h('sem-vao', { vao: undefined }),
    l('limonium-no-local-statice', { lado: 'A' }),
  ];
  const foraEstufa2 = [h('outra-estufa', { estufa: 1 }), h('sem-estufa', { estufa: undefined }), l('outra-estufa-l', { estufa: 3 }), h('area5', { estufa: 5 })];
  const r = construir([h('certo-s'), l('certo-l'), ...semBase, ...foraEstufa2]);
  assert.equal(cultura(r).hastes_com_base, 100);
  assert.equal(cultura(r, 'limonium').hastes_com_base, 100);
  assert.equal(vao(r).hastes_colhidas, 100);
  assert.equal(vao(r, 18, 'limonium').hastes_colhidas, 100);
  assert.equal(cultura(r).hastes_sem_base, somar(semBase.filter((item) => item.variedade === 'Sinzii Blueish').map((item) => item.hastes)));
  assert.equal(cultura(r, 'limonium').hastes_sem_base, 100);
  assert.deepEqual(ids(r.validacoes), ids(semBase));
  assert.ok(r.validacoes.every((item) => /local sem base/i.test(item.motivo_base_pe)));
  for (const filtros of [{}, { estufa: 'all' }, { estufa: 2 }]) {
    const fora = construir(foraEstufa2, filtros);
    for (const item of fora.porCultura) {
      assert.equal(item.hastes_com_base, 0);
      assert.equal(item.hastes_sem_base, 0);
      assert.equal(item.hastes_totais, 0);
      assert.equal(item.cobertura_pct, null);
    }
    assert.deepEqual(fora.validacoes, []);
  }
});
check('nomes do croqui, case, acentos e coordenadas numéricas textuais reconhecem o próprio local', () => {
  const colheitas = [
    h('gelato', { vao: 13, variedade: '  WHITE GELATO  ', estufa: '2', lado: ' a ' }),
    h('orange', { vao: '14', variedade: 'Orange Line' }), h('apple', { vao: 16, variedade: 'Apple Beauty' }),
    h('lilac', { vao: 19, variedade: 'Lílac' }), h('prefixo', { vao: 17, variedade: 'Státice experimental' }),
    l('skylight', { vao: 20, variedade: ' KLARA SKYLIGHT ', lado: ' b ' }), l('silvery', { vao: 22, variedade: 'Klara Silvery Pink' }),
  ];
  const r = construir(colheitas);
  assert.equal(cultura(r).hastes_com_base, somar(colheitas.filter((item) => String(item.lado).trim().toUpperCase() === 'A').map((item) => item.hastes)));
  assert.equal(cultura(r, 'limonium').hastes_com_base, somar(colheitas.filter((item) => String(item.lado).trim().toUpperCase() === 'B').map((item) => item.hastes)));
  assert.deepEqual(r.validacoes, []);
});
check('Skylight e Silvery Pink do croqui são Limonium no próprio vão, nunca Statice sem base', () => {
  // Regressão: o classificador genérico pode identificar nome curto como fixa/Statice;
  // a referência exata da matriz deve resolver Limonium sem converter Girassol/crisântemo.
  const nomes = [[20, 'Skylight'], [21, ' SKYLIGHT '], [22, 'Silvery Pink'], [23, 'SILVERY PINK'], [28, 'Skylight'], [29, 'Silvery Pink']];
  const colheitas = nomes.map(([numero, variedade]) => l(`curto-${numero}`, { vao: numero, variedade }));
  const r = construir(colheitas);
  for (const [numero, variedade] of nomes) assert.equal(vao(r, numero, 'limonium').hastes_colhidas, 100, `${variedade} em E2 B${numero} deve permanecer Limonium`);
  assert.equal(cultura(r, 'limonium').hastes_com_base, somar(colheitas.map((item) => item.hastes)));
  assert.equal(cultura(r, 'limonium').produtividade_pe, somar(colheitas.map((item) => item.hastes)) / pesLimonium);
  assert.equal(cultura(r).hastes_totais, 0);
  assert.deepEqual(r.validacoes, []);
});
check('Girassol conhecido E2 A30 e aliases de Girassol/crisântemo jamais viram Statice por posição', () => {
  const ignoradas = ['Girassol', 'Girrasol', 'Girrassol', 'CAL.PINK', 'Cal. Pink', 'variedade inventada'].map((variedade, i) => h(`ign-${i}`, { vao: 30, variedade, hastes: 9999 }));
  // White Gelato é referência de A13, não de A30: nome desconhecido no local não autoriza associação.
  const r = construir([h('correto', { vao: 30, variedade: 'Sinzi White', hastes: 40 }), ...ignoradas, h('croqui-local-errado', { vao: 30, variedade: 'White Gelato', hastes: 9999 })]);
  assert.equal(vao(r, 30).hastes_colhidas, 40);
  assert.equal(cultura(r).hastes_totais, 40);
  assert.equal(cultura(r, 'limonium').hastes_totais, 0);
  assert.deepEqual(r.validacoes, []);
});
check('hastes legadas, cestos e avulsas usam conversão existente uma vez, não número de registros', () => {
  const colheitas = [
    h('max', { hastes: 10, pressas: 80, cestos: 999 }),
    h('fallback', { hastes: 0, pressas: 0, cestos: 2, hastes_avulsas: 5, destino: 'Mercado' }),
    l('fallback-l', { hastes: 0, pressas: 0, cestos: 3, hastes_avulsas: 7 }),
    h('negativo', { hastes: -10 }), h('infinito', { hastes: Infinity }), h('invalido', { hastes: 'texto' }),
  ];
  const r = construir(colheitas);
  assert.equal(cultura(r).hastes_totais, somar([80, 2 * 40, 5]));
  assert.equal(cultura(r, 'limonium').hastes_totais, somar([3 * 40, 7]));
  assert.deepEqual(r.validacoes, []);
});
check('registros futuros, inclusive mesma semana, e semana passada não entram em volume nem validações', () => {
  const r = construir([
    h('segunda', { data_colheita: '2026-12-21', hastes: 10 }), h('referencia', { hastes: 20 }),
    h('passada', { data_colheita: '2026-12-20', hastes: 9999 }), h('passada-seg', { data_colheita: '2026-12-14', hastes: 9999 }),
    h('amanha', { data_colheita: '2026-12-24', hastes: 9999 }), h('domingo', { data_colheita: '2026-12-27', hastes: 9999 }),
    h('proxima', { data_colheita: '2026-12-28', hastes: 9999 }),
    l('pendente-passada', { vao: 24, data_colheita: '2026-12-20', hastes: 9999 }), l('pendente-futura', { vao: 25, data_colheita: '2026-12-24', hastes: 9999 }),
  ]);
  assert.equal(cultura(r).hastes_totais, somar([10, 20]));
  assert.equal(cultura(r).produtividade_pe, somar([10, 20]) / pesStatice);
  assert.equal(cultura(r, 'limonium').hastes_totais, 0);
  assert.deepEqual(r.validacoes, []);
});
check('ano/mês/semana simples e múltipla aceitam somente recortes que incluem a referência', () => {
  const valido = [
    { ano: 2026, mes: 12, semana: 52 }, { ano: '2026', mes: '12', semana: '52' },
    { ano: 2026, mes: 12, semana: ['51', 52] }, { semana: [52, 53] }, { semana: [] },
    { ano: 'all', mes: 'all', semana: 'all' },
  ];
  for (const filtros of valido) {
    const r = construir([h('atual')], filtros);
    assert.equal(r.disponivel, true, JSON.stringify(filtros));
    assert.equal(cultura(r).hastes_com_base, 100);
  }
  for (const [filtros, motivo] of [[{ ano: 2025 }, /ano/i], [{ mes: 11 }, /mês/i], [{ semana: 51 }, /semanas/i], [{ semana: [50, 51] }, /semanas/i]]) indisponivel(construir([h('atual')], filtros), motivo);
});
check('Estufa 2 aceita o cálculo; outra estufa, variedade, ciclo ou local Área 5 são indisponíveis', () => {
  assert.equal(construir([h('atual')], { estufa: 2 }).disponivel, true);
  assert.equal(construir([h('atual')], { estufa: '2', variedade: 'all', ciclo: 'all', local: 'all' }).disponivel, true);
  for (const [filtros, motivo] of [
    [{ estufa: 1 }, /Estufa 2/], [{ estufa: 5 }, /Estufa 2/], [{ variedade: 'Sinzii Blueish' }, /variedade/i],
    [{ ciclo: 'ciclo-artificial' }, /ciclo/i], [{ local: 'Quadra 1' }, /Área 5/i],
  ]) indisponivel(construir([h('atual'), l('atual-l')], filtros), motivo);
});
check('filtro de cultura mantém somente matriz e volumes da cultura selecionada', () => {
  const colheitas = [h('s'), l('l'), l('pend', { vao: 24, variedade: 'Oshi Pink' })];
  for (const [nome, base] of [['statice', staticeConfirmada], ['limonium', limoniumConfirmada]]) {
    const r = construir(colheitas, { cultura: nome });
    assert.equal(r.disponivel, true);
    assert.deepEqual(r.porCultura.map((item) => item.cultura), [nome]);
    assert.equal(r.porVao.length, base.length);
    assert.ok(r.porVao.every((item) => item.cultura === nome));
    assert.equal(cultura(r, nome).pes_confirmados, denominador(base));
    assert.equal(cultura(r, nome).hastes_com_base, 100);
    assert.deepEqual(ids(r.validacoes), nome === 'limonium' ? ['pend'] : []);
  }
  assert.equal(construir(colheitas, { cultura: 'all' }).porVao.length, BASE_PES_ESTUFA2.length);
  for (const nome of ['girassol', 'crisantemo', 'folhagens', 'inexistente']) indisponivel(construir(colheitas, { cultura: nome }), /Statice e Limonium/);
});
check('referência anterior à confirmação nunca reutiliza a base retroativamente, mesmo na mesma semana', () => {
  for (const data of ['2026-12-22', '2026-12-21', '2026-12-20', '2026-01-01', '2025-12-31']) {
    indisponivel(construir([h('antiga', { data_colheita: data })], {}, data), /anteriores.*confirmação/i);
  }
  assert.equal(construir([], {}, '2026-12-23').data_base, DATA_BASE_PES_ESTUFA2);
  assert.equal(construir([], {}, '2026-12-24').disponivel, true);
});
check('datas civis inválidas não viram hastes, taxa ou validações; referência inválida deixa taxa null', () => {
  const datas = ['2026-02-30', '2026-02-29', '2026-13-01', '2026-00-01', '2026-12-00', '2026-04-31', '2026-12-32', '2026-12-23T12:00:00Z', ' 2026-12-23 ', '2026-1-05', '', null, undefined, 20261223, 'texto'];
  const r = construir(datas.flatMap((data, i) => [h(`s-${i}`, { data_colheita: data, hastes: 9999 }), l(`l-${i}`, { data_colheita: data, vao: 24, hastes: 9999 })]));
  assert.equal(cultura(r).hastes_totais, 0);
  assert.equal(cultura(r).produtividade_pe, 0);
  assert.equal(cultura(r, 'limonium').hastes_totais, 0);
  assert.deepEqual(r.validacoes, []);
  for (const data of ['texto', '2026-02-30', '2026-12-23T00:00:00Z', '']) {
    const resultado = construir([h('atual')], {}, data);
    indisponivel(resultado, /referência inválida/i);
    assert.equal(resultado.semana_referencia, '—');
    assert.equal(resultado.periodo_inicio, null);
    assert.equal(resultado.periodo_fim, null);
  }
});
check('fronteira ISO: semana 2026-53 inclui dezembro/janeiro e mês civil recorta sem trocar ano ISO', () => {
  const colheitas = [
    h('dez', { data_colheita: '2026-12-28', hastes: 10 }), h('jan', { data_colheita: '2027-01-01', hastes: 20 }),
    h('domingo', { data_colheita: '2027-01-03', hastes: 30 }), h('proxima', { data_colheita: '2027-01-04', hastes: 9999 }),
  ];
  const completo = construir(colheitas, { semana: [52, 53] }, '2027-01-03');
  assert.equal(completo.semana_referencia, '2026-53');
  assert.equal(completo.periodo_inicio, '2026-12-28');
  assert.equal(completo.periodo_fim, '2027-01-03');
  assert.equal(cultura(completo).hastes_totais, somar([10, 20, 30]));
  const janeiro = construir(colheitas, { ano: 2027, mes: 1, semana: 53 }, '2027-01-03');
  assert.equal(janeiro.disponivel, true);
  assert.equal(janeiro.semana_referencia, '2026-53');
  assert.equal(cultura(janeiro).hastes_totais, somar([20, 30]));
  indisponivel(construir(colheitas, { ano: 2026 }, '2027-01-03'), /ano/i);
  const proxima = construir(colheitas, {}, '2027-01-04');
  assert.equal(proxima.semana_referencia, '2027-01');
  assert.equal(proxima.periodo_inicio, '2027-01-04');
  assert.equal(cultura(proxima).hastes_totais, 9999);
});
check('filtro de ano civil sozinho também exclui dezembro do ano anterior na fronteira ISO', () => {
  // O ano é civil (como os demais filtros da análise), não o ano ISO do rótulo.
  const r = construir([
    h('ano-anterior', { data_colheita: '2026-12-28', hastes: 1000 }),
    h('ano-selecionado', { data_colheita: '2027-01-01', hastes: 20 }),
  ], { ano: 2027, semana: 53 }, '2027-01-03');
  assert.equal(r.disponivel, true);
  assert.equal(r.semana_referencia, '2026-53');
  assert.equal(cultura(r).hastes_totais, 20, 'filtros.ano=2027 não pode somar colheita civil de 2026');
  assert.equal(cultura(r).produtividade_pe, 20 / pesStatice);
});
check('matriz e validações não mutam originais, IDs, arrays, filtros nem metadata congelados', () => {
  const colheitas = [h('original', { estufa: '2', lado: ' a ', variedade: 'Sinzii Blueish', metadata: { origem: 'fixture' } }), l('pendente', { vao: 24, variedade: 'Oshi Pink', metadata: { anotacao: ['não alterar'] } })];
  const filtros = { ano: 2026, mes: 12, semana: [51, 52], estufa: '2' };
  const antes = JSON.stringify({ colheitas, filtros });
  const baseAntes = JSON.stringify(BASE_PES_ESTUFA2);
  congelar(colheitas); congelar(filtros);
  const r = construir(colheitas, filtros);
  assert.equal(JSON.stringify({ colheitas, filtros }), antes);
  assert.equal(JSON.stringify(BASE_PES_ESTUFA2), baseAntes);
  assert.equal(r.validacoes.length, 1);
  const { motivo_base_pe, ...original } = r.validacoes[0];
  assert.deepEqual(original, colheitas[1]);
  assert.notEqual(r.validacoes[0], colheitas[1]);
  assert.equal(r.validacoes[0].metadata, colheitas[1].metadata);
  assert.equal(typeof motivo_base_pe, 'string');
  assert.ok(r.porVao.every((item, indice) => item !== BASE_PES_ESTUFA2[indice]));
  r.porVao[0].hastes_colhidas = 9999;
  r.porVao[0].quantidade = 1;
  r.validacoes[0].id = 'alteracao-apenas-retorno';
  assert.equal(JSON.stringify({ colheitas, filtros }), antes);
  assert.equal(JSON.stringify(BASE_PES_ESTUFA2), baseAntes);
  const novamente = construir(colheitas, filtros);
  assert.equal(vao(novamente, 13).hastes_colhidas, 0);
  assert.equal(vao(novamente, 13).quantidade, 500);
  assert.equal(novamente.validacoes[0].id, 'pendente');
});
check('base exportada e linhas congeladas; entradas vazias/não arrays não inventam produção', () => {
  assert.equal(Object.isFrozen(BASE_PES_ESTUFA2), true);
  assert.ok(BASE_PES_ESTUFA2.every(Object.isFrozen));
  assert.throws(() => { BASE_PES_ESTUFA2[0].quantidade = 1; }, TypeError);
  assert.throws(() => { BASE_PES_ESTUFA2.push({}); }, TypeError);
  for (const entrada of [null, undefined, {}, 'texto']) {
    const r = construir(entrada);
    assert.equal(r.disponivel, true);
    assert.equal(cultura(r).hastes_totais, 0);
    assert.equal(cultura(r).pes_confirmados, pesStatice);
    assert.equal(cultura(r, 'limonium').pes_confirmados, pesLimonium);
    assert.deepEqual(r.validacoes, []);
  }
});

console.log(`\n${testes - falhas.length}/${testes} testes passaram. Denominadores independentes: Statice=${pesStatice}; Limonium=${pesLimonium}.`);
console.log('Somente fixtures artificiais e bundle em memória; sem acesso ao Supabase, escrita no app/banco, commit, push ou deploy.');
if (falhas.length) {
  console.error(`Falhas (${falhas.length}):\n${falhas.map(({ titulo }) => `- ${titulo}`).join('\n')}`);
  process.exitCode = 1;
}
