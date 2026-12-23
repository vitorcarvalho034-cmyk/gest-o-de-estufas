import { useRef, useState } from "react";
import { supabase, plantiosAPI, canteirosAPI } from "@/api/supabaseClient";
import { Plus, Trash2, AlertCircle, RotateCcw, FileInput } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "sonner";
import moment from "moment";
import { getVaosArray } from "@/lib/estufasConfig";

import { lerRegistrosPlantioConfiaveis, selecionarUltimoCroqui, semanaAnoPlantio, planejarNovoPlantio, validarLotePlantio, canteiroExigeFechamento } from "@/lib/regrasPlantio";

const EMPTY_VARIEDADE = { nome: "", quantidade: "" };

function emptyCanteiroSet() {
  return [
    [{ ...EMPTY_VARIEDADE }],
    [{ ...EMPTY_VARIEDADE }],
    [{ ...EMPTY_VARIEDADE }],
    [{ ...EMPTY_VARIEDADE }],
  ];
}

function CanteiroInput({ numero, variedades, onChange }) {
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
    onChange(variedades.filter((_, i) => i !== idx));
  }

  return (
    <div className={`rounded-lg border p-3 space-y-2 ${over ? "border-destructive/50 bg-destructive/5" : "border-border bg-muted/20"}`}>
      <div className="flex items-center justify-between">
        <span className="text-xs font-bold text-muted-foreground uppercase">Canteiro {numero}</span>
        <span className={`text-xs font-semibold ${over ? "text-destructive" : total > 1600 ? "text-accent-foreground" : "text-muted-foreground"}`}>
          {total} / 2000 mudas
        </span>
      </div>

      {/* Progress bar */}
      <div className="h-1.5 bg-muted rounded-full overflow-hidden">
        <div
          className={`h-full rounded-full transition-all ${over ? "bg-destructive" : total > 1600 ? "bg-accent" : "bg-primary"}`}
          style={{ width: `${Math.min((total / 2000) * 100, 100)}%` }}
        />
      </div>

      {variedades.map((v, idx) => (
        <div key={idx} className="grid grid-cols-[1fr_80px_28px] gap-1.5 items-center">
          <Input
            placeholder="Variedade"
            value={v.nome}
            onChange={(e) => updateVariedade(idx, "nome", e.target.value)}
            className="h-7 text-xs"
          />
          <Input
            type="number"
            placeholder="Qtd"
            value={v.quantidade}
            onChange={(e) => updateVariedade(idx, "quantidade", e.target.value)}
            min={1}
            max={2000}
            className="h-7 text-xs"
          />
          <button
            onClick={() => removeVariedade(idx)}
            className="text-muted-foreground hover:text-destructive transition-colors"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      ))}

      {variedades.length < 4 && (
        <button
          onClick={addVariedade}
          className="flex items-center gap-1 text-xs text-primary hover:text-primary/80 transition-colors"
        >
          <Plus className="w-3 h-3" /> Variedade
        </button>
      )}

      {over && (
        <div className="flex items-center gap-1 text-xs text-destructive">
          <AlertCircle className="w-3 h-3" /> Limite de 2000 mudas excedido
        </div>
      )}
    </div>
  );
}

