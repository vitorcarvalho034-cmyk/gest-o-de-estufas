import { createClient } from '@supabase/supabase-js';
import { normalizarColheitaParaSalvar, normalizarColheitaParaLeitura } from "@/lib/colheitaHastes";
import { normalizarVariedade } from "@/lib/coresVariedades";

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL || '';
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY || '';

export const supabase = createClient(supabaseUrl, supabaseAnonKey);

// Centraliza a associação dos nomes no momento da gravação.
function normalizarDadosVariedade(dados = {}) {
  const payload = { ...dados };
  if (typeof payload.variedade === 'string' && payload.variedade.trim()) {
    payload.variedade = normalizarVariedade(payload.variedade);
  }
  if (typeof payload.nome_variedade === 'string' && payload.nome_variedade.trim()) {
    payload.nome_variedade = normalizarVariedade(payload.nome_variedade);
  }
  if (Array.isArray(payload.variedades)) {
    payload.variedades = payload.variedades.map((item) => {
      if (!item || typeof item !== 'object') return item;
      const normalizado = { ...item };
      if (typeof normalizado.nome === 'string' && normalizado.nome.trim()) {
        normalizado.nome = normalizarVariedade(normalizado.nome);
      }
      if (typeof normalizado.variedade === 'string' && normalizado.variedade.trim()) {
        normalizado.variedade = normalizarVariedade(normalizado.variedade);
      }
      return normalizado;
    });
  }
  return payload;
}

// ─── Cache helpers ────────────────────────────────────────────────────────────
const CACHE_TTL = 5 * 60 * 1000; // 5 minutos

function cacheSet(key, data) {
  try {
    localStorage.setItem(key, JSON.stringify({ ts: Date.now(), data }));
  } catch (_) {}
}

function cacheGet(key) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const { ts, data } = JSON.parse(raw);
    if (Date.now() - ts > CACHE_TTL) return null; // expirado
    return data;
  } catch (_) { return null; }
}

function cacheGetAny(key) {
  // Retorna cache mesmo expirado (usado como fallback offline)
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw).data;
  } catch (_) { return null; }
}

// Executa query com timeout de 5s; se falhar, retorna cache
async function withCacheFallback(cacheKey, queryFn) {
  // Se offline, retorna cache imediatamente sem nem tentar
  if (!navigator.onLine) {
    const cached = cacheGetAny(cacheKey);
    if (cached !== null) return cached;
    return [];
  }

  // Tenta buscar do Supabase com timeout de 5s
  try {
    const result = await Promise.race([
      queryFn(),
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error('timeout')), 5000)
      ),
    ]);
    cacheSet(cacheKey, result);
    return result;
  } catch (_) {
    // Falhou (timeout ou erro de rede) — usa cache
    const cached = cacheGetAny(cacheKey);
    if (cached !== null) return cached;
    return [];
  }
}

// ─── APIs ─────────────────────────────────────────────────────────────────────

const statusLeituras = new Map();
export function obterStatusLeitura(chave) { return statusLeituras.get(chave) || null; }

async function listarCompleto(tabela, campoData, ano = null) {
  const chave = `cache_${tabela}_completo_${ano ?? 'todos'}`;
  const cached = cacheGetAny(chave);
  const usarCache = (motivo) => {
    if (!Array.isArray(cached)) throw new Error(`Sem base completa salva de ${tabela}. Conecte-se para carregar os dados antes de consultar offline.`);
    statusLeituras.set(chave, { origem: 'cache', motivo });
    return cached;
  };
  if (!navigator.onLine) return usarCache('offline');
  try {
    const registros = [];
    const tamanho = 500;
    for (let inicio = 0; ; inicio += tamanho) {
      let query = supabase.from(tabela).select('*');
      if (ano != null) query = query.gte(campoData, `${ano}-01-01`).lte(campoData, `${ano}-12-31`);
      const { data, error } = await query.order(campoData, { ascending: false }).order('id', { ascending: false }).range(inicio, inicio + tamanho - 1);
      if (error) throw error;
      if (!Array.isArray(data)) throw new Error(`Resposta inválida de ${tabela}`);
      registros.push(...data);
      if (data.length < tamanho) break;
    }
    cacheSet(chave, registros);
    statusLeituras.set(chave, { origem: 'servidor', quantidade: registros.length });
    return registros;
  } catch (erro) {
    if (Array.isArray(cached)) return usarCache('falha_conexao');
    throw erro;
  }
}

