import moment from "moment";
import { isVariedadeFixa, isVariedadeGirassol, normalizarVariedade } from "./coresVariedades.js";
import { getHastesColheita, isArea5Registro, isStatice, isLimonium } from "./colheitaHastes.js";
import { getVaos } from "./estufasConfig.js";
import { VARIEDADES } from "./variedades.js";

export class RegraPlantioError extends Error {
  constructor(message, conflitos = []) {
    super(message);
    this.name = "RegraPlantioError";
    this.conflitos = conflitos;
  }
}

const nomeItem = (item) => String(item?.nome || item?.variedade || "").trim();
const chaveNome = (nome) => normalizarVariedade(String(nome)).toLocaleLowerCase("pt-BR");
const crisantemosOficiais = new Set(VARIEDADES.filter(nome => !isVariedadeFixa(nome)).map(chaveNome));
export const chaveCanteiroPlantio = (p) => `${Number(p.estufa)}|${p.lado}|${Number(p.vao)}|${Number(p.canteiro ?? p.numero)}`;
const chaveVao = (p) => `${Number(p.estufa)}|${Number(p.vao)}`;
const dataValida = (data) => typeof data === "string" && moment(data, "YYYY-MM-DD", true).isValid();
const variedadesAtivas = (c) => (Array.isArray(c?.variedades) ? c.variedades : []).filter(v => nomeItem(v) && (v.quantidade == null || Number(v.quantidade) > 0));

export function isFlorContinua(nome, canteiro = {}) {
  // Culturas anuais conhecidas nunca herdam a exceção de um canteiro fixo.
  if (isVariedadeGirassol(nome) || crisantemosOficiais.has(chaveNome(nome)) || /^cris[aâ]ntemo$/i.test(String(nome).trim())) return false;
  return canteiro.tipo_cultura === "fixo" || isVariedadeFixa(nome) || isStatice(nome) || isLimonium(nome) || /statice/i.test(nome);
}

export function canteiroExigeFechamento(canteiro) {
  if (!canteiro || isArea5Registro(canteiro)) return false;
  return variedadesAtivas(canteiro).some(v => !isFlorContinua(nomeItem(v), canteiro));
}

export function conflitosNovoPlantio(registros, canteiros, ignorarIds = new Set()) {
  const vaos = new Set(registros.filter(p => !isArea5Registro(p)).map(chaveVao));
  return canteiros.filter(c => vaos.has(chaveVao(c)) && canteiroExigeFechamento(c) && !ignorarIds.has(c.id));
}

// Leitura direta, paginada, sem cache ou fallback: erro/retorno inválido bloqueiam a operação.
// O cliente é injetado para permitir testes sem rede e sem dados reais.
export async function lerRegistrosPlantioConfiaveis(cliente, tabela, filtros = {}) {
  const registros = [];
  const tamanho = 500;
  for (let inicio = 0; ; inicio += tamanho) {
    let consulta = cliente.from(tabela).select("*");
    for (const [campo, valor] of Object.entries(filtros)) consulta = consulta.eq(campo, valor);
    const { data, error } = await consulta.order("id", { ascending: true }).range(inicio, inicio + tamanho - 1);
    if (error) throw new RegraPlantioError(`Não foi possível verificar ${tabela} no banco: ${error.message || String(error)}. Nenhum novo plantio será autorizado com dados antigos.`);
    if (!Array.isArray(data)) throw new RegraPlantioError(`Resposta inválida ao verificar ${tabela}; operação bloqueada.`);
    registros.push(...data);
    if (data.length < tamanho) return registros;
  }
}

export function semanaAnoPlantio(plantio) {
  if (!dataValida(plantio?.data_plantio)) throw new RegraPlantioError("Plantio sem data válida; não é possível identificar a semana/ano do croqui.");
  const data = moment(plantio.data_plantio, "YYYY-MM-DD", true);
  return { semana: data.isoWeek(), ano: data.isoWeekYear(), data: plantio.data_plantio };
}

