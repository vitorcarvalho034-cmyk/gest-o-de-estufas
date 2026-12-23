import moment from "moment";
import ExcelJS from "exceljs";
import { classificarCultura, nomeCultura, origemRegistro } from "@/lib/dadosColheita";
import { getHastesColheita } from "@/lib/colheitaHastes";

const VERDE = "0F5132";
const VERDE_CLARO = "DDF4E6";
const CINZA = "F3F5F4";
const VERMELHO_CLARO = "FCE7E7";
const BRANCO = "FFFFFF";
const LIMITE_TEXTO = 30000; // Excel aceita no máximo 32.767 caracteres por célula.
const CRITERIO_METRICAS = "Célula em branco = dado não fornecido ou indicador sem denominador válido. Área: somente ciclos de crisântemo com plantio associado, proporcional à quantidade da variedade no canteiro. Hastes/m² usa somente hastes com área; colhido/plantado usa somente hastes associadas. Pés não são inferidos. Áreas, plantado, canteiros e ciclos de grupos não devem ser somados entre períodos; razões não são médias simples.";
const lista = (valor) => Array.isArray(valor) ? valor : [];
const numero = (valor) => {
  if (valor == null || valor === "") return null;
  const convertido = Number(valor);
  return Number.isFinite(convertido) ? convertido : null;
};
const percentual = (valor) => {
  const convertido = numero(valor);
  return convertido == null ? null : convertido / 100;
};
const culturaRegistro = (registro) => nomeCultura(classificarCultura(registro));
const culturaLinha = (linha) => nomeCultura(linha.cultura || classificarCultura(linha));
const idRegistro = (registro) => registro.id == null ? null : String(registro.id);

function valorCelula(valor) {
  if (valor == null) return null;
  if (typeof valor === "number") return Number.isFinite(valor) ? valor : null;
  if (typeof valor === "boolean" || valor instanceof Date) return valor;
  const texto = typeof valor === "object" ? JSON.stringify(valor) : String(valor);
  // O JSON original completo é preservado separadamente nas bases/validações.
  return texto.length > LIMITE_TEXTO ? `${texto.slice(0, LIMITE_TEXTO)}…` : texto;
}

function colunaExcel(numeroColuna) {
  let resultado = "";
  let valor = numeroColuna;
  while (valor > 0) {
    const resto = (valor - 1) % 26;
    resultado = String.fromCharCode(65 + resto) + resultado;
    valor = Math.floor((valor - 1) / 26);
  }
  return resultado;
}

function estilizarCabecalho(linha) {
  linha.height = 38;
  linha.eachCell((celula) => {
    celula.font = { bold: true, color: { argb: BRANCO }, size: 10 };
    celula.fill = { type: "pattern", pattern: "solid", fgColor: { argb: VERDE } };
    celula.alignment = { vertical: "middle", horizontal: "center", wrapText: true };
    celula.border = { bottom: { style: "thin", color: { argb: "9EB7A9" } } };
  });
}

function criarCabecalhoRelatorio(planilha, titulo, subtitulo, colunas) {
  const ultimaColuna = colunaExcel(colunas);
  planilha.mergeCells(`A1:${ultimaColuna}1`);
  const tituloCelula = planilha.getCell("A1");
  tituloCelula.value = titulo;
  tituloCelula.font = { bold: true, size: 16, color: { argb: BRANCO } };
  tituloCelula.fill = { type: "pattern", pattern: "solid", fgColor: { argb: VERDE } };
  tituloCelula.alignment = { vertical: "middle" };
  planilha.getRow(1).height = 30;
  planilha.mergeCells(`A2:${ultimaColuna}2`);
  planilha.getCell("A2").value = subtitulo;
  planilha.getCell("A2").font = { italic: true, color: { argb: "4B5D53" }, size: 10 };
  planilha.getCell("A2").alignment = { vertical: "middle", wrapText: true };
  planilha.getRow(2).height = 32;
  planilha.getRow(3).height = 7;
}

function adicionarRodape(planilha, linha, texto, colunas) {
  planilha.mergeCells(`A${linha}:${colunaExcel(colunas)}${linha}`);
  const celula = planilha.getCell(`A${linha}`);
  celula.value = texto;
  celula.font = { italic: true, size: 9, color: { argb: "53635B" } };
  celula.fill = { type: "pattern", pattern: "solid", fgColor: { argb: VERDE_CLARO } };
  celula.alignment = { wrapText: true, vertical: "middle" };
  planilha.getRow(linha).height = colunas <= 3 ? 76 : 46;
}

