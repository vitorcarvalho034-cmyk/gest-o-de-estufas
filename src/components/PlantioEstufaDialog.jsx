import { useEffect, useRef, useState } from "react";
import { supabase, plantiosAPI, canteirosAPI } from "@/api/supabaseClient";
import { ClipboardList, Info, Plus, Trash2, AlertCircle, AlertTriangle, CheckCircle2, RotateCcw, ArrowRightLeft, X } from "lucide-react";
import { printCroquiFromPlantios } from "@/components/CroquiPrint";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "sonner";
import moment from "moment";
import { getVaosArray } from "@/lib/estufasConfig";
import {
  canteiroExigeFechamento, lerRegistrosPlantioConfiaveis, selecionarUltimoCroqui,
  semanaAnoPlantio, registrosDoCroqui, planejarNovoPlantio, planejarEdicaoCroqui,
  prepararFechamentoCanteiro, validarLotePlantio,
} from "@/lib/regrasPlantio";

const EMPTY_VARIEDADE = { variedade: "", quantidade: "" };
const temOcupacao = (canteiro) => Number(canteiro.total_mudas) > 0 || (canteiro.variedades || []).some(v => v.quantidade == null || Number(v.quantidade) > 0);

function emptyLado() {
  return {
    canteiros: [
      [{ ...EMPTY_VARIEDADE }],
      [{ ...EMPTY_VARIEDADE }],
      [{ ...EMPTY_VARIEDADE }],
      [{ ...EMPTY_VARIEDADE }],
    ],
  };
}

function emptyVao(data) {
  return {
    vaoNum: null,
    data: data || moment().format("YYYY-MM-DD"),
    ladoA: emptyLado(),
    ladoB: emptyLado(),
  };
}

// Componente de canteiro individual
function CanteiroBlock({ canteiro, variedades, onChange, ocupado, bloqueado }) {
  const total = variedades.reduce((s, v) => s + (parseInt(v.quantidade) || 0), 0);
  const over = total > 2000;

  function updateVariedade(idx, field, value) {
    const updated = variedades.map((v, i) => i === idx ? { ...v, [field]: value } : v);
    onChange(updated);
  }

  function addVariedade() {
    if (variedades.length >= 4) return;
    onChange([...variedades, { ...EMPTY_VARIEDADE }]);
  }

  function removeVariedade(idx) {
    const updated = variedades.filter((_, i) => i !== idx);
    onChange(updated.length > 0 ? updated : [{ ...EMPTY_VARIEDADE }]);
  }

  return (
    <div className={`rounded-lg border p-2.5 space-y-1.5 ${bloqueado ? "border-red-400 bg-red-50" : over ? "border-destructive/50 bg-destructive/5" : "border-border bg-muted/20"}`}>
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-1.5">
          <span className="text-xs font-bold text-muted-foreground uppercase">C{canteiro}</span>
          {ocupado && !bloqueado && (
            <span className="text-[10px] bg-orange-100 text-orange-700 border border-orange-200 rounded px-1 py-0.5 font-medium">
              Ocupado
            </span>
          )}
          {bloqueado && (
            <span className="text-[10px] bg-red-100 text-red-700 border border-red-200 rounded px-1 py-0.5 font-medium flex items-center gap-0.5">
              <AlertCircle className="w-2.5 h-2.5" /> Ciclo ativo
            </span>
          )}
        </div>
        <span className={`text-[10px] font-semibold ${over ? "text-destructive" : total > 1600 ? "text-amber-600" : "text-muted-foreground"}`}>
          {total}/2000
        </span>
      </div>

      <div className="h-1 bg-muted rounded-full overflow-hidden">
        <div
          className={`h-full rounded-full transition-all ${bloqueado ? "bg-red-400" : over ? "bg-destructive" : total > 1600 ? "bg-amber-400" : "bg-primary"}`}
          style={{ width: `${Math.min((total / 2000) * 100, 100)}%` }}
        />
      </div>

      {variedades.map((v, idx) => (
        <div key={idx} className="grid grid-cols-[1fr_70px_22px] gap-1 items-center">
          <Input
            placeholder="Variedade"
            value={v.variedade}
            onChange={(e) => updateVariedade(idx, "variedade", e.target.value)}
            className="h-6 text-[11px] px-2"
          />
          <Input
            type="number"
            placeholder="Qtd"
            value={v.quantidade}
            onChange={(e) => updateVariedade(idx, "quantidade", e.target.value)}
            min={1}
            max={2000}
            className="h-6 text-[11px] px-2"
          />
          <button
            onClick={() => removeVariedade(idx)}
            className="text-muted-foreground hover:text-destructive transition-colors flex items-center justify-center"
          >
            <Trash2 className="w-3 h-3" />
          </button>
        </div>
      ))}

      {variedades.length < 4 && (
        <button
          onClick={addVariedade}
          className="flex items-center gap-1 text-[11px] text-primary hover:text-primary/80 transition-colors"
        >
          <Plus className="w-3 h-3" /> Variedade
        </button>
      )}

      {over && (
        <div className="flex items-center gap-1 text-[11px] text-destructive">
          <AlertCircle className="w-3 h-3" /> Limite excedido
        </div>
      )}
    </div>
  );
}

