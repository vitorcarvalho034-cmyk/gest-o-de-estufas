import { getHastesColheita, numeroSeguro } from './colheitaHastes.js';
import { normalizarVariedade, VARIEDADES_FIXAS } from './coresVariedades.js';
import { ESTUFA_VAOS } from './estufasConfig.js';

const DIA = 86400000;
const VAZIO = Object.freeze([]);
const lista = (valor) => Array.isArray(valor) ? valor : VAZIO;
const limpar = (nome) => String(nome || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('pt-BR').replace(/\s+/g, ' ').trim();
const nomesCache = new Map();
const fixas = new Set(VARIEDADES_FIXAS.map(limpar));

// O cache armazena apenas nomes, nunca registros ou resultados mutáveis.
function infoVariedade(nome = '') {
  const texto = String(nome || '').trim();
  if (!nomesCache.has(texto)) {
    if (nomesCache.size >= 2048) nomesCache.clear();
    const canonico = String(normalizarVariedade(texto) || '').trim();
    const chave = limpar(canonico);
    const girassol = /girassol|sunflower|helianthus/.test(chave);
    nomesCache.set(texto, { nome: canonico, chave, fixa: !girassol && (fixas.has(chave)
      || /statice|limonium|macarron|sinzii|tasmania|klara|piuma|shooting star|oshi|supreme/.test(chave)) });
  }
  return nomesCache.get(texto);
}

export function nomeVariedadeCiclo(nome = '') {
  return infoVariedade(nome).nome;
}

export function chaveVariedadeCiclo(nome = '') {
  return infoVariedade(nome).chave;
}

export function variedadeContinua(nome = '') {
  // Girassol é de ciclo, mesmo quando o snapshot do canteiro misto diz fixo.
  return infoVariedade(nome).fixa;
}

export function nomesRegistroCiclo(registro = {}) {
  const itens = lista(registro?.variedades);
  return itens.length ? itens.map((item) => typeof item === 'string' ? item : item?.nome || item?.variedade || '')
    : [registro?.variedade || ''];
}

export function culturaFixaCiclo(registro = {}) {
  const nomes = nomesRegistroCiclo(registro).filter((nome) => String(nome).trim());
  return nomes.length ? nomes.every(variedadeContinua) : registro?.tipo_cultura === 'fixo';
}

export function dataCivilCiclo(valor) {
  const data = String(valor || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(data)) return null;
  const instante = Date.parse(`${data}T00:00:00Z`);
  return Number.isFinite(instante) && new Date(instante).toISOString().slice(0, 10) === data ? data : null;
}

const diasEntre = (inicio, fim) => (Date.parse(`${fim}T00:00:00Z`) - Date.parse(`${inicio}T00:00:00Z`)) / DIA;
const somarDias = (data, dias) => new Date(Date.parse(`${data}T00:00:00Z`) + Math.round(dias) * DIA).toISOString().slice(0, 10);
const hojeCivil = (hoje) => dataCivilCiclo(hoje) || new Date().toISOString().slice(0, 10);

export function localCiclo(registro = {}) {
  return `${Number(registro?.estufa)}|${String(registro?.lado || '').trim().toUpperCase()}|${Number(registro?.vao)}|${Number(registro?.canteiro ?? registro?.numero)}`;
}

export function localValidoCiclo(registro = {}) {
  const vao = Number(registro?.vao);
  const numero = Number(registro?.canteiro ?? registro?.numero);
  return ['A', 'B'].includes(String(registro?.lado || '').trim().toUpperCase())
    && Number.isInteger(vao) && vao > 0 && vao <= (ESTUFA_VAOS[Number(registro?.estufa)] || 0)
    && Number.isInteger(numero) && numero >= 1 && numero <= 4;
}

export function selecionarLocalCiclo({ estufa, vaos = [], vao = 'all' } = {}) {
  const selecionados = new Set(lista(vaos).filter((v) => v !== '' && v !== null && v !== 'all').map(Number));
  if (!selecionados.size && vao !== 'all' && vao !== undefined && vao !== null && vao !== '') selecionados.add(Number(vao));
  return (registro) => !!registro && (estufa === undefined || estufa === null || estufa === 'all' || Number(registro.estufa) === Number(estufa))
    && (!selecionados.size || selecionados.has(Number(registro.vao)));
}

function itensPlantio(plantio) {
  const variedades = lista(plantio.variedades);
  return variedades.length ? variedades.map((item) => ({ nome: typeof item === 'string' ? item : item?.nome || item?.variedade || '', quantidade: typeof item === 'string' ? 0 : numeroSeguro(item?.quantidade) }))
    : [{ nome: plantio.variedade || '', quantidade: numeroSeguro(plantio.quantidade) }];
}

const dataFechamento = (registro) => dataCivilCiclo(registro?.data_finalizacao || registro?.data_encerramento || registro?.data_fim);

/**
 * Índice compartilhado. Intervalos são [plantio, próximo plantio); fechamento
 * explícito é inclusivo. Snapshot só pode fechar o último ciclo com início igual.
 * Não soma totais de snapshot em eventos nem associa nomes ausentes/incompatíveis.
 */
export function construirIndiceCiclosEstufas({ canteiros = [], plantios = [], colheitas = [], descartes = [], estufa, hoje } = {}) {
  const atual = hojeCivil(hoje);
  const noLocal = selecionarLocalCiclo({ estufa });
  const snapshots = new Map(lista(canteiros).filter((c) => noLocal(c) && localValidoCiclo(c)).map((c) => [localCiclo(c), c]));
  const porLocal = new Map();
  for (const plantio of lista(plantios)) {
    if (!noLocal(plantio) || !localValidoCiclo(plantio)) continue;
    const inicio = dataCivilCiclo(plantio.data_plantio);
    if (!inicio) continue;
    const local = localCiclo(plantio);
    if (!porLocal.has(local)) porLocal.set(local, new Map());
    const mapa = porLocal.get(local);
    if (!mapa.has(inicio)) mapa.set(inicio, { id: `${local}|${inicio}`, local, estufa: Number(plantio.estufa), vao: Number(plantio.vao), inicio, plantas: new Map(), plantios: [], colheitas: [], descartes: [], proximo: null, fim: null, origem: null });
    const ciclo = mapa.get(inicio);
    ciclo.plantios.push(plantio);
    for (const item of itensPlantio(plantio)) {
      const chave = chaveVariedadeCiclo(item.nome);
      if (!ciclo.plantas.has(chave)) ciclo.plantas.set(chave, { chave, nome: nomeVariedadeCiclo(item.nome), quantidade: 0, fixa: variedadeContinua(item.nome) || (!chave && plantio.tipo_cultura === 'fixo') });
      ciclo.plantas.get(chave).quantidade += item.quantidade;
    }
  }
  const ciclos = [];
  for (const [local, mapa] of porLocal) {
    const ordenados = [...mapa.values()].sort((a, b) => a.inicio.localeCompare(b.inicio));
    const snapshot = snapshots.get(local);
    const inicioSnapshot = dataCivilCiclo(snapshot?.data_plantio_ultimo) || dataCivilCiclo(snapshot?.data_plantio);
    ordenados.forEach((ciclo, i) => {
      ciclo.proximo = ordenados[i + 1]?.inicio || null;
      const candidatos = ciclo.plantios.map(dataFechamento);
      if (i === ordenados.length - 1 && inicioSnapshot === ciclo.inicio) candidatos.push(dataFechamento(snapshot));
      const fechamento = candidatos.filter((d) => d && d >= ciclo.inicio && d <= atual && (!ciclo.proximo || d < ciclo.proximo)).sort().at(-1);
      if (fechamento) { ciclo.fim = fechamento; ciclo.origem = 'explicito'; }
      else if (ciclo.proximo && ciclo.proximo <= atual) { ciclo.fim = somarDias(ciclo.proximo, -1); ciclo.origem = 'replantio'; }
      ciclos.push(ciclo);
    });
    porLocal.set(local, ordenados);
  }
  const localizar = (registro, campoData) => {
    const data = dataCivilCiclo(registro?.[campoData]);
    if (!data || !noLocal(registro) || !localValidoCiclo(registro)) return null;
    const ordenados = porLocal.get(localCiclo(registro)) || VAZIO;
    let esquerda = 0;
    let direita = ordenados.length - 1;
    let ciclo = null;
    while (esquerda <= direita) {
      const meio = (esquerda + direita) >>> 1;
      if (ordenados[meio].inicio <= data) { ciclo = ordenados[meio]; esquerda = meio + 1; }
      else direita = meio - 1;
    }
    if (!ciclo || (ciclo.proximo && data >= ciclo.proximo) || (ciclo.origem === 'explicito' && data > ciclo.fim)) return null;
    const chave = chaveVariedadeCiclo(registro.variedade || '');
    return chave && ciclo.plantas.has(chave) ? ciclo : null;
  };
  for (const colheita of lista(colheitas)) {
    const ciclo = localizar(colheita, 'data_colheita');
    if (ciclo) ciclo.colheitas.push(colheita);
  }
  for (const descarte of lista(descartes)) {
    const ciclo = localizar(descarte, 'data_descarte');
    if (ciclo) ciclo.descartes.push(descarte);
  }
  return { ciclos, porLocal, snapshots, localizar, hoje: atual };
}

export function construirHistoricoCiclosEstufas({ canteiros = [], plantios = [], colheitas = [], descartes = [], estufa, vaos = [], variedade = '', hoje } = {}) {
  const indice = construirIndiceCiclosEstufas({ canteiros, plantios, colheitas, descartes, estufa, hoje });
  const noLocal = selecionarLocalCiclo({ estufa, vaos });
  const filtro = chaveVariedadeCiclo(variedade);
  const linhas = new Map();
  for (const ciclo of indice.ciclos) {
    if (!noLocal(ciclo)) continue;
    const plantas = [...ciclo.plantas.values()].filter((p) => !p.fixa && (!filtro || p.chave === filtro));
    if (!plantas.length) continue;
    const id = `${ciclo.estufa}|${ciclo.vao}|${ciclo.inicio}`;
    if (!linhas.has(id)) linhas.set(id, { id, vao: ciclo.vao, data_plantio: ciclo.inicio, data_fim: null, situacao: '', origem_fechamento: null, variedades: '', canteiros: 0, plantado: 0, hastes: 0, hastes_associadas: 0, descartadas: 0, produtividade: null, ciclo_medio_dias: null, sem_base: 0, nomes: new Set(), partes: [], dias: [] });
    const linha = linhas.get(id);
    linha.canteiros += 1;
    linha.partes.push(ciclo);
    plantas.forEach((p) => { linha.plantado += p.quantidade; if (p.nome) linha.nomes.add(p.nome); if (!p.chave && p.quantidade > 0) linha.sem_base += 1; });
    let primeira = null;
    for (const colheita of ciclo.colheitas) {
      const chave = chaveVariedadeCiclo(colheita.variedade);
      if (variedadeContinua(colheita.variedade) || (filtro && chave !== filtro)) continue;
      const hastes = getHastesColheita(colheita);
      linha.hastes += hastes;
      if (ciclo.plantas.get(chave)?.quantidade > 0) {
        linha.hastes_associadas += hastes;
        const data = dataCivilCiclo(colheita.data_colheita);
        if (hastes > 0 && data <= indice.hoje && (!primeira || data < primeira)) primeira = data;
      } else if (hastes > 0) linha.sem_base += 1;
    }
    for (const descarte of ciclo.descartes) {
      const chave = chaveVariedadeCiclo(descarte.variedade);
      if (variedadeContinua(descarte.variedade) || (filtro && chave !== filtro)) continue;
      linha.descartadas += numeroSeguro(descarte.quantidade);
      if (!(ciclo.plantas.get(chave)?.quantidade > 0) && numeroSeguro(descarte.quantidade) > 0) linha.sem_base += 1;
    }
    if (primeira) linha.dias.push(diasEntre(ciclo.inicio, primeira));
  }
  return [...linhas.values()].map(({ nomes, partes, dias, ...linha }) => {
    const fechadas = partes.every((c) => c.fim);
    const origens = new Set(partes.map((c) => c.origem));
    linha.data_fim = fechadas ? partes.map((c) => c.fim).sort().at(-1) : null;
    linha.origem_fechamento = fechadas ? (origens.size === 1 ? partes[0].origem : 'misto') : null;
    linha.situacao = linha.data_plantio > indice.hoje ? 'Futuro'
      : fechadas ? (linha.origem_fechamento === 'explicito' ? 'Encerrado (registro explícito)' : linha.origem_fechamento === 'replantio' ? 'Anterior (delimitado por replantio)' : 'Encerrado (fechamento misto)')
        : partes.some((c) => c.fim) ? 'Parcial (canteiros ainda ativos)' : linha.hastes > 0 ? 'Ativo (colheita parcial)' : 'Ativo';
    linha.variedades = [...nomes].sort((a, b) => a.localeCompare(b, 'pt-BR')).join(', ') || 'Não informada';
    const baseValida = partes.reduce((soma, ciclo) => soma + [...ciclo.plantas.values()]
      .filter((p) => !p.fixa && p.chave && (!filtro || p.chave === filtro)).reduce((total, p) => total + p.quantidade, 0), 0);
    linha.produtividade = baseValida > 0 && (linha.hastes_associadas > 0 || (linha.hastes === 0 && linha.sem_base === 0))
      ? (linha.hastes_associadas / baseValida) * 100 : null;
    linha.ciclo_medio_dias = dias.length ? dias.reduce((s, d) => s + d, 0) / dias.length : null;
    return linha;
  }).sort((a, b) => b.data_plantio.localeCompare(a.data_plantio) || a.vao - b.vao);
}

function primeiraColheita(ciclo, chave, hoje) {
  let primeira = null;
  for (const colheita of ciclo.colheitas) {
    const data = dataCivilCiclo(colheita.data_colheita);
    if (chaveVariedadeCiclo(colheita.variedade) === chave && getHastesColheita(colheita) > 0 && data && data <= hoje && (!primeira || data < primeira)) primeira = data;
  }
  return primeira;
}

/** Previsão de primeira colheita, não de fim de ciclo ou de volume produzido. */
export function estimarPrevisaoColheita({ canteiro, plantios = [], colheitas = [], canteiros = [], hoje } = {}) {
  const semPrevisao = (explicacao, fonte = 'sem_base') => ({ data_estimada: null, media_dias: null, amostras: 0, fonte, explicacao, por_variedade: [] });
  if (!canteiro || !localValidoCiclo(canteiro)) return semPrevisao('Canteiro sem localização válida.');
  const snapshots = lista(canteiros).filter((c) => localCiclo(c) !== localCiclo(canteiro)).concat(canteiro);
  const indice = construirIndiceCiclosEstufas({ canteiros: snapshots, plantios, colheitas, estufa: canteiro.estufa, hoje });
  const locais = indice.porLocal.get(localCiclo(canteiro)) || VAZIO;
  const atual = locais.at(-1);
  // Um plantio real mais recente sempre prevalece sobre campos antigos do snapshot.
  const inicio = atual?.inicio || dataCivilCiclo(canteiro.data_plantio_ultimo) || dataCivilCiclo(canteiro.data_plantio);
  if (!inicio) return semPrevisao('Sem data válida de início; não é possível estimar a primeira colheita.');
  if (atual?.fim || (dataFechamento(canteiro) && dataFechamento(canteiro) <= indice.hoje && dataFechamento(canteiro) >= inicio && !atual)) return semPrevisao('O ciclo atual está encerrado; um novo plantio é necessário para uma nova previsão.', 'encerrado');
  const nomes = atual ? [...atual.plantas.values()].map((p) => p.nome) : nomesRegistroCiclo(canteiro);
  const unicas = new Map(nomes.filter((n) => String(n).trim()).map((n) => [chaveVariedadeCiclo(n), nomeVariedadeCiclo(n)]));
  if (!unicas.size) return semPrevisao('Variedade não informada; não é possível associar uma base histórica.');
  const por_variedade = [...unicas].map(([chave, variedade]) => {
    const base = { variedade, data_estimada: null, media_dias: null, amostras: 0, fonte: 'sem_base', explicacao: '' };
    if (variedadeContinua(variedade)) return { ...base, fonte: 'cultura_continua', explicacao: 'Cultura contínua: não utiliza previsão de ciclo.' };
    const registrada = atual && primeiraColheita(atual, chave, indice.hoje);
    if (registrada) return { ...base, data_estimada: registrada, fonte: 'colheita_registrada', explicacao: 'Primeira colheita já registrada neste ciclo; esta data é observada, não uma previsão.' };
    const candidatos = [];
    for (const ciclo of indice.ciclos) {
      if (ciclo.inicio >= inicio || !ciclo.fim || ciclo.fim > indice.hoje || !(ciclo.plantas.get(chave)?.quantidade > 0)) continue;
      const primeira = primeiraColheita(ciclo, chave, indice.hoje);
      if (primeira) candidatos.push({ ciclo, dias: diasEntre(ciclo.inicio, primeira) });
    }
    const niveis = [
      ['mesmo_canteiro', candidatos.filter((a) => a.ciclo.local === localCiclo(canteiro))],
      ['mesmo_vao', candidatos.filter((a) => a.ciclo.vao === Number(canteiro.vao))],
      ['mesma_estufa', candidatos],
    ];
    const nivel = niveis.find(([, amostras]) => amostras.length);
    if (!nivel) return { ...base, data_estimada: somarDias(inicio, 84), media_dias: 84, fonte: 'referencia_84_dias', explicacao: 'Sem base histórica encerrada da mesma variedade. Referência de 84 dias (12 semanas), sem garantia de precisão.' };
    const [localidade, possiveis] = nivel;
    const explicitos = possiveis.filter((a) => a.ciclo.origem === 'explicito');
    const amostras = explicitos.length ? explicitos : possiveis;
    const inferido = !explicitos.length;
    const media = amostras.reduce((s, a) => s + a.dias, 0) / amostras.length;
    const rotulo = { mesmo_canteiro: 'mesmo canteiro', mesmo_vao: 'mesmo vão', mesma_estufa: 'mesma estufa' }[localidade];
    return { ...base, data_estimada: somarDias(inicio, media), media_dias: media, amostras: amostras.length, fonte: `${localidade}_${inferido ? 'replantio_inferido' : 'encerrado_explicito'}`, explicacao: `Média até a primeira colheita de ${amostras.length} ciclo(s) da mesma variedade ${localidade === 'mesma_estufa' ? 'na' : 'no'} ${rotulo}. ${inferido ? 'Encerramento inferido pelo próximo plantio; não há data exata de fechamento.' : 'Fechamentos explicitamente registrados.'} Estimativa, não garantia de precisão.` };
  });
  const previstas = por_variedade.filter((p) => p.data_estimada && p.fonte !== 'colheita_registrada').sort((a, b) => a.data_estimada.localeCompare(b.data_estimada));
  const principal = previstas[0] || por_variedade.find((p) => p.fonte === 'colheita_registrada');
  if (!principal) return { ...semPrevisao('Somente culturas contínuas: sem previsão de ciclo.', 'cultura_continua'), por_variedade };
  const { variedade, ...resultado } = principal;
  const criterio = por_variedade.length > 1 ? previstas.length
    ? `Card: data mais próxima entre variedades ainda sem primeira colheita (${variedade}). `
    : 'As variedades de ciclo já possuem primeira colheita registrada; o card mostra uma data observada. ' : '';
  return { ...resultado, explicacao: `${criterio}${resultado.explicacao}`, por_variedade };
}
