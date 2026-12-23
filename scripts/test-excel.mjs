import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { compileFunction } from "node:vm";
import ExcelJS from "exceljs";

// Executar: node scripts/test-excel.mjs
// O bundle e o XLSX ficam somente em memória; não acessa DOM, API ou banco.
const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(path.join(raiz, "package.json"));
let esbuild;
for (const nome of ["esbuild", "vite/node_modules/esbuild"]) {
  try { esbuild = require(nome); break; } catch { /* Tenta o bundler aninhado do Vite. */ }
}
if (!esbuild) throw new Error("esbuild local indisponível; não há instalação automática neste teste.");
const bundle = await esbuild.build({
  stdin: {
    contents: 'export { construirWorkbookDadosColheita, exportarDadosColheitaExcel } from "./src/lib/exportarDadosColheitaExcel.js"; export { construirAnaliseColheita, construirCiclosPrimeiraColheita } from "./src/lib/dadosColheita.js"; export { getHastesColheita } from "./src/lib/colheitaHastes.js";',
    resolveDir: raiz, sourcefile: "test-excel-entry.js", loader: "js",
  },
  bundle: true, platform: "node", format: "cjs", packages: "external", write: false,
  alias: { "@": path.join(raiz, "src") }, logLevel: "silent",
});
const modulo = { exports: {} };
compileFunction(bundle.outputFiles[0].text, ["require", "module", "exports", "__filename", "__dirname"])(
  require, modulo, modulo.exports, path.join(raiz, "scripts/test-excel.cjs"), raiz,
);
const { construirWorkbookDadosColheita, exportarDadosColheitaExcel, construirAnaliseColheita, construirCiclosPrimeiraColheita, getHastesColheita } = modulo.exports;
assert.equal(typeof exportarDadosColheitaExcel, "function", "API existente preservada");
assert.equal(typeof globalThis.document, "undefined", "Teste sem DOM");

const plantios = [
  { id: "plantio-001", data_plantio: "2025-12-01", estufa: 1, lado: "A", vao: 1, canteiro: 1, variedade: "ABBEY", quantidade: 600, lote: "P-2025", extra: { origem_muda: "matriz", validado: false } },
  { id: "plantio-002", data_plantio: "2025-12-01", estufa: 1, lado: "A", vao: 1, canteiro: 1, variedade: "ANASTASIA BODA", quantidade: 400, quantidade_pes: null },
  { id: "plantio-gir", data_plantio: "2025-12-15", estufa: 2, lado: "B", vao: 1, canteiro: 1, variedade: "Girassol", quantidade: 100, extra: [1, "muda"] },
];
const colheitas = [
  { id: "0001", data_colheita: "2026-01-05", estufa: 1, lado: "A", vao: 1, canteiro: 1, variedade: "ABBEY", destino: "Barracão", cestos: 2, hastes: 0, pressas: 0, hastes_avulsas: 5, extra: { etiquetas: ["a", "b"], nulo: null, zero: 0 }, observacao_extra: "campo fora do schema" },
  { id: "legado", data_colheita: "2026-01-06", estufa: 1, lado: "A", vao: 1, canteiro: 1, variedade: "ABBEY", destino: "Mercado", cestos: 9, hastes: 0, pressas: 80, hastes_avulsas: 10, validado: false },
  { id: "misto", data_colheita: "2026-02-02", estufa: 1, lado: "A", vao: 1, canteiro: 1, variedade: "ANASTASIA BODA", destino: "Oferta 80", cestos: 1, hastes_avulsas: 2 },
  { id: "statice", data_colheita: "2026-01-07", estufa: 3, lado: "A", vao: 1, canteiro: 1, variedade: "Sinzii", cestos: 3, hastes_avulsas: 7 },
  { id: "limonium", data_colheita: "2026-01-08", estufa: 3, lado: "B", vao: 1, canteiro: 1, variedade: "Limonium Klara", cestos: 1 },
  { id: "gir", data_colheita: "2026-01-09", estufa: 2, lado: "B", vao: 1, canteiro: 1, variedade: "Girassol", cestos: 1 },
  { id: "gir-area5", data_colheita: "2026-01-10", estufa: 5, lado: "Quadra 2", variedade: "Girassol — Área 5", cestos: 1, comentario: "origem separada" },
  { id: "folha", data_colheita: "2026-01-11", estufa: 5, lado: "Telado", variedade: "Photinia", hastes: 33, campo_enorme: "x".repeat(66000), formula_texto: "=1+1" },
  { id: "sem-plantio", data_colheita: "2026-01-12", estufa: 4, lado: "A", vao: 2, canteiro: 2, variedade: "ABBEY", hastes: 20 },
  { id: "nao-classificada", data_colheita: "2026-01-15", estufa: 1, variedade: "Nova variedade desconhecida", hastes: 999, extra: "preservar" },
  { id: "data-invalida", data_colheita: "2026-02-31", estufa: 1, variedade: "ABBEY", hastes: 888, extra: { problema: "data" } },
];
const folhaUnicode = colheitas.find((registro) => registro.id === "folha");
folhaUnicode.campo_enorme = "";
const marcadorJson = '"campo_enorme":"';
const inicioCampoJson = JSON.stringify(folhaUnicode).indexOf(marcadorJson) + marcadorJson.length;
folhaUnicode.campo_enorme = "x".repeat(29999 - inicioCampoJson) + "🌻" + "y".repeat(37000);
assert.equal(JSON.stringify(folhaUnicode).charCodeAt(29999), 0xD83C, "Par UTF-16 cruza o limite de uma célula");
const descartes = [
  { id: "desc-001", data_descarte: "2026-01-05", estufa: 1, lado: "A", vao: 1, canteiro: 1, variedade: "ABBEY", quantidade: 15, motivo: "Qualidade", extra: ["original", 0], observacao: "checado" },
  { id: "desc-statice", data_descarte: "2026-01-07", estufa: 3, variedade: "Sinzii", quantidade: 5 },
  { id: "desc-fora", data_descarte: "2026-01-16", estufa: 1, variedade: "Outra desconhecida", quantidade: 77, motivo: "a classificar" },
  { id: "desc-data", data_descarte: "inválida", variedade: "Sinzii", quantidade: 11, nota: "validar" },
];
const filtros = { ano: 2026, semana: "all", mes: "all", cultura: "all", estufa: "all", local: "all", ciclo: "all", variedade: "all" };
const analise = construirAnaliseColheita(colheitas, descartes, filtros, plantios);
analise.ciclosPrimeiraColheita = construirCiclosPrimeiraColheita(plantios, colheitas, filtros);
assert.equal(analise.resumo.hastes_colhidas, 587, "Fixture total de hastes");
assert.equal(analise.resumo.hastes_descartadas, 20, "Fixture total descartado");
const snapshot = JSON.stringify(analise);
const workbook = construirWorkbookDadosColheita(analise);
const buffer = await workbook.xlsx.writeBuffer();
assert.ok(buffer.byteLength > 0, "Excel possui bytes");
const recarregado = new ExcelJS.Workbook();
await recarregado.xlsx.load(buffer);
assert.equal(JSON.stringify(analise), snapshot, "Exportador não altera análise nem objetos originais");

