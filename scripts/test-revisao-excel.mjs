import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { compileFunction } from "node:vm";
import ExcelJS from "exceljs";

// Executar: node scripts/test-revisao-excel.mjs
// Fixtures artificiais, API/React da página simulados e XLSX somente em memória.
// Não importa o cliente Supabase real, não lê .env, não usa rede/DOM/storage.
const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(path.join(raiz, "package.json"));
let esbuild;
for (const nome of ["esbuild", "vite/node_modules/esbuild"]) {
  try { esbuild = require(nome); break; } catch { /* Somente dependências já instaladas. */ }
}
if (!esbuild) throw new Error("esbuild local indisponível; nenhuma instalação automática.");
const executarBundle = (bundle) => {
  const modulo = { exports: {} };
  compileFunction(bundle.outputFiles[0].text, ["require", "module", "exports", "__filename", "__dirname"])(
    require, modulo, modulo.exports, path.join(raiz, "scripts/test-revisao-excel.cjs"), raiz,
  );
  return modulo.exports;
};
const opcoesBundle = { bundle: true, platform: "node", format: "cjs", packages: "external", write: false, metafile: true, logLevel: "silent" };
const puro = await esbuild.build({
  ...opcoesBundle,
  stdin: {
    contents: 'export { construirAnaliseColheita, construirCiclosPrimeiraColheita, AREA_M2_POR_CANTEIRO } from "./src/lib/dadosColheita.js"; export { construirWorkbookDadosColheita } from "./src/lib/exportarDadosColheitaExcel.js"; export { getHastesColheita } from "./src/lib/colheitaHastes.js";',
    resolveDir: raiz, sourcefile: "revisao-excel-puro.js", loader: "js",
  },
  alias: { "@": path.join(raiz, "src") },
  plugins: [{ name: "proibir-api-real", setup(b) {
    b.onResolve({ filter: /supabase|(?:^|\/)api\//i }, (args) => ({ errors: [{ text: `API proibida neste teste: ${args.path}` }] }));
  } }],
});
const { construirAnaliseColheita, construirCiclosPrimeiraColheita, construirWorkbookDadosColheita, getHastesColheita, AREA_M2_POR_CANTEIRO } = executarBundle(puro);
assert.ok(Object.keys(puro.metafile.inputs).every((arquivo) => !/supabase|(?:^|\/)api\//i.test(arquivo)), "Bundle puro sem cliente/API");
assert.equal(typeof globalThis.document, "undefined", "Teste sem DOM");

const local = { estufa: 1, lado: "A", vao: 1, canteiro: 1 };
const plantios = [
  { ...local, id: "p-antigo-a", data_plantio: "2025-12-01", variedade: "ABBEY", quantidade: 600, extra: { lote: "original", zero: 0, nulo: null } },
  { ...local, id: "p-antigo-b", data_plantio: "2025-12-01", variedade: "ANASTASIA BODA", quantidade: 400, nota: "necessário ao rateio" },
  { ...local, id: "p-novo-a", data_plantio: "2026-06-01", variedade: "ABBEY", quantidade: 800 },
  { ...local, id: "p-novo-b", data_plantio: "2026-06-01", variedade: "ANASTASIA BODA", quantidade: 200 },
  { ...local, vao: 2, id: "p-sem-colheita", data_plantio: "2026-01-01", variedade: "ABBEY", quantidade: 1000 },
  { ...local, vao: 3, id: "p-so-descarte", data_plantio: "2026-01-01", variedade: "ABBEY", quantidade: 999 },
];
const colheitas = [
  { ...local, id: "0001", data_colheita: "2026-01-05", variedade: "ABBEY", destino: "Barracão", cestos: 2, hastes: 0, pressas: 0, hastes_avulsas: 5, semana: 999, extra: { etiquetas: ["original", 0, null], validado: false }, desconhecido: "=1+1" },
  { ...local, id: "legado", data_colheita: "2026-01-06", variedade: "ABBEY", destino: "Mercado", cestos: 9, hastes: 0, pressas: 80, hastes_avulsas: 10, validado: false },
  { ...local, id: "maximo", data_colheita: "2026-01-07", variedade: "ABBEY", hastes: 10, pressas: 35, cestos: 8 },
  { ...local, id: "novo", data_colheita: "2026-06-10", variedade: "ABBEY", hastes: 200, pressas: null },
  { ...local, id: "outra-variedade", data_colheita: "2026-01-08", variedade: "ANASTASIA BODA", destino: "Oferta 80", cestos: 1, hastes_avulsas: 2 },
  { ...local, estufa: 2, id: "statice", data_colheita: "2026-01-09", variedade: "Sinzii", cestos: 3, hastes_avulsas: 7 },
  { ...local, estufa: 2, lado: "B", id: "limonium", data_colheita: "2026-01-10", variedade: "Limonium Klara", cestos: 1 },
  { estufa: 5, lado: "Quadra 2", id: "gir-area5", data_colheita: "2026-01-11", variedade: "Girassol — Área 5", cestos: 1 },
  { estufa: 5, lado: "Telado", id: "folha", data_colheita: "2026-01-12", variedade: "Photinia", hastes: 33 },
  { ...local, estufa: 4, id: "orfao", data_colheita: "2026-01-13", variedade: "ABBEY", hastes: 20 },
  { ...local, id: "nao-classificada", data_colheita: "2026-01-14", variedade: "Nome desconhecido", hastes: 999, extra: { manter: true } },
  { ...local, id: "data-invalida", data_colheita: "2026-02-31", variedade: "ABBEY", hastes: 888 },
];
const descartes = [
  { ...local, id: "d-antigo", data_descarte: "2026-01-05", variedade: "ABBEY", quantidade: 15, observacao: "original", extra: [0, false] },
  { ...local, id: "d-novo", data_descarte: "2026-06-10", variedade: "ABBEY", quantidade: 25 },
  { ...local, vao: 3, id: "d-sem-colheita", data_descarte: "2026-01-05", variedade: "ABBEY", quantidade: 10 },
];
const filtros = { ano: 2026, semana: [], mes: "all", cultura: "all", estufa: "all", local: "all", ciclo: "all", variedade: "all" };
const congelar = (objeto) => {
  if (objeto && typeof objeto === "object") { Object.values(objeto).forEach(congelar); Object.freeze(objeto); }
  return objeto;
};
const antes = JSON.stringify({ colheitas, descartes, plantios, filtros });
[colheitas, descartes, plantios, filtros].forEach(congelar);
const analise = construirAnaliseColheita(colheitas, descartes, filtros, plantios);
const ids = (registros) => registros.map((r) => r.id).sort();
const cicloAntigo = analise.ciclosDisponiveis.find((c) => c.variedade === "Abbey" && c.data_plantio === "2025-12-01").id;
const cicloNovo = analise.ciclosDisponiveis.find((c) => c.variedade === "Abbey" && c.data_plantio === "2026-06-01").id;
const abas = ["Resumo Executivo", "Produtividade por Variedade", "Produtividade Mensal", "Colheita por Dia", "Ciclo Médio", "Ciclos Individuais", "Base Colheitas", "Base Descartes", "Validações", "Produtividade Semanal", "Produtividade por Origem", "Base Plantios"];
const cabecalhos = (sheet) => sheet.getRow(5).values.slice(1);
function linhas(sheet) {
  const fim = typeof sheet.autoFilter === "string" ? Number(sheet.autoFilter.match(/\d+$/)[0]) : sheet.autoFilter.to.row;
  return Array.from({ length: Math.max(0, fim - 5) }, (_, i) => sheet.getRow(i + 6));
}
function valor(sheet, row, titulo) {
  const coluna = cabecalhos(sheet).indexOf(titulo) + 1;
  assert.ok(coluna > 0, `${sheet.name}: cabeçalho ${titulo}`);
  return row.getCell(coluna).value;
}
const achar = (sheet, titulo, esperado) => linhas(sheet).find((row) => valor(sheet, row, titulo) === esperado);
const original = (sheet, row) => JSON.parse(cabecalhos(sheet).map((titulo, i) => titulo.startsWith("Registro original (JSON)") ? row.getCell(i + 1).value || "" : "").join(""));
async function recarregar(entrada) {
  const snapshot = JSON.stringify(entrada);
  const buffer = await construirWorkbookDadosColheita(entrada).xlsx.writeBuffer();
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);
  assert.equal(JSON.stringify(entrada), snapshot, "Workbook não muta análise");
  assert.deepEqual(workbook.worksheets.slice(0, 12).map((s) => s.name), abas, "12 abas originais e sua ordem preservadas");
  for (const sheet of workbook.worksheets) {
    assert.ok(sheet.autoFilter);
    assert.equal(sheet.views[0].ySplit, 5);
    assert.equal(sheet.getCell("A5").font.bold, true);
  }
  return workbook;
}
let testes = 0;
async function check(titulo, testar) { await testar(); testes += 1; console.log(`OK ${testes} ${titulo}`); }
await check("volumes exatos, culturas, m² e órfãos sem alteração de regras", () => {
  assert.equal(analise.resumo.hastes_colhidas, 772);
  assert.equal(analise.resumo.hastes_descartadas, 50);
  assert.equal(analise.resumo.hastes_associadas, 502);
  assert.equal(analise.resumo.hastes_com_area, 502);
  assert.equal(analise.resumo.plantado, 1800);
  assert.ok(Math.abs(analise.resumo.area_m2 - AREA_M2_POR_CANTEIRO * 1.8) < 1e-9);
  assert.deepEqual(ids(analise.validacoes.colheitas_sem_plantio), ["orfao"]);
  assert.deepEqual(ids(analise.validacoes.colheitas_nao_classificadas), ["nao-classificada"]);
  assert.deepEqual(ids(analise.validacoes.datas_invalidas), ["data-invalida"]);
});
await check("Base Plantios inclui só locais/datas colhidos, mas todas as variedades do rateio", () => {
  assert.deepEqual(ids(analise.bases.plantios), ["p-antigo-a", "p-antigo-b", "p-novo-a", "p-novo-b"]);
  const antigo = construirAnaliseColheita(colheitas, descartes, { ...filtros, ciclo: cicloAntigo }, plantios);
  assert.deepEqual(ids(antigo.bases.plantios), ["p-antigo-a", "p-antigo-b"]);
  assert.deepEqual(ids(antigo.bases.colheitas), ["0001", "legado", "maximo"]);
  assert.deepEqual(ids(antigo.bases.descartes), ["d-antigo"]);
  assert.deepEqual(ids(antigo.ciclosDisponiveis), ids(analise.ciclosDisponiveis), "Selecionar ciclo não estreita o seletor");
  assert.equal(antigo.resumo.hastes_colhidas, 220);
  assert.equal(antigo.resumo.plantado, 600);
  assert.equal(antigo.resumo.area_m2, AREA_M2_POR_CANTEIRO * 0.6);
  assert.equal(construirCiclosPrimeiraColheita(plantios, colheitas, { ...filtros, ciclo: cicloAntigo }).ciclos.length, 1);
});
await check("filtros de mês, variedade, cultura e estufa não trazem plantios extras", () => {
  for (const filtro of [{ mes: 1, variedade: "ABBEY" }, { ciclo: cicloAntigo, variedade: "ABBEY" }]) {
    assert.deepEqual(ids(construirAnaliseColheita(colheitas, descartes, { ...filtros, ...filtro }, plantios).bases.plantios), ["p-antigo-a", "p-antigo-b"]);
  }
  assert.deepEqual(ids(construirAnaliseColheita(colheitas, descartes, { ...filtros, mes: 6 }, plantios).bases.plantios), ["p-novo-a", "p-novo-b"]);
  for (const filtro of [{ cultura: "statice" }, { estufa: 5 }, { ciclo: "ciclo-inexistente" }, { mes: 2 }]) {
    assert.deepEqual(construirAnaliseColheita(colheitas, descartes, { ...filtros, ...filtro }, plantios).bases.plantios, []);
  }
  assert.deepEqual(construirAnaliseColheita([], descartes, filtros, plantios).bases.plantios, [], "Descarte sozinho não associa plantio à base de colheitas");
});
await check("raw original percorre análise e XLSX sem normalização ou perda de campos", async () => {
  const workbook = await recarregar({ ...analise, ciclosPrimeiraColheita: construirCiclosPrimeiraColheita(plantios, colheitas, filtros) });
  for (const [aba, registros] of [["Base Colheitas", analise.bases.colheitas], ["Base Descartes", analise.bases.descartes], ["Base Plantios", analise.bases.plantios]]) {
    const sheet = workbook.getWorksheet(aba);
    assert.equal(linhas(sheet).length, registros.length);
    for (const registro of registros) {
      const row = achar(sheet, "ID", registro.id);
      assert.ok(row);
      assert.deepEqual(original(sheet, row), registro);
      if (aba === "Base Colheitas") assert.equal(valor(sheet, row, "Hastes"), getHastesColheita(registro));
    }
  }
  const sheet = workbook.getWorksheet("Base Colheitas");
  const row = achar(sheet, "ID", "0001");
  assert.equal(valor(sheet, row, "Hastes registradas"), 0);
  assert.equal(valor(sheet, row, "Pressas registradas"), 0);
  assert.equal(valor(sheet, row, "Hastes"), 105);
  assert.equal(original(sheet, row).semana, 999, "Campo original não é corrigido para ISO");
  assert.equal(valor(sheet, achar(sheet, "ID", "legado"), "Hastes"), 80);
});
await check("participação mensal sem denominador é null; mês vazio com total positivo é zero", async () => {
  for (const entrada of [construirAnaliseColheita([], [], filtros, plantios), construirAnaliseColheita([], descartes, filtros, plantios), construirAnaliseColheita([{ ...local, id: "zero", data_colheita: "2026-01-01", variedade: "ABBEY", hastes: 0 }], [], filtros, plantios)]) {
    assert.equal(entrada.resumo.hastes_colhidas, 0);
    assert.ok(entrada.porMes.every((r) => r.participacao_anual_pct === null));
    const sheet = (await recarregar(entrada)).getWorksheet("Produtividade Mensal");
    assert.ok(linhas(sheet).every((row) => valor(sheet, row, "% do ano") === null));
  }
  const mensal = (await recarregar(analise)).getWorksheet("Produtividade Mensal");
  assert.equal(analise.porMes[1].participacao_anual_pct, 0);
  assert.equal(valor(mensal, achar(mensal, "Mês nº", 2), "% do ano"), 0);
  assert.equal(analise.porMes.reduce((s, r) => s + r.hastes_colhidas, 0), analise.resumo.hastes_colhidas);
});

// A própria página é executada com hooks mínimos e dependências UI/API mockadas.
// Somente construirWorkbookDadosColheita real grava bytes em memória no export mock.
const chaveHarness = "__revisaoExcelHarness";
const harness = {
  estados: [], refs: [], cursor: 0, refCursor: 0, efeitos: [], primeiroRender: true,
  leiturasBrutas: 0, leiturasNormalizadas: 0, exportacoes: [], workbooks: [], mensagens: [],
  useState(inicial) {
    const i = this.cursor++;
    if (!(i in this.estados)) this.estados[i] = typeof inicial === "function" ? inicial() : inicial;
    return [this.estados[i], (valorNovo) => { this.estados[i] = typeof valorNovo === "function" ? valorNovo(this.estados[i]) : valorNovo; }];
  },
  useRef(inicial) { const i = this.refCursor++; if (!(i in this.refs)) this.refs[i] = { current: inicial }; return this.refs[i]; },
  async listAllRaw() { this.leiturasBrutas += 1; return colheitas; },
  async listAll() { this.leiturasNormalizadas += 1; throw new Error("A página não deve usar leitura normalizada"); },
  async exportar(entrada) { this.exportacoes.push(entrada); this.workbooks.push(await recarregar(entrada)); },
};
globalThis[chaveHarness] = harness;
const h = `globalThis.${chaveHarness}`;
const mocks = {
  "react": `export const useState = (v) => ${h}.useState(v); export const useRef = (v) => ${h}.useRef(v); export const useMemo = (fn) => fn(); export const useEffect = (fn) => { if (${h}.primeiroRender) ${h}.efeitos.push(fn); };`,
  "react/jsx-runtime": 'export const jsx = (type, props) => ({ type, props }); export const jsxs = jsx; export const Fragment = "Fragment";',
  "sonner": `export const toast = Object.fromEntries(["success", "warning", "error"].map((nome) => [nome, (texto) => ${h}.mensagens.push({ nome, texto })]));`,
  "lucide-react": 'export const BarChart3="BarChart3", Download="Download", RefreshCw="RefreshCw", AlertTriangle="AlertTriangle", Scissors="Scissors", Trash2="Trash2", Ruler="Ruler", CalendarDays="CalendarDays";',
  "recharts": 'export const BarChart="BarChart", Bar="Bar", CartesianGrid="CartesianGrid", ResponsiveContainer="ResponsiveContainer", Tooltip="Tooltip", XAxis="XAxis", YAxis="YAxis", LineChart="LineChart", Line="Line", Legend="Legend";',
  "@/components/ui/card": 'export const Card="Card", CardContent="CardContent", CardHeader="CardHeader", CardTitle="CardTitle";',
  "@/components/ui/tabs": 'export const Tabs="Tabs", TabsContent="TabsContent", TabsList="TabsList", TabsTrigger="TabsTrigger";',
  "@/components/ui/select": 'export const Select="Select", SelectContent="SelectContent", SelectItem="SelectItem", SelectTrigger="SelectTrigger", SelectValue="SelectValue";',
  "@/api/supabaseClient": `export const colheitasAPI={listAllRaw:()=>${h}.listAllRaw(),listAll:()=>${h}.listAll()}; export const descartesAPI={listAll:async()=>${h}.descartes}; export const plantiosAPI={listAll:async()=>${h}.plantios}; export const obterStatusLeitura=()=>({origem:"supabase"});`,
  "@/lib/exportarDadosColheitaExcel": `export const exportarDadosColheitaExcel=(entrada)=>${h}.exportar(entrada);`,
};
harness.descartes = descartes;
harness.plantios = plantios;
try {
  const paginaBundle = await esbuild.build({
    ...opcoesBundle, entryPoints: [path.join(raiz, "src/pages/DadosColheita.jsx")], jsx: "automatic",
    plugins: [{ name: "pagina-sem-api-real", setup(b) {
      b.onResolve({ filter: /.*/ }, (args) => {
        if (Object.hasOwn(mocks, args.path)) return { path: args.path, namespace: "revisao-excel-mock" };
        if (/supabase|(?:^|\/)api\//i.test(args.path)) return { errors: [{ text: `API real proibida: ${args.path}` }] };
        if (args.path.startsWith("@/")) return { path: path.join(raiz, "src", args.path.slice(2) + ".js") };
        return undefined;
      });
      b.onLoad({ filter: /.*/, namespace: "revisao-excel-mock" }, (args) => ({ contents: mocks[args.path], loader: "js" }));
    } }],
  });
  assert.ok(Object.keys(paginaBundle.metafile.inputs).every((arquivo) => !arquivo.endsWith("src/api/supabaseClient.js")), "Cliente real nunca incluído no bundle da página");
  const DadosColheita = executarBundle(paginaBundle).default;
  const render = () => { harness.cursor = 0; harness.refCursor = 0; return DadosColheita(); };
  function localizar(arvore, predicado) {
    if (Array.isArray(arvore)) { for (const filho of arvore) { const resultado = localizar(filho, predicado); if (resultado) return resultado; } return null; }
    if (!arvore || typeof arvore !== "object") return null;
    return predicado(arvore) ? arvore : localizar(arvore.props?.children, predicado);
  }
  await check("página carrega mock bruto e exporta análise/workbook preservando originais", async () => {
    render();
    harness.primeiroRender = false;
    harness.estados[0] = "2026"; harness.estados[1] = "2026";
    const limpezas = harness.efeitos.map((fn) => fn());
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(harness.leiturasBrutas, 1);
    assert.equal(harness.leiturasNormalizadas, 0);
    const arvore = render();
    const exportar = localizar(arvore, (item) => item.type === "button" && Array.isArray(item.props.children) && item.props.children.includes("Exportar Excel"));
    assert.ok(exportar); assert.equal(exportar.props.disabled, false);
    await exportar.props.onClick();
    assert.equal(harness.exportacoes.length, 1, "Exportação da página concluída");
    const entrada = harness.exportacoes[0];
    assert.deepEqual(entrada.bases.colheitas, analise.bases.colheitas);
    assert.equal(entrada.bases.colheitas[0], colheitas[0], "Página conserva a referência bruta");
    assert.equal(entrada.resumo.hastes_colhidas, 772);
    assert.deepEqual(harness.workbooks[0].worksheets.map((s) => s.name), [...abas, "Produtividade por Pé", "Base Pés Estufa 2"], "Abas opcionais intactas");
    const base = harness.workbooks[0].getWorksheet("Base Colheitas");
    assert.deepEqual(original(base, achar(base, "ID", "0001")), colheitas[0]);
    harness.limpezas = limpezas;
  });
  await check("seletor real da página filtra ciclo, mantém opções amplas e exporta só sua base", async () => {
    for (const [id, esperados, hastes] of [[cicloAntigo, ["p-antigo-a", "p-antigo-b"], 220], [cicloNovo, ["p-novo-a", "p-novo-b"], 200]]) {
      let arvore = render();
      const seletor = localizar(arvore, (item) => item.props?.titulo === "Ciclo de plantio (Crisântemo / Girassol)");
      assert.ok(seletor);
      const opcoes = seletor.props.opcoes;
      seletor.props.onChange(id);
      arvore = render();
      assert.deepEqual(localizar(arvore, (item) => item.props?.titulo === seletor.props.titulo).props.opcoes, opcoes);
      const botao = localizar(arvore, (item) => item.type === "button" && Array.isArray(item.props.children) && item.props.children.includes("Exportar Excel"));
      await botao.props.onClick();
      const entrada = harness.exportacoes.at(-1);
      assert.equal(entrada.filtros.ciclo, id);
      assert.equal(entrada.resumo.hastes_colhidas, hastes);
      assert.deepEqual(ids(entrada.bases.plantios), esperados);
      assert.equal(entrada.ciclosPrimeiraColheita.ciclos.length, 1);
      const sheet = harness.workbooks.at(-1).getWorksheet("Base Plantios");
      assert.deepEqual(linhas(sheet).map((row) => original(sheet, row).id).sort(), esperados);
    }
    assert.ok(harness.mensagens.every((item) => item.nome === "success"), "Sem erros silenciosos no export mock");
    harness.limpezas.forEach((fn) => fn?.());
  });
} finally {
  delete globalThis[chaveHarness];
}
await check("entradas congeladas e originais intactos após página, filtros e Excel", () => {
  assert.equal(JSON.stringify({ colheitas, descartes, plantios, filtros }), antes);
});
console.log(`${testes} testes passaram. Mocks em memória: bruto -> página -> análise -> workbook -> recarga XLSX; 12 abas e opcionais preservadas. Sem API real, Supabase, credenciais, rede, DOM ou escrita de dados.`);
