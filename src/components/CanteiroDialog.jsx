import { useState, useEffect, useMemo, useCallback, useRef } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Archive, AlertTriangle, Leaf, Scissors } from "lucide-react";
import { supabase, canteirosAPI, colheitasAPI, descartesAPI, plantiosAPI, obterStatusLeitura } from "@/api/supabaseClient";
import { getHastesColheita, numeroSeguro } from "@/lib/colheitaHastes";
import { normalizarVariedade } from "@/lib/coresVariedades";
import { isFlorContinua, lerRegistrosPlantioConfiaveis, prepararFechamentoCanteiro } from "@/lib/regrasPlantio";
import { estimarPrevisaoColheita } from "@/lib/ciclosEstufas";
import { toast } from "sonner";
import moment from "moment";

function InfoRow({ label, value, highlight }) {
  return (
    <div className="flex items-center justify-between py-1.5 border-b border-border/50 last:border-0">
      <span className="text-sm text-muted-foreground">{label}</span>
      <span className={`text-sm font-semibold ${highlight ? "text-primary" : ""}`}>{value}</span>
    </div>
  );
}

function origemPrevisao(fonte) {
  if (fonte === "referencia_84_dias") return "Referência sem histórico (12 semanas)";
  if (fonte === "colheita_registrada") return "Primeira colheita registrada";
  if (fonte === "cultura_continua") return "Cultura contínua";
  if (fonte === "encerrado") return "Ciclo encerrado";
  const local = fonte?.startsWith("mesmo_canteiro") ? "Mesmo canteiro" : fonte?.startsWith("mesmo_vao") ? "Mesmo vão" : fonte?.startsWith("mesma_estufa") ? "Mesma estufa" : null;
  if (!local) return "Sem base histórica";
  return `${local} — ${fonte.endsWith("replantio_inferido") ? "delimitado por replantio" : "encerramento explícito"}`;
}

