import moment from "moment";
import { LOCAIS_AREA5, VARIEDADES_AREA5, getHastesColheita, isArea5Registro, numeroSeguro } from "./colheitaHastes.js";
import { classificarCultura, nomeCanonicamenteNormalizado } from "./dadosColheita.js";

export const SETORES_AREA5 = LOCAIS_AREA5;
const SEM_LOCAL = "Local não informado";
const lista = (valor) => Array.isArray(valor) ? valor : [];
const chaveTexto = (valor) => String(valor ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().replace(/\s+/g, " ").toLowerCase();
const setoresCanonicos = new Map(SETORES_AREA5.map((setor) => [chaveTexto(setor), setor]));
const variedadesCanonicas = new Map(VARIEDADES_AREA5.map((variedade) => [chaveTexto(variedade), variedade]));
const todos = (valor) => valor == null || chaveTexto(valor) === "" || chaveTexto(valor) === "all";
const localAusente = (valor) => ["", "area 5", "local nao informado"].includes(chaveTexto(valor));

/**
 * Só interpreta locais de registros com Number(estufa) === 5. "Área 5" é a
 * origem genérica, não o setor "Estufa 5". Lado informativo tem precedência
 * sobre local; nomes desconhecidos são devolvidos sem alteração para auditoria.
 */
export function nomeSetorArea5(registro = {}) {
  if (!registro || !isArea5Registro(registro)) return "";
  const valor = !localAusente(registro.lado) ? registro.lado : registro.local;
  if (localAusente(valor)) return SEM_LOCAL;
  return setoresCanonicos.get(chaveTexto(valor)) || String(valor);
}

function nomeVariedade(registro) {
  const nome = nomeCanonicamenteNormalizado(String(registro.variedade ?? "").replace(/\s+/g, " "));
  return variedadesCanonicas.get(chaveTexto(nome)) || nome || "Variedade não informada";
}

function preparar(registros, campoData) {
  return lista(registros).flatMap((registro) => {
    if (!registro || !isArea5Registro(registro)) return [];
    const valor = registro[campoData];
    if (typeof valor !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(valor)) return [];
    const data = moment(valor, "YYYY-MM-DD", true);
    if (!data.isValid()) return [];
    return [{ registro, setor: nomeSetorArea5(registro), variedade: nomeVariedade(registro),
      cultura: classificarCultura(registro), data: valor, ano: data.year(), mes: data.month() + 1,
      semanaNumero: data.isoWeek(), semana: data.format("GGGG-WW") }];
  });
}

// Números filtram a semana ISO em qualquer ano civil selecionado. Chaves
// YYYY-WW (ou YYYY-WWW, por exemplo 2026-W01) também delimitam o ano ISO.
function semanaAtende(item, semanas) {
  const selecao = Array.isArray(semanas) ? semanas : (todos(semanas) ? [] : [semanas]);
  if (!selecao.length) return true;
  return selecao.some((semana) => {
    const texto = String(semana).trim();
    if (/^\d{4}-W?\d{2}$/i.test(texto)) return texto.replace(/w/i, "") === item.semana;
    return /^\d{1,2}$/.test(texto) && Number(texto) === item.semanaNumero;
  });
}

function areaConfirmada(areas, setor) {
  if (!setoresCanonicos.has(chaveTexto(setor)) || !SETORES_AREA5.includes(setor)) return null;
  const valor = areas instanceof Map ? areas.get(setor)
    : (areas && Object.prototype.hasOwnProperty.call(areas, setor) ? areas[setor] : null);
  if (!["number", "string"].includes(typeof valor) || (typeof valor === "string" && !valor.trim())) return null;
  const numero = Number(valor);
  return Number.isFinite(numero) && numero > 0 ? numero : null;
}

function areaDoEscopo(colheitas, descartes, areas) {
  const setores = new Set([...colheitas, ...descartes].map((item) => item.setor));
  if (!setores.size) return null;
  let soma = 0;
  for (const setor of setores) {
    const area = areaConfirmada(areas, setor);
    if (area == null) return null;
    soma += area;
  }
  return Number.isFinite(soma) ? soma : null;
}

function resumir(colheitas, descartes, area_m2, permitirProdutividade) {
  const hastes_colhidas = colheitas.reduce((soma, item) => soma + getHastesColheita(item.registro), 0);
  const hastes_descartadas = descartes.reduce((soma, item) => soma + numeroSeguro(item.registro.quantidade), 0);
  const total = hastes_colhidas + hastes_descartadas;
  return { hastes_colhidas, hastes_descartadas, registros_colheita: colheitas.length,
    registros_descarte: descartes.length, area_m2,
    produtividade_m2: permitirProdutividade && area_m2 != null ? hastes_colhidas / area_m2 : null,
    aproveitamento_pct: total > 0 ? hastes_colhidas / total * 100 : null,
    descarte_pct: total > 0 ? hastes_descartadas / total * 100 : null };
}

function agrupar(colheitas, descartes, chave) {
  const grupos = new Map();
  for (const [tipo, itens] of [["colheitas", colheitas], ["descartes", descartes]]) {
    for (const item of itens) {
      const nome = chave(item);
      if (!grupos.has(nome)) grupos.set(nome, { colheitas: [], descartes: [], primeiro: item });
      grupos.get(nome)[tipo].push(item);
    }
  }
  return grupos;
}

/**
 * Agregação pura, sem API ou escrita. Ano é fornecido pelo chamador; omitido,
 * inclui todos os anos válidos. PorSetor ignora exclusivamente filtros.setor.
 * area_m2 é a área física confirmada dos setores contribuintes, contada uma
 * única vez por linha. Área ausente em qualquer setor (inclusive somente com
 * descarte), setor desconhecido ou sem local impedem produtividade consolidada.
 * Recortes por variedade/cultura nunca atribuem ocupação física às variedades:
 * produtividade é nula nesses recortes; porVariedade sempre tem área/rendimento
 * nulos. Setor conhecido sem registros pode ter rendimento zero se há área real.
 * setoresSemLocal são as linhas não posicionáveis no mapa (ausentes/desconhecidas)
 * de porSetor, no mesmo escopo comparativo que ignora o filtro de setor.
 */
export function construirResumoArea5({ colheitas = [], descartes = [], filtros = {}, areas = {} } = {}) {
  filtros = filtros || {};
  const filtroVariedade = todos(filtros.variedade) ? null : chaveTexto(nomeVariedade({ variedade: filtros.variedade }));
  const filtroCultura = todos(filtros.cultura) ? null : chaveTexto(filtros.cultura);
  const filtroSetor = todos(filtros.setor) ? null : nomeSetorArea5({ estufa: 5, lado: filtros.setor });
  const produtividadeIntegral = filtroVariedade == null && filtroCultura == null;
  const atende = (item) => (todos(filtros.ano) || item.ano === Number(filtros.ano))
    && (todos(filtros.mes) || item.mes === Number(filtros.mes))
    && semanaAtende(item, filtros.semanas)
    && (filtroVariedade == null || chaveTexto(item.variedade) === filtroVariedade)
    && (filtroCultura == null || item.cultura === filtroCultura);
  const colheitasMapa = preparar(colheitas, "data_colheita").filter(atende);
  const descartesMapa = preparar(descartes, "data_descarte").filter(atende);
  const noSetor = (item) => filtroSetor == null || item.setor === filtroSetor;
  const colheitasSelecionadas = colheitasMapa.filter(noSetor);
  const descartesSelecionados = descartesMapa.filter(noSetor);
  const gruposSetor = agrupar(colheitasMapa, descartesMapa, (item) => item.setor);
  const nomesSetor = [...SETORES_AREA5, ...[...gruposSetor.keys()].filter((setor) => !SETORES_AREA5.includes(setor))
    .sort((a, b) => a.localeCompare(b, "pt-BR"))];
  const porSetor = nomesSetor.map((setor) => {
    const grupo = gruposSetor.get(setor) || { colheitas: [], descartes: [] };
    return { setor, ...resumir(grupo.colheitas, grupo.descartes, areaConfirmada(areas, setor), produtividadeIntegral),
      variedades: [...new Set([...grupo.colheitas, ...grupo.descartes].map((item) => item.variedade))]
        .sort((a, b) => a.localeCompare(b, "pt-BR")),
      ultima_colheita: grupo.colheitas.reduce((ultima, item) => !ultima || item.data > ultima ? item.data : ultima, null) };
  });
  const porVariedade = [...agrupar(colheitasSelecionadas, descartesSelecionados,
    (item) => `${item.cultura}|${chaveTexto(item.variedade)}`).values()].map((grupo) => ({
    variedade: grupo.primeiro.variedade, cultura: grupo.primeiro.cultura,
    ...resumir(grupo.colheitas, grupo.descartes, null, false),
  })).sort((a, b) => a.variedade.localeCompare(b.variedade, "pt-BR") || a.cultura.localeCompare(b.cultura));
  const porSemana = [...agrupar(colheitasSelecionadas, descartesSelecionados, (item) => item.semana)]
    .map(([semana, grupo]) => ({ semana,
      ...resumir(grupo.colheitas, grupo.descartes, areaDoEscopo(grupo.colheitas, grupo.descartes, areas), produtividadeIntegral),
    })).sort((a, b) => a.semana.localeCompare(b.semana));
  return {
    resumo: resumir(colheitasSelecionadas, descartesSelecionados,
      areaDoEscopo(colheitasSelecionadas, descartesSelecionados, areas), produtividadeIntegral),
    porSetor, porVariedade, porSemana,
    bases: { colheitas: colheitasSelecionadas.map((item) => item.registro), descartes: descartesSelecionados.map((item) => item.registro) },
    setoresSemLocal: porSetor.filter((item) => !SETORES_AREA5.includes(item.setor)),
    criterio: {
      area_m2: "Área física confirmada, sem estimativa de ocupação por variedade. Consolidado exige área em todos os setores com registros selecionados.",
      produtividade_m2: "Hastes colhidas / área confirmada. Nula com local/área incompletos ou filtro por variedade/cultura; por variedade não há área medida.",
      porSetor: "Comparativo dos 12 setores e locais não posicionáveis; ignora somente o filtro de setor.",
    },
  };
}
