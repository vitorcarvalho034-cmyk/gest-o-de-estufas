import { useEffect, useMemo, useRef, useState } from "react";
import { formatarPercentual, formatarCiclo } from "@/components/VaoResumoDialog";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

const numero = (valor, casas = 0) => valor == null ? "—" : Number(valor).toLocaleString("pt-BR", { maximumFractionDigits: casas });
const origemFechamento = (valor) => ({ explicito: "Fechamento registrado", replantio: "Limite inferido pelo próximo plantio", misto: "Fechamentos registrados e limites inferidos" }[valor] || "");
const data = (valor) => valor ? String(valor).slice(0, 10).split("-").reverse().join("/") : "—";
const dataPlantio = (ciclo) => String(ciclo.data_plantio || "").slice(0, 10);
const ativo = (ciclo) => /\bativ[oa]s?\b/i.test(ciclo?.situacao || "");
const botao = "rounded-md border px-3 py-2 text-xs font-medium text-primary transition-colors hover:bg-primary/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

function situacao(ciclo, hoje) {
  if (dataPlantio(ciclo) > hoje) return "Futuro";
  if (ativo(ciclo) || /parcial/i.test(ciclo.situacao || "")) return "Parcial";
  if (["replantio", "misto"].includes(ciclo.origem_fechamento)) return "Limite inferido";
  if (ciclo.origem_fechamento === "explicito" || /encerrad/i.test(ciclo.situacao || "")) return "Encerrado";
  return ciclo.situacao || "Não informado";
}

// Somente escolhe os dois representantes visuais; o histórico permanece intacto.
function representantes(ciclos, hoje) {
  const iniciados = ciclos.filter((ciclo) => dataPlantio(ciclo) && dataPlantio(ciclo) <= hoje)
    .sort((a, b) => dataPlantio(b).localeCompare(dataPlantio(a)));
  const atual = iniciados[0];
  return { atual, anterior: atual ? iniciados.find((ciclo) => dataPlantio(ciclo) < dataPlantio(atual)) : undefined,
    futuro: ciclos.some((ciclo) => dataPlantio(ciclo) > hoje) };
}

function CicloCompacto({ ciclo, titulo, hoje, vazio }) {
  return <div className="min-w-0 rounded-lg bg-muted/30 p-3">
    <div className="flex flex-wrap items-center justify-between gap-1">
      <h4 className="text-xs font-semibold">{titulo}</h4>
      {ciclo && <span className="rounded-full border bg-background px-2 py-0.5 text-[10px] text-muted-foreground">{situacao(ciclo, hoje)}</span>}
    </div>
    {ciclo ? <>
      <p className="mt-1 text-[11px] text-muted-foreground">Plantio: {data(ciclo.data_plantio)}</p>
      <p className="mt-3 text-2xl font-semibold tabular-nums text-primary">{formatarPercentual(ciclo.produtividade)}</p>
      <p className="text-[10px] text-muted-foreground">Colhido / plantado · acumulado do ciclo</p>
      <dl className="mt-3 space-y-1 text-xs">
        <div className="flex flex-wrap justify-between gap-x-2"><dt className="text-muted-foreground">Plantado</dt><dd className="tabular-nums">{numero(ciclo.plantado)}</dd></div>
        <div className="flex flex-wrap justify-between gap-x-2"><dt className="text-muted-foreground">Colhido (hastes)</dt><dd className="font-medium tabular-nums">{numero(ciclo.hastes)}</dd></div>
      </dl>
      {ciclo.sem_base > 0 && <p className="mt-2 text-[11px] text-amber-700">{numero(ciclo.sem_base)} registro(s) sem base; taxa apenas da parte associada.</p>}
    </> : <p className="py-6 text-xs text-muted-foreground">{vazio}</p>}
  </div>;
}

function ParCiclos({ ciclos, hoje }) {
  const { atual, anterior, futuro } = representantes(ciclos, hoje);
  return <div className="grid grid-cols-2 gap-2">
    <CicloCompacto ciclo={atual} titulo={atual && !ativo(atual) ? "Último ciclo" : "Ciclo atual"} hoje={hoje}
      vazio={futuro ? "Sem ciclo iniciado. Plantios futuros estão no histórico." : "Nenhum ciclo identificado."} />
    <CicloCompacto ciclo={anterior} titulo="Ciclo anterior" hoje={hoje} vazio="Nenhum ciclo anterior identificado." />
  </div>;
}

function ResumoPeriodo({ resumo }) {
  return <div className="mt-3 border-t pt-3">
    <p className="mb-1 text-[11px] font-medium text-muted-foreground">Dados do período selecionado</p>
    <p className="text-xs"><span className="font-medium">No período:</span> {numero(resumo?.hastes)} hastes · {formatarPercentual(resumo?.produtividade)} · {numero(resumo?.descartadas)} descarte (hastes)</p>
    <p className="mt-1 text-[11px] text-muted-foreground">Plantado associado: {numero(resumo?.baseMudas)} mudas · Até 1ª colheita: {formatarCiclo(resumo?.cicloMedioDias)}</p>
    {resumo?.hastesSemBase > 0 && <p className="mt-1 text-[11px] text-amber-700">
      Base parcial: {numero(resumo.hastesAssociadas)} hastes associadas a {numero(resumo.baseMudas)} mudas · cobertura {formatarPercentual(resumo.cobertura)} · {numero(resumo.hastesSemBase)} hastes sem base.
      {" "}O percentual não representa o total de hastes dividido pela base.
    </p>}
    {resumo?.semBase > 0 && !(resumo.hastesSemBase > 0) && <p className="mt-1 text-[11px] text-amber-700">{numero(resumo.semBase)} registro(s) sem base; volumes preservados, fora das taxas.</p>}
  </div>;
}

