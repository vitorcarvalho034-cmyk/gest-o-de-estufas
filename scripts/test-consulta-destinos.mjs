import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

// Execução: node scripts/test-consulta-destinos.mjs
// Somente fixtures locais e módulos puros, com bundle em memória. Sem browser,
// credenciais, API, Supabase, persistência, commit, push ou deploy.
// oferta/mercado significam destinos PERMITIDOS, não variedades "melhores".
// A seleção de melhores é separada, feita pelo usuário e não testada aqui.
const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const modulo = path.join(raiz, 'src/lib/consultaDestinos.js');
assert.ok(existsSync(modulo), 'Crie src/lib/consultaDestinos.js antes de executar este teste.');
const proibido = /supabase|(?:^|\/)api(?:\/|$)|@base44\/sdk|^https?:|^(?:node:)?(?:https?|net|tls)(?:$|\/)/i;
const bundle = await build({
  stdin: {
    contents: "export * from '@/lib/consultaDestinos'; export { VARIEDADES as CATALOGO_CENTRAL_TESTE } from '@/lib/variedades';",
    resolveDir: raiz,
    sourcefile: 'test-consulta-destinos.entry.js',
    loader: 'js',
  },
  bundle: true,
  write: false,
  format: 'esm',
  platform: 'node',
  metafile: true,
  plugins: [{ name: 'somente-modulos-puros', setup(b) {
    b.onResolve({ filter: proibido }, (args) => ({
      errors: [{ text: `API/rede proibida no teste: ${args.path}` }],
    }));
    b.onResolve({ filter: /^@\// }, (args) => {
      const relativo = args.path.slice(2);
      return { path: path.join(raiz, 'src', relativo + (path.extname(relativo) ? '' : '.js')) };
    });
  } }],
});
// Uma chamada acidental a fetch também falha imediatamente, sem acessar a rede.
const fetchOriginal = globalThis.fetch;
globalThis.fetch = () => { throw new Error('Rede proibida no teste de consulta local.'); };
try {
  const {
    listarVariedadesConsulta: listar,
    filtrarVariedadesConsulta: filtrar,
    PREFERENCIAS_DESTINOS: preferencias,
    nomeVariedadeConsulta: nome,
    CATALOGO_CENTRAL_TESTE: catalogo,
  } = await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString('base64')}`);

  let testes = 0;
  function check(titulo, testar) {
    testar();
    testes += 1;
    console.log(`OK ${titulo}`);
  }
  const nomes = (lista) => lista.map((item) => item.nome);
  const ordenar = (lista) => [...lista].sort((a, b) => a.localeCompare(b, 'pt-BR'));
  const obter = (lista, esperado) => {
    const encontrados = lista.filter((item) => item.nome === esperado);
    assert.equal(encontrados.length, 1, `Esperada uma única variedade ${esperado}`);
    return encontrados[0];
  };
  function congelar(valor) {
    if (valor && typeof valor === 'object') {
      Object.values(valor).forEach(congelar);
      Object.freeze(valor);
    }
    return valor;
  }

  // Fixture independente: não deriva os valores esperados da implementação.
  const esperadas = [
    ['BRASILIANA', true, false],
    ['FROZEN', false, false],
    ['JAMAICA', true, false],
    ['LEXY', true, true],
    ['MARIELLE', true, true],
    ['QUINTY', true, true],
    ['ABBEY', true, true],
    ['ABBEY FLAME', true, true],
    ['EIRINI', true, true],
    ['IBRA', true, true],
    ['LEGEND', true, true],
    ['VARESE', true, true],
    ['VESPA PINK', true, true],
    ['VESPA SALMON', true, true],
    ['VESPA SPLENDID', true, true],
    ['VESPA WHITE', true, true],
    ['CALIMERO ORANGE', true, true],
    ['CALIMERO PINK', true, true],
    ['CALIMERO SNOW', true, true],
    ['CALIMERO SUNNY', true, true],
    ['CHIKORITA', true, true],
    ['MAVERICK WHITE', true, true],
    ['PAINTBALL SUNNY', true, true],
    ['REJUMBO', true, true],
    ['SAINZ', true, true],
    ['ANASTASIA GREEN DARK', true, false],
    ['ANASTASIA FUEGO DARK', true, false],
    ['ANASTASIA CHISPA', true, false],
    ['ANASTASIA CIPRIA', true, false],
    ['ANASTASIA FIEBRE', true, false],
    ['ANASTASIA LOTSO', true, false],
    ['VESPA CREAM', false, true],
    ['FELIPE', false, true],
    ['RESQ', false, true],
    ['NAIVASHA', false, false],
    ['ALEMANI', false, false],
    ['ZEMBLA GREEN', false, false],
    ['AVILA', false, false],
    ['DUTCHMASTER', false, false],
    ['JINDA', false, false],
    ['LAPORTA', false, false],
    ['PAULINA', false, false],
    ['KALUA', true, false],
    ['PROCIDA', true, false],
    ['SAKURA', true, false],
    ['SORBET VANILLA', true, false],
    ['ZINTA', true, false],
  ];
  const base = listar();

  check('bundle não inclui API, Supabase nem imports de rede', () => {
    assert.ok(Object.keys(bundle.metafile.inputs).every((arquivo) => !proibido.test(arquivo)));
    for (const output of Object.values(bundle.metafile.outputs)) {
      assert.ok(output.imports.every((item) => !proibido.test(item.path)));
    }
  });
  check('contrato público e exatamente 47 preferências únicas', () => {
    assert.equal(typeof listar, 'function');
    assert.equal(typeof filtrar, 'function');
    assert.equal(typeof nome, 'function');
    assert.ok(Array.isArray(preferencias));
    assert.equal(esperadas.length, 47);
    assert.equal(preferencias.length, 47);
    assert.equal(new Set(preferencias.map((item) => nome(item.variedade))).size, 47);
    assert.deepEqual(ordenar(preferencias.map((item) => nome(item.variedade))), ordenar(esperadas.map(([variedade]) => variedade)));
  });
  for (const [variedade, oferta, mercado] of esperadas) {
    check(`elegibilidade ${variedade}: Oferta permitida=${oferta}, Mercado permitido=${mercado}`, () => {
      const registros = preferencias.filter((item) => nome(item.variedade) === variedade);
      assert.equal(registros.length, 1);
      assert.equal(registros[0].oferta, oferta);
      assert.equal(registros[0].mercado, mercado);
      const item = obter(base, variedade);
      assert.equal(item.oferta, oferta);
      assert.equal(item.mercado, mercado);
      assert.equal(item.definida, true);
      // Não testar Barracão das seis Anastasias: classificação ainda pendente.
    });
  }
  check('catálogo central e preferências integram uma lista ordenada, sem duplicatas', () => {
    const esperado = ordenar([...new Set([...catalogo.map(nome), ...esperadas.map(([variedade]) => variedade)].filter(Boolean))]);
    assert.deepEqual(nomes(base), esperado);
    assert.equal(new Set(nomes(base)).size, base.length);
    assert.deepEqual(nomes(base), ordenar(nomes(base)));
    for (const item of base) {
      assert.equal(typeof item.nome, 'string');
      assert.ok(item.nome.length > 0);
      assert.equal(item.nome, item.nome.trim().replace(/\s+/g, ' ').toUpperCase());
      for (const campo of ['oferta', 'mercado', 'barracao', 'definida']) {
        assert.equal(typeof item[campo], 'boolean', `${item.nome}.${campo}`);
      }
    }
  });

  const aliases = [
    [' frozen ', 'FROZEN'], ['Frozzen', 'FROZEN'],
    [' naivasha ', 'NAIVASHA'], ['Naivaisha', 'NAIVASHA'], ['Navasha', 'NAIVASHA'],
    ['La Porta', 'LAPORTA'], ['laporta', 'LAPORTA'], ['  LA    PORTA  ', 'LAPORTA'],
    ['Anastasia Dark Green', 'ANASTASIA GREEN DARK'],
    ['anast.dark fiego', 'ANASTASIA FUEGO DARK'],
    ['calimero.snow', 'CALIMERO SNOW'], ['chipa', 'ANASTASIA CHISPA'],
    ['cal.pink', 'CALIMERO PINK'], ['cal. orange', 'CALIMERO ORANGE'],
    ['dutsmaster', 'DUTCHMASTER'], ['zembla green n', 'ZEMBLA GREEN'],
    ['vespa crean', 'VESPA CREAM'],
    ['  abbey   flame  ', 'ABBEY FLAME'],
  ];
  check('aliases locais e globais retornam nomes canônicos em CAIXA ALTA', () => {
    for (const [entrada, esperado] of aliases) {
      assert.equal(nome(entrada), esperado, entrada);
      assert.equal(nome(entrada.toUpperCase()), esperado, entrada);
    }
  });
  check('aliases, case e espaços extras não duplicam nem alteram preferências', () => {
    const extras = aliases.flatMap(([alias, canonico]) => [alias, canonico, `  ${canonico.toLowerCase()}  `]);
    assert.deepEqual(listar(extras), base);
  });
  check('extras inéditos são normalizados, deduplicados e ordenados com o catálogo', () => {
    const extras = ['  variedade   local teste  ', 'VARIEDADE LOCAL TESTE', 'variedade local teste', 'ZZZ LOCAL TESTE', 'aaa local teste'];
    const resultado = listar(extras);
    assert.equal(resultado.length, base.length + 3);
    assert.deepEqual(nomes(resultado), ordenar([...nomes(base), 'VARIEDADE LOCAL TESTE', 'ZZZ LOCAL TESTE', 'AAA LOCAL TESTE']));
    for (const variedade of ['VARIEDADE LOCAL TESTE', 'ZZZ LOCAL TESTE', 'AAA LOCAL TESTE']) {
      const item = obter(resultado, variedade);
      assert.equal(item.oferta, false);
      assert.equal(item.mercado, false);
      assert.equal(item.definida, false);
    }
  });
  check('busca aceita aliases, case e espaços sem inventar novas variedades', () => {
    for (const [busca, esperado] of aliases) {
      assert.deepEqual(nomes(filtrar(base, { busca })), [esperado], busca);
    }
    assert.deepEqual(nomes(filtrar(base, { busca: ' vespa ' })), nomes(base).filter((variedade) => variedade.includes('VESPA')));
    assert.deepEqual(nomes(filtrar(base, { busca: '   ' })), nomes(base));
    assert.deepEqual(filtrar(base, { busca: 'NOME INEXISTENTE 987654321' }), []);
  });
  check('busca parcial e com alias ignora acentos', () => {
    const lista = listar(['Árvore Teste', 'Flor São João']);
    assert.deepEqual(nomes(filtrar(lista, { busca: 'arvore' })), [nome('Árvore Teste')]);
    assert.deepEqual(nomes(filtrar(lista, { busca: 'sao joao' })), [nome('Flor São João')]);
    assert.deepEqual(nomes(filtrar(base, { busca: 'brásiliana' })), ['BRASILIANA']);
    assert.deepEqual(nomes(filtrar(base, { busca: 'frózzen' })), ['FROZEN']);
    assert.deepEqual(nomes(filtrar(base, { busca: 'náivaisha' })), ['NAIVASHA']);
  });
  check('Todas e filtros padrão mantêm a lista completa e sua ordem', () => {
    assert.deepEqual(filtrar(base), base);
    assert.deepEqual(filtrar(base, {}), base);
    assert.deepEqual(filtrar(base, { destino: 'Todas', busca: '' }), base);
  });
  check('Oferta e Mercado filtram elegibilidade explícita, não melhores, sem exclusividade', () => {
    for (const [destino, campo] of [['Oferta', 'oferta'], ['Mercado', 'mercado']]) {
      const resultado = filtrar(base, { destino });
      assert.deepEqual(nomes(resultado), nomes(base.filter((item) => item[campo])));
      assert.ok(nomes(resultado).includes('LEXY'));
      assert.ok(!nomes(resultado).includes('FROZEN'));
      assert.ok(!nomes(resultado).includes('DUTCHMASTER'));
    }
    assert.ok(nomes(filtrar(base, { destino: 'Oferta' })).includes('BRASILIANA'));
    assert.ok(!nomes(filtrar(base, { destino: 'Mercado' })).includes('BRASILIANA'));
    assert.ok(nomes(filtrar(base, { destino: 'Mercado' })).includes('FELIPE'));
    assert.ok(!nomes(filtrar(base, { destino: 'Oferta' })).includes('FELIPE'));
  });
  check('destino e busca são interseção; não união de resultados', () => {
    const casos = [
      ['Oferta', 'vespa', ['VESPA PINK', 'VESPA SALMON', 'VESPA SPLENDID', 'VESPA WHITE']],
      ['Mercado', 'vespa', ['VESPA CREAM', 'VESPA PINK', 'VESPA SALMON', 'VESPA SPLENDID', 'VESPA WHITE']],
      ['Oferta', 'Brasiliana', ['BRASILIANA']],
      ['Mercado', 'Brasiliana', []],
      ['Mercado', 'Felipe', ['FELIPE']],
      ['Oferta', 'Felipe', []],
      ['Oferta', 'calimero.snow', ['CALIMERO SNOW']],
      ['Mercado', 'Frozzen', []],
    ];
    for (const [destino, busca, esperado] of casos) {
      assert.deepEqual(nomes(filtrar(base, { destino, busca })), ordenar(esperado), `${destino}/${busca}`);
    }
  });
  check('Barracão inclui Dutchmaster, Zembla Green e Frozen confirmados', () => {
    // Restringir a fixture aos três casos confirmados; não afirmar nada sobre
    // barracao das seis Anastasias cujo esclarecimento ainda está pendente.
    const confirmadas = base.filter((item) => ['DUTCHMASTER', 'ZEMBLA GREEN', 'FROZEN'].includes(item.nome));
    assert.equal(confirmadas.length, 3);
    for (const item of confirmadas) assert.equal(item.barracao, true);
    assert.deepEqual(nomes(filtrar(confirmadas, { destino: 'Barracão' })), nomes(confirmadas));
    assert.deepEqual(nomes(filtrar(confirmadas, { destino: 'Barracão', busca: 'Frozzen' })), ['FROZEN']);
    assert.deepEqual(nomes(filtrar(confirmadas, { destino: 'Barracão', busca: 'dutsmaster' })), ['DUTCHMASTER']);
    assert.deepEqual(nomes(filtrar(confirmadas, { destino: 'Barracão', busca: 'zembla' })), ['ZEMBLA GREEN']);
    assert.deepEqual(filtrar(confirmadas, { destino: 'Barracão', busca: 'Lexy' }), []);
  });
  check('presença em extras/colheitas não infere Oferta ou Mercado', () => {
    // Extras podem ser nomes conhecidos vindos de colheitas; sua presença nunca
    // é evidência de destino. Registros de colheita não são entrada desta API.
    const lista = listar(['Frozen', 'Dutchmaster', 'Zembla Green', 'LOCAL SEM PREFERENCIA']);
    for (const variedade of ['FROZEN', 'DUTCHMASTER', 'ZEMBLA GREEN', 'LOCAL SEM PREFERENCIA']) {
      const item = obter(lista, variedade);
      assert.equal(item.oferta, false);
      assert.equal(item.mercado, false);
      assert.deepEqual(filtrar(lista, { destino: 'Oferta', busca: variedade }), []);
      assert.deepEqual(filtrar(lista, { destino: 'Mercado', busca: variedade }), []);
    }
    assert.equal(obter(lista, 'LOCAL SEM PREFERENCIA').definida, false);
  });
  check('listas vazias e extras sujos são seguros e não criam nomes inválidos', () => {
    assert.deepEqual(listar([]), base);
    assert.deepEqual(listar(undefined), base);
    assert.deepEqual(listar(null), base);
    const sujeira = [null, undefined, '', '   ', 0, 123, NaN, Infinity, true, false, {}, [], { variedade: 'Frozen', destino: 'Mercado', hastes: 999999 }];
    assert.deepEqual(listar(sujeira), base);
    assert.deepEqual(listar([...sujeira, ' variedade local teste ']), listar(['VARIEDADE LOCAL TESTE']));
    for (const entrada of [null, undefined, '', '   ', 0, 123, NaN, Infinity, true, false, {}, []]) {
      assert.equal(nome(entrada), '', `Entrada inválida: ${String(entrada)}`);
    }
    for (const destino of ['Todas', 'Oferta', 'Mercado', 'Barracão']) {
      assert.deepEqual(filtrar([], { destino, busca: 'Frozen' }), []);
      assert.deepEqual(filtrar(null, { destino }), []);
      assert.deepEqual(filtrar(undefined, { destino }), []);
    }
  });
  check('chamadas não mutam extras, preferências, catálogo, lista nem filtros', () => {
    const extras = congelar(['  Frozzen  ', 'La Porta', 'variedade local teste', null, { variedade: 'Frozen', destino: 'Oferta' }]);
    const extrasAntes = JSON.stringify(extras);
    const preferenciasAntes = JSON.stringify(preferencias);
    const catalogoAntes = JSON.stringify(catalogo);
    congelar(preferencias);
    congelar(catalogo);
    const lista = congelar(listar(extras));
    const listaAntes = JSON.stringify(lista);
    const filtros = congelar({ destino: 'Mercado', busca: ' vespa ' });
    const filtrosAntes = JSON.stringify(filtros);
    filtrar(lista, filtros);
    filtrar(lista);
    listar(extras);
    assert.equal(JSON.stringify(extras), extrasAntes);
    assert.equal(JSON.stringify(preferencias), preferenciasAntes);
    assert.equal(JSON.stringify(catalogo), catalogoAntes);
    assert.equal(JSON.stringify(lista), listaAntes);
    assert.equal(JSON.stringify(filtros), filtrosAntes);
    assert.deepEqual(listar(), base);
  });

  console.log(`${testes} testes passaram. Somente fixtures locais e bundle em memória; sem API, Supabase, rede ou escrita de dados.`);
  console.log('Barracão das seis Anastasias não foi validado: aguardando esclarecimento do usuário.');
} finally {
  globalThis.fetch = fetchOriginal;
}
