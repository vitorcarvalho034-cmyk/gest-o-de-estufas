import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';
import { test } from 'node:test';
import { transform } from 'esbuild';
import moment from 'moment';

// Nunca importa supabaseClient nem lê ambiente/credenciais. Até o método from
// abaixo pertence a um objeto inteiramente sintético e não contém transporte.
const raiz = new URL('../', import.meta.url);
const fontePagina = await fs.readFile(new URL('src/pages/GerenciarCiclos.jsx', raiz), 'utf8');
const fonteAPI = await fs.readFile(new URL('src/api/supabaseClient.js', raiz), 'utf8');
const fonteISO = await fs.readFile(new URL('src/lib/calendarioISO.js', raiz), 'utf8');
const fonteHastes = await fs.readFile(new URL('src/lib/colheitaHastes.js', raiz), 'utf8');
const compilada = await transform(fontePagina.replace('  return (\n    <div', '  globalThis.handlers = { loadCiclos, handleLimparCiclo, handleLimparTudo, executarLimpeza };\n  return (\n    <div') + '\nglobalThis.helpers = { agruparCiclos, lerTabelaCompletaServidor, selecionarRecorte, conferirLimpeza };\n', { loader: 'jsx', format: 'cjs', jsx: 'automatic' });

async function moduloPuro(fonte, dependencias) {
  const codigo = await transform(fonte, { loader: 'js', format: 'cjs' });
  const contexto = vm.createContext({ exports: {}, module: { exports: {} }, require(nome) {
    if (!(nome in dependencias)) throw new Error(`Importação proibida no teste: ${nome}`);
    return dependencias[nome];
  } });
  vm.runInContext(codigo.code, contexto);
  return contexto.module.exports;
}
const iso = await moduloPuro(fonteISO, { moment });
const hastes = await moduloPuro(fonteHastes, { './coresVariedades.js': {
  normalizarVariedade: valor => valor,
  isVariedadeFixa: nome => /Sinzii|Macarron/.test(nome),
  isVariedadeGirassol: nome => /Girassol/.test(nome),
} });
const corpoListar = fonteAPI.slice(fonteAPI.indexOf('async function listarCompleto('), fonteAPI.indexOf('export const canteirosAPI'));
const tabelas = ['plantios', 'colheitas', 'descartes', 'previsao_colheita', 'canteiros'];
const clone = dados => structuredClone(dados);
const selecao = { open: true, tipo: 'ciclo', semana: 1, ano: 2025, chave: '2025-01' };
function dadosAnos() {
  const dados = {};
  for (const [tabela, campo] of Object.entries({ plantios: 'data_plantio', colheitas: 'data_colheita', descartes: 'data_descarte' })) {
    dados[tabela] = [{ id: `${tabela}-2025`, [campo]: '2024-12-30', semana: 53, quantidade: 100, cestos: 2, hastes: 100 }, { id: `${tabela}-2026`, [campo]: '2025-12-29', semana: 1, quantidade: 200, pressas: 50 }];
  }
  dados.previsao_colheita = [{ id: 'pv1', ano: 2025, semana: 1 }, { id: 'pv2', ano: 2026, semana: 1 }];
  dados.canteiros = [{ id: 'cant1', variedades: [{ nome: 'Girassol', quantidade: 100 }], total_mudas: 100 }];
  return dados;
}

