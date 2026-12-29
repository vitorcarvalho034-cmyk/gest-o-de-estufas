import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { compileFunction } from "node:vm";
import { build } from "esbuild";

// Executar: node scripts/test-revisao-historico.mjs
// Só o helper puro e a página são empacotados em memória. API, hooks, componentes
// visuais e jsPDF são mocks; o SDK Supabase, credenciais e storage não são usados.
const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const requireLocal = createRequire(import.meta.url);
const bundle = await build({
  stdin: {
    contents: 'export { default as Historico } from "./src/pages/Historico.jsx"; export { prepararFechamentoCanteiro } from "./src/lib/regrasPlantio.js";',
    resolveDir: raiz,
    sourcefile: "test-revisao-historico-entry.js",
  },
  bundle: true,
  write: false,
  format: "cjs",
  platform: "node",
  external: ["react", "moment"],
  jsx: "transform",
  jsxFactory: "jsxMock",
  jsxFragment: "FragmentMock",
  tsconfigRaw: { compilerOptions: { jsx: "react", jsxFactory: "jsxMock", jsxFragmentFactory: "FragmentMock" } },
  banner: { js: 'const FragmentMock = "Fragment"; const jsxMock = (...args) => globalThis.__historicoTeste.jsx(...args);' },
  logLevel: "silent",
  plugins: [{ name: "historico-sem-api-real", setup(b) {
    b.onResolve({ filter: /^@\/api\/supabaseClient$/ }, () => ({ path: "api", namespace: "mock-historico" }));
    b.onResolve({ filter: /^@\/components\/ui\/(card|button)$/ }, (args) => ({ path: args.path.endsWith("card") ? "card" : "button", namespace: "mock-historico" }));
    b.onResolve({ filter: /^(lucide-react|jspdf)$/ }, (args) => ({ path: args.path, namespace: "mock-historico" }));
    b.onLoad({ filter: /.*/, namespace: "mock-historico" }, ({ path: nome }) => ({ contents: {
      api: "export const canteirosAPI = globalThis.__historicoTeste.canteirosAPI;",
      card: 'export const Card = "Card", CardContent = "CardContent";',
      button: 'export const Button = "Button";',
      "lucide-react": 'export const History = "History", Sprout = "Sprout", Calendar = "Calendar", Download = "Download", GitCompare = "GitCompare", X = "X";',
      jspdf: "export const jsPDF = globalThis.__historicoTeste.PDF;",
    }[nome] }));
    b.onResolve({ filter: /supabase|(?:^|\/)api\//i }, (args) => ({ errors: [{ text: `Import real de API proibido: ${args.path}` }] }));
    b.onResolve({ filter: /^@\// }, (args) => ({ path: path.join(raiz, "src", `${args.path.slice(2)}.js`) }));
  } }],
});
const avaliar = compileFunction(bundle.outputFiles[0].text, ["exports", "require", "module", "globalThis", "console"]);

function promessaPendente() {
  let resolve, reject;
  const promise = new Promise((ok, erro) => { resolve = ok; reject = erro; });
  return { promise, resolve, reject };
}

function montar(respostas = []) {
  const hooks = [];
  const efeitos = [];
  const pdfs = [];
  const avisos = [];
  let indice = 0, alterado = false, desmontado = false, chamadas = 0, settersAposDesmontar = 0;
  const reactMock = {
    useState(inicial) {
      const atual = indice++;
      if (!Object.hasOwn(hooks, atual)) hooks[atual] = typeof inicial === "function" ? inicial() : inicial;
      return [hooks[atual], (valor) => {
        if (desmontado) { settersAposDesmontar++; return; }
        const proximo = typeof valor === "function" ? valor(hooks[atual]) : valor;
        if (!Object.is(proximo, hooks[atual])) { hooks[atual] = proximo; alterado = true; }
      }];
    },
    useEffect(funcao, deps) {
      const atual = indice++;
      const anterior = hooks[atual];
      if (!anterior || deps.some((valor, i) => !Object.is(valor, anterior.deps[i]))) {
        efeitos.push(() => {
          anterior?.cleanup?.();
          hooks[atual] = { deps, setup: funcao, cleanup: funcao() };
        });
      }
    },
  };
  const ambiente = { __historicoTeste: {
    jsx(tag, props, ...children) {
      if (typeof tag === "function") return tag({ ...props, children });
      return { tag, props: props || {}, children: children.flat(Infinity) };
    },
    canteirosAPI: { async listFinalizados() {
      chamadas++;
      assert.ok(respostas.length, "Toda leitura exige uma resposta mock explícita");
      const resposta = respostas.shift();
      if (resposta instanceof Error) throw resposta;
      return await resposta;
    } },
    PDF: class PDFMock {
      constructor() { this.textos = []; this.paginas = 1; pdfs.push(this); }
      setFontSize() {}
      setFont() {}
      setDrawColor() {}
      line() {}
      text(texto, x, y) { this.textos.push({ texto, x, y }); }
      addPage() { this.paginas++; }
      save(nome) { this.nome = nome; }
    },
  } };
  const module = { exports: {} };
  avaliar(module.exports, (nome) => {
    if (nome === "react") return reactMock;
    if (nome === "moment") return requireLocal("moment");
    throw new Error(`Módulo não autorizado no teste: ${nome}`);
  }, module, ambiente, { warn: (...args) => avisos.push(args) });
  const h = {
    module: module.exports,
    pdfs,
    avisos,
    get chamadas() { return chamadas; },
    get settersAposDesmontar() { return settersAposDesmontar; },
    render() {
      assert.equal(desmontado, false);
      indice = 0;
      alterado = false;
      h.tree = module.exports.Historico();
      while (efeitos.length) efeitos.shift()();
      return h.tree;
    },
    async settle() {
      for (let i = 0; i < 20; i++) {
        await new Promise((ok) => setImmediate(ok));
        if (!alterado) return;
        h.render();
      }
      throw new Error("Hooks mock não estabilizaram");
    },
    // Simula a recriação do effect de leitura para verificar falha depois de
    // uma lista válida, sem adicionar um controle de atualização à UI real.
    reexecutarLeitura() {
      const efeito = hooks.find((item) => item?.setup);
      assert.ok(efeito);
      efeito.cleanup?.();
      efeito.cleanup = efeito.setup();
    },
    desmontar() {
      hooks.forEach((item) => item?.cleanup?.());
      desmontado = true;
    },
  };
  return h;
}

function nodes(tree, predicado) {
  if (!tree || typeof tree !== "object") return [];
  return [...(predicado(tree) ? [tree] : []), ...(tree.children || []).flatMap((child) => nodes(child, predicado))];
}
function texto(tree) {
  if (tree == null || typeof tree === "boolean") return "";
  if (typeof tree !== "object") return String(tree);
  return (tree.children || []).map(texto).join("");
}
function botao(h, nome) {
  const encontrado = nodes(h.tree, (node) => ["Button", "button"].includes(node.tag) && texto(node).trim() === nome)[0];
  assert.ok(encontrado, `Botão ${nome} deve existir`);
  return encontrado;
}
function clicar(h, nome) {
  const node = botao(h, nome);
  assert.ok(!node.props.disabled, `Botão ${nome} não pode estar desabilitado`);
  node.props.onClick();
  h.render();
}
function hastesCards(h) {
  return nodes(h.tree, (node) => node.tag === "div" && node.props.className?.startsWith("rounded-lg px-3 py-2") && texto(node.children[1]) === "hastes").map((node) => texto(node.children[0]));
}
function somaHastes(h) {
  const content = nodes(h.tree, (node) => node.tag === "CardContent" && node.children.some((child) => texto(child) === "hastes colhidas"))[0];
  return content ? texto(content.children[0]) : null;
}
function alertas(h) { return nodes(h.tree, (node) => node.props.role === "alert"); }

const testes = [];
async function check(nome, teste) {
  await teste();
  testes.push(nome);
  console.log(`OK ${nome}`);
}

const moduloPuro = montar().module;
const local = { estufa: 1, lado: "A", vao: 1, canteiro: 1 };
const canteiro = { id: "fechamento-real", estufa: 1, lado: "A", vao: 1, numero: 1,
  variedades: [{ nome: "Girassol", quantidade: 100 }], total_mudas: 100, data_plantio_ultimo: "2026-11-01" };
const plantios = [{ ...local, variedade: "Girassol", quantidade: 100, data_plantio: "2026-11-01" }];
const colheitas = [
  { ...local, variedade: "Girassol", data_colheita: "2026-11-15", cestos: 2, destino: "Barracão" },
  { ...local, variedade: "Girassol", data_colheita: "2026-11-16", pressas: 25 },
  { ...local, variedade: "Girassol", data_colheita: "2026-10-31", pressas: 9999 },
];
const descartes = [{ ...local, variedade: "Girassol", data_descarte: "2026-11-16", quantidade: 7 }];
const antes = JSON.stringify({ canteiro, plantios, colheitas, descartes });
const fechamento = { ...canteiro, ...moduloPuro.prepararFechamentoCanteiro(canteiro, plantios, colheitas, descartes, "2026-12-23") };

await check("fixture produzida pelo helper real conserva inputs e usa apenas pressas no snapshot", () => {
  assert.equal(fechamento.total_colhido_pressas, 125);
  assert.equal(fechamento.total_colhido_cestos, 2);
  assert.equal(fechamento.total_descartado, 7);
  assert.equal(Object.hasOwn(fechamento, "total_colhido_hastes"), false);
  assert.equal(JSON.stringify({ canteiro, plantios, colheitas, descartes }), antes);
});

const registros = [
  fechamento,
  { ...fechamento, id: "moderno", estufa: 2, total_colhido_hastes: "300", total_colhido_pressas: null, variedades_ultimo_ciclo: [{ nome: "Calimero Pink", quantidade: 100 }] },
  { ...fechamento, id: "divergente", total_colhido_hastes: 200, total_colhido_pressas: 350 },
  { ...fechamento, id: "zero-moderno", total_colhido_hastes: 0, total_colhido_pressas: 400 },
  { ...fechamento, id: "numeros-texto", total_colhido_hastes: "90", total_colhido_pressas: "120" },
  { ...fechamento, id: "invalidos", total_colhido_hastes: -1, total_colhido_pressas: "inválido" },
];
const snapshotRegistros = JSON.stringify(registros);
const h = montar([registros]);
h.render();
await h.settle();

await check("cards e soma exibem hastes legadas, modernas, divergentes, zero e strings sem concatenar", () => {
  assert.deepEqual(hastesCards(h), ["125", "300", "350", "400", "120", "0"]);
  assert.equal(somaHastes(h), "1.295");
  assert.equal(h.chamadas, 1);
  assert.equal(alertas(h).length, 0);
});

await check("comparativo usa o mesmo total do card para fixture real e campo moderno", () => {
  const comparar = nodes(h.tree, (node) => node.tag === "button" && texto(node) === "Comparar");
  comparar[0].props.onClick();
  h.render();
  nodes(h.tree, (node) => node.tag === "button" && texto(node) === "Comparar")[0].props.onClick();
  h.render();
  assert.ok(texto(h.tree).includes("Comparativo de Ciclos"));
  const valores = nodes(h.tree, (node) => node.tag === "p" && node.props.className === "text-lg font-bold text-chart-3").map(texto);
  assert.deepEqual(valores, ["125", "300"]);
});

await check("PDF mock recebe exatamente os mesmos totais de hastes exibidos", () => {
  clicar(h, "Exportar PDF");
  assert.equal(h.pdfs.length, 1);
  assert.deepEqual(h.pdfs[0].textos.filter((item) => item.texto.startsWith("Colhido:")).map((item) => item.texto), [
    "Colhido: 2 cestos / 125 hastes   Descarte: 7",
    "Colhido: 2 cestos / 300 hastes   Descarte: 7",
    "Colhido: 2 cestos / 350 hastes   Descarte: 7",
    "Colhido: 2 cestos / 400 hastes   Descarte: 7",
    "Colhido: 2 cestos / 120 hastes   Descarte: 7",
    "Colhido: 2 cestos / 0 hastes   Descarte: 7",
  ]);
  assert.match(h.pdfs[0].nome, /^historico-vaos-\d{4}-\d{2}-\d{2}\.pdf$/);
  assert.equal(JSON.stringify(registros), snapshotRegistros);
});

await check("filtro mantém cards, soma e PDF consistentes sem alterar a lista original", () => {
  clicar(h, "Estufa 2");
  assert.deepEqual(hastesCards(h), ["300"]);
  assert.equal(somaHastes(h), "300");
  clicar(h, "Exportar PDF");
  assert.deepEqual(h.pdfs[1].textos.filter((item) => item.texto.startsWith("Colhido:")).map((item) => item.texto), ["Colhido: 2 cestos / 300 hastes   Descarte: 7"]);
  const input = nodes(h.tree, (node) => node.tag === "input")[0];
  input.props.onChange({ target: { value: "calimero" } });
  h.render();
  assert.deepEqual(hastesCards(h), ["300"]);
  assert.equal(JSON.stringify(registros), snapshotRegistros);
});

await check("falha inicial é persistente e nunca anuncia Nenhum ciclo; retry só limpa erro ao ter sucesso", async () => {
  const pendente = promessaPendente();
  const erro = montar([new Error("offline mock"), pendente.promise, [fechamento]]);
  erro.render();
  await erro.settle();
  assert.equal(alertas(erro).length, 1);
  assert.ok(!texto(erro.tree).includes("Nenhum ciclo"));
  clicar(erro, "Todas as estufas");
  assert.equal(alertas(erro).length, 1);
  clicar(erro, "Tentar novamente");
  await erro.settle();
  assert.equal(alertas(erro).length, 1);
  assert.equal(botao(erro, "Tentando...").props.disabled, true);
  assert.ok(!texto(erro.tree).includes("Nenhum ciclo"));
  pendente.reject(new Error("falha novamente"));
  await erro.settle();
  assert.equal(alertas(erro).length, 1);
  clicar(erro, "Tentar novamente");
  await erro.settle();
  assert.equal(erro.chamadas, 3);
  assert.equal(alertas(erro).length, 0);
  assert.deepEqual(hastesCards(erro), ["125"]);
});

await check("falha numa releitura preserva última lista, comparação, soma e PDF", async () => {
  const retido = montar([registros, new Error("releitura falhou"), new Error("retry falhou")]);
  retido.render();
  await retido.settle();
  clicar(retido, "Comparar");
  clicar(retido, "Comparar");
  retido.reexecutarLeitura();
  await retido.settle();
  assert.equal(alertas(retido).length, 1);
  assert.deepEqual(hastesCards(retido), ["125", "300", "350", "400", "120", "0"]);
  assert.equal(somaHastes(retido), "1.295");
  assert.ok(texto(retido.tree).includes("Comparativo de Ciclos"));
  clicar(retido, "Tentar novamente");
  await retido.settle();
  assert.equal(alertas(retido).length, 1);
  assert.deepEqual(hastesCards(retido), ["125", "300", "350", "400", "120", "0"]);
  clicar(retido, "Exportar PDF");
  assert.equal(retido.pdfs[0].textos.filter((item) => item.texto.startsWith("Colhido:")).length, 6);
  assert.ok(!texto(retido.tree).includes("Nenhum ciclo"));
});

await check("resposta inválida é erro; lista vazia válida continua sendo estado vazio legítimo", async () => {
  for (const resposta of [null, {}, "inválida"]) {
    const invalido = montar([resposta]);
    invalido.render();
    await invalido.settle();
    assert.equal(alertas(invalido).length, 1);
    assert.ok(!texto(invalido.tree).includes("Nenhum ciclo"));
  }
  const vazio = montar([new Error("offline mock"), []]);
  vazio.render();
  await vazio.settle();
  clicar(vazio, "Tentar novamente");
  await vazio.settle();
  assert.equal(alertas(vazio).length, 0);
  assert.ok(texto(vazio.tree).includes("Nenhum ciclo finalizado ainda"));
});

await check("cleanup ignora resposta atrasada e impede setters depois da desmontagem", async () => {
  const antiga = promessaPendente();
  const corrida = montar([antiga.promise, [fechamento]]);
  corrida.render();
  corrida.reexecutarLeitura();
  await corrida.settle();
  antiga.resolve([]);
  await corrida.settle();
  assert.deepEqual(hastesCards(corrida), ["125"]);
  const ultima = promessaPendente();
  const desmontado = montar([ultima.promise]);
  desmontado.render();
  desmontado.desmontar();
  ultima.resolve([fechamento]);
  await new Promise((ok) => setImmediate(ok));
  assert.equal(desmontado.settersAposDesmontar, 0);
});

await check("não reconstrói ciclos nem importa outras APIs para suprir pendências de snapshot/replantio", () => {
  const fonte = fs.readFileSync(path.join(raiz, "src/pages/Historico.jsx"), "utf8");
  assert.match(fonte, /canteirosAPI\.listFinalizados\(\)/);
  assert.doesNotMatch(fonte, /plantiosAPI|colheitasAPI|descartesAPI|construirHistoricoCiclos|\.update\(|\.delete\(|localStorage/);
  assert.equal((fonte.match(/hastes: historico\.total_colhido_hastes/g) || []).length, 1);
  assert.equal((fonte.match(/getHastesHistorico\(h\)/g) || []).length, 4);
});

console.log(JSON.stringify({ id: "historico-totais", status: "ok", quantidade: testes.length, testes, limites: [
  "Hooks e renderização JSX são mocks em memória; não é teste E2E de navegador.",
  "PDF validado pelas chamadas ao mock jsPDF, não por inspeção visual de um arquivo PDF.",
  "Releitura depois de uma lista válida é simulada por recriação do effect.",
  "Sumiço após replantio e base histórica por snapshot permanecem fora desta correção.",
] }, null, 2));
