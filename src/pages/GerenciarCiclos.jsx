import { useState, useEffect, useRef } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Trash2, Calendar, RefreshCw, AlertTriangle } from "lucide-react";
import { supabase, plantiosAPI, colheitasAPI, descartesAPI, canteirosAPI, previsaoColheitaAPI, obterStatusLeitura } from "@/api/supabaseClient";
import { dataCivilValida, pertenceSemanaISO, inicioSemanaISO } from "@/lib/calendarioISO";
import { getHastesColheita, numeroSeguro } from "@/lib/colheitaHastes";
import { toast } from "sonner";
import moment from "moment";

const DIALOG_FECHADO = { open: false, semana: null, ano: null, chave: null, tipo: null };
const CAMPOS_DATA = { plantios: "data_plantio", colheitas: "data_colheita", descartes: "data_descarte" };
const TABELAS_LEITURA = ["plantios", "colheitas", "descartes", "previsao_colheita", "canteiros"];

function exigirConexao() {
  if (typeof navigator === "undefined" || navigator.onLine !== true) {
    throw new Error("Limpeza bloqueada offline. Conecte-se e tente novamente; nenhum cache autoriza exclusões.");
  }
}

function cicloDoRegistro(registro, campoData) {
  const data = registro?.[campoData];
  if (!dataCivilValida(data)) return null;
  const dia = moment(data, "YYYY-MM-DD", true);
  const semana = dia.isoWeek();
  const ano = dia.isoWeekYear();
  return { semana, ano, chave: `${ano}-${String(semana).padStart(2, "0")}` };
}

function agruparCiclos(dados) {
  const grupos = new Map();
  let semDataValida = 0;
  for (const [tabela, campoData] of Object.entries(CAMPOS_DATA)) {
    for (const registro of dados[tabela]) {
      const ciclo = cicloDoRegistro(registro, campoData);
      if (!ciclo) { semDataValida += 1; continue; }
      if (!grupos.has(ciclo.chave)) grupos.set(ciclo.chave, { ...ciclo, plantios: [], colheitas: [], descartes: [] });
      grupos.get(ciclo.chave)[tabela].push(registro);
    }
  }
  const ciclos = [...grupos.values()].sort((a, b) => b.ano - a.ano || b.semana - a.semana).map((grupo) => {
    const primeira = grupo.plantios.map(p => p.data_plantio).sort()[0];
    return {
      semana: grupo.semana, ano: grupo.ano, chave: grupo.chave,
      primeiraData: primeira ? moment(primeira, "YYYY-MM-DD", true).format("DD/MM/YYYY") : "-",
      totalPlantios: grupo.plantios.reduce((s, p) => s + numeroSeguro(p.quantidade), 0),
      totalColheitas: grupo.colheitas.reduce((s, c) => s + getHastesColheita(c), 0),
      totalDescartes: grupo.descartes.reduce((s, d) => s + numeroSeguro(d.quantidade), 0),
      plantios: grupo.plantios.length, colheitas: grupo.colheitas.length, descartes: grupo.descartes.length,
    };
  });
  return { ciclos, semDataValida };
}

