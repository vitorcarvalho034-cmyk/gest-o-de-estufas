import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import { transform } from 'esbuild';
import moment from 'moment';
import * as calendarioISO from '../src/lib/calendarioISO.js';
import * as cores from '../src/lib/coresVariedades.js';

// O JSX real é executado com hooks e integrações substituídos. Não se importa o
// cliente Supabase, não se leem variáveis de ambiente e não se abre conexão.
const fonte = await readFile(new URL('../src/pages/Pautas.jsx', import.meta.url), 'utf8');
const { code } = await transform(fonte, {
  loader: 'jsx', format: 'cjs', jsxFactory: 'h', jsxFragment: 'Fragment',
});
const requireLocal = createRequire(import.meta.url);
const agoraOriginal = moment.now;
moment.now = () => Date.parse('2027-01-01T12:00:00Z');
let total = 0;
async function check(nome, fn) {
  await fn();
  total += 1;
  console.log(`OK ${nome}`);
}
function deferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}
function previsoes(semana = 52, ano = 2026) {
  return [
    { semana, ano, variedade: 'Anastasia Cipria', hastes_previstas: 200 },
    { semana, ano, variedade: 'Anastasia Magnum', pressas_previstas: 100 },
    { semana, ano, variedade: 'Vespa White', hastes_previstas: 900 },
    { semana, ano, variedade: 'Macarron White', hastes_previstas: 600 },
    { semana, ano, variedade: 'Girassol', hastes_previstas: 75 },
    { semana: 40, ano, variedade: 'Vespa White', hastes_previstas: 99999 },
  ];
}
function harness(opcoes = {}) {
  const hooks = [];
  let cursor = 0, dirty = true, tree, mounted = true;
  const effects = [];
  const chamadas = { pautas: [], anos: [], previsoes: [], salvos: [], status: [] };
  const mensagens = [];
  const storage = new Map(Object.entries(opcoes.storage || {}));
  const api = {
    pautaSemanaAPI: {
      getBySemana: async (sem, ano) => {
        chamadas.pautas.push([sem, ano]);
        return opcoes.pauta ? opcoes.pauta(sem, ano) : null;
      },
      upsert: async (sem, ano, payload) => {
        chamadas.salvos.push({ sem, ano, payload });
        return opcoes.salvar ? opcoes.salvar(sem, ano, payload) : { ...payload, semana: sem, ano };
      },
    },
    previsaoColheitaAPI: {
      list: async (limite) => {
        chamadas.previsoes.push(limite);
        return opcoes.previsao ? opcoes.previsao() : previsoes();
      },
    },
    colheitasAPI: {
      listByAno: async (ano) => {
        chamadas.anos.push(ano);
        return opcoes.colheitas ? opcoes.colheitas(ano) : [];
      },
    },
    obterStatusLeitura: (chave) => {
      chamadas.status.push(chave);
      return opcoes.status ? opcoes.status(chave) : { origem: 'servidor' };
    },
  };
  const react = {
    useState(inicial) {
      const index = cursor++;
      if (!(index in hooks)) hooks[index] = typeof inicial === 'function' ? inicial() : inicial;
      return [hooks[index], valor => {
        if (!mounted) throw new Error('setState após desmontagem');
        hooks[index] = typeof valor === 'function' ? valor(hooks[index]) : valor;
        dirty = true;
      }];
    },
    useRef(inicial) {
      const index = cursor++;
      if (!(index in hooks)) hooks[index] = { current: inicial };
      return hooks[index];
    },
    useEffect(fn, deps) {
      const index = cursor++;
      const anterior = hooks[index];
      if (!anterior || deps.some((d, i) => !Object.is(d, anterior.deps[i]))) {
        effects.push(() => {
          anterior?.cleanup?.();
          hooks[index] = { deps, cleanup: fn() };
        });
      }
    },
  };
  const exports = {};
  const context = {
    exports, module: { exports }, console,
    h: (type, props, ...children) => ({ type, props: { ...(props || {}), children } }),
    Fragment: 'Fragment',
    localStorage: {
      getItem: chave => storage.get(chave) ?? null,
      setItem: () => { throw new Error('Pautas não deve escrever em storage durante este teste'); },
      removeItem: () => { throw new Error('Pautas não deve apagar storage'); },
    },
    require(id) {
      if (id === 'react') return react;
      if (id === 'moment') return requireLocal('moment');
      if (id === 'moment/locale/pt-br') return {};
      if (id === '@/api/supabaseClient') return api;
      if (id === '@/lib/calendarioISO') return calendarioISO;
      if (id === '@/lib/coresVariedades') return cores;
      if (id === 'sonner') return { toast: {
        success: texto => mensagens.push({ tipo: 'sucesso', texto }),
        error: texto => mensagens.push({ tipo: 'erro', texto }),
      } };
      if (id === 'lucide-react' || id.startsWith('@/components/ui/')) {
        return new Proxy({}, { get: (_target, nome) => nome });
      }
      throw new Error(`Importação não simulada: ${id}`);
    },
    fetch: () => { throw new Error('Rede proibida'); },
  };
  vm.runInNewContext(code, context, { filename: 'Pautas.simulado.cjs' });
  function render() {
    if (!mounted) throw new Error('Componente desmontado');
    cursor = 0; dirty = false;
    tree = context.module.exports.default();
    while (effects.length) effects.shift()();
    return tree;
  }
  function nodes(node = tree) {
    if (Array.isArray(node)) return node.flatMap(nodes);
    if (!node || typeof node !== 'object') return [];
    return [node, ...nodes(node.props?.children)];
  }
  function text(node = tree) {
    if (Array.isArray(node)) return node.map(text).join('');
    if (node == null || typeof node === 'boolean') return '';
    if (typeof node !== 'object') return String(node);
    return text(node.props?.children);
  }
  function button(label) {
    const encontrado = nodes().find(node => node.type === 'Button' &&
      (node.props['aria-label'] === label || text(node).trim() === label));
    assert.ok(encontrado, `Botão não encontrado: ${label}; tela: ${text()}`);
    return encontrado.props;
  }
  function destino(label) {
    const encontrado = nodes().find(node => typeof node.type === 'function' && node.props.label === label);
    assert.ok(encontrado, `Destino não encontrado: ${label}`);
    return encontrado.props;
  }
  function valorSob(label) {
    const encontrado = nodes().find(node => node.type === 'div' && node.props.children.some?.(
      child => child?.type === 'p' && text(child) === label));
    assert.ok(encontrado, `Valor não encontrado: ${label}`);
    const valor = encontrado.props.children.find(child => child?.type === 'div');
    return text(valor);
  }
  async function flush() {
    for (let i = 0; i < 6; i += 1) {
      await new Promise(resolve => setImmediate(resolve));
      if (dirty) render();
    }
  }
  function unmount() {
    for (const hook of hooks) hook?.cleanup?.();
    mounted = false;
  }
  render();
  return { render, flush, nodes, text, button, destino, valorSob, chamadas, mensagens, storage, unmount };
}

