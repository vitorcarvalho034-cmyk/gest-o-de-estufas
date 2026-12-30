const ENDPOINT = '/.netlify/functions/preferencias-destinos';
const CACHE = 'flores_melhores_destinos_cache_v1';
const DEMO = 'flores_melhores_destinos_previa_v1';
const previa = import.meta.env.DEV;

function lerStorage(chave) {
  try {
    const d = JSON.parse(localStorage.getItem(chave) || 'null');
    return d && typeof d.selecoes === 'object' && !Array.isArray(d.selecoes) && d.selecoes ? d : null;
  } catch (_) { return null; }
}
function salvarStorage(chave, dados) { try { localStorage.setItem(chave, JSON.stringify(dados)); return true; } catch (_) { return false; } }

async function requisitar(options = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(ENDPOINT, { cache: 'no-store', ...options, signal: controller.signal });
    const dados = await response.json();
    if (!response.ok) throw Object.assign(new Error(dados.mensagem || 'Não foi possível confirmar as preferências.'), { status: response.status });
    if (!dados.selecoes || typeof dados.selecoes !== 'object' || Array.isArray(dados.selecoes)) throw new Error('Resposta de preferências inválida.');
    return dados;
  } finally { clearTimeout(timer); }
}

export async function lerPreferenciasDestinos() {
  if (previa) return { ...(lerStorage(DEMO) || { selecoes: {}, etag: null, atualizadoEm: null }), origem: 'previa', edicaoDisponivel: true };
  try {
    if (!navigator.onLine) throw new Error('offline');
    const dados = await requisitar();
    salvarStorage(CACHE, dados);
    return { ...dados, origem: 'servidor' };
  } catch (error) {
    const salvo = lerStorage(CACHE);
    if (salvo) return { ...salvo, origem: 'cache', edicaoDisponivel: false };
    throw new Error('Não foi possível carregar a seleção compartilhada. Conecte-se e tente atualizar; nenhuma seleção será considerada vazia por essa falha.');
  }
}

export async function salvarPreferenciasDestinos(selecoes, etag, codigo) {
  if (previa) {
    const atual = lerStorage(DEMO);
    if ((atual?.etag || null) !== etag) throw new Error('Outra edição foi salva na prévia. Atualize antes de salvar.');
    const dados = { selecoes, etag: `previa-${Date.now()}`, atualizadoEm: new Date().toISOString(), edicaoDisponivel: true, origem: 'previa' };
    if (!salvarStorage(DEMO, dados)) throw new Error('Não foi possível salvar a demonstração neste navegador. O rascunho foi mantido.');
    return dados;
  }
  if (!navigator.onLine) throw new Error('Conecte-se para compartilhar a nova seleção. O rascunho foi mantido.');
  if (!codigo.trim()) throw new Error('Informe o código de edição do responsável.');
  const dados = await requisitar({ method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${codigo}` }, body: JSON.stringify({ selecoes, etag }) });
  salvarStorage(CACHE, dados);
  return { ...dados, origem: 'servidor' };
}