export function selecionarUltimoCroqui(plantios) {
  if (!plantios.length) return [];
  const ordenados = [...plantios].sort((a, b) => semanaAnoPlantio(b).data.localeCompare(semanaAnoPlantio(a).data));
  const ultima = semanaAnoPlantio(ordenados[0]);
  const daSemana = ordenados.filter(p => {
    const ref = semanaAnoPlantio(p);
    return ref.semana === ultima.semana && ref.ano === ultima.ano;
  });
  const datasRecentes = new Map();
  for (const p of daSemana) {
    const chave = chaveCanteiroPlantio(p);
    if (!datasRecentes.has(chave)) datasRecentes.set(chave, p.data_plantio);
  }
  // Manter todas as variedades da mesma data, mas não copiar ciclos superados
  // de um canteiro que teve mais de um plantio na mesma semana.
  return daSemana.filter(p => datasRecentes.get(chaveCanteiroPlantio(p)) === p.data_plantio);
}

export function registrosDoCroqui(vaos, estufa) {
  const registros = [];
  const usados = new Set();
  for (const vao of vaos) {
    if (!vao.vaoNum) throw new RegraPlantioError("Selecione o número do vão em todos os blocos.");
    if (usados.has(Number(vao.vaoNum))) throw new RegraPlantioError(`Vão ${vao.vaoNum} repetido no croqui. Reúna seus canteiros em um único bloco.`);
    usados.add(Number(vao.vaoNum));
    if (!dataValida(vao.data)) throw new RegraPlantioError(`Informe uma data válida para o Vão ${vao.vaoNum}.`);
    for (const [ladoKey, lado] of [["ladoA", "A"], ["ladoB", "B"]]) {
      vao[ladoKey].canteiros.forEach((itens, indice) => {
        for (const item of itens) {
          if (!nomeItem(item) && (item.quantidade === "" || item.quantidade == null)) continue;
          const data = item.plantioId && vao.data === vao.dataOriginal ? item.dataOriginal : vao.data;
          registros.push({
            ...(item.plantioId ? { id: item.plantioId } : {}),
            estufa: Number(estufa), lado, vao: Number(vao.vaoNum), canteiro: indice + 1,
            variedade: nomeItem(item), quantidade: Number(item.quantidade), data_plantio: data,
            semana: moment(data, "YYYY-MM-DD", true).isoWeek(),
          });
        }
      });
    }
  }
  return registros;
}

export function validarLotePlantio(registros) {
  if (!registros.length) throw new RegraPlantioError("Adicione pelo menos uma variedade com quantidade.");
  const porCanteiro = new Map();
  for (const p of registros) {
    if (!Number.isInteger(Number(p.estufa)) || Number(p.estufa) < 1 || Number(p.estufa) > 5 ||
        !p.lado || (!isArea5Registro(p) && !["A", "B"].includes(p.lado)) ||
        !Number.isInteger(Number(p.vao)) || Number(p.vao) < 1 || (!isArea5Registro(p) && Number(p.vao) > getVaos(p.estufa)) ||
        !Number.isInteger(Number(p.canteiro)) || Number(p.canteiro) < 1 || Number(p.canteiro) > 4) {
      throw new RegraPlantioError("Selecione uma localização válida para todos os plantios.");
    }
    if (!nomeItem(p) || !Number.isSafeInteger(Number(p.quantidade)) || Number(p.quantidade) <= 0) {
      throw new RegraPlantioError(`Informe variedade e quantidade inteira positiva em E${p.estufa} ${p.lado} V${p.vao}-C${p.canteiro}.`);
    }
    if (!dataValida(p.data_plantio)) throw new RegraPlantioError("Informe uma data de plantio válida.");
    const chave = `${chaveCanteiroPlantio(p)}|${p.data_plantio}`;
    const grupo = porCanteiro.get(chave) || { total: 0, nomes: new Set() };
    grupo.total += Number(p.quantidade);
    grupo.nomes.add(chaveNome(p.variedade));
    if (grupo.total > 2000) throw new RegraPlantioError(`Canteiro E${p.estufa} ${p.lado} V${p.vao}-C${p.canteiro} ultrapassa 2000 mudas no lote.`);
    if (grupo.nomes.size > 4) throw new RegraPlantioError(`Canteiro E${p.estufa} ${p.lado} V${p.vao}-C${p.canteiro} ultrapassa 4 variedades.`);
    porCanteiro.set(chave, grupo);
  }
}

function inicioAtual(canteiro, plantios) {
  // Qualquer variedade com nova data no canteiro delimita outro ciclo.
  // Campo salvo antigo nunca prevalece sobre um plantio mais recente.
  const datas = plantios.filter(p => chaveCanteiroPlantio(p) === chaveCanteiroPlantio(canteiro) && dataValida(p.data_plantio))
    .map(p => p.data_plantio);
  if (dataValida(canteiro?.data_plantio_ultimo)) datas.push(canteiro.data_plantio_ultimo);
  if (dataValida(canteiro?.data_plantio)) datas.push(canteiro.data_plantio);
  return datas.sort().at(-1) || null;
}