const abas = ["Resumo Executivo", "Produtividade por Variedade", "Produtividade Mensal", "Colheita por Dia", "Ciclo Médio", "Ciclos Individuais", "Base Colheitas", "Base Descartes", "Validações", "Produtividade Semanal", "Produtividade por Origem", "Base Plantios"];
assert.deepEqual(recarregado.worksheets.map((sheet) => sheet.name), abas);
function cabecalhos(sheet) { return sheet.getRow(5).values.slice(1); }
function indice(sheet, nome) {
  const index = cabecalhos(sheet).indexOf(nome);
  assert.ok(index >= 0, `Cabeçalho ${nome} existe em ${sheet.name}`);
  return index + 1;
}
function linhas(sheet) {
  const fim = typeof sheet.autoFilter === "string" ? Number(sheet.autoFilter.match(/\d+$/)[0]) : sheet.autoFilter.to.row;
  return Array.from({ length: Math.max(0, fim - 5) }, (_, index) => sheet.getRow(index + 6));
}
function achar(sheet, nome, valor) { return linhas(sheet).find((row) => row.getCell(indice(sheet, nome)).value === valor); }
function valor(sheet, row, nome) { return row.getCell(indice(sheet, nome)).value; }
function jsonOriginal(sheet, row) {
  return JSON.parse(cabecalhos(sheet).map((nome, index) => nome.startsWith("Registro original (JSON)") ? row.getCell(index + 1).value || "" : "").join(""));
}
for (const sheet of recarregado.worksheets) {
  assert.ok(sheet.autoFilter, `Filtro em ${sheet.name}`);
  assert.equal(sheet.views[0].state, "frozen", `Congelamento em ${sheet.name}`);
  assert.equal(sheet.views[0].ySplit, 5);
  assert.equal(sheet.getCell("A5").font.bold, true, `Cabeçalho formatado em ${sheet.name}`);
  sheet.eachRow((row) => row.eachCell((cell) => {
    assert.notEqual(cell.type, ExcelJS.ValueType.Formula, `Nenhuma fórmula inventada em ${sheet.name}/${cell.address}`);
    if (typeof cell.value === "number") assert.ok(Number.isFinite(cell.value));
    if (typeof cell.value === "string") assert.ok(cell.value.length <= 32767, `Limite Excel em ${sheet.name}/${cell.address}`);
  }));
}
const resumo = recarregado.getWorksheet("Resumo Executivo");
for (const [indicador, chave] of [["Hastes colhidas", "hastes_colhidas"], ["Hastes descartadas", "hastes_descartadas"], ["Cestos", "cestos"], ["Área efetiva (m²)", "area_m2"], ["Hastes associadas", "hastes_associadas"], ["Hastes com área", "hastes_com_area"], ["Plantado associado", "plantado"]]) {
  assert.equal(valor(resumo, achar(resumo, "Indicador", indicador), "Valor"), analise.resumo[chave]);
}
assert.equal(valor(resumo, achar(resumo, "Indicador", "Produtividade (hastes/pé)"), "Valor"), null);
const aproveitamento = achar(resumo, "Indicador", "Aproveitamento (%)").getCell(2);
assert.equal(aproveitamento.value, analise.resumo.aproveitamento_pct / 100);
assert.equal(aproveitamento.numFmt, "0.0%");
const chavesMetricas = ["hastes_colhidas", "hastes_descartadas", "cestos", "canteiros", "ciclos", "plantado", "area_m2", "hastes_associadas", "hastes_com_area", "produtividade_m2", "colhido_plantado_pct", "produtividade_pe", "aproveitamento_pct", "descarte_pct", "registros_colheita", "registros_descarte"];
const titulosMetricas = ["Hastes colhidas", "Hastes descartadas", "Cestos", "Canteiros", "Ciclos", "Plantado associado", "Área (m²)", "Hastes associadas", "Hastes com área", "Hastes/m²", "Colhido/plantado", "Hastes/pé", "Aproveitamento", "Descarte", "Registros de colheita", "Registros de descarte"];
for (const [aba, chave] of [["Produtividade por Variedade", "porVariedade"], ["Produtividade Mensal", "porMes"], ["Colheita por Dia", "porDiaSemana"], ["Produtividade Semanal", "porSemana"], ["Produtividade por Origem", "porOrigem"]]) {
  const sheet = recarregado.getWorksheet(aba);
  const rows = linhas(sheet);
  assert.equal(rows.length, analise[chave].length);
  rows.forEach((row, index) => chavesMetricas.forEach((metrica, metricIndex) => {
    const original = analise[chave][index][metrica];
    const esperado = original == null ? null : metrica.endsWith("_pct") ? original / 100 : original;
    assert.equal(valor(sheet, row, titulosMetricas[metricIndex]), esperado, `${aba} / ${index} / ${metrica}`);
    if (metrica.endsWith("_pct")) assert.equal(row.getCell(indice(sheet, titulosMetricas[metricIndex])).numFmt, "0.0%");
  }));
}
const mensal = recarregado.getWorksheet("Produtividade Mensal");
const marco = achar(mensal, "Mês nº", 3);
for (const titulo of ["Área (m²)", "Hastes/m²", "Hastes/pé", "Colhido/plantado", "Aproveitamento", "Descarte"]) assert.equal(valor(mensal, marco, titulo), null, `${titulo} vazio sem denominador`);
assert.equal(valor(mensal, marco, "% do ano"), 0, "Zero fornecido pelo engine é preservado");
linhas(mensal).forEach((row, index) => assert.equal(valor(mensal, row, "% do ano"), analise.porMes[index].participacao_anual_pct / 100));
const semanal = recarregado.getWorksheet("Produtividade Semanal");
linhas(semanal).forEach((row) => assert.match(valor(semanal, row, "Semana ISO"), /^\d{4}-\d{2}$/));
for (const [aba, registros] of [["Base Colheitas", analise.bases.colheitas], ["Base Descartes", analise.bases.descartes], ["Base Plantios", analise.bases.plantios], ["Ciclos Individuais", analise.ciclosPrimeiraColheita.ciclos]]) {
  const sheet = recarregado.getWorksheet(aba);
  assert.equal(linhas(sheet).length, registros.length);
  for (const registro of registros) {
    const row = achar(sheet, "ID", String(registro.id));
    assert.ok(row, `ID ${registro.id} em ${aba}`);
    assert.deepEqual(jsonOriginal(sheet, row), registro, `Todos os campos originais de ${registro.id}`);
  }
}
const baseColheitas = recarregado.getWorksheet("Base Colheitas");
linhas(baseColheitas).forEach((row, index) => assert.equal(valor(baseColheitas, row, "Hastes"), getHastesColheita(analise.bases.colheitas[index])));
assert.equal(valor(baseColheitas, achar(baseColheitas, "ID", "0001"), "Hastes"), 105);
assert.equal(valor(baseColheitas, achar(baseColheitas, "ID", "legado"), "Hastes"), 80);
assert.equal(valor(baseColheitas, achar(baseColheitas, "ID", "statice"), "Cultura"), "Statice");
assert.equal(valor(baseColheitas, achar(baseColheitas, "ID", "gir-area5"), "Origem"), "Área 5 · Quadra 2");
assert.equal(valor(baseColheitas, achar(baseColheitas, "ID", "gir-area5"), "Cultura"), "Girassol");
assert.equal(valor(baseColheitas, achar(baseColheitas, "ID", "folha"), "Cultura"), "Folhagens");
assert.ok(cabecalhos(baseColheitas).filter((nome) => nome.startsWith("Registro original (JSON)")).length >= 3, "JSON grande é dividido sem perda");
const validacao = recarregado.getWorksheet("Validações");
const gruposValidacao = [["Colheita não classificada", "colheitas_nao_classificadas"], ["Descarte não classificado", "descartes_nao_classificados"], ["Colheita sem plantio", "colheitas_sem_plantio"]];
for (const [tipo, chave] of gruposValidacao) {
  const rows = linhas(validacao).filter((row) => valor(validacao, row, "Tipo") === tipo);
  assert.equal(rows.length, analise.validacoes[chave].length);
  rows.forEach((row, index) => assert.deepEqual(jsonOriginal(validacao, row), analise.validacoes[chave][index]));
}
const invalidas = linhas(validacao).filter((row) => valor(validacao, row, "Tipo").startsWith("Data inválida"));
assert.equal(invalidas.length, 2);
invalidas.forEach((row, index) => assert.deepEqual(jsonOriginal(validacao, row), analise.validacoes.datas_invalidas[index]));
assert.equal(linhas(recarregado.getWorksheet("Ciclo Médio")).length, analise.ciclosPrimeiraColheita.porVariedade.length);

