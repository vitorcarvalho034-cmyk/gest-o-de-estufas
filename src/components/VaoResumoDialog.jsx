import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { getHastesColheita, numeroSeguro } from "@/lib/colheitaHastes";
import { ESTUFA_VAOS } from "@/lib/estufasConfig";
import {
  chaveVariedadeCiclo, culturaFixaCiclo, dataCivilCiclo, nomesRegistroCiclo,
  variedadeContinua, localCiclo, localValidoCiclo, selecionarLocalCiclo, construirIndiceCiclosEstufas,
} from "@/lib/ciclosEstufas";

// Exports preservados para os consumidores anteriores.
export const chaveVariedade = chaveVariedadeCiclo;
export const culturaFixa = culturaFixaCiclo;
export const dataCivil = dataCivilCiclo;
const lista = (valor) => Array.isArray(valor) ? valor : [];

export function dentroPeriodo(valor, periodo = {}) {
  if (periodo?.invalido) return false;
  const data = dataCivil(valor);
  const inicio = periodo?.inicio;
  const fim = periodo?.fim;
  if (!inicio && !fim) return true;
  return !!data && (!inicio || data >= inicio) && (!fim || data <= fim);
}

/**
 * Ocupação: snapshot atual, separado de plantado histórico.
 * Produtividade: hastes associadas no período / mudas originalmente plantadas
 * nos ciclos com colheita associada. Cada ciclo entra uma única vez na base.
 * Eventos órfãos permanecem no volume, com cobertura da parte associada.
 */
