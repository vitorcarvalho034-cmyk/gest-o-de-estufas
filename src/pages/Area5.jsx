import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import moment from "moment";
import { Link } from "react-router-dom";
import { AlertTriangle, ArrowUpRight, CalendarDays, MapPinned, RefreshCw, Ruler, Scissors, Trash2 } from "lucide-react";
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { colheitasAPI, descartesAPI, obterStatusLeitura } from "@/api/supabaseClient";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import MapaArea5 from "@/components/MapaArea5";
import { SETORES_AREA5, construirResumoArea5 } from "@/lib/area5";
import { isArea5Registro } from "@/lib/colheitaHastes";
import { CULTURAS_COLHEITA, classificarCultura, formatarNumero, formatarPercentual, nomeCanonicamenteNormalizado, nomeCultura } from "@/lib/dadosColheita";

const AREAS_CONFIRMADAS = {}; // Nenhuma área foi informada: não inferir m² pela imagem.
const MESES = ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"];
const n = (valor, casas = 0) => valor == null ? "—" : formatarNumero(valor, casas);
const areaFormatada = (valor) => valor == null ? "Aguardando área" : `${n(valor, 2)} m²`;
const produtividadeFormatada = (valor) => valor == null ? "Aguardando área" : `${n(valor, 2)} hastes/m²`;
const temMovimento = (linha) => linha.hastes_colhidas > 0 || linha.hastes_descartadas > 0;

function Indicador({ icon: Icon, titulo, valor, detalhe, pequeno = false }) {
  return <Card className="shadow-sm"><CardContent className="p-4"><div className="flex items-start justify-between gap-3"><div><p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{titulo}</p><p className={`mt-2 font-bold tracking-tight ${pequeno ? "text-lg" : "text-2xl"}`}>{valor}</p><p className="mt-1 text-xs leading-relaxed text-muted-foreground">{detalhe}</p></div><div className="rounded-xl bg-primary/10 p-2"><Icon className="h-5 w-5 shrink-0 text-primary" /></div></div></CardContent></Card>;
}

function Filtro({ titulo, valor, onChange, opcoes }) {
  return <div className="min-w-0"><p className="mb-1 text-xs font-medium text-muted-foreground">{titulo}</p><Select value={valor} onValueChange={onChange}><SelectTrigger aria-label={titulo}><SelectValue /></SelectTrigger><SelectContent>{opcoes.map(([value, label]) => <SelectItem key={value} value={String(value)}>{label}</SelectItem>)}</SelectContent></Select></div>;
}

function TabelaVariedades({ linhas }) {
  return <div className="overflow-x-auto rounded-lg border"><table className="w-full text-sm"><caption className="sr-only">Produção por variedade do setor selecionado</caption><thead><tr className="border-b bg-muted/40 text-xs text-muted-foreground"><th scope="col" className="px-3 py-3 text-left">Variedade</th><th scope="col" className="px-3 py-3 text-left">Cultura</th><th scope="col" className="whitespace-nowrap px-3 py-3 text-right">Hastes colhidas</th><th scope="col" className="px-3 py-3 text-right">Descartadas</th></tr></thead><tbody>{linhas.map((linha) => <tr key={`${linha.variedade}|${linha.cultura}`} className="border-b last:border-0"><th scope="row" className="px-3 py-3 text-left font-medium">{linha.variedade || "Variedade não informada"}</th><td className="px-3 py-3">{nomeCultura(linha.cultura)}</td><td className="px-3 py-3 text-right tabular-nums">{n(linha.hastes_colhidas)}</td><td className="px-3 py-3 text-right tabular-nums">{n(linha.hastes_descartadas)}</td></tr>)}{!linhas.length && <tr><td colSpan={4} className="px-3 py-8 text-center text-muted-foreground">Nenhum lançamento neste setor para os filtros selecionados.</td></tr>}</tbody></table></div>;
}

