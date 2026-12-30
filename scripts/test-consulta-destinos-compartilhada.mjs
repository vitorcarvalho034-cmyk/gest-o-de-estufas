import assert from 'node:assert/strict';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import tls from 'node:tls';
import dgram from 'node:dgram';
import { syncBuiltinESMExports } from 'node:module';

// Execução: node scripts/test-consulta-destinos-compartilhada.mjs
// Import real do handler e do SDK instalado. O default handler apenas cria uma
// closure: nunca é chamado. Todas as chamadas usam criarHandler com mockStore.
// Sem rede, Supabase, chamadas Netlify, commit, push ou deploy. Cache abaixo é
// uma fixture independente; não pretende testar React nem a API do navegador.
// Não testar Barracão das seis Anastasias cuja classificação está pendente.
const SEGREDO = 'codigo-teste';
const CODIGO_ERRADO = 'codigo-incorreto-nao-vazar';
const URL_LOCAL = 'https://consulta.example.test/.netlify/functions/preferencias-destinos';
const CHAVE = 'melhores-v1';
const copiar = (valor) => JSON.parse(JSON.stringify(valor));
let tentativasRede = 0;
const restaurarRede = [];
function bloquear(objeto, nome) {
  const original = objeto[nome];
  objeto[nome] = () => {
    tentativasRede += 1;
    throw new Error(`Rede proibida neste teste local: ${nome}`);
  };
  restaurarRede.push(() => { objeto[nome] = original; });
}
bloquear(globalThis, 'fetch');
for (const [modulo, nomes] of [
  [http, ['request', 'get']], [https, ['request', 'get']],
  [net, ['connect', 'createConnection']], [net.Socket.prototype, ['connect']],
  [tls, ['connect']], [dgram, ['createSocket']],
]) for (const nome of nomes) bloquear(modulo, nome);
syncBuiltinESMExports();

function criarStoreMemoria(inicial = { registros: [], sequencia: 0, escritas: 0 }) {
  const registros = new Map(copiar(inicial.registros));
  const leituras = [];
  const tentativas = [];
  let sequencia = inicial.sequencia;
  let escritas = inicial.escritas;
  return {
    leituras,
    tentativas,
    async getWithMetadata(key, opts) {
      assert.equal(key, CHAVE);
      assert.deepEqual(opts, { type: 'json', consistency: 'strong' });
      leituras.push({ key, opts: copiar(opts) });
      const salvo = registros.get(key);
      return salvo ? copiar(salvo) : null;
    },
    async setJSON(key, value, opts) {
      assert.equal(key, CHAVE);
      assert.ok(opts && typeof opts === 'object');
      const salvo = registros.get(key);
      const somenteNovo = Object.hasOwn(opts, 'onlyIfNew');
      assert.deepEqual(Object.keys(opts), [somenteNovo ? 'onlyIfNew' : 'onlyIfMatch']);
      if (somenteNovo) assert.equal(opts.onlyIfNew, true);
      else assert.equal(typeof opts.onlyIfMatch, 'string');
      tentativas.push({ key, value: copiar(value), opts: copiar(opts) });
      if ((somenteNovo && salvo) || (!somenteNovo && salvo?.etag !== opts.onlyIfMatch)) {
        return { modified: false };
      }
      const etag = `etag-${++sequencia}`;
      registros.set(key, { data: copiar(value), etag });
      escritas += 1;
      return { modified: true, etag };
    },
    snapshot() {
      return { registros: copiar([...registros]), sequencia, escritas };
    },
  };
}

const resultados = [];
async function testar(titulo, fn) {
  try {
    await fn();
    resultados.push({ titulo, ok: true });
    console.log(`OK ${titulo}`);
  } catch (error) {
    resultados.push({ titulo, ok: false });
    console.error(`FALHOU ${titulo}\n${error.stack || error}`);
  }
}