// Bloco de um vão (Lado A + Lado B)
function VaoBlock({ vaoData, vaosArray, canteirosOcupados, onUpdate, onRemove }) {
  const { vaoNum, data, ladoA, ladoB } = vaoData;

  const temCicloAtivo = vaoNum && canteirosOcupados.some(c => Number(c.vao) === Number(vaoNum) && canteiroExigeFechamento(c));

  function updateLadoCanteiro(lado, cantIdx, variedades) {
    const ladoKey = lado === "A" ? "ladoA" : "ladoB";
    const novoLado = {
      ...vaoData[ladoKey],
      canteiros: vaoData[ladoKey].canteiros.map((c, i) => i === cantIdx ? variedades : c),
    };
    onUpdate({ ...vaoData, [ladoKey]: novoLado });
  }

  function isCanteiroOcupado(lado, cantNum) {
    return canteirosOcupados.some(
      c => Number(c.vao) === Number(vaoNum) && c.lado === lado && Number(c.numero) === cantNum
    );
  }

  return (
    <div className={`border rounded-xl p-3 space-y-3 bg-card ${temCicloAtivo ? "border-red-300" : "border-border"}`}>
      {/* Header do vão */}
      <div className="flex items-center gap-3 flex-wrap">
        <div className="flex items-center gap-2">
          <span className="text-xs font-bold text-muted-foreground uppercase">VÃO</span>
          <Select value={String(vaoNum || "")} onValueChange={(v) => onUpdate({ ...vaoData, vaoNum: parseInt(v) })}>
            <SelectTrigger className="h-7 w-24 text-xs">
              <SelectValue placeholder="—" />
            </SelectTrigger>
            <SelectContent>
              {vaosArray.map((n) => (
                <SelectItem key={n} value={String(n)}>Vão {n}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <Input
          type="date"
          value={data}
          onChange={(e) => onUpdate({ ...vaoData, data: e.target.value })}
          className="h-7 text-xs w-36"
        />
        {temCicloAtivo && (
          <span className="flex items-center gap-1 text-[11px] bg-red-50 border border-red-200 text-red-700 rounded px-2 py-0.5 font-medium">
            <AlertTriangle className="w-3 h-3" /> Ciclo ativo — precisa fechar antes
          </span>
        )}
        <button
          onClick={onRemove}
          className="ml-auto text-muted-foreground hover:text-destructive transition-colors"
          title="Remover vão"
        >
          <Trash2 className="w-4 h-4" />
        </button>
      </div>

      {/* Lado B */}
      <div>
        <div className="text-[11px] font-semibold text-muted-foreground uppercase mb-2 px-1">Lado B</div>
        <div className="grid grid-cols-2 gap-2">
          {ladoB.canteiros.map((vars, idx) => (
            <CanteiroBlock
              key={idx}
              canteiro={idx + 1}
              variedades={vars}
              onChange={(v) => updateLadoCanteiro("B", idx, v)}
              ocupado={isCanteiroOcupado("B", idx + 1)}
              bloqueado={Boolean(temCicloAtivo)}
            />
          ))}
        </div>
      </div>

      {/* Separador entrada */}
      <div className="flex items-center gap-2 text-[10px] text-muted-foreground">
        <div className="flex-1 border-t border-dashed border-border" />
        <span>↑ Entrada ↑</span>
        <div className="flex-1 border-t border-dashed border-border" />
      </div>

      {/* Lado A */}
      <div>
        <div className="text-[11px] font-semibold text-muted-foreground uppercase mb-2 px-1">Lado A</div>
        <div className="grid grid-cols-2 gap-2">
          {ladoA.canteiros.map((vars, idx) => (
            <CanteiroBlock
              key={idx}
              canteiro={idx + 1}
              variedades={vars}
              onChange={(v) => updateLadoCanteiro("A", idx, v)}
              ocupado={isCanteiroOcupado("A", idx + 1)}
              bloqueado={Boolean(temCicloAtivo)}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

// Dialog de conflito de ciclo ativo
function ConflitoCicloDialog({ open, conflitos, onFecharCanteiro, onFecharVao, onCancelar, busy }) {
  const vaosUnicos = [...new Set(conflitos.map(c => c.vao))];

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o && !busy) onCancelar(); }}>
      <DialogContent className="sm:max-w-lg" onInteractOutside={(e) => e.preventDefault()}>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-red-700">
            <AlertTriangle className="w-5 h-5" />
            Ciclos Ativos Detectados
          </DialogTitle>
        </DialogHeader>
        <div className="space-y-4 py-2">
          <p className="text-sm text-muted-foreground">
            Qualquer ciclo ativo de Crisântemo/Girassol bloqueia o vão inteiro, nos lados A e B. Feche esses ciclos antes do novo plantio. Flores contínuas serão preservadas.
          </p>

          <div className="space-y-3 max-h-64 overflow-y-auto">
            {conflitos.map((c, idx) => (
              <div key={idx} className="flex items-center justify-between p-3 bg-red-50 border border-red-200 rounded-lg">
                <div>
                  <p className="text-sm font-semibold text-red-800">
                    E{c.estufa} — {c.lado} — Vão {c.vao} — C{c.numero}
                  </p>
                  <p className="text-xs text-red-600 mt-0.5">
                    {(c.variedades || []).map(v => `${v.nome || v.variedade} (${v.quantidade})`).join(", ") || "Sem variedades"}
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => onFecharCanteiro(c)}
                  className="text-red-700 border-red-300 hover:bg-red-100 text-xs ml-2 shrink-0"
                >
                  Fechar Canteiro
                </Button>
              </div>
            ))}
          </div>

          {vaosUnicos.length > 0 && (
            <div className="border-t border-border pt-3 space-y-2">
              <p className="text-xs font-semibold text-muted-foreground uppercase">Fechar somente os ciclos ativos do vão:</p>
              <div className="flex flex-wrap gap-2">
                {vaosUnicos.map(vao => (
                  <Button
                    key={vao}
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => onFecharVao(vao)}
                    className="text-orange-700 border-orange-300 hover:bg-orange-50 text-xs"
                  >
                    Fechar ciclos do Vão {vao}
                  </Button>
                ))}
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" disabled={busy} onClick={onCancelar} className="gap-1.5">
              <X className="w-4 h-4" /> Cancelar
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export default function PlantioEstufaDialog({ open, onClose, onSaved, initialPlantios = null, initialEstufa = null }) {
  const [step, setStep] = useState("select"); // "select" | "edit"
  const [estufa, setEstufa] = useState(null);
  const [vaos, setVaos] = useState([]);
  const [canteirosOcupados, setCanteirosOcupados] = useState([]);
  const [ultimaDataPlantio, setUltimaDataPlantio] = useState(null);
  const [saving, setSaving] = useState(false);
  const [loadingCroqui, setLoadingCroqui] = useState(false);
  const [conflitosDialog, setConflitosDialog] = useState({ open: false, conflitos: [] });
  const [originalPlantios, setOriginalPlantios] = useState([]);
  const [estufaOriginal, setEstufaOriginal] = useState(null);

  const modoEdicao = originalPlantios.length > 0;
  const operacaoEmCurso = useRef(false);

  function montarVaos(plantiosSelecionados, preservarIds = false) {
    const porVao = {};
    for (const p of plantiosSelecionados) {
      if (!porVao[p.vao]) porVao[p.vao] = { ladoA: {}, ladoB: {}, datas: [] };
      const grupo = porVao[p.vao];
      grupo.datas.push(p.data_plantio);
      const ladoKey = p.lado === "A" ? "ladoA" : "ladoB";
      const cantIdx = Number(p.canteiro) - 1;
      if (cantIdx < 0 || cantIdx > 3) throw new Error("Croqui com canteiro inválido; revise o cadastro.");
      if (!grupo[ladoKey][cantIdx]) grupo[ladoKey][cantIdx] = [];
      grupo[ladoKey][cantIdx].push({ variedade: p.variedade || "", quantidade: String(p.quantidade || ""),
        ...(preservarIds ? { plantioId: p.id, dataOriginal: p.data_plantio } : {}),
      });
    }
    return Object.entries(porVao).map(([vaoNum, lados]) => {
      const montarLado = (ladoData) => ({
        canteiros: [0, 1, 2, 3].map(i => ladoData[i]?.length ? ladoData[i] : [{ ...EMPTY_VARIEDADE }]),
      });
      const data = preservarIds ? [...lados.datas].sort().at(-1) : moment().format("YYYY-MM-DD");
      return { vaoNum: Number(vaoNum), data, ...(preservarIds ? { dataOriginal: data } : {}),
        ladoA: montarLado(lados.ladoA), ladoB: montarLado(lados.ladoB) };
    }).sort((a, b) => a.vaoNum - b.vaoNum);
  }

  useEffect(() => {
    if (!open || !initialPlantios?.length) return;
    let cancelado = false;
    const numeroEstufa = Number(initialEstufa || initialPlantios[0]?.estufa);
    setLoadingCroqui(true);
    // A lista exibida pode estar filtrada ou antiga: recarregar a semana completa para edição.
    Promise.all([
      lerRegistrosPlantioConfiaveis(supabase, "plantios", { estufa: numeroEstufa }),
      lerRegistrosPlantioConfiaveis(supabase, "canteiros", { estufa: numeroEstufa }),
    ]).then(([todos, cants]) => {
      if (cancelado) return;
      const ref = semanaAnoPlantio(initialPlantios[0]);
      const plantios = todos.filter(p => {
        const semana = semanaAnoPlantio(p);
        return semana.ano === ref.ano && semana.semana === ref.semana;
      });
      if (!plantios.length) throw new Error("Croqui não encontrado. Atualize a página antes de editar.");
      setEstufa(numeroEstufa);
      setOriginalPlantios(plantios);
      setEstufaOriginal(numeroEstufa);
      setUltimaDataPlantio(null);
      setCanteirosOcupados(cants.filter(temOcupacao));
      setVaos(montarVaos(plantios, true));
      setStep("edit");
    }).catch(e => { if (!cancelado) toast.error("Não foi possível abrir a edição: " + e.message); })
      .finally(() => { if (!cancelado) setLoadingCroqui(false); });
    return () => { cancelado = true; };
  }, [open, initialPlantios, initialEstufa]);

  function reset() {
    setStep("select");
    setEstufa(null);
    setVaos([]);
    setCanteirosOcupados([]);
    setUltimaDataPlantio(null);
    setSaving(false);
    setConflitosDialog({ open: false, conflitos: [] });
    setOriginalPlantios([]);
    setEstufaOriginal(null);
  }

  async function trocarEstufa(novaEstufa) {
    if (!modoEdicao || novaEstufa === estufa || saving || loadingCroqui || operacaoEmCurso.current) return;
    setLoadingCroqui(true);
    try {
      const cants = await lerRegistrosPlantioConfiaveis(supabase, "canteiros", { estufa: novaEstufa });
      const ocupados = cants.filter(temOcupacao);
      const conflitos = ocupados.filter(c => canteiroExigeFechamento(c) && vaos.some(v => Number(v.vaoNum) === Number(c.vao)));
      if (conflitos.length) throw new Error(`A Estufa ${novaEstufa} possui ciclos ativos nos vãos do croqui. Feche-os antes de mover.`);
      setEstufa(novaEstufa);
      setCanteirosOcupados(ocupados);
      toast.info(`Croqui preparado para a Estufa ${novaEstufa}. Os IDs e o histórico serão preservados.`);
    } catch (e) {
      toast.error("Não foi possível verificar a estufa: " + e.message);
    } finally {
      setLoadingCroqui(false);
    }
  }

  async function handleCarregarCroqui() {
    if (!estufa || loadingCroqui || saving || operacaoEmCurso.current) return;
    setLoadingCroqui(true);
    try {
      const [plantios, cants] = await Promise.all([
        lerRegistrosPlantioConfiaveis(supabase, "plantios", { estufa }),
        lerRegistrosPlantioConfiaveis(supabase, "canteiros", { estufa }),
      ]);
      const ultimos = selecionarUltimoCroqui(plantios);
      setCanteirosOcupados(cants.filter(temOcupacao));
      setOriginalPlantios([]);
      setEstufaOriginal(null);
      setUltimaDataPlantio(ultimos.length ? [...ultimos].sort((a, b) => b.data_plantio.localeCompare(a.data_plantio))[0].data_plantio : null);
      setVaos(ultimos.length ? montarVaos(ultimos) : [emptyVao()]);
      setStep("edit");
      if (ultimos.length) {
        const ref = semanaAnoPlantio(ultimos[0]);
        toast.success(`Template da Semana ${ref.semana}/${ref.ano} carregado com a data atual para NOVO plantio`);
      } else toast.info("Nenhum plantio anterior — croqui em branco criado com a ocupação atual");
    } catch (e) {
      toast.error("Erro ao carregar croqui: " + e.message);
    } finally {
      setLoadingCroqui(false);
    }
  }

  async function handleCroquiEmBranco() {
    if (!estufa || loadingCroqui || saving || operacaoEmCurso.current) return;
    setLoadingCroqui(true);
    try {
      const cants = await lerRegistrosPlantioConfiaveis(supabase, "canteiros", { estufa });
      setCanteirosOcupados(cants.filter(temOcupacao));
      setOriginalPlantios([]);
      setEstufaOriginal(null);
      setUltimaDataPlantio(null);
      setVaos([emptyVao()]);
      setStep("edit");
    } catch (e) {
      toast.error("Não foi possível abrir croqui em branco: " + e.message);
    } finally {
      setLoadingCroqui(false);
    }
  }

  function addVao() {
    setVaos(prev => [...prev, emptyVao()]);
  }

  function removeVao(idx) {
    setVaos(prev => prev.filter((_, i) => i !== idx));
  }

  function updateVao(idx, vaoData) {
    setVaos(prev => prev.map((v, i) => i === idx ? vaoData : v));
  }

  async function fecharCiclos(ids, vaoNum = null) {
    if (operacaoEmCurso.current) return;
    operacaoEmCurso.current = true;
    setSaving(true);
    try {
      if (!window.confirm("Fechar os ciclos de Crisântemo/Girassol selecionados?\nFlores contínuas, plantios e colheitas históricos serão preservados.")) return;
      // Revalidar ocupação e calcular TODOS os fechamentos antes do primeiro update.
      const [cants, plantios, colheitas, descartes] = await Promise.all([
        lerRegistrosPlantioConfiaveis(supabase, "canteiros", { estufa }),
        lerRegistrosPlantioConfiaveis(supabase, "plantios", { estufa }),
        lerRegistrosPlantioConfiaveis(supabase, "colheitas", { estufa }),
        lerRegistrosPlantioConfiaveis(supabase, "descartes", { estufa }),
      ]);
      const selecionados = vaoNum != null
        ? cants.filter(c => Number(c.vao) === Number(vaoNum) && canteiroExigeFechamento(c))
        : ids.map(id => {
          const atual = cants.find(c => c.id === id);
          if (!atual) throw new Error("Canteiro não encontrado; atualize o croqui.");
          return atual;
        });
      if (!selecionados.length) throw new Error("Não há ciclos a fechar; atualize o croqui.");
      const plano = selecionados.map(c => ({ id: c.id, dados: prepararFechamentoCanteiro(c, plantios, colheitas, descartes) }));
      for (const item of plano) await canteirosAPI.update(item.id, item.dados);
      const atuais = await lerRegistrosPlantioConfiaveis(supabase, "canteiros", { estufa });
      const ocupados = atuais.filter(canteiroExigeFechamento);
      setCanteirosOcupados(atuais.filter(temOcupacao));
      setConflitosDialog(prev => {
        const conflitos = ocupados.filter(c => prev.conflitos.some(antigo => Number(antigo.vao) === Number(c.vao)));
        return { open: conflitos.length > 0, conflitos };
      });
      toast.success("Ciclos fechados; histórico e flores contínuas preservados");
      onSaved?.();
    } catch (e) {
      toast.error("Erro ao fechar ciclo: " + e.message);
    } finally {
      operacaoEmCurso.current = false;
      setSaving(false);
    }
  }

  async function fecharCanteiro(canteiro) {
    await fecharCiclos([canteiro.id]);
  }

  async function fecharVao(vaoNum) {
    await fecharCiclos([], vaoNum);
  }

  async function handleConfirmar() {
    if (operacaoEmCurso.current || loadingCroqui) return;
    operacaoEmCurso.current = true;
    setSaving(true);
    let gravacaoIniciada = false;
    try {
      const registros = registrosDoCroqui(vaos, estufa);
      validarLotePlantio(registros);
      if (modoEdicao && estufa !== estufaOriginal && !window.confirm(
        `Trocar este croqui da Estufa ${estufaOriginal} para a Estufa ${estufa}?
Os registros serão atualizados com os mesmos IDs; nenhum plantio histórico será apagado.`
      )) return;
      // Não confiar no estado do diálogo. A leitura confiável precede todo insert/update.
      const [canteirosAtuais, plantiosAtuais] = await Promise.all([
        lerRegistrosPlantioConfiaveis(supabase, "canteiros"),
        modoEdicao ? lerRegistrosPlantioConfiaveis(supabase, "plantios") : Promise.resolve([]),
      ]);
      setCanteirosOcupados(canteirosAtuais.filter(c => Number(c.estufa) === Number(estufa) && temOcupacao(c)));
      const plano = modoEdicao
        ? planejarEdicaoCroqui(registros, originalPlantios, canteirosAtuais, plantiosAtuais)
        : planejarNovoPlantio(registros, canteirosAtuais);
      // Lote inteiro e capacidade final já validados. Edição nunca usa delete/recreate.
      for (const item of plano.plantios) {
        gravacaoIniciada = true;
        if (item.id) await plantiosAPI.update(item.id, item.dados);
        else await plantiosAPI.create(item.dados);
      }
      for (const item of plano.canteiros) {
        if (item.id) await canteirosAPI.update(item.id, item.dados);
        else await canteirosAPI.create(item.dados);
      }
      toast.success(modoEdicao ? "Croqui atualizado sem apagar IDs ou histórico!" : "Plantio registrado com sucesso!");
      printCroquiFromPlantios(registros, vaos[0]?.data, true);
      reset();
      onClose();
      onSaved();
    } catch (e) {
      if (e.conflitos?.length && !modoEdicao && !gravacaoIniciada) {
        setConflitosDialog({ open: true, conflitos: e.conflitos });
      } else {
        toast.error("Erro ao salvar: " + e.message + (gravacaoIniciada ? " Pode haver gravação parcial. Atualize e confira o histórico antes de tentar novamente." : ""));
      }
    } finally {
      operacaoEmCurso.current = false;
      setSaving(false);
    }
  }

  const vaosArray = estufa ? getVaosArray(estufa) : [];
  const vaosComCicloAtivo = vaos.filter(v => v.vaoNum && canteirosOcupados.some(c => Number(c.vao) === Number(v.vaoNum) && canteiroExigeFechamento(c))).length;

  return (
    <>
      <Dialog open={open} onOpenChange={(o) => { if (!o && !saving && !loadingCroqui) { reset(); onClose(); } }}>
        <DialogContent className="sm:max-w-3xl max-h-[92vh] overflow-y-auto" onInteractOutside={(e) => e.preventDefault()}>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <ClipboardList className="w-5 h-5 text-primary" />
              Plantio por Estufa
            </DialogTitle>
          </DialogHeader>

          {/* STEP: Seleção de estufa */}
          {step === "select" && (
            <div className="space-y-6 py-4">
              <div className="flex items-start gap-3 p-4 bg-primary/5 border border-primary/20 rounded-xl text-sm">
                <Info className="w-5 h-5 shrink-0 mt-0.5 text-primary" />
                <div>
                  <p className="font-semibold text-primary">Como funciona</p>
                  <p className="text-muted-foreground mt-1 text-xs">
                    Selecione a estufa → use o último croqui como template com data atual ou comece do zero. Um ciclo de Crisântemo/Girassol bloqueia todo o vão (lados A e B). Statice/Limonium e flores contínuas não exigem fechamento.
                  </p>
                </div>
              </div>

              <div className="space-y-2">
                <Label className="text-sm font-semibold">Selecione a Estufa</Label>
                <div className="grid grid-cols-4 gap-3">
                  {[1, 2, 3, 4].map((n) => (
                    <button
                      key={n}
                      disabled={saving || loadingCroqui}
                      onClick={() => { if (!saving && !loadingCroqui && !operacaoEmCurso.current) setEstufa(n); }}
                      className={`rounded-xl border-2 py-5 text-center font-bold text-xl transition-all ${
                        estufa === n
                          ? "border-primary bg-primary/10 text-primary shadow-sm"
                          : "border-border hover:border-primary/50 text-muted-foreground"
                      }`}
                    >
                      EST {n}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex gap-3 justify-end pt-2">
                <Button variant="outline" disabled={saving || loadingCroqui} onClick={() => { reset(); onClose(); }}>Cancelar</Button>
                <Button
                  variant="outline"
                  onClick={() => { if (estufa) handleCroquiEmBranco(); else toast.error("Selecione uma estufa"); }}
                  disabled={!estufa || saving || loadingCroqui}
                  className="gap-2"
                >
                  <RotateCcw className="w-4 h-4" /> Croqui em Branco
                </Button>
                <Button
                  onClick={() => { if (estufa) handleCarregarCroqui(); else toast.error("Selecione uma estufa"); }}
                  disabled={!estufa || saving || loadingCroqui}
                  className="gap-2"
                >
                  <ClipboardList className="w-4 h-4" />
                  {loadingCroqui ? "Carregando..." : "Carregar Último Croqui"}
                </Button>
              </div>
            </div>
          )}

          {/* STEP: Edição do croqui */}
          {step === "edit" && (
            <div className="space-y-4 py-2">
              {ultimaDataPlantio && (
                <div className="flex items-center gap-2 p-2.5 bg-blue-50 border border-blue-200 rounded-lg text-xs text-blue-800">
                  <ClipboardList className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    Template da Semana {moment(ultimaDataPlantio).isoWeek()}/{moment(ultimaDataPlantio).isoWeekYear()} carregado para NOVO plantio com data atual — revise e confirme
                  </span>
                </div>
              )}

              {modoEdicao && (
                <p className="rounded-lg border border-blue-200 bg-blue-50 p-3 text-xs text-blue-800">
                  Edição segura: os IDs serão preservados. Plantios removidos bloqueiam o salvamento; restaure-os e ajuste seus valores. Editar uma semana antiga não limpa nem recria o ciclo atual.
                </p>
              )}
              {/* Aviso ciclos ativos — agora é BLOQUEIO */}
              {vaosComCicloAtivo > 0 && (
                <div className="flex items-start gap-2 p-3 bg-red-50 border border-red-300 rounded-lg text-xs text-red-800">
                  <AlertTriangle className="w-4 h-4 shrink-0 text-red-600 mt-0.5" />
                  <div>
                    <p className="font-semibold">
                      {vaosComCicloAtivo} vão(s) com ciclo ativo — plantio bloqueado
                    </p>
                    <p className="mt-0.5 text-red-600">
                      Um novo plantio será bloqueado em todo o vão. Correções do próprio ciclo são permitidas; editar histórico antigo não altera a ocupação atual.
                    </p>
                  </div>
                </div>
              )}

              <div className="flex items-center justify-between">
                <div>
                  <span className="text-sm font-semibold block">Estufa {estufa} — {vaos.length} vão(s)</span>
                  {modoEdicao && estufa !== estufaOriginal && (
                    <span className="text-[11px] text-amber-700">Será movido da Estufa {estufaOriginal} para a Estufa {estufa}</span>
                  )}
                </div>
                <div className="flex gap-2">
                  {modoEdicao && (
                    <div className="flex items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-2 py-1">
                      <ArrowRightLeft className="w-3.5 h-3.5 text-amber-700" />
                      <span className="text-[11px] font-semibold text-amber-800">Trocar:</span>
                      {[1, 2, 3, 4].map((numero) => (
                        <button
                          key={numero}
                          type="button"
                          disabled={saving || loadingCroqui}
                          onClick={() => trocarEstufa(numero)}
                          className={`rounded px-1.5 py-0.5 text-[11px] font-bold transition-colors ${estufa === numero ? "bg-primary text-primary-foreground" : "text-amber-800 hover:bg-amber-200"}`}
                        >E{numero}</button>
                      ))}
                    </div>
                  )}
                  <Button variant="outline" size="sm" onClick={addVao} className="gap-1.5 text-xs">
                    <Plus className="w-3.5 h-3.5" /> Adicionar Vão
                  </Button>
                </div>
              </div>

              <div className="space-y-4">
                {vaos.map((vao, idx) => (
                  <VaoBlock
                    key={idx}
                    vaoData={vao}
                    vaosArray={vaosArray}
                    canteirosOcupados={canteirosOcupados}
                    onUpdate={(v) => updateVao(idx, v)}
                    onRemove={() => removeVao(idx)}
                  />
                ))}
              </div>

              <div className="flex gap-3 justify-between pt-2 border-t border-border">
                <Button variant="outline" disabled={saving || loadingCroqui} onClick={() => { reset(); }}>Voltar</Button>
                <Button onClick={handleConfirmar} disabled={saving || loadingCroqui} className="gap-2">
                  {saving ? (
                    <>
                      <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                      Salvando...
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="w-4 h-4" /> Confirmar Plantio
                    </>
                  )}
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Dialog de conflito */}
      <ConflitoCicloDialog
        open={conflitosDialog.open}
        conflitos={conflitosDialog.conflitos}
        onFecharCanteiro={fecharCanteiro}
        onFecharVao={fecharVao}
        onCancelar={() => setConflitosDialog({ open: false, conflitos: [] })}
        busy={saving}
      />
    </>
  );
}
