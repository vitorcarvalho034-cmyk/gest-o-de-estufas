import moment from "moment";
import { VARIEDADES } from "@/lib/variedades";
import { normalizarVariedade, isVariedadeFixa, isVariedadeGirassol } from "@/lib/coresVariedades";
import { getHastesColheita, isArea5Registro, isStatice, isLimonium, isGirassol, VARIEDADES_AREA5, getLocalArea5 } from "@/lib/colheitaHastes";

export const AREA_M2_POR_CANTEIRO = 27.24;
export const CULTURAS_COLHEITA = [
  { value: "crisantemo", label: "Crisântemo" }, { value: "statice", label: "Statice" },
  { value: "limonium", label: "Limonium" }, { value: "girassol", label: "Girassol" },
  { value: "folhagens", label: "Folhagens" },
];
export const DIAS_SEMANA = ["Segunda-feira", "Terça-feira", "Quarta-feira", "Quinta-feira", "Sexta-feira", "Sábado", "Domingo"].map((nome, indice) => ({ numero: indice + 1, nome }));
export const MESES_PT_BR = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"];
const oficiais = new Set(VARIEDADES.map((nome) => normalizarVariedade(nome).toUpperCase()));
const lista = (valor) => Array.isArray(valor) ? valor : [];
const datasValidadas = new Map();
const dataValida = (valor) => {
  if (typeof valor !== "string") return false;
  if (!datasValidadas.has(valor)) {
    if (datasValidadas.size > 5000) datasValidadas.clear();
    datasValidadas.set(valor, moment(valor, "YYYY-MM-DD", true).isValid());
  }
  return datasValidadas.get(valor);
};
export function numeroSeguro(valor) { const n = Number(valor); return Number.isFinite(n) && n > 0 ? n : 0; }
const nomesNormalizados = new Map();
export function nomeCanonicamenteNormalizado(valor) {
  const texto = String(valor || "");
  if (!nomesNormalizados.has(texto)) {
    if (nomesNormalizados.size > 5000) nomesNormalizados.clear();
    nomesNormalizados.set(texto, normalizarVariedade(texto).trim());
  }
  return nomesNormalizados.get(texto);
}
const chaveNome = (nome) => nomeCanonicamenteNormalizado(nome).toUpperCase();
export function isCrisantemo(nome) { return !!nome && !isVariedadeFixa(nome) && !isVariedadeGirassol(nome) && oficiais.has(chaveNome(nome)); }
const culturasPorNome = new Map();
function classificarSemCache(valor = {}) {
  const registro = typeof valor === "string" ? { variedade: valor } : (valor || {});
  const nome = nomeCanonicamenteNormalizado(registro.variedade || registro.nome);
  // Girassol da Área 5 soma à cultura, mantendo a origem no detalhamento.
  if (nome && (isGirassol(nome) || isVariedadeGirassol(nome))) return "girassol";
  if (isStatice(nome)) return "statice";
  if (isLimonium(nome)) return "limonium";
  if (isArea5Registro(registro) || VARIEDADES_AREA5.some((v) => chaveNome(v) === chaveNome(nome))) return "folhagens";
  if (isCrisantemo(nome)) return "crisantemo";
  if (isVariedadeFixa(nome)) return "statice";
  return "nao_classificada";
}
export function classificarCultura(valor = {}) {
  const registro = typeof valor === "string" ? { variedade: valor } : (valor || {});
  const chave = `${isArea5Registro(registro) ? "area5" : "estufa"}|${String(registro.variedade || registro.nome || "")}`;
  if (!culturasPorNome.has(chave)) {
    if (culturasPorNome.size > 10000) culturasPorNome.clear();
    culturasPorNome.set(chave, classificarSemCache(registro));
  }
  return culturasPorNome.get(chave);
}
export function nomeCultura(valor) { return CULTURAS_COLHEITA.find((item) => item.value === valor)?.label || "Não classificada"; }
export function origemRegistro(registro) { return isArea5Registro(registro) ? `Área 5 · ${getLocalArea5(registro)}` : `Estufa ${registro.estufa || "não informada"}`; }
function chaveCanteiro(r) { return r?.estufa && r?.lado && r?.vao && r?.canteiro ? `${r.estufa}|${r.lado}|${r.vao}|${r.canteiro}` : null; }
const comCiclo = (r) => ["crisantemo", "girassol"].includes(classificarCultura(r)) && !isArea5Registro(r);
function semanaAtende(valor, semana) { return valor == null || valor === "all" || (Array.isArray(valor) && !valor.length) || (Array.isArray(valor) ? valor : [valor]).map(Number).includes(semana); }
function pertenceAoFiltro(r, filtros, campoData, metadados) {
  const dadosData = metadados?.data(r?.[campoData]);
  if (!(metadados ? dadosData.valida : dataValida(r?.[campoData]))) return false;
  const data = metadados ? null : moment(r[campoData], "YYYY-MM-DD");
  return (!filtros.ano || (metadados ? dadosData.ano : data.year()) === Number(filtros.ano))
    && semanaAtende(filtros.semana, metadados ? dadosData.semana : data.isoWeek())
    && (!filtros.mes || filtros.mes === "all" || (metadados ? dadosData.mes : data.month()) + 1 === Number(filtros.mes))
    && (!filtros.estufa || filtros.estufa === "all" || Number(r.estufa) === Number(filtros.estufa))
    && (!filtros.local || filtros.local === "all" || getLocalArea5(r) === filtros.local)
    && (!filtros.variedade || filtros.variedade === "all" || chaveNome(r.variedade) === chaveNome(filtros.variedade))
    && (!filtros.cultura || filtros.cultura === "all" || (metadados ? metadados.cultura(r) : classificarCultura(r)) === filtros.cultura);
}

