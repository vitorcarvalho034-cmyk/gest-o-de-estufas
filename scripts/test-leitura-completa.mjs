import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { pathToFileURL } from 'node:url';
import { normalizarColheitaParaSalvar, normalizarColheitaParaLeitura } from '../src/lib/colheitaHastes.js';
import { normalizarVariedade } from '../src/lib/coresVariedades.js';

export function storageEmMemoria(store = new Map()) {
  return {
    get length() { return store.size; },
    key: indice => [...store.keys()][indice] ?? null,
    getItem: chave => store.get(chave) ?? null,
    setItem: (chave, valor) => { store.set(chave, String(valor)); },
    removeItem: chave => { store.delete(chave); },
  };
}

// Executa o arquivo de produção; só substitui as fronteiras Vite/SDK por mocks.
// Não importa o SDK, não lê env/credenciais e não permite nenhuma chamada de rede.
export function carregarAPIEmMemoria({ storage = storageEmMemoria(), online = true, client = {}, timers = {} } = {}) {
  const arquivo = new URL('../src/api/supabaseClient.js', import.meta.url);
  let codigo = readFileSync(arquivo, 'utf8');
  codigo = codigo.replace(/^import .* from ['"](?:@supabase\/supabase-js|@\/lib\/colheitaHastes|@\/lib\/coresVariedades)['"];?\r?\n/gm, '');
  assert.doesNotMatch(codigo, /^import /m, 'Import inesperado: o loader deve fornecer mock explícito.');
  codigo = codigo.replaceAll('import.meta.env.VITE_SUPABASE_URL', 'ambienteTeste.VITE_SUPABASE_URL')
    .replaceAll('import.meta.env.VITE_SUPABASE_ANON_KEY', 'ambienteTeste.VITE_SUPABASE_ANON_KEY');
  const nomes = [...codigo.matchAll(/export (?:async )?(?:const|function) (\w+)/g)].map(match => match[1]);
  codigo = codigo.replace(/\bexport (?=(?:async )?(?:const|function) )/g, '');
  const navigator = { onLine: online };
  let clientesCriados = 0;
  const contexto = vm.createContext({
    ambienteTeste: { VITE_SUPABASE_URL: 'mock://sem-rede', VITE_SUPABASE_ANON_KEY: 'mock-sem-credenciais' },
    createClient: (url, chave) => {
      assert.equal(url, 'mock://sem-rede');
      assert.equal(chave, 'mock-sem-credenciais');
      clientesCriados++;
      return client;
    },
    normalizarColheitaParaSalvar, normalizarColheitaParaLeitura, normalizarVariedade,
    localStorage: storage, navigator, console,
    setTimeout: timers.setTimeout ?? setTimeout,
    clearTimeout: timers.clearTimeout ?? clearTimeout,
    fetch: () => { throw new Error('Rede proibida neste teste.'); },
  });
  const api = new vm.Script(`${codigo}\n;({ ${nomes.join(', ')} });`, { filename: arquivo.pathname }).runInContext(contexto);
  assert.equal(clientesCriados, 1);
  return { api, navigator, contexto };
}

export async function testarLeituraCompleta() {
  const store = new Map();
  const { api, navigator } = carregarAPIEmMemoria({ storage: storageEmMemoria(store) });
  const { supabase, plantiosAPI, colheitasAPI, descartesAPI, obterStatusLeitura } = api;
  const rows = Array.from({ length: 1201 }, (_, i) => ({ id: String(i), data_plantio: '2026-01-01', data_colheita: '2026-01-01', cestos: 1, destino: 'Barracão' }));
  let calls = 0;
  let failAt = -1;
  supabase.from = () => {
    const query = {
      select: () => query, gte: () => query, lte: () => query, order: () => query,
      range: async (a, b) => {
        calls++;
        return calls === failAt ? { data: null, error: new Error('Falha simulada') } : { data: rows.slice(a, b + 1), error: null };
      },
    };
    return query;
  };
  const complete = await plantiosAPI.listAll();
  assert.equal(complete.length, 1201);
  assert.equal(calls, 3);
  assert.equal(JSON.parse(store.get('cache_plantios_completo_todos')).data.length, 1201);
  console.log('OK paginação em três páginas, sem corte de 1000 registros');

  navigator.onLine = false;
  assert.equal((await plantiosAPI.listAll()).length, 1201);
  assert.equal(obterStatusLeitura('cache_plantios_completo_todos').origem, 'cache');
  console.log('OK base completa disponível offline');

  await assert.rejects(() => descartesAPI.listByAno(2026), /Sem base completa/);
  console.log('OK offline sem cache não se transforma em relatório zerado');

  navigator.onLine = true;
  calls = 0;
  failAt = 2;
  await assert.rejects(() => colheitasAPI.listByAno(2026), /Falha simulada/);
  assert.equal(store.has('cache_colheitas_completo_2026'), false);
  console.log('OK falha parcial não salva cache incompleto');

  failAt = -1;
  calls = 0;
  const harvested = await colheitasAPI.listByAno(2026);
  assert.equal(harvested.length, 1201);
  assert.equal(harvested[0].hastes, 50);
  console.log('OK dados legados convertidos em hastes na leitura anual');

  calls = 0;
  failAt = 1;
  assert.equal((await colheitasAPI.listByAno(2026)).length, 1201);
  assert.equal(obterStatusLeitura('cache_colheitas_completo_2026').motivo, 'falha_conexao');
  console.log('OK fallback sinaliza cache de última leitura completa');
  console.log('6 testes de leitura passaram. Implementação real em VM; SDK simulado, sem rede ou credenciais.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await testarLeituraCompleta();