export function calcularResumoEstufas({ canteiros = [], plantios = [], colheitas = [], descartes = [], estufa, vao = "all", vaos = [], variedade = "", periodo = {} } = {}) {
  const chave = chaveVariedade(variedade);
  const noLocal = selecionarLocalCiclo({ estufa, vao, vaos });
  const daVariedade = (registro) => !chave || nomesRegistroCiclo(registro).some((nome) => chaveVariedade(nome) === chave);
  const noEscopo = (registro) => noLocal(registro) && daVariedade(registro);
  const atuais = lista(canteiros).filter((registro) => noLocal(registro) && localValidoCiclo(registro));
  const fixos = atuais.filter(culturaFixa);
  const mudasDeCiclo = (registro) => {
    const itens = lista(registro.variedades);
    if (itens.length) return itens.reduce((soma, item) => {
      const nome = typeof item === 'string' ? item : item?.nome || item?.variedade || '';
      return soma + (!variedadeContinua(nome) && (!chave || chaveVariedade(nome) === chave) ? numeroSeguro(item?.quantidade) : 0);
    }, 0);
    return !culturaFixa(registro) && daVariedade(registro) ? numeroSeguro(registro.total_mudas) : 0;
  };
  const deCiclo = atuais.filter((registro) => !culturaFixa(registro) && daVariedade(registro));
  const ocupados = new Set(deCiclo.filter((registro) => mudasDeCiclo(registro) > 0).map(localCiclo)).size;
  const selecionados = new Set(lista(vaos).map(Number).filter((v) => v > 0 && v <= (ESTUFA_VAOS[Number(estufa)] || 0)));
  const quantidadeVaos = selecionados.size || (vao !== 'all' && vao !== undefined && vao !== null ? 1 : ESTUFA_VAOS[Number(estufa)] || 0);
  const capacidade = chave ? new Set(deCiclo.map(localCiclo)).size
    : Math.max(0, quantidadeVaos * 8 - new Set(fixos.map(localCiclo)).size);
  const somenteFixas = fixos.filter(daVariedade).length > 0 && ocupados === 0;
  const ocupacao = capacidade > 0 && !somenteFixas ? (ocupados / capacidade) * 100 : null;
  const totalMudas = deCiclo.reduce((soma, registro) => soma + mudasDeCiclo(registro), 0);
  const indice = construirIndiceCiclosEstufas({ canteiros, plantios, colheitas, descartes, estufa });
  const plantasDaBase = (ciclo) => [...ciclo.plantas.values()].filter((p) => !p.fixa && p.chave && (!chave || p.chave === chave))
    .reduce((soma, p) => soma + p.quantidade, 0);
  const cols = lista(colheitas).filter((registro) => noEscopo(registro) && dentroPeriodo(registro.data_colheita, periodo));
  const descs = lista(descartes).filter((registro) => noEscopo(registro) && dentroPeriodo(registro.data_descarte, periodo));
  const hastes = cols.reduce((soma, registro) => soma + getHastesColheita(registro), 0);
  const cestos = cols.reduce((soma, registro) => soma + numeroSeguro(registro.cestos), 0);
  const descartadas = descs.reduce((soma, registro) => soma + numeroSeguro(registro.quantidade), 0);
  const motivos = new Map();
  descs.forEach((registro) => {
    const motivo = String(registro.motivo || '').trim() || 'Não informado';
    // Motivos não usam aliases de variedades; somente grafia/case são agrupados.
    const id = motivo.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('pt-BR').replace(/\s+/g, ' ').trim();
    if (!motivos.has(id)) motivos.set(id, { motivo, quantidade: 0, registros: 0 });
    motivos.get(id).quantidade += numeroSeguro(registro.quantidade);
    motivos.get(id).registros += 1;
  });
  const baseCiclos = new Map();
  const baseDescartes = new Map();
  let semBase = 0;
  let colheitasSemBase = 0;
  let hastesAssociadas = 0;
  let hastesDeCiclo = 0;
  let descartadasAssociadas = 0;
  const associar = (registro, campoData, quantidade) => {
    if (quantidade <= 0 || culturaFixa(registro)) return;
    if (campoData === 'data_colheita') hastesDeCiclo += quantidade;
    const ciclo = indice.localizar(registro, campoData);
    const planta = ciclo?.plantas.get(chaveVariedade(registro.variedade));
    const base = ciclo ? plantasDaBase(ciclo) : 0;
    if (!ciclo || !planta || planta.fixa || !(planta.quantidade > 0) || !(base > 0)) {
      semBase += 1;
      if (campoData === 'data_colheita') colheitasSemBase += 1;
      return;
    }
    baseDescartes.set(ciclo.id, base);
    if (campoData === 'data_colheita') {
      hastesAssociadas += quantidade;
      baseCiclos.set(ciclo.id, base);
    } else descartadasAssociadas += quantidade;
  };
  cols.forEach((registro) => associar(registro, 'data_colheita', getHastesColheita(registro)));
  descs.forEach((registro) => associar(registro, 'data_descarte', numeroSeguro(registro.quantidade)));
  const baseMudas = [...baseCiclos.values()].reduce((soma, valor) => soma + valor, 0);
  const baseMudasDescarte = [...baseDescartes.values()].reduce((soma, valor) => soma + valor, 0);
  // Primeira colheita calculada antes do filtro de período; não usa segunda coleta.
  const primeiras = [];
  for (const ciclo of indice.ciclos) {
    if (!noLocal(ciclo)) continue;
    let primeira = null;
    for (const registro of ciclo.colheitas) {
      const planta = ciclo.plantas.get(chaveVariedade(registro.variedade));
      const data = dataCivil(registro.data_colheita);
      if (planta && !planta.fixa && planta.quantidade > 0 && daVariedade(registro) && getHastesColheita(registro) > 0
        && data && data <= indice.hoje && (!primeira || data < primeira)) primeira = data;
    }
    if (primeira && dentroPeriodo(primeira, periodo)) primeiras.push((Date.parse(`${primeira}T00:00:00Z`) - Date.parse(`${ciclo.inicio}T00:00:00Z`)) / 86400000);
  }
  const cicloMedioDias = primeiras.length ? primeiras.reduce((soma, valor) => soma + valor, 0) / primeiras.length : null;
  return {
    ocupados, capacidade, ocupacao, totalMudas, fixos: new Set(fixos.filter(daVariedade).map(localCiclo)).size,
    hastes, cestos, descartadas, cicloMedioDias, amostrasCiclo: primeiras.length,
    produtividade: baseMudas > 0 ? (hastesAssociadas / baseMudas) * 100 : null,
    taxaDescarte: baseMudasDescarte > 0 ? (descartadasAssociadas / baseMudasDescarte) * 100 : null,
    hastesAssociadas, hastesDeCiclo, hastesSemBase: hastesDeCiclo - hastesAssociadas,
    cobertura: hastesDeCiclo > 0 ? (hastesAssociadas / hastesDeCiclo) * 100 : null,
    semBase, colheitasSemBase, descartadasAssociadas, baseMudas, baseMudasDescarte, ciclosAssociados: baseCiclos.size,
    motivos: [...motivos.values()].sort((a, b) => b.quantidade - a.quantidade || a.motivo.localeCompare(b.motivo, 'pt-BR')),
  };
}

const formatar = (valor, casas = 0) => Number(valor).toLocaleString("pt-BR", { maximumFractionDigits: casas });
export const formatarPercentual = (valor) => valor === null || valor === undefined || !Number.isFinite(Number(valor)) ? "—" : `${formatar(valor, 1)}%`;
export const formatarCiclo = (dias) => dias === null || dias === undefined || !Number.isFinite(Number(dias)) ? "—" : `${formatar(dias / 7, 1)} sem.`;

