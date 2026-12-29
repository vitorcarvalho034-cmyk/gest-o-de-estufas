import { useState, useEffect, useRef } from "react";
import { previsaoColheitaAPI, plantiosAPI, canteirosAPI, pautaSemanaAPI, obterStatusLeitura } from "@/api/supabaseClient";
import { VARIEDADES } from "@/lib/variedades";
import { agruparPorCor, PALETA_CORES, getCorVariedade, normalizarVariedade } from "@/lib/coresVariedades";
import { CalendarClock, Plus, ChevronLeft, ChevronRight, Trash2, Zap, Clock, Leaf } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "sonner";
import moment from "moment";
import { enqueue } from "@/lib/offlineQueue";
import { inicioSemanaISO, navegarSemanaISO, dataCivilValida } from "@/lib/calendarioISO";

function getCurrentWeek() {
  return moment().isoWeek();
}
function getCurrentYear() {
  return moment().isoWeekYear();
}
function getWeekDates(week, year) {
  const start = inicioSemanaISO(week, year);
  const end = start.clone().add(5, "days"); // segunda a sábado, sem alterar o intervalo comercial
  return { start: start.format("DD/MM"), end: end.format("DD/MM") };
}
function canonizarVariedade(nome) {
  return typeof nome === "string" ? normalizarVariedade(nome).trim().replace(/\s+/g, " ").toUpperCase() : "";
}
function quantidadePrevisao(item) {
  const quantidade = Number(item.hastes_previstas ?? item.pressas_previstas ?? 0);
  return Number.isFinite(quantidade) ? quantidade : 0;
}
const ANAST_60 = ["fuego", "magnum", "fiebre"];
function isAnastasia(nome) {
  return canonizarVariedade(nome).toLowerCase().includes("anastasia");
}
function isAnast60(nome) {
  const lower = canonizarVariedade(nome).toLowerCase();
  return isAnastasia(nome) && ANAST_60.some(v => lower.includes(v));
}
function isAnast80(nome) { return isAnastasia(nome) && !isAnast60(nome); }
function agruparEstimativas(plantios, semana, ano) {
  const grouped = new Map();
  for (const p of plantios) {
    if (!dataCivilValida(p.data_plantio)) continue;
    const harvestDate = moment(p.data_plantio, "YYYY-MM-DD", true).add(65, "days");
    if (harvestDate.isoWeek() !== semana || harvestDate.isoWeekYear() !== ano) continue;
    const variedade = canonizarVariedade(p.variedade);
    const quantidade = Number(p.quantidade);
    if (!variedade || !Number.isFinite(quantidade) || quantidade <= 0) continue;
    // Preserva a estimativa comercial original: ~0,5 hastes por muda, arredondada por plantio.
    const hastes = (grouped.get(variedade)?.hastes || 0) + Math.round(quantidade * 0.5);
    if (Number.isSafeInteger(hastes) && hastes > 0) grouped.set(variedade, { variedade, hastes });
  }
  return [...grouped.values()];
}
function leituraVazia() { return { dados: [], disponivel: false, loading: true, erro: "", origem: null }; }
function mercadoKey(s, a) { return `mercado_cestos_${a}_${s}`; }
function lerMercadoLocal(s, a) {
  try {
    const valor = localStorage.getItem(mercadoKey(s, a));
    if (valor === null || !Number.isFinite(Number(valor)) || Number(valor) < 0) return null;
    const status = JSON.parse(localStorage.getItem(`${mercadoKey(s, a)}_status`) || "null");
    // Valores legados sem confirmação registrada continuam locais, não são confirmação compartilhada.
    return { valor, pendente: status?.pendente !== false };
  } catch (_) { return null; }
}
function salvarMercadoLocal(s, a, valor, pendente) {
  try {
    localStorage.setItem(mercadoKey(s, a), String(valor));
    localStorage.setItem(`${mercadoKey(s, a)}_status`, JSON.stringify({ pendente }));
    return true;
  } catch (_) { return false; }
}

