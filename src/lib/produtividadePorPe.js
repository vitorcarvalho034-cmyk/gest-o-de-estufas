import moment from "moment";
import { classificarCultura, nomeCanonicamenteNormalizado } from "@/lib/dadosColheita";
import { getHastesColheita } from "@/lib/colheitaHastes";

// Base ATUAL informada pelo usuário. Não é plantio, não altera registros e não
// reconstrói os pés de semanas anteriores. Vãos 13–17 já plantados, confirmados
// em 23/12/2026; Limonium 24/25 replantado com quantidade ainda desconhecida.
export const DATA_BASE_PES_ESTUFA2 = "2026-12-23";
const statice = [
  [13, 500, "White Gelato"], [14, 500, "Orange Line"], [15, 500, "Orange Line"],
  [16, 500, "Apple Beauty"], [17, 500, "Apple Beauty"], [18, 500, "Sinzi White"],
  [19, 475, "Lilac"], [20, 475, "Lilac"], [21, 425, "Tasmania Rose"],
  [22, 425, "Tasmania Rose"], [23, 450, "Lilac"], [24, 500, "Blueish (grafia a confirmar)"],
  [25, 475, "Sinzi White"], [26, 475, "Sinzi White"], [27, 450, "Lavanderish"],
  [28, 450, "Lavanderish"], [29, 500, "Lilac"], [30, 500, "Sinzi White"],
];
const limonium = [
  [18, 576, "Piuma Sky"], [19, 648, "Oshi Pink"], [20, 475, "Skylight"],
  [21, 475, "Skylight"], [22, 525, "Silvery Pink"], [23, 525, "Silvery Pink"],
  [24, null, "Oshi Pink / White Delight"], [25, null, "White Delight / Silvery Pink"],
  [26, 504, "Oshi Pink"], [27, 600, "Shooting Star"], [28, 600, "Skylight"],
  [29, 600, "Silvery Pink"], [30, 512, "Piuma Dark Blue"],
];
export const BASE_PES_ESTUFA2 = Object.freeze([
  ...statice.map(([vao, quantidade, variedade_referencia]) => Object.freeze({ cultura: "statice", nome: "Statice", estufa: 2, lado: "A", vao, quantidade, variedade_referencia })),
  ...limonium.map(([vao, quantidade, variedade_referencia]) => Object.freeze({ cultura: "limonium", nome: "Limonium", estufa: 2, lado: "B", vao, quantidade, variedade_referencia })),
]);
const todos = (v) => v == null || v === "" || v === "all";
const lista = (v) => Array.isArray(v) ? v : [];
const normalizar = (v) => nomeCanonicamenteNormalizado(v).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
const local = (r) => `${Number(r.estufa)}|${String(r.lado || "").trim().toUpperCase()}|${Number(r.vao)}`;
const indice = new Map(BASE_PES_ESTUFA2.map((b) => [local(b), b]));

// Novas variedades do croqui só são reconhecidas neste cálculo quando o nome
// corresponde à referência do mesmo local. Nunca atribuir uma cultura pela
// posição do vão apenas, nem transformar girassol/crisântemo em flor contínua.
function culturaPorPe(r) {
  const cultura = classificarCultura(r);
  if (["girassol", "crisantemo", "folhagens"].includes(cultura)) return cultura;
  const nome = normalizar(r.variedade || r.nome);
  const base = indice.get(local(r));
  // O classificador legado usa 'fixa => Statice' para alguns nomes curtos.
  // O croqui confirma Skylight/Silvery Pink como Limonium nestes locais.
  if (base && nome && normalizar(base.variedade_referencia).split(" / ").includes(nome)) return base.cultura;
  if (/^statice\b/.test(nome)) return "statice";
  return cultura;
}

/** Semana atual, hastes dos locais com base / todos os pés confirmados desses
 * locais (mesmo sem colheita). Não é média de razões nem pés por canteiro.
 * Quantidades desconhecidas e hastes desses locais ficam fora da taxa, mas no
 * volume. A base atual não é aplicada a semanas anteriores à confirmação. */
