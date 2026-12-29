import { useEffect, useMemo, useState } from "react";
import { canteirosAPI, colheitasAPI, descartesAPI, plantiosAPI, previsaoColheitaAPI, obterStatusLeitura } from "@/api/supabaseClient";
import { BarChart3, CalendarDays, Check, Flower2, Ruler, Scissors, Target, Trash2, TrendingUp } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from "recharts";
import moment from "moment";
import { classificarCultura, construirAnaliseColheita, construirCiclosPrimeiraColheita } from "@/lib/dadosColheita";
import { getHastesColheita } from "@/lib/colheitaHastes";
import { construirProdutividadePorPe } from "@/lib/produtividadePorPe";
import { construirGraficoCulturas } from "@/lib/graficoDashboard";
import { inicioSemanaISO, pertenceSemanaISO } from "@/lib/calendarioISO";

const CULTURAS = [
  { value: "all", label: "Todos", color: "#15803d" },
  { value: "crisantemo", label: "Crisântemo", color: "#2563eb" },
  { value: "statice", label: "Statice", color: "#a855f7" },
  { value: "limonium", label: "Limonium", color: "#f97316" },
  { value: "girassol", label: "Girassol", color: "#eab308" },
  { value: "folhagens", label: "Folhagens", color: "#16a34a" },
];

const FONTES = [
  { campo: "canteiros", nome: "canteiros", chave: "cache_canteiros", ler: () => canteirosAPI.list() },
  { campo: "colheitas", nome: "colheitas", chave: "cache_colheitas_completo_todos", ler: () => colheitasAPI.listAllRaw() },
  { campo: "descartes", nome: "descartes", chave: "cache_descartes_completo_todos", ler: () => descartesAPI.listAll() },
  { campo: "plantios", nome: "plantios", chave: "cache_plantios_completo_todos", ler: () => plantiosAPI.listAll() },
  { campo: "previsoes", nome: "previsões", chave: "cache_previsao_1000", ler: () => previsaoColheitaAPI.list(1000) },
];

const culturaDoRegistro = classificarCultura;

function numero(valor) {
  const n = Number(valor);
  return Number.isFinite(n) ? n : 0;
}

function CardIndicador({ icon: Icon, titulo, valor, detalhe, cor = "text-primary", fundo = "bg-primary/10" }) {
  return <Card><CardContent className="p-4"><div className="flex items-start justify-between gap-3"><div><p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{titulo}</p><p className="mt-1 text-2xl font-bold tracking-tight">{valor}</p><p className="mt-1 text-xs text-muted-foreground">{detalhe}</p></div><div className={`rounded-xl p-2.5 ${fundo}`}><Icon className={`h-5 w-5 ${cor}`} /></div></div></CardContent></Card>;
}

function CardProdutividadePorPe({ analise, indisponivel }) {
  if (indisponivel) return <Card role="region" aria-label="Produtividade por pé de Statice e Limonium"><CardContent className="p-4"><p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Produtividade por pé</p><p className="mt-3 text-lg font-semibold">—</p><p className="mt-1 text-xs text-muted-foreground">Base de colheitas indisponível</p></CardContent></Card>;
  return <Card role="region" aria-label="Produtividade por pé de Statice e Limonium"><CardContent className="p-4"><div className="flex items-start justify-between gap-3"><p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Produtividade por pé</p><div className="rounded-xl bg-purple-100 p-2.5"><Ruler className="h-5 w-5 text-purple-700" /></div></div><div className="mt-3 grid grid-cols-2 divide-x">{analise.porCultura.map((item, i) => <div key={item.cultura} className={i ? "pl-3" : "pr-3"}><p className={`text-xs font-semibold ${i ? "text-orange-700" : "text-purple-700"}`}>{item.nome}</p><p className="mt-1 text-lg font-semibold">{item.produtividade_pe == null ? "—" : formatar(item.produtividade_pe, 2)}<span className="ml-1 text-xs font-normal text-muted-foreground">h/pé</span></p><p className="mt-1 text-xs text-muted-foreground">{formatar(item.pes_confirmados)} pés</p>{item.parcial && <p className="mt-1 text-xs font-medium text-amber-700">Base parcial</p>}</div>)}</div><p className="mt-3 text-xs text-muted-foreground">Semana atual · Estufa 2 · pés confirmados</p>{analise.porCultura.some((item) => item.parcial) && <p className="mt-1 text-xs text-amber-700">Só hastes dos locais com base. Limonium V24/25: pés não informados.</p>}</CardContent></Card>;
}

function formatar(valor, casas = 0) {
  return numero(valor).toLocaleString("pt-BR", { maximumFractionDigits: casas, minimumFractionDigits: casas });
}