// Caso sem área/plantio/pés e sem denominadores: nulo não pode virar zero.
const semArea = construirAnaliseColheita([colheitas.find((r) => r.id === "statice")], [], filtros, []);
semArea.ciclosPrimeiraColheita = { ciclos: [], porVariedade: [] };
const semAreaBuffer = await construirWorkbookDadosColheita(semArea).xlsx.writeBuffer();
const semAreaReload = new ExcelJS.Workbook();
await semAreaReload.xlsx.load(semAreaBuffer);
const semAreaResumo = semAreaReload.getWorksheet("Resumo Executivo");
for (const indicador of ["Área efetiva (m²)", "Produtividade (hastes/m²)", "Colhido/plantado (%)", "Produtividade (hastes/pé)"]) assert.equal(valor(semAreaResumo, achar(semAreaResumo, "Indicador", indicador), "Valor"), null);
const vazio = new ExcelJS.Workbook();
await vazio.xlsx.load(await construirWorkbookDadosColheita().xlsx.writeBuffer());
assert.equal(vazio.worksheets.length, 12, "Análise ausente mantém abas e estrutura");
const resumoVazio = vazio.getWorksheet("Resumo Executivo");
assert.equal(valor(resumoVazio, achar(resumoVazio, "Indicador", "Aproveitamento (%)"), "Valor"), null);
assert.equal(valor(resumoVazio, achar(resumoVazio, "Indicador", "Taxa de descarte (%)"), "Valor"), null);

// Contexto deve abranger todos os filtros, inclusive semanas plurais.
const contextoWorkbook = construirWorkbookDadosColheita({ ...semArea, filtros: { ano: 2026, semanas: [2, 3], mes: 1, cultura: "statice", estufa: 5, local: "Telado", ciclo: "ciclo-x", variedade: "Sinzii" } });
const contexto = contextoWorkbook.getWorksheet("Resumo Executivo").getCell("A2").value;
for (const trecho of ["Ano 2026", "semanas 2, 3", "mês 1", "Statice", "Estufa 5", "local Telado", "ciclo ciclo-x", "variedade Sinzii"]) assert.ok(contexto.includes(trecho), `Contexto contém ${trecho}`);
console.log(`OK: ${abas.length} abas; ${buffer.byteLength} bytes XLSX; recarga, métricas, nulos, percentuais, IDs, culturas/origens, conversão real, JSON completo, filtros e congelamento validados. Sem download, DOM, API ou escrita no banco.`);