export default function PlantioVaoDialog({ open, onClose, onSaved }) {
  const [estufa, setEstufa] = useState(null);
  const [lado, setLado] = useState("");
  const [vao, setVao] = useState(null);
  const [dataPlantio, setDataPlantio] = useState(moment().format("YYYY-MM-DD"));
  const [saving, setSaving] = useState(false);
  const [loadingUltimo, setLoadingUltimo] = useState(false);
  const [ocupados, setOcupados] = useState([]);
  const operacaoEmCurso = useRef(false);

  // canteiros[0..3] = canteiro 1..4, each has array of variedades
  const [canteiros, setCanteiros] = useState(emptyCanteiroSet());

  function reset() {
    setEstufa(null);
    setLado("");
    setVao(null);
    setDataPlantio(moment().format("YYYY-MM-DD"));
    setCanteiros(emptyCanteiroSet());
    setOcupados([]);
  }

  function updateCanteiro(idx, variedades) {
    setCanteiros((prev) => prev.map((c, i) => i === idx ? variedades : c));
  }

  async function limparCroqui() {
    if (!estufa || !vao) { toast.error("Selecione estufa e vão primeiro"); return; }
    setLoadingUltimo(true);
    try {
      const atuais = await lerRegistrosPlantioConfiaveis(supabase, "canteiros", { estufa, vao });
      setOcupados(atuais.filter(canteiroExigeFechamento));
      setCanteiros(emptyCanteiroSet());
      setDataPlantio(moment().format("YYYY-MM-DD"));
      toast.info("Croqui em branco com ocupação atual verificada nos dois lados");
    } catch (e) {
      toast.error(e.message);
    } finally { setLoadingUltimo(false); }
  }

  async function carregarUltimoCroqui() {
    if (!estufa || !lado || !vao) {
      toast.error("Selecione estufa, lado e vão primeiro");
      return;
    }
    setLoadingUltimo(true);
    try {
      const [safePlantios, atuais] = await Promise.all([
        lerRegistrosPlantioConfiaveis(supabase, "plantios", { estufa, lado, vao }),
        lerRegistrosPlantioConfiaveis(supabase, "canteiros", { estufa, vao }),
      ]);
      setOcupados(atuais.filter(canteiroExigeFechamento));

      // Filtrar plantios deste vão
      const plantiosVao = safePlantios.filter(
        (p) => Number(p.estufa) === Number(estufa) && p.lado === lado && Number(p.vao) === Number(vao)
      );

      if (plantiosVao.length === 0) {
        toast.error("Nenhum plantio anterior encontrado para este vão");
        setLoadingUltimo(false);
        return;
      }

      const plantiosUltimaSemana = selecionarUltimoCroqui(plantiosVao);
      const ref = semanaAnoPlantio(plantiosUltimaSemana[0]);

      // Montar os 4 canteiros com as variedades do último plantio
      const novosCanteiros = [[], [], [], []];
      for (const p of plantiosUltimaSemana) {
        const idx = (p.canteiro || 1) - 1;
        if (idx >= 0 && idx < 4) {
          novosCanteiros[idx].push({ nome: p.variedade || "", quantidade: String(p.quantidade || "") });
        }
      }

      // Garantir que canteiros vazios tenham pelo menos um campo em branco
      const canteirosFinal = novosCanteiros.map((c) =>
        c.length > 0 ? c : [{ ...EMPTY_VARIEDADE }]
      );

      setCanteiros(canteirosFinal);
      setDataPlantio(moment().format("YYYY-MM-DD"));
      toast.success(`Template da Semana ${ref.semana}/${ref.ano} carregado com data atual para novo plantio`);
    } catch (e) {
      console.error("carregarUltimoCroqui error:", e);
      toast.error("Erro ao carregar último croqui: " + e.message);
    }
    setLoadingUltimo(false);
  }

  async function handleSubmit() {
    if (operacaoEmCurso.current || loadingUltimo) return;
    operacaoEmCurso.current = true;
    setSaving(true);
    let gravacaoIniciada = false;
    try {
      const registros = canteiros.flatMap((itens, indice) => itens
        .filter(v => String(v.nome || "").trim() || (v.quantidade !== "" && v.quantidade != null))
        .map(v => ({ estufa, lado, vao, canteiro: indice + 1, variedade: String(v.nome || "").trim(),
          quantidade: Number(v.quantidade), data_plantio: dataPlantio, semana: moment(dataPlantio).isoWeek() })));
      validarLotePlantio(registros);
      // Inclui ambos os lados: um ciclo no lado oposto também bloqueia todo o vão.
      const atuais = await lerRegistrosPlantioConfiaveis(supabase, "canteiros", { estufa, vao });
      setOcupados(atuais.filter(canteiroExigeFechamento));
      const plano = planejarNovoPlantio(registros, atuais);
      for (const item of plano.plantios) {
        gravacaoIniciada = true;
        await plantiosAPI.create(item.dados);
      }
      for (const item of plano.canteiros) {
        if (item.id) await canteirosAPI.update(item.id, item.dados);
        else await canteirosAPI.create(item.dados);
      }
      toast.success("Plantio registrado com sucesso!");
      reset();
      onClose();
      onSaved();
    } catch (e) {
      toast.error(e.message + (gravacaoIniciada ? " Pode haver gravação parcial. Atualize e confira o histórico antes de tentar novamente." : ""));
    } finally {
      operacaoEmCurso.current = false;
      setSaving(false);
    }
  }

  const vaosArray = estufa ? getVaosArray(estufa) : [];

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o && !saving && !loadingUltimo) { reset(); onClose(); } }}>
      <DialogContent className="sm:max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Novo Plantio — Vão Completo</DialogTitle>
        </DialogHeader>

        <div className="space-y-4 py-2">
          {/* Location + date */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="space-y-1.5">
              <Label className="text-xs">Estufa *</Label>
              <Select value={String(estufa || "")} onValueChange={(v) => { setEstufa(parseInt(v)); setVao(null); setOcupados([]); }}>
                <SelectTrigger><SelectValue placeholder="—" /></SelectTrigger>
                <SelectContent>
                  {[1, 2, 3, 4].map((n) => <SelectItem key={n} value={String(n)}>Estufa {n}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Lado *</Label>
              <Select value={lado} onValueChange={setLado}>
                <SelectTrigger><SelectValue placeholder="—" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="A">Lado A</SelectItem>
                  <SelectItem value="B">Lado B</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Vão *</Label>
              <Select value={String(vao || "")} onValueChange={(v) => { setVao(parseInt(v)); setOcupados([]); }} disabled={!estufa}>
                <SelectTrigger><SelectValue placeholder="—" /></SelectTrigger>
                <SelectContent>
                  {vaosArray.map((n) => <SelectItem key={n} value={String(n)}>Vão {n}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Data do Plantio</Label>
              <Input type="date" value={dataPlantio} onChange={(e) => setDataPlantio(e.target.value)} />
            </div>
          </div>

          {/* Botões de template */}
          <div className="flex gap-2">
            <Button
              variant="outline"
              size="sm"
              className="gap-1.5 text-xs"
              onClick={limparCroqui}
              disabled={!estufa || !vao || saving || loadingUltimo}
            >
              <RotateCcw className="w-3.5 h-3.5" /> Croqui em Branco
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="gap-1.5 text-xs"
              onClick={carregarUltimoCroqui}
              disabled={!estufa || !lado || !vao || saving || loadingUltimo}
            >
              <FileInput className="w-3.5 h-3.5" />
              {loadingUltimo ? "Carregando..." : "Carregar Último Croqui"}
            </Button>
          </div>

          {ocupados.length > 0 && (
            <p className="rounded-lg border border-red-300 bg-red-50 p-3 text-xs text-red-800">
              Vão bloqueado por ciclo ativo, inclusive no lado oposto. Feche os ciclos de Crisântemo/Girassol pelo Plantio por Estufa. Flores contínuas não exigem fechamento.
            </p>
          )}
          {/* 4 canteiros */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {canteiros.map((vars, idx) => (
              <CanteiroInput
                key={idx}
                numero={idx + 1}
                variedades={vars}
                onChange={(v) => updateCanteiro(idx, v)}
              />
            ))}
          </div>

          <p className="text-xs text-muted-foreground">
            Canteiros totalmente vazios serão ignorados. A ocupação dos dois lados e a capacidade final do lote serão verificadas antes de salvar.
          </p>
        </div>

        <DialogFooter>
          <Button variant="outline" disabled={saving || loadingUltimo} onClick={() => { reset(); onClose(); }}>Cancelar</Button>
          <Button onClick={handleSubmit} disabled={saving || loadingUltimo}>
            {saving ? "Salvando..." : "Registrar Plantio"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