export const canteirosAPI = {
  list: async () => {
    return withCacheFallback('cache_canteiros', async () => {
      const { data, error } = await supabase
        .from('canteiros')
        .select('*')
        .order('estufa', { ascending: true })
        .order('lado', { ascending: true })
        .order('vao', { ascending: true });
      if (error) throw error;
      return data || [];
    });
  },
  get: async (id) => {
    const { data, error } = await supabase.from('canteiros').select('*').eq('id', id).single();
    if (error) throw error;
    return data;
  },
  create: async (data) => {
    const payload = normalizarDadosVariedade(data);
    const { data: result, error } = await supabase.from('canteiros').insert([payload]).select().single();
    if (error) throw error;
    localStorage.removeItem('cache_canteiros');
    return result;
  },
  update: async (id, data) => {
    const payload = normalizarDadosVariedade(data);
    const { data: result, error } = await supabase.from('canteiros').update(payload).eq('id', id).select().single();
    if (error) throw error;
    localStorage.removeItem('cache_canteiros');
    return result;
  },
  delete: async (id) => {
    const { error } = await supabase.from('canteiros').delete().eq('id', id);
    if (error) throw error;
    localStorage.removeItem('cache_canteiros');
    return true;
  },
  listFinalizados: async () => {
    const { data, error } = await supabase
      .from('canteiros')
      .select('*')
      .not('data_finalizacao', 'is', null)
      .order('data_finalizacao', { ascending: false });
    if (error) throw error;
    return data || [];
  },
};

export const plantiosAPI = {
  listAll: async () => listarCompleto('plantios', 'data_plantio'),
  list: async (limit = 500) => {
    return withCacheFallback(`cache_plantios_${limit}`, async () => {
      const { data, error } = await supabase
        .from('plantios')
        .select('*')
        .order('data_plantio', { ascending: false })
        .limit(limit);
      if (error) throw error;
      return data || [];
    });
  },
  get: async (id) => {
    const { data, error } = await supabase.from('plantios').select('*').eq('id', id).single();
    if (error) throw error;
    return data;
  },
  create: async (data) => {
    const payload = normalizarDadosVariedade(data);
    const { data: result, error } = await supabase.from('plantios').insert([payload]).select().single();
    if (error) throw error;
    Object.keys(localStorage).filter(k => k.startsWith('cache_plantios')).forEach(k => localStorage.removeItem(k));
    return result;
  },
  update: async (id, data) => {
    const payload = normalizarDadosVariedade(data);
    const { data: result, error } = await supabase.from('plantios').update(payload).eq('id', id).select().single();
    if (error) throw error;
    Object.keys(localStorage).filter(k => k.startsWith('cache_plantios')).forEach(k => localStorage.removeItem(k));
    return result;
  },
  delete: async (id) => {
    const { error } = await supabase.from('plantios').delete().eq('id', id);
    if (error) throw error;
    Object.keys(localStorage).filter(k => k.startsWith('cache_plantios')).forEach(k => localStorage.removeItem(k));
    return true;
  },
  // Busca direta ao banco por semana — usada para reimprimir croqui sem limite
  listBySemana: async (semana, ano) => {
    const { data, error } = await supabase
      .from('plantios')
      .select('*')
      .eq('semana', semana)
      .order('estufa', { ascending: true })
      .order('lado', { ascending: true })
      .order('vao', { ascending: true })
      .order('canteiro', { ascending: true });
    if (error) throw error;
    // Filtrar por ano via data_plantio
    const filtered = (data || []).filter(p => {
      const y = p.data_plantio ? parseInt(p.data_plantio.split('-')[0]) : 0;
      return y === ano;
    });
    return filtered;
  },
  // Busca direta ao banco sem cache — usada após exclusão para recalcular canteiro
  listByCanteiro: async (estufa, lado, vao, canteiro) => {
    const { data, error } = await supabase
      .from('plantios')
      .select('*')
      .eq('estufa', estufa)
      .eq('lado', lado)
      .eq('vao', vao)
      .eq('canteiro', canteiro)
      .order('data_plantio', { ascending: false });
    if (error) throw error;
    return data || [];
  },
};