try {
  await check('padrão usa ano ISO em 01/01 e intervalo comercial permanece segunda a sábado', async () => {
    const h = harness(); await h.flush();
    assert.match(h.text(), /Semana 52.*2026/);
    assert.match(h.text(), /21\/12 a 26\/12/);
    assert.deepEqual(h.chamadas.pautas, [[52, 2026]]);
    assert.deepEqual(h.chamadas.anos, [2026]);
    h.unmount();
  });
  await check('somente ausência real null habilita pauta nova e permite salvar valores vazios', async () => {
    const h = harness(); await h.flush();
    assert.equal(h.button('Salvar Pauta').disabled, false);
    await h.button('Salvar Pauta').onClick(); await h.flush();
    assert.equal(h.chamadas.salvos.length, 1);
    assert.equal(h.chamadas.salvos[0].sem, 52);
    assert.equal(h.chamadas.salvos[0].ano, 2026);
    assert.equal(h.chamadas.salvos[0].payload.env_oferta, 0);
    assert.equal(h.button('Salvo').disabled, true);
    h.unmount();
  });
  await check('zero remoto de mercado não usa fallback local nem altera fórmulas aprovadas', async () => {
    const h = harness({ storage: { mercado_cestos_2026_52: '7' },
      pauta: (sem, ano) => ({ semana: sem, ano, cestos_mercado: 0, env_oferta: 11 }) });
    await h.flush();
    assert.equal(h.destino('Mercado').previsto, 0);
    assert.equal(h.destino('Oferta').previsto, 10);
    assert.equal(h.destino('Oferta').enviado, '11');
    const comparativo = h.nodes().find(n => n.props?.prevHastes != null);
    assert.equal(comparativo.props.prevHastes, 1200);
    assert.equal(h.valorSob('Previsto (cestos)'), '12'); // (1200 - 600 - 0) / 50.
    assert.equal(h.storage.get('mercado_cestos_2026_52'), '7');
    h.unmount();
  });
  await check('mercado ausente ou null mantém fallback local e cálculo comercial', async () => {
    for (const cestos_mercado of [undefined, null]) {
      const h = harness({ storage: { mercado_cestos_2026_52: '7' },
        pauta: (sem, ano) => ({ semana: sem, ano, cestos_mercado }) });
      await h.flush();
      assert.equal(h.destino('Mercado').previsto, 7);
      assert.equal(h.destino('Oferta').previsto, 10);
      assert.equal(h.valorSob('Previsto (cestos)'), '3'); // (1200 - 600 - 420) / 50.
      h.unmount();
    }
  });
  await check('falha getBySemana é erro visível, sem formulário e com retry', async () => {
    let falhar = true;
    const h = harness({ pauta: () => {
      if (falhar) throw new Error('Leitura remota simulada falhou');
      return null;
    } });
    await h.flush();
    assert.match(h.text(), /leitura não confirmada/);
    assert.match(h.text(), /Leitura remota simulada falhou/);
    assert.equal(h.nodes().some(n => n.props.label === 'Oferta'), false);
    assert.equal(h.chamadas.salvos.length, 0);
    falhar = false; h.button('Tentar novamente').onClick(); await h.flush();
    assert.equal(h.button('Salvar Pauta').disabled, false);
    h.unmount();
  });
  await check('resposta undefined ou chave de pauta divergente não equivale a ausência', async () => {
    for (const resposta of [undefined, {}, [], { semana: 1, ano: 2027 }]) {
      const h = harness({ pauta: () => resposta }); await h.flush();
      assert.match(h.text(), /Resposta de pauta inválida/);
      assert.equal(h.chamadas.salvos.length, 0);
      h.unmount();
    }
  });
  await check('navegar invalida imediatamente handler antigo antes do próximo effect', async () => {
    const h = harness(); await h.flush();
    h.destino('Oferta').onEnvChange('123'); await h.flush();
    const salvarAntigo = h.button('Salvar Pauta').onClick;
    h.button('Próxima semana').onClick();
    await salvarAntigo();
    assert.equal(h.chamadas.salvos.length, 0);
    assert.match(h.mensagens.at(-1).texto, /Leitura não confirmada/);
    await h.flush(); h.unmount();
  });
  await check('falha ao navegar não permite salvar formulário da semana anterior', async () => {
    const h = harness({ pauta: sem => {
      if (sem === 53) throw new Error('Semana seguinte indisponível');
      return null;
    } });
    await h.flush();
    h.destino('Oferta').onEnvChange('123'); await h.flush();
    const salvarAntigo = h.button('Salvar Pauta').onClick;
    h.button('Próxima semana').onClick(); await h.flush();
    assert.match(h.text(), /Semana seguinte indisponível/);
    await salvarAntigo();
    assert.equal(h.chamadas.salvos.length, 0);
    h.unmount();
  });
  await check('retry após erro inicia campos da chave atual, sem transportar dados manuais', async () => {
    let falhar = true;
    const h = harness({ pauta: sem => {
      if (sem === 53 && falhar) throw new Error('Falha temporária');
      return null;
    } });
    await h.flush();
    h.destino('Oferta').onEnvChange('123'); await h.flush();
    h.button('Próxima semana').onClick(); await h.flush();
    falhar = false; h.button('Tentar novamente').onClick(); await h.flush();
    assert.equal(h.destino('Oferta').enviado, '');
    await h.button('Salvar Pauta').onClick();
    assert.equal(h.chamadas.salvos[0].sem, 53);
    assert.equal(h.chamadas.salvos[0].payload.env_oferta, 0);
    h.unmount();
  });
  await check('handler anterior ao retry da mesma chave não salva snapshot antigo', async () => {
    const h = harness({ status: () => ({ origem: 'cache', motivo: 'offline' }) });
    await h.flush();
    h.destino('Oferta').onEnvChange('123'); await h.flush();
    const salvarAntigo = h.button('Salvar Pauta').onClick;
    h.button('Recarregar dados').onClick(); await h.flush();
    assert.equal(h.destino('Oferta').enviado, '');
    await salvarAntigo();
    assert.equal(h.chamadas.salvos.length, 0);
    await h.button('Salvar Pauta').onClick();
    assert.equal(h.chamadas.salvos[0].payload.env_oferta, 0);
    h.unmount();
  });
  await check('resposta antiga tardia não sobrescreve nova semana nem status', async () => {
    const antiga = deferred();
    const h = harness({ pauta: (sem, ano) => sem === 52 ? antiga.promise :
      { semana: sem, ano, env_oferta: 9, cestos_mercado: 0 } });
    h.button('Próxima semana').onClick(); await h.flush();
    assert.equal(h.destino('Oferta').enviado, '9');
    antiga.resolve({ semana: 52, ano: 2026, env_oferta: 888, cestos_mercado: 5 });
    await h.flush();
    assert.equal(h.destino('Oferta').enviado, '9');
    assert.match(h.text(), /Semana 53.*2026/);
    h.unmount();
  });
  await check('rejeição antiga não cria erro após leitura atual confirmada', async () => {
    const antiga = deferred();
    const h = harness({ pauta: sem => sem === 52 ? antiga.promise : null });
    h.button('Próxima semana').onClick(); await h.flush();
    antiga.reject(new Error('Erro obsoleto')); await h.flush();
    assert.doesNotMatch(h.text(), /Erro obsoleto/);
    assert.equal(h.button('Salvar Pauta').disabled, false);
    h.unmount();
  });
  await check('semana 53/2026 combina anos civis, deduplica ID e filtra data ISO', async () => {
    const compartilhado = { id: 'dup', data_colheita: '2026-12-28', semana: 1, ano: 1999,
      variedade: 'Vespa White', hastes: 100, cestos: 2, destino: 'Barracão' };
    const dados = {
      2026: [compartilhado,
        { id: 'outro-ano', data_colheita: '2026-01-01', semana: 53, variedade: 'Vespa White', hastes: 9999 },
        { id: 'antes', data_colheita: '2026-12-27', semana: 53, variedade: 'Vespa White', hastes: 9999 }],
      2027: [compartilhado,
        { id: 'jan', data_colheita: '2027-01-03', semana: 53, ano: 2027, variedade: 'Vespa White', pressas: 150, cestos: 3, destino: 'BARRACAO' },
        { id: 'depois', data_colheita: '2027-01-04', semana: 53, variedade: 'Vespa White', hastes: 9999 },
        { id: 'invalida', data_colheita: '2027-02-30', semana: 53, variedade: 'Vespa White', hastes: 9999 },
        { id: 'sem-data', semana: 53, ano: 2026, variedade: 'Vespa White', hastes: 9999 },
        { id: 'fixa', data_colheita: '2027-01-01', variedade: 'Macarron White', hastes: 600 },
        { id: 'girassol', data_colheita: '2027-01-01', variedade: 'Girassol', hastes: 75 }],
    };
    const antes = JSON.stringify(dados);
    const h = harness({ colheitas: ano => dados[ano], previsao: () => previsoes(53) });
    await h.flush();
    h.button('Próxima semana').onClick(); await h.flush();
    assert.deepEqual(h.chamadas.anos, [2026, 2026, 2027]);
    const comparativo = h.nodes().find(n => n.props?.realHastes != null);
    assert.equal(comparativo.props.realHastes, 250);
    assert.equal(comparativo.props.prevHastes, 1200);
    assert.equal(h.valorSob('Total Colhido (cestos)'), '5'); // 2 + 3 cestos.
    assert.equal(JSON.stringify(dados), antes);
    h.unmount();
  });
  await check('semana 1/2026 busca dezembro civil anterior e janeiro do ano ISO', async () => {
    assert.deepEqual(calendarioISO.intervaloSemanaISO(1, 2026).anosCivis, [2025, 2026]);
    assert.equal(calendarioISO.pertenceSemanaISO('2025-12-29', 1, 2026), true);
    assert.equal(calendarioISO.pertenceSemanaISO('2026-01-04', 1, 2026), true);
    assert.equal(calendarioISO.pertenceSemanaISO('2026-01-05', 1, 2026), false);
    const h = harness(); await h.flush();
    for (let i = 0; i < 51; i += 1) {
      h.button('Semana anterior').onClick(); await h.flush();
    }
    assert.match(h.text(), /Semana 1.*2026/);
    assert.deepEqual(h.chamadas.anos.slice(-2), [2025, 2026]);
    h.unmount();
  });
  await check('navegação 53/2026 → 1/2027 → 53/2026 conserva chave ISO', async () => {
    const h = harness(); await h.flush();
    h.button('Próxima semana').onClick(); await h.flush();
    h.button('Próxima semana').onClick(); await h.flush();
    assert.match(h.text(), /Semana 1.*2027/);
    assert.match(h.text(), /04\/01 a 09\/01/);
    h.button('Semana anterior').onClick(); await h.flush();
    assert.match(h.text(), /Semana 53.*2026/);
    h.unmount();
  });
  await check('cache de previsão e colheita é visível com motivo e opção recarregar', async () => {
    const h = harness({ status: chave => ({ origem: 'cache', motivo:
      chave.startsWith('cache_previsao') ? 'offline' : 'falha_conexao' }) });
    await h.flush();
    assert.match(h.text(), /Previsões: cache da última leitura \(sem conexão\)/);
    assert.match(h.text(), /Colheitas 2026: cache da última leitura \(servidor indisponível\)/);
    assert.match(h.text(), /desatualizados/);
    assert.ok(h.button('Recarregar dados'));
    assert.equal(h.button('Salvar Pauta').disabled, false);
    h.unmount();
  });
  await check('base sem status confirmado ou indisponível bloqueia leitura mesmo com array vazio', async () => {
    for (const status of [null, { origem: 'indisponivel' }]) {
      const h = harness({ status: () => status }); await h.flush();
      assert.match(h.text(), /indisponível/);
      assert.equal(h.nodes().some(n => n.props.label === 'Oferta'), false);
      assert.equal(h.chamadas.salvos.length, 0);
      h.unmount();
    }
  });
  await check('falha em qualquer ano civil impede apresentar leitura parcial como confirmada', async () => {
    const h = harness({ colheitas: ano => {
      if (ano === 2027) throw new Error('Sem base completa do segundo ano');
      return [];
    } });
    await h.flush();
    h.button('Próxima semana').onClick(); await h.flush();
    assert.match(h.text(), /Sem base completa do segundo ano/);
    assert.equal(h.chamadas.salvos.length, 0);
    assert.equal(h.nodes().some(n => n.props.label === 'Oferta'), false);
    h.unmount();
  });
  await check('resposta de previsão inválida não confirma leitura', async () => {
    const h = harness({ previsao: () => undefined }); await h.flush();
    assert.match(h.text(), /Previsões indisponível/);
    assert.equal(h.chamadas.salvos.length, 0);
    h.unmount();
  });
  await check('cleanup impede setState de respostas após desmontagem', async () => {
    const leitura = deferred();
    const h = harness({ pauta: () => leitura.promise });
    h.unmount(); leitura.resolve(null);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(h.chamadas.salvos.length, 0);
  });
  await check('salvar em andamento bloqueia clique duplicado e navegação', async () => {
    const salvamento = deferred();
    const h = harness({ salvar: () => salvamento.promise }); await h.flush();
    const salvar = h.button('Salvar Pauta').onClick;
    const primeira = salvar();
    await salvar();
    h.button('Próxima semana').onClick(); await h.flush();
    assert.equal(h.chamadas.salvos.length, 1);
    assert.match(h.text(), /Semana 52.*2026/);
    assert.equal(h.button('Próxima semana').disabled, true);
    salvamento.resolve({}); await primeira; await h.flush();
    assert.equal(h.button('Salvo').disabled, true);
    h.unmount();
  });
  await check('erro de salvamento mantém edição atual e permite tentar salvar novamente', async () => {
    let falhar = true;
    const h = harness({ salvar: () => {
      if (falhar) throw new Error('Falha simulada de escrita');
      return {};
    } }); await h.flush();
    h.destino('Oferta').onEnvChange('25'); await h.flush();
    await h.button('Salvar Pauta').onClick(); await h.flush();
    assert.match(h.mensagens.at(-1).texto, /Falha simulada de escrita/);
    assert.equal(h.destino('Oferta').enviado, '25');
    assert.equal(h.button('Salvar Pauta').disabled, false);
    falhar = false; await h.button('Salvar Pauta').onClick(); await h.flush();
    assert.equal(h.chamadas.salvos[1].payload.env_oferta, 25);
    h.unmount();
  });
  await check('salvamento que termina após cleanup não atualiza componente desmontado', async () => {
    const salvamento = deferred();
    const h = harness({ salvar: () => salvamento.promise }); await h.flush();
    const promise = h.button('Salvar Pauta').onClick;
    const emAndamento = promise(); h.unmount();
    salvamento.resolve({}); await emAndamento;
    assert.equal(h.mensagens.some(m => m.tipo === 'sucesso'), false);
  });
  console.log(`${total} regressões de Pautas passaram. APIs, hooks e storage em memória; nenhum cliente Supabase importado e nenhuma rede.`);
} finally {
  moment.now = agoraOriginal;
}