// Leitura exclusiva para limpeza: servidor, contagem exata, IDs únicos e todas
// as páginas. Não usa list/listAll, cache nem fallback para uma base vazia.
async function lerTabelaCompletaServidor(tabela) {
  const registros = [];
  const ids = new Set();
  const tamanho = 500;
  let total = null;
  for (let inicio = 0; ; inicio += tamanho) {
    exigirConexao();
    let timer;
    let resposta;
    try {
      resposta = await Promise.race([
        Promise.resolve(supabase.from(tabela).select("*", { count: "exact" }).order("id", { ascending: true }).range(inicio, inicio + tamanho - 1)),
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`Tempo esgotado ao ler ${tabela}.`)), 10000); }),
      ]);
    } finally { clearTimeout(timer); }
    if (!resposta || resposta.error) throw new Error(resposta?.error?.message || `Falha ao ler ${tabela}.`);
    const { data, count } = resposta;
    if (!Array.isArray(data) || !Number.isSafeInteger(count) || count < 0) {
      throw new Error(`Completude não confirmada em ${tabela}: resposta ou contagem inválida.`);
    }
    if (total === null) total = count;
    if (count !== total || data.length !== Math.min(tamanho, Math.max(0, total - inicio))) {
      throw new Error(`Completude não confirmada em ${tabela}: páginas truncadas ou conjunto alterado. Atualize e tente novamente.`);
    }
    for (const registro of data) {
      if (!registro || !["string", "number"].includes(typeof registro.id) || String(registro.id).trim() === "" || ids.has(String(registro.id))) {
        throw new Error(`Completude não confirmada em ${tabela}: ID ausente ou duplicado.`);
      }
      ids.add(String(registro.id));
      registros.push(registro);
    }
    if (registros.length === total) return registros;
  }
}

async function lerBaseLimpezaServidor() {
  const dados = {};
  // Inclui previsões e canteiros antes do primeiro write, também no recorte
  // semanal. Na limpeza semanal essas tabelas são apenas conferidas/preservadas.
  for (const tabela of TABELAS_LEITURA) dados[tabela] = await lerTabelaCompletaServidor(tabela);
  exigirConexao();
  return dados;
}

function selecionarRecorte(dados, selecao) {
  if (selecao.tipo === "tudo") return dados;
  if (selecao.tipo !== "ciclo") throw new Error("Seleção de limpeza inválida.");
  inicioSemanaISO(selecao.semana, selecao.ano);
  if (selecao.chave !== `${Number(selecao.ano)}-${String(Number(selecao.semana)).padStart(2, "0")}`) {
    throw new Error("Ciclo não confirmado. Atualize e selecione novamente.");
  }
  const recorte = {};
  for (const [tabela, campoData] of Object.entries(CAMPOS_DATA)) {
    if (dados[tabela].some(registro => !dataCivilValida(registro[campoData]))) {
      throw new Error(`Limpeza bloqueada: ${tabela} contém data inválida ou ausente; não é seguro determinar o ano ISO.`);
    }
    recorte[tabela] = dados[tabela].filter(registro => pertenceSemanaISO(registro[campoData], selecao.semana, selecao.ano));
  }
  return recorte;
}

function assinaturaRegistro(valor) {
  if (Array.isArray(valor)) return `[${valor.map(assinaturaRegistro).join(",")}]`;
  if (valor && typeof valor === "object") return `{${Object.keys(valor).sort().map(chave => `${JSON.stringify(chave)}:${assinaturaRegistro(valor[chave])}`).join(",")}}`;
  return JSON.stringify(valor);
}

function conjuntoIgual(antes, depois) {
  const assinatura = registros => registros.map(assinaturaRegistro).sort().join("\n");
  return assinatura(antes) === assinatura(depois);
}

function canteiroZerado(canteiro) {
  const total = canteiro?.total_mudas;
  const totalNumerico = (typeof total === "number" && Number.isFinite(total)) || (typeof total === "string" && total.trim() !== "" && Number.isFinite(Number(total)));
  return Array.isArray(canteiro?.variedades) && canteiro.variedades.length === 0 && totalNumerico && Number(total) === 0;
}