function pertenceCicloAtual(p, canteiro, plantios) {
  if (!canteiro || !variedadesAtivas(canteiro).length) return false;
  const inicio = inicioAtual(canteiro, plantios);
  if (!inicio || p.data_plantio < inicio) return false;
  if (canteiro.data_finalizacao && p.data_plantio <= canteiro.data_finalizacao && !isFlorContinua(p.variedade, canteiro)) return false;
  return true;
}

function estadoCanteiro(canteiro, local) {
  const variedades = new Map();
  for (const v of canteiro?.variedades || []) {
    const nome = nomeItem(v);
    const quantidade = Number(v.quantidade);
    if (!nome || !Number.isSafeInteger(quantidade) || quantidade < 0) throw new RegraPlantioError(`Ocupação inconsistente em ${chaveCanteiroPlantio(local)}. Revise o canteiro antes de salvar.`);
    if (!quantidade) continue;
    const chave = chaveNome(nome);
    const anterior = variedades.get(chave);
    variedades.set(chave, { nome: normalizarVariedade(nome), quantidade: (anterior?.quantidade || 0) + quantidade });
  }
  const soma = [...variedades.values()].reduce((s, v) => s + v.quantidade, 0);
  const informado = Number(canteiro?.total_mudas || 0);
  if (!Number.isSafeInteger(informado) || informado < 0 || informado > soma) throw new RegraPlantioError(`Total de ocupação inconsistente em ${chaveCanteiroPlantio(local)}. Revise o canteiro antes de salvar.`);
  return { existente: canteiro, local, variedades, datas: [], retirarDatas: [] };
}

function aplicarDelta(estado, p, sinal) {
  const chave = chaveNome(p.variedade);
  const atual = estado.variedades.get(chave);
  const quantidade = (atual?.quantidade || 0) + sinal * Number(p.quantidade);
  if (quantidade < 0) throw new RegraPlantioError("O croqui não corresponde à ocupação do ciclo atual. Atualize os dados antes de editar; nenhum ciclo será apagado.");
  if (quantidade === 0) estado.variedades.delete(chave);
  else estado.variedades.set(chave, { nome: normalizarVariedade(p.variedade), quantidade });
  (sinal > 0 ? estado.datas : estado.retirarDatas).push(p.data_plantio);
}

function finalizarEstados(estados) {
  return [...estados.values()].map(estado => {
    const variedades = [...estado.variedades.values()];
    const total = variedades.reduce((s, v) => s + v.quantidade, 0);
    if (total > 2000 || variedades.length > 4) throw new RegraPlantioError(`A ocupação final de ${chaveCanteiroPlantio(estado.local)} ultrapassaria ${total > 2000 ? "2000 mudas" : "4 variedades"}. Nenhum registro foi salvo.`);
    const dados = { variedades, total_mudas: total };
    // Não sobrescrever os resumos do último ciclo finalizado.
    if (estado.datas.length) {
      const anterior = estado.existente?.data_plantio_ultimo;
      const manterAnterior = dataValida(anterior) && !estado.retirarDatas.includes(anterior);
      dados.data_plantio_ultimo = [...estado.datas, ...(manterAnterior ? [anterior] : [])].sort().at(-1);
      if (variedades.some(v => !isFlorContinua(v.nome, estado.existente))) dados.data_finalizacao = null;
    }
    return { id: estado.existente?.id, dados: estado.existente ? dados : { estufa: Number(estado.local.estufa), lado: estado.local.lado, vao: Number(estado.local.vao), numero: Number(estado.local.canteiro), ...dados } };
  });
}