/** Mesmo dia/canteiro = um plantio. Próximo plantio de qualquer variedade delimita o ciclo anterior. */
export function prepararIndicePlantios(plantios = []) {
  const grupos = new Map();
  lista(plantios).filter((p) => chaveCanteiro(p) && dataValida(p.data_plantio)).forEach((p) => {
    const local = chaveCanteiro(p);
    if (!grupos.has(local)) grupos.set(local, new Map());
    const datas = grupos.get(local);
    if (!datas.has(p.data_plantio)) datas.set(p.data_plantio, { local, data: p.data_plantio, plantios: [] });
    datas.get(p.data_plantio).plantios.push(p);
  });
  return new Map([...grupos].map(([local, datas]) => [local, [...datas.values()].sort((a, b) => a.data.localeCompare(b.data))]));
}
export function associarRegistroAoCiclo(r, indice) {
  if (!comCiclo(r)) return null;
  const data = r.data_colheita || r.data_descarte;
  const ciclos = indice.get(chaveCanteiro(r)) || [];
  const ciclo = [...ciclos].reverse().find((c) => c.data <= data);
  if (!ciclo) return null;
  const plantios = ciclo.plantios.filter((p) => chaveNome(p.variedade) === chaveNome(r.variedade));
  if (!plantios.length) return null;
  const quantidade = plantios.reduce((s, p) => s + numeroSeguro(p.quantidade), 0);
  const totalCanteiro = ciclo.plantios.reduce((s, p) => s + numeroSeguro(p.quantidade), 0);
  const nome = nomeCanonicamenteNormalizado(plantios[0].variedade);
  return { id: `${ciclo.local}|${ciclo.data}|${chaveNome(nome)}`, local: ciclo.local, data_plantio: ciclo.data,
    variedade: nome, quantidade, area_m2: classificarCultura(r) === "crisantemo" && totalCanteiro > 0 ? AREA_M2_POR_CANTEIRO * quantidade / totalCanteiro : null,
    estufa: r.estufa, lado: r.lado, vao: r.vao, canteiro: r.canteiro };
}
export function construirCiclosPrimeiraColheita(plantios = [], colheitas = [], filtros = {}) {
  const indice = prepararIndicePlantios(plantios);
  const primeiras = new Map();
  lista(colheitas).filter((r) => dataValida(r.data_colheita) && getHastesColheita(r) > 0).forEach((r) => {
    const ciclo = associarRegistroAoCiclo(r, indice);
    if (!ciclo) return;
    const atual = primeiras.get(ciclo.id);
    if (!atual || r.data_colheita < atual.data_primeira_colheita) primeiras.set(ciclo.id, { ...ciclo, cultura: classificarCultura(r), data_primeira_colheita: r.data_colheita, data_colheita: r.data_colheita });
  });
  const ciclos = [...primeiras.values()].filter((r) => pertenceAoFiltro(r, filtros, "data_colheita") && (!filtros.ciclo || filtros.ciclo === "all" || r.id === filtros.ciclo))
    .map((r) => ({ ...r, semana_primeira_colheita: moment(r.data_primeira_colheita).isoWeek(), dias: moment(r.data_primeira_colheita).diff(moment(r.data_plantio), "days") }));
  const nomes = [...new Set(ciclos.map((r) => r.variedade))];
  const porVariedade = nomes.map((variedade) => {
    const itens = ciclos.filter((r) => r.variedade === variedade);
    const media_dias = itens.reduce((s, r) => s + r.dias, 0) / itens.length;
    return { variedade, cultura: itens[0].cultura, ciclos_analisados: itens.length, media_dias, media_semanas: media_dias / 7,
      media_semanas_completas: Math.floor(media_dias / 7), media_dias_restantes: media_dias % 7,
      menor_ciclo: Math.min(...itens.map((r) => r.dias)), maior_ciclo: Math.max(...itens.map((r) => r.dias)), ciclos: itens };
  }).sort((a, b) => a.variedade.localeCompare(b.variedade, "pt-BR"));
  return { ciclos, porVariedade };
}
function resumir(colheitas, descartes, indice, resolverCiclo = (r) => associarRegistroAoCiclo(r, indice)) {
  const ciclos = new Map();
  const locais = new Set();
  let hastes_associadas = 0;
  let hastes_com_area = 0;
  colheitas.forEach((r) => {
    if (chaveCanteiro(r)) locais.add(chaveCanteiro(r));
    const ciclo = resolverCiclo(r);
    if (!ciclo) return;
    ciclos.set(ciclo.id, ciclo);
    if (ciclo.quantidade > 0) hastes_associadas += getHastesColheita(r);
    if (ciclo.area_m2 > 0) hastes_com_area += getHastesColheita(r);
  });
  const area_m2 = [...ciclos.values()].reduce((s, c) => s + (c.area_m2 || 0), 0);
  const plantado = [...ciclos.values()].reduce((s, c) => s + c.quantidade, 0);
  const hastes_colhidas = colheitas.reduce((s, r) => s + getHastesColheita(r), 0);
  const hastes_descartadas = descartes.reduce((s, r) => s + numeroSeguro(r.quantidade), 0);
  const total = hastes_colhidas + hastes_descartadas;
  return { hastes_colhidas, hastes_descartadas, cestos: colheitas.reduce((s, r) => s + numeroSeguro(r.cestos), 0),
    canteiros: locais.size, ciclos: ciclos.size, plantado, area_m2: area_m2 || null, hastes_associadas, hastes_com_area,
    produtividade_m2: area_m2 > 0 ? hastes_com_area / area_m2 : null,
    colhido_plantado_pct: plantado > 0 ? hastes_associadas / plantado * 100 : null,
    produtividade_pe: null, // Cadastro confirmado de pés será fornecido posteriormente.
    aproveitamento_pct: total > 0 ? hastes_colhidas / total * 100 : null,
    descarte_pct: total > 0 ? hastes_descartadas / total * 100 : null,
    registros_colheita: colheitas.length, registros_descarte: descartes.length };
}
export function construirAnaliseColheita(colheitas = [], descartes = [], filtros = {}, plantios = []) {
  const indice = prepararIndicePlantios(plantios);
  // Apenas desta construção: não altera registros nem reutiliza associações com outro índice.
  const datas = new Map();
  const culturas = new Map();
  const associacoes = new Map();
  const metadados = {
    data(valor) {
      if (!datas.has(valor)) {
        const valida = dataValida(valor);
        const data = valida ? moment(valor, "YYYY-MM-DD") : null;
        datas.set(valor, valida ? { valida, ano: data.year(), mes: data.month(), semana: data.isoWeek(), semanaISO: data.format("GGGG-WW"), diaSemana: data.isoWeekday() } : { valida });
      }
      return datas.get(valor);
    },
    semanaISO(valor) {
      const dadosData = metadados.data(valor);
      if (!dadosData.valida && !Object.prototype.hasOwnProperty.call(dadosData, "semanaISO")) dadosData.semanaISO = moment(valor).format("GGGG-WW");
      return dadosData.semanaISO;
    },
    cultura(r) {
      if (!culturas.has(r)) culturas.set(r, classificarCultura(r));
      return culturas.get(r);
    },
  };
  const resolverCiclo = (r) => {
    if (!associacoes.has(r)) associacoes.set(r, associarRegistroAoCiclo(r, indice));
    return associacoes.get(r);
  };
  const resumirGrupo = (colhidas, perdas) => resumir(colhidas, perdas, indice, resolverCiclo);
  const colheitasPeriodo = lista(colheitas).filter((r) => pertenceAoFiltro(r, filtros, "data_colheita", metadados));
  const descartesPeriodo = lista(descartes).filter((r) => pertenceAoFiltro(r, filtros, "data_descarte", metadados));
  const cicloAtende = (r) => !filtros.ciclo || filtros.ciclo === "all" || resolverCiclo(r)?.id === filtros.ciclo;
  const filtradas = colheitasPeriodo.filter((r) => metadados.cultura(r) !== "nao_classificada" && cicloAtende(r));
  const descartados = descartesPeriodo.filter((r) => metadados.cultura(r) !== "nao_classificada" && cicloAtende(r));
  const agrupar = (chaveFn, completar = () => ({})) => {
    const grupos = new Map();
    const inserir = (registro, tipo) => {
      const chave = chaveFn(registro);
      if (!grupos.has(chave)) grupos.set(chave, { colheitas: [], descartes: [], primeiro: registro });
      grupos.get(chave)[tipo].push(registro);
    };
    filtradas.forEach((r) => inserir(r, "colheitas"));
    descartados.forEach((r) => inserir(r, "descartes"));
    return [...grupos].map(([chave, grupo]) => ({ chave, ...resumirGrupo(grupo.colheitas, grupo.descartes), ...completar(grupo) }));
  };
  const porVariedade = agrupar((r) => `${metadados.cultura(r)}|${chaveNome(r.variedade)}`, (grupo) => ({
    variedade: nomeCanonicamenteNormalizado(grupo.primeiro.variedade), cultura: metadados.cultura(grupo.primeiro),
    semanas: new Set(grupo.colheitas.map((r) => metadados.data(r.data_colheita).semanaISO)).size,
  })).sort((a, b) => a.variedade.localeCompare(b.variedade, "pt-BR"));
  const resumo = resumirGrupo(filtradas, descartados);
  const porMes = MESES_PT_BR.map((mes, i) => ({ mes_numero: i + 1, mes, ...resumirGrupo(filtradas.filter((r) => metadados.data(r.data_colheita).mes === i), descartados.filter((r) => metadados.data(r.data_descarte).mes === i)) }))
    .map((r) => ({ ...r, participacao_anual_pct: resumo.hastes_colhidas > 0 ? r.hastes_colhidas / resumo.hastes_colhidas * 100 : null }));
  const porSemana = agrupar((r) => metadados.semanaISO(r.data_colheita || r.data_descarte)).map((r) => ({ ...r, semana: r.chave })).sort((a, b) => a.chave.localeCompare(b.chave));
  const porOrigem = agrupar((r) => `${origemRegistro(r)}|${metadados.cultura(r)}|${chaveNome(r.variedade)}`, (grupo) => ({
    origem: origemRegistro(grupo.primeiro), cultura: metadados.cultura(grupo.primeiro), variedade: nomeCanonicamenteNormalizado(grupo.primeiro.variedade),
  }));
  const porDiaSemana = DIAS_SEMANA.map((dia) => ({ ...dia, ...resumirGrupo(filtradas.filter((r) => metadados.data(r.data_colheita).diaSemana === dia.numero), []), registros: filtradas.filter((r) => metadados.data(r.data_colheita).diaSemana === dia.numero).length }));
  const ciclosDisponiveis = [...new Map(colheitasPeriodo.map(resolverCiclo).filter(Boolean).map((c) => [c.id, c])).values()];
  // O seletor continua amplo, mas a base exportada acompanha as colheitas após
  // todos os filtros, inclusive o ciclo. Mantemos as demais variedades do mesmo
  // local/data para permitir auditar o denominador do rateio de área.
  const locaisDatasAssociados = new Map();
  filtradas.forEach((r) => {
    const associado = resolverCiclo(r);
    if (!associado) return;
    if (!locaisDatasAssociados.has(associado.local)) locaisDatasAssociados.set(associado.local, new Set());
    locaisDatasAssociados.get(associado.local).add(associado.data_plantio);
  });
  const basePlantios = lista(plantios).filter((p) => locaisDatasAssociados.get(chaveCanteiro(p))?.has(p.data_plantio));
  return { filtros, resumo, porVariedade, porMes, porSemana, porOrigem, porDiaSemana, ciclosDisponiveis,
    bases: { colheitas: filtradas, descartes: descartados, plantios: basePlantios },
    validacoes: { colheitas_nao_classificadas: colheitasPeriodo.filter((r) => metadados.cultura(r) === "nao_classificada"), descartes_nao_classificados: descartesPeriodo.filter((r) => metadados.cultura(r) === "nao_classificada"),
      colheitas_sem_plantio: filtradas.filter((r) => comCiclo(r) && !resolverCiclo(r)),
      datas_invalidas: [...lista(colheitas).filter((r) => !dataValida(r.data_colheita)).map((r) => ({ ...r, tipo: "Colheita" })), ...lista(descartes).filter((r) => !dataValida(r.data_descarte)).map((r) => ({ ...r, tipo: "Descarte" }))] } };
}
export function formatarNumero(numero, casas = 0) { return Number(numero || 0).toLocaleString("pt-BR", { minimumFractionDigits: casas, maximumFractionDigits: casas }); }
export function formatarPercentual(numero) { return numero == null ? "—" : `${formatarNumero(numero, 1)}%`; }