export function construirProdutividadePorPe(colheitas = [], { dataReferencia = moment().format("YYYY-MM-DD"), filtros = {} } = {}) {
  const referencia = moment(dataReferencia, "YYYY-MM-DD", true);
  const inicio = referencia.clone().startOf("isoWeek");
  const fim = referencia.clone().endOf("isoWeek");
  const semanas = todos(filtros.semana) ? [] : Array.isArray(filtros.semana) ? filtros.semana : [filtros.semana];
  const motivos = [];
  if (!referencia.isValid()) motivos.push("Data de referência inválida.");
  else if (dataReferencia < DATA_BASE_PES_ESTUFA2) motivos.push("A base atual não é aplicada a períodos anteriores à confirmação.");
  if (!todos(filtros.ano) && Number(filtros.ano) !== referencia.year()) motivos.push("O filtro de ano não inclui a semana atual.");
  if (semanas.length && !semanas.map(Number).includes(referencia.isoWeek())) motivos.push("O filtro de semanas não inclui a semana atual.");
  if (!todos(filtros.mes) && Number(filtros.mes) !== referencia.month() + 1) motivos.push("O filtro de mês não inclui a referência atual.");
  if (!todos(filtros.estufa) && Number(filtros.estufa) !== 2) motivos.push("A quantidade de pés é conhecida somente para a Estufa 2.");
  if (!todos(filtros.local) || !todos(filtros.ciclo)) motivos.push("A base por pé não é aplicável ao local da Área 5 ou ciclo selecionado.");
  if (!todos(filtros.variedade)) motivos.push("Esta base é por cultura e vão, não uma divisão confirmada por variedade.");
  if (!todos(filtros.cultura) && !["statice", "limonium"].includes(filtros.cultura)) motivos.push("A base por pé é de Statice e Limonium.");
  const disponivel = !motivos.length;
  const culturas = ["statice", "limonium"].filter((c) => todos(filtros.cultura) || filtros.cultura === c);
  const rows = BASE_PES_ESTUFA2.filter((b) => culturas.includes(b.cultura)).map((b) => ({
    ...b, hastes_colhidas: disponivel ? 0 : null, produtividade_pe: null,
    situacao: b.quantidade == null ? "Sem quantidade — replantio" : "Quantidade confirmada",
  }));
  const porLocal = new Map(rows.map((b) => [local(b), b]));
  const registros = disponivel ? lista(colheitas).filter((r) => {
    const data = moment(r.data_colheita, "YYYY-MM-DD", true);
    return typeof r.data_colheita === "string" && data.isValid()
      && Number(r.estufa) === 2
      && r.data_colheita >= inicio.format("YYYY-MM-DD") && r.data_colheita <= fim.format("YYYY-MM-DD")
      && r.data_colheita <= dataReferencia
      && (todos(filtros.ano) || data.year() === Number(filtros.ano))
      && (todos(filtros.mes) || data.month() + 1 === Number(filtros.mes))
      && culturas.includes(culturaPorPe(r));
  }) : [];
  const validacoes = [];
  const porCultura = culturas.map((cultura) => {
    const bases = rows.filter((b) => b.cultura === cultura);
    const pes_confirmados = bases.reduce((s, b) => s + (b.quantidade || 0), 0);
    let hastes_com_base = 0, hastes_sem_base = 0;
    registros.filter((r) => culturaPorPe(r) === cultura).forEach((r) => {
      const hastes = getHastesColheita(r);
      const base = porLocal.get(local(r));
      if (base?.cultura === cultura) base.hastes_colhidas += hastes;
      if (base?.cultura === cultura && base.quantidade > 0) hastes_com_base += hastes;
      else {
        hastes_sem_base += hastes;
        validacoes.push({ ...r, motivo_base_pe: base?.quantidade == null && base?.cultura === cultura
          ? "Quantidade de pés não informada após replantio" : "Local sem base de pés confirmada para esta cultura" });
      }
    });
    const hastes_totais = hastes_com_base + hastes_sem_base;
    const vaos_pendentes = bases.filter((b) => b.quantidade == null).length;
    return { cultura, nome: bases[0]?.nome, estufa: 2, lado: bases[0]?.lado,
      pes_confirmados, vaos_confirmados: bases.length - vaos_pendentes, vaos_pendentes,
      hastes_com_base: disponivel ? hastes_com_base : null, hastes_sem_base: disponivel ? hastes_sem_base : null,
      hastes_totais: disponivel ? hastes_totais : null,
      produtividade_pe: disponivel && pes_confirmados > 0 ? hastes_com_base / pes_confirmados : null,
      cobertura_pct: disponivel && hastes_totais > 0 ? hastes_com_base / hastes_totais * 100 : null,
      parcial: vaos_pendentes > 0 || hastes_sem_base > 0,
    };
  });
  rows.forEach((b) => {
    b.produtividade_pe = disponivel && b.quantidade > 0 ? b.hastes_colhidas / b.quantidade : null;
  });
  return { data_base: DATA_BASE_PES_ESTUFA2, semana_referencia: referencia.isValid() ? referencia.format("GGGG-WW") : "—",
    periodo_inicio: referencia.isValid() ? inicio.format("YYYY-MM-DD") : null,
    periodo_fim: referencia.isValid() ? fim.format("YYYY-MM-DD") : null,
    disponivel, motivo: motivos.join(" "), porCultura, porVao: rows, validacoes };
}