function ambiente(entrada = {}, opcoes = {}) {
  const dados = Object.fromEntries(tabelas.map(tabela => [tabela, clone(entrada[tabela] || [])]));
  const cache = new Map();
  const status = new Map();
  const leituras = [];
  const writes = [];
  const avisos = [];
  const estados = [];
  const refs = new Map();
  let indice = 0;
  let numeroWrite = 0;
  const navigator = { onLine: opcoes.online !== false };
  const servidor = { from(tabela) {
    let exact = false;
    const query = {
      select(_colunas, parametros) { exact = parametros?.count === 'exact'; return query; },
      order() { return query; },
      range(inicio, fim) {
        leituras.push({ tabela, inicio, fim, exact, writes: writes.length });
        const falha = opcoes.falhaLeitura?.({ tabela, inicio, exact, writes, leituras });
        if (falha) return Promise.resolve({ data: null, count: null, error: new Error('Falha de pré-leitura simulada') });
        const registros = clone(dados[tabela]).sort((a, b) => String(a.id).localeCompare(String(b.id))).slice(inicio, fim + 1);
        const resposta = { data: registros, count: dados[tabela].length, error: null };
        return Promise.resolve(opcoes.resposta ? opcoes.resposta(resposta, { tabela, inicio, exact, writes }) : resposta);
      },
    };
    return query;
  } };
  const apiContexto = vm.createContext({ supabase: servidor, navigator, setTimeout, clearTimeout,
    comTimeout: fn => fn(),
    cacheRead: chave => cache.has(chave) ? { data: clone(cache.get(chave)), stale: true } : null,
    cacheSet: (chave, data) => cache.set(chave, clone(data)),
    registrarCache(chave, salvo, motivo) { status.set(chave, { origem: 'cache', motivo, stale: true }); return salvo.data; },
    registrarIndisponivel: (chave, motivo) => status.set(chave, { origem: 'indisponivel', motivo }),
    statusLeituras: status,
    normalizarColheitaParaLeitura: hastes.normalizarColheitaParaLeitura,
  });
  vm.runInContext(corpoListar, apiContexto);
  const apis = {};
  for (const tabela of tabelas) {
    const nome = { plantios: 'plantiosAPI', colheitas: 'colheitasAPI', descartes: 'descartesAPI', previsao_colheita: 'previsaoColheitaAPI', canteiros: 'canteirosAPI' }[tabela];
    apis[nome] = {
      list() { throw new Error('list limitado/fallback proibido'); },
      async delete(id) {
        writes.push({ tabela, tipo: 'delete', id }); numeroWrite += 1;
        if (opcoes.falhaWrite === numeroWrite) throw new Error('Delete simulado falhou');
        if (!opcoes.ignorarWrite) dados[tabela] = dados[tabela].filter(registro => registro.id !== id);
        return true;
      },
      async update(id, payload) {
        writes.push({ tabela, tipo: 'update', id, payload: clone(payload) }); numeroWrite += 1;
        if (opcoes.falhaWrite === numeroWrite) throw new Error('Update simulado falhou');
        const registro = dados[tabela].find(item => item.id === id);
        if (!opcoes.ignorarWrite) Object.assign(registro, clone(payload));
        return clone(registro);
      },
    };
    if (['plantios', 'colheitas', 'descartes'].includes(tabela)) {
      // Executa o corpo listAll vigente no projeto, mas seu cliente/cache são
      // os objetos da VM acima; createClient/import.meta nunca são avaliados.
      const bloco = fonteAPI.slice(fonteAPI.indexOf(`export const ${nome} =`));
      const linha = bloco.split('\n').find(item => item.trim().startsWith('listAll:'));
      assert.ok(linha, `${nome}.listAll precisa existir`);
      const expressao = linha.trim().replace(/^listAll:\s*/, '').replace(/,$/, '');
      apis[nome].listAll = vm.runInContext(`(${expressao})`, apiContexto);
    }
  }
  const api = { ...apis, supabase: servidor, obterStatusLeitura: chave => status.get(chave) || null };
  const elementos = (type, props) => ({ type, props: props || {} });
  const react = {
    useState(inicial) {
      const slot = indice++;
      if (!(slot in estados)) estados[slot] = inicial;
      return [estados[slot], valor => { estados[slot] = typeof valor === 'function' ? valor(estados[slot]) : valor; }];
    },
    useRef(inicial) { const slot = indice++; if (!refs.has(slot)) refs.set(slot, { current: inicial }); return refs.get(slot); },
    useEffect() {},
  };
  const dependenciaUI = new Proxy({}, { get: (_obj, propriedade) => String(propriedade) });
  const modulos = { react, 'react/jsx-runtime': { jsx: elementos, jsxs: elementos, Fragment: 'Fragment' }, moment,
    '@/api/supabaseClient': api, '@/lib/calendarioISO': iso, '@/lib/colheitaHastes': hastes,
    sonner: { toast: Object.fromEntries(['error', 'success', 'info'].map(tipo => [tipo, texto => avisos.push({ tipo, texto })])) },
    'lucide-react': dependenciaUI,
    '@/components/ui/card': dependenciaUI, '@/components/ui/button': dependenciaUI, '@/components/ui/alert-dialog': dependenciaUI,
  };
  const contexto = vm.createContext({ module: { exports: {} }, exports: {}, navigator, setTimeout, clearTimeout,
    require(nome) { if (!(nome in modulos)) throw new Error(`Importação proibida: ${nome}`); return modulos[nome]; },
  });
  vm.runInContext(compilada.code, contexto);
  function render() { indice = 0; return contexto.module.exports.default(); }
  render();
  async function limpar(alvo = selecao) {
    if (alvo.tipo === 'tudo') contexto.handlers.handleLimparTudo();
    else contexto.handlers.handleLimparCiclo(alvo);
    render();
    await contexto.handlers.executarLimpeza();
    return render();
  }
  return { dados, writes, leituras, avisos, estados, navigator, cache, status, api, helpers: contexto.helpers, contexto, render, limpar };
}

