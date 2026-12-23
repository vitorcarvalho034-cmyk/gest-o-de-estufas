import moment from "moment";
import { classificarCultura } from "@/lib/dadosColheita";
import { getHastesColheita } from "@/lib/colheitaHastes";

const CULTURAS = ["crisantemo", "statice", "limonium", "girassol", "folhagens"];

/** Mesmas séries em hastes; uma leitura de data por registro, não por semana. */
export function construirGraficoCulturas(semanas = [], colheitas = []) {
  const pontos = semanas.map((s) => ({ semana: s.label, ...Object.fromEntries(CULTURAS.map((c) => [c, 0])) }));
  const indice = new Map(semanas.map((s, i) => [`${s.ano}-${s.numero}`, pontos[i]]));
  colheitas.forEach((r) => {
    const data = r.data_colheita ? moment(r.data_colheita) : null;
    if (!data?.isValid()) return;
    const ponto = indice.get(`${data.isoWeekYear()}-${data.isoWeek()}`);
    if (!ponto) return;
    const cultura = classificarCultura(r);
    if (CULTURAS.includes(cultura)) ponto[cultura] += getHastesColheita(r);
  });
  return pontos;
}