function GraficoSemanal({ dados }) {
  if (!dados.length) return <p className="rounded-lg border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">Sem registros semanais para este setor no período filtrado.</p>;
  return <div className="min-w-0" role="group" aria-label="Gráfico de hastes colhidas e descartadas por semana do setor selecionado"><div className="h-[260px] w-full"><ResponsiveContainer width="100%" height="100%"><LineChart data={dados} margin={{ top: 10, right: 15, bottom: 5, left: 0 }} accessibilityLayer><CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" /><XAxis dataKey="semana" tick={{ fontSize: 11 }} minTickGap={25} /><YAxis tick={{ fontSize: 11 }} width={55} /><Tooltip formatter={(valor, nome) => [n(valor), nome]} labelFormatter={(semana) => `Semana ISO ${semana}`} /><Legend wrapperStyle={{ fontSize: 12 }} /><Line type="monotone" dataKey="hastes_colhidas" name="Hastes colhidas" stroke="#15803d" strokeWidth={2.5} dot={{ r: 3 }} /><Line type="monotone" dataKey="hastes_descartadas" name="Hastes descartadas" stroke="#dc2626" strokeWidth={2} dot={{ r: 3 }} /></LineChart></ResponsiveContainer></div><details className="mt-2 text-xs"><summary className="cursor-pointer text-primary">Ver valores por semana</summary><div className="mt-2 overflow-x-auto rounded-lg border"><table className="w-full"><caption className="sr-only">Valores do gráfico semanal</caption><thead><tr className="border-b"><th scope="col" className="p-2 text-left">Semana ISO</th><th scope="col" className="p-2 text-right">Colhidas</th><th scope="col" className="p-2 text-right">Descartadas</th></tr></thead><tbody>{dados.map((linha) => <tr key={linha.semana} className="border-b last:border-0"><th scope="row" className="p-2 text-left font-normal">{linha.semana}</th><td className="p-2 text-right tabular-nums">{n(linha.hastes_colhidas)}</td><td className="p-2 text-right tabular-nums">{n(linha.hastes_descartadas)}</td></tr>)}</tbody></table></div></details></div>;
}