function textos(elemento) {
  if (elemento == null || typeof elemento === 'boolean') return '';
  if (Array.isArray(elemento)) return elemento.map(textos).join(' ');
  if (typeof elemento === 'object') return textos(elemento.props?.children);
  return String(elemento);
}
function semSucesso(a) { assert.equal(a.avisos.filter(item => item.tipo === 'success').length, 0); }

test('visualização separa ano ISO da semana, ignora semana armazenada e soma só hastes', async () => {
  const a = ambiente(dadosAnos());
  await a.contexto.handlers.loadCiclos();
  const arvore = a.render();
  const ciclos = a.estados[0];
  assert.equal(ciclos.length, 2);
  assert.equal(ciclos.find(c => c.ano === 2025).totalColheitas, 100);
  assert.equal(ciclos.find(c => c.ano === 2025).totalPlantios, 100);
  assert.match(textos(arvore), /Ano ISO\s+2025/);
  assert.match(textos(arvore), /Colheitas \(hastes\)/);
  a.contexto.handlers.handleLimparCiclo(ciclos.find(c => c.ano === 2025));
  assert.match(textos(a.render()), /Ano ISO\s+2025/);
  assert.equal(a.estados.at(-1).chave, '2025-01');
});

test('offline: zero operações destrutivas e nenhuma leitura direta', async () => {
  const a = ambiente(dadosAnos(), { online: false });
  await a.limpar({ tipo: 'tudo' });
  assert.equal(a.writes.length, 0);
  assert.equal(a.leituras.length, 0);
  semSucesso(a);
  assert.ok(a.avisos.some(item => /bloqueada.*nenhuma exclusão/i.test(item.texto)));
  assert.equal(a.estados[2], false);
});

test('limpeza exata preserva a mesma semana de outro ano nas três tabelas, previsões e canteiros', async () => {
  const originais = dadosAnos();
  const a = ambiente(originais);
  await a.limpar();
  for (const tabela of ['plantios', 'colheitas', 'descartes']) {
    assert.deepEqual(a.dados[tabela], [originais[tabela][1]]);
  }
  assert.deepEqual(a.dados.previsao_colheita, originais.previsao_colheita);
  assert.deepEqual(a.dados.canteiros, originais.canteiros);
  assert.equal(a.writes.length, 3);
  assert.ok(a.avisos.some(item => item.tipo === 'success' && /ano ISO 2025/.test(item.texto)));
  assert.equal(new Set(a.leituras.filter(item => item.exact && item.writes === 0).map(item => item.tabela)).size, 5);
});

test('501 registros: listAll visualiza sem corte e limpeza pagina/exclui os 501', async () => {
  const entrada = { plantios: Array.from({ length: 501 }, (_, i) => ({ id: `p${String(i).padStart(4, '0')}`, data_plantio: '2024-12-30', quantidade: 1 })) };
  const a = ambiente(entrada);
  await a.contexto.handlers.loadCiclos();
  assert.equal(a.estados[0][0].plantios, 501);
  assert.equal(a.estados[0][0].totalPlantios, 501);
  assert.deepEqual(a.leituras.filter(l => l.tabela === 'plantios' && !l.exact).map(l => l.inicio), [0, 500]);
  await a.limpar();
  assert.equal(a.writes.length, 501);
  assert.equal(a.dados.plantios.length, 0);
  assert.deepEqual(a.leituras.filter(l => l.tabela === 'plantios' && l.exact && l.writes === 0).map(l => l.inicio), [0, 500]);
  assert.equal(a.avisos.filter(item => item.tipo === 'success').length, 1);
});

