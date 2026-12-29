import { useEffect, useMemo, useRef, useState } from "react";
import { colheitasAPI, canteirosAPI, obterStatusLeitura } from "@/api/supabaseClient";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Scissors, Check, ChevronLeft, Loader2, RotateCcw, X } from "lucide-react";
import { toast } from "sonner";
import moment from "moment";
import { getVaosArray } from "@/lib/estufasConfig";
import { isVariedadeFixa, isVariedadeGirassol } from "@/lib/coresVariedades";
import { enqueue } from "@/lib/offlineQueue";
import { LOCAIS_AREA5, VARIEDADES_AREA5 } from "@/lib/colheitaHastes";
import { dataLocalHoje, dataCivilValida } from "@/lib/calendarioISO";

const DESTINOS = {
  "Barracão": 50,
  "Mercado": 60,
  "Oferta 60": 60,
  "Oferta 80": 80,
};

const HASTES_POR_MACO = {
  "Mercado": 6,
  "Oferta 60": 10,
  "Oferta 80": 10,
};

const today = dataLocalHoje;

function getDestinoFixo(variedade) {
  if (isVariedadeFixa(variedade)) return { destino: "Barracão", hastesPorCesto: 40 };
  if (isVariedadeGirassol(variedade)) return { destino: "Barracão", hastesPorCesto: 50 };
  return null;
}

function getDestinosDisponiveis(variedade) {
  if (!variedade) return Object.entries(DESTINOS);
  if (variedade.toLowerCase().includes("anastasia")) {
    return Object.entries(DESTINOS).filter(([name]) => name.startsWith("Oferta"));
  }
  return Object.entries(DESTINOS);
}

function emptyForm() {
  return {
    estufa: "",
    lado: "",
    vao: "",
    canteiro: "",
    variedade: "",
    destino: "",
    cestos: "",
    macos: "",
    hastes_avulsas: "",
    data_colheita: today(),
  };
}