export function ResumoMetricas({ resumo }) {
  return (
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
      <div className="bg-card border rounded-lg px-4 py-3">
        <p className="text-xs text-muted-foreground">Ocupação atual{resumo.fixos > 0 ? " (ciclo)" : ""}</p>
        <p className="text-xl font-bold text-primary mt-1">{formatarPercentual(resumo.ocupacao)}</p>
        <p className="text-[11px] text-muted-foreground mt-1">{resumo.ocupacao === null ? "Sem base de ocupação em mudas" : `${resumo.ocupados}/${resumo.capacidade} canteiros com mudas`}</p>
        <p className="text-[11px] text-muted-foreground">{formatar(resumo.totalMudas)} mudas cadastradas{resumo.fixos > 0 ? ` · ${resumo.fixos} canteiros fixos fora do cálculo` : ""}</p>
      </div>
      <div className="bg-card border rounded-lg px-4 py-3">
        <p className="text-xs text-muted-foreground">Produção no período</p>
        <p className="text-xl font-bold text-primary mt-1">{formatar(resumo.hastes)} <span className="text-xs font-normal">hastes</span></p>
        <p className="text-[11px] text-muted-foreground mt-1">Produtividade: {formatarPercentual(resumo.produtividade)}</p>
        <p className="text-[11px] text-muted-foreground">Colhido associado ÷ plantado × 100</p>
        {resumo.hastesSemBase > 0 && <p className="text-[11px] text-amber-700 mt-1">Base parcial: {formatarPercentual(resumo.cobertura)} das hastes de ciclo associadas; {formatar(resumo.hastesSemBase)} sem base.</p>}
      </div>
      <div className="bg-card border rounded-lg px-4 py-3">
        <p className="text-xs text-muted-foreground">Ciclo médio até 1ª colheita</p>
        <p className="text-xl font-bold mt-1">{formatarCiclo(resumo.cicloMedioDias)}</p>
        <p className="text-[11px] text-muted-foreground mt-1">{resumo.amostrasCiclo > 0 ? `${formatar(resumo.cicloMedioDias, 1)} dias · ${resumo.amostrasCiclo} ciclos identificados` : "Sem pares plantio/colheita no período"}</p>
      </div>
      <div className="bg-card border rounded-lg px-4 py-3">
        <p className="text-xs text-muted-foreground">Descarte no período</p>
        <p className="text-xl font-bold text-destructive mt-1">{formatar(resumo.descartadas)} <span className="text-xs font-normal">hastes</span></p>
        <p className="text-[11px] text-muted-foreground mt-1">Descarte associado ÷ plantado: {formatarPercentual(resumo.taxaDescarte)}</p>
        <p className="text-[11px] text-muted-foreground">Conforme registros de descarte</p>
      </div>
    </div>
  );
}

export function NotaMetricas({ resumo }) {
  return (
    <p className="text-xs text-muted-foreground leading-relaxed">
      Ocupação e mudas são o cadastro atual, não histórico. Produção e descarte (hastes) usam a data do lançamento;
      ciclo usa a primeira colheita de cada canteiro/data de plantio, antes do próximo plantio, sem culturas fixas.
      {resumo.baseMudas > 0 && <> Produtividade: {formatar(resumo.hastesAssociadas)} hastes associadas no período ÷ {formatar(resumo.baseMudas)} mudas originalmente plantadas nos ciclos com colheita associada × 100; cada ciclo contado uma vez, sem reduzir a base por mortalidade.</>}
      {resumo.baseMudasDescarte > 0 && <> Descarte: eventos associados ÷ {formatar(resumo.baseMudasDescarte)} mudas dos ciclos com eventos associados × 100.</>}
      {resumo.semBase > 0 && <> {formatar(resumo.semBase)} registros de ciclo sem base de plantio/variedade compatível: volumes preservados, mas fora das taxas. A taxa disponível representa apenas a parte associada.</>}
      {resumo.produtividade === null && " Produtividade sem base confiável fica indisponível (—)."}
    </p>
  );
}

export default function VaoResumoDialog({ open, onClose, estufa, vao, vaos = [], resumo, periodoLabel, variedade, avisoHistorico }) {
  if (!resumo) return null;
  const tituloVaos = lista(vaos).length ? `Vãos ${vaos.join(', ')}` : `Vão ${vao}`;
  return (
    <Dialog open={open} onOpenChange={(aberto) => { if (!aberto) onClose(); }}>
      <DialogContent className="sm:max-w-3xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="pr-6">Estufa {estufa} — {tituloVaos}</DialogTitle>
          <DialogDescription>Resumo dos lados A e B · {periodoLabel}{variedade ? ` · ${variedade}` : ""}. Somente leitura.</DialogDescription>
        </DialogHeader>
        <ResumoMetricas resumo={resumo} />
        <section className="rounded-lg border bg-muted/20 p-4 space-y-2">
          <h2 className="text-sm font-semibold">Motivos de descarte registrados (hastes)</h2>
          {resumo.motivos.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nenhum descarte encontrado nos registros carregados para os vãos e período selecionados.</p>
          ) : (
            <ul className="divide-y divide-border/50">
              {resumo.motivos.map((item) => (
                <li key={item.motivo} className="flex items-center justify-between gap-3 py-2 text-sm">
                  <span>{item.motivo}</span>
                  <span className="text-right shrink-0"><strong>{formatar(item.quantidade)}</strong> hastes <span className="text-xs text-muted-foreground">· {item.registros} registros</span></span>
                </li>
              ))}
            </ul>
          )}
        </section>
        <NotaMetricas resumo={resumo} />
        <p className="text-xs text-muted-foreground">{avisoHistorico || "Análise limitada aos registros retornados pela API de leitura existente."}</p>
      </DialogContent>
    </Dialog>
  );
}