function request(method = 'GET', { body, texto, codigo = SEGREDO, origin } = {}) {
  const headers = {};
  if (method === 'POST') {
    headers['Content-Type'] = 'application/json';
    if (codigo !== null) headers.Authorization = `Bearer ${codigo}`;
  }
  if (origin !== undefined) headers.Origin = origin;
  const init = { method, headers };
  if (body !== undefined || texto !== undefined) init.body = texto ?? JSON.stringify(body);
  return new Request(URL_LOCAL, init);
}

// Todas as respostas, inclusive erros, passam por estas verificações comuns.
async function chamar(handler, req, status) {
  const response = await handler(req);
  assert.ok(response instanceof Response);
  assert.match(response.headers.get('content-type') || '', /^application\/json\b/i);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const texto = await response.text();
  for (const segredo of [SEGREDO, CODIGO_ERRADO]) {
    assert.ok(!texto.includes(segredo), 'Resposta não deve revelar código em texto claro.');
    assert.ok(!JSON.stringify([...response.headers]).includes(segredo), 'Headers não devem revelar código.');
  }
  const dados = JSON.parse(texto);
  assert.ok(dados && typeof dados === 'object' && !Array.isArray(dados));
  assert.equal(response.status, status);
  return dados;
}

try {
  const { default: defaultHandler, criarHandler } = await import('../netlify/functions/preferencias-destinos.mjs');
  const { listarVariedadesConsulta, consultarMelhores, normalizarSelecoesMelhores } = await import('../src/lib/consultaDestinos.js');
  const mockStore = criarStoreMemoria();
  const editor = criarHandler({ abrirStore: () => mockStore, chaveEdicao: () => 'codigo-teste' });
  const leitor = criarHandler({ abrirStore: () => mockStore, chaveEdicao: () => 'codigo-teste' });
  const lexyMercado = { LEXY: { oferta: false, mercado: true } };
  const lexyOferta = { LEXY: { oferta: true, mercado: false } };
  let primeira;
  let atual;

  await testar('import real cria default closure sem chamar store nem rede', () => {
    assert.equal(typeof defaultHandler, 'function');
    assert.equal(typeof criarHandler, 'function');
    assert.equal(tentativasRede, 0);
    assert.notEqual(editor, leitor);
    assert.deepEqual(mockStore.snapshot(), { registros: [], sequencia: 0, escritas: 0 });
  });
  await testar('GET vazio retorna selecoes={} e etag=null sem criar registro', async () => {
    const antes = mockStore.snapshot();
    const dados = await chamar(editor, request(), 200);
    assert.deepEqual(dados.selecoes, {});
    assert.equal(dados.etag, null);
    assert.equal(dados.atualizadoEm, null);
    assert.equal(dados.edicaoDisponivel, true);
    assert.deepEqual(mockStore.snapshot(), antes);
    assert.equal(mockStore.tentativas.length, 0);
  });
  await testar('POST autorizado salva LEXY apenas Mercado usando onlyIfNew e etag incremental', async () => {
    primeira = await chamar(editor, request('POST', {
      body: { selecoes: lexyMercado, etag: null }, origin: new URL(URL_LOCAL).origin,
    }), 200);
    atual = copiar(primeira);
    assert.deepEqual(primeira.selecoes, lexyMercado);
    assert.equal(primeira.etag, 'etag-1');
    assert.equal(primeira.edicaoDisponivel, true);
    assert.ok(Number.isFinite(Date.parse(primeira.atualizadoEm)));
    assert.equal(mockStore.snapshot().escritas, 1);
    assert.deepEqual(mockStore.tentativas.at(-1).opts, { onlyIfNew: true });
  });
  await testar('outro handler leitor vê o mesmo estado compartilhado salvo', async () => {
    assert.deepEqual(await chamar(leitor, request(), 200), primeira);
  });
  await testar('GET Atualizar e alteração de rascunho não modificam o padrão salvo', async () => {
    const antes = mockStore.snapshot();
    const rascunho = copiar(primeira.selecoes);
    rascunho.LEXY.oferta = true;
    rascunho.LEXY.mercado = false;
    const recebido = await chamar(leitor, request(), 200);
    assert.deepEqual(recebido, primeira);
    recebido.selecoes.LEXY.mercado = false;
    assert.deepEqual(await chamar(editor, request(), 200), primeira);
    assert.deepEqual(mockStore.snapshot(), antes);
  });
  await testar('somente POST explícito com etag atual muda seleção e incrementa etag', async () => {
    atual = await chamar(editor, request('POST', { body: { selecoes: lexyOferta, etag: primeira.etag } }), 200);
    assert.deepEqual(atual.selecoes, lexyOferta);
    assert.equal(atual.etag, 'etag-2');
    assert.deepEqual(mockStore.tentativas.at(-1).opts, { onlyIfMatch: primeira.etag });
    assert.equal(mockStore.snapshot().escritas, 2);
    assert.deepEqual(await chamar(leitor, request(), 200), atual);
  });

  async function rejeitar(titulo, status, req, tentativasEsperadas = 0) {
    await testar(titulo, async () => {
      // Uma implementação defeituosa pode escrever antes de retornar. Cada
      // rejeição recebe cópia independente para não contaminar outros testes.
      const isolado = criarStoreMemoria(mockStore.snapshot());
      const handler = criarHandler({ abrirStore: () => isolado, chaveEdicao: () => SEGREDO });
      const antes = isolado.snapshot();
      const quantidade = isolado.tentativas.length;
      const dados = await chamar(handler, req, status);
      assert.equal(typeof dados.mensagem, 'string');
      assert.deepEqual(isolado.snapshot(), antes, 'Rejeição não pode alterar dados, etag ou escritas.');
      assert.equal(isolado.tentativas.length - quantidade, tentativasEsperadas);
    });
  }
  const bodyValido = () => ({ selecoes: lexyMercado, etag: atual.etag });
  await rejeitar('código incorreto retorna 403 sem tentativa de escrita', 403,
    request('POST', { body: bodyValido(), codigo: CODIGO_ERRADO }));
  await rejeitar('Bearer ausente retorna 403 sem tentativa de escrita', 403,
    request('POST', { body: bodyValido(), codigo: null }));
  await rejeitar('etag antigo retorna 409 por CAS sem modificar store', 409,
    request('POST', { body: { selecoes: lexyMercado, etag: primeira.etag } }), 1);
  await rejeitar('etag null após criação retorna 409 por onlyIfNew sem escrita', 409,
    request('POST', { body: { selecoes: lexyMercado, etag: null } }), 1);
  await rejeitar('origem externa retorna 403 mesmo com Bearer válido', 403,
    request('POST', { body: bodyValido(), origin: 'https://externa.example.test' }));
  await rejeitar('campo desconhecido na marcação retorna 400 sem escrita', 400,
    request('POST', { body: { selecoes: { LEXY: { oferta: false, mercado: true, desconhecido: true } }, etag: atual.etag } }));
  await rejeitar('variedade desconhecida retorna 400 sem escrita', 400,
    request('POST', { body: { selecoes: { 'VARIEDADE INEXISTENTE TESTE': { oferta: true, mercado: false } }, etag: atual.etag } }));
  await testar('POST autorizado aceita DUTCHMASTER em Oferta e preserva LEXY enviada junto em store clonado', async () => {
    const antes = mockStore.snapshot();
    const isolado = criarStoreMemoria(antes);
    const handler = criarHandler({ abrirStore: () => isolado, chaveEdicao: () => SEGREDO });
    const selecoes = { ...copiar(atual.selecoes), DUTCHMASTER: { oferta: true, mercado: false } };
    const salvo = await chamar(handler, request('POST', { body: { selecoes, etag: atual.etag } }), 200);
    assert.deepEqual(salvo.selecoes, selecoes);
    assert.deepEqual(salvo.selecoes.LEXY, atual.selecoes.LEXY);
    assert.notEqual(salvo.etag, atual.etag);
    assert.equal(isolado.snapshot().escritas, antes.escritas + 1);
    assert.deepEqual(isolado.tentativas.at(-1).opts, { onlyIfMatch: atual.etag });
    assert.deepEqual(await chamar(handler, request(), 200), salvo);
    assert.deepEqual(mockStore.snapshot(), antes, 'O teste clonado não altera o store original.');
  });
  for (const nome of ['AVILA', 'BALDR', 'BAMBINA']) {
    await testar(`${nome} do catálogo pode ser salva em ambos; outro handler lê sem alterar etag e preserva LEXY`, async () => {
      const listaCatalogo = listarVariedadesConsulta();
      assert.ok(listaCatalogo.some((row) => row.nome === nome), `${nome} deve existir no catálogo.`);
      const antes = mockStore.snapshot();
      const isolado = criarStoreMemoria(antes);
      const gravador = criarHandler({ abrirStore: () => isolado, chaveEdicao: () => SEGREDO });
      const outroLeitor = criarHandler({ abrirStore: () => isolado, chaveEdicao: () => SEGREDO });
      assert.notEqual(gravador, outroLeitor);
      const selecoes = { ...copiar(atual.selecoes), [nome]: { oferta: true, mercado: true } };
      const salvo = await chamar(gravador, request('POST', { body: { selecoes, etag: atual.etag } }), 200);
      assert.deepEqual(salvo.selecoes, selecoes);
      assert.deepEqual(salvo.selecoes.LEXY, atual.selecoes.LEXY);
      assert.notEqual(salvo.etag, atual.etag);
      assert.equal(isolado.snapshot().escritas, antes.escritas + 1);
      assert.deepEqual(isolado.tentativas.at(-1).opts, { onlyIfMatch: atual.etag });
      const depoisSalvar = isolado.snapshot();
      const tentativasDepoisSalvar = isolado.tentativas.length;
      for (const handler of [outroLeitor, gravador, outroLeitor]) {
        const recebido = await chamar(handler, request(), 200);
        assert.deepEqual(recebido, salvo);
        assert.equal(recebido.etag, salvo.etag);
        assert.deepEqual(recebido.selecoes.LEXY, atual.selecoes.LEXY);
      }
      assert.deepEqual(isolado.snapshot(), depoisSalvar, 'GET não altera dados, etag ou escritas.');
      assert.equal(isolado.tentativas.length, tentativasDepoisSalvar, 'GET não tenta escrever.');
      for (const destino of ['Oferta', 'Mercado']) {
        const apenasVariedade = { [nome]: { oferta: true, mercado: true } };
        assert.deepEqual(consultarMelhores(listaCatalogo, apenasVariedade, { destino }).map((row) => row.nome), [nome]);
        assert.deepEqual(consultarMelhores(listaCatalogo, {}, { destino }), []);
      }
      assert.deepEqual(mockStore.snapshot(), antes, 'O teste clonado não altera o store original.');
    });
  }
  await rejeitar('JSON malformado retorna 400 sem escrita', 400,
    request('POST', { texto: '{"selecoes":' }));
  await rejeitar('body null é inválido e retorna 400 sem escrita', 400,
    request('POST', { body: null }));
  await rejeitar('body array é inválido e retorna 400 sem escrita', 400,
    request('POST', { body: [] }));
  await rejeitar('etag ausente retorna 400 sem escrita', 400,
    request('POST', { body: { selecoes: lexyMercado } }));
  await rejeitar('selecoes null retorna 400 sem escrita', 400,
    request('POST', { body: { selecoes: null, etag: atual.etag } }));
  await rejeitar('marcação não booleana retorna 400 sem escrita', 400,
    request('POST', { body: { selecoes: { LEXY: { oferta: 'false', mercado: true } }, etag: atual.etag } }));
  await rejeitar('DELETE retorna 405 sem escrita', 405, request('DELETE'));

  await testar('GET com conexão falhando retorna 503, nunca falso estado vazio', async () => {
    const antes = mockStore.snapshot();
    for (const falhaAoAbrir of [false, true]) {
      const falha = () => { throw new Error(`Conexão indisponível: ${SEGREDO}`); };
      const handler = criarHandler({
        abrirStore: () => { if (falhaAoAbrir) return falha(); return { getWithMetadata: falha }; },
        chaveEdicao: () => SEGREDO,
      });
      const dados = await chamar(handler, request(), 503);
      assert.equal(typeof dados.mensagem, 'string');
      assert.equal(Object.hasOwn(dados, 'selecoes'), false);
      assert.equal(Object.hasOwn(dados, 'etag'), false);
    }
    assert.deepEqual(mockStore.snapshot(), antes);
  });
  await testar('GET com registro existente inválido retorna 503, nunca seleção vazia', async () => {
    for (const data of [null, {}, { selecoes: [] }, { selecoes: { LEXY: { oferta: 'sim', mercado: true } } }]) {
      const isolado = criarStoreMemoria({ registros: [[CHAVE, { data, etag: 'corrompido' }]], sequencia: 1, escritas: 0 });
      const antes = isolado.snapshot();
      const handler = criarHandler({ abrirStore: () => isolado, chaveEdicao: () => SEGREDO });
      const dados = await chamar(handler, request(), 503);
      assert.equal(Object.hasOwn(dados, 'selecoes'), false);
      assert.deepEqual(isolado.snapshot(), antes);
    }
  });
  await testar('POST com conexão falhando retorna 503 sem modificar preferências', async () => {
    const antes = mockStore.snapshot();
    const handler = criarHandler({
      abrirStore: () => ({ setJSON: async () => { throw new Error(`Falha de conexão: ${SEGREDO}`); } }),
      chaveEdicao: () => SEGREDO,
    });
    const dados = await chamar(handler, request('POST', { body: bodyValido() }), 503);
    assert.equal(Object.hasOwn(dados, 'selecoes'), false);
    assert.deepEqual(mockStore.snapshot(), antes);
  });

  await testar('invalidação de fake caches independentes recarrega store sem mudar padrão', async () => {
    const cacheA = new Map();
    const cacheB = new Map();
    const chaveCache = 'consulta-destinos-compartilhada';
    async function carregar(cache, handler) {
      if (!cache.has(chaveCache)) cache.set(chaveCache, copiar(await chamar(handler, request(), 200)));
      return copiar(cache.get(chaveCache));
    }
    const estadoAntes = await chamar(leitor, request(), 200);
    assert.deepEqual(await carregar(cacheA, editor), estadoAntes);
    assert.deepEqual(await carregar(cacheB, leitor), estadoAntes);
    const salvo = await chamar(editor, request('POST', {
      body: { selecoes: lexyMercado, etag: estadoAntes.etag },
    }), 200);
    assert.deepEqual(salvo.selecoes, lexyMercado);
    assert.equal(salvo.etag, `etag-${mockStore.snapshot().escritas}`);
    assert.notEqual(salvo.etag, estadoAntes.etag);
    const antesInvalidar = mockStore.snapshot();
    assert.deepEqual(await carregar(cacheA, editor), estadoAntes);
    assert.deepEqual(await carregar(cacheB, leitor), estadoAntes);
    cacheA.delete(chaveCache);
    assert.deepEqual(await carregar(cacheA, editor), salvo);
    assert.deepEqual(await carregar(cacheB, leitor), estadoAntes, 'Cache A não invalida cache B.');
    cacheB.clear();
    assert.deepEqual(await carregar(cacheB, leitor), salvo);
    assert.deepEqual(mockStore.snapshot(), antesInvalidar);
    assert.deepEqual(await chamar(leitor, request(), 200), salvo);
    atual = salvo;
  });

  const lista = listarVariedadesConsulta();
  const nomes = (rows) => rows.map((row) => row.nome);
  await testar('consultarMelhores sem seleções não lista todas as permitidas em Oferta/Mercado', () => {
    assert.ok(lista.some((row) => row.oferta));
    assert.ok(lista.some((row) => row.mercado));
    for (const destino of ['Oferta', 'Mercado']) {
      assert.deepEqual(consultarMelhores(lista, undefined, { destino }), []);
      assert.deepEqual(consultarMelhores(lista, {}, { destino }), []);
    }
  });
  await testar('Todas é o filtro padrão e mostra o catálogo sem inferir melhores', () => {
    assert.deepEqual(nomes(consultarMelhores(lista)), nomes(lista));
  });
  await testar('LEXY marcada apenas Mercado aparece em Mercado, não em Oferta', () => {
    assert.deepEqual(nomes(consultarMelhores(lista, lexyMercado, { destino: 'Mercado' })), ['LEXY']);
    assert.deepEqual(consultarMelhores(lista, lexyMercado, { destino: 'Oferta' }), []);
  });
  await testar('DUTCHMASTER marcada em ambos aparece em Oferta/Mercado apesar dos metadados, nunca sem seleção', () => {
    const variedade = lista.find((row) => row.nome === 'DUTCHMASTER');
    assert.ok(variedade);
    assert.equal(variedade.oferta, false);
    assert.equal(variedade.mercado, false);
    const marks = { DUTCHMASTER: { oferta: true, mercado: true } };
    for (const destino of ['Oferta', 'Mercado']) {
      assert.deepEqual(nomes(consultarMelhores(lista, marks, { destino })), ['DUTCHMASTER']);
      assert.deepEqual(consultarMelhores(lista, undefined, { destino }), []);
      assert.deepEqual(consultarMelhores(lista, {}, { destino }), []);
      assert.deepEqual(consultarMelhores(lista, { DUTCHMASTER: { oferta: false, mercado: false } }, { destino }), []);
    }
    assert.equal(variedade.oferta, false, 'Seleções não modificam os metadados de referência.');
    assert.equal(variedade.mercado, false, 'Seleções não modificam os metadados de referência.');
  });
  await testar('normalizarSelecoesMelhores normaliza aliases e une marcas por nome canônico', () => {
    const rows = [
      { variedade: '  lexy  ', melhor_oferta: false, melhor_mercado: true },
      { variedade: 'cal.pink', melhor_oferta: true, melhor_mercado: false },
      { variedade: 'CALIMERO PINK', melhor_oferta: false, melhor_mercado: true },
      { variedade: 'dutsmaster', melhor_oferta: true, melhor_mercado: false },
      { variedade: 'Frozzen', melhor_oferta: false, melhor_mercado: false },
      { variedade: 'Navasha', melhor_oferta: false, melhor_mercado: false },
      { variedade: '  LA    PORTA ', melhor_oferta: false, melhor_mercado: false },
    ];
    const antes = copiar(rows);
    assert.deepEqual(normalizarSelecoesMelhores(rows), {
      LEXY: { oferta: false, mercado: true },
      'CALIMERO PINK': { oferta: true, mercado: true },
      DUTCHMASTER: { oferta: true, mercado: false },
      FROZEN: { oferta: false, mercado: false },
      NAIVASHA: { oferta: false, mercado: false },
      LAPORTA: { oferta: false, mercado: false },
    });
    assert.deepEqual(rows, antes);
    assert.deepEqual(normalizarSelecoesMelhores(), {});
    assert.deepEqual(normalizarSelecoesMelhores(null), {});
  });
  await testar('código em texto claro nunca é persistido e nenhuma rede foi tentada', () => {
    assert.ok(!JSON.stringify(mockStore.snapshot()).includes(SEGREDO));
    assert.ok(!JSON.stringify(mockStore.tentativas).includes(SEGREDO));
    assert.equal(tentativasRede, 0);
  });
} finally {
  for (const restaurar of restaurarRede.reverse()) restaurar();
  syncBuiltinESMExports();
}

const falhas = resultados.filter((resultado) => !resultado.ok);
console.log(`\nResultado: ${resultados.length - falhas.length}/${resultados.length} testes passaram; ${falhas.length} falha(s).`);
console.log(`Tentativas de rede: ${tentativasRede}. Apenas mockStore e fake caches em memória.`);
console.log('Barracão das seis Anastasias pendentes não foi testado.');
if (falhas.length) {
  console.error('Falhas:');
  for (const { titulo } of falhas) console.error(`- ${titulo}`);
}
process.exitCode = falhas.length || tentativasRede ? 1 : 0;
