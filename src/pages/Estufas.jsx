import { useState, useEffect, useMemo } from "react";
import { canteirosAPI, colheitasAPI, plantiosAPI, descartesAPI } from "@/api/supabaseClient";
import { Warehouse } from "lucide-react";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { ESTUFA_VAOS, TOTAL_VAOS } from "@/lib/estufasConfig";
import { getHastesColheita, numeroSeguro } from "@/lib/colheitaHastes";
import { normalizarVariedade } from "@/lib/coresVariedades";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Badge } from "@/components/ui/badge";
import CanteiroDialog from "../components/CanteiroDialog";
import ComparativoVaos from "../components/ComparativoVaos";
import { construirHistoricoCiclosEstufas } from "@/lib/ciclosEstufas";
import VaoResumoDialog, {
  calcularResumoEstufas, chaveVariedade, culturaFixa, dataCivil,
  formatarPercentual, ResumoMetricas, NotaMetricas,
} from "../components/VaoResumoDialog";

const LADO_COLORS = { A: "bg-primary/10 border-primary/30", B: "bg-accent/10 border-accent/30" };
const CANTEIRO_EMPTY = "bg-muted/40 border-border hover:bg-muted/70 text-muted-foreground";
const CANTEIRO_PARTIAL = "bg-primary/5 border-primary/20 hover:bg-primary/10";
const CANTEIRO_FULL = "bg-primary/20 border-primary/40 hover:bg-primary/30";
const CANTEIRO_STATICE = "bg-purple-100 border-purple-300 hover:bg-purple-200 text-purple-700";
const CANTEIRO_LIMONIUM = "bg-blue-100 border-blue-300 hover:bg-blue-200 text-blue-700";
const LIMITE_HISTORICO = 1000;
const SELECT_CLASS = "h-10 w-full rounded-md border border-input bg-background px-3 text-sm shadow-sm outline-none focus:ring-2 focus:ring-primary/30";

function nomeVariedade(item) {
  return String(normalizarVariedade(String(item?.nome || item?.variedade || "")) || "").trim();
}

function variedadesDaEstufa(canteiros, estufa) {
  const mapa = new Map();
  canteiros.filter((canteiro) => Number(canteiro.estufa) === estufa && Array.isArray(canteiro.variedades))
    .forEach((canteiro) => {
      canteiro.variedades.forEach((item) => {
        const nome = nomeVariedade(item);
        if (!nome) return;
        const chave = chaveVariedade(nome);
        if (!mapa.has(chave)) mapa.set(chave, { nome, locais: [] });
        const locais = mapa.get(chave).locais;
        const existente = locais.find((local) => local.id === canteiro.id && local.lado === canteiro.lado
          && Number(local.vao) === Number(canteiro.vao) && Number(local.canteiro) === Number(canteiro.numero));
        if (existente) existente.quantidade += numeroSeguro(item.quantidade);
        else locais.push({ id: canteiro.id, lado: canteiro.lado, vao: canteiro.vao, canteiro: canteiro.numero,
          quantidade: numeroSeguro(item.quantidade), fixo: culturaFixa(canteiro), registro: canteiro });
      });
    });
  return [...mapa.values()].sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
}

function periodoSelecionado(tipo, inicioPersonalizado, fimPersonalizado) {
  if (tipo === "all") return { inicio: "", fim: "", label: "Registros carregados" };
  if (tipo === "custom") {
    const inicio = dataCivil(inicioPersonalizado) || "";
    const fim = dataCivil(fimPersonalizado) || "";
    const invalido = (!inicio && !fim) || !!(inicio && fim && inicio > fim);
    const exibir = (data) => data.split("-").reverse().join("/");
    return { inicio, fim, invalido, label: invalido ? "Período inválido"
      : `${inicio ? exibir(inicio) : "Início disponível"} a ${fim ? exibir(fim) : "Fim disponível"}` };
  }
  const hoje = new Date();
  const fim = `${hoje.getFullYear()}-${String(hoje.getMonth() + 1).padStart(2, "0")}-${String(hoje.getDate()).padStart(2, "0")}`;
  const data = new Date(`${fim}T00:00:00Z`);
  if (tipo === "year") return { inicio: `${hoje.getFullYear()}-01-01`, fim, label: "Ano atual até hoje" };
  data.setUTCDate(data.getUTCDate() - (Number(tipo) - 1));
  return { inicio: data.toISOString().slice(0, 10), fim, label: `Últimos ${tipo} dias` };
}

