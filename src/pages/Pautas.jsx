import { useState, useEffect, useRef } from "react";
import { pautaSemanaAPI, previsaoColheitaAPI, colheitasAPI, obterStatusLeitura } from "@/api/supabaseClient";
import { ClipboardList, ChevronLeft, ChevronRight, Save, Edit2, CheckCircle2, TrendingUp, TrendingDown, Minus, Plus, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toast } from "sonner";
import moment from "moment";
import "moment/locale/pt-br";
import { normalizarVariedade, isVariedadeFixa, isVariedadeGirassol } from "@/lib/coresVariedades";
import { inicioSemanaISO, intervaloSemanaISO, navegarSemanaISO, pertenceSemanaISO } from "@/lib/calendarioISO";
moment.locale("pt-br");

// ─── helpers ──────────────────────────────────────────────────────────────────
function getWeekDates(week, year) {
  const start = inicioSemanaISO(week, year);
  const end   = start.clone().add(5, "days");
  return { start: start.format("DD/MM"), end: end.format("DD/MM") };
}

function confirmarBase(registros, chave, nome) {
  const status = obterStatusLeitura(chave);
  if (!Array.isArray(registros) || !['servidor', 'cache'].includes(status?.origem)) {
    throw new Error(`${nome} indisponível: não foi possível confirmar a leitura da base.`);
  }
  return { registros, status: { ...status, nome } };
}

const ANAST_60 = ['fuego', 'magnum', 'fiebre'];
const nomeCanonico = (n) => normalizarVariedade(n || '').toLowerCase();
const isAnastasia = (n) => nomeCanonico(n).includes('anastasia');
const isAnast60   = (n) => isAnastasia(n) && ANAST_60.some(v => nomeCanonico(n).includes(v));
const isAnast80   = (n) => isAnastasia(n) && !isAnast60(n);
const isFloraFixa = (n) => isVariedadeFixa(n) || isVariedadeGirassol(n);

// ─── Linha de destino ──────────────────────────────────────────────────────────
function DestinoRow({ emoji, label, previsto, enviado, onEnvChange, prevIsAuto, saved }) {
  const prev = parseInt(previsto) || 0;
  const env  = parseInt(enviado)  || 0;
  const diff = env - prev;
  const pct  = prev > 0 ? Math.round((env / prev) * 100) : null;

  return (
    <div className="py-4 border-b last:border-0">
      <div className="flex items-center gap-2 mb-3">
        <span className="text-base">{emoji}</span>
        <span className="font-semibold text-sm">{label}</span>
        {prevIsAuto && <span className="text-[10px] bg-blue-50 text-blue-600 border border-blue-200 px-1.5 py-0.5 rounded-full">auto</span>}
        {pct !== null && (
          <span className={`ml-auto text-xs font-bold px-2 py-0.5 rounded-full ${
            pct >= 100 ? "bg-green-100 text-green-700" :
            pct >= 80  ? "bg-amber-100 text-amber-700" :
                         "bg-red-100 text-red-600"
          }`}>{pct}% enviado</span>
        )}
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <p className="text-xs text-muted-foreground mb-1">Previsto (cxs)</p>
          {prevIsAuto ? (
            <div className="h-9 flex items-center px-3 rounded-md bg-muted/50 border text-sm font-mono font-semibold text-primary">
              {prev > 0 ? prev.toLocaleString("pt-BR") : "—"}
            </div>
          ) : (
            <Input
              type="number" min="0"
              value={previsto}
              onChange={e => onEnvChange && onEnvChange(e.target.value, "prev")}
              placeholder="0"
              className="h-9 text-sm text-right font-mono"
              disabled={saved}
            />
          )}
        </div>
        <div>
          <p className="text-xs text-muted-foreground mb-1">Enviado Cooperflora (cxs)</p>
          <Input
            type="number" min="0"
            value={enviado}
            onChange={e => onEnvChange && onEnvChange(e.target.value, "env")}
            placeholder="0"
            className="h-9 text-sm text-right font-mono"
            disabled={saved}
          />
        </div>
      </div>
      {pct !== null && (
        <div className="mt-2 flex items-center gap-2">
          <div className="flex-1 h-1.5 bg-muted rounded-full overflow-hidden">
            <div className={`h-full rounded-full transition-all ${pct >= 100 ? "bg-green-500" : pct >= 80 ? "bg-amber-400" : "bg-red-400"}`}
              style={{ width: `${Math.min(pct, 100)}%` }} />
          </div>
          <span className={`text-xs font-medium ${diff >= 0 ? "text-green-600" : "text-red-500"}`}>
            {diff >= 0 ? "+" : ""}{diff} cxs
          </span>
        </div>
      )}
    </div>
  );
}