function conferirLimpeza(antes, depois, recorte, selecao) {
  if (selecao.tipo === "ciclo") {
    const restantes = selecionarRecorte(depois, selecao);
    for (const tabela of Object.keys(CAMPOS_DATA)) {
      if (restantes[tabela].length) throw new Error(`Verificação final: ainda há registros do ciclo em ${tabela}.`);
      const ids = new Set(recorte[tabela].map(registro => String(registro.id)));
      if (!conjuntoIgual(antes[tabela].filter(registro => !ids.has(String(registro.id))), depois[tabela])) {
        throw new Error(`Verificação final: registros fora do ciclo mudaram em ${tabela}.`);
      }
    }
    for (const tabela of ["previsao_colheita", "canteiros"]) {
      if (!conjuntoIgual(antes[tabela], depois[tabela])) throw new Error(`Verificação final: ${tabela} mudou durante a limpeza.`);
    }
  } else {
    for (const tabela of ["plantios", "colheitas", "descartes", "previsao_colheita"]) {
      if (depois[tabela].length) throw new Error(`Verificação final: ainda há registros em ${tabela}.`);
    }
    const idsAntes = antes.canteiros.map(c => String(c.id)).sort().join("\n");
    const idsDepois = depois.canteiros.map(c => String(c.id)).sort().join("\n");
    if (idsAntes !== idsDepois || depois.canteiros.some(c => !canteiroZerado(c))) {
      throw new Error("Verificação final: o conjunto de canteiros não foi integralmente zerado.");
    }
  }
}