export function planejarNovoPlantio(registros, canteiros) {
  validarLotePlantio(registros);
  const conflitos = conflitosNovoPlantio(registros, canteiros);
  if (conflitos.length) throw new RegraPlantioError("Novo plantio bloqueado: há ciclo ativo de Crisântemo/Girassol neste vão, incluindo o lado oposto. Feche os ciclos pelo Plantio por Estufa.", conflitos);
  const estados = new Map();
  for (const p of registros) {
    const chave = chaveCanteiroPlantio(p);
    const encontrados = canteiros.filter(c => chaveCanteiroPlantio(c) === chave);
    if (encontrados.length > 1) throw new RegraPlantioError("Há canteiros duplicados nesta localização. Corrija o cadastro antes de plantar.");
    if (!estados.has(chave)) estados.set(chave, estadoCanteiro(encontrados[0], p));
    aplicarDelta(estados.get(chave), p, 1);
  }
  return { plantios: registros.map(({ id: _id, ...dados }) => ({ dados })), canteiros: finalizarEstados(estados) };
}

const assinatura = (p) => JSON.stringify([chaveCanteiroPlantio(p), chaveNome(p.variedade), Number(p.quantidade), p.data_plantio]);

export function planejarEdicaoCroqui(registros, originais, canteiros, plantiosAtuais) {
  validarLotePlantio(registros);
  const porId = new Map(originais.map(p => [p.id, p]));
  const ids = registros.filter(p => p.id).map(p => p.id);
  if (new Set(ids).size !== ids.length || ids.some(id => !porId.has(id))) throw new RegraPlantioError("Identificação de plantios inválida. Reabra o croqui.");
  if (originais.some(p => !ids.includes(p.id))) throw new RegraPlantioError("Esta edição removeria plantios existentes. A remoção automática está bloqueada para preservar IDs e histórico. Restaure os canteiros/variedades removidos e ajuste os registros existentes.");
  for (const original of originais) {
    const atual = plantiosAtuais.find(p => p.id === original.id);
    if (!atual || assinatura(atual) !== assinatura(original)) throw new RegraPlantioError("Este croqui mudou no banco. Feche e reabra a edição antes de salvar.");
  }
  const localizar = (p) => {
    const encontrados = canteiros.filter(c => chaveCanteiroPlantio(c) === chaveCanteiroPlantio(p));
    if (encontrados.length > 1) throw new RegraPlantioError("Há canteiros duplicados nesta localização. Corrija o cadastro antes de editar.");
    return encontrados[0];
  };
  const atuais = originais.filter(p => pertenceCicloAtual(p, localizar(p), plantiosAtuais));
  const atuaisIds = new Set(atuais.map(p => p.id));
  const locaisAtuais = new Set(atuais.map(chaveCanteiroPlantio));
  const mesmosCiclos = (p) => atuais.some(o => chaveCanteiroPlantio(o) === chaveCanteiroPlantio(p) && o.data_plantio === p.data_plantio);
  const estados = new Map();
  const obterEstado = (p) => {
    const chave = chaveCanteiroPlantio(p);
    if (!estados.has(chave)) estados.set(chave, estadoCanteiro(localizar(p), p));
    return estados.get(chave);
  };
  const novasOcupacoes = [];
  for (const p of registros) {
    const original = porId.get(p.id);
    if (original && !atuaisIds.has(p.id)) {
      // Histórico antigo é editável, mas nunca reconstrói ou limpa a ocupação atual.
      const destino = localizar(p);
      const inicio = destino && inicioAtual(destino, plantiosAtuais);
      const mudouLocal = chaveCanteiroPlantio(p) !== chaveCanteiroPlantio(original);
      if ((p.data_plantio !== original.data_plantio || mudouLocal) && destino && variedadesAtivas(destino).length && (!inicio || p.data_plantio >= inicio)) throw new RegraPlantioError("A nova data/localização de um plantio histórico invadiria o ciclo atual. Preserve a data histórica ou registre um novo plantio separadamente.");
      if (p.data_plantio !== original.data_plantio && !inicio && p.data_plantio >= moment().format("YYYY-MM-DD")) throw new RegraPlantioError("Um croqui histórico não pode iniciar um novo ciclo por alteração de data. Registre um novo plantio separadamente.");
      continue;
    }
    if (!original && !mesmosCiclos(p)) {
      const historicos = originais.filter(o => o.data_plantio === p.data_plantio && !atuaisIds.has(o.id));
      const destino = localizar(p);
      const inicio = destino && inicioAtual(destino, plantiosAtuais);
      if (historicos.length && (!destino || !variedadesAtivas(destino).length || (inicio && p.data_plantio < inicio))) continue;
      // Acréscimos antigos nunca iniciam outro ciclo nem se somam ao ciclo atual.
      if (!atuais.length) throw new RegraPlantioError("Este novo registro histórico invadiria o ciclo atual. Preserve a data antiga ou registre um novo plantio separadamente.");
    }
    if (original) aplicarDelta(obterEstado(original), original, -1);
    aplicarDelta(obterEstado(p), p, 1);
    if (!original || chaveCanteiroPlantio(original) !== chaveCanteiroPlantio(p) || original.data_plantio !== p.data_plantio) novasOcupacoes.push(p);
  }
  // Uma correção no próprio ciclo não conflita consigo mesma; outros ciclos do vão continuam bloqueando.
  const conflitos = [...new Map(novasOcupacoes.flatMap(p => {
    // Acrescentar/corrigir variedade na mesma localização é edição do próprio ciclo.
    // Um NOVO canteiro/data/local nunca ignora ciclos de outros canteiros do vão.
    const original = porId.get(p.id);
    const correcaoLocal = original && chaveCanteiroPlantio(original) === chaveCanteiroPlantio(p);
    const idsProprios = new Set(canteiros.filter(c => locaisAtuais.has(chaveCanteiroPlantio(c)) && (mesmosCiclos(p) || correcaoLocal)).map(c => c.id));
    return conflitosNovoPlantio([p], canteiros, idsProprios);
  }).map(c => [c.id, c])).values()];
  if (conflitos.length) throw new RegraPlantioError("A edição ocuparia um vão com outro ciclo ativo. Feche-o antes de mover/adicionar plantios.", conflitos);
  return { plantios: registros.map(({ id, ...dados }) => ({ id, dados })), canteiros: finalizarEstados(estados) };
}

