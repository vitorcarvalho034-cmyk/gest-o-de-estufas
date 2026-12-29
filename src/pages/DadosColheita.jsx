import { useEffect, useMemo, useRef, useState } from "react";
import moment from "moment";
import { BarChart3, Download, RefreshCw, AlertTriangle, Scissors, Trash2, Ruler, CalendarDays } from "lucide-react";
import { BarChart, Bar, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis, LineChart, Line, Legend } from "recharts";
import { toast } from "sonner";
import { colheitasAPI, descartesAPI, plantiosAPI, obterStatusLeitura } from "@/api/supabaseClient";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { CULTURAS_COLHEITA, AREA_M2_POR_CANTEIRO, construirAnaliseColheita, construirCiclosPrimeiraColheita, formatarNumero, formatarPercentual, classificarCultura, nomeCanonicamenteNormalizado, nomeCultura, origemRegistro } from "@/lib/dadosColheita";
import { LOCAIS_AREA5, getHastesColheita } from "@/lib/colheitaHastes";
import { exportarDadosColheitaExcel } from "@/lib/exportarDadosColheitaExcel";
import { construirProdutividadePorPe } from "@/lib/produtividadePorPe";

const n = (v, casas = 0) => v == null ? "—" : formatarNumero(v, typeof casas === "number" ? casas : 0);
const pct = formatarPercentual;
function Indicador({ icon: Icon, titulo, valor, detalhe }) {
  return <Card><CardContent className="p-4"><div className="flex items-start justify-between gap-3"><div><p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{titulo}</p><p className="mt-1 text-2xl font-bold">{valor}</p><p className="mt-1 text-xs text-muted-foreground">{detalhe}</p></div><Icon className="h-5 w-5 shrink-0 text-primary" /></div></CardContent></Card>;
}
function Filtro({ titulo, valor, onChange, opcoes }) {
  return <div><p className="mb-1 text-xs font-medium text-muted-foreground">{titulo}</p><Select value={valor} onValueChange={onChange}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{opcoes.map(([value, label]) => <SelectItem key={value} value={String(value)}>{label}</SelectItem>)}</SelectContent></Select></div>;
}
function Tabela({ titulo, detalhe, colunas, linhas, vazio = "Nenhum registro para estes filtros." }) {
  const [ordem, setOrdem] = useState({ campo: null, asc: true });
  const [pagina, setPagina] = useState(0);
  useEffect(() => setPagina(0), [linhas]);
  const ordenadas = useMemo(() => [...linhas].sort((a, b) => {
    if (!ordem.campo) return 0;
    const x = a[ordem.campo], y = b[ordem.campo];
    if (x == null) return y == null ? 0 : 1;
    if (y == null) return -1;
    return (typeof x === "number" ? x - y : String(x).localeCompare(String(y), "pt-BR")) * (ordem.asc ? 1 : -1);
  }), [linhas, ordem]);
  const paginas = Math.max(1, Math.ceil(linhas.length / 50));
  return <Card><CardHeader><CardTitle className="text-base">{titulo}</CardTitle>{detalhe && <p className="text-xs text-muted-foreground">{detalhe}</p>}</CardHeader><CardContent><div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr className="border-b text-xs text-muted-foreground">{colunas.map((c) => <th key={c.key} className={`whitespace-nowrap px-3 py-3 ${c.numeric ? "text-right" : "text-left"}`}><button type="button" onClick={() => { setPagina(0); setOrdem({ campo: c.key, asc: ordem.campo === c.key ? !ordem.asc : true }); }}>{c.label}{ordem.campo === c.key ? ordem.asc ? " ↑" : " ↓" : " ↕"}</button></th>)}</tr></thead><tbody>{ordenadas.slice(pagina * 50, (pagina + 1) * 50).map((linha, i) => <tr key={linha.id || linha.chave || i} className="border-b hover:bg-muted/30">{colunas.map((c) => <td key={c.key} className={`px-3 py-3 ${c.numeric ? "text-right tabular-nums" : "text-left"}`}>{c.format ? c.format(linha[c.key], linha) : linha[c.key] ?? "—"}</td>)}</tr>)}{!linhas.length && <tr><td colSpan={colunas.length} className="py-10 text-center text-muted-foreground">{vazio}</td></tr>}</tbody></table></div>{linhas.length > 50 && <div className="mt-3 flex items-center justify-between text-xs"><span>{n(linhas.length)} linhas · página {pagina + 1} de {paginas} · Excel exporta todas</span><div className="space-x-3"><button disabled={!pagina} onClick={() => setPagina(pagina - 1)}>Anterior</button><button disabled={pagina >= paginas - 1} onClick={() => setPagina(pagina + 1)}>Próxima</button></div></div>}</CardContent></Card>;
}
const volumeCols = [
  { key: "hastes_colhidas", label: "Hastes colhidas", numeric: true, format: n },
  { key: "hastes_descartadas", label: "Descartadas", numeric: true, format: n },
  { key: "plantado", label: "Plantado associado", numeric: true, format: n },
  { key: "colhido_plantado_pct", label: "Colhido / plantado", numeric: true, format: pct },
  { key: "produtividade_m2", label: "Hastes/m² (cris.)", numeric: true, format: (v) => n(v, 2) },
  { key: "descarte_pct", label: "Taxa de descarte", numeric: true, format: pct },
];
function GraficoVolume({ dados, eixo, titulo }) {
  return <Card><CardHeader><CardTitle className="text-base">{titulo}</CardTitle></CardHeader><CardContent><ResponsiveContainer width="100%" height={300}><LineChart data={dados}><CartesianGrid strokeDasharray="3 3" /><XAxis dataKey={eixo} tick={{ fontSize: 11 }} /><YAxis tick={{ fontSize: 11 }} /><Tooltip formatter={(v, nome) => [n(v), nome]} /><Legend /><Line type="monotone" dataKey="hastes_colhidas" name="Hastes colhidas" stroke="#15803d" strokeWidth={3} /><Line type="monotone" dataKey="hastes_descartadas" name="Hastes descartadas" stroke="#dc2626" strokeWidth={2} /></LineChart></ResponsiveContainer></CardContent></Card>;
}
function ProdutividadePorPe({ analise }) {
  const data = (valor) => moment(valor, "YYYY-MM-DD", true).format("DD/MM/YYYY");
  return <Card className="border-primary/20"><CardContent className="p-4">
    <details>
      <summary className="cursor-pointer rounded-md text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
        <span className="font-semibold">Produtividade por pé — Estufa 2</span>
        <span className="mt-1 block text-xs text-muted-foreground">SEMANA ATUAL · {analise.semana_referencia} · {data(analise.periodo_inicio)} a {data(analise.periodo_fim)} · não é o total mensal/anual do filtro</span>
        <span className="mt-2 grid gap-2 sm:grid-cols-2">{analise.porCultura.map((item) => <span key={item.cultura} className="rounded-md bg-muted/40 px-3 py-2"><span className="font-medium">{item.nome}{item.parcial ? " · base parcial" : " · base confirmada"}</span><span className="ml-2 tabular-nums">{item.produtividade_pe == null ? "Não disponível" : `${n(item.produtividade_pe, 2)} hastes/pé na semana`}</span></span>)}</span>
        <span className="mt-2 block text-xs text-muted-foreground">{analise.disponivel ? `Base atual confirmada em ${data(analise.data_base)}. Limonium parcial: vãos B24/B25 replantados, quantidade não informada. Expandir para critérios e base por vão.` : `Motivo: ${analise.motivo} Base atual confirmada em ${data(analise.data_base)} permanece consultável ao expandir, sem aplicação retroativa.`}</span>
      </summary>
      <div className="mt-4 space-y-3 border-t pt-3 text-sm">
        {!analise.disponivel && <p role="status" className="rounded-md border border-amber-300 bg-amber-50 p-3 text-amber-900">Produtividade indisponível: {analise.motivo} A base atual permanece consultável; não é aplicada ao histórico.</p>}
        <p className="text-xs text-muted-foreground">Somente a semana atual, Estufa 2, Statice e Limonium, mesmo com todas as estufas selecionadas. Outras estufas não compõem esta taxa nem sua cobertura; seus volumes permanecem nas tabelas e indicadores do relatório. Hastes/pé usa as hastes dos vãos com quantidade confirmada, não as hastes totais quando a base é parcial. Não há cálculo por variedade, por ciclo, por local da Área 5 nem aplicação retroativa desta base a meses ou anos inteiros.</p>
        <div className="grid gap-3 sm:grid-cols-2">{analise.porCultura.map((item) => <div key={item.cultura} className="rounded-md border p-3"><p className="font-medium">{item.nome} · lado {item.lado}{item.parcial ? " · parcial" : ""}</p><p className="mt-1 text-xs text-muted-foreground">{n(item.pes_confirmados)} pés atuais confirmados · {n(item.vaos_confirmados)} vãos com quantidade · {n(item.vaos_pendentes)} sem quantidade</p><p className="mt-1 text-xs text-muted-foreground">Semana atual: {n(item.hastes_com_base)} hastes com base · {n(item.hastes_sem_base)} sem base · {n(item.hastes_totais)} no total · cobertura {pct(item.cobertura_pct)}</p></div>)}</div>
        <div className="overflow-x-auto"><table className="w-full text-xs"><caption className="mb-2 text-left font-medium">Base atual por vão · {n(analise.porVao.length)} locais · quantidade não informada não significa zero</caption><thead><tr className="border-b text-muted-foreground"><th scope="col" className="px-2 py-2 text-left">Cultura</th><th scope="col" className="px-2 py-2 text-left">Estufa / lado / vão</th><th scope="col" className="px-2 py-2 text-right">Pés atuais</th><th scope="col" className="px-2 py-2 text-left">Variedade de referência da base</th><th scope="col" className="px-2 py-2 text-right">Hastes na semana atual</th><th scope="col" className="px-2 py-2 text-right">Hastes/pé na semana</th><th scope="col" className="px-2 py-2 text-left">Situação</th></tr></thead><tbody>{analise.porVao.map((item) => <tr key={`${item.cultura}-${item.estufa}-${item.lado}-${item.vao}`} className="border-b"><td className="px-2 py-2">{item.nome}</td><td className="whitespace-nowrap px-2 py-2">E{item.estufa} · {item.lado} · V{item.vao}</td><td className="px-2 py-2 text-right tabular-nums">{item.quantidade == null ? "Não informada" : n(item.quantidade)}</td><td className="px-2 py-2">{item.variedade_referencia || "—"}</td><td className="px-2 py-2 text-right tabular-nums">{n(item.hastes_colhidas)}</td><td className="px-2 py-2 text-right tabular-nums">{n(item.produtividade_pe, 2)}</td><td className="px-2 py-2">{item.situacao}</td></tr>)}</tbody></table></div>
      </div>
    </details>
  </CardContent></Card>;
}
export default function DadosColheita() {
  const [ano, setAno] = useState(String(moment().year()));
  const [textoAno, setTextoAno] = useState(String(moment().year()));
  const [semanas, setSemanas] = useState([]);
  const [mes, setMes] = useState("all");
  const [estufa, setEstufa] = useState("all");
  const [local, setLocal] = useState("all");
  const [cultura, setCultura] = useState("all");
  const [variedade, setVariedade] = useState("all");
  const [ciclo, setCiclo] = useState("all");
  const [dados, setDados] = useState({ colheitas: [], descartes: [], plantios: [] });
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState("");
  const [cache, setCache] = useState(false);
  const [exportando, setExportando] = useState(false);
  const [ranking, setRanking] = useState("colhido_plantado_pct");
  const pedido = useRef(0);
  const carregar = async () => {
    const id = ++pedido.current;
    setCarregando(true); setErro("");
    try {
      // O histórico anterior identifica a primeira colheita real, mesmo quando o
      // relatório consulta outro ano. Os filtros são aplicados no motor.
      // A base auditável preserva campos originais; o motor calcula as hastes.
      const [colheitas, descartes, plantios] = await Promise.all([colheitasAPI.listAllRaw(), descartesAPI.listAll(), plantiosAPI.listAll()]);
      if (id !== pedido.current) return;
      setDados({ colheitas, descartes, plantios });
      setCache(["cache_colheitas_completo_todos", "cache_descartes_completo_todos", "cache_plantios_completo_todos"].some((chave) => obterStatusLeitura(chave)?.origem === "cache"));
    } catch (e) { if (id === pedido.current) setErro(`Não foi possível carregar a base completa. ${e.message || ""} Tente novamente com conexão.`); }
    finally { if (id === pedido.current) setCarregando(false); }
  };
  useEffect(() => { carregar(); return () => { pedido.current += 1; }; }, []);
  const filtros = useMemo(() => ({ ano: Number(ano), semana: semanas, mes, estufa, local, variedade, cultura, ciclo }), [ano, semanas, mes, estufa, local, variedade, cultura, ciclo]);
  const analise = useMemo(() => construirAnaliseColheita(dados.colheitas, dados.descartes, filtros, dados.plantios), [dados, filtros]);
  const dataReferencia = moment().format("YYYY-MM-DD");
  const analisePorPe = useMemo(() => construirProdutividadePorPe(dados.colheitas, { dataReferencia, filtros }), [dados.colheitas, dataReferencia, filtros]);
  const ciclosMedia = useMemo(() => construirCiclosPrimeiraColheita(dados.plantios, dados.colheitas, filtros), [dados, filtros]);
  const variedades = useMemo(() => [...new Set([...dados.colheitas, ...dados.descartes].filter((r) => (cultura === "all" || classificarCultura(r) === cultura) && (estufa === "all" || Number(r.estufa) === Number(estufa))).map((r) => nomeCanonicamenteNormalizado(r.variedade)).filter(Boolean))].sort((a, b) => a.localeCompare(b, "pt-BR")), [dados, cultura, estufa]);
  const semanasDisponiveis = useMemo(() => [...new Set([...dados.colheitas, ...dados.descartes].map((r) => moment(r.data_colheita || r.data_descarte, "YYYY-MM-DD", true)).filter((d) => d.isValid() && d.year() === Number(ano)).map((d) => d.isoWeek()))].sort((a, b) => a - b), [dados, ano]);
  const resumo = analise.resumo;
  const mediaDias = ciclosMedia.ciclos.length ? ciclosMedia.ciclos.reduce((s, c) => s + c.dias, 0) / ciclosMedia.ciclos.length : null;
  const top = [...analise.porVariedade].filter((r) => r[ranking] != null).sort((a, b) => b[ranking] - a[ranking]).slice(0, 12).map((r) => ({ ...r, nomeCurto: r.variedade.length > 20 ? `${r.variedade.slice(0, 20)}…` : r.variedade }));
  const naoClassificados = analise.validacoes.colheitas_nao_classificadas.length + analise.validacoes.descartes_nao_classificados.length;
  const basesColheitas = useMemo(() => analise.bases.colheitas.map((r) => ({ ...r, cultura: classificarCultura(r), origem: origemRegistro(r), hastes_calculadas: getHastesColheita(r) })), [analise]);
  const exportar = async () => {
    if (erro || carregando) return;
    if (!resumo.registros_colheita && !resumo.registros_descarte && !naoClassificados && !analisePorPe.porVao.length) { toast.warning("Sem dados para exportar neste filtro."); return; }
    setExportando(true);
    try { await exportarDadosColheitaExcel({ ...analise, ciclosPrimeiraColheita: ciclosMedia, analisePorPe }); toast.success("Excel completo gerado"); }
    catch (e) { console.error(e); toast.error("Não foi possível gerar o Excel."); }
    finally { setExportando(false); }
  };
  const limpar = () => { setSemanas([]); setMes("all"); setEstufa("all"); setLocal("all"); setCultura("all"); setVariedade("all"); setCiclo("all"); };
  return <div className="mx-auto max-w-7xl space-y-6 p-4 md:p-6 lg:p-8">
    <div className="flex flex-col justify-between gap-4 md:flex-row"><div><h1 className="flex items-center gap-3 text-2xl font-bold"><BarChart3 className="h-7 w-7 text-primary" />Colheita e Produtividade</h1><p className="mt-1 text-sm text-muted-foreground">Todas as culturas, produção semanal e mensal, ciclos e origens em uma única área.</p></div><div className="flex gap-2"><button onClick={carregar} disabled={carregando} className="flex h-10 items-center gap-2 rounded-lg border px-3 text-sm disabled:opacity-50"><RefreshCw className={`h-4 w-4 ${carregando ? "animate-spin" : ""}`} />Atualizar dados</button><button onClick={exportar} disabled={carregando || exportando || !!erro} className="flex h-10 items-center gap-2 rounded-lg bg-primary px-3 text-sm font-semibold text-primary-foreground disabled:opacity-50"><Download className="h-4 w-4" />{exportando ? "Gerando..." : "Exportar Excel"}</button></div></div>
    <Card className="border-primary/20"><CardContent className="grid gap-3 p-4 sm:grid-cols-2 xl:grid-cols-4">
      <div><p className="mb-1 text-xs font-medium text-muted-foreground">Ano</p><input aria-label="Ano do relatório" type="number" min="2000" max="2100" value={textoAno} onChange={(e) => { const v = e.target.value; setTextoAno(v); if (/^\d{4}$/.test(v) && Number(v) >= 2000 && Number(v) <= 2100) { setAno(v); setSemanas([]); setCiclo("all"); } }} onBlur={() => setTextoAno(ano)} onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} className="h-10 w-full rounded-md border bg-background px-3 text-sm" /></div>
      <div><p className="mb-1 text-xs font-medium text-muted-foreground">Semanas (seleção múltipla)</p><details className="relative"><summary className="flex h-10 cursor-pointer items-center rounded-md border px-3 text-sm">{semanas.length ? `Semanas ${semanas.join(", ")}` : "Todas as semanas"}</summary><div className="absolute z-30 mt-1 max-h-64 w-full overflow-auto rounded-md border bg-popover p-2 shadow-lg"><button className="mb-2 px-2 text-xs text-primary" onClick={() => { setSemanas([]); setCiclo("all"); }}>Limpar seleção</button>{semanasDisponiveis.map((s) => <label key={s} className="flex cursor-pointer items-center gap-2 rounded px-2 py-2 text-sm hover:bg-muted"><input type="checkbox" checked={semanas.includes(s)} onChange={() => { setSemanas((prev) => prev.includes(s) ? prev.filter((v) => v !== s) : [...prev, s].sort((a, b) => a - b)); setCiclo("all"); }} />Semana {s}</label>)}</div></details></div>
      <Filtro titulo="Mês" valor={mes} onChange={(v) => { setMes(v); setCiclo("all"); }} opcoes={[["all", "Todos os meses"], ...Array.from({ length: 12 }, (_, i) => [String(i + 1), moment().month(i).locale("pt-br").format("MMMM")])]} />
      <Filtro titulo="Cultura" valor={cultura} onChange={(v) => { setCultura(v); setVariedade("all"); setCiclo("all"); }} opcoes={[["all", "Todas as culturas"], ...CULTURAS_COLHEITA.map((r) => [r.value, r.label])]} />
      <Filtro titulo="Estufa / área" valor={estufa} onChange={(v) => { setEstufa(v); setLocal("all"); setVariedade("all"); setCiclo("all"); }} opcoes={[["all", "Todas as origens"], ...[1, 2, 3, 4].map((v) => [String(v), `Estufa ${v}`]), ["5", "Área 5"]]} />
      <Filtro titulo="Local da Área 5" valor={local} onChange={(v) => { setLocal(v); if (v !== "all") setEstufa("5"); setCiclo("all"); }} opcoes={[["all", "Todos os locais"], ...LOCAIS_AREA5.map((v) => [v, v]), ["Local não informado", "Local não informado"]]} />
      <Filtro titulo="Variedade" valor={variedade} onChange={(v) => { setVariedade(v); setCiclo("all"); }} opcoes={[["all", "Todas as variedades"], ...variedades.map((v) => [v, v])]} />
      <Filtro titulo="Ciclo de plantio (Crisântemo / Girassol)" valor={ciclo} onChange={setCiclo} opcoes={[["all", "Todos os ciclos"], ...analise.ciclosDisponiveis.map((c) => [c.id, `E${c.estufa} ${c.lado} V${c.vao} C${c.canteiro} · ${moment(c.data_plantio).format("DD/MM/YY")} · ${c.variedade}`])]} />
      <button onClick={limpar} className="text-left text-xs font-medium text-primary">Limpar filtros</button>
    </CardContent></Card>
    {erro && <div role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">{erro} Os dados anteriores não serão tratados como dados deste filtro.</div>}
    {cache && !erro && <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">Consulta usando a última base completa salva neste dispositivo. Conecte-se e atualize para incluir novos lançamentos.</div>}
    {carregando ? <div className="flex h-48 items-center justify-center text-sm text-muted-foreground">Carregando a base completa...</div> : !erro && <>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4"><Indicador icon={Scissors} titulo="Hastes colhidas" valor={n(resumo.hastes_colhidas)} detalhe={`${n(resumo.registros_colheita)} lançamentos · ${n(resumo.cestos)} cestos`} /><Indicador icon={Trash2} titulo="Taxa de descarte" valor={pct(resumo.descarte_pct)} detalhe={`${n(resumo.hastes_descartadas)} hastes · descartadas ÷ processadas`} /><Indicador icon={Ruler} titulo="Produtividade — Crisântemo" valor={resumo.produtividade_m2 == null ? "Não disponível" : `${n(resumo.produtividade_m2, 2)} h/m²`} detalhe="Somente hastes e área de ciclos associados" /><Indicador icon={CalendarDays} titulo="Ciclo médio até 1ª colheita" valor={mediaDias == null ? "Não disponível" : `${n(mediaDias / 7, 1)} sem.`} detalhe={`${mediaDias == null ? "Sem ciclo associado" : `${n(mediaDias, 1)} dias · ${n(ciclosMedia.ciclos.length)} ciclos`}`} /></div>
      <ProdutividadePorPe analise={analisePorPe} />
      <div className="rounded-lg border bg-muted/30 p-4 text-sm text-muted-foreground">Statice e Limonium: produção contínua em hastes; base atual de pés da Estufa 2 confirmada em 23/12/2026, parcial para Limonium e válida somente para a semana atual, sem cálculo por variedade. Área 5: volume por origem; m² aguarda cadastro. Colhido/plantado usa somente plantios associados às colheitas, não o total histórico da fazenda.</div>
      {(naoClassificados > 0 || analise.validacoes.colheitas_sem_plantio.length > 0) && <div className="flex gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900"><AlertTriangle className="h-5 w-5 shrink-0" /><span>{n(naoClassificados)} registros sem cultura reconhecida e {n(analise.validacoes.colheitas_sem_plantio.length)} colheitas sem plantio associado. Os volumes conhecidos permanecem; esses registros não recebem produtividade inventada. Detalhes no Excel.</span></div>}
      <Tabs defaultValue="variedades" className="space-y-5"><TabsList className="h-auto flex-wrap justify-start gap-1"><TabsTrigger value="variedades">Por variedade</TabsTrigger><TabsTrigger value="semanal">Semanal</TabsTrigger><TabsTrigger value="mensal">Mensal</TabsTrigger><TabsTrigger value="origens">Origens / Área 5</TabsTrigger><TabsTrigger value="dias">Por dia</TabsTrigger><TabsTrigger value="ciclos">Ciclos</TabsTrigger><TabsTrigger value="bases">Base de colheitas</TabsTrigger><TabsTrigger value="criterios">Critérios</TabsTrigger></TabsList>
        <TabsContent value="variedades" className="space-y-5"><Card><CardHeader><div className="flex flex-col justify-between gap-3 sm:flex-row"><CardTitle className="text-base">Comparativo de variedades</CardTitle><div className="sm:w-64"><Filtro titulo="Medida do ranking" valor={ranking} onChange={setRanking} opcoes={[["colhido_plantado_pct", "Colhido / plantado (%)"], ["hastes_colhidas", "Volume em hastes"], ["produtividade_m2", "Hastes/m² — Crisântemo"]]} /></div></div></CardHeader><CardContent>{top.length ? <ResponsiveContainer width="100%" height={330}><BarChart data={top} layout="vertical" margin={{ left: 15 }}><CartesianGrid strokeDasharray="3 3" /><XAxis type="number" /><YAxis type="category" dataKey="nomeCurto" width={130} tick={{ fontSize: 11 }} /><Tooltip formatter={(v) => ranking === "colhido_plantado_pct" ? pct(v) : n(v, ranking === "produtividade_m2" ? 2 : 0)} /><Bar dataKey={ranking} fill="#15803d" radius={[0, 4, 4, 0]} /></BarChart></ResponsiveContainer> : <p className="py-8 text-center text-sm text-muted-foreground">Sem dados associados para esta medida. Selecione volume em hastes para ver a produção disponível.</p>}</CardContent></Card>
          <Tabela titulo="Produção e produtividade por variedade" detalhe="Clique nos cabeçalhos para ordenar. Área é rateada pela participação registrada no plantio do canteiro; cada novo ciclo volta a compor a área analisada." linhas={analise.porVariedade} colunas={[{ key: "variedade", label: "Variedade" }, { key: "cultura", label: "Cultura", format: nomeCultura }, { key: "semanas", label: "Semanas com colheita", numeric: true, format: n }, { key: "ciclos", label: "Ciclos associados", numeric: true, format: n }, ...volumeCols, { key: "produtividade_pe", label: "Hastes/pé", numeric: true, format: (v) => n(v, 2) }, { key: "aproveitamento_pct", label: "Aproveitamento", numeric: true, format: pct }]} />
        </TabsContent>
        <TabsContent value="semanal" className="space-y-5"><GraficoVolume dados={analise.porSemana} eixo="semana" titulo="Produção semanal em hastes" /><Tabela titulo="Detalhamento semanal" detalhe="Ano-semana ISO. Os filtros por cultura, variedade e origem se aplicam ao gráfico e à tabela." linhas={analise.porSemana} colunas={[{ key: "semana", label: "Ano-semana" }, ...volumeCols]} /></TabsContent>
        <TabsContent value="mensal" className="space-y-5"><GraficoVolume dados={analise.porMes} eixo="mes" titulo="Produção mensal em hastes" /><Tabela titulo="Detalhamento mensal" linhas={analise.porMes} colunas={[{ key: "mes", label: "Mês" }, ...volumeCols, { key: "participacao_anual_pct", label: "Participação no filtro", numeric: true, format: pct }]} /></TabsContent>
        <TabsContent value="origens"><Tabela titulo="Produção por local de colheita" detalhe="A mesma variedade permanece separada por origem. Girassol da Área 5 soma à cultura Girassol, sem perder a identificação da Área 5." linhas={analise.porOrigem} colunas={[{ key: "origem", label: "Origem" }, { key: "variedade", label: "Variedade" }, { key: "cultura", label: "Cultura", format: nomeCultura }, ...volumeCols]} /></TabsContent>
        <TabsContent value="dias"><Tabela titulo="Colheita por dia da semana" detalhe={semanas.length ? `Semanas ${semanas.join(", ")}` : "Agrupa todos os dias do período filtrado; escolha semanas para comparar uma semana específica."} linhas={analise.porDiaSemana} colunas={[{ key: "nome", label: "Dia" }, { key: "hastes_colhidas", label: "Hastes", numeric: true, format: n }, { key: "registros", label: "Lançamentos", numeric: true, format: n }]} /></TabsContent>
        <TabsContent value="ciclos" className="space-y-5"><Tabela titulo="Ciclo médio por variedade" detalhe="Crisântemo e Girassol. Statice e Limonium são contínuos e não recebem este ciclo." linhas={ciclosMedia.porVariedade} colunas={[{ key: "variedade", label: "Variedade" }, { key: "ciclos_analisados", label: "Ciclos", numeric: true, format: n }, { key: "media_dias", label: "Média em dias", numeric: true, format: (v) => n(v, 1) }, { key: "media_semanas", label: "Média em semanas", numeric: true, format: (v) => n(v, 2) }, { key: "menor_ciclo", label: "Menor (dias)", numeric: true, format: n }, { key: "maior_ciclo", label: "Maior (dias)", numeric: true, format: n }]} /><Tabela titulo="Ciclos individuais" linhas={ciclosMedia.ciclos} colunas={[{ key: "variedade", label: "Variedade" }, { key: "estufa", label: "Estufa" }, { key: "lado", label: "Lado" }, { key: "vao", label: "Vão" }, { key: "canteiro", label: "Canteiro" }, { key: "data_plantio", label: "Plantio" }, { key: "data_primeira_colheita", label: "Primeira colheita" }, { key: "dias", label: "Dias", numeric: true, format: n }]} /></TabsContent>
        <TabsContent value="bases"><Tabela titulo="Base de colheitas do filtro" detalhe="Leitura somente. O Excel preserva IDs, dados originais, campos legados e todas as linhas." linhas={basesColheitas} colunas={[{ key: "data_colheita", label: "Data" }, { key: "origem", label: "Origem" }, { key: "variedade", label: "Variedade original" }, { key: "lado", label: "Lado / local" }, { key: "vao", label: "Vão" }, { key: "canteiro", label: "Canteiro" }, { key: "destino", label: "Destino" }, { key: "hastes_calculadas", label: "Hastes utilizadas", numeric: true, format: n }, { key: "id", label: "ID original" }]} /></TabsContent>
        <TabsContent value="criterios"><Card><CardHeader><CardTitle className="text-base">Critérios e limitações</CardTitle></CardHeader><CardContent className="space-y-3 text-sm text-muted-foreground"><p>Colheitas e descartes são lidos com todas as páginas, sem cortar o relatório nas primeiras 1.000 linhas. O cache offline só substitui a consulta quando existe uma base completa anteriormente salva.</p><p>Os aliases são normalizados para cálculo sem alterar os nomes originais do histórico. Girassol é uma cultura independente da estufa onde foi colhido.</p><p>Um plantio é agrupado por local e data. O próximo plantio no mesmo canteiro, mesmo de outra variedade, encerra a associação anterior. A primeira colheita deve ocorrer nesse intervalo.</p><p>Hastes/m²: somente Crisântemo com plantio associado. A área base de {n(AREA_M2_POR_CANTEIRO, 2)} m² é rateada pela proporção de mudas das variedades registradas naquele plantio; sem quantidades válidas não se calcula área. Não é medição física de ocupação parcial.</p><p>Colhido/plantado: hastes associadas ÷ quantidade dos ciclos de plantio associados. É rendimento parcial do período, não uma promessa de rendimento final do ciclo. Cada ciclo conta uma única vez, mesmo com várias colheitas.</p><p>Aproveitamento e taxa de descarte usam hastes colhidas + descartadas. Sem movimento, o percentual é exibido como “—”. Não confundir descarte sobre processado com descarte de mudas plantadas.</p><p>A base atual de pés de Statice/Limonium da Estufa 2 foi confirmada em 23/12/2026. Statice A13–A30 está plantado com quantidades confirmadas; Limonium B24/B25 foi replantado, mas segue sem quantidade informada, tornando a base parcial. Hastes/pé considera somente a semana atual e os vãos com quantidade confirmada; não é retroativo, não representa o total mensal/anual e não é calculado por variedade. Filtros incompatíveis tornam as taxas indisponíveis, mantendo a consulta da base atual. Os m² da Área 5 ainda aguardam cadastro confirmado.</p></CardContent></Card></TabsContent>
      </Tabs>
    </>}
  </div>;
}