export default function GerenciarCiclos() {
  const [ciclos, setCiclos] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [erroLeitura, setErroLeitura] = useState("");
  const [avisoLeitura, setAvisoLeitura] = useState("");
  const [semDataValida, setSemDataValida] = useState(0);
  const [confirmDialog, setConfirmDialog] = useState(DIALOG_FECHADO);

  useEffect(() => { loadCiclos(); }, []);

  async function loadCiclos() {
    setLoading(true);
    setErroLeitura("");
    try {
      const plantios = await plantiosAPI.listAll();
      const colheitas = await colheitasAPI.listAll();
      const descartes = await descartesAPI.listAll();
      if (![plantios, colheitas, descartes].every(Array.isArray)) throw new Error("Resposta de leitura inválida.");
      const resumo = agruparCiclos({ plantios, colheitas, descartes });
      const status = Object.keys(CAMPOS_DATA).map(tabela => obterStatusLeitura(`cache_${tabela}_completo_todos`));
      const cache = status.some(item => item?.origem === "cache");
      const naoConfirmado = status.some(item => !item || !["cache", "servidor"].includes(item.origem));
      setAvisoLeitura(cache
        ? "Exibindo base salva em cache, que pode estar desatualizada. Atualize quando houver conexão. Limpezas exigem nova leitura completa do servidor."
        : naoConfirmado ? "Origem da visualização não confirmada. Limpezas exigem nova leitura completa do servidor." : "");
      setSemDataValida(resumo.semDataValida);
      setCiclos(resumo.ciclos);
    } catch (error) {
      setErroLeitura(`Erro ao carregar ciclos: ${error.message}. A lista exibida, se houver, é a última leitura e pode estar desatualizada.`);
      toast.error(`Erro ao carregar ciclos: ${error.message}`);
    } finally { setLoading(false); }
  }

  function handleLimparCiclo(ciclo) {
    if (savingRef.current) return;
    setConfirmDialog({ open: true, semana: ciclo.semana, ano: ciclo.ano, chave: ciclo.chave, tipo: "ciclo" });
  }

  function handleLimparTudo() {
    if (savingRef.current) return;
    setConfirmDialog({ ...DIALOG_FECHADO, open: true, tipo: "tudo" });
  }

  async function executarLimpeza() {
    if (savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    const selecao = { ...confirmDialog };
    setConfirmDialog(DIALOG_FECHADO);
    let tentadas = 0;
    let confirmadas = 0;
    try {
      exigirConexao();
      if (!selecao.open || !["ciclo", "tudo"].includes(selecao.tipo)) throw new Error("Nenhuma limpeza foi confirmada.");
      const antes = await lerBaseLimpezaServidor();
      const recorte = selecionarRecorte(antes, selecao);
      const apis = { plantios: plantiosAPI, colheitas: colheitasAPI, descartes: descartesAPI, previsao_colheita: previsaoColheitaAPI };
      const tabelasExcluir = selecao.tipo === "tudo" ? Object.keys(apis) : Object.keys(CAMPOS_DATA);
      for (const tabela of tabelasExcluir) {
        for (const registro of recorte[tabela]) {
          exigirConexao();
          tentadas += 1;
          const confirmado = await apis[tabela].delete(registro.id);
          if (confirmado !== true) throw new Error(`Exclusão não confirmada em ${tabela}.`);
          confirmadas += 1;
        }
      }
      if (selecao.tipo === "tudo") {
        for (const canteiro of antes.canteiros) {
          if (canteiroZerado(canteiro)) continue;
          exigirConexao();
          tentadas += 1;
          const atualizado = await canteirosAPI.update(canteiro.id, { variedades: [], total_mudas: 0 });
          if (!atualizado || String(atualizado.id) !== String(canteiro.id) || !canteiroZerado(atualizado)) {
            throw new Error("Atualização de canteiro não confirmada.");
          }
          confirmadas += 1;
        }
      }
      const depois = await lerBaseLimpezaServidor();
      conferirLimpeza(antes, depois, recorte, selecao);
      if (confirmadas === 0) toast.info("Nenhuma operação necessária: o conjunto selecionado já estava limpo, conforme leitura do servidor.");
      else if (selecao.tipo === "ciclo") toast.success(`Ciclo da semana ${selecao.semana} / ano ISO ${selecao.ano} limpo e verificado!`);
      else toast.success("Todos os dados selecionados foram limpos e verificados; canteiros zerados.");
    } catch (error) {
      if (tentadas > 0) {
        toast.error(`Limpeza parcial ou resultado não confirmado (${confirmadas} operação(ões) confirmada(s)). ${error.message} Atualize e confira antes de tentar novamente; a limpeza não foi concluída.`);
      } else toast.error(`Limpeza bloqueada, nenhuma exclusão ou atualização realizada: ${error.message}`);
    } finally {
      try { await loadCiclos(); } finally {
        savingRef.current = false;
        setSaving(false);
      }
    }
  }

  return (
    <div className="p-4 sm:p-6 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold">Gerenciar Ciclos</h1>
          <p className="text-muted-foreground text-sm">Visualize e limpe ciclos de produção por semana e ano ISO</p>
        </div>
        <div className="flex gap-2 flex-wrap">
          <Button variant="outline" onClick={loadCiclos} disabled={loading || saving} className="flex-1 sm:flex-none">
            <RefreshCw className={`w-4 h-4 mr-2 ${loading ? "animate-spin" : ""}`} />
            Atualizar
          </Button>
          <Button variant="destructive" onClick={handleLimparTudo} disabled={loading || saving || Boolean(erroLeitura)} className="flex-1 sm:flex-none">
            <Trash2 className="w-4 h-4 mr-2" />
            {saving ? "Limpando e verificando..." : "Limpar Tudo"}
          </Button>
        </div>
      </div>

      {erroLeitura && (
        <div role="alert" className="rounded-lg border border-destructive p-4 space-y-2">
          <p className="text-destructive">{erroLeitura}</p>
          <Button variant="outline" onClick={loadCiclos} disabled={loading || saving}>Tentar novamente</Button>
        </div>
      )}
      {avisoLeitura && <p role="status" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">{avisoLeitura}</p>}
      {semDataValida > 0 && <p role="alert" className="text-sm text-destructive">{semDataValida} registro(s) sem data válida não foram agrupados. A limpeza de ciclo será bloqueada até corrigir as datas.</p>}
      {saving && <p role="status" className="text-sm text-muted-foreground">Limpeza em andamento. Aguarde a conferência final; operações não são atômicas.</p>}

      {loading ? (
        <div className="flex items-center justify-center py-12">
          <RefreshCw className="w-6 h-6 animate-spin text-primary" />
          <span className="ml-2 text-muted-foreground">Carregando ciclos...</span>
        </div>
      ) : ciclos.length === 0 ? (
        !erroLeitura && <Card>
          <CardContent className="py-12 text-center">
            <Calendar className="w-12 h-12 mx-auto text-muted-foreground mb-3" />
            <p className="text-muted-foreground">{semDataValida > 0 ? "Nenhum ciclo com data válida para agrupar." : "Nenhum ciclo encontrado. Comece registrando plantios!"}</p>
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-4">
          {ciclos.map((ciclo) => (
            <Card key={ciclo.chave} className="hover:shadow-md transition-shadow">
              <CardHeader className="pb-3">
                <div className="flex items-center justify-between">
                  <div>
                    <CardTitle className="text-lg flex items-center gap-2">
                      <Calendar className="w-5 h-5 text-primary" />
                      Semana {ciclo.semana} / Ano ISO {ciclo.ano}
                    </CardTitle>
                    <CardDescription>Primeira data: {ciclo.primeiraData}</CardDescription>
                  </div>
                  <Button variant="outline" size="sm" onClick={() => handleLimparCiclo(ciclo)} disabled={loading || saving || Boolean(erroLeitura) || semDataValida > 0} className="text-destructive hover:text-destructive">
                    <Trash2 className="w-4 h-4 mr-1" />
                    Limpar Ciclo
                  </Button>
                </div>
              </CardHeader>
              <CardContent>
                <div className="grid grid-cols-3 gap-4 text-sm">
                  <div className="bg-blue-50 rounded-lg p-3 text-center">
                    <p className="text-xs text-muted-foreground mb-1">Plantios</p>
                    <p className="text-2xl font-bold text-blue-600">{ciclo.totalPlantios.toLocaleString("pt-BR")}</p>
                    <p className="text-xs text-muted-foreground">{ciclo.plantios} registro(s)</p>
                  </div>
                  <div className="bg-green-50 rounded-lg p-3 text-center">
                    <p className="text-xs text-muted-foreground mb-1">Colheitas (hastes)</p>
                    <p className="text-2xl font-bold text-green-600">{ciclo.totalColheitas.toLocaleString("pt-BR")}</p>
                    <p className="text-xs text-muted-foreground">{ciclo.colheitas} registro(s)</p>
                  </div>
                  <div className="bg-red-50 rounded-lg p-3 text-center">
                    <p className="text-xs text-muted-foreground mb-1">Descartes</p>
                    <p className="text-2xl font-bold text-red-600">{ciclo.totalDescartes.toLocaleString("pt-BR")}</p>
                    <p className="text-xs text-muted-foreground">{ciclo.descartes} registro(s)</p>
                  </div>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <AlertDialog open={confirmDialog.open} onOpenChange={(open) => !open && !savingRef.current && setConfirmDialog(DIALOG_FECHADO)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2"><AlertTriangle className="w-5 h-5 text-destructive" />Confirmar Limpeza</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div>
                {confirmDialog.tipo === "ciclo" ? (
                  <>
                    Você está prestes a <strong>excluir permanentemente</strong> os dados da <strong>Semana {confirmDialog.semana} / Ano ISO {confirmDialog.ano}</strong>:
                    <ul className="list-disc list-inside mt-2 space-y-1"><li>Plantios</li><li>Colheitas</li><li>Descartes</li></ul>
                    <p className="mt-2">Outros anos, previsões e canteiros serão preservados.</p>
                  </>
                ) : (
                  <>
                    Você está prestes a <strong>excluir permanentemente TODOS os dados</strong> das tabelas selecionadas:
                    <ul className="list-disc list-inside mt-2 space-y-1"><li>Todos os plantios</li><li>Todas as colheitas</li><li>Todos os descartes</li><li>Todas as previsões</li><li>Todos os canteiros serão zerados</li></ul>
                  </>
                )}
                <p className="mt-3">É obrigatória uma leitura completa do servidor antes de qualquer alteração. Uma falha pode deixar a operação parcial; aguarde a verificação final.</p>
                <p className="mt-3 text-destructive font-semibold">Esta ação não pode ser desfeita!</p>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={saving}>Cancelar</AlertDialogCancel>
            <AlertDialogAction onClick={executarLimpeza} disabled={saving || loading} className="bg-destructive hover:bg-destructive/90">Confirmar Limpeza</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