export default function PrevisaoColheita() {
  const [basesPrevisoes, setBasesPrevisoes] = useState({});
  const [mercados, setMercados] = useState({});
  const [dialogOpen, setDialogOpen] = useState(false);
  const [viewMode, setViewMode] = useState("total");
  const [variedadesPlantadas, setVariedadesPlantadas] = useState(VARIEDADES);
  const [buscaVariedade, setBuscaVariedade] = useState("");
  const [filtroCor, setFiltroCor] = useState("todas");
  const [canteirosProximos, setCanteirosProximos] = useState([]);
  const [statusAuxiliar, setStatusAuxiliar] = useState({});
  const [semana, setSemana] = useState(getCurrentWeek());
  const [ano, setAno] = useState(getCurrentYear());
  const [ocupado, setOcupado] = useState(false);
  const [salvandoMercado, setSalvandoMercado] = useState(false);
  const [falhasOperacao, setFalhasOperacao] = useState({});
  const selecaoRef = useRef("");
  const tokensRef = useRef({ previsoes: 0, mercado: 0, variedades: 0, canteiros: 0 });
  const mutacaoRef = useRef(false);
  const mercadoMutacaoRef = useRef(false);
  const falhasRef = useRef({});
  const chaveSemana = `${ano}_${semana}`;
  selecaoRef.current = chaveSemana;
  const leitura = basesPrevisoes[chaveSemana] || leituraVazia();
  const previsoes = leitura.dados;
  const loading = leitura.loading;
  const mercado = mercados[chaveSemana] || { valor: "", confirmado: false, pendente: false, loading: true, erro: "" };
  const cestosMercadoInput = mercado.valor;
  const mercadoConfirmado = mercado.confirmado;
  const falhaOperacao = falhasOperacao[chaveSemana];
  const [form, setForm] = useState(() => ({
    variedade: "", hastes_previstas: "",
    estufa: (() => {
      try {
        const valor = Number(localStorage.getItem("previsao_estufa_fixa"));
        return [1, 2, 3, 4].includes(valor) ? valor : null;
      } catch (_) { return null; }
    })(),
    vao: null,
  }));

  function iniciarLeitura(tipo, s = semana, a = ano) {
    return { tipo, numero: ++tokensRef.current[tipo], chave: `${a}_${s}` };
  }
  function leituraAtual(token) {
    return selecaoRef.current === token.chave && tokensRef.current[token.tipo] === token.numero;
  }
  function alterarBase(chave, patch) {
    setBasesPrevisoes(bases => ({ ...bases, [chave]: { ...(bases[chave] || leituraVazia()), ...patch } }));
  }
  function alterarMercado(chave, patch) {
    setMercados(bases => ({ ...bases, [chave]: { valor: "", confirmado: false, pendente: false, loading: false, erro: "", ...(bases[chave] || {}), ...patch } }));
  }
  async function loadPrevisoes(s = semana, a = ano) {
    if (selecaoRef.current !== `${a}_${s}`) return null;
    const token = iniciarLeitura("previsoes", s, a);
    alterarBase(token.chave, { loading: true, erro: "" });
    try {
      const data = await previsaoColheitaAPI.list();
      const status = obterStatusLeitura("cache_previsao_500");
      if (!Array.isArray(data) || status?.origem === "indisponivel" || status?.origem === "erro") {
        throw new Error("Base de previsões indisponível");
      }
      if (!leituraAtual(token)) return null;
      const filtered = data.filter(p => Number(p.semana) === s && Number(p.ano) === a);
      const origem = status?.origem || "servidor";
      alterarBase(token.chave, { dados: filtered, disponivel: true, origem, erro: "" });
      return { dados: filtered, origem };
    } catch (e) {
      if (leituraAtual(token)) alterarBase(token.chave, { erro: "Não foi possível atualizar as previsões. A última base válida, se disponível, foi mantida." });
      console.warn("loadPrevisoes error:", e);
      return null;
    } finally {
      if (leituraAtual(token)) alterarBase(token.chave, { loading: false });
    }
  }

  async function loadMercado(s = semana, a = ano) {
    if (selecaoRef.current !== `${a}_${s}`) return;
    const token = iniciarLeitura("mercado", s, a);
    alterarMercado(token.chave, { loading: true, erro: "" });
    const local = mercados[token.chave]?.pendente
      ? { valor: mercados[token.chave].valor, pendente: true }
      : lerMercadoLocal(s, a);
    try {
      if (!navigator.onLine) throw new Error("offline");
      const pauta = await pautaSemanaAPI.getBySemana(s, a);
      if (!leituraAtual(token)) return;
      if (local?.pendente) {
        alterarMercado(token.chave, { valor: local.valor, confirmado: false, pendente: true, erro: "Valor local pendente de confirmação no servidor. Tente confirmar novamente." });
      } else if (pauta?.cestos_mercado != null) {
        alterarMercado(token.chave, { valor: String(pauta.cestos_mercado), confirmado: true, pendente: false });
      } else {
        alterarMercado(token.chave, { valor: local?.valor ?? "", confirmado: false, pendente: Boolean(local), erro: local ? "Valor local ainda não confirmado no servidor." : "" });
      }
    } catch (e) {
      if (leituraAtual(token)) {
        alterarMercado(token.chave, { ...(local ? { valor: local.valor, pendente: true } : {}), confirmado: false, erro: "Mercado indisponível no servidor. O valor local foi preservado; tente novamente." });
      }
      console.warn("loadMercado error:", e);
    } finally {
      if (leituraAtual(token)) alterarMercado(token.chave, { loading: false });
    }
  }

  async function loadVariedadesDisponiveis() {
    const token = iniciarLeitura("variedades");
    try {
      const [plantios, canteiros] = await Promise.all([plantiosAPI.listAll(), canteirosAPI.list()]);
      const statusPlantios = obterStatusLeitura("cache_plantios_completo_todos");
      const statusCanteiros = obterStatusLeitura("cache_canteiros");
      if (!Array.isArray(plantios) || !Array.isArray(canteiros)) throw new Error("Resposta inválida");
      if ([statusPlantios, statusCanteiros].some(status => ["indisponivel", "erro"].includes(status?.origem))) throw new Error("Base indisponível");
      const nomes = [...plantios, ...canteiros].map(item => item.variedade || item.variedade_nome || item.nome_variedade);
      const unicos = new Set([...VARIEDADES, ...nomes].map(canonizarVariedade).filter(Boolean));
      if (!leituraAtual(token)) return;
      setVariedadesPlantadas([...unicos].sort((a, b) => a.localeCompare(b, "pt-BR")));
      setStatusAuxiliar(prev => ({ ...prev, variedades: [statusPlantios, statusCanteiros].some(status => status?.origem === "cache") ? "Variedades exibidas a partir do cache; podem estar desatualizadas." : "" }));
    } catch (e) {
      if (leituraAtual(token)) setStatusAuxiliar(prev => ({ ...prev, variedades: "Não foi possível atualizar as variedades; sugestões anteriores foram mantidas." }));
      console.warn("loadVariedadesDisponiveis error:", e);
    }
  }
  async function loadCanteirosProximos() {
    const token = iniciarLeitura("canteiros");
    try {
      const plantios = await plantiosAPI.listAll();
      const hoje = moment().startOf("day");
      const canteiroMap = new Map();
      for (const p of plantios) {
        if (!dataCivilValida(p.data_plantio)) continue;
        const dataColheita = moment(p.data_plantio, "YYYY-MM-DD", true).add(12, "weeks");
        const diasAte = dataColheita.diff(hoje, "days");
        if (diasAte < -7 || diasAte > 90) continue;
        const key = `E${p.estufa}-${p.lado}-V${p.vao || p.canteiro}-C${p.canteiro}`;
        if (!canteiroMap.has(key) || canteiroMap.get(key).diasAte > diasAte) {
          canteiroMap.set(key, { key, estufa: p.estufa, lado: p.lado, vao: p.vao || p.canteiro,
            canteiro: p.canteiro, variedade: p.variedade, data_plantio: p.data_plantio,
            dataColheita: dataColheita.format("DD/MM/YYYY"), semColheita: dataColheita.isoWeek(),
            anoColheita: dataColheita.isoWeekYear(), diasAte, atrasado: diasAte < 0 });
        }
      }
      if (!leituraAtual(token)) return;
      setCanteirosProximos([...canteiroMap.values()].sort((a, b) => a.diasAte - b.diasAte));
      setStatusAuxiliar(prev => ({ ...prev, canteiros: obterStatusLeitura("cache_plantios_completo_todos")?.origem === "cache" ? "Canteiros calculados com plantios em cache; podem estar desatualizados." : "" }));
    } catch (e) {
      if (leituraAtual(token)) setStatusAuxiliar(prev => ({ ...prev, canteiros: "Não foi possível atualizar os canteiros próximos; a última lista válida foi mantida." }));
      console.warn("loadCanteirosProximos error:", e);
    }
  }
  function tentarNovamente() {
    loadPrevisoes(); loadMercado(); loadCanteirosProximos(); loadVariedadesDisponiveis();
  }
  useEffect(() => {
    tentarNovamente();
    return () => { for (const tipo of Object.keys(tokensRef.current)) tokensRef.current[tipo]++; };
    // Cada leitura possui token próprio e verifica a semana/ano antes de publicar seu resultado.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [semana, ano]);

  function updateForm(field, value) {
    if (mutacaoRef.current) return;
    setForm(anterior => ({ ...anterior, [field]: value }));
    if (field === "estufa" && value) {
      try { localStorage.setItem("previsao_estufa_fixa", String(value)); } catch (_) {}
    }
  }
  function navigateWeek(dir) {
    if (mutacaoRef.current || mercadoMutacaoRef.current) return;
    const proxima = navegarSemanaISO(semana, ano, dir);
    selecaoRef.current = `${proxima.ano}_${proxima.semana}`;
    setSemana(proxima.semana); setAno(proxima.ano);
  }
  function iniciarOperacao() {
    if (mutacaoRef.current || falhasRef.current[chaveSemana]) return false;
    mutacaoRef.current = true; setOcupado(true); return true;
  }
  function registrarFalhaOperacao(chave, mensagem) {
    falhasRef.current[chave] = mensagem;
    setFalhasOperacao(prev => ({ ...prev, [chave]: mensagem }));
    toast.error(mensagem);
  }
  function liberarOperacaoConferida() {
    if (loading || leitura.erro || leitura.origem !== "servidor") return;
    falhasRef.current[chaveSemana] = null;
    setFalhasOperacao(prev => ({ ...prev, [chaveSemana]: null }));
  }
  async function handleSubmit() {
    const variedadeCanonica = canonizarVariedade(form.variedade);
    const quantidadeNova = Number(form.hastes_previstas);
    if (!variedadeCanonica || !Number.isSafeInteger(quantidadeNova) || quantidadeNova <= 0) {
      toast.error("Informe uma variedade válida e uma quantidade inteira, finita e maior que zero."); return;
    }
    if (!iniciarOperacao()) return;
    const s = semana, a = ano, chave = chaveSemana;
    let enviada = false;
    try {
      const data = { semana: s, ano: a, variedade: variedadeCanonica, pressas_previstas: quantidadeNova,
        estufa: form.estufa || undefined, vao: form.vao || undefined };
      if (!navigator.onLine) {
        enqueue("PrevisaoColheita", data);
        window.dispatchEvent(new Event("offline-queue-updated"));
        toast.success("Previsão salva na fila offline. O total da tela não inclui pendentes até a sincronização.");
      } else {
        const base = await loadPrevisoes(s, a);
        if (!base || base.origem !== "servidor") { toast.error("Atualize as previsões com conexão antes de enviar. Formulário preservado."); return; }
        if (selecaoRef.current !== chave) return;
        const estufaSelecionada = form.estufa == null ? null : String(form.estufa);
        const existente = base.dados.find(p => canonizarVariedade(p.variedade) === variedadeCanonica && (p.estufa == null ? null : String(p.estufa)) === estufaSelecionada);
        enviada = true;
        if (existente?.id) {
          const total = quantidadePrevisao(existente) + quantidadeNova;
          if (!Number.isSafeInteger(total) || total <= 0) { enviada = false; toast.error("Quantidade total inválida; revise a previsão existente."); return; }
          const campo = existente.hastes_previstas != null ? "hastes_previstas" : "pressas_previstas";
          await previsaoColheitaAPI.update(existente.id, { variedade: variedadeCanonica, [campo]: total });
          toast.success(`Previsão somada — total: ${total.toLocaleString("pt-BR")} hastes`);
        } else {
          await previsaoColheitaAPI.create(data);
          toast.success("Previsão adicionada — continue lançando!");
        }
      }
      if (selecaoRef.current === chave) setForm(anterior => ({ ...anterior, variedade: "", hastes_previstas: "", vao: null }));
      await loadPrevisoes(s, a);
    } catch (e) {
      if (enviada) registrarFalhaOperacao(chave, "Envio não confirmado: o resultado pode ser desconhecido. Formulário preservado. Atualize e confira os registros antes de reenviar; nada foi enfileirado automaticamente.");
      else toast.error("Não foi possível salvar a previsão. Formulário preservado.");
      console.warn("handleSubmit error:", e);
    } finally { mutacaoRef.current = false; setOcupado(false); }
  }
  function handleConcluir() {
    setDialogOpen(false);
    // Não descarta um lançamento cujo envio falhou ou tem resultado desconhecido.
  }
  async function handleDelete(ids) {
    const lista = (Array.isArray(ids) ? ids : [ids]).filter(Boolean);
    if (!lista.length || !iniciarOperacao()) return;
    const s = semana, a = ano, chave = chaveSemana;
    let enviada = false;
    try {
      if (!navigator.onLine) { toast.error("Exclusão indisponível offline; nenhum registro foi removido."); return; }
      for (const id of lista) { enviada = true; await previsaoColheitaAPI.delete(id); }
      toast.success("Previsão removida");
    } catch (e) {
      if (enviada) registrarFalhaOperacao(chave, "Exclusão não confirmada, possivelmente parcial. Atualize e confira os registros antes de tentar novamente.");
      console.warn("handleDelete error:", e);
    } finally {
      await loadPrevisoes(s, a);
      mutacaoRef.current = false; setOcupado(false);
    }
  }
  async function autoPopulate() {
    if (!iniciarOperacao()) return;
    const s = semana, a = ano, chave = chaveSemana;
    let enviada = false;
    try {
      if (!navigator.onLine) { toast.error("Auto-preenchimento requer conexão para conferir as previsões existentes."); return; }
      const [plantios, base] = await Promise.all([plantiosAPI.listAll(), loadPrevisoes(s, a)]);
      if (!base || base.origem !== "servidor") { toast.error("Não foi possível conferir previsões existentes; nada foi gerado."); return; }
      if (selecaoRef.current !== chave) return;
      const items = agruparEstimativas(plantios, s, a);
      if (!items.length) { toast.error("Nenhum plantio previsto para colheita nesta semana (65 dias após plantio)"); return; }
      // Auto-preenchimento não possui estufa: conserva qualquer entrada manual da mesma variedade/semana.
      const existentes = new Set(base.dados.map(p => canonizarVariedade(p.variedade)));
      const novos = items.filter(item => !existentes.has(item.variedade));
      for (const item of novos) {
        enviada = true;
        await previsaoColheitaAPI.create({ semana: s, ano: a, variedade: item.variedade, pressas_previstas: item.hastes });
      }
      toast.success(novos.length ? `${novos.length} previsão(ões) gerada(s); variedades já presentes foram preservadas.` : "Todas as variedades previstas já estão presentes. Nada foi gerado novamente.");
    } catch (e) {
      if (enviada) registrarFalhaOperacao(chave, "Auto-preenchimento não confirmado, possivelmente parcial. Atualize e confira os registros antes de repetir.");
      else toast.error("Não foi possível carregar os plantios; nenhuma previsão foi gerada.");
      console.warn("autoPopulate error:", e);
    } finally {
      await loadPrevisoes(s, a);
      mutacaoRef.current = false; setOcupado(false);
    }
  }
  function editarMercado(valor = mercado.valor) {
    if (mercadoMutacaoRef.current) return;
    tokensRef.current.mercado++;
    salvarMercadoLocal(semana, ano, valor, true);
    alterarMercado(chaveSemana, { valor, confirmado: false, pendente: true, loading: false });
  }
  async function confirmarMercado() {
    if (mercadoMutacaoRef.current) return;
    const valor = Number(cestosMercadoInput);
    if (!Number.isFinite(valor) || valor < 0 || cestosMercadoInput.trim() === "") {
      toast.error("Informe uma quantidade finita de cestos, igual ou maior que zero."); return;
    }
    mercadoMutacaoRef.current = true; setSalvandoMercado(true);
    const s = semana, a = ano;
    const token = iniciarLeitura("mercado", s, a);
    const salvoLocal = salvarMercadoLocal(s, a, cestosMercadoInput, true);
    alterarMercado(token.chave, { confirmado: false, pendente: true, loading: false, erro: "" });
    try {
      if (!navigator.onLine) throw new Error("offline");
      await pautaSemanaAPI.upsert(s, a, { cestos_mercado: valor });
      salvarMercadoLocal(s, a, cestosMercadoInput, false);
      if (leituraAtual(token)) alterarMercado(token.chave, { confirmado: true, pendente: false, erro: "" });
      toast.success("Mercado confirmado no servidor.");
    } catch (e) {
      const mensagem = salvoLocal ? "Mercado salvo apenas localmente, pendente de confirmação no servidor. Tente confirmar novamente." : "Mercado não confirmado. O valor permanece no formulário, mas não foi possível salvar localmente. Tente novamente.";
      if (leituraAtual(token)) alterarMercado(token.chave, { confirmado: false, pendente: true, erro: mensagem });
      toast.error(mensagem);
      console.warn("confirmarMercado error:", e);
    } finally { mercadoMutacaoRef.current = false; setSalvandoMercado(false); }
  }

  const totalHastes = previsoes.reduce((sum, p) => sum + quantidadePrevisao(p), 0);
  const weekDates = getWeekDates(semana, ano);
  const hastesAnast = previsoes.filter(p => isAnastasia(p.variedade)).reduce((s, p) => s + quantidadePrevisao(p), 0);
  const hastesAnast80 = previsoes.filter(p => isAnast80(p.variedade)).reduce((s, p) => s + quantidadePrevisao(p), 0);
  const hastesAnast60 = previsoes.filter(p => isAnast60(p.variedade)).reduce((s, p) => s + quantidadePrevisao(p), 0);
  const cestosAnast80 = hastesAnast80 > 0 ? Math.floor(hastesAnast80 / 80) : 0;
  const cestosAnast60 = hastesAnast60 > 0 ? Math.floor(hastesAnast60 / 60) : 0;

  // Mercado: usuário define quantos cestos. Hastes usadas = cestos * 60
  const cestosMercadoNum = parseFloat(cestosMercadoInput) || 0;
  const hastesMercado = Math.round(cestosMercadoNum * 60);

  // Divisão 50/50: metade do total vai para Oferta, metade para Barracão
  // Anastasia entra obrigatoriamente no bloco de Oferta
  // Se Anastasia > 50%, o excedente também fica em Oferta (Barracão = 0)
  const metade = Math.round(totalHastes * 0.5);
  const hastesOfertas = Math.max(hastesAnast, metade); // Anastasia + complemento até 50%
  const hastesBarracao = Math.max(0, totalHastes - hastesOfertas - hastesMercado);
  const hastesOfertaComplemento = hastesOfertas - hastesAnast; // outras flores que completam os 50% de Oferta
  const cestosOfertas = hastesOfertas > 0 ? Math.floor(hastesOfertas / 60) : 0;
  const cestosBarracao = hastesBarracao > 0 ? Math.floor(hastesBarracao / 50) : 0;

  return (
    <div className="p-6 lg:p-10 max-w-7xl mx-auto space-y-8">
      <div className="flex items-center justify-between">
        <div>
          <div className="flex items-center gap-3 mb-2">
            <CalendarClock className="w-8 h-8 text-primary" />
            <h1 className="text-3xl font-bold tracking-tight">Previsão de Colheita</h1>
          </div>
          <p className="text-muted-foreground">Planejamento semanal de colheita por variedade</p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" onClick={autoPopulate} disabled={ocupado || Boolean(falhaOperacao)} className="gap-2">
            <Zap className="w-4 h-4" /> Auto-preencher
          </Button>
          <Button onClick={() => setDialogOpen(true)} className="gap-2">
            <Plus className="w-4 h-4" /> Nova Previsão
          </Button>
        </div>
      </div>

      {/* Week navigator */}
      <Card>
        <CardContent className="p-4">
          <div className="flex items-center justify-between">
            <Button variant="ghost" size="icon" disabled={ocupado || salvandoMercado} onClick={() => navigateWeek(-1)}>
              <ChevronLeft className="w-5 h-5" />
            </Button>
            <div className="text-center">
              <p className="text-2xl font-bold">Semana {semana}</p>
              <p className="text-sm text-muted-foreground">{weekDates.start} — {weekDates.end} / {ano}</p>
            </div>
            <Button variant="ghost" size="icon" disabled={ocupado || salvandoMercado} onClick={() => navigateWeek(1)}>
              <ChevronRight className="w-5 h-5" />
            </Button>
          </div>
        </CardContent>
      </Card>

      {(leitura.erro || leitura.origem === "cache" || mercado.erro || Object.values(statusAuxiliar).some(Boolean)) && (
        <div role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm space-y-2">
          {leitura.erro && <p>{leitura.erro}</p>}
          {leitura.origem === "cache" && <p>Previsões exibidas em cache; podem estar desatualizadas. Não são uma atualização confirmada do servidor.</p>}
          {mercado.erro && <p>{mercado.erro}</p>}
          {Object.values(statusAuxiliar).filter(Boolean).map(aviso => <p key={aviso}>{aviso}</p>)}
          <Button variant="outline" onClick={tentarNovamente} disabled={ocupado || salvandoMercado}>Tentar atualizar novamente</Button>
        </div>
      )}
      {falhaOperacao && (
        <div role="alert" className="rounded-lg border border-red-300 p-4 text-sm space-y-2">
          <p>{falhaOperacao}</p>
          <Button variant="outline" onClick={() => loadPrevisoes()}>Atualizar registros para conferência</Button>
          <Button variant="outline" disabled={loading || leitura.origem !== "servidor" || Boolean(leitura.erro)} onClick={liberarOperacaoConferida}>Já conferi os registros; liberar nova operação</Button>
        </div>
      )}

      {/* View toggle */}
      <div className="flex gap-2">
        {[{value: "total", label: "Total"}, {value: "por_estufa", label: "Por Estufa"}].map((v) => (
          <button
            key={v.value}
            onClick={() => setViewMode(v.value)}
            className={`px-4 py-1.5 rounded-full text-sm font-medium transition-all border ${
              viewMode === v.value
                ? "bg-primary text-primary-foreground border-primary shadow-sm"
                : "bg-background border-border text-muted-foreground hover:border-primary/50 hover:text-primary"
            }`}
          >
            {v.label}
          </button>
        ))}
      </div>

      {/* Filtro de Cor */}
      {previsoes.length > 0 && (
        <div className="flex flex-wrap gap-2 items-center">
          <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mr-1">Filtrar por cor:</span>
          <button
            onClick={() => setFiltroCor("todas")}
            className={`px-3 py-1 rounded-full text-xs font-medium border transition-all ${
              filtroCor === "todas"
                ? "bg-primary text-primary-foreground border-primary"
                : "bg-background border-border text-muted-foreground hover:border-primary/50"
            }`}
          >
            Todas
          </button>
          {Object.keys(PALETA_CORES).filter(c => c !== "Indefinida").map((cor) => {
            const paleta = PALETA_CORES[cor];
            const ativo = filtroCor === cor;
            return (
              <button
                key={cor}
                onClick={() => setFiltroCor(ativo ? "todas" : cor)}
                className="px-3 py-1 rounded-full text-xs font-semibold border transition-all"
                style={ativo
                  ? { backgroundColor: paleta.bg, color: "#fff", borderColor: paleta.bg }
                  : { backgroundColor: paleta.light, color: paleta.bg, borderColor: paleta.bg }
                }
              >
                {cor}
              </button>
            );
          })}
        </div>
      )}

      {/* Total + Distribuição */}
      <div className="space-y-3">
        <div className="bg-primary/5 rounded-xl p-4 flex items-center justify-between border border-primary/10">
          <span className="text-sm font-medium text-muted-foreground">Total Previsto</span>
          <span className="text-2xl font-bold text-primary">{leitura.disponivel ? `${totalHastes.toLocaleString("pt-BR")} hastes` : loading ? "Carregando..." : "Indisponível"}</span>
        </div>

        {leitura.disponivel && (
          <div className="rounded-xl border border-border overflow-hidden">
            <div className="bg-muted/40 px-4 py-2 border-b border-border">
              <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">Distribuição</p>
            </div>
            <div className="divide-y divide-border">
              {/* Mercado — input com confirmação */}
              <div className="px-4 py-3">
                <div className="flex items-center justify-between gap-4">
                  <div className="flex-1">
                    <p className="font-semibold text-sm">🏪 Mercado</p>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      {hastesMercado > 0 ? `${hastesMercado.toLocaleString("pt-BR")} hastes usadas` : "Informe quantos cestos serão destinados ao mercado"}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Input
                      type="number"
                      min={0}
                      step={0.5}
                      placeholder="0"
                      value={cestosMercadoInput}
                      onChange={(e) => editarMercado(e.target.value)}
                      disabled={mercadoConfirmado || salvandoMercado || mercado.loading}
                      className="w-24 text-right font-bold text-primary"
                    />
                    <span className="text-sm text-muted-foreground whitespace-nowrap">cestos</span>
                    {!mercadoConfirmado ? (
                      <button
                        onClick={confirmarMercado}
                        disabled={salvandoMercado || mercado.loading}
                        className="px-3 py-1.5 rounded-lg bg-primary text-primary-foreground text-xs font-semibold hover:bg-primary/90 transition-colors"
                      >
                        {salvandoMercado ? "Salvando..." : mercado.pendente ? "Tentar confirmar" : "Confirmar"}
                      </button>
                    ) : (
                      <button
                        onClick={() => editarMercado()}
                        className="px-3 py-1.5 rounded-lg border border-border text-xs text-muted-foreground hover:border-primary/50 hover:text-primary transition-colors"
                      >
                        Editar
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* Ofertas */}
              <div className="px-4 py-3">
                <div className="flex items-start justify-between">
                  <div>
                    <p className="font-semibold text-sm">🌸 Ofertas</p>
                    <p className="text-xs text-muted-foreground mt-0.5">{hastesOfertas.toLocaleString("pt-BR")} hastes (50% do total — Anastasia + complemento) ÷ 60</p>
                    {hastesOfertaComplemento > 0 && (
                      <p className="text-xs text-muted-foreground">→ Anastasia: {hastesAnast.toLocaleString('pt-BR')} + outras flores: {hastesOfertaComplemento.toLocaleString('pt-BR')}</p>
                    )}
                    {hastesAnast > 0 && (
                      <div className="mt-1 space-y-0.5">
                        {cestosAnast80 > 0 && (
                          <p className="text-xs text-muted-foreground">→ Anast. 80h/cesto: {hastesAnast80.toLocaleString('pt-BR')} hastes = <span className="font-semibold text-foreground">{cestosAnast80} cestos</span></p>
                        )}
                        {cestosAnast60 > 0 && (
                          <p className="text-xs text-muted-foreground">→ Anast. 60h/cesto: {hastesAnast60.toLocaleString('pt-BR')} hastes = <span className="font-semibold text-foreground">{cestosAnast60} cestos</span></p>
                        )}
                      </div>
                    )}
                  </div>
                  <div className="text-right">
                    <p className="text-xl font-bold text-primary">{cestosOfertas.toLocaleString("pt-BR")} cestos</p>
                  </div>
                </div>
              </div>

              {/* Barracão */}
              <div className="px-4 py-3">
                <div className="flex items-start justify-between">
                  <div>
                    <p className="font-semibold text-sm">🏠 Barracão</p>
                    <p className="text-xs text-muted-foreground mt-0.5">{hastesBarracao.toLocaleString("pt-BR")} hastes (50% do total, exceto Anastasia e Mercado) ÷ 50</p>
                  </div>
                  <div className="text-right">
                    <p className="text-xl font-bold text-primary">{cestosBarracao.toLocaleString("pt-BR")} cestos</p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Gráfico de Cores — Previsão */}
      {previsoes.length > 0 && (() => {
        const agrupado = {};
        previsoes.forEach((p) => {
          const variedadeCanonica = normalizarVariedade(p.variedade || "");
          const key = variedadeCanonica.toLowerCase().replace(/\s+/g, " ").trim();
          if (!agrupado[key]) agrupado[key] = { variedade: variedadeCanonica.toUpperCase(), total: 0 };
          agrupado[key].total += quantidadePrevisao(p);
        });
        const itensCores = agruparPorCor(Object.values(agrupado).map(l => ({ variedade: l.variedade, quantidade: l.total })));
        const totalCores = itensCores.reduce((s, c) => s + c.total, 0);
        return (
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-base flex items-center gap-2">
                <span>🎨</span> Previsão por Cor
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="space-y-2">
                {itensCores.map(({ cor, total }) => {
                  const paleta = PALETA_CORES[cor] || PALETA_CORES["Indefinida"];
                  const pct = totalCores > 0 ? Math.round((total / totalCores) * 100) : 0;
                  return (
                    <div key={cor} className="flex items-center gap-3">
                      <div className="w-24 text-right">
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold" style={{ backgroundColor: paleta.light, color: paleta.bg, border: `1.5px solid ${paleta.bg}` }}>
                          <span className="w-2 h-2 rounded-full inline-block" style={{ backgroundColor: paleta.bg }} />
                          {cor}
                        </span>
                      </div>
                      <div className="flex-1 h-5 rounded-full overflow-hidden bg-muted">
                        <div className="h-full rounded-full transition-all" style={{ width: `${pct}%`, backgroundColor: paleta.bg }} />
                      </div>
                      <div className="w-32 text-right text-xs font-semibold text-muted-foreground">
                        {total.toLocaleString("pt-BR")} hastes <span className="text-muted-foreground/60">({pct}%)</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </CardContent>
          </Card>
        );
      })()}

      {/* Table */}
      {viewMode === "total" ? (
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Previsões da Semana {semana}</CardTitle>
        </CardHeader>
        <CardContent>
          {loading ? (
            <div className="flex items-center justify-center py-8">
              <div className="w-6 h-6 border-4 border-primary/20 border-t-primary rounded-full animate-spin" />
            </div>
          ) : !leitura.disponivel ? (
            <p role="status" className="text-sm text-muted-foreground text-center py-8">Previsões indisponíveis. Tente atualizar novamente.</p>
          ) : previsoes.length === 0 ? (
            <p className="text-sm text-muted-foreground text-center py-8">
              Nenhuma previsão para esta semana
            </p>
          ) : (() => {
            // Agrupar variedades com mesmo nome somando as hastes
            const agrupado = {};
            previsoes.forEach((p) => {
              const variedadeCanonica = normalizarVariedade(p.variedade || "");
              const key = variedadeCanonica.toLowerCase().replace(/\s+/g, " ").trim();
              if (!agrupado[key]) {
                agrupado[key] = { variedade: variedadeCanonica.toUpperCase(), total: 0, ids: [] };
              }
              agrupado[key].total += quantidadePrevisao(p);
              agrupado[key].ids.push(p.id);
            });
            const linhas = Object.values(agrupado)
              .filter((l) => filtroCor === "todas" || getCorVariedade(l.variedade) === filtroCor)
              .sort((a, b) => b.total - a.total);
            return (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Variedade</TableHead>
                      <TableHead className="text-right">Hastes Previstas</TableHead>
                      <TableHead className="w-12" />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {linhas.map((linha) => {
                      const cor = getCorVariedade(linha.variedade);
                      const paleta = PALETA_CORES[cor] || PALETA_CORES["Indefinida"];
                      return (
                        <TableRow key={linha.variedade}>
                          <TableCell className="font-medium">
                            <div className="flex items-center gap-2">
                              <span className="w-2.5 h-2.5 rounded-full flex-shrink-0" style={{ backgroundColor: paleta.bg }} />
                              {linha.variedade}
                            </div>
                          </TableCell>
                          <TableCell className="text-right font-semibold">{linha.total.toLocaleString("pt-BR")}</TableCell>
                          <TableCell>
                            <Button
                              variant="ghost"
                              size="icon"
                              title="Remover todas as entradas desta variedade"
                              disabled={ocupado || Boolean(falhaOperacao)}
                              onClick={() => handleDelete(linha.ids)}
                            >
                              <Trash2 className="w-4 h-4 text-muted-foreground" />
                            </Button>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
            );
          })()
          }
        </CardContent>
      </Card>
      ) : (
      <div className="space-y-4">
        {loading ? (
          <div className="flex items-center justify-center py-8">
            <div className="w-6 h-6 border-4 border-primary/20 border-t-primary rounded-full animate-spin" />
          </div>
        ) : !leitura.disponivel ? (
          <p role="status" className="text-sm text-muted-foreground text-center py-8">Previsões indisponíveis. Tente atualizar novamente.</p>
        ) : previsoes.length === 0 ? (
          <p className="text-sm text-muted-foreground text-center py-8">Nenhuma previsão para esta semana</p>
        ) : (
          [null, ...new Set([1, 2, 3, 4, ...previsoes.filter(p => p.estufa != null && p.estufa !== "").map(p => String(p.estufa))].map(String))].map((estufa) => {
            const itensMostrarAll = previsoes.filter(p => estufa === null ? p.estufa == null || p.estufa === "" : String(p.estufa) === estufa);
            const itensMostrar = itensMostrarAll.filter((p) => filtroCor === "todas" || getCorVariedade(p.variedade) === filtroCor);
            const totalEstufa = itensMostrar.reduce((s, p) => s + quantidadePrevisao(p), 0);
            if (itensMostrar.length === 0) return null;
            return (
              <Card key={estufa ?? "sem-estufa"}>
                <CardHeader className="pb-2">
                  <div className="flex items-center justify-between">
                    <CardTitle className="text-base">{estufa === null ? "Sem estufa" : `Estufa ${estufa}`}</CardTitle>
                    <span className="text-sm font-bold text-primary">{totalEstufa.toLocaleString("pt-BR")} hastes</span>
                  </div>
                </CardHeader>
                <CardContent>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Variedade</TableHead>
                        <TableHead>Vão</TableHead>
                        <TableHead className="text-right">Hastes</TableHead>
                        <TableHead className="w-12" />
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {itensMostrar.map((p) => (
                        <TableRow key={p.id}>
                          <TableCell className="font-medium">{normalizarVariedade(p.variedade).toUpperCase()}</TableCell>
                          <TableCell className="text-muted-foreground">{p.vao ? `Vão ${p.vao}` : "—"}</TableCell>
                          <TableCell className="text-right font-semibold">{quantidadePrevisao(p).toLocaleString("pt-BR")}</TableCell>
                          <TableCell>
                            <Button variant="ghost" size="icon" disabled={ocupado || Boolean(falhaOperacao)} onClick={() => handleDelete(p.id)}>
                              <Trash2 className="w-4 h-4 text-muted-foreground" />
                            </Button>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </CardContent>
              </Card>
            );
          })
        )}
      </div>
      )}

      {/* Canteiros Próximos da Colheita — agrupados por semana */}
      {canteirosProximos.length > 0 && (() => {
        // Agrupar por semana/ano
        const porSemana = {};
        canteirosProximos.forEach((c) => {
          const key = `${c.anoColheita}-${String(c.semColheita).padStart(2,'0')}`;
          if (!porSemana[key]) porSemana[key] = { semana: c.semColheita, ano: c.anoColheita, itens: [] };
          porSemana[key].itens.push(c);
        });
        const semanas = Object.values(porSemana).sort((a, b) => {
          if (a.ano !== b.ano) return a.ano - b.ano;
          return a.semana - b.semana;
        });
        return semanas.map((grupo) => (
          <Card key={`${grupo.ano}-${grupo.semana}`}>
            <CardHeader className="pb-2">
              <CardTitle className="text-base flex items-center gap-2">
                <Leaf className="w-4 h-4 text-primary" />
                Semana {grupo.semana} / {grupo.ano}
                <span className="ml-auto text-xs bg-primary/10 text-primary rounded-full px-2 py-0.5 font-semibold">
                  {grupo.itens.length} canteiro{grupo.itens.length > 1 ? "s" : ""}
                </span>
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {grupo.itens.map((c) => {
                  const cor = c.atrasado ? "border-red-300 bg-red-50" :
                    c.diasAte <= 7 ? "border-red-200 bg-red-50" :
                    c.diasAte <= 14 ? "border-amber-200 bg-amber-50" :
                    c.diasAte <= 30 ? "border-primary/20 bg-primary/5" :
                    "border-border bg-muted/20";
                  const textCor = c.atrasado ? "text-red-700" :
                    c.diasAte <= 7 ? "text-red-600" :
                    c.diasAte <= 14 ? "text-amber-600" : "text-primary";
                  return (
                    <div key={c.key} className={`rounded-xl border p-3 space-y-2 ${cor}`}>
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-muted-foreground">E{c.estufa} {c.lado} · V{c.vao}</span>
                        <span className={`text-xs font-bold ${textCor}`}>
                          {c.atrasado ? `${Math.abs(c.diasAte)}d atrasado` : c.diasAte === 0 ? "Hoje!" : `${c.diasAte}d`}
                        </span>
                      </div>
                      <p className="text-sm font-semibold truncate">{c.variedade}</p>
                      <div className="flex items-center gap-1 text-xs text-muted-foreground">
                        <Clock className="w-3 h-3" />
                        <span>{c.dataColheita}</span>
                      </div>
                      <div className="text-xs text-muted-foreground">
                        Plantado em {moment(c.data_plantio).format("DD/MM/YYYY")}
                      </div>
                    </div>
                  );
                })}
              </div>
            </CardContent>
          </Card>
        ));
      })()}

      <Dialog open={dialogOpen} onOpenChange={(v) => { if (!v) setDialogOpen(false); }}>
        <DialogContent className="sm:max-w-md" onInteractOutside={(e) => e.preventDefault()}>
          <DialogHeader>
            <DialogTitle>Nova Previsão — Semana {semana}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="space-y-1.5">
              <Label className="text-xs">Variedade *</Label>
              <Input
                placeholder="Ex: Anastasia Fuego"
                value={form.variedade}
                disabled={ocupado}
                onChange={(e) => updateForm("variedade", e.target.value.toUpperCase())}
              />
              {variedadesPlantadas.length > 0 && (
                <div className="space-y-1.5">
                  <Input
                    placeholder="Buscar variedade..."
                    value={buscaVariedade}
                    onChange={(e) => setBuscaVariedade(e.target.value.toUpperCase())}
                    className="h-7 text-xs"
                  />
                  <div className="flex flex-wrap gap-1.5 max-h-40 overflow-y-auto">
                    {variedadesPlantadas
                      .filter((v) => v.toLowerCase().includes(buscaVariedade.toLowerCase()))
                      .map((v) => (
                        <button
                          key={v}
                          type="button"
                          onClick={() => { updateForm("variedade", v); setBuscaVariedade(""); }}
                          className={`px-2.5 py-1 rounded-full text-xs border transition-all ${
                            form.variedade === v
                              ? "bg-primary text-primary-foreground border-primary"
                              : "bg-background border-border hover:border-primary/50 hover:text-primary"
                          }`}
                        >
                          {v}
                        </button>
                      ))}
                  </div>
                </div>
              )}
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Hastes Previstas *</Label>
              <Input
                type="number"
                placeholder="Quantidade de hastes"
                value={form.hastes_previstas}
                onChange={(e) => updateForm("hastes_previstas", e.target.value)}
                disabled={ocupado}
                step={1}
                min={1}
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs">Estufa</Label>
                <Select value={String(form.estufa || "")} onValueChange={(v) => updateForm("estufa", v ? parseInt(v) : null)}>
                  <SelectTrigger><SelectValue placeholder="—" /></SelectTrigger>
                  <SelectContent>
                    {[1, 2, 3, 4].map((n) => (
                      <SelectItem key={n} value={String(n)}>Estufa {n}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Vão</Label>
                <Select value={String(form.vao || "")} onValueChange={(v) => updateForm("vao", v ? parseInt(v) : null)}>
                  <SelectTrigger><SelectValue placeholder="—" /></SelectTrigger>
                  <SelectContent>
                    {Array.from({ length: 32 }, (_, i) => i + 1).map((n) => (
                      <SelectItem key={n} value={String(n)}>Vão {n}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
          </div>
          <DialogFooter className="flex gap-2 sm:justify-between">
            <Button variant="outline" disabled={ocupado} onClick={handleConcluir}>Concluir</Button>
            <Button disabled={ocupado || Boolean(falhaOperacao)} onClick={handleSubmit}>{ocupado ? "Salvando..." : "+ Adicionar"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