// ─── Card de hastes previstas x colhidas ──────────────────────────────────────
function HastesComparativo({ prevHastes, realHastes }) {
  const pct  = prevHastes > 0 ? Math.round((realHastes / prevHastes) * 100) : null;
  const diff = realHastes - prevHastes;
  const Icon = diff > 0 ? TrendingUp : diff < 0 ? TrendingDown : Minus;
  const color = diff > 0 ? "text-green-600" : diff < 0 ? "text-red-500" : "text-muted-foreground";

  return (
    <div className="bg-card border rounded-2xl p-5 space-y-4">
      <h2 className="text-base font-bold">📊 Hastes — Previsão × Real</h2>
      <div className="grid grid-cols-3 gap-3">
        <div className="bg-muted/50 rounded-xl p-3 text-center">
          <p className="text-xs text-muted-foreground">Previsto</p>
          <p className="text-2xl font-bold">{prevHastes > 0 ? prevHastes.toLocaleString("pt-BR") : "—"}</p>
          <p className="text-xs text-muted-foreground">hastes</p>
        </div>
        <div className="bg-muted/50 rounded-xl p-3 text-center">
          <p className="text-xs text-muted-foreground">Colhido</p>
          <p className="text-2xl font-bold text-primary">{realHastes > 0 ? realHastes.toLocaleString("pt-BR") : "—"}</p>
          <p className="text-xs text-muted-foreground">hastes</p>
        </div>
        <div className={`rounded-xl p-3 text-center ${pct !== null && pct >= 90 ? "bg-green-50 border border-green-200" : pct !== null ? "bg-red-50 border border-red-200" : "bg-muted/50"}`}>
          <p className="text-xs text-muted-foreground">% Atingido</p>
          <p className={`text-2xl font-bold ${pct !== null && pct >= 90 ? "text-green-700" : pct !== null ? "text-red-600" : "text-muted-foreground"}`}>
            {pct !== null ? `${pct}%` : "—"}
          </p>
          <p className="text-xs text-muted-foreground">do previsto</p>
        </div>
      </div>
      {prevHastes > 0 && realHastes > 0 && (
        <div className="flex items-center gap-2">
          <div className="flex-1 h-2 bg-muted rounded-full overflow-hidden">
            <div className={`h-full rounded-full transition-all ${pct >= 100 ? "bg-green-500" : pct >= 80 ? "bg-amber-400" : "bg-red-400"}`}
              style={{ width: `${Math.min(pct, 100)}%` }} />
          </div>
          <Icon className={`w-4 h-4 ${color}`} />
          <span className={`text-sm font-semibold ${color}`}>{diff >= 0 ? "+" : ""}{diff.toLocaleString("pt-BR")} h</span>
        </div>
      )}
    </div>
  );
}