export default function Dashboard() {
  const agora = moment();
  const [cultura, setCultura] = useState("all");
  const [periodo, setPeriodo] = useState("12");
  const [dados, setDados] = useState({ colheitas: [], descartes: [], plantios: [], canteiros: [], previsoes: [] });
  const [carregando, setCarregando] = useState(true);
  const [erroDados, setErroDados] = useState("");
  const [leituras, setLeituras] = useState({});
  const [tentativa, setTentativa] = useState(0);

  useEffect(() => {
    let ativo = true;
    setCarregando(true);
    setErroDados("");
    Promise.all(FONTES.map(async (fonte) => {
      try {
        const registros = await fonte.ler();
        const status = obterStatusLeitura(fonte.chave);
        if (!Array.isArray(registros) || !["servidor", "cache"].includes(status?.origem)) {
          throw new Error(`Base indisponível de ${fonte.nome}`);
        }
        return { campo: fonte.campo, registros, status };
      } catch (erro) {
        console.warn(`Dashboard (${fonte.nome}):`, erro);
        return { campo: fonte.campo, registros: [], status: { origem: "indisponivel" } };
      }
    }))
      .then((resultados) => {
        if (!ativo) return;
        const dadosLidos = Object.fromEntries(resultados.map((item) => [item.campo, item.registros]));
        setDados({ colheitas: dadosLidos.colheitas, descartes: dadosLidos.descartes, plantios: dadosLidos.plantios,
          canteiros: dadosLidos.canteiros, previsoes: dadosLidos.previsoes });
        setLeituras(Object.fromEntries(resultados.map((item) => [item.campo, item.status])));
        const indisponiveis = FONTES.filter((fonte) => resultados.find((item) => item.campo === fonte.campo)?.status.origem === "indisponivel");
        setErroDados(indisponiveis.length ? `Base indisponível: ${indisponiveis.map((fonte) => fonte.nome).join(", ")}. Indicadores dependentes serão mostrados como —, não como zero. Conecte-se e tente novamente.` : "");
      })
      .finally(() => ativo && setCarregando(false));
    return () => { ativo = false; };
  }, [tentativa]);

  const filtrarCultura = (registro) => cultura === "all" || culturaDoRegistro(registro) === cultura;
  const colheitas = useMemo(() => dados.colheitas.filter(filtrarCultura), [dados.colheitas, cultura]);

  const chaveISO = `${agora.isoWeekYear()}-${agora.isoWeek()}`;

  const semanas = useMemo(() => {
    const quantidade = Number(periodo);
    const [anoISO, semanaISO] = chaveISO.split("-").map(Number);
    const referencia = inicioSemanaISO(semanaISO, anoISO);
    return Array.from({ length: quantidade }, (_, indice) => {
      const data = referencia.clone().subtract(quantidade - 1 - indice, "weeks");
      return { numero: data.isoWeek(), ano: data.isoWeekYear(), chave: `${data.isoWeekYear()}-${data.isoWeek()}`, label: `S${data.isoWeek()}` };
    });
  }, [periodo, chaveISO]);

  const grafico = useMemo(() => construirGraficoCulturas(semanas, colheitas), [semanas, colheitas]);

  const semanaReferencia = semanas[semanas.length - 1];
  const semanaNumero = semanaReferencia?.numero;
  const semanaAno = semanaReferencia?.ano;
  const dataReferencia = agora.format("YYYY-MM-DD");
  // O filtro do gráfico não muda os indicadores. Reutiliza os resultados
  // enquanto a base e a semana de referência forem as mesmas.
  const { hastesCrisSemana, previsaoCrisSemana, hastesFolhagensSemana, descartesSemanaTodos,
    taxaDescarteSemanal, produtividadeCrisSemana, produtividadeGirassolSemana, analisePorPe, cicloMedio } = useMemo(() => {
    const estaNaSemanaAtual = (registro, campoData) => pertenceSemanaISO(registro?.[campoData], semanaNumero, semanaAno);
    const colheitasSemana = dados.colheitas.filter((item) => estaNaSemanaAtual(item, "data_colheita"));
    const descartesSemanaTodos = dados.descartes.filter((item) => estaNaSemanaAtual(item, "data_descarte"));
    const colheitasCrisSemana = colheitasSemana.filter((item) => culturaDoRegistro(item) === "crisantemo");
    const hastesCrisSemana = colheitasCrisSemana.reduce((total, item) => total + getHastesColheita(item), 0);
    const previsaoCrisSemana = dados.previsoes
      .filter((item) => Number(item.semana) === Number(semanaNumero) && Number(item.ano) === Number(semanaAno) && culturaDoRegistro(item) === "crisantemo")
      .reduce((total, item) => total + numero(item.hastes_previstas ?? item.pressas_previstas), 0);
    const hastesFolhagensSemana = colheitasSemana.filter((item) => culturaDoRegistro(item) === "folhagens").reduce((total, item) => total + getHastesColheita(item), 0);
    const analiseSemana = construirAnaliseColheita(colheitasSemana, descartesSemanaTodos, {}, dados.plantios);
    const analiseCris = construirAnaliseColheita(colheitasSemana, [], { cultura: "crisantemo" }, dados.plantios);
    const analiseGirassol = construirAnaliseColheita(colheitasSemana, [], { cultura: "girassol" }, dados.plantios);
    const analisePorPe = construirProdutividadePorPe(dados.colheitas, { dataReferencia });
    const ciclos = construirCiclosPrimeiraColheita(dados.plantios, dados.colheitas, { cultura: "crisantemo" }).ciclos;
    return { hastesCrisSemana, previsaoCrisSemana, hastesFolhagensSemana, descartesSemanaTodos, analisePorPe,
      taxaDescarteSemanal: analiseSemana.resumo.descarte_pct,
      produtividadeCrisSemana: analiseCris.resumo.colhido_plantado_pct,
      produtividadeGirassolSemana: analiseGirassol.resumo.colhido_plantado_pct,
      cicloMedio: ciclos.length ? ciclos.reduce((soma, item) => soma + item.dias, 0) / ciclos.length / 7 : null };
  }, [dados, semanaNumero, semanaAno, dataReferencia]);

  const baseDisponivel = (...fontes) => fontes.every((fonte) => ["servidor", "cache"].includes(leituras[fonte]?.origem));
  const colheitasDisponiveis = baseDisponivel("colheitas");
  const descarteDisponivel = baseDisponivel("colheitas", "descartes");
  const ciclosDisponiveis = baseDisponivel("colheitas", "plantios");
  const fontesCache = FONTES.filter((fonte) => leituras[fonte.campo]?.origem === "cache");
  const tentarNovamente = () => setTentativa((valor) => valor + 1);

  if (carregando) return <div className="flex h-full items-center justify-center"><div className="h-8 w-8 animate-spin rounded-full border-4 border-primary/20 border-t-primary" /></div>;

  return <div className="mx-auto max-w-7xl space-y-6 p-4 md:p-6 lg:p-8">
    <div className="flex flex-col justify-between gap-4 md:flex-row md:items-start"><div><div className="flex items-center gap-3"><Flower2 className="h-8 w-8 text-primary" /><div><h1 className="text-3xl font-bold tracking-tight">Dashboard</h1><p className="text-muted-foreground">Visão geral da produção — Semana {agora.isoWeek()} / {agora.isoWeekYear()}</p></div></div></div><div className="w-full md:w-56"><p className="mb-1 text-xs font-medium text-muted-foreground">Período do gráfico</p><Select value={periodo} onValueChange={setPeriodo}><SelectTrigger aria-label="Período do gráfico"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="4">Últimas 4 semanas</SelectItem><SelectItem value="8">Últimas 8 semanas</SelectItem><SelectItem value="12">Últimas 12 semanas</SelectItem><SelectItem value="24">Últimas 24 semanas</SelectItem></SelectContent></Select></div></div>
    {(erroDados || fontesCache.length > 0) && <div role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">{erroDados && <p>{erroDados}</p>}{fontesCache.length > 0 && <p>Usando dados salvos em cache: {fontesCache.map((fonte) => fonte.nome).join(", ")}. Podem estar desatualizados; conecte-se para atualizar.</p>}<button type="button" onClick={tentarNovamente} className="mt-3 rounded-md border border-amber-700 px-3 py-2 font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">Tentar novamente</button></div>}
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4"><CardIndicador icon={Target} titulo="Previsão da semana — Crisântemo" valor={baseDisponivel("previsoes") ? `${formatar(previsaoCrisSemana)} hastes` : "—"} detalhe={baseDisponivel("previsoes") ? `Semana ${semanaReferencia?.numero || agora.isoWeek()}` : "Base de previsões indisponível"} /><CardIndicador icon={Scissors} titulo="Hastes colhidas — Crisântemo" valor={colheitasDisponiveis ? formatar(hastesCrisSemana) : "—"} detalhe={colheitasDisponiveis ? `Semana ${semanaReferencia?.numero || agora.isoWeek()}` : "Base de colheitas indisponível"} cor="text-emerald-700" fundo="bg-emerald-100" /><CardIndicador icon={Trash2} titulo="Taxa de descarte da semana" valor={!descarteDisponivel || taxaDescarteSemanal == null ? "—" : `${formatar(taxaDescarteSemanal, 1)}%`} detalhe={descarteDisponivel ? `${formatar(descartesSemanaTodos.reduce((total, item) => total + numero(item.quantidade), 0))} hastes descartadas · todas as culturas` : "Base de colheitas/descarte indisponível"} cor="text-destructive" fundo="bg-destructive/10" /><CardIndicador icon={CalendarDays} titulo="Ciclo médio — Crisântemo" valor={!ciclosDisponiveis || cicloMedio == null ? "—" : `${formatar(cicloMedio, 1)} sem.`} detalhe={ciclosDisponiveis ? "Plantio até a primeira colheita" : "Base de colheitas/plantios indisponível"} cor="text-violet-700" fundo="bg-violet-100" /></div>
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4"><CardIndicador icon={TrendingUp} titulo="Produtividade semanal — Crisântemo" valor={!ciclosDisponiveis || produtividadeCrisSemana == null ? "—" : `${formatar(produtividadeCrisSemana, 1)}%`} detalhe={ciclosDisponiveis ? "Colhido ÷ plantado" : "Base de colheitas/plantios indisponível"} /><CardProdutividadePorPe analise={analisePorPe} indisponivel={!colheitasDisponiveis} /><CardIndicador icon={BarChart3} titulo="Produtividade semanal — Girassol" valor={!ciclosDisponiveis || produtividadeGirassolSemana == null ? "—" : `${formatar(produtividadeGirassolSemana, 1)}%`} detalhe={ciclosDisponiveis ? "Colhido ÷ plantado" : "Base de colheitas/plantios indisponível"} cor="text-amber-700" fundo="bg-amber-100" /><CardIndicador icon={Flower2} titulo="Volume semanal de folhagem" valor={colheitasDisponiveis ? `${formatar(hastesFolhagensSemana)} hastes` : "—"} detalhe={colheitasDisponiveis ? "Todas as folhagens / Área 5" : "Base de colheitas indisponível"} cor="text-green-700" fundo="bg-green-100" /></div>
    <Card><CardHeader><CardTitle className="flex items-center gap-2 text-base"><TrendingUp className="h-4 w-4 text-primary" />Produção por cultura — últimas {periodo} semanas</CardTitle></CardHeader><CardContent>{colheitasDisponiveis ? <ResponsiveContainer width="100%" height={320}><LineChart data={grafico} margin={{ top: 5, right: 15, left: 0, bottom: 0 }}><CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="semana" tick={{ fontSize: 11 }} /><YAxis tick={{ fontSize: 11 }} /><Tooltip formatter={(valor, nome) => [formatar(valor), CULTURAS.find((item) => item.value === nome)?.label || nome]} />{CULTURAS.filter((item) => item.value !== "all" && (cultura === "all" || item.value === cultura)).map((item) => <Line key={item.value} type="monotone" dataKey={item.value} name={item.value} stroke={item.color} strokeWidth={2.5} dot={{ r: 3 }} />)}</LineChart></ResponsiveContainer> : <p className="py-16 text-center text-sm text-muted-foreground">Gráfico indisponível: sem base confiável de colheitas.</p>}
      <div role="group" aria-label="Filtro de culturas do gráfico" className="mt-4 flex flex-wrap justify-center gap-2 border-t pt-4">
        {CULTURAS.map((item) => <button key={item.value} type="button" role="checkbox" aria-checked={cultura === item.value} onClick={() => setCultura(item.value)} className="flex min-h-10 items-center gap-2 rounded-lg border px-3 py-2 text-sm font-medium transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2" style={{ color: item.color, borderColor: cultura === item.value ? item.color : undefined, backgroundColor: cultura === item.value ? `${item.color}14` : undefined }}><span aria-hidden="true" className="flex h-4 w-4 shrink-0 items-center justify-center rounded-sm border" style={{ borderColor: item.color, backgroundColor: cultura === item.value ? item.color : undefined }}>{cultura === item.value && <Check className="h-3 w-3 text-white" />}</span>{item.label}</button>)}
      </div>
    </CardContent></Card>
    <Card><CardHeader><CardTitle className="text-base">Leitura do painel</CardTitle></CardHeader><CardContent className="grid gap-3 text-sm text-muted-foreground md:grid-cols-3"><p><strong className="text-foreground">Unidade principal:</strong> a comparação entre culturas é feita em hastes. Cestos continuam disponíveis nos relatórios e no Excel.</p><p><strong className="text-foreground">Ciclo:</strong> calculado do plantio até a primeira colheita associada ao mesmo canteiro e variedade.</p><p><strong className="text-foreground">Área 5:</strong> folhagens por origem e Girassol na sua cultura, sem inventar produtividade por m² ou quantidade de pés antes do cadastro correto.</p></CardContent></Card>
  </div>;
}
