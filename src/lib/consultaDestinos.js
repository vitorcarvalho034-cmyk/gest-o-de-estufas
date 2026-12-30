import { VARIEDADES } from './variedades.js';
import { normalizarVariedade } from './coresVariedades.js';

// Referência de destinos informada pela fazenda. Não limita as melhores escolhidas manualmente.
export const PREFERENCIAS_DESTINOS = [
  ['Brasiliana', true, false], ['Frozen', false, false], ['Jamaica', true, false],
  ['Lexy', true, true], ['Marielle', true, true], ['Naivasha', false, false],
  ['Quinty', true, true], ['Abbey', true, true], ['Abbey Flame', true, true],
  ['Alemani', false, false], ['Anastasia Dark Green', true, false],
  ['Anastasia Fuego Dark', true, false], ['Anastasia Chispa', true, false],
  ['Anastasia Cipria', true, false], ['Anastasia Fiebre', true, false],
  ['Anastasia Lotso', true, false], ['Eirini', true, true], ['Ibra', true, true],
  ['Kalua', true, false], ['Legend', true, true], ['Procida', true, false],
  ['Sakura', true, false], ['Sorbet Vanilla', true, false], ['Varese', true, true],
  ['Vespa Cream', false, true], ['Vespa Pink', true, true], ['Vespa Salmon', true, true],
  ['Vespa Splendid', true, true], ['Vespa White', true, true], ['Zembla Green', false, false],
  ['Avila', false, false], ['Calimero Orange', true, true], ['Calimero Pink', true, true],
  ['Calimero Snow', true, true], ['Calimero Sunny', true, true], ['Chikorita', true, true],
  ['Dutchmaster', false, false], ['Felipe', false, true], ['Jinda', false, false],
  ['La Porta', false, false], ['Maverick White', true, true], ['Paintball Sunny', true, true],
  ['Paulina', false, false], ['Rejumbo', true, true], ['Resq', false, true],
  ['Sainz', true, true], ['Zinta', true, false],
].map(([variedade, oferta, mercado]) => ({ variedade, oferta, mercado }));

export function nomeVariedadeConsulta(valor) {
  if (typeof valor !== 'string') return '';
  const nome = normalizarVariedade(valor.trim().replace(/\s+/g, ' ')).toUpperCase();
  const aliases = { FROZZEN: 'FROZEN', NAIVAISHA: 'NAIVASHA', NAVASHA: 'NAIVASHA', 'LA PORTA': 'LAPORTA' };
  const chave = nome.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  return aliases[chave] || nome;
}

function chaveBusca(valor) {
  return String(valor || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().trim();
}

export function listarVariedadesConsulta(variedadesExtras = []) {
  const preferencias = new Map(PREFERENCIAS_DESTINOS.map(p => [nomeVariedadeConsulta(p.variedade), p]));
  const nomes = [...VARIEDADES, ...preferencias.keys(), ...(Array.isArray(variedadesExtras) ? variedadesExtras : [])];
  return [...new Set(nomes.map(nomeVariedadeConsulta).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt-BR')).map(nome => {
    const p = preferencias.get(nome);
    return { nome, oferta: p?.oferta === true, mercado: p?.mercado === true, barracao: true, definida: !!p };
  });
}

// Filtro da referência de destinos; as melhores são definidas livremente pelo responsável.
export function filtrarVariedadesConsulta(lista = [], { destino = 'Todas', busca = '' } = {}) {
  const termo = chaveBusca(busca);
  const alias = chaveBusca(nomeVariedadeConsulta(busca));
  return (Array.isArray(lista) ? lista : []).filter(v => {
    const permitido = destino === 'Todas' || (destino === 'Oferta' && v.oferta) || (destino === 'Mercado' && v.mercado) || (destino === 'Barracão' && v.barracao);
    return permitido && (!termo || chaveBusca(v.nome).includes(termo) || chaveBusca(v.nome).includes(alias));
  });
}

export function normalizarSelecoesMelhores(rows = []) {
  const resultado = {};
  for (const row of Array.isArray(rows) ? rows : []) {
    const nome = nomeVariedadeConsulta(row?.variedade);
    if (!nome) continue;
    const anterior = resultado[nome] || {};
    resultado[nome] = { oferta: anterior.oferta === true || row.melhor_oferta === true, mercado: anterior.mercado === true || row.melhor_mercado === true };
  }
  return resultado;
}

export function consultarMelhores(lista, selecoes = {}, filtro = {}) {
  const { destino = 'Todas', busca = '' } = filtro;
  return filtrarVariedadesConsulta(lista, { busca }).filter(v => destino === 'Todas'
    || (destino === 'Barracão' && v.barracao)
    || (destino === 'Oferta' && selecoes[v.nome]?.oferta === true)
    || (destino === 'Mercado' && selecoes[v.nome]?.mercado === true));
}