export const colheitasAPI = {
  listAll: async () => (await listarCompleto('colheitas', 'data_colheita')).map(normalizarColheitaParaLeitura),
  list: async (limit = 500) => {
    const data = await withCacheFallback(`cache_colheitas_${limit}`, async () => {
      const { data: result, error } = await supabase
        .from('colheitas')
        .select('*')
        .order('data_colheita', { ascending: false })
        .limit(limit);
      if (error) throw error;
      return result || [];
    });
    return (Array.isArray(data) ? data : []).map(normalizarColheitaParaLeitura);
  },
  get: async (id) => {
    const { data, error } = await supabase.from('colheitas').select('*').eq('id', id).single();
    if (error) throw error;
    return normalizarColheitaParaLeitura(data);
  },
  create: async (data) => {
    const payload = normalizarDadosVariedade(normalizarColheitaParaSalvar(data));
    const { data: result, error } = await supabase.from('colheitas').insert([payload]).select().single();
    if (error) throw error;
    // Limpar todos os caches de colheitas
    Object.keys(localStorage).filter(k => k.startsWith('cache_colheitas')).forEach(k => localStorage.removeItem(k));
    return result;
  },
  update: async (id, data) => {
    const payload = normalizarDadosVariedade(normalizarColheitaParaSalvar(data));
    const { data: result, error } = await supabase.from('colheitas').update(payload).eq('id', id).select().single();
    if (error) throw error;
    Object.keys(localStorage).filter(k => k.startsWith('cache_colheitas')).forEach(k => localStorage.removeItem(k));
    return result;
  },
  delete: async (id) => {
    const { error } = await supabase.from('colheitas').delete().eq('id', id);
    if (error) throw error;
    Object.keys(localStorage).filter(k => k.startsWith('cache_colheitas')).forEach(k => localStorage.removeItem(k));
    return true;
  },
  // O cache é salvo somente após a leitura de todas as páginas.
  listByAno: async (ano) => (await listarCompleto('colheitas', 'data_colheita', ano)).map(normalizarColheitaParaLeitura),
};

export const descartesAPI = {
  listAll: async () => listarCompleto('descartes', 'data_descarte'),
  listByAno: async (ano) => listarCompleto('descartes', 'data_descarte', ano),
  list: async (limit = 500) => {
    return withCacheFallback(`cache_descartes_${limit}`, async () => {
      const { data, error } = await supabase
        .from('descartes')
        .select('*')
        .order('data_descarte', { ascending: false })
        .limit(limit);
      if (error) throw error;
      return data || [];
    });
  },
  get: async (id) => {
    const { data, error } = await supabase.from('descartes').select('*').eq('id', id).single();
    if (error) throw error;
    return data;
  },
  create: async (data) => {
    const payload = normalizarDadosVariedade(data);
    const { data: result, error } = await supabase.from('descartes').insert([payload]).select().single();
    if (error) throw error;
    Object.keys(localStorage).filter(k => k.startsWith('cache_descartes')).forEach(k => localStorage.removeItem(k));
    return result;
  },
  update: async (id, data) => {
    const payload = normalizarDadosVariedade(data);
    const { data: result, error } = await supabase.from('descartes').update(payload).eq('id', id).select().single();
    if (error) throw error;
    Object.keys(localStorage).filter(k => k.startsWith('cache_descartes')).forEach(k => localStorage.removeItem(k));
    return result;
  },
  delete: async (id) => {
    const { error } = await supabase.from('descartes').delete().eq('id', id);
    if (error) throw error;
    Object.keys(localStorage).filter(k => k.startsWith('cache_descartes')).forEach(k => localStorage.removeItem(k));
    return true;
  },
};

export const previsaoColheitaAPI = {
  list: async (limit = 500) => {
    return withCacheFallback(`cache_previsao_${limit}`, async () => {
      const { data, error } = await supabase
        .from('previsao_colheita')
        .select('*')
        .order('ano', { ascending: false })
        .order('semana', { ascending: false })
        .limit(limit);
      if (error) throw error;
      return data || [];
    });
  },
  get: async (id) => {
    const { data, error } = await supabase.from('previsao_colheita').select('*').eq('id', id).single();
    if (error) throw error;
    return data;
  },
  create: async (data) => {
    const payload = normalizarDadosVariedade(data);
    const { data: result, error } = await supabase.from('previsao_colheita').insert([payload]).select().single();
    if (error) throw error;
    localStorage.removeItem('cache_previsao_500');
    return result;
  },
  update: async (id, data) => {
    const payload = normalizarDadosVariedade(data);
    const { data: result, error } = await supabase.from('previsao_colheita').update(payload).eq('id', id).select().single();
    if (error) throw error;
    localStorage.removeItem('cache_previsao_500');
    return result;
  },
  delete: async (id) => {
    const { error } = await supabase.from('previsao_colheita').delete().eq('id', id);
    if (error) throw error;
    localStorage.removeItem('cache_previsao_500');
    return true;
  },
};