const coluna = (titulo, chave, tipo = "texto", largura = 18, obter) => ({ titulo, chave, tipo, largura, obter });
const METRICAS = [
  coluna("Hastes colhidas", "hastes_colhidas", "numero"),
  coluna("Hastes descartadas", "hastes_descartadas", "numero", 20),
  coluna("Cestos", "cestos", "numero", 12),
  coluna("Canteiros", "canteiros", "numero", 12),
  coluna("Ciclos", "ciclos", "numero", 12),
  coluna("Plantado associado", "plantado", "numero", 20),
  coluna("Área (m²)", "area_m2", "decimal", 15),
  coluna("Hastes associadas", "hastes_associadas", "numero", 20),
  coluna("Hastes com área", "hastes_com_area", "numero", 19),
  coluna("Hastes/m²", "produtividade_m2", "decimal", 16),
  coluna("Colhido/plantado", "colhido_plantado_pct", "percentual", 19),
  coluna("Hastes/pé", "produtividade_pe", "decimal", 16),
  coluna("Aproveitamento", "aproveitamento_pct", "percentual", 18),
  coluna("Descarte", "descarte_pct", "percentual", 14),
  coluna("Registros de colheita", "registros_colheita", "numero", 22),
  coluna("Registros de descarte", "registros_descarte", "numero", 22),
];
const metrica = (chave, titulo) => {
  const definicao = METRICAS.find((item) => item.chave === chave);
  return titulo ? { ...definicao, titulo } : definicao;
};
function comMetricas(colunas) {
  const chaves = new Set(colunas.map((item) => item.chave));
  return [...colunas, ...METRICAS.filter((item) => !chaves.has(item.chave))];
}

function criarTabela(workbook, nome, titulo, contexto, colunas, registros, rodape) {
  const planilha = workbook.addWorksheet(nome, { views: [{ showGridLines: false }] });
  criarCabecalhoRelatorio(planilha, titulo, contexto, colunas.length);
  planilha.getRow(5).values = colunas.map((item) => item.titulo);
  estilizarCabecalho(planilha.getRow(5));
  registros.forEach((registro, index) => {
    const linha = planilha.getRow(index + 6);
    colunas.forEach((item, colunaIndex) => {
      const original = item.obter ? item.obter(registro) : registro[item.chave];
      const celula = linha.getCell(colunaIndex + 1);
      celula.value = item.tipo === "percentual" ? percentual(original)
        : ["numero", "decimal"].includes(item.tipo) ? numero(original) : valorCelula(original);
      celula.alignment = { vertical: "middle", horizontal: item.tipo === "texto" ? "left" : "right" };
      celula.border = { bottom: { style: "hair", color: { argb: "D7E1DA" } } };
      if (index % 2 === 0) celula.fill = { type: "pattern", pattern: "solid", fgColor: { argb: CINZA } };
    });
  });
  colunas.forEach((item, index) => {
    const excelColuna = planilha.getColumn(index + 1);
    excelColuna.width = item.largura;
    if (item.tipo === "percentual") excelColuna.numFmt = "0.0%";
    if (item.tipo === "decimal") excelColuna.numFmt = "#,##0.00";
    if (item.tipo === "numero") excelColuna.numFmt = "#,##0.##";
  });
  planilha.autoFilter = { from: { row: 5, column: 1 }, to: { row: Math.max(5, 5 + registros.length), column: colunas.length } };
  planilha.views = [{ state: "frozen", ySplit: 5, showGridLines: false }];
  if (rodape) adicionarRodape(planilha, registros.length + 7, rodape, colunas.length);
  return planilha;
}