// ─── Página principal ──────────────────────────────────────────────────────────
export default function Pautas() {
  const hoje = moment();
  // Abre na semana anterior por padrão (para fechar a semana passada)
  const padrao = navegarSemanaISO(hoje.isoWeek(), hoje.isoWeekYear(), -1);

  const [semana, setSemana] = useState(padrao.semana);
  const [ano,    setAno]    = useState(padrao.ano);
  const [loading, setLoading] = useState(true);
  const [saved,   setSaved]   = useState(false);
  const [leitura, setLeitura] = useState({ chave: null, erro: null, bases: [] });
  const [tentativa, setTentativa] = useState(0);
  const [salvando, setSalvando] = useState(false);
  const requisicaoRef = useRef(0);
  const leituraConfirmadaRef = useRef(null);
  const salvandoRef = useRef(false);
  const chave = `${ano}_${semana}`;
  const chaveAtualRef = useRef(chave);
  chaveAtualRef.current = chave;
  const leituraValida = !loading && !leitura.erro && leitura.chave === chave;
  const tokenRender = requisicaoRef.current;

  // Dados calculados da previsão (auto)
  const [cestosOfertaAuto,   setCestosOfertaAuto]   = useState(0);
  const [cestosBarracaoAuto, setCestosBarracaoAuto] = useState(0);
  const [cestosMercadoAuto,  setCestosMercadoAuto]  = useState(0);
  const [prevHastes,         setPrevHastes]          = useState(0);
  const [realHastes,         setRealHastes]          = useState(0);
  const [realBarracao,       setRealBarracao]        = useState(0); // colhido real do Barracão

  // Campos manuais
  const [envOferta,   setEnvOferta]   = useState("");
  const [envMercado,  setEnvMercado]  = useState("");
  const [prevBuques,  setPrevBuques]  = useState("");
  const [envBuques,   setEnvBuques]   = useState("");
  const [obs,         setObs]         = useState("");
  // Ofertas extras (outras variedades além dos crisântemos)
  const [ofertasExtras,    setOfertasExtras]    = useState([]); // [{variedade, caixas}]
  const [modalOfertaOpen,  setModalOfertaOpen]  = useState(false);
  const [novaOfertaVar,    setNovaOfertaVar]    = useState("");
  const [novaOfertaCxs,    setNovaOfertaCxs]    = useState("");

  useEffect(() => {
    const sem = semana, a = ano;
    const chaveLeitura = `${a}_${sem}`;
    const token = ++requisicaoRef.current;
    let ativo = true;
    const atual = () => ativo && token === requisicaoRef.current && chaveAtualRef.current === chaveLeitura;
    leituraConfirmadaRef.current = null;
    setLoading(true);
    setLeitura({ chave: null, erro: null, bases: [] });
    setSaved(false);
    setEnvOferta(""); setEnvMercado("");
    setPrevBuques(""); setEnvBuques(""); setObs("");
    setOfertasExtras([]);
    setModalOfertaOpen(false);
    setNovaOfertaVar(""); setNovaOfertaCxs("");

    async function load() {
      try {
        const { anosCivis } = intervaloSemanaISO(sem, a);
        const [basePrevisoes, basesColheitas, pauta] = await Promise.all([
          previsaoColheitaAPI.list(1000).then(registros => confirmarBase(registros, 'cache_previsao_1000', 'Previsões')),
          Promise.all(anosCivis.map(anoCivil => colheitasAPI.listByAno(anoCivil)
            .then(registros => confirmarBase(registros, `cache_colheitas_completo_${anoCivil}`, `Colheitas ${anoCivil}`)))),
          pautaSemanaAPI.getBySemana(sem, a),
        ]);
        if (!atual()) return;
        // Somente null confirma ausência. Erro ou resposta de outra chave não é pauta nova.
        if (pauta !== null && (!pauta || typeof pauta !== 'object' || Array.isArray(pauta)
          || Number(pauta.semana) !== sem || Number(pauta.ano) !== a)) {
          throw new Error('Resposta de pauta inválida para a semana/ano selecionados.');
        }
        const previsoes = basePrevisoes.registros;
        const ids = new Set();
        const colheitas = basesColheitas.flatMap(base => base.registros).filter(c => {
          if (c.id == null) return true;
          const id = String(c.id);
          if (ids.has(id)) return false;
          ids.add(id);
          return true;
        });

        // ── Calcular previsão da semana ──
        const prevSem = previsoes.filter(p => p.semana === sem && p.ano === a && !isFloraFixa(p.variedade));
        const totalPrev = prevSem.reduce((s, p) => s + ((p.hastes_previstas ?? p.pressas_previstas) || 0), 0);
        setPrevHastes(totalPrev);

        // Anastasia 60h/80h por cesto
        const hAnast80 = prevSem.filter(p => isAnast80(p.variedade)).reduce((s, p) => s + ((p.hastes_previstas ?? p.pressas_previstas) || 0), 0);
        const hAnast60 = prevSem.filter(p => isAnast60(p.variedade)).reduce((s, p) => s + ((p.hastes_previstas ?? p.pressas_previstas) || 0), 0);
        const hAnast   = hAnast80 + hAnast60;
        // Mercado: puxar cestos_mercado do banco; fallback para localStorage se ainda não foi salvo
        const cestosMercadoDB = pauta?.cestos_mercado
          ?? (parseInt(localStorage.getItem(`mercado_cestos_${a}_${sem}`)) || 0);
        const hastesMercado   = cestosMercadoDB * 60;
        const metade   = Math.round(totalPrev * 0.5);
        const hOfertas = Math.max(hAnast, metade);
        const hBarracao = Math.max(0, totalPrev - hOfertas - hastesMercado);
        setCestosOfertaAuto(hOfertas > 0 ? Math.floor(hOfertas / 60) : 0);
        setCestosBarracaoAuto(hBarracao > 0 ? Math.floor(hBarracao / 50) : 0);
        setCestosMercadoAuto(cestosMercadoDB);

        // ── Colheita real da semana ──
        // listByAno continua civil; a data determina a chave semana/ano ISO, não c.ano.
        const colSem = colheitas.filter(c => pertenceSemanaISO(c.data_colheita, sem, a) && !isFloraFixa(c.variedade));
        setRealHastes(colSem.reduce((s, c) => s + ((c.hastes ?? c.pressas) || 0), 0));
        // Barracão: total colhido real (cestos)
        const colBarracao = colSem.filter(c => (c.destino || '').toLowerCase().includes('barrac'));
        setRealBarracao(colBarracao.reduce((s, c) => s + (c.cestos || 0), 0));

        // ── Carregar pauta salva ──
        if (pauta) {
          setEnvOferta(pauta.env_oferta?.toString()   || "");
          setEnvMercado(pauta.env_mercado?.toString()  || "");
          setPrevBuques(pauta.prev_buques?.toString()  || "");
          setEnvBuques(pauta.env_buques?.toString()    || "");
          setObs(pauta.observacoes || "");
          setOfertasExtras(Array.isArray(pauta.ofertas_extras) ? pauta.ofertas_extras : []);
          setSaved(true);
        } else {
          setEnvOferta(""); setEnvMercado("");
          setPrevBuques(""); setEnvBuques(""); setObs("");
          setOfertasExtras([]);
          setSaved(false);
        }
        leituraConfirmadaRef.current = chaveLeitura;
        setLeitura({ chave: chaveLeitura, erro: null, bases: [basePrevisoes.status, ...basesColheitas.map(base => base.status)] });
      } catch (e) {
        if (!atual()) return;
        leituraConfirmadaRef.current = null;
        setLeitura({ chave: null, erro: e?.message || 'Falha ao carregar a pauta.', bases: [] });
      } finally {
        if (atual()) setLoading(false);
      }
    }
    load();
    return () => {
      ativo = false;
      if (token === requisicaoRef.current) {
        ++requisicaoRef.current;
        leituraConfirmadaRef.current = null;
      }
    };
  }, [semana, ano, tentativa]);

  function navigate(dir) {
    if (salvandoRef.current) return;
    const next = navegarSemanaISO(semana, ano, dir);
    // Invalida inclusive antes do próximo render/effect e de cliques com handlers antigos.
    leituraConfirmadaRef.current = null;
    ++requisicaoRef.current;
    chaveAtualRef.current = `${next.ano}_${next.semana}`;
    setLoading(true);
    setSemana(next.semana); setAno(next.ano);
    setSaved(false);
  }

  function tentarNovamente() {
    if (salvandoRef.current) return;
    leituraConfirmadaRef.current = null;
    ++requisicaoRef.current;
    setLoading(true);
    setTentativa(valor => valor + 1);
  }

  async function handleSalvar() {
    if (!leituraValida || tokenRender !== requisicaoRef.current
      || leituraConfirmadaRef.current !== chave || chaveAtualRef.current !== chave) {
      toast.error('Leitura não confirmada. Recarregue a semana antes de salvar.');
      return;
    }
    if (salvandoRef.current || saved) return;
    const token = requisicaoRef.current;
    salvandoRef.current = true;
    setSalvando(true);
    try {
      await pautaSemanaAPI.upsert(semana, ano, {
        env_oferta:     parseInt(envOferta)   || 0,
        env_mercado:    parseInt(envMercado)  || 0,
        prev_buques:    parseInt(prevBuques)  || 0,
        env_buques:     parseInt(envBuques)   || 0,
        observacoes:    obs,
        ofertas_extras: ofertasExtras,
      });
      if (token !== requisicaoRef.current || chaveAtualRef.current !== chave) return;
      setSaved(true);
      toast.success("✅ Pauta salva com sucesso!");
    } catch (e) {
      if (token === requisicaoRef.current && chaveAtualRef.current === chave) {
        toast.error("Erro ao salvar pauta: " + e.message);
      }
    } finally {
      salvandoRef.current = false;
      if (token === requisicaoRef.current) setSalvando(false);
    }
  }

  function adicionarOfertaExtra() {
    if (!novaOfertaVar.trim() || !novaOfertaCxs) {
      toast.error("Preencha a variedade e a quantidade");
      return;
    }
    const nova = { variedade: novaOfertaVar.trim(), caixas: parseInt(novaOfertaCxs) || 0 };
    setOfertasExtras(prev => [...prev, nova]);
    setNovaOfertaVar("");
    setNovaOfertaCxs("");
    toast.success(`${nova.variedade}: ${nova.caixas} cx adicionado`);
  }

  function removerOfertaExtra(idx) {
    setOfertasExtras(prev => prev.filter((_, i) => i !== idx));
  }

  const weekDates = getWeekDates(semana, ano);
  const totalExtras   = ofertasExtras.reduce((s, o) => s + (o.caixas || 0), 0);
  const totalPrevCoop = cestosOfertaAuto + cestosMercadoAuto + (parseInt(prevBuques)||0);
  const totalEnvCoop  = (parseInt(envOferta)||0) + (parseInt(envMercado)||0) + (parseInt(envBuques)||0) + totalExtras;
  const totalPct = totalPrevCoop > 0 ? Math.round((totalEnvCoop / totalPrevCoop) * 100) : null;

  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-2xl mx-auto space-y-5">

      {/* Header */}
      <div className="flex items-center gap-3">
        <div className="p-2 bg-primary/10 rounded-xl">
          <ClipboardList className="w-7 h-7 text-primary" />
        </div>
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Pautas da Semana</h1>
          <p className="text-sm text-muted-foreground">Reunião comercial — fechamento semanal</p>
        </div>
      </div>

      {/* Navegador de semana */}
      <Card>
        <CardContent className="p-4">
          <div className="flex items-center justify-between">
            <Button variant="ghost" size="icon" onClick={() => navigate(-1)} disabled={salvando} aria-label="Semana anterior">
              <ChevronLeft className="w-5 h-5" />
            </Button>
            <div className="text-center">
              <p className="text-xl font-bold">Semana {semana} — {ano}</p>
              <p className="text-sm text-muted-foreground">{weekDates.start} a {weekDates.end}</p>
              {saved && leituraValida && (
                <span className="inline-flex items-center gap-1 text-xs text-green-600 font-medium mt-1">
                  <CheckCircle2 className="w-3 h-3" /> Pauta salva
                </span>
              )}
            </div>
            <Button variant="ghost" size="icon" onClick={() => navigate(1)} disabled={salvando} aria-label="Próxima semana">
              <ChevronRight className="w-5 h-5" />
            </Button>
          </div>
        </CardContent>
      </Card>

      {loading || (!leituraValida && !leitura.erro) ? (
        <div role="status" className="flex items-center gap-3 rounded-xl border p-4">
          <div className="w-6 h-6 border-4 border-primary/20 border-t-primary rounded-full animate-spin" />
          Confirmando leitura da semana {semana}/{ano}… O salvamento está bloqueado.
        </div>
      ) : leitura.erro ? (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 space-y-3">
          <p className="font-semibold">Pauta indisponível — leitura não confirmada</p>
          <p className="text-sm">{leitura.erro}</p>
          <p className="text-sm">Não é possível salvar até confirmar os dados desta semana/ano. Uma falha de leitura não significa que a pauta não existe.</p>
          <Button variant="outline" onClick={tentarNovamente}>Tentar novamente</Button>
        </div>
      ) : (
        <div role="status" className="rounded-xl border p-4 space-y-2 text-sm">
          <p>Pauta: leitura confirmada para semana {semana}/{ano}{saved ? '.' : ' — pronta para edição.'}</p>
          {leitura.bases.map(base => (
            <p key={base.nome} className={base.origem === 'cache' ? 'text-amber-700' : 'text-muted-foreground'}>
              {base.nome}: {base.origem === 'cache'
                ? `cache da última leitura (${base.motivo === 'offline' ? 'sem conexão' : 'servidor indisponível'}); os valores podem estar desatualizados.`
                : 'dados lidos do servidor.'}
            </p>
          ))}
          {leitura.bases.some(base => base.origem === 'cache') && (
            <Button variant="outline" onClick={tentarNovamente} disabled={salvando}>Recarregar dados</Button>
          )}
        </div>
      )}

      {leituraValida && <>
      {/* Hastes previstas x colhidas */}
      <HastesComparativo prevHastes={prevHastes} realHastes={realHastes} />

      {/* Destinos — Cooperflora */}
      <div className="bg-card border rounded-2xl p-5">
        <h2 className="text-base font-bold mb-1">📦 Previsto × Enviado Cooperflora</h2>
        <p className="text-xs text-muted-foreground mb-1">
          Campos <span className="bg-blue-50 text-blue-600 border border-blue-200 px-1 rounded text-[10px]">auto</span> são calculados da Previsão de Colheita
        </p>

        <DestinoRow
          emoji="🌸" label="Oferta"
          previsto={cestosOfertaAuto} prevIsAuto
          enviado={envOferta}
          onEnvChange={(v) => setEnvOferta(v)}
          saved={saved || salvando}
        />

        {/* Ofertas Extras */}
        <div className="py-4 border-b">
          <div className="flex items-center justify-between mb-3">
            <div className="flex items-center gap-2">
              <span className="text-base">🌻</span>
              <span className="font-semibold text-sm">Ofertas Extras</span>
              <span className="text-[10px] bg-amber-50 text-amber-600 border border-amber-200 px-1.5 py-0.5 rounded-full">outras variedades</span>
            </div>
            {!saved && !salvando && (
              <Button size="sm" variant="outline" onClick={() => setModalOfertaOpen(true)} className="gap-1.5 text-xs h-7">
                <Plus className="w-3 h-3" /> Incluir Oferta
              </Button>
            )}
          </div>

          {ofertasExtras.length === 0 ? (
            <p className="text-xs text-muted-foreground italic">Nenhuma oferta extra registrada</p>
          ) : (
            <div className="space-y-1.5">
              {ofertasExtras.map((o, idx) => (
                <div key={idx} className="flex items-center justify-between px-3 py-2 bg-amber-50 border border-amber-200 rounded-lg">
                  <span className="text-sm font-medium text-amber-900">{o.variedade}</span>
                  <div className="flex items-center gap-3">
                    <span className="text-sm font-bold text-amber-700">{o.caixas} cx</span>
                    {!saved && !salvando && (
                      <button onClick={() => removerOfertaExtra(idx)} className="text-amber-400 hover:text-red-500 transition-colors">
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              ))}
              <div className="flex justify-end pt-1">
                <span className="text-xs font-semibold text-amber-700 bg-amber-100 px-2 py-0.5 rounded-full">
                  Total extras: {totalExtras} cx
                </span>
              </div>
            </div>
          )}
        </div>
        {/* Barracão — sem envio Cooperflora, apenas Previsto x Total Colhido */}
        <div className="py-4 border-b">
          <div className="flex items-center gap-2 mb-3">
            <span className="text-base">🏠</span>
            <span className="font-semibold text-sm">Barracão</span>
            <span className="text-[10px] bg-blue-50 text-blue-600 border border-blue-200 px-1.5 py-0.5 rounded-full">auto</span>
            <span className="ml-auto text-[10px] text-muted-foreground italic">uso interno — sem envio Cooperflora</span>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <p className="text-xs text-muted-foreground mb-1">Previsto (cestos)</p>
              <div className="h-9 flex items-center px-3 rounded-md bg-muted/50 border text-sm font-mono font-semibold text-primary">
                {cestosBarracaoAuto > 0 ? cestosBarracaoAuto.toLocaleString("pt-BR") : "—"}
              </div>
            </div>
            <div>
              <p className="text-xs text-muted-foreground mb-1">Total Colhido (cestos)</p>
              <div className="h-9 flex items-center px-3 rounded-md bg-green-50 border border-green-200 text-sm font-mono font-semibold text-green-700">
                {realBarracao > 0 ? realBarracao.toLocaleString("pt-BR") : "—"}
              </div>
            </div>
          </div>
          {cestosBarracaoAuto > 0 && realBarracao > 0 && (() => {
            const pct = Math.round((realBarracao / cestosBarracaoAuto) * 100);
            const diff = realBarracao - cestosBarracaoAuto;
            return (
              <div className="mt-2 flex items-center gap-2">
                <div className="flex-1 h-1.5 bg-muted rounded-full overflow-hidden">
                  <div className={`h-full rounded-full transition-all ${pct >= 100 ? "bg-green-500" : pct >= 80 ? "bg-amber-400" : "bg-red-400"}`}
                    style={{ width: `${Math.min(pct, 100)}%` }} />
                </div>
                <span className={`text-xs font-medium ${diff >= 0 ? "text-green-600" : "text-red-500"}`}>
                  {pct}% · {diff >= 0 ? "+" : ""}{diff} cs
                </span>
              </div>
            );
          })()}
        </div>
        <DestinoRow
          emoji="🛒" label="Mercado"
          previsto={cestosMercadoAuto} prevIsAuto
          enviado={envMercado}
          onEnvChange={(v) => setEnvMercado(v)}
          saved={saved || salvando}
        />
        <DestinoRow
          emoji="💐" label="Buquês"
          previsto={prevBuques} prevIsAuto={false}
          enviado={envBuques}
          onEnvChange={(v, field) => field === "prev" ? setPrevBuques(v) : setEnvBuques(v)}
          saved={saved || salvando}
        />

        {/* Totais */}
        {(totalPrevCoop > 0 || totalEnvCoop > 0) && (
          <div className="grid grid-cols-3 gap-3 mt-5 pt-4 border-t">
            <div className="bg-muted/50 rounded-xl p-3 text-center">
              <p className="text-xs text-muted-foreground">Total Previsto</p>
              <p className="text-2xl font-bold">{totalPrevCoop.toLocaleString("pt-BR")}</p>
              <p className="text-xs text-muted-foreground">cxs</p>
            </div>
            <div className="bg-muted/50 rounded-xl p-3 text-center">
              <p className="text-xs text-muted-foreground">Total Enviado</p>
              <p className="text-2xl font-bold text-primary">{totalEnvCoop.toLocaleString("pt-BR")}</p>
              <p className="text-xs text-muted-foreground">cxs Cooperflora</p>
            </div>
            <div className={`rounded-xl p-3 text-center ${totalPct !== null && totalPct >= 90 ? "bg-green-50 border border-green-200" : "bg-amber-50 border border-amber-200"}`}>
              <p className="text-xs text-muted-foreground">% Atingido</p>
              <p className={`text-2xl font-bold ${totalPct !== null && totalPct >= 90 ? "text-green-700" : "text-amber-700"}`}>
                {totalPct !== null ? `${totalPct}%` : "—"}
              </p>
              <p className="text-xs text-muted-foreground">do previsto</p>
            </div>
          </div>
        )}
      </div>

      {/* Observações */}
      <div className="bg-card border rounded-2xl p-5 space-y-3">
        <h2 className="text-base font-bold">📝 Observações da Reunião</h2>
        <textarea
          value={obs}
          onChange={e => setObs(e.target.value)}
          disabled={saved || salvando}
          placeholder="Anotações, decisões tomadas, pendências..."
          rows={4}
          className="w-full rounded-lg border border-input bg-transparent px-3 py-2 text-sm shadow-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring resize-none disabled:opacity-60"
        />
      </div>

      {/* Botões */}
      <div className="flex gap-3 justify-end pb-6">
        {saved && (
          <Button variant="outline" onClick={() => setSaved(false)} className="gap-2" disabled={salvando}>
            <Edit2 className="w-4 h-4" /> Editar
          </Button>
        )}
        <Button onClick={handleSalvar} className="gap-2" disabled={saved || salvando || !leituraValida}>
          <Save className="w-4 h-4" />
          {salvando ? "Salvando…" : saved ? "Salvo" : "Salvar Pauta"}
        </Button>
      </div>

      {/* Modal — Incluir Oferta Extra */}
      <Dialog open={modalOfertaOpen} onOpenChange={setModalOfertaOpen}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <span className="text-lg">🌻</span> Incluir Oferta Extra
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <p className="text-xs text-muted-foreground">
              Registre envios de outras variedades (Girassol, Statice, Limonium etc.) além dos crisântemos.
            </p>
            <div className="space-y-3">
              <div>
                <label className="text-xs font-semibold text-muted-foreground uppercase mb-1 block">Variedade</label>
                <Input
                  placeholder="Ex: Girassol, Statice, Limonium..."
                  value={novaOfertaVar}
                  onChange={e => setNovaOfertaVar(e.target.value)}
                  onKeyDown={e => e.key === 'Enter' && adicionarOfertaExtra()}
                  className="h-9"
                  autoFocus
                />
              </div>
              <div>
                <label className="text-xs font-semibold text-muted-foreground uppercase mb-1 block">Caixas enviadas (cx)</label>
                <Input
                  type="number" min="1"
                  placeholder="0"
                  value={novaOfertaCxs}
                  onChange={e => setNovaOfertaCxs(e.target.value)}
                  onKeyDown={e => e.key === 'Enter' && adicionarOfertaExtra()}
                  className="h-9 text-right font-mono"
                />
              </div>
            </div>

            {/* Lista das já adicionadas */}
            {ofertasExtras.length > 0 && (
              <div className="border rounded-lg overflow-hidden">
                <div className="bg-muted/40 px-3 py-1.5 text-xs font-semibold text-muted-foreground uppercase">Já adicionadas</div>
                <div className="divide-y">
                  {ofertasExtras.map((o, idx) => (
                    <div key={idx} className="flex items-center justify-between px-3 py-2">
                      <span className="text-sm">{o.variedade}</span>
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-bold text-amber-700">{o.caixas} cx</span>
                        <button onClick={() => removerOfertaExtra(idx)} className="text-muted-foreground hover:text-destructive transition-colors">
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="flex gap-2 justify-end pt-1">
              <Button variant="outline" onClick={() => setModalOfertaOpen(false)} className="gap-1.5">
                <X className="w-4 h-4" /> Fechar
              </Button>
              <Button onClick={adicionarOfertaExtra} className="gap-1.5">
                <Plus className="w-4 h-4" /> Adicionar
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
      </>}

    </div>
  );
}