export default function Area5() {
  const [ano, setAno] = useState(String(moment().year()));
  const [textoAno, setTextoAno] = useState(String(moment().year()));
  const [mes, setMes] = useState("all");
  const [semanas, setSemanas] = useState([]);
  const [variedade, setVariedade] = useState("all");
  const [cultura, setCultura] = useState("all");
  const [modalSetor, setModalSetor] = useState(null);
  const [dados, setDados] = useState({ colheitas: [], descartes: [] });
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState("");
  const [cache, setCache] = useState(false);
  const pedido = useRef(0);
  const origemDialogo = useRef(null);

  const carregar = useCallback(async () => {
    const id = ++pedido.current;
    setCarregando(true);
    setErro("");
    try {
      // Somente leitura da base completa. Filtros e detalhamento são locais.
      const [colheitas, descartes] = await Promise.all([colheitasAPI.listAll(), descartesAPI.listAll()]);
      if (id !== pedido.current) return;
      if (!Array.isArray(colheitas) || !Array.isArray(descartes)) throw new Error("A consulta não retornou uma base completa válida.");
      setDados({ colheitas, descartes });
      setCache(["cache_colheitas_completo_todos", "cache_descartes_completo_todos"].some((chave) => obterStatusLeitura(chave)?.origem === "cache"));
    } catch (e) {
      if (id === pedido.current) setErro(e?.message || "Não foi possível carregar a base completa. Conecte-se e tente novamente.");
    } finally {
      if (id === pedido.current) setCarregando(false);
    }
  }, []);

  useEffect(() => {
    carregar();
    return () => { pedido.current += 1; };
  }, [carregar]);

  const filtros = useMemo(() => ({ ano: Number(ano), mes, semanas, setor: "all", variedade, cultura }), [ano, mes, semanas, variedade, cultura]);
  const analise = useMemo(() => construirResumoArea5({ ...dados, filtros, areas: AREAS_CONFIRMADAS }), [dados, filtros]);
  const detalhes = useMemo(() => modalSetor ? construirResumoArea5({ ...dados, filtros: { ...filtros, setor: modalSetor }, areas: AREAS_CONFIRMADAS }) : null, [dados, filtros, modalSetor]);
  const registrosArea5 = useMemo(() => [...dados.colheitas, ...dados.descartes].filter(isArea5Registro), [dados]);
  const variedades = useMemo(() => [...new Set(registrosArea5.filter((r) => cultura === "all" || classificarCultura(r) === cultura).map((r) => nomeCanonicamenteNormalizado(r.variedade)).filter(Boolean))].sort((a, b) => a.localeCompare(b, "pt-BR")), [registrosArea5, cultura]);
  const semanasDisponiveis = useMemo(() => [...new Set(registrosArea5.map((r) => moment(r.data_colheita || r.data_descarte, "YYYY-MM-DD", true)).filter((d) => d.isValid() && d.year() === Number(ano) && (mes === "all" || d.month() + 1 === Number(mes))).map((d) => d.isoWeek()))].sort((a, b) => a - b), [registrosArea5, ano, mes]);
  const conhecidos = analise.porSetor.filter((linha) => SETORES_AREA5.includes(linha.setor));
  const naoMapeados = analise.porSetor.filter((linha) => !SETORES_AREA5.includes(linha.setor));
  const setoresComMovimento = conhecidos.filter(temMovimento).length;
  const disponivel = !carregando && !erro;
  const periodo = `${mes === "all" ? "Todos os meses" : MESES[Number(mes) - 1]} de ${ano}${semanas.length ? ` · semanas ${semanas.join(", ")}` : ""}`;
  const ultimaColheita = modalSetor ? analise.porSetor.find((linha) => linha.setor === modalSetor)?.ultima_colheita : null;

  const abrirSetor = (setor) => {
    if (!disponivel) return;
    origemDialogo.current = document.activeElement;
    setModalSetor(setor);
  };
  const limparFiltros = () => { setMes("all"); setSemanas([]); setVariedade("all"); setCultura("all"); };

  return <div className="mx-auto w-full min-w-0 max-w-7xl space-y-6 p-4 md:p-6 lg:p-8">
    <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-start"><div><h1 className="flex items-center gap-3 text-2xl font-bold tracking-tight"><MapPinned className="h-7 w-7 text-primary" />Área 5</h1><p className="mt-1 text-sm text-muted-foreground">Mapa e produção por setor</p></div><div className="flex flex-wrap gap-2"><button type="button" onClick={carregar} disabled={carregando} className="flex min-h-10 items-center gap-2 rounded-lg border bg-background px-3 text-sm disabled:opacity-50"><RefreshCw className={`h-4 w-4 ${carregando ? "animate-spin" : ""}`} />Atualizar dados</button><Link to="/dados-colheita" className="flex min-h-10 items-center gap-2 rounded-lg bg-primary px-3 text-sm font-semibold text-primary-foreground">Relatório e Excel<ArrowUpRight className="h-4 w-4" /></Link></div></div>

    <Card className="border-primary/20 bg-primary/[0.03] shadow-sm"><CardContent className="grid gap-3 p-4 sm:grid-cols-2 xl:grid-cols-5">
      <div><label htmlFor="area5-ano" className="mb-1 block text-xs font-medium text-muted-foreground">Ano</label><input id="area5-ano" aria-label="Ano da Área 5" type="number" min="2000" max="2100" value={textoAno} onChange={(e) => { const valor = e.target.value; setTextoAno(valor); if (/^\d{4}$/.test(valor) && Number(valor) >= 2000 && Number(valor) <= 2100) { setAno(valor); setSemanas([]); } }} onBlur={() => setTextoAno(ano)} onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} className="h-10 w-full rounded-md border bg-background px-3 text-sm" /></div>
      <Filtro titulo="Mês" valor={mes} onChange={(valor) => { setMes(valor); setSemanas([]); }} opcoes={[["all", "Todos os meses"], ...MESES.map((nome, i) => [String(i + 1), nome])]} />
      <div className="min-w-0"><p className="mb-1 text-xs font-medium text-muted-foreground">Semanas (seleção múltipla)</p><details className="relative"><summary aria-label="Selecionar semanas da Área 5" className="flex min-h-10 cursor-pointer items-center rounded-md border bg-background px-3 py-2 text-sm">{semanas.length ? `Semanas ${semanas.join(", ")}` : "Todas as semanas"}</summary><div className="absolute z-30 mt-1 max-h-64 w-full min-w-[180px] overflow-y-auto rounded-md border bg-popover p-2 shadow-lg"><button type="button" className="mb-1 min-h-9 px-2 text-xs font-medium text-primary" onClick={() => setSemanas([])}>Limpar seleção</button>{semanasDisponiveis.map((semana) => <label key={semana} className="flex min-h-10 cursor-pointer items-center gap-2 rounded px-2 py-2 text-sm hover:bg-muted"><input type="checkbox" aria-label={`Semana ${semana}`} checked={semanas.includes(semana)} onChange={() => setSemanas((antes) => antes.includes(semana) ? antes.filter((v) => v !== semana) : [...antes, semana].sort((a, b) => a - b))} />Semana {semana}</label>)}{!semanasDisponiveis.length && <p className="p-2 text-xs text-muted-foreground">{carregando ? "Carregando semanas..." : erro ? "Semanas indisponíveis: atualize os dados." : "Sem lançamentos neste ano e mês."}</p>}</div></details></div>
      <Filtro titulo="Variedade" valor={variedade} onChange={setVariedade} opcoes={[["all", "Todas as variedades"], ...variedades.map((nome) => [nome, nome])]} />
      <Filtro titulo="Cultura" valor={cultura} onChange={(valor) => { setCultura(valor); setVariedade("all"); }} opcoes={[["all", "Todas as culturas"], ...CULTURAS_COLHEITA.map((item) => [item.value, item.label])]} />
      <div className="flex flex-wrap items-center justify-between gap-2 sm:col-span-2 xl:col-span-5"><p className="flex items-center gap-2 text-xs text-muted-foreground"><CalendarDays className="h-4 w-4 shrink-0" />{periodo} · todos os setores</p><button type="button" onClick={limparFiltros} className="min-h-9 text-xs font-semibold text-primary">Limpar filtros</button></div>
    </CardContent></Card>

    {erro && <div role="alert" className="flex gap-2 rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive"><AlertTriangle className="h-5 w-5 shrink-0" /><div><p className="font-semibold">Dados indisponíveis</p><p className="mt-1">{erro}</p><p className="mt-1">Os indicadores não serão apresentados como zero. Atualize os dados com conexão.</p></div></div>}
    {cache && !erro && <div role="status" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">Uma ou mais consultas usam a última base completa salva neste dispositivo. Os filtros são aplicados a essa base. Conecte-se e atualize para incluir novos lançamentos. A disponibilidade offline da imagem depende do cache local do navegador.</div>}
    {carregando && <div role="status" className="flex items-center gap-3 rounded-xl border p-4 text-sm text-muted-foreground"><RefreshCw className="h-4 w-4 animate-spin" />Carregando a base completa de colheitas e descartes...</div>}

    {disponivel && <>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4"><Indicador icon={Scissors} titulo="Hastes colhidas" valor={n(analise.resumo.hastes_colhidas)} detalhe={`${n(analise.resumo.registros_colheita)} lançamentos · toda a Área 5 no filtro`} /><Indicador icon={Trash2} titulo="Hastes descartadas" valor={n(analise.resumo.hastes_descartadas)} detalhe={`${n(analise.resumo.registros_descarte)} lançamentos · toda a Área 5 no filtro`} /><Indicador icon={MapPinned} titulo="Setores com movimento" valor={`${setoresComMovimento} / ${SETORES_AREA5.length}`} detalhe="Setores do mapa com hastes colhidas ou descartadas" /><Indicador icon={Ruler} titulo="Produtividade" valor={produtividadeFormatada(analise.resumo.produtividade_m2)} detalhe="Hastes/m² depende da área confirmada de cada setor" pequeno={analise.resumo.produtividade_m2 == null} /></div>
      {!analise.resumo.registros_colheita && !analise.resumo.registros_descarte && <div role="status" className="rounded-lg border bg-muted/30 p-4 text-sm text-muted-foreground">Nenhuma colheita ou descarte da Área 5 para estes filtros. O mapa e os 12 setores continuam disponíveis; experimente outro período.</div>}
      {naoMapeados.length > 0 && <div role="status" className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900"><AlertTriangle className="h-5 w-5 shrink-0" /><p>Há lançamentos sem setor identificado ou com local não reconhecido. Seus volumes permanecem no total e nas linhas adicionais do comparativo, sem atribuir um pino aleatório no mapa.</p></div>}
    </>}

    <Card className="min-w-0 shadow-sm"><CardHeader className="p-4 pb-3 md:p-6 md:pb-3"><CardTitle className="text-base">Mapa da Área 5</CardTitle></CardHeader><CardContent className="min-w-0 p-3 pt-0 md:p-6 md:pt-0"><MapaArea5 porSetor={disponivel ? analise.porSetor : []} setorSelecionado={modalSetor} onSelecionar={abrirSetor} indisponivel={!disponivel} /></CardContent></Card>

    {disponivel && <Card className="min-w-0 shadow-sm"><CardHeader><CardTitle className="text-base">Comparativo por setor</CardTitle><p className="text-xs leading-relaxed text-muted-foreground">Todos os 12 setores do mapa, no período e variedade selecionados. Abrir um detalhe não altera os totais desta página. A área em m² aguarda informação confirmada.</p></CardHeader><CardContent><div className="overflow-x-auto"><table className="w-full text-sm"><caption className="sr-only">Comparativo de produção de todos os setores da Área 5</caption><thead><tr className="border-b text-xs text-muted-foreground"><th scope="col" className="px-3 py-3 text-left">Setor</th><th scope="col" className="whitespace-nowrap px-3 py-3 text-right">Hastes colhidas</th><th scope="col" className="px-3 py-3 text-right">Descartadas</th><th scope="col" className="whitespace-nowrap px-3 py-3 text-right">Área (m²)</th><th scope="col" className="whitespace-nowrap px-3 py-3 text-right">Hastes/m²</th><th scope="col" className="px-3 py-3 text-right">Detalhes</th></tr></thead><tbody>{[...conhecidos, ...naoMapeados].map((linha) => <tr key={linha.setor} className={`border-b last:border-0 hover:bg-muted/30 ${SETORES_AREA5.includes(linha.setor) ? "" : "bg-amber-50/50"}`}><th scope="row" className="whitespace-nowrap px-3 py-3 text-left font-medium">{linha.setor}{!SETORES_AREA5.includes(linha.setor) && <span className="mt-1 block text-xs font-normal text-amber-800">Sem posição no mapa</span>}</th><td className="px-3 py-3 text-right tabular-nums">{n(linha.hastes_colhidas)}</td><td className="px-3 py-3 text-right tabular-nums">{n(linha.hastes_descartadas)}</td><td className="whitespace-nowrap px-3 py-3 text-right text-xs text-muted-foreground">{linha.area_m2 == null ? "Aguardando" : n(linha.area_m2, 2)}</td><td className="whitespace-nowrap px-3 py-3 text-right text-xs text-muted-foreground">{linha.produtividade_m2 == null ? "Aguardando área" : n(linha.produtividade_m2, 2)}</td><td className="px-3 py-2 text-right"><button type="button" aria-label={`Detalhar ${linha.setor}`} aria-haspopup="dialog" onClick={() => abrirSetor(linha.setor)} className="min-h-11 whitespace-nowrap rounded-md border px-3 text-xs font-semibold text-primary hover:bg-primary/5">Ver detalhe</button></td></tr>)}</tbody></table></div></CardContent></Card>}

    <p className="text-xs leading-relaxed text-muted-foreground">Consulta somente de colheitas e descartes; nenhum cadastro é alterado. O link “Relatório e Excel” abre o relatório existente, com seus próprios filtros.</p>

    <Dialog open={!!modalSetor} onOpenChange={(aberto) => { if (!aberto) setModalSetor(null); }}><DialogContent className="max-h-[90dvh] w-[calc(100%-2rem)] max-w-3xl overflow-y-auto rounded-xl p-4 sm:p-6" onCloseAutoFocus={(e) => { e.preventDefault(); origemDialogo.current?.focus(); }}><DialogHeader className="pr-7"><DialogTitle className="text-xl">{modalSetor || "Setor da Área 5"}</DialogTitle><DialogDescription>{periodo} · {variedade === "all" ? "Todas as variedades" : variedade} · {cultura === "all" ? "Todas as culturas" : nomeCultura(cultura)}. Dados somente deste setor.</DialogDescription></DialogHeader>
      {detalhes && disponivel && <div className="min-w-0 space-y-5">
        <div className="grid gap-3 sm:grid-cols-2"><Indicador icon={Scissors} titulo="Hastes colhidas" valor={n(detalhes.resumo.hastes_colhidas)} detalhe={`${n(detalhes.resumo.registros_colheita)} lançamentos neste setor`} /><Indicador icon={Trash2} titulo="Hastes descartadas" valor={n(detalhes.resumo.hastes_descartadas)} detalhe={`${n(detalhes.resumo.registros_descarte)} lançamentos neste setor`} /><Indicador icon={Ruler} titulo="Área do setor" valor={areaFormatada(detalhes.resumo.area_m2)} detalhe="Não estimada pela imagem ou pelo volume colhido" pequeno /><Indicador icon={Ruler} titulo="Produtividade do setor" valor={produtividadeFormatada(detalhes.resumo.produtividade_m2)} detalhe="Hastes colhidas ÷ área confirmada em m²" pequeno /></div>
        <div className="space-y-1 rounded-lg border bg-muted/30 p-3 text-xs leading-relaxed text-muted-foreground"><p><strong className="text-foreground">Aproveitamento:</strong> {formatarPercentual(detalhes.resumo.aproveitamento_pct)} · hastes colhidas ÷ (colhidas + descartadas).</p><p>Não é percentual colhido/plantado. Sem hastes processadas, o percentual fica indisponível.</p><p><strong className="text-foreground">Última colheita no filtro:</strong> {ultimaColheita ? moment(ultimaColheita).format("DD/MM/YYYY") : "Sem colheita registrada"}.</p></div>
        <section className="min-w-0 space-y-3" aria-labelledby="area5-variedades"><h2 id="area5-variedades" className="text-sm font-semibold">Produção por variedade</h2><TabelaVariedades linhas={detalhes.porVariedade} /></section>
        <section className="min-w-0 space-y-3" aria-labelledby="area5-semanal"><h2 id="area5-semanal" className="text-sm font-semibold">Produção semanal do setor</h2><GraficoSemanal dados={detalhes.porSemana} /></section>
      </div>}
      {!disponivel && <p role="status" className="py-6 text-sm text-muted-foreground">{erro ? "Dados indisponíveis. Feche este detalhe e atualize os dados." : "Atualizando a base completa..."}</p>}
    </DialogContent></Dialog>
  </div>;
}