export default function ColheitaRapidaDialog({ open, onClose, onSaved, onOpenCompleto }) {
  const [form, setForm] = useState(emptyForm);
  const [canteiros, setCanteiros] = useState([]);
  const [variedades, setVariedades] = useState([]);
  const [selectedCanteiro, setSelectedCanteiro] = useState(false);
  const [loadingCanteiros, setLoadingCanteiros] = useState(false);
  const [saving, setSaving] = useState(false);
  const [pendingHarvests, setPendingHarvests] = useState([]);
  const vaoRefs = useRef({});
  const confirmandoRef = useRef(false);
  const [avisoCanteiros, setAvisoCanteiros] = useState("");

  const vaos = useMemo(
    () => (form.estufa ? getVaosArray(parseInt(form.estufa, 10)) : []),
    [form.estufa]
  );
  const isArea5 = form.estufa === "5";

  useEffect(() => {
    let ativo = true;
    if (!open) return () => { ativo = false; };
    setAvisoCanteiros("");
    setForm(emptyForm());
    setVariedades([]);
    setSelectedCanteiro(false);
    setPendingHarvests([]);
    setLoadingCanteiros(true);
    canteirosAPI.list()
      .then((list) => {
        if (!ativo) return;
        const status = obterStatusLeitura("cache_canteiros");
        if (!Array.isArray(list) || status?.origem === "indisponivel") throw new Error("Canteiros indisponíveis");
        setCanteiros(list);
        if (status?.origem === "cache") setAvisoCanteiros("Sugestões de canteiros em cache; podem estar desatualizadas.");
      })
      .catch((error) => {
        if (!ativo) return;
        setCanteiros([]);
        setAvisoCanteiros("Sugestões indisponíveis; digite a variedade manualmente.");
        console.warn("Erro ao carregar canteiros:", error);
        toast.error("Não foi possível carregar os canteiros");
      })
      .finally(() => { if (ativo) setLoadingCanteiros(false); });
    return () => { ativo = false; };
  }, [open]);

  function updateBase(field, value) {
    if (field === "estufa") {
      setForm((f) => ({ ...f, estufa: value, lado: "", vao: "", canteiro: "", variedade: "", destino: "", cestos: "", macos: "", hastes_avulsas: "" }));
      setVariedades([]);
      setSelectedCanteiro(false);
      return;
    }
    if (field === "lado") {
      setForm((f) => ({ ...f, lado: value, vao: "", canteiro: "", variedade: "", destino: "", cestos: "", macos: "", hastes_avulsas: "" }));
      setVariedades([]);
      setSelectedCanteiro(false);
      return;
    }
    setForm((f) => ({ ...f, [field]: value }));
  }

  function selectCanteiro(vao, numero) {
    const found = canteiros.find((c) =>
      c.estufa === parseInt(form.estufa, 10) &&
      c.lado === form.lado &&
      c.vao === parseInt(vao, 10) &&
      (c.numero ?? c.canteiro) === numero
    );
    const list = (found?.variedades || [])
      .map((v) => v?.nome || v?.variedade || v)
      .filter(Boolean);
    const first = list.length === 1 ? list[0] : "";
    const fixed = getDestinoFixo(first);
    setVariedades(list);
    setSelectedCanteiro(true);
    setForm((f) => ({
      ...f,
      vao: String(vao),
      canteiro: String(numero),
      variedade: first,
      destino: fixed ? fixed.destino : "",
      cestos: "",
      macos: "",
      hastes_avulsas: "",
    }));
  }

  function selectVariedade(value) {
    const fixed = getDestinoFixo(value);
    const destinos = getDestinosDisponiveis(value).map(([name]) => name);
    setForm((f) => ({
      ...f,
      variedade: value,
      destino: fixed ? fixed.destino : (destinos.includes(f.destino) ? f.destino : ""),
    }));
  }

  function selectVariedadeArea5(value) {
    setForm((f) => ({ ...f, variedade: value, destino: "Área 5", cestos: "", macos: "" }));
  }

  function selectLocalArea5(value) {
    setForm((f) => ({ ...f, lado: value }));
  }

  function voltarParaCanteiros() {
    setSelectedCanteiro(false);
    setVariedades([]);
    // Mantém o vão atual para retornar exatamente ao ponto do lançamento.
    setForm((f) => ({ ...f, canteiro: "", variedade: "", destino: "", cestos: "", macos: "", hastes_avulsas: "" }));
  }

  const destinoFixo = isArea5 ? { destino: "Área 5", hastesPorCesto: 0 } : getDestinoFixo(form.variedade);
  const hastesPorCesto = destinoFixo ? destinoFixo.hastesPorCesto : (DESTINOS[form.destino] || 0);
  const hastesPorMaco = destinoFixo ? 0 : (HASTES_POR_MACO[form.destino] || 0);
  const total = isArea5
    ? (parseInt(form.hastes_avulsas, 10) || 0)
    : (parseInt(form.cestos, 10) || 0) * hastesPorCesto +
      (parseInt(form.macos, 10) || 0) * hastesPorMaco +
      (parseInt(form.hastes_avulsas, 10) || 0);

  const canSave = Boolean(
    form.estufa && ((!isArea5 && form.lado && form.vao && form.canteiro) || (isArea5 && form.lado && form.lado !== "Área 5")) && form.variedade.trim() &&
    (destinoFixo || form.destino) && total > 0 && dataCivilValida(form.data_colheita)
  );

  function buildHarvestData() {
    if (!dataCivilValida(form.data_colheita)) throw new Error("Informe uma data de colheita válida (AAAA-MM-DD).");
    return {
      estufa: parseInt(form.estufa, 10),
      lado: form.lado,
      vao: isArea5 ? 0 : parseInt(form.vao, 10),
      canteiro: isArea5 ? 0 : parseInt(form.canteiro, 10),
      variedade: form.variedade.trim(),
      destino: destinoFixo ? destinoFixo.destino : form.destino,
      cestos: parseInt(form.cestos, 10) || 0,
      hastes_avulsas: parseInt(form.hastes_avulsas, 10) || 0,
      hastes: total,
      data_colheita: form.data_colheita,
      semana: moment(form.data_colheita).isoWeek(),
    };
  }

  function limparLancamentoAtual() {
    setSelectedCanteiro(false);
    setVariedades([]);
    // Mantém estufa, lado, data e o vão atual para continuar no mesmo ponto.
    setForm((f) => ({ ...f, canteiro: "", variedade: "", destino: "", cestos: "", macos: "", hastes_avulsas: "", data_colheita: f.data_colheita || today() }));
  }

  function handleAddPending() {
    if (!dataCivilValida(form.data_colheita)) {
      toast.error("Informe uma data de colheita válida (AAAA-MM-DD).");
      return;
    }
    if (!canSave || confirmandoRef.current) return;
    const colheitaData = buildHarvestData();
    setPendingHarvests((items) => [...items, { ...colheitaData, _draftId: `${Date.now()}-${Math.random()}` }]);
    toast.success(`Adicionado à lista: ${colheitaData.hastes.toLocaleString("pt-BR")} hastes`);
    limparLancamentoAtual();
  }

  function removePending(draftId) {
    if (confirmandoRef.current) return;
    setPendingHarvests((items) => items.filter((item) => item._draftId !== draftId));
  }

  useEffect(() => {
    if (!form.lado || selectedCanteiro || !form.vao) return;
    const element = vaoRefs.current[form.vao];
    if (element) {
      requestAnimationFrame(() => element.scrollIntoView({ behavior: "smooth", block: "center" }));
    }
  }, [form.vao, form.lado, selectedCanteiro]);

  async function handleConfirmAll() {
    if (!pendingHarvests.length || confirmandoRef.current) return;
    if (pendingHarvests.some(item => !dataCivilValida(item.data_colheita))) {
      toast.error("Há lançamento com data de colheita inválida. Corrija antes de confirmar.");
      return;
    }
    confirmandoRef.current = true;
    setSaving(true);
    let confirmados = 0;
    try {
      for (const item of pendingHarvests) {
        const { _draftId, ...colheitaData } = item;
        if (!navigator.onLine) {
          enqueue("Colheita", colheitaData);
        } else {
          try {
            await colheitasAPI.create(colheitaData);
          } catch (networkError) {
            console.warn("Falha online; colheita enviada para a fila:", networkError);
            enqueue("Colheita", colheitaData);
          }
        }
        // Progresso parcial confirmado não deve voltar a ser enviado se a fila falhar depois.
        setPendingHarvests(items => items.filter(pendente => pendente._draftId !== _draftId));
        confirmados += 1;
      }
      window.dispatchEvent(new Event("offline-queue-updated"));
      try { await onSaved?.(); }
      catch { toast.warning("Colheitas confirmadas; não foi possível atualizar a visualização."); }
      toast.success(`${confirmados} lançamento(s) confirmado(s)`);
    } catch (error) {
      toast.error(`Erro ao confirmar colheitas: ${error.message}`);
    } finally {
      confirmandoRef.current = false;
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={() => { if (!confirmandoRef.current) onClose(); }}>
      <DialogContent className="sm:max-w-2xl max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Scissors className="w-5 h-5 text-primary" /> Lançamento rápido de colheita
          </DialogTitle>
        </DialogHeader>

        <div className="flex items-center justify-between gap-2 rounded-xl bg-primary/5 border border-primary/15 px-3 py-2 text-sm">
          <span className="text-muted-foreground">Escolha estufa e lado uma vez; depois toque apenas no canteiro.</span>
          <Button variant="ghost" size="sm" onClick={() => { if (!confirmandoRef.current) onOpenCompleto(); }} disabled={saving} className="shrink-0 text-xs">Formulário completo</Button>
        </div>

        {avisoCanteiros && <p role="status" className="text-sm text-amber-800">{avisoCanteiros}</p>}

        <div className="rounded-xl border border-primary/20 bg-primary/5 p-3">
          <label htmlFor="data-colheita-rapida" className="block text-sm font-semibold mb-1">Data da colheita</label>
          <p className="text-xs text-muted-foreground mb-2">Essa data será mantida nos próximos lançamentos enquanto esta janela estiver aberta.</p>
          <Input
            id="data-colheita-rapida"
            type="date"
            value={form.data_colheita}
            onChange={(event) => updateBase("data_colheita", event.target.value)}
            className="h-11 bg-background font-semibold"
          />
          {!dataCivilValida(form.data_colheita) && <p role="alert" className="text-xs text-red-600 mt-1">Informe uma data de colheita válida.</p>}
        </div>

        <div className="grid grid-cols-5 gap-2 mt-1">
          {[1, 2, 3, 4, 5].map((number) => (
            <button
              key={number}
              onClick={() => updateBase("estufa", String(number))}
              className={`rounded-xl border-2 py-3 font-bold text-lg transition-all ${form.estufa === String(number) ? "bg-primary text-primary-foreground border-primary shadow-md" : "bg-background border-border hover:border-primary/50"}`}
            >{number === 5 ? "Área 5" : `E${number}`}</button>
          ))}
        </div>

        {form.estufa && !isArea5 && (
          <div className="grid grid-cols-2 gap-2">
            {["A", "B"].map((side) => (
              <button
                key={side}
                onClick={() => updateBase("lado", side)}
                className={`rounded-xl border-2 py-3 font-bold transition-all ${form.lado === side ? "bg-primary text-primary-foreground border-primary shadow-md" : "bg-background border-border hover:border-primary/50"}`}
              >Lado {side}</button>
            ))}
          </div>
        )}

        {isArea5 && (
          <div className="rounded-xl border-2 border-emerald-300 bg-emerald-50/70 p-4 space-y-4">
            <div>
              <p className="text-sm font-bold text-emerald-900">Área 5 — Flores e folhagens</p>
              <p className="text-xs text-emerald-700 mt-1">Lançamento direto da quantidade total de hastes colhidas.</p>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {VARIEDADES_AREA5.map((variedade) => (
                <button key={variedade} onClick={() => selectVariedadeArea5(variedade)} className={`rounded-lg border-2 px-2 py-2 text-xs font-semibold transition-all ${form.variedade === variedade ? "bg-emerald-600 text-white border-emerald-600" : "bg-background border-emerald-200 hover:border-emerald-500"}`}>
                  {variedade}
                </button>
              ))}
            </div>
            <div className="space-y-1.5">
              <label htmlFor="local-area5" className="text-sm font-semibold text-emerald-900">Local da colheita</label>
              <select
                id="local-area5"
                value={form.lado === "Área 5" ? "" : form.lado}
                onChange={(event) => selectLocalArea5(event.target.value)}
                className="h-11 w-full rounded-md border border-emerald-200 bg-background px-3 text-sm shadow-sm outline-none focus:ring-2 focus:ring-emerald-500/30"
              >
                <option value="">Selecione o local...</option>
                {LOCAIS_AREA5.map((local) => <option key={local} value={local}>{local}</option>)}
              </select>
            </div>
            {form.variedade && (
              <div className="space-y-2">
                <p className="text-sm font-semibold text-emerald-900">{form.variedade}</p>
                <Input type="number" min="1" value={form.hastes_avulsas} onChange={(event) => updateBase("hastes_avulsas", event.target.value)} placeholder="Quantidade total de hastes" className="h-12 text-lg font-bold bg-background" />
                <div className="flex items-center justify-between rounded-lg bg-background border border-emerald-200 px-3 py-2">
                  <span className="text-sm text-muted-foreground">Total do lançamento</span>
                  <span className="text-xl font-black text-emerald-700">{total.toLocaleString("pt-BR")} hastes</span>
                </div>
                <div className="flex justify-end gap-2">
                  <Button variant="outline" onClick={() => updateBase("estufa", "")} className="gap-1"><X className="w-4 h-4" /> Trocar área</Button>
                  <Button onClick={handleAddPending} disabled={!canSave || saving} className="gap-1 bg-emerald-600 hover:bg-emerald-700"><Check className="w-4 h-4" /> Adicionar à lista</Button>
                </div>
              </div>
            )}
          </div>
        )}

        {pendingHarvests.length > 0 && (
          <div className="rounded-xl border-2 border-amber-300 bg-amber-50/70 p-3 space-y-2">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm font-bold text-amber-900">Lançamentos aguardando confirmação</p>
                <p className="text-xs text-amber-800">{pendingHarvests.length} registro(s) · {pendingHarvests.reduce((sum, item) => sum + item.hastes, 0).toLocaleString("pt-BR")} hastes</p>
              </div>
              <Button size="sm" onClick={handleConfirmAll} disabled={saving} className="gap-1 bg-amber-600 hover:bg-amber-700">
                {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                {saving ? "Confirmando..." : "Confirmar tudo"}
              </Button>
            </div>
            <div className="space-y-1 max-h-36 overflow-y-auto">
              {pendingHarvests.map((item) => (
                <div key={item._draftId} className="flex items-center justify-between rounded-lg bg-background border px-2 py-1.5 text-xs">
                  <span><strong>{item.estufa === 5 ? `Área 5 · ${item.lado}` : `E${item.estufa} ${item.lado} · V${item.vao}-C${item.canteiro}`}</strong> · {item.variedade} · {item.hastes.toLocaleString("pt-BR")} hastes</span>
                  <Button variant="ghost" size="icon" className="h-7 w-7 text-muted-foreground hover:text-destructive" onClick={() => removePending(item._draftId)} disabled={saving} aria-label="Remover lançamento">
                    <X className="w-4 h-4" />
                  </Button>
                </div>
              ))}
            </div>
          </div>
        )}

        {form.lado && !selectedCanteiro && !isArea5 && (
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <p className="text-sm font-semibold">Escolha o canteiro</p>
              {loadingCanteiros && <Loader2 className="w-4 h-4 animate-spin text-muted-foreground" />}
            </div>
            <div className="space-y-3 max-h-[42vh] overflow-y-auto pr-1">
              {vaos.map((vao) => (
                <div
                  key={vao}
                  ref={(element) => { vaoRefs.current[String(vao)] = element; }}
                  className={`rounded-xl border p-3 transition-all ${form.vao === String(vao) ? "border-primary bg-primary/5 ring-1 ring-primary/30" : ""}`}
                >
                  <p className="text-xs font-bold text-muted-foreground mb-2">Vão {vao}</p>
                  <div className="grid grid-cols-4 gap-2">
                    {[1, 2, 3, 4].map((numero) => (
                      <button
                        key={numero}
                        onClick={() => selectCanteiro(vao, numero)}
                        className="rounded-lg border-2 border-border bg-background py-3 text-sm font-bold hover:border-primary hover:bg-primary/5 transition-all"
                      >C{numero}</button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {form.lado && selectedCanteiro && (
          <div className="space-y-4">
            <div className="flex items-center justify-between rounded-xl bg-muted/40 px-3 py-2">
              <div>
                <p className="text-xs text-muted-foreground">Local selecionado</p>
                <p className="font-bold">E{form.estufa} · Lado {form.lado} · V{form.vao}-C{form.canteiro}</p>
              </div>
              <Button variant="ghost" size="sm" onClick={voltarParaCanteiros} className="gap-1">
                <ChevronLeft className="w-4 h-4" /> Trocar
              </Button>
            </div>

            <div>
              <p className="text-sm font-semibold mb-2">Variedade</p>
              {variedades.length > 0 && (
                <div className="grid gap-2 max-h-36 overflow-y-auto">
                  {variedades.map((variedade) => (
                    <button
                      key={variedade}
                      onClick={() => selectVariedade(variedade)}
                      className={`rounded-lg border-2 px-3 py-2 text-left text-sm font-medium transition-all ${form.variedade === variedade ? "bg-primary/10 border-primary text-primary" : "border-border hover:border-primary/50"}`}
                    >
                      {variedade}{form.variedade === variedade && <Check className="inline ml-2 w-4 h-4" />}
                    </button>
                  ))}
                </div>
              )}
              <Input
                value={form.variedade}
                onChange={(event) => selectVariedade(event.target.value)}
                placeholder={variedades.length ? "Ou digite outra variedade" : "Digite a variedade"}
                className="mt-2 h-10"
              />
            </div>

            {form.variedade && (
              <>
                {destinoFixo ? (
                  <div className="rounded-lg bg-blue-50 border border-blue-200 px-3 py-2 text-sm text-blue-800">
                    Destino fixo: <strong>Barracão</strong> · {destinoFixo.hastesPorCesto} hastes/cesto
                  </div>
                ) : (
                  <div>
                    <p className="text-sm font-semibold mb-2">Destino</p>
                    <div className="grid grid-cols-2 gap-2">
                      {getDestinosDisponiveis(form.variedade).map(([name, perBasket]) => (
                        <button
                          key={name}
                          onClick={() => updateBase("destino", name)}
                          className={`rounded-lg border-2 px-3 py-2 text-left transition-all ${form.destino === name ? "bg-primary text-primary-foreground border-primary" : "border-border hover:border-primary/50"}`}
                        >
                          <span className="text-sm font-semibold">{name}</span>
                          <span className={`block text-xs ${form.destino === name ? "opacity-75" : "text-muted-foreground"}`}>{perBasket} hastes/cesto</span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {(destinoFixo || form.destino) && (
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <p className="text-xs font-semibold text-muted-foreground mb-1">Cestos</p>
                      <Input type="number" min="0" value={form.cestos} onChange={(event) => updateBase("cestos", event.target.value)} placeholder="0" className="h-11 text-lg font-bold" />
                    </div>
                    {hastesPorMaco > 0 && (
                      <div>
                        <p className="text-xs font-semibold text-muted-foreground mb-1">Maços ({hastesPorMaco}/maço)</p>
                        <Input type="number" min="0" value={form.macos} onChange={(event) => updateBase("macos", event.target.value)} placeholder="0" className="h-11 text-lg font-bold" />
                      </div>
                    )}
                    <div>
                      <p className="text-xs font-semibold text-muted-foreground mb-1">Hastes avulsas</p>
                      <Input type="number" min="0" value={form.hastes_avulsas} onChange={(event) => updateBase("hastes_avulsas", event.target.value)} placeholder="0" className="h-11 text-lg font-bold" />
                    </div>
                  </div>
                )}

                <div className="flex items-center justify-between rounded-xl bg-primary/5 border border-primary/15 px-3 py-3">
                  <span className="text-sm text-muted-foreground">Total do lançamento</span>
                  <span className="text-2xl font-black text-primary">{total.toLocaleString("pt-BR")} hastes</span>
                </div>

                <div className="flex gap-2 justify-end">
                  <Button variant="outline" onClick={voltarParaCanteiros} className="gap-1"><RotateCcw className="w-4 h-4" /> Outro canteiro</Button>
                  <Button onClick={handleAddPending} disabled={!canSave || saving} className="gap-1">
                    <Check className="w-4 h-4" />
                    Adicionar à lista
                  </Button>
                </div>
              </>
            )}
          </div>
        )}

        {form.estufa && form.lado && !selectedCanteiro && (
          <div className="flex justify-end pt-1">
            <Button variant="outline" onClick={() => updateBase("estufa", "")} className="gap-1"><X className="w-4 h-4" /> Limpar seleção</Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
