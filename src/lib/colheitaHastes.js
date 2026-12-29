// Conversão única de cestos em hastes para evitar registros e relatórios zerados.
// Mantém compatibilidade com a coluna legada "pressas" do Supabase.
import { normalizarVariedade, isVariedadeFixa, isVariedadeGirassol } from "./coresVariedades.js";

export const HASTES_POR_CESTO = {
  "Barracão": 50,
  "Mercado": 60,
  "Oferta 60": 60,
  "Oferta 80": 80,
};

export const VARIEDADES_AREA5 = [
  "Pittosporum Verde",
  "Photinia",
  "Aspargo Vassourinha",
  "Ivone",
  "Renda Portuguesa",
  "Avencão",
  "Girassol — Área 5",
];

export const LOCAIS_AREA5 = [
  ...Array.from({ length: 9 }, (_, index) => `Quadra ${index + 1}`),
  "Telado",
  "Viveiro",
  "Estufa 5",
];

export function isArea5Registro(registro = {}) {
  return Number(registro.estufa) === 5;
}

export function getLocalArea5(registro = {}) {
  if (!isArea5Registro(registro)) return "";
  return registro.lado && registro.lado !== "Área 5" ? registro.lado : "Local não informado";
}

const NOMES_STATICE = ["sinzii", "tasmania"];
const NOMES_LIMONIUM = ["limonium", "klara", "piuma", "shooting star", "oshi", "supreme"];

export function numeroSeguro(valor) {
  const numero = Number(valor);
  return Number.isFinite(numero) && numero > 0 ? numero : 0;
}

export function isStatice(variedade = "") {
  const nome = String(variedade).toLowerCase();
  return NOMES_STATICE.some(item => nome.includes(item));
}

export function isLimonium(variedade = "") {
  const nome = String(variedade).toLowerCase();
  return NOMES_LIMONIUM.some(item => nome.includes(item));
}

export function isGirassol(variedade = "") {
  return String(variedade).toLowerCase().includes("girassol");
}

export function getHastesPorCesto(colheita = {}) {
  const variedade = normalizarVariedade(String(colheita.variedade || ""));
  // Flores fixas (inclusive Macarron), Statice e Limonium: 40 hastes/cesto.
  if (isVariedadeFixa(variedade) || isStatice(variedade) || isLimonium(variedade)) return 40;
  // Girassol é lançado como 50 hastes por cesto no Barracão.
  if (isVariedadeGirassol(variedade) || isGirassol(variedade)) return 50;
  return HASTES_POR_CESTO[colheita.destino] || 0;
}

/**
 * Retorna hastes válidas inclusive em registros antigos que foram salvos
 * somente com cestos e ficaram com hastes/pressas zeradas.
 */
export function getHastesColheita(colheita = {}) {
  const hastesSalvas = Math.max(numeroSeguro(colheita.hastes), numeroSeguro(colheita.pressas));
  if (hastesSalvas > 0) return hastesSalvas;

  const cestos = numeroSeguro(colheita.cestos);
  const hastesAvulsas = numeroSeguro(colheita.hastes_avulsas);
  return (cestos * getHastesPorCesto(colheita)) + hastesAvulsas;
}

/**
 * Garante que novos inserts e updates gravem as duas colunas durante a
 * transição pressas → hastes, evitando totais zerados e erros de schema.
 */
export function normalizarColheitaParaSalvar(colheita = {}) {
  const hastes = getHastesColheita(colheita);
  return {
    ...colheita,
    hastes,
    pressas: hastes,
  };
}

export function normalizarColheitaParaLeitura(colheita = {}) {
  return {
    ...colheita,
    hastes: getHastesColheita(colheita),
  };
}

export { NOMES_STATICE, NOMES_LIMONIUM };