function Variedades({ valor }) {
  const nomes = Array.isArray(valor) ? valor : valor ? String(valor).split(",").map((nome) => nome.trim()).filter(Boolean) : [];
  return nomes.length ? <details className="text-xs">
    <summary className="cursor-pointer whitespace-nowrap text-primary">Ver {nomes.length} {nomes.length === 1 ? "variedade" : "variedades"}</summary>
    <p className="mt-2 max-w-64 whitespace-normal break-words text-muted-foreground">{nomes.join(", ")}</p>
  </details> : "—";
}

export default function ComparativoVaos({ vaos, resumos, historico, periodoLabel, variedade }) {
  const [aberto, setAberto] = useState(false);
  const [vaoDetalhe, setVaoDetalhe] = useState(null);
  const [pagina, setPagina] = useState(0);
  const [ordem, setOrdem] = useState({ campo: "data_plantio", asc: false });
  const origem = useRef(null);
  const agora = new Date();
  const hoje = `${agora.getFullYear()}-${String(agora.getMonth() + 1).padStart(2, "0")}-${String(agora.getDate()).padStart(2, "0")}`;
  const selecionadas = useMemo(() => historico.filter((ciclo) => vaos.some((vao) => String(vao) === String(ciclo.vao))), [historico, vaos]);
  const filtradas = useMemo(() => vaoDetalhe == null ? selecionadas : selecionadas.filter((ciclo) => String(ciclo.vao) === String(vaoDetalhe)), [selecionadas, vaoDetalhe]);
  const ordenadas = useMemo(() => [...filtradas].sort((a, b) => {
    const x = a[ordem.campo]; const y = b[ordem.campo];
    if (x == null) return y == null ? 0 : 1;
    if (y == null) return -1;
    const comparacao = typeof x === "number" ? x - y : String(x).localeCompare(String(y), "pt-BR", { numeric: true });
    return comparacao * (ordem.asc ? 1 : -1) || Number(a.vao) - Number(b.vao);
  }), [filtradas, ordem]);
  useEffect(() => { setPagina(0); }, [historico, vaos, variedade, vaoDetalhe]);
  const paginas = Math.max(1, Math.ceil(ordenadas.length / 25));
  const paginaAtual = Math.min(pagina, paginas - 1);
  const abrir = (evento, vao = null) => {
    origem.current = evento.currentTarget;
    setVaoDetalhe(vao);
    setPagina(0);
    setOrdem({ campo: "data_plantio", asc: false });
    setAberto(true);
  };
  const cabecalho = (campo, titulo) => <button type="button" className="focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" onClick={() => {
    setPagina(0); setOrdem({ campo, asc: ordem.campo === campo ? !ordem.asc : true });
  }}>{titulo}{ordem.campo === campo ? ordem.asc ? " ↑" : " ↓" : " ↕"}</button>;
  const card = (vao, detalhes = false) => {
    const ciclos = selecionadas.filter((ciclo) => String(ciclo.vao) === String(vao));
    const resumo = resumos.find((item) => String(item.vao) === String(vao))?.resumo;
    return <article key={vao} aria-label={`Comparativo do vão ${vao}`} className="min-w-0 rounded-xl border bg-background p-3 sm:p-4">
      <header className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">Vão {vao}</h3>
        {!detalhes && <button type="button" className={botao} onClick={(evento) => abrir(evento, vao)}>Ver detalhes do vão {vao}</button>}
      </header>
      <ParCiclos ciclos={ciclos} hoje={hoje} />
      <ResumoPeriodo resumo={resumo} />
    </article>;
  };
  if (!vaos.length) return <div className="rounded-xl border border-dashed bg-card p-4 text-sm text-muted-foreground">Selecione um ou mais vãos para comparar a produção e consultar os ciclos anteriores desses mesmos vãos.</div>;
  return <section aria-label="Comparativo dos vãos selecionados" className="space-y-4 rounded-xl border bg-card p-4">
    <header>
      <h2 className="text-lg font-semibold">Comparativo dos vãos</h2>
      <p className="mt-1 text-xs text-muted-foreground">Vãos {vaos.join(", ")} · {periodoLabel}</p>
      {variedade && <p className="mt-1 max-w-full truncate text-xs text-muted-foreground" title={variedade}>Variedade: {variedade}</p>}
    </header>
    <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">{vaos.map((vao) => card(vao))}</div>
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p className="text-[11px] text-muted-foreground">Ciclos: totais acumulados. No período: apenas o intervalo selecionado.</p>
      <button type="button" className={botao} onClick={(evento) => abrir(evento)}>Ver histórico completo</button>
    </div>
    <Dialog open={aberto} onOpenChange={setAberto}>
      <DialogContent className="flex max-h-[85dvh] w-[calc(100%-2rem)] max-w-6xl flex-col overflow-hidden p-4 sm:p-6" onCloseAutoFocus={(evento) => {
        evento.preventDefault(); origem.current?.focus();
      }}>
        <DialogHeader className="shrink-0 pr-6">
          <DialogTitle>{vaoDetalhe == null ? "Histórico completo dos vãos" : `Detalhes do vão ${vaoDetalhe}`}</DialogTitle>
          <DialogDescription>Vãos {vaoDetalhe == null ? vaos.join(", ") : vaoDetalhe} · {periodoLabel}{variedade ? ` · ${variedade}` : ""}. Somente leitura.</DialogDescription>
        </DialogHeader>
        <div className="min-h-0 space-y-4 overflow-y-auto">
          {vaoDetalhe != null && card(vaoDetalhe, true)}
          <p className="text-xs text-muted-foreground">Parcial indica ciclo ainda ativo, não consolidado. Limite inferido pelo próximo plantio não equivale a fechamento registrado; fechamentos mistos incluem ambos. Plantios futuros permanecem no histórico.</p>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <caption className="pb-2 text-left"><span className="font-semibold">Todos os ciclos dos vãos selecionados</span><span className="mt-1 block text-xs text-muted-foreground">Totais acumulados de cada ciclo, sem recorte do período. Flores contínuas não entram neste rendimento.</span></caption>
              <thead><tr className="border-b text-left text-xs text-muted-foreground">
                <th className="whitespace-nowrap p-2">{cabecalho("vao", "Vão")}</th>
                <th className="whitespace-nowrap p-2">{cabecalho("data_plantio", "Plantio")}</th>
                <th className="whitespace-nowrap p-2">Fim / referência</th><th className="p-2">Variedades</th>
                <th className="whitespace-nowrap p-2 text-right">{cabecalho("plantado", "Plantado")}</th>
                <th className="whitespace-nowrap p-2 text-right">{cabecalho("hastes", "Colhido (hastes)")}</th>
                <th className="whitespace-nowrap p-2 text-right">{cabecalho("produtividade", "Colhido / plantado")}</th>
                <th className="whitespace-nowrap p-2 text-right">Descarte (hastes)</th><th className="whitespace-nowrap p-2">Situação / base</th>
              </tr></thead>
              <tbody>{ordenadas.slice(paginaAtual * 25, (paginaAtual + 1) * 25).map((ciclo) => <tr key={ciclo.id} className="border-b align-top hover:bg-muted/20">
                <td className="p-2 font-medium">{ciclo.vao}</td><td className="whitespace-nowrap p-2">{data(ciclo.data_plantio)}</td>
                <td className="whitespace-nowrap p-2">{data(ciclo.data_fim)}</td><td className="p-2"><Variedades valor={ciclo.variedades} /></td>
                <td className="p-2 text-right tabular-nums">{numero(ciclo.plantado)}</td><td className="p-2 text-right tabular-nums">{numero(ciclo.hastes)}</td>
                <td className="p-2 text-right font-semibold tabular-nums text-primary">{formatarPercentual(ciclo.produtividade)}</td>
                <td className="p-2 text-right tabular-nums">{numero(ciclo.descartadas)}</td>
                <td className="min-w-44 p-2 text-xs"><span className="font-medium">{ciclo.situacao || situacao(ciclo, hoje)}</span>
                  <span className="mt-1 block text-muted-foreground">{origemFechamento(ciclo.origem_fechamento)}</span>
                  {ciclo.sem_base > 0 && <span className="mt-1 block text-amber-700">{numero(ciclo.sem_base)} registro(s) sem base para o rendimento; taxa apenas da parte associada.</span>}
                </td>
              </tr>)}{!ordenadas.length && <tr><td colSpan={9} className="p-6 text-center text-muted-foreground">Não há ciclos identificados para esses vãos e variedade.</td></tr>}</tbody>
            </table>
          </div>
          {paginas > 1 && <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-muted-foreground">
            <span>{ordenadas.length} ciclos · página {paginaAtual + 1} de {paginas}</span>
            <div className="flex gap-3"><button type="button" className={botao + " disabled:opacity-40"} disabled={paginaAtual === 0} onClick={() => setPagina(paginaAtual - 1)}>Anterior</button>
              <button type="button" className={botao + " disabled:opacity-40"} disabled={paginaAtual >= paginas - 1} onClick={() => setPagina(paginaAtual + 1)}>Próxima</button></div>
          </div>}
          <p className="text-xs text-muted-foreground">Produtividade = hastes colhidas associadas ÷ quantidade originalmente plantada × 100. Plantado é a base de mudas do ciclo, não o estoque restante. Dados sem associação não são atribuídos a outro ciclo.</p>
        </div>
      </DialogContent>
    </Dialog>
  </section>;
}