function filtroTexto(filtros = {}) {
  const todos = (valor) => valor == null || valor === "" || valor === "all";
  const selecaoSemanas = filtros.semanas ?? filtros.semana;
  const semanas = (Array.isArray(selecaoSemanas) ? selecaoSemanas : [selecaoSemanas]).filter((valor) => !todos(valor));
  const mes = todos(filtros.mes) ? "todos os meses" : `mês ${filtros.mes}`;
  const cultura = todos(filtros.cultura) ? "todas as culturas" : nomeCultura(filtros.cultura);
  return [
    todos(filtros.ano) ? "todos os anos" : `Ano ${filtros.ano}`,
    semanas.length ? `semanas ${semanas.join(", ")}` : "todas as semanas",
    mes, cultura,
    todos(filtros.estufa) ? "todas as estufas" : `Estufa ${filtros.estufa}`,
    todos(filtros.local) ? "todos os locais" : `local ${filtros.local}`,
    todos(filtros.ciclo) ? "todos os ciclos" : `ciclo ${filtros.ciclo}`,
    todos(filtros.variedade) ? "todas as variedades" : `variedade ${filtros.variedade}`,
  ].join(" · ");
}

function semanaData(data, formato = "WW") {
  const valor = typeof data === "string" ? moment(data, "YYYY-MM-DD", true) : null;
  if (!valor?.isValid()) return null;
  return formato === "WW" ? valor.isoWeek() : valor.format(formato);
}

// Concatene as partes, na ordem das colunas, para reconstruir o registro original.
// Não normalizamos o objeto: campos desconhecidos, zeros, nulos e estruturas são preservados.
function colunasJson(registros, obterRegistro = (registro) => registro) {
  const cache = new Map();
  let partes = 1;
  registros.forEach((registro) => {
    const texto = JSON.stringify(obterRegistro(registro));
    const trechos = [];
    let inicio = 0;
    while (inicio < texto.length) {
      let fim = Math.min(inicio + LIMITE_TEXTO, texto.length);
      const ultimo = texto.charCodeAt(fim - 1);
      // Não separar o par UTF-16 de caracteres fora do BMP entre células.
      if (fim < texto.length && ultimo >= 0xD800 && ultimo <= 0xDBFF) fim -= 1;
      trechos.push(texto.slice(inicio, fim));
      inicio = fim;
    }
    cache.set(registro, trechos);
    partes = Math.max(partes, trechos.length);
  });
  return Array.from({ length: partes }, (_, index) => coluna(
    partes === 1 ? "Registro original (JSON)" : `Registro original (JSON) ${index + 1}/${partes}`,
    `__json_${index}`, "texto", 48,
    (registro) => cache.get(registro)?.[index] || null,
  ));
}

function colunasBase(data) {
  return [
    coluna("Data", data, "texto", 15),
    coluna("Semana", "semana", "numero", 12, (r) => r.semana ?? semanaData(r[data])),
    coluna("Estufa", "estufa", "texto", 12), coluna("Lado", "lado", "texto", 16),
    coluna("Vão", "vao", "texto", 10), coluna("Canteiro", "canteiro", "texto", 12),
    coluna("Variedade", "variedade", "texto", 30),
  ];
}
const COLUNAS_ORIGEM = [
  coluna("Origem", "__origem", "texto", 30, origemRegistro),
  coluna("Cultura", "__cultura", "texto", 20, culturaRegistro),
];
const RODAPE_BASE = "Bases preservam IDs e campos originais em JSON (concatene as partes, se houver). Valores de exibição longos podem ser abreviados; o JSON permanece completo. Hastes da colheita usam getHastesColheita, incluindo pressas legadas, conversão de cestos e avulsas. Campos não fornecidos permanecem em branco.";