export function prepararFechamentoCanteiro(canteiro, plantios, colheitas, descartes, hoje = moment().format("YYYY-MM-DD")) {
  if (!canteiroExigeFechamento(canteiro)) throw new RegraPlantioError("Este canteiro não tem ciclo de Crisântemo/Girassol a fechar. Flores contínuas e Área 5 não são encerradas por esta ação.");
  const inicio = inicioAtual(canteiro, plantios);
  if (!dataValida(inicio) || inicio > hoje) throw new RegraPlantioError("Não foi possível identificar com segurança o início do ciclo atual. Revise a data do plantio antes de fechar.");
  const anuais = variedadesAtivas(canteiro).filter(v => !isFlorContinua(nomeItem(v), canteiro));
  const nomes = new Set(anuais.map(v => chaveNome(nomeItem(v))));
  const doCiclo = (p, campoData) => chaveCanteiroPlantio(p) === chaveCanteiroPlantio(canteiro) && dataValida(p[campoData]) && p[campoData] >= inicio && p[campoData] <= hoje && (!p.variedade || nomes.has(chaveNome(p.variedade)));
  // Sem identificação da variedade em um canteiro misto, não atribuir colheitas ao ciclo errado.
  const continuas = variedadesAtivas(canteiro).filter(v => isFlorContinua(nomeItem(v), canteiro));
  if (continuas.length && [...colheitas.filter(p => doCiclo(p, "data_colheita")), ...descartes.filter(p => doCiclo(p, "data_descarte"))].some(p => !p.variedade)) throw new RegraPlantioError("Canteiro misto com colheita/descarte sem variedade. Identifique a variedade antes de fechar para preservar as flores contínuas.");
  const colhido = colheitas.filter(p => doCiclo(p, "data_colheita"));
  const descartado = descartes.filter(p => doCiclo(p, "data_descarte"));
  return {
    variedades: continuas.map(v => ({ ...v })), total_mudas: continuas.reduce((s, v) => s + Number(v.quantidade || 0), 0),
    data_finalizacao: hoje, data_plantio_ultimo: inicio,
    data_corte_luz_ultimo: moment(inicio).add(25, "days").format("YYYY-MM-DD"),
    data_previsao_colheita_ultimo: moment(inicio).add(12, "weeks").format("YYYY-MM-DD"),
    total_colhido_cestos: colhido.reduce((s, p) => s + (Number(p.cestos) || 0), 0),
    total_colhido_pressas: colhido.reduce((s, p) => s + getHastesColheita(p), 0),
    total_descartado: descartado.reduce((s, p) => s + (Number(p.quantidade) || 0), 0),
    variedades_ultimo_ciclo: anuais.map(v => ({ ...v })),
    observacao_finalizacao: "Ciclo encerrado manualmente antes de novo plantio; flores contínuas preservadas",
  };
}