function PrevisaoResumo({ previsao }) {
  const porVariedade = previsao.por_variedade || [];
  return (
    <div className="pt-1 space-y-1">
      <InfoRow label="🌸 Previsão de Colheita" value={previsao.data_estimada ? moment(previsao.data_estimada).format("DD/MM/YYYY") : "—"} highlight />
      <p className="text-xs text-muted-foreground">{origemPrevisao(previsao.fonte)} · {numeroSeguro(previsao.amostras)} ciclo(s) de amostra</p>
      <p className="text-xs text-muted-foreground">{previsao.explicacao}</p>
      {porVariedade.length > 1 && (
        <div className="space-y-2 pt-1">
          {porVariedade.map((item, i) => (
            <div key={`${item.variedade}-${i}`} className="border-t border-border/50 pt-1">
              <InfoRow label={item.variedade} value={item.data_estimada ? moment(item.data_estimada).format("DD/MM/YYYY") : "—"} />
              <p className="text-xs text-muted-foreground">{origemPrevisao(item.fonte)} · {numeroSeguro(item.amostras)} ciclo(s) de amostra</p>
              <p className="text-xs text-muted-foreground">{item.explicacao}</p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

const nomeVariedade = (item) => String(item?.nome || item?.variedade || "").trim();
const chaveVariedade = (nome) => String(normalizarVariedade(String(nome || ""))).toLocaleLowerCase("pt-BR");
const dataValida = (data) => typeof data === "string" && moment(data, "YYYY-MM-DD", true).isValid();

// Comparar o ciclo e a ocupação, sem depender da ordem das variedades ou
// da representação numérica do servidor. Não recalcular nem corrigir quantidades.
function assinaturaOcupacaoFinalizacao(canteiro) {
  return JSON.stringify([
    Number(canteiro.estufa), String(canteiro.lado || "").trim().toUpperCase(),
    Number(canteiro.vao), Number(canteiro.numero ?? canteiro.canteiro),
    canteiro.total_mudas == null ? null : Number(canteiro.total_mudas),
    canteiro.tipo_cultura || null, canteiro.data_plantio || null,
    canteiro.data_plantio_ultimo || null, canteiro.data_finalizacao || null,
    canteiro.variedades.map(v => JSON.stringify([
      v.id ?? null, chaveVariedade(nomeVariedade(v)),
      v.quantidade == null ? null : Number(v.quantidade),
    ])).sort(),
  ]);
}

// Um canteiro misto com Girassol nunca é tratado inteiramente como contínuo.
export function isFixo(canteiro) {
  if (!canteiro) return false;
  const nomes = (canteiro.variedades || []).map(nomeVariedade).filter(Boolean);
  return nomes.length ? nomes.every(nome => isFlorContinua(nome, canteiro)) : canteiro.tipo_cultura === "fixo";
}

function calcularResumoCanteiro({ canteiro, plantios = [], colheitas = [], descartes = [] }) {
  if (!canteiro) return { plantioData: null, colheitaTotal: { hastes: 0, cestos: 0 }, descarteTotal: 0, totalPlantado: null, produtividade: null, hastesProdutividade: 0, cicloAtivo: false, misturaFixa: false };
  const mesmoLocal = (item) =>
    Number(item.estufa) === Number(canteiro.estufa) &&
    String(item.lado || "").trim().toUpperCase() === String(canteiro.lado || "").trim().toUpperCase() &&
    Number(item.vao) === Number(canteiro.vao) &&
    Number(item.canteiro ?? item.numero) === Number(canteiro.numero ?? canteiro.canteiro);
  const locais = plantios.filter(p => mesmoLocal(p) && dataValida(p.data_plantio));
  const inicio = locais.map(p => p.data_plantio).sort().at(-1) ||
    (dataValida(canteiro.data_plantio) ? canteiro.data_plantio : null);
  const nomesAtuais = new Set((canteiro.variedades || []).map(nomeVariedade).filter(Boolean).map(chaveVariedade));
  const fixo = isFixo(canteiro);
  const cicloAtivo = nomesAtuais.size > 0 && !!inicio &&
    (fixo || !dataValida(canteiro.data_finalizacao) || inicio > canteiro.data_finalizacao);
  const plantiosInicio = locais.filter(p => p.data_plantio === inicio && nomesAtuais.has(chaveVariedade(p.variedade)));
  const nomesCiclo = plantiosInicio.length ? new Set(plantiosInicio.map(p => chaveVariedade(p.variedade))) : nomesAtuais;
  const pertenceCiclo = (item, campoData) => cicloAtivo && mesmoLocal(item) &&
    dataValida(item[campoData]) && item[campoData] >= inicio &&
    (!nomeVariedade(item) || nomesCiclo.has(chaveVariedade(nomeVariedade(item))));
  const colhido = colheitas.filter(c => pertenceCiclo(c, "data_colheita"));
  const descartado = descartes.filter(d => pertenceCiclo(d, "data_descarte"));
  const plantiosProdutividade = plantiosInicio.filter(p => !isFlorContinua(p.variedade, canteiro));
  const nomesProdutividade = new Set(plantiosProdutividade.map(p => chaveVariedade(p.variedade)));
  const misturaFixa = (canteiro.variedades || []).some(v => isFlorContinua(nomeVariedade(v), canteiro)) && !fixo;
  const totalOriginal = plantiosProdutividade.reduce((s, p) => s + numeroSeguro(p.quantidade), 0);
  const totalPlantado = cicloAtivo && !fixo && totalOriginal > 0 ? totalOriginal : null;
  const hastesProdutividade = colhido.filter(c =>
    nomesProdutividade.has(chaveVariedade(c.variedade)) || (!nomeVariedade(c) && !misturaFixa)
  ).reduce((s, c) => s + getHastesColheita(c), 0);
  return {
    plantioData: cicloAtivo ? inicio : null,
    colheitaTotal: {
      hastes: colhido.reduce((s, c) => s + getHastesColheita(c), 0),
      cestos: colhido.reduce((s, c) => s + numeroSeguro(c.cestos), 0),
    },
    descarteTotal: descartado.reduce((s, d) => s + numeroSeguro(d.quantidade), 0),
    totalPlantado,
    produtividade: totalPlantado === null ? null : (hastesProdutividade / totalPlantado) * 100,
    hastesProdutividade,
    cicloAtivo,
    misturaFixa,
  };
}

export default function CanteiroDialog({ canteiro, open, onClose, onSaved, dadosEstufas }) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [dadosLidos, setDadosLidos] = useState(null);
  const [erroLeitura, setErroLeitura] = useState("");
  const [avisoLeitura, setAvisoLeitura] = useState("");
  const leituraAtual = useRef(0);
  const finalizacaoEmCurso = useRef(false);
  const [showDescarte, setShowDescarte] = useState(false);
  const [descarteForm, setDescarteForm] = useState({ variedade: "", quantidade: "", motivo: "Qualidade", observacao: "" });
  const [showFinalizarConfirm, setShowFinalizarConfirm] = useState(false);
  const [obsFinalizacao, setObsFinalizacao] = useState("");
  const [avisoFinalizacao, setAvisoFinalizacao] = useState("");

  const fixo = isFixo(canteiro);
  const resumo = useMemo(() => calcularResumoCanteiro({ canteiro, ...(dadosLidos || {}) }), [canteiro, dadosLidos]);
  const { plantioData, colheitaTotal, descarteTotal, totalPlantado, produtividade, hastesProdutividade, cicloAtivo, misturaFixa } = resumo;
  const previsao = useMemo(() => estimarPrevisaoColheita({ canteiro, ...(dadosLidos || {}) }), [canteiro, dadosLidos]);

  const loadData = useCallback(async ({ atualizar = false } = {}) => {
    if (!canteiro) return;
    const leitura = ++leituraAtual.current;
    setLoading(true);
    setErroLeitura("");
    setAvisoLeitura("");
    try {
      let dados;
      if (!atualizar && dadosEstufas) {
        dados = dadosEstufas;
      } else {
        const [plantios, colheitas, descartes, canteiros] = await Promise.all([
          plantiosAPI.listAll(),
          colheitasAPI.listAll(),
          descartesAPI.listAll(),
          canteirosAPI.list(),
        ]);
        dados = { plantios, colheitas, descartes, canteiros };
        const cache = ["plantios", "colheitas", "descartes"].some(tabela =>
          obterStatusLeitura(`cache_${tabela}_completo_todos`)?.origem === "cache"
        );
        if (cache && leitura === leituraAtual.current) {
          setAvisoLeitura("Dados da última base completa salva; a conexão não permitiu confirmar atualização no servidor.");
        }
      }
      if (!["plantios", "colheitas", "descartes", "canteiros"].every(chave => Array.isArray(dados[chave]))) {
        throw new Error("A base completa de Estufas não está disponível.");
      }
      if (leitura === leituraAtual.current) setDadosLidos(dados);
    } catch (erro) {
      if (leitura === leituraAtual.current) {
        setDadosLidos(null);
        setErroLeitura(`Não foi possível carregar os dados deste canteiro: ${erro.message || "tente novamente"}. Os indicadores não foram calculados.`);
      }
    } finally {
      if (leitura === leituraAtual.current) setLoading(false);
    }
  }, [canteiro, dadosEstufas]);

  useEffect(() => {
    if (canteiro && open) {
      setShowFinalizarConfirm(false);
      setObsFinalizacao("");
      setAvisoFinalizacao("");
      setShowDescarte(false);
      loadData();
    }
    return () => { leituraAtual.current += 1; };
  }, [canteiro, open, loadData]);

  // Computed dates (apenas para ciclo)
  const dataCorteLuz = plantioData ? moment(plantioData).add(25, "days").format("DD/MM/YYYY") : "—";
  const diasDesdeP = plantioData ? moment().diff(moment(plantioData), "days") : null;

  async function finalizarVao() {
    if (finalizacaoEmCurso.current) return;
    // A fila existente sincroniza lançamentos, não updates de Canteiro.
    // Nunca anunciar uma finalização salva que não poderá ser sincronizada.
    if (!navigator.onLine) {
      const mensagem = "Para finalizar o canteiro, conecte-se à internet. Nenhuma finalização foi gravada; seus lançamentos offline continuam preservados.";
      setAvisoFinalizacao(mensagem);
      toast.warning(mensagem, { duration: 6000 });
      return;
    }
    finalizacaoEmCurso.current = true;
    setAvisoFinalizacao("");
    setSaving(true);
    try {
      if (canteiro?.id == null || !Array.isArray(canteiro.variedades)) {
        throw new Error("Identificação ou ocupação do canteiro indisponível. Atualize a página antes de finalizar.");
      }
      // get consulta o servidor pelo ID, sem cache/fallback. As listas exibidas
      // no diálogo são apenas informativas e nunca autorizam este update.
      const assinaturaExibida = assinaturaOcupacaoFinalizacao(canteiro);
      const atual = await canteirosAPI.get(canteiro.id);
      if (!atual || atual.id !== canteiro.id || !Array.isArray(atual.variedades)) {
        throw new Error("Canteiro não encontrado ou identidade inválida. Atualize a página antes de finalizar.");
      }
      if (assinaturaOcupacaoFinalizacao(atual) !== assinaturaExibida) {
        throw new Error("A identidade, o ciclo ou a ocupação deste canteiro mudou no servidor. Atualize a página e confira o canteiro antes de finalizar; nenhuma finalização foi gravada.");
      }
      if (!navigator.onLine) throw new Error("A conexão foi interrompida. Reconecte-se e atualize o canteiro antes de finalizar; nenhuma finalização foi gravada.");
      const local = { estufa: atual.estufa, lado: atual.lado, vao: atual.vao, canteiro: atual.numero ?? atual.canteiro };
      const [plantios, colheitas, descartes] = await Promise.all([
        lerRegistrosPlantioConfiaveis(supabase, "plantios", local),
        lerRegistrosPlantioConfiaveis(supabase, "colheitas", local),
        lerRegistrosPlantioConfiaveis(supabase, "descartes", local),
      ]);
      if (![plantios, colheitas, descartes].every(Array.isArray)) {
        throw new Error("Histórico completo indisponível. Atualize a página antes de finalizar; nenhuma finalização foi gravada.");
      }
      if (!navigator.onLine) throw new Error("A conexão foi interrompida. Reconecte-se e atualize o canteiro antes de finalizar; nenhuma finalização foi gravada.");
      // Fechar somente o ciclo de Crisântemo/Girassol; flores contínuas e
      // suas quantidades permanecem ocupando o canteiro.
      const fechamento = prepararFechamentoCanteiro(
        atual,
        plantios,
        colheitas,
        descartes,
      );
      const historicoPayload = {
        ...fechamento,
        observacao_finalizacao: obsFinalizacao || fechamento.observacao_finalizacao,
      };

      if (!navigator.onLine) throw new Error("A conexão foi interrompida. Reconecte-se e atualize o canteiro antes de finalizar; nenhuma finalização foi gravada.");
      await canteirosAPI.update(atual.id, historicoPayload);
      toast.success(historicoPayload.variedades?.length
        ? "Ciclo finalizado! Histórico salvo e flores contínuas preservadas."
        : "Ciclo finalizado! Histórico salvo e canteiro liberado para novo plantio.");
      setShowFinalizarConfirm(false);
      onSaved();
      onClose();
    } catch (err) {
      const mensagem = "Erro ao finalizar: " + (err.message || "tente novamente");
      setAvisoFinalizacao(mensagem);
      toast.error(mensagem);
    } finally {
      finalizacaoEmCurso.current = false;
      setSaving(false);
    }
  }

  if (!canteiro) return null;

  // ── Tipo da cultura no título ──────────────────────────────────────────────
  const tipoBadge = fixo
    ? <Badge className="ml-2 bg-emerald-100 text-emerald-700 border-emerald-200 text-[10px]"><Leaf className="w-3 h-3 mr-1" />Flor de Corte Fixa</Badge>
    : <Badge className="ml-2 bg-blue-100 text-blue-700 border-blue-200 text-[10px]"><Scissors className="w-3 h-3 mr-1" />Ciclo</Badge>;

  return (
    <Dialog open={open} onOpenChange={onClose}>
      <DialogContent className="sm:max-w-md" onInteractOutside={(e) => e.preventDefault()}>
        <DialogHeader>
          <DialogTitle className="text-base flex items-center flex-wrap gap-1">
            Estufa {canteiro.estufa} — Lado {canteiro.lado} — Vão {canteiro.vao} — Canteiro {canteiro.numero}
            {tipoBadge}
          </DialogTitle>
        </DialogHeader>

        {loading ? (
          <div className="flex items-center justify-center py-8">
            <div className="w-6 h-6 border-4 border-primary/20 border-t-primary rounded-full animate-spin" />
          </div>
        ) : erroLeitura ? (
          <div role="alert" className="space-y-3 py-3 text-sm text-destructive">
            <p>{erroLeitura}</p>
            <Button variant="outline" onClick={() => loadData({ atualizar: true })}>Tentar novamente</Button>
          </div>
        ) : showFinalizarConfirm ? (
          // ── Tela de confirmação de finalização (apenas para ciclo) ──────────
          <div className="space-y-4 py-2">
            {avisoFinalizacao && <div role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">{avisoFinalizacao}</div>}
            <div className="flex items-start gap-3 p-3 bg-destructive/5 border border-destructive/20 rounded-lg">
              <AlertTriangle className="w-5 h-5 text-destructive shrink-0 mt-0.5" />
              <div className="text-sm">
                <p className="font-semibold text-destructive">Finalizar e arquivar este ciclo</p>
                <p className="text-muted-foreground mt-1">O histórico do ciclo será salvo. Flores contínuas, como Statice e Limonium, continuarão cadastradas no canteiro.</p>
              </div>
            </div>

            <div className="bg-muted/30 rounded-lg p-3 space-y-1.5 text-xs">
              <p className="font-semibold text-muted-foreground uppercase text-[10px] mb-2">Resumo do Ciclo</p>
              {(canteiro.variedades || []).map((v, i) => (
                <p key={i}><span className="text-muted-foreground">{v.nome || v.variedade}:</span> <span className="font-semibold">{v.quantidade} mudas</span></p>
              ))}
              <div className="border-t border-border/50 pt-1.5 mt-1.5 space-y-1">
                <p><span className="text-muted-foreground">Plantio:</span> <span className="font-semibold">{plantioData ? moment(plantioData).format("DD/MM/YYYY") : "—"}</span></p>
                <p><span className="text-muted-foreground">Total colhido:</span> <span className="font-semibold text-primary">{colheitaTotal.hastes} hastes</span></p>
                <p><span className="text-muted-foreground">Total descartado:</span> <span className="font-semibold text-destructive">{descarteTotal} hastes</span></p>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs">Observação (opcional)</Label>
              <Input
                placeholder="Ex: Colheita finalizada, qualidade boa"
                value={obsFinalizacao}
                onChange={(e) => setObsFinalizacao(e.target.value)}
              />
            </div>
            <DialogFooter className="flex gap-2">
              <Button variant="outline" onClick={() => setShowFinalizarConfirm(false)}>Voltar</Button>
              <Button variant="destructive" onClick={finalizarVao} disabled={saving || fixo}>
                <Archive className="w-4 h-4 mr-1" />
                {saving ? "Arquivando..." : "Confirmar Finalização"}
              </Button>
            </DialogFooter>
          </div>
        ) : (
          <div className="max-h-[70vh] overflow-y-auto pr-1">
            <div className="space-y-4 pt-1">
              {avisoLeitura && <p role="status" className="text-xs text-amber-700">{avisoLeitura}</p>}

              {/* Banner de cultura fixa */}
              {fixo && (
                <div className="flex items-start gap-2 p-3 bg-emerald-50 border border-emerald-200 rounded-lg">
                  <Leaf className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                  <div className="text-xs text-emerald-700">
                    <p className="font-semibold">Flor de Corte Fixa — produção contínua</p>
                    <p className="mt-0.5 text-emerald-600">Este canteiro não precisa ser finalizado. A colheita é registrada em hastes semanalmente.</p>
                  </div>
                </div>
              )}

              {/* Histórico arquivado independe da ocupação atual ser contínua. */}
              {dataValida(canteiro.data_finalizacao) && (
                <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 space-y-0.5">
                  <p className="text-xs font-semibold text-amber-700 uppercase mb-2">📦 Último Ciclo Finalizado em {moment(canteiro.data_finalizacao).format("DD/MM/YYYY")}</p>
                  {(canteiro.variedades_ultimo_ciclo || []).map((v, i) => (
                    <InfoRow key={i} label={v.nome || v.variedade} value={`${v.quantidade} mudas`} />
                  ))}
                  {getHastesColheita({ hastes: canteiro.total_colhido_hastes, pressas: canteiro.total_colhido_pressas }) > 0 && (
                    <InfoRow label="🌸 Colhido" value={`${getHastesColheita({ hastes: canteiro.total_colhido_hastes, pressas: canteiro.total_colhido_pressas })} hastes`} highlight />
                  )}
                  {numeroSeguro(canteiro.total_descartado) > 0 && (
                    <InfoRow label="🗑 Descartado" value={`${numeroSeguro(canteiro.total_descartado)} hastes`} />
                  )}
                  {canteiro.observacao_finalizacao && (
                    <p className="text-xs text-amber-600 mt-1 italic">"{canteiro.observacao_finalizacao}"</p>
                  )}
                </div>
              )}

              {/* Conteúdo principal */}
              {numeroSeguro(canteiro.total_mudas) > 0 || fixo || cicloAtivo ? (
                <>
                  {/* Para cultura fixa: mostrar variedades e colheita acumulada */}
                  {fixo ? (
                    <>
                      <div className="rounded-lg border bg-muted/20 p-3 space-y-0.5">
                        <p className="text-xs font-semibold text-muted-foreground uppercase mb-2">Variedades Plantadas</p>
                        {(canteiro.variedades || []).length === 0 ? (
                          <p className="text-sm text-muted-foreground italic">Nenhuma variedade cadastrada</p>
                        ) : (
                          canteiro.variedades.map((v, i) => (
                            <InfoRow key={i} label={v.nome || v.variedade} value={`Vão ${canteiro.vao}`} />
                          ))
                        )}
                      </div>

                      <div className="rounded-lg border bg-muted/20 p-3 space-y-0.5">
                        <p className="text-xs font-semibold text-muted-foreground uppercase mb-2">Produção Acumulada (Hastes)</p>
                        <InfoRow label="✂️ Hastes colhidas" value={colheitaTotal.hastes} highlight={colheitaTotal.hastes > 0} />
                        <InfoRow label="🗑 Hastes descartadas" value={descarteTotal} />
                        <p className="text-xs text-muted-foreground pt-1">Cultura contínua: produtividade por mudas não se aplica.</p>
                      </div>
                    </>
                  ) : (
                    <>
                      {/* Datas do ciclo (apenas para ciclo) */}
                      <div className="rounded-lg border bg-muted/20 p-3 space-y-0.5">
                        <p className="text-xs font-semibold text-muted-foreground uppercase mb-2">Ciclo de Cultivo</p>
                        <InfoRow label="📅 Data de Plantio" value={plantioData ? moment(plantioData).format("DD/MM/YYYY") : "—"} />
                        <InfoRow
                          label="✂️ Corte de Luz (25 dias)"
                          value={dataCorteLuz}
                          highlight={diasDesdeP !== null && diasDesdeP >= 23 && diasDesdeP <= 27}
                        />
                        <PrevisaoResumo previsao={previsao} />
                        {diasDesdeP !== null && (
                          <InfoRow label="⏱ Dias desde plantio" value={`${diasDesdeP} dias`} />
                        )}
                      </div>

                      {/* Variedades */}
                      <div className="rounded-lg border bg-muted/20 p-3 space-y-0.5">
                        <p className="text-xs font-semibold text-muted-foreground uppercase mb-2">Variedades Plantadas</p>
                        {(canteiro.variedades || []).length === 0 ? (
                          <p className="text-sm text-muted-foreground italic">Nenhuma variedade</p>
                        ) : (
                          canteiro.variedades.map((v, i) => (
                            <InfoRow key={i} label={v.nome || v.variedade} value={`${v.quantidade} mudas`} />
                          ))
                        )}
                        <div className="mt-2 pt-2 border-t border-border/50 flex items-center justify-between">
                          <span className="text-xs text-muted-foreground">Total</span>
                          <span className="text-sm font-bold text-primary">{canteiro.total_mudas || 0} / 2000</span>
                        </div>
                      </div>

                      {/* Colheita e Descarte */}
                      <div className="rounded-lg border bg-muted/20 p-3 space-y-0.5">
                        <p className="text-xs font-semibold text-muted-foreground uppercase mb-2">Produção Acumulada</p>
                        <InfoRow label="🌿 Hastes colhidas" value={colheitaTotal.hastes} highlight={colheitaTotal.hastes > 0} />
                        <InfoRow label="🗑 Hastes descartadas" value={descarteTotal} />
                      </div>

                      {/* Produtividade (apenas ciclo) */}
                      <div className="rounded-lg border bg-gradient-to-br from-accent/10 to-primary/5 p-3 space-y-2">
                        <p className="text-xs font-semibold text-muted-foreground uppercase mb-1">📊 Produtividade do Canteiro</p>
                        <div className="flex items-center justify-between text-sm">
                          <span className="text-muted-foreground">Colhido / plantado</span>
                          <span className="font-bold text-primary">{produtividade === null ? "—" : `${Math.round(produtividade)}%`}</span>
                        </div>
                        {produtividade === null ? (
                          <p role="status" className="text-xs text-amber-700">Sem quantidade original de plantio compatível com o início do ciclo atual; não é possível calcular a produtividade.</p>
                        ) : (
                          <>
                            <div className="h-2 bg-muted rounded-full overflow-hidden">
                              <div className="h-full bg-primary rounded-full" style={{ width: `${Math.min(produtividade, 100)}%` }} />
                            </div>
                            <p className="text-xs text-muted-foreground">{hastesProdutividade} hastes colhidas ÷ {totalPlantado} mudas originalmente plantadas × 100. Descartes não reduzem a base.</p>
                          </>
                        )}
                        {misturaFixa && <p className="text-xs text-muted-foreground">Variedades contínuas não entram no percentual por mudas. Apenas variedades de ciclo com plantio na data inicial são comparadas.</p>}
                      </div>

                      {/* Descarte de hastes (apenas ciclo) */}
                      <div className="border-t pt-3">
                        <div className="flex items-center justify-between mb-2">
                          <Label className="text-sm font-medium">Descarte de Hastes</Label>
                          <Button variant="ghost" size="sm" onClick={() => setShowDescarte(!showDescarte)} className="text-xs h-7">
                            {showDescarte ? "Ocultar" : "+ Registrar"}
                          </Button>
                        </div>
                        {showDescarte && (
                          <div className="space-y-2 bg-muted/30 rounded-lg p-3">
                            <Input
                              placeholder="Variedade"
                              value={descarteForm.variedade}
                              onChange={(e) => setDescarteForm({ ...descarteForm, variedade: e.target.value })}
                            />
                            <Input
                              type="number"
                              placeholder="Quantidade de hastes"
                              value={descarteForm.quantidade}
                              onChange={(e) => setDescarteForm({ ...descarteForm, quantidade: e.target.value })}
                            />
                            <select
                              className="w-full h-9 rounded-md border border-input bg-transparent px-3 py-1 text-sm"
                              value={descarteForm.motivo}
                              onChange={(e) => setDescarteForm({ ...descarteForm, motivo: e.target.value })}
                            >
                              {["Doença", "Praga", "Qualidade", "Excesso", "Outro"].map((m) => (
                                <option key={m} value={m}>{m}</option>
                              ))}
                            </select>
                            <Input
                              placeholder="Observação (opcional)"
                              value={descarteForm.observacao}
                              onChange={(e) => setDescarteForm({ ...descarteForm, observacao: e.target.value })}
                            />
                            <Button
                              size="sm"
                              variant="destructive"
                              className="w-full"
                              disabled={saving || !descarteForm.variedade || !descarteForm.quantidade}
                              onClick={async () => {
                                setSaving(true);
                                try {
                                  const qtd = Number(descarteForm.quantidade);
                                  if (!Number.isSafeInteger(qtd) || qtd <= 0) throw new Error("Informe uma quantidade inteira positiva de hastes.");
                                  await descartesAPI.create({
                                    estufa: canteiro.estufa,
                                    lado: canteiro.lado,
                                    vao: canteiro.vao,
                                    canteiro: canteiro.numero,
                                    variedade: descarteForm.variedade,
                                    quantidade: qtd,
                                    motivo: descarteForm.motivo,
                                    observacao: descarteForm.observacao,
                                    data_descarte: new Date().toISOString().split("T")[0],
                                  });
                                  const novasVarEdades = (canteiro.variedades || []).map((v) =>
                                    (v.nome || v.variedade) === descarteForm.variedade
                                      ? { ...v, quantidade: Math.max(0, numeroSeguro(v.quantidade) - qtd) }
                                      : v
                                  );
                                  const novoTotal = novasVarEdades.reduce((s, v) => s + numeroSeguro(v.quantidade), 0);
                                  await canteirosAPI.update(canteiro.id, {
                                    variedades: novasVarEdades,
                                    total_mudas: novoTotal,
                                  });
                                  canteiro.variedades = novasVarEdades;
                                  canteiro.total_mudas = novoTotal;
                                  toast.success("Descarte de hastes registrado e estoque atualizado!");
                                  setDescarteForm({ variedade: "", quantidade: "", motivo: "Qualidade", observacao: "" });
                                  setShowDescarte(false);
                                  await loadData({ atualizar: true });
                                } catch (erro) {
                                  toast.error("Erro ao registrar descarte: " + (erro.message || "tente novamente"));
                                } finally {
                                  setSaving(false);
                                }
                              }}
                            >
                              Confirmar Descarte
                            </Button>
                          </div>
                        )}
                      </div>

                      {/* Botão Finalizar (apenas ciclo) */}
                      <Button
                        variant="outline"
                        className="w-full border-destructive/30 text-destructive hover:bg-destructive/5"
                        onClick={() => setShowFinalizarConfirm(true)}
                      >
                        <Archive className="w-4 h-4 mr-2" /> Finalizar e Liberar Canteiro
                      </Button>
                    </>
                  )}
                </>
              ) : (
                <div className="text-center py-8 text-muted-foreground">
                  <p className="text-sm">Este canteiro está vazio.</p>
                  <p className="text-xs mt-1">Registre um plantio para começar.</p>
                </div>
              )}
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