for (const tabela of tabelas) {
  test(`falha na pré-leitura ${tabela}: zero writes, mesmo com cache disponível`, async () => {
    const a = ambiente(dadosAnos(), { falhaLeitura: leitura => leitura.exact && leitura.tabela === tabela });
    for (const nome of tabelas) a.cache.set(`cache_${nome}_completo_todos`, clone(a.dados[nome]));
    await a.limpar({ tipo: 'tudo' });
    assert.equal(a.writes.length, 0);
    semSucesso(a);
    assert.ok(a.avisos.some(item => /nenhuma exclusão ou atualização/.test(item.texto)));
  });
}

test('completude não confirmada (contagem ausente, página truncada, IDs duplicados): zero writes', async () => {
  for (const tipo of ['count', 'truncada', 'duplicada']) {
    const entrada = dadosAnos();
    const a = ambiente(entrada, { resposta(resposta, leitura) {
      if (!leitura.exact || leitura.tabela !== 'plantios') return resposta;
      if (tipo === 'count') resposta.count = null;
      if (tipo === 'truncada') resposta.data.pop();
      if (tipo === 'duplicada') resposta.data[1].id = resposta.data[0].id;
      return resposta;
    } });
    await a.limpar();
    assert.equal(a.writes.length, 0, tipo);
    semSucesso(a);
  }
});

test('falha na segunda página bloqueia antes do primeiro write', async () => {
  const a = ambiente({ plantios: Array.from({ length: 501 }, (_, i) => ({ id: `p${i}`, data_plantio: '2024-12-30' })) }, { falhaLeitura: leitura => leitura.exact && leitura.inicio === 500 });
  await a.limpar();
  assert.equal(a.writes.length, 0);
  semSucesso(a);
});

test('data ausente/inválida bloqueia limpeza de ciclo sem usar número da semana', async () => {
  for (const data of [undefined, '2025-02-30']) {
    const entrada = dadosAnos();
    entrada.colheitas.push({ id: 'sem-data', semana: 1, data_colheita: data });
    const a = ambiente(entrada);
    await a.limpar();
    assert.equal(a.writes.length, 0);
    semSucesso(a);
    assert.ok(a.avisos.some(item => /data inválida/.test(item.texto)));
  }
});

test('falha intermediária é parcial, sem sucesso e libera saving/ref para nova tentativa', async () => {
  const a = ambiente(dadosAnos(), { falhaWrite: 2 });
  await a.limpar();
  assert.equal(a.writes.length, 2);
  semSucesso(a);
  assert.ok(a.avisos.some(item => /parcial.*1 operação/.test(item.texto)));
  assert.equal(a.estados[2], false);
  await a.limpar();
  assert.equal(a.dados.colheitas.length, 1);
  assert.equal(a.dados.descartes.length, 1);
});

test('verificação final detecta delete ineficaz e falha de releitura, sem anunciar sucesso', async () => {
  for (const opcoes of [{ ignorarWrite: true }, { falhaLeitura: leitura => leitura.exact && leitura.writes.length > 0 }]) {
    const a = ambiente(dadosAnos(), opcoes);
    await a.limpar();
    assert.equal(a.writes.length, 3);
    semSucesso(a);
    assert.ok(a.avisos.some(item => /parcial ou resultado não confirmado/.test(item.texto)));
  }
});

test('limpar tudo pagina previsões e canteiros, verifica zero e não toca outras tabelas', async () => {
  const a = ambiente({
    previsao_colheita: Array.from({ length: 501 }, (_, i) => ({ id: `pv${i}` })),
    canteiros: Array.from({ length: 501 }, (_, i) => ({ id: `c${i}`, variedades: [{ nome: 'Girassol' }], total_mudas: 1 })),
  });
  await a.limpar({ tipo: 'tudo' });
  assert.equal(a.writes.length, 1002);
  assert.equal(a.dados.previsao_colheita.length, 0);
  assert.ok(a.dados.canteiros.every(c => c.variedades.length === 0 && c.total_mudas === 0));
  for (const tabela of ['previsao_colheita', 'canteiros']) {
    assert.deepEqual(a.leituras.filter(l => l.tabela === tabela && l.exact && l.writes === 0).map(l => l.inicio), [0, 500]);
  }
  assert.equal(a.avisos.filter(item => item.tipo === 'success').length, 1);
});