function MiniCanteiro({ canteiro, onClick, numero, colheitas }) {
  const mudas = numeroSeguro(canteiro?.total_mudas);
  const pct = Math.min((mudas / 2000) * 100, 100);
  const variedades = canteiro?.variedades || [];
  const fixo = culturaFixa(canteiro || {});
  let colorClass;
  if (!canteiro || variedades.length === 0) colorClass = CANTEIRO_EMPTY;
  else if (fixo) colorClass = canteiro.lado === "A" ? CANTEIRO_STATICE : CANTEIRO_LIMONIUM;
  else colorClass = pct >= 80 ? CANTEIRO_FULL : CANTEIRO_PARTIAL;

  const totalHastes = (colheitas || []).reduce((soma, colheita) => soma + getHastesColheita(colheita), 0);
  const colheitaPct = !fixo && mudas > 0 ? Math.min((totalHastes / mudas) * 100, 100) : 0;
  const btn = (
    <button
      type="button"
      disabled={!canteiro}
      aria-label={canteiro ? `Abrir canteiro ${numero}, lado ${canteiro.lado}, vão ${canteiro.vao}` : `Canteiro ${numero} sem cadastro`}
      onClick={() => canteiro && onClick(canteiro)}
      className={`relative w-full h-7 sm:h-10 rounded border text-xs font-medium transition-all ${colorClass} overflow-hidden focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary`}
    >
      {!fixo && pct > 0 && <div className="absolute bottom-0 left-0 right-0 bg-primary/30 transition-all" style={{ height: `${pct}%` }} />}
      {!fixo && colheitaPct > 0 && <div className="absolute bottom-0 left-0 right-0 bg-amber-400/50 transition-all" style={{ height: `${colheitaPct}%` }} />}
      <div className="relative z-10 flex flex-col items-center justify-center h-full">
        <span className="text-[10px]">{numero}</span>
        {!fixo && colheitaPct > 0 && <span className="text-[8px] font-semibold text-amber-700">{colheitaPct.toFixed(0)}%</span>}
      </div>
    </button>
  );
  if (!canteiro || variedades.length === 0) return btn;
  return (
    <Tooltip>
      <TooltipTrigger asChild>{btn}</TooltipTrigger>
      <TooltipContent side="top" className="max-w-[220px]">
        <p className="font-semibold text-xs mb-1">Canteiro {numero} {fixo ? "— Flor de Corte Fixa" : `— ${mudas.toLocaleString("pt-BR")} mudas`}</p>
        {variedades.map((item, index) => (
          <p key={index} className="text-xs">{nomeVariedade(item)}{!fixo && <>: <span className="font-medium">{numeroSeguro(item.quantidade).toLocaleString("pt-BR")}</span></>}</p>
        ))}
        {totalHastes > 0 && (
          <div className="mt-1.5 pt-1.5 border-t border-border">
            <p className="text-xs text-amber-600 font-medium">Colhido: {totalHastes.toLocaleString("pt-BR")} hastes</p>
            {!fixo && <p className="text-[10px] text-muted-foreground mt-0.5">{colheitaPct.toFixed(0)}% de {mudas.toLocaleString("pt-BR")} mudas atuais</p>}
            <p className="text-[10px] text-muted-foreground mt-0.5">Ciclo atual nos registros carregados; sem filtro de período.</p>
          </div>
        )}
      </TooltipContent>
    </Tooltip>
  );
}