export const mudasSobradasAPI = {
  list: async () => {
    return withCacheFallback('cache_mudas_sobradas', async () => {
      const { data, error } = await supabase
        .from('mudas_sobradas')
        .select('*')
        .order('ano', { ascending: false })
        .order('semana', { ascending: false });
      if (error) throw error;
      return data || [];
    });
  },
  create: async (data) => {
    const { data: result, error } = await supabase.from('mudas_sobradas').insert([data]).select().single();
    if (error) throw error;
    localStorage.removeItem('cache_mudas_sobradas');
    return result;
  },
  delete: async (id) => {
    const { error } = await supabase.from('mudas_sobradas').delete().eq('id', id);
    if (error) throw error;
    localStorage.removeItem('cache_mudas_sobradas');
    return true;
  },
};

// ─── Pautas da Semana ────────────────────────────────────────────────────────
// Tabela: pauta_semana
// Colunas: id, semana, ano, cooperflora_oferta, cooperflora_mercado,
//          meta_oferta, meta_mercado, meta_barracão, observacoes, created_at
export const pautaSemanaAPI = {
  list: async () => {
    return withCacheFallback('cache_pauta_semana', async () => {
      const { data, error } = await supabase
        .from('pauta_semana')
        .select('*')
        .order('ano', { ascending: false })
        .order('semana', { ascending: false });
      if (error) throw error;
      return data || [];
    });
  },
  getBySemana: async (semana, ano) => {
    const { data, error } = await supabase
      .from('pauta_semana')
      .select('*')
      .eq('semana', semana)
      .eq('ano', ano)
      .maybeSingle();
    if (error) throw error;
    return data;
  },
  upsert: async (semana, ano, payload) => {
    // Verifica se já existe registro para essa semana/ano
    const existing = await pautaSemanaAPI.getBySemana(semana, ano);
    let result;
    if (existing) {
      const { data, error } = await supabase
        .from('pauta_semana')
        .update(payload)
        .eq('id', existing.id)
        .select()
        .single();
      if (error) throw error;
      result = data;
    } else {
      const { data, error } = await supabase
        .from('pauta_semana')
        .insert([{ semana, ano, ...payload }])
        .select()
        .single();
      if (error) throw error;
      result = data;
    }
    localStorage.removeItem('cache_pauta_semana');
    return result;
  },
};


// ─── Colhido × Recebido ──────────────────────────────────────────────────────
// Uma conferência de cestos de crisântemos por dia.
export const colhidoRecebidoAPI = {
  list: async (limit = 120) => {
    return withCacheFallback('cache_colhido_recebido', async () => {
      const { data, error } = await supabase
        .from('conferencia_colhido_recebido')
        .select('*')
        .order('data_conferencia', { ascending: false })
        .limit(limit);
      if (error) throw error;
      return data || [];
    });
  },
  getByData: async (dataConferencia) => {
    const { data, error } = await supabase
      .from('conferencia_colhido_recebido')
      .select('*')
      .eq('data_conferencia', dataConferencia)
      .maybeSingle();
    if (error) throw error;
    return data;
  },
  upsert: async (dataConferencia, payload) => {
    const existing = await colhidoRecebidoAPI.getByData(dataConferencia);
    let result;
    if (existing) {
      const { data, error } = await supabase
        .from('conferencia_colhido_recebido')
        .update(payload)
        .eq('id', existing.id)
        .select()
        .single();
      if (error) throw error;
      result = data;
    } else {
      const { data, error } = await supabase
        .from('conferencia_colhido_recebido')
        .insert([{ data_conferencia: dataConferencia, ...payload }])
        .select()
        .single();
      if (error) throw error;
      result = data;
    }
    localStorage.removeItem('cache_colhido_recebido');
    return result;
  },
};


// ─── Plano de Separação ──────────────────────────────────────────────────────
// Planejamento semanal em cestos por variedade de crisântemo e destino.
export const planoSeparacaoAPI = {
  listBySemana: async (semana, ano) => {
    const cacheKey = `cache_plano_separacao_${ano}_${semana}`;
    return withCacheFallback(cacheKey, async () => {
      const { data, error } = await supabase
        .from('plano_separacao')
        .select('*')
        .eq('semana', semana)
        .eq('ano', ano)
        .order('variedade');
      if (error) throw error;
      return data || [];
    });
  },
  upsert: async (semana, ano, variedade, payload) => {
    const { data, error } = await supabase
      .from('plano_separacao')
      .upsert(
        [{ semana, ano, variedade, ...payload }],
        { onConflict: 'semana,ano,variedade' },
      )
      .select()
      .single();
    if (error) throw error;
    localStorage.removeItem(`cache_plano_separacao_${ano}_${semana}`);
    return data;
  },
  delete: async (id, semana, ano) => {
    const { error } = await supabase.from('plano_separacao').delete().eq('id', id);
    if (error) throw error;
    localStorage.removeItem(`cache_plano_separacao_${ano}_${semana}`);
    return true;
  },
};