/** Constrói o workbook em memória, sem Blob, DOM, download ou escrita de dados. */
export function construirWorkbookDadosColheita(analise = {}) {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Flores da Terra";
  workbook.created = new Date();
  workbook.modified = new Date();
  workbook.title = "Dados de Colheita e Produtividade — Flores da Terra";
  workbook.subject = "Produtividade, descarte e histórico de colheitas";
  const contexto = filtroTexto(analise.filtros);
  const r = analise.resumo || {};
  const indicadores = [
    ["Hastes colhidas", r.hastes_colhidas, "Soma de getHastesColheita dos registros classificados no filtro selecionado.", "numero"],
    ["Hastes descartadas", r.hastes_descartadas, "Soma da quantidade dos descartes classificados, em hastes.", "numero"],
    ["Cestos", r.cestos, "Total de cestos lançados nas colheitas do período.", "numero"],
    ["Área efetiva (m²)", r.area_m2, "Área dos ciclos de crisântemo associados, proporcional ao plantado de cada variedade no canteiro; branco quando indisponível.", "decimal"],
    ["Produtividade (hastes/m²)", r.produtividade_m2, "Hastes com área associada ÷ área efetiva; branco sem área válida.", "decimal"],
    ["Aproveitamento (%)", r.aproveitamento_pct, "Hastes colhidas ÷ (colhidas + descartadas); branco sem total válido.", "percentual"],
    ["Taxa de descarte (%)", r.descarte_pct, "Hastes descartadas ÷ (colhidas + descartadas); branco sem total válido.", "percentual"],
    ["Registros de colheita", r.registros_colheita, "Quantidade de lançamentos considerados.", "numero"],
    ["Registros de descarte", r.registros_descarte, "Quantidade de lançamentos considerados.", "numero"],
    ["Canteiros", r.canteiros, "Locais únicos com identificação completa nas colheitas.", "numero"],
    ["Ciclos", r.ciclos, "Ciclos de plantio associados às colheitas.", "numero"],
    ["Plantado associado", r.plantado, "Quantidade plantada nos ciclos associados; não representa todo o cadastro de plantios.", "numero"],
    ["Hastes associadas", r.hastes_associadas, "Hastes com ciclo associado de quantidade plantada positiva.", "numero"],
    ["Hastes com área", r.hastes_com_area, "Hastes com ciclo associado de área positiva.", "numero"],
    ["Colhido/plantado (%)", r.colhido_plantado_pct, "Hastes associadas ÷ plantado associado; branco sem plantado válido.", "percentual"],
    ["Produtividade (hastes/pé)", r.produtividade_pe, "Não inferido: exige cadastro confirmado de pés; branco quando não fornecido.", "decimal"],
  ].map(([indicador, valor, criterio, tipo]) => ({ indicador, valor, criterio, tipo }));
  const resumo = criarTabela(workbook, "Resumo Executivo", "Flores da Terra — Dados de Colheita",
    `${contexto} · Gerado em ${moment().format("DD/MM/YYYY [às] HH:mm")}`,
    [coluna("Indicador", "indicador", "texto", 36), coluna("Valor", "valor", "texto", 20), coluna("Critério de cálculo", "criterio", "texto", 88)],
    indicadores, `Escopo: culturas classificadas pelo engine no filtro selecionado. ${CRITERIO_METRICAS}`);
  indicadores.forEach((item, index) => {
    const celula = resumo.getCell(index + 6, 2);
    celula.value = item.tipo === "percentual" ? percentual(item.valor) : numero(item.valor);
    celula.numFmt = item.tipo === "percentual" ? "0.0%" : item.tipo === "decimal" ? "#,##0.00" : "#,##0.##";
    celula.alignment = { vertical: "middle", horizontal: "right" };
    resumo.getCell(index + 6, 3).alignment = { vertical: "middle", wrapText: true };
    resumo.getRow(index + 6).height = 32;
  });

  criarTabela(workbook, "Produtividade por Variedade", "Produtividade por Variedade e Cultura", contexto,
    comMetricas([
      coluna("Variedade", "variedade", "texto", 30), coluna("Cultura", "cultura", "texto", 20, culturaLinha),
      metrica("ciclos"), metrica("hastes_colhidas"), metrica("hastes_descartadas"), metrica("cestos"), metrica("canteiros"),
      metrica("area_m2"), metrica("produtividade_m2"), metrica("aproveitamento_pct"), metrica("descarte_pct"),
      coluna("Semanas com colheita", "semanas", "numero", 22),
    ]), lista(analise.porVariedade), CRITERIO_METRICAS);
  criarTabela(workbook, "Produtividade Mensal", "Produtividade por Mês", `${contexto} · Comparativo do ano selecionado`,
    comMetricas([
      coluna("Mês nº", "mes_numero", "numero", 12), coluna("Mês", "mes", "texto", 16),
      metrica("hastes_colhidas"), metrica("hastes_descartadas"), metrica("cestos"), metrica("canteiros"), metrica("area_m2"),
      metrica("produtividade_m2"), metrica("aproveitamento_pct"), coluna("% do ano", "participacao_anual_pct", "percentual", 16),
    ]), lista(analise.porMes), `Participação anual: hastes do mês ÷ hastes totais da análise selecionada. ${CRITERIO_METRICAS}`);
  criarTabela(workbook, "Colheita por Dia", "Colheita por Dia da Semana", contexto,
    comMetricas([
      coluna("Dia nº", "numero", "numero", 12), coluna("Dia da semana", "nome", "texto", 24),
      metrica("hastes_colhidas"), metrica("cestos"), coluna("Registros", "registros", "numero", 15),
    ]), lista(analise.porDiaSemana), `Agrupamento de colheitas por dia da semana; descartes não integram este agrupamento. ${CRITERIO_METRICAS}`);

  const ciclos = analise.ciclosPrimeiraColheita || {};
  criarTabela(workbook, "Ciclo Médio", "Ciclo Médio até a Primeira Colheita", `${contexto} · Crisântemo e Girassol`, [
    coluna("Variedade", "variedade", "texto", 30), coluna("Ciclos analisados", "ciclos_analisados", "numero", 20),
    coluna("Média (dias)", "media_dias", "decimal"), coluna("Semanas completas", "media_semanas_completas", "numero", 22),
    coluna("Dias restantes", "media_dias_restantes", "decimal"), coluna("Média (semanas)", "media_semanas", "decimal", 20),
    coluna("Menor ciclo (dias)", "menor_ciclo", "numero", 22), coluna("Maior ciclo (dias)", "maior_ciclo", "numero", 22),
    coluna("Cultura", "cultura", "texto", 20, culturaLinha),
  ], lista(ciclos.porVariedade), "Ciclo = primeira colheita associada ao mesmo canteiro e variedade menos a data do plantio. Registros sem associação segura ficam fora da média. Dados fornecidos pelo engine, sem recálculo no Excel.");
  criarTabela(workbook, "Ciclos Individuais", "Ciclos Individuais até a Primeira Colheita", `${contexto} · Base auditável do ciclo médio`, [
    coluna("Variedade", "variedade", "texto", 30), coluna("Data plantio", "data_plantio", "texto", 16),
    coluna("Primeira colheita", "data_primeira_colheita", "texto", 20), coluna("Semana da colheita", "semana_primeira_colheita", "numero", 22),
    coluna("Estufa", "estufa", "texto", 12), coluna("Lado", "lado", "texto", 16), coluna("Vão", "vao", "texto", 10),
    coluna("Canteiro", "canteiro", "texto", 12), coluna("Ciclo (dias)", "dias", "numero", 16),
    coluna("ID", "id", "texto", 38, idRegistro), ...COLUNAS_ORIGEM,
    coluna("Plantado associado", "quantidade", "numero", 22), coluna("Área (m²)", "area_m2", "decimal", 16),
    ...colunasJson(lista(ciclos.ciclos)),
  ], lista(ciclos.ciclos), RODAPE_BASE);

  const bases = analise.bases || {};
  const colheitas = lista(bases.colheitas);
  criarTabela(workbook, "Base Colheitas", "Base Auditável — Colheitas", `${contexto} · Dados que compõem os cálculos`, [
    ...colunasBase("data_colheita"), coluna("Destino", "destino", "texto", 20), coluna("Cestos", "cestos", "numero", 12),
    coluna("Hastes", "__hastes", "numero", 18, getHastesColheita), coluna("Hastes avulsas", "hastes_avulsas", "numero", 20),
    coluna("ID", "id", "texto", 38, idRegistro), ...COLUNAS_ORIGEM,
    coluna("Hastes registradas", "hastes", "numero", 22), coluna("Pressas registradas", "pressas", "numero", 22),
    coluna("Semana ISO", "__semana_iso", "texto", 16, (r) => semanaData(r.data_colheita, "GGGG-WW")),
    ...colunasJson(colheitas),
  ], colheitas, RODAPE_BASE);
  const descartes = lista(bases.descartes);
  criarTabela(workbook, "Base Descartes", "Base Auditável — Descartes", `${contexto} · Unidade: hastes descartadas`, [
    ...colunasBase("data_descarte"), coluna("Motivo", "motivo", "texto", 24), coluna("Hastes descartadas", "quantidade", "numero", 22),
    coluna("Observação", "observacao", "texto", 38), coluna("ID", "id", "texto", 38, idRegistro), ...COLUNAS_ORIGEM,
    coluna("Semana ISO", "__semana_iso", "texto", 16, (r) => semanaData(r.data_descarte, "GGGG-WW")), ...colunasJson(descartes),
  ], descartes, RODAPE_BASE);

  const validacoes = analise.validacoes || {};
  const avisos = [
    ...lista(validacoes.colheitas_nao_classificadas).map((registro) => ({ tipo: "Colheita não classificada", registro, data: registro.data_colheita })),
    ...lista(validacoes.descartes_nao_classificados).map((registro) => ({ tipo: "Descarte não classificado", registro, data: registro.data_descarte })),
    ...lista(validacoes.colheitas_sem_plantio).map((registro) => ({ tipo: "Colheita sem plantio", registro, data: registro.data_colheita })),
    ...lista(validacoes.datas_invalidas).map((registro) => ({ tipo: `Data inválida — ${registro.tipo || "Registro"}`, registro, data: registro.data_colheita ?? registro.data_descarte })),
  ];
  const validacao = criarTabela(workbook, "Validações", "Validações de Qualidade", `${contexto} · Classificação, associação e datas`, [
    coluna("Tipo", "tipo", "texto", 32), coluna("Data", "data", "texto", 16),
    ...["variedade", "estufa", "lado", "vao", "canteiro", "id"].map((chave, index) => coluna(
      ["Variedade", "Estufa", "Lado", "Vão", "Canteiro", "ID"][index], chave, "texto", chave === "id" ? 38 : chave === "variedade" ? 30 : 16,
      (r) => chave === "id" ? idRegistro(r.registro) : r.registro[chave],
    )),
    coluna("Origem", "__origem", "texto", 30, (r) => origemRegistro(r.registro)),
    coluna("Cultura", "__cultura", "texto", 20, (r) => culturaRegistro(r.registro)),
    ...colunasJson(avisos, (r) => r.registro),
  ], avisos, "As quatro categorias do engine são preservadas. Um registro pode aparecer em mais de uma categoria. Datas inválidas podem estar fora do filtro temporal, pois não podem ser enquadradas. JSON conserva o registro auditável; nenhuma correção é gravada.");
  avisos.forEach((_, index) => validacao.getRow(index + 6).eachCell((celula) => {
    celula.fill = { type: "pattern", pattern: "solid", fgColor: { argb: VERMELHO_CLARO } };
  }));

  criarTabela(workbook, "Produtividade Semanal", "Produtividade por Semana ISO", contexto,
    comMetricas([coluna("Semana ISO", "semana", "texto", 18)]), lista(analise.porSemana), CRITERIO_METRICAS);
  criarTabela(workbook, "Produtividade por Origem", "Produtividade por Origem, Cultura e Variedade", contexto,
    comMetricas([
      coluna("Origem", "origem", "texto", 32), coluna("Cultura", "cultura", "texto", 20, culturaLinha),
      coluna("Variedade", "variedade", "texto", 30),
    ]), lista(analise.porOrigem), CRITERIO_METRICAS);
  const plantios = lista(bases.plantios);
  criarTabela(workbook, "Base Plantios", "Base Auditável — Plantios", `${contexto} · Plantios disponibilizados pelo engine`, [
    ...colunasBase("data_plantio"), coluna("Quantidade plantada", "quantidade", "numero", 24),
    coluna("ID", "id", "texto", 38, idRegistro), ...COLUNAS_ORIGEM,
    coluna("Semana ISO", "__semana_iso", "texto", 16, (r) => semanaData(r.data_plantio, "GGGG-WW")), ...colunasJson(plantios),
  ], plantios, `Não inferimos área ou pés dos plantios. O escopo desta base é o fornecido pelo engine, não todos os plantios cadastrados. ${RODAPE_BASE}`);
  if (analise.analisePorPe) {
    const porPe = analise.analisePorPe;
    const dataBase = moment(porPe.data_base, "YYYY-MM-DD", true).format("DD/MM/YYYY");
    const contextoPorPe = `SEMANA ATUAL ${porPe.semana_referencia} · ${porPe.periodo_inicio} a ${porPe.periodo_fim} · Estufa 2 · Base atual confirmada em ${dataBase}. Não é o total mensal/anual do filtro e não é retroativo. ${porPe.disponivel ? "Análise disponível." : `Análise indisponível: ${porPe.motivo || "filtro ou data incompatível"}.`} Filtros do relatório: ${contexto}`;
    const criterioPorPe = "Valores fornecidos pelo módulo de produtividade por pé, sem recálculo no Excel. Somente Estufa 2, mesmo com filtro de todas as estufas: outras estufas não compõem esta taxa nem sua cobertura; seus volumes permanecem nas 12 abas originais. Hastes/pé = hastes da semana atual nos vãos com base confirmada ÷ pés atuais desses vãos. Cobertura se refere às hastes com base, não à área ou ao número de pés. Sem cálculo por variedade, ciclo ou local da Área 5. A base atual não é aplicada ao histórico nem a meses/anos inteiros. Limonium é parcial: B24 e B25 foram replantados, mas a quantidade não foi informada. Quantidades desconhecidas e taxas indisponíveis ficam em branco, nunca são convertidas para zero. Os m² da Área 5 ainda aguardam cadastro.";
    const produtividade = criarTabela(workbook, "Produtividade por Pé", "Produtividade por Pé — Estufa 2 — SEMANA ATUAL", contextoPorPe, [
      coluna("Cultura", "nome", "texto", 20), coluna("Estufa", "estufa", "numero", 12), coluna("Lado", "lado", "texto", 10),
      coluna("Pés atuais confirmados", "pes_confirmados", "numero", 24),
      coluna("Vãos com quantidade", "vaos_confirmados", "numero", 22), coluna("Vãos sem quantidade", "vaos_pendentes", "numero", 22),
      coluna("Hastes da semana com base", "hastes_com_base", "numero", 26), coluna("Hastes da semana sem base", "hastes_sem_base", "numero", 26),
      coluna("Hastes totais da semana", "hastes_totais", "numero", 24), coluna("Hastes/pé na semana atual", "produtividade_pe", "decimal", 26),
      coluna("Cobertura das hastes", "cobertura_pct", "percentual", 22), coluna("Base parcial", "parcial", "texto", 16, (r) => r.parcial ? "Sim" : "Não"),
      coluna("Semana atual ISO", "__semana", "texto", 20, () => porPe.semana_referencia),
      coluna("Base confirmada em", "__data_base", "texto", 22, () => porPe.data_base),
    ], lista(porPe.porCultura), criterioPorPe);
    const basePes = criarTabela(workbook, "Base Pés Estufa 2", "Base Atual de Pés — Estufa 2", contextoPorPe, [
      coluna("Cultura", "nome", "texto", 20), coluna("Estufa", "estufa", "numero", 12), coluna("Lado", "lado", "texto", 10), coluna("Vão", "vao", "numero", 10),
      coluna("Quantidade atual de pés", "quantidade", "numero", 26), coluna("Variedade de referência da base", "variedade_referencia", "texto", 34),
      coluna("Hastes na semana atual", "hastes_colhidas", "numero", 24), coluna("Hastes/pé na semana atual", "produtividade_pe", "decimal", 26),
      coluna("Situação", "situacao", "texto", 48), coluna("Base confirmada em", "__data_base", "texto", 22, () => porPe.data_base),
      coluna("Semana atual ISO", "__semana", "texto", 20, () => porPe.semana_referencia),
    ], lista(porPe.porVao), `Base completa por vão, com os 31 locais da Estufa 2. Statice A13–A30 já está plantado com quantidades confirmadas. Limonium B18–B30: B24/B25 replantados sem quantidade, células em branco (não zero). Variedade é apenas referência da base, não uma produtividade por variedade. ${criterioPorPe}`);
    [produtividade, basePes].forEach((planilha) => {
      planilha.getRow(2).height = 72;
      planilha.getRow(planilha.rowCount).height = 76;
    });
  }
  return workbook;
}

/** API de download existente, mantida para uso na interface. */
export async function exportarDadosColheitaExcel(analise) {
  const workbook = construirWorkbookDadosColheita(analise);
  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `dados-colheita-produtividade-${analise?.filtros?.ano || "todos"}-${moment().format("YYYYMMDD-HHmm")}.xlsx`;
  try {
    document.body.appendChild(link);
    link.click();
  } finally {
    link.remove();
    URL.revokeObjectURL(url);
  }
}