export default function Estufas() {
  const [canteiros, setCanteiros] = useState([]);
  const [colheitas, setColheitas] = useState([]);
  const [plantios, setPlantios] = useState([]);
  const [descartes, setDescartes] = useState([]);
  const [loading, setLoading] = useState(true);
  const [erroLeitura, setErroLeitura] = useState("");
  const [avisoHistorico, setAvisoHistorico] = useState("");
  const [selectedCanteiro, setSelectedCanteiro] = useState(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [resumoVao, setResumoVao] = useState(null);
  const [estufaAtiva, setEstufaAtiva] = useState("1");
  const [variedadePesquisada, setVariedadePesquisada] = useState("");
  const [vaosFiltro, setVaosFiltro] = useState([]);
  const [tipoPeriodo, setTipoPeriodo] = useState("all");
  const [dataInicio, setDataInicio] = useState("");
  const [dataFim, setDataFim] = useState("");
  const periodo = useMemo(() => periodoSelecionado(tipoPeriodo, dataInicio, dataFim), [tipoPeriodo, dataInicio, dataFim]);

  async function loadCanteiros() {
    setErroLeitura("");
    const apis = [canteirosAPI, colheitasAPI, plantiosAPI, descartesAPI];
    const completos = apis.map((api, index) => index > 0 && typeof api.listAll === "function");
    try {
      const resultados = await Promise.allSettled([
        canteirosAPI.list(),
        completos[1] ? colheitasAPI.listAll() : colheitasAPI.list(LIMITE_HISTORICO),
        completos[2] ? plantiosAPI.listAll() : plantiosAPI.list(LIMITE_HISTORICO),
        completos[3] ? descartesAPI.listAll() : descartesAPI.list(LIMITE_HISTORICO),
      ]);
      const setters = [setCanteiros, setColheitas, setPlantios, setDescartes];
      const nomes = ["canteiros", "colheitas", "plantios", "descartes"];
      const falhas = [];
      const atingidos = [];
      resultados.forEach((resultado, index) => {
        if (resultado.status === "fulfilled" && Array.isArray(resultado.value)) {
          setters[index](resultado.value);
          if (index > 0 && !completos[index] && resultado.value.length >= LIMITE_HISTORICO) atingidos.push(nomes[index]);
        } else {
          setters[index]([]);
          falhas.push(nomes[index]);
        }
      });
      if (falhas.length) setErroLeitura(`Não foi possível carregar: ${falhas.join(", ")}. As métricas podem estar incompletas.`);
      const limitados = nomes.filter((_, index) => index > 0 && !completos[index]);
      setAvisoHistorico(limitados.length
        ? `Análise dos registros retornados pela API: ${limitados.join(", ")} têm limite solicitado de ${LIMITE_HISTORICO.toLocaleString("pt-BR")} registros por conjunto, além de possíveis limites do servidor/cache offline. Não representa necessariamente todo o histórico.${atingidos.length ? ` Limite atingido em: ${atingidos.join(", ")}.` : ""}`
        : "Histórico solicitado por leitura completa e paginada de plantios, colheitas e descartes. Sem conexão, a API pode usar a última base completa em cache; confira a atualização dos dados. Ciclos dependem de datas e locais válidos nos registros.");
    } catch (erro) {
      console.warn("loadCanteiros error:", erro);
      setErroLeitura("Não foi possível carregar os dados das estufas. Tente novamente.");
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => { loadCanteiros(); }, []);

  const resumo = useMemo(() => calcularResumoEstufas({ canteiros, plantios, colheitas, descartes,
    estufa: estufaAtiva, vaos: vaosFiltro, variedade: variedadePesquisada, periodo }),
  [canteiros, plantios, colheitas, descartes, estufaAtiva, vaosFiltro, variedadePesquisada, periodo]);
  const resumoDialog = useMemo(() => resumoVao ? calcularResumoEstufas({ canteiros, plantios, colheitas, descartes,
    estufa: resumoVao.estufa, vao: resumoVao.vao, variedade: variedadePesquisada, periodo }) : null,
  [canteiros, plantios, colheitas, descartes, resumoVao, variedadePesquisada, periodo]);

  const dadosEstufas = useMemo(() => ({ canteiros, plantios, colheitas, descartes }), [canteiros, plantios, colheitas, descartes]);
  const resumosComparativo = useMemo(() => vaosFiltro.map((vao) => ({ vao, resumo: calcularResumoEstufas({ canteiros, plantios, colheitas, descartes, estufa: estufaAtiva, vao, variedade: variedadePesquisada, periodo }) })), [canteiros, plantios, colheitas, descartes, estufaAtiva, vaosFiltro, variedadePesquisada, periodo]);
  const historicoComparativo = useMemo(() => vaosFiltro.length ? construirHistoricoCiclosEstufas({ canteiros, plantios, colheitas, descartes, estufa: estufaAtiva, vaos: vaosFiltro, variedade: variedadePesquisada }) : [], [canteiros, plantios, colheitas, descartes, estufaAtiva, vaosFiltro, variedadePesquisada]);

  function getCanteiro(estufa, lado, vao, numero) {
    return canteiros.find((item) => Number(item.estufa) === estufa && item.lado === lado
      && Number(item.vao) === vao && Number(item.numero) === numero) || null;
  }
  function getColheitas(estufa, lado, vao, numero) {
    const mesmoLocal = (item) => Number(item.estufa) === estufa && item.lado === lado
      && Number(item.vao) === vao && Number(item.canteiro ?? item.numero) === numero;
    const inicio = plantios.filter(mesmoLocal).map((item) => dataCivil(item.data_plantio)).filter(Boolean).sort().at(-1);
    return colheitas.filter((item) => mesmoLocal(item)
      && (!inicio || (dataCivil(item.data_colheita) && dataCivil(item.data_colheita) >= inicio)));
  }
  function openEdit(canteiro) {
    setSelectedCanteiro(canteiro);
    setDialogOpen(true);
  }
  function trocarEstufa(valor) {
    setEstufaAtiva(valor);
    setVaosFiltro([]);
    setVariedadePesquisada("");
    setResumoVao(null);
  }

  if (loading) return (
    <div className="flex items-center justify-center h-full" role="status" aria-label="Carregando estufas">
      <div className="w-8 h-8 border-4 border-primary/20 border-t-primary rounded-full animate-spin" />
    </div>
  );

  return (
    <div className="p-4 lg:p-8 max-w-full mx-auto space-y-6">
      <div>
        <div className="flex items-center gap-3 mb-2">
          <Warehouse className="w-6 h-6 sm:w-8 sm:h-8 text-primary" />
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight">Estufas</h1>
        </div>
        <p className="text-muted-foreground hidden sm:block">Layout completo — cada vão tem 4 canteiros por lado</p>
      </div>
      {erroLeitura && <div role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm">
        <p>{erroLeitura}</p><button type="button" className="mt-2 underline font-medium" onClick={loadCanteiros}>Tentar novamente</button>
      </div>}
      <Tabs value={estufaAtiva} onValueChange={trocarEstufa}>
        <TabsList className="grid grid-cols-4 w-full max-w-md">
          {[1, 2, 3, 4].map((numero) => {
            const stats = calcularResumoEstufas({ canteiros, estufa: numero });
            return <TabsTrigger key={numero} value={String(numero)} className="flex flex-col gap-0.5 h-auto py-1.5">
              <span>Estufa {numero}</span><span className="text-[9px] opacity-60">{formatarPercentual(stats.ocupacao)} ocup. atual</span>
            </TabsTrigger>;
          })}
        </TabsList>
        {[1, 2, 3, 4].map((estufa) => {
          const vaosPerLado = ESTUFA_VAOS[estufa];
          const variedades = variedadesDaEstufa(canteiros, estufa);
          const selecionada = variedades.find((item) => item.nome === variedadePesquisada);
          const locais = (selecionada?.locais || []).filter((local) => !vaosFiltro.length || vaosFiltro.includes(Number(local.vao)))
            .sort((a, b) => (a.lado || "").localeCompare(b.lado || "") || a.vao - b.vao || a.canteiro - b.canteiro);
          const vaosVisiveis = Array.from({ length: vaosPerLado }, (_, index) => index + 1)
            .filter((vao) => !vaosFiltro.length || vaosFiltro.includes(vao));
          return (
            <TabsContent key={estufa} value={String(estufa)} className="mt-6 space-y-4">
              <div className="rounded-xl border bg-card p-4 space-y-3">
                <div className="grid sm:grid-cols-2 gap-3">
                  <label className="text-sm font-medium space-y-1.5"> <span className="block">Período das métricas</span>
                    <select aria-label="Período das métricas" value={tipoPeriodo} onChange={(event) => setTipoPeriodo(event.target.value)} className={SELECT_CLASS}>
                      <option value="all">Registros carregados</option><option value="7">Últimos 7 dias</option>
                      <option value="30">Últimos 30 dias</option><option value="90">Últimos 90 dias</option>
                      <option value="year">Ano atual</option><option value="custom">Personalizado</option>
                    </select>
                  </label>
                  <div className="text-sm font-medium space-y-1.5"><span className="block">Vãos (seleção múltipla)</span>
                    <details className="relative">
                      <summary aria-label="Selecionar vãos para comparação" className="flex min-h-10 cursor-pointer items-center rounded-md border border-input bg-background px-3 py-2 text-sm shadow-sm">{vaosFiltro.length ? `Vãos ${vaosFiltro.join(", ")}` : "Todos os vãos — selecione para comparar"}</summary>
                      <div className="absolute z-30 mt-1 max-h-72 w-full overflow-y-auto rounded-md border bg-popover p-2 shadow-lg">
                        <div className="mb-2 flex gap-4 border-b p-2 text-xs"><button type="button" className="text-primary" onClick={() => setVaosFiltro(Array.from({ length: vaosPerLado }, (_, i) => i + 1))}>Selecionar todos</button><button type="button" className="text-primary" onClick={() => setVaosFiltro([])}>Limpar vãos</button></div>
                        <div className="grid grid-cols-2 gap-1">{Array.from({ length: vaosPerLado }, (_, index) => index + 1).map((vao) => <label key={vao} className="flex cursor-pointer items-center gap-2 rounded p-2 text-sm hover:bg-muted"><input type="checkbox" aria-label={`Comparar vão ${vao}`} checked={vaosFiltro.includes(vao)} onChange={() => setVaosFiltro((atuais) => atuais.includes(vao) ? atuais.filter((v) => v !== vao) : [...atuais, vao].sort((a, b) => a - b))} />Vão {vao}</label>)}</div>
                      </div>
                    </details>
                  </div>
                </div>
                {tipoPeriodo === "custom" && <div className="grid sm:grid-cols-2 gap-3">
                  <label className="text-xs font-medium space-y-1"><span className="block">Data inicial</span>
                    <input type="date" value={dataInicio} onChange={(event) => setDataInicio(event.target.value)} className={SELECT_CLASS} />
                  </label>
                  <label className="text-xs font-medium space-y-1"><span className="block">Data final</span>
                    <input type="date" value={dataFim} onChange={(event) => setDataFim(event.target.value)} className={SELECT_CLASS} />
                  </label>
                  {periodo.invalido && <p role="alert" className="sm:col-span-2 text-xs text-destructive">Informe ao menos uma data; a data inicial não pode ser posterior à final.</p>}
                </div>}
                <p className="text-xs text-muted-foreground">O período filtra produção, ciclo e descarte. Não altera a ocupação nem o desenho atual dos canteiros.</p>
              </div>
              <div className="rounded-xl border border-primary/20 bg-primary/5 p-4 space-y-3">
                <div>
                  <label htmlFor={`variedade-estufa-${estufa}`} className="text-sm font-semibold text-foreground">Pesquisar variedade</label>
                  <p className="text-xs text-muted-foreground mt-1">Escolha uma variedade para ver somente os vãos e canteiros onde ela está plantada.</p>
                </div>
                <select id={`variedade-estufa-${estufa}`} value={selecionada ? variedadePesquisada : ""}
                  onChange={(event) => setVariedadePesquisada(event.target.value)} className={SELECT_CLASS}>
                  <option value="">Selecione uma variedade...</option>
                  {variedades.map((item) => <option key={item.nome} value={item.nome}>{item.nome}</option>)}
                </select>
                {selecionada && <div className="rounded-lg border bg-background p-3">
                  <div className="flex items-center justify-between gap-2 mb-2">
                    <p className="text-sm font-bold text-primary">{selecionada.nome}</p>
                    <Badge variant="secondary">{locais.length} {locais.length === 1 ? "canteiro" : "canteiros"}</Badge>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {locais.map((local) => <div key={`${local.lado}-${local.vao}-${local.canteiro}`} className="rounded-md border border-primary/20 bg-primary/5 px-2.5 py-1.5 text-xs">
                      <button type="button" onClick={() => openEdit(local.registro)} className="font-medium text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
                        Lado {local.lado} · Vão {local.vao} · Canteiro {local.canteiro}
                        {!local.fixo && local.quantidade > 0 && <span className="ml-1 text-muted-foreground">({local.quantidade.toLocaleString("pt-BR")} mudas)</span>}
                      </button>
                      <button type="button" aria-label={`Abrir resumo do vão ${local.vao}`} onClick={() => setResumoVao({ estufa, vao: local.vao })} className="block mt-1 text-primary hover:underline">Resumo do vão {local.vao}</button>
                    </div>)}
                  </div>
                  {locais.length === 0 && <p className="text-xs text-muted-foreground">Esta variedade não está cadastrada nos vãos selecionados.</p>}
                  <button type="button" onClick={() => setVariedadePesquisada("")} className="mt-3 text-xs text-primary underline">Limpar pesquisa e mostrar layout completo</button>
                </div>}
                {variedades.length === 0 && <p className="text-xs text-muted-foreground">Nenhuma variedade plantada encontrada nesta estufa.</p>}
              </div>
              {String(estufa) === estufaAtiva && <ResumoMetricas resumo={resumo} />}
              {!selecionada && <section aria-label={`Mapa dos canteiros da estufa ${estufa}`} className="space-y-3 rounded-xl border bg-card p-3 sm:p-4">
                <h2 className="text-base font-semibold">Mapa dos canteiros</h2>
                <div className="flex flex-wrap gap-4 text-xs text-muted-foreground">
                  <span>{TOTAL_VAOS[estufa]} vãos completos · {vaosPerLado} meio-vãos por lado</span>
                  <span>Clique no número do vão para consultar o resumo dos lados A e B.</span>
                </div>
                <div className="flex flex-wrap items-center gap-2 sm:gap-4 text-xs text-muted-foreground">
                  <div className="flex items-center gap-1.5"><div className="w-3 h-3 sm:w-4 sm:h-4 rounded border bg-muted/40 border-border" />Vazio</div>
                  <div className="flex items-center gap-1.5"><div className="w-3 h-3 sm:w-4 sm:h-4 rounded border bg-primary/10 border-primary/30" />Com mudas</div>
                  <div className="flex items-center gap-1.5"><div className="w-3 h-3 sm:w-4 sm:h-4 rounded border bg-primary/30 border-primary/50" />&gt;80% cheio</div>
                  <div className="flex items-center gap-1.5"><div className="w-1 h-3 sm:h-4 rounded bg-amber-400/50" />Colhido (ciclo atual)</div>
                  {estufa === 2 && <>
                    <div className="flex items-center gap-1.5"><div className="w-3 h-3 sm:w-4 sm:h-4 rounded border bg-purple-100 border-purple-300" />Statice (Lado A)</div>
                    <div className="flex items-center gap-1.5"><div className="w-3 h-3 sm:w-4 sm:h-4 rounded border bg-blue-100 border-blue-300" />Limonium (Lado B)</div>
                  </>}
                  <span className="text-muted-foreground/60 hidden sm:inline">Clique no canteiro para editar</span>
                </div>
                <div className="overflow-x-auto -mx-4 px-4 sm:mx-0 sm:px-0">
                  <div className="min-w-[320px]">
                    <div className="grid grid-cols-[1fr_28px_1fr] sm:grid-cols-[1fr_40px_1fr] gap-1 sm:gap-2 mb-2">
                      <div className="text-center"><Badge variant="outline" className="bg-primary/10 border-primary/30 text-primary text-xs">Lado A — {vaosPerLado} meio-vãos</Badge></div><div />
                      <div className="text-center"><Badge variant="outline" className="bg-accent/10 border-accent/30 text-accent-foreground text-xs">Lado B — {vaosPerLado} meio-vãos</Badge></div>
                    </div>
                    <div className="grid grid-cols-[1fr_28px_1fr] sm:grid-cols-[1fr_40px_1fr] gap-1 sm:gap-2 mb-1 text-[10px] text-muted-foreground">
                      <div className="grid grid-cols-4 gap-0.5 sm:gap-1 text-center"><span>C1</span><span>C2</span><span>C3</span><span>C4</span></div><div />
                      <div className="grid grid-cols-4 gap-0.5 sm:gap-1 text-center"><span>C1</span><span>C2</span><span>C3</span><span>C4</span></div>
                    </div>
                    <TooltipProvider delayDuration={200}>
                      <div className="space-y-1">
                        {vaosVisiveis.map((vao) => <div key={vao} className="grid grid-cols-[1fr_28px_1fr] sm:grid-cols-[1fr_40px_1fr] gap-1 sm:gap-2 items-center">
                          <div className={`grid grid-cols-4 gap-0.5 sm:gap-1 p-1 sm:p-1.5 rounded-lg border ${LADO_COLORS.A}`}>
                            {[1, 2, 3, 4].map((num) => <MiniCanteiro key={num} canteiro={getCanteiro(estufa, "A", vao, num)} onClick={openEdit} numero={num} colheitas={getColheitas(estufa, "A", vao, num)} />)}
                          </div>
                          <div className="flex items-center justify-center">
                            <button type="button" aria-label={`Abrir resumo da estufa ${estufa}, vão ${vao}`} title={`Resumo do vão ${vao}`}
                              onClick={() => setResumoVao({ estufa, vao })}
                              className="w-full min-h-7 sm:min-h-10 text-[9px] sm:text-[10px] font-bold text-muted-foreground bg-muted hover:bg-primary/10 hover:text-primary rounded px-0.5 sm:px-1 py-0.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">{vao}</button>
                          </div>
                          <div className={`grid grid-cols-4 gap-0.5 sm:gap-1 p-1 sm:p-1.5 rounded-lg border ${LADO_COLORS.B}`}>
                            {[1, 2, 3, 4].map((num) => <MiniCanteiro key={num} canteiro={getCanteiro(estufa, "B", vao, num)} onClick={openEdit} numero={num} colheitas={getColheitas(estufa, "B", vao, num)} />)}
                          </div>
                        </div>)}
                      </div>
                    </TooltipProvider>
                  </div>
                </div>
              </section>}
              {String(estufa) === estufaAtiva && <>
                <ComparativoVaos vaos={vaosFiltro} resumos={resumosComparativo} historico={historicoComparativo} periodoLabel={periodo.label} variedade={variedadePesquisada} />
                <details className="rounded-xl border bg-card p-4">
                  <summary className="cursor-pointer text-sm font-medium">Critérios de cálculo e origem dos dados</summary>
                  <div className="mt-3 space-y-3">
                    <NotaMetricas resumo={resumo} />
                    <p className="text-xs text-muted-foreground">{avisoHistorico}</p>
                  </div>
                </details>
              </>}
            </TabsContent>
          );
        })}
      </Tabs>
      <VaoResumoDialog open={!!resumoVao} onClose={() => setResumoVao(null)} estufa={resumoVao?.estufa}
        vao={resumoVao?.vao} resumo={resumoDialog} periodoLabel={periodo.label} variedade={variedadePesquisada} avisoHistorico={avisoHistorico} />
      <CanteiroDialog dadosEstufas={dadosEstufas} canteiro={selectedCanteiro} open={dialogOpen} onClose={() => setDialogOpen(false)} onSaved={loadCanteiros} />
    </div>
  );
}
