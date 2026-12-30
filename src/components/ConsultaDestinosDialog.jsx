import { useEffect, useMemo, useState } from 'react';
import { Check, RefreshCw, Search } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { listarVariedadesConsulta, filtrarVariedadesConsulta, consultarMelhores } from '@/lib/consultaDestinos';
import { lerPreferenciasDestinos, salvarPreferenciasDestinos } from '@/api/preferenciasDestinos';

const copiar = valor => JSON.parse(JSON.stringify(valor || {}));
const FILTROS = ['Todas', 'Oferta', 'Mercado', 'Barracão'];

export default function ConsultaDestinosDialog({ open, onOpenChange, variedadesExtras = [] }) {
  const [base, setBase] = useState(null);
  const [rascunho, setRascunho] = useState({});
  const [filtro, setFiltro] = useState('Todas');
  const [busca, setBusca] = useState('');
  const [editando, setEditando] = useState(false);
  const [carregando, setCarregando] = useState(false);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');
  const [codigo, setCodigo] = useState('');
  const catalogo = useMemo(() => listarVariedadesConsulta(variedadesExtras), [variedadesExtras]);
  const selecoes = editando ? rascunho : base?.selecoes || {};
  const alterado = editando && JSON.stringify(rascunho) !== JSON.stringify(base?.selecoes || {});

  async function carregar() {
    setCarregando(true); setErro('');
    try { const dados = await lerPreferenciasDestinos(); setBase(dados); setRascunho(copiar(dados.selecoes)); }
    catch (error) { setErro(error.message); }
    finally { setCarregando(false); }
  }
  useEffect(() => {
    if (!open) return;
    let ativo = true;
    setFiltro('Todas'); setBusca(''); setEditando(false); setCodigo(''); setErro(''); setBase(null); setCarregando(true);
    lerPreferenciasDestinos().then(d => { if (ativo) { setBase(d); setRascunho(copiar(d.selecoes)); } })
      .catch(e => { if (ativo) setErro(e.message); }).finally(() => { if (ativo) setCarregando(false); });
    return () => { ativo = false; };
  }, [open]);

  function fechar(aberto) {
    if (salvando) return;
    if (!aberto && alterado && !window.confirm('Sair sem salvar a nova seleção de melhores?')) return;
    onOpenChange(aberto);
  }
  function marcar(nome, destino, marcado) {
    setRascunho(atual => ({ ...atual, [nome]: { oferta: atual[nome]?.oferta === true, mercado: atual[nome]?.mercado === true, [destino]: marcado } }));
  }
  async function salvar() {
    setSalvando(true); setErro('');
    try {
      const dados = await salvarPreferenciasDestinos(rascunho, base.etag, codigo);
      setBase(dados); setRascunho(copiar(dados.selecoes)); setEditando(false); setCodigo('');
    } catch (error) { setErro(error.message); }
    finally { setSalvando(false); }
  }
  const visiveis = editando ? filtrarVariedadesConsulta(catalogo, { busca }) : consultarMelhores(catalogo, selecoes, { destino: filtro, busca });
  const quantidade = destino => consultarMelhores(catalogo, selecoes, { destino }).length;

  return <Dialog open={open} onOpenChange={fechar}>
    <DialogContent className="flex max-h-[90dvh] w-[calc(100%-1rem)] max-w-3xl flex-col overflow-hidden rounded-xl p-4 sm:p-6" onCloseAutoFocus={e => { e.preventDefault(); document.getElementById('consultar-variedades-destino')?.focus(); }}>
      <DialogHeader className="shrink-0 pr-7">
        <DialogTitle>Variedades por destino</DialogTitle>
        <DialogDescription>Consulte o padrão de melhores para Oferta e Mercado definido pelo responsável. Os destinos dos lançamentos não são alterados.</DialogDescription>
      </DialogHeader>
      {base?.origem === 'previa' && <p role="status" className="shrink-0 rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">Prévia local: as marcações são de demonstração neste navegador. O compartilhamento da equipe será ativado na publicação, com código de edição do responsável.</p>}
      {base?.origem === 'cache' && <p role="status" className="shrink-0 rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">Última seleção compartilhada salva neste aparelho. Pode estar desatualizada; conecte-se e atualize para editar.</p>}
      {erro && <p role="alert" className="shrink-0 rounded-lg border border-destructive/30 p-3 text-sm text-destructive">{erro}</p>}
      {carregando && <p role="status" className="text-sm text-muted-foreground">Carregando a seleção compartilhada...</p>}
      <div className="flex shrink-0 flex-wrap gap-2">
        {!editando && FILTROS.map(destino => <Button key={destino} size="sm" variant={filtro === destino ? 'default' : 'outline'} aria-pressed={filtro === destino} onClick={() => setFiltro(destino)} disabled={!base || carregando}>{destino} <span className="text-xs">({quantidade(destino)})</span></Button>)}
        <Button size="sm" variant="outline" onClick={carregar} disabled={editando || salvando || carregando} aria-label="Atualizar seleção de melhores"><RefreshCw className="mr-1 h-4 w-4" />Atualizar</Button>
      </div>
      {base && <>
        <label className="flex shrink-0 items-center gap-2 rounded-lg border px-3 py-2"><Search className="h-4 w-4 text-muted-foreground" /><input aria-label="Buscar variedade na consulta" placeholder="Buscar variedade..." value={busca} onChange={e => setBusca(e.target.value)} className="min-w-0 flex-1 bg-transparent text-sm outline-none" /></label>
        {editando && <p className="shrink-0 text-xs text-muted-foreground">Marque somente as melhores. Uma variedade pode ser destaque nos dois destinos. As opções indisponíveis seguem a lista informada.</p>}
        <div className="min-h-0 flex-1 overflow-y-auto rounded-lg border" aria-label="Lista de variedades por destino">
          <ul className="divide-y">
            {visiveis.map(v => <li key={v.nome} className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:justify-between">
              <span className="text-sm font-semibold text-foreground">{v.nome}</span>
              <div className="flex flex-wrap items-center gap-2">
                {editando ? <>
                  <label className={`flex min-h-10 items-center gap-2 rounded-md border px-2 text-xs ${!v.oferta ? 'text-muted-foreground opacity-50' : ''}`}><input type="checkbox" aria-label={`Melhor para Oferta: ${v.nome}`} checked={selecoes[v.nome]?.oferta === true} disabled={!v.oferta || salvando} onChange={e => marcar(v.nome, 'oferta', e.target.checked)} />Melhor para Oferta</label>
                  <label className={`flex min-h-10 items-center gap-2 rounded-md border px-2 text-xs ${!v.mercado ? 'text-muted-foreground opacity-50' : ''}`}><input type="checkbox" aria-label={`Melhor para Mercado: ${v.nome}`} checked={selecoes[v.nome]?.mercado === true} disabled={!v.mercado || salvando} onChange={e => marcar(v.nome, 'mercado', e.target.checked)} />Melhor para Mercado</label>
                </> : <>
                  {v.oferta && selecoes[v.nome]?.oferta && <span className="rounded-full bg-amber-100 px-2 py-1 text-xs font-semibold text-amber-900">Melhor para Oferta</span>}
                  {v.mercado && selecoes[v.nome]?.mercado && <span className="rounded-full bg-emerald-100 px-2 py-1 text-xs font-semibold text-emerald-900">Melhor para Mercado</span>}
                  {v.barracao && <span className="rounded-full bg-blue-50 px-2 py-1 text-xs text-blue-800">Barracão</span>}
                </>}
              </div>
            </li>)}
          </ul>
          {!visiveis.length && <p role="status" className="p-6 text-center text-sm text-muted-foreground">{busca ? 'Nenhuma variedade encontrada nesta consulta.' : `Nenhuma variedade foi selecionada como melhor para ${filtro}. Use “Selecionar melhores” para definir o padrão.`}</p>}
        </div>
        <div className="flex shrink-0 flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-xs text-muted-foreground">{editando ? 'A seleção só muda ao salvar uma edição.' : 'Padrão fixo: não muda com a semana ou com as colheitas.'}</p>
          <div className="flex flex-wrap gap-2">
            {editando ? <><Button variant="outline" disabled={salvando} onClick={() => { setRascunho(copiar(base.selecoes)); setEditando(false); setErro(''); }}>Cancelar</Button><Button disabled={salvando || !alterado} onClick={salvar}><Check className="mr-1 h-4 w-4" />{salvando ? 'Salvando...' : 'Salvar padrão'}</Button></> : <><Button variant="outline" disabled={!base.edicaoDisponivel || carregando} onClick={() => { setRascunho(copiar(base.selecoes)); setEditando(true); setBusca(''); setErro(''); }}>Selecionar melhores</Button><Button variant="outline" onClick={() => fechar(false)}>Fechar</Button></>}
          </div>
        </div>
        {editando && base.origem !== 'previa' && <label className="shrink-0 text-xs">Código de edição do responsável<input type="password" autoComplete="off" aria-label="Código de edição do responsável" value={codigo} onChange={e => setCodigo(e.target.value)} className="ml-2 rounded-md border px-2 py-1" /></label>}
        {!base.edicaoDisponivel && base.origem !== 'cache' && <p className="shrink-0 text-xs text-muted-foreground">O responsável precisa ativar o código de edição compartilhada no Netlify.</p>}
      </>}
    </DialogContent>
  </Dialog>;
}