test('conjunto vazio informa nenhuma operação, sem Todos limpos', async () => {
  const a = ambiente();
  await a.limpar({ tipo: 'tudo' });
  assert.equal(a.writes.length, 0);
  semSucesso(a);
  assert.ok(a.avisos.some(item => item.tipo === 'info' && /Nenhuma operação/.test(item.texto)));
});

test('reentrância não duplica writes', async () => {
  const a = ambiente(dadosAnos());
  a.contexto.handlers.handleLimparCiclo(selecao);
  a.render();
  await Promise.all([a.contexto.handlers.executarLimpeza(), a.contexto.handlers.executarLimpeza()]);
  assert.equal(a.writes.length, 3);
  assert.equal(a.avisos.filter(item => item.tipo === 'success').length, 1);
});

test('cache fica indicado, erro não vira vazio e retry recupera a visualização', async () => {
  const a = ambiente(dadosAnos());
  await a.contexto.handlers.loadCiclos();
  a.navigator.onLine = false;
  await a.contexto.handlers.loadCiclos();
  assert.match(textos(a.render()), /base salva em cache/);
  a.cache.clear();
  await a.contexto.handlers.loadCiclos();
  const texto = textos(a.render());
  assert.match(texto, /Erro ao carregar ciclos/);
  assert.match(texto, /Tentar novamente/);
  assert.doesNotMatch(texto, /Nenhum ciclo encontrado/);
  a.navigator.onLine = true;
  await a.contexto.handlers.loadCiclos();
  assert.doesNotMatch(textos(a.render()), /Erro ao carregar ciclos/);
});

test('alteração fora do recorte na conferência final impede sucesso total', async () => {
  let alterou = false;
  const a = ambiente(dadosAnos(), { resposta(resposta, leitura) {
    if (leitura.exact && leitura.tabela === 'plantios' && leitura.writes.length > 0 && !alterou) {
      resposta.data[0].quantidade = 999;
      alterou = true;
    }
    return resposta;
  } });
  await a.limpar();
  semSucesso(a);
  assert.ok(a.avisos.some(item => /fora do ciclo mudaram/.test(item.texto)));
});

test('perda de conexão após pré-leitura completa bloqueia antes do primeiro write', async () => {
  let a;
  a = ambiente(dadosAnos(), { resposta(resposta, leitura) {
    if (leitura.exact && leitura.tabela === 'canteiros') a.navigator.onLine = false;
    return resposta;
  } });
  await a.limpar();
  assert.equal(a.writes.length, 0);
  semSucesso(a);
});

test('contagem muda entre páginas: zero writes', async () => {
  const a = ambiente({ plantios: Array.from({ length: 501 }, (_, i) => ({ id: `p${i}`, data_plantio: '2024-12-30' })) }, { resposta(resposta, leitura) {
    if (leitura.exact && leitura.inicio === 500) resposta.count += 1;
    return resposta;
  } });
  await a.limpar();
  assert.equal(a.writes.length, 0);
  semSucesso(a);
});

test('delete sem confirmação true não é sucesso total', async () => {
  const a = ambiente(dadosAnos());
  a.api.plantiosAPI.delete = async id => { a.writes.push({ tabela: 'plantios', tipo: 'delete', id }); return undefined; };
  await a.limpar();
  assert.equal(a.writes.length, 1);
  semSucesso(a);
  assert.ok(a.avisos.some(item => /Exclusão não confirmada/.test(item.texto)));
});

test('canteiro com total nulo não é considerado zerado; update sem confirmação não anuncia sucesso', async () => {
  const a = ambiente({ canteiros: [{ id: 'c1', variedades: [], total_mudas: null }] });
  await a.limpar({ tipo: 'tudo' });
  assert.equal(a.writes.length, 1);
  assert.equal(a.dados.canteiros[0].total_mudas, 0);
  assert.equal(a.avisos.filter(item => item.tipo === 'success').length, 1);
  const b = ambiente(dadosAnos());
  b.api.canteirosAPI.update = async id => { b.writes.push({ tabela: 'canteiros', tipo: 'update', id }); return { id, variedades: [], total_mudas: null }; };
  await b.limpar({ tipo: 'tudo' });
  semSucesso(b);
  assert.ok(b.avisos.some(item => /Atualização de canteiro não confirmada/.test(item.texto)));
});
