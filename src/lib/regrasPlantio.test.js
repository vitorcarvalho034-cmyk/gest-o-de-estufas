import test from "node:test";
import assert from "node:assert/strict";
import moment from "moment";
import {
  canteiroExigeFechamento, conflitosNovoPlantio, lerRegistrosPlantioConfiaveis,
  selecionarUltimoCroqui, semanaAnoPlantio, validarLotePlantio, registrosDoCroqui,
  planejarNovoPlantio, planejarEdicaoCroqui, prepararFechamentoCanteiro,
} from "./regrasPlantio.js";

const plantio = (dados = {}) => ({ estufa: 1, lado: "A", vao: 1, canteiro: 1,
  variedade: "Anastasia Fuego Dark", quantidade: 100, data_plantio: "2026-12-20", semana: 51, ...dados });
const canteiro = (dados = {}) => ({ id: "c1", estufa: 1, lado: "A", vao: 1, numero: 1,
  variedades: [{ nome: "Anastasia Fuego Dark", quantidade: 100 }], total_mudas: 100,
  data_plantio_ultimo: "2026-12-20", data_finalizacao: null, ...dados });
const vazio = (dados = {}) => canteiro({ variedades: [], total_mudas: 0, ...dados });

test("novo plantio bloqueado por ciclo do outro lado e outro canteiro do mesmo vão", () => {
  const ativo = canteiro({ lado: "B", numero: 4 });
  assert.equal(conflitosNovoPlantio([plantio()], [ativo]).length, 1);
  assert.throws(() => planejarNovoPlantio([plantio()], [ativo]), /lado oposto/);
  assert.doesNotThrow(() => planejarNovoPlantio([plantio({ vao: 2 })], [ativo]));
});

test("classifica Crisântemo, aliases de Girassol, flores contínuas e Área 5", () => {
  for (const nome of ["Anastasia Fuego Dark", "Crisântemo", "Girassol", "girrasol", "Sunflower", "Helianthus"]) {
    assert.equal(canteiroExigeFechamento(canteiro({ variedades: [{ nome, quantidade: 1 }] })), true, nome);
  }
  for (const nome of ["Statice", "Statice Azul", "Limonium", "Sinzii White", "Klara Skylight", "Macarron Blue"]) {
    assert.equal(canteiroExigeFechamento(canteiro({ variedades: [{ nome, quantidade: 1 }] })), false, nome);
  }
  assert.equal(canteiroExigeFechamento(canteiro({ tipo_cultura: "fixo", variedades: [{ nome: "Flor contínua", quantidade: 1 }] })), false);
  assert.equal(canteiroExigeFechamento(canteiro({ tipo_cultura: "fixo", variedades: [{ nome: "Girassol", quantidade: 1 }] })), true);
  assert.equal(canteiroExigeFechamento(canteiro({ estufa: 5 })), false);
  assert.equal(canteiroExigeFechamento(vazio()), false);
});

test("crisântemo oficial não herda flag fixo e fechamento misto preserva contínuas", () => {
  for (const nome of ["Anastasia Fuego Dark", "anast.dark fuego", "DUTCHMASTER", "ZEMBLA GREEN", "Crisântemo"]) {
    assert.equal(canteiroExigeFechamento(canteiro({ tipo_cultura: "fixo", variedades: [{ nome, quantidade: 100 }] })), true, nome);
  }
  const misto = canteiro({ tipo_cultura: "fixo", variedades: [
    { nome: "Anastasia Fuego Dark", quantidade: 100 }, { nome: "Sinzii White", quantidade: 500 },
  ], total_mudas: 600 });
  assert.throws(() => planejarNovoPlantio([plantio({ variedade: "Macarron Blue" })], [misto]), /ciclo ativo/);
  const fechado = prepararFechamentoCanteiro(misto, [plantio()], [], [], "2026-12-23");
  assert.deepEqual(fechado.variedades, [{ nome: "Sinzii White", quantidade: 500 }]);
  assert.equal(fechado.total_mudas, 500);
  assert.equal(fechado.variedades_ultimo_ciclo[0].nome, "Anastasia Fuego Dark");
  assert.equal(canteiroExigeFechamento(canteiro({ tipo_cultura: "fixo", variedades: [{ nome: "Macarron White", quantidade: 100 }] })), false);
});

test("novo plantio de contínua adiciona sem apagar ocupação ou histórico finalizado", () => {
  const continua = canteiro({ variedades: [{ nome: "Sinzii White", quantidade: 700 }], total_mudas: 700,
    data_finalizacao: "2026-01-01", total_colhido_cestos: 88 });
  const plano = planejarNovoPlantio([plantio({ variedade: "Sinzii White", quantidade: 200 })], [continua]);
  assert.equal(plano.canteiros[0].dados.total_mudas, 900);
  assert.equal(plano.canteiros[0].dados.data_plantio_ultimo, "2026-12-20");
  assert.equal(Object.hasOwn(plano.canteiros[0].dados, "data_finalizacao"), false);
  assert.equal(Object.hasOwn(plano.canteiros[0].dados, "total_colhido_cestos"), false);
});

test("pré-validação de lote considera ocupação acumulada e último canteiro antes de qualquer escrita", () => {
  const continua = canteiro({ variedades: [{ nome: "Sinzii White", quantidade: 1900 }], total_mudas: 1900 });
  assert.throws(() => planejarNovoPlantio([plantio({ vao: 2 }), plantio({ variedade: "Sinzii White", quantidade: 200 })], [continua]), /ocupação final/);
  assert.throws(() => planejarNovoPlantio([plantio({ quantidade: 1200 }), plantio({ quantidade: 1000 })], []), /2000/);
  const nomes = ["Sinzii White", "Klara Skylight", "Macarron Blue", "Statice Azul"];
  const cheio = canteiro({ variedades: nomes.map(nome => ({ nome, quantidade: 10 })), total_mudas: 40 });
  assert.throws(() => planejarNovoPlantio([plantio({ variedade: "Limonium Novo" })], [cheio]), /4 variedades/);
});

test("valida números inteiros, localização, nomes, datas e lote vazio", () => {
  for (const quantidade of [0, -1, 1.2, NaN, Infinity]) assert.throws(() => validarLotePlantio([plantio({ quantidade })]), /inteira positiva/);
  assert.throws(() => validarLotePlantio([]), /pelo menos uma/);
  assert.throws(() => validarLotePlantio([plantio({ variedade: " " })]), /variedade/);
  assert.throws(() => validarLotePlantio([plantio({ data_plantio: "2026-02-30" })]), /data/);
  assert.throws(() => validarLotePlantio([plantio({ vao: 100 })]), /localização/);
  assert.throws(() => validarLotePlantio([plantio({ canteiro: 5 })]), /localização/);
  assert.doesNotThrow(() => validarLotePlantio([plantio({ quantidade: 2000 })]));
});

test("último croqui usa data e ano ISO, não máxima semana de anos diferentes", () => {
  const antigos = [plantio({ data_plantio: "2025-12-20", semana: 51 }), plantio({ id: "novo", data_plantio: "2026-01-06", semana: 2 })];
  assert.deepEqual(selecionarUltimoCroqui(antigos).map(p => p.id), ["novo"]);
  const virada = plantio({ data_plantio: "2025-12-29", semana: 1 });
  assert.deepEqual(semanaAnoPlantio(virada), { semana: 1, ano: 2026, data: "2025-12-29" });
  const juntos = selecionarUltimoCroqui([virada, plantio({ canteiro: 2, data_plantio: "2026-01-02", semana: 1 })]);
  assert.equal(juntos.length, 2);
});

test("conversão de croqui mantém IDs e datas individuais e bloqueia vão duplicado", () => {
  const data = moment().format("YYYY-MM-DD");
  const lado = () => ({ canteiros: Array.from({ length: 4 }, () => [{ variedade: "", quantidade: "" }]) });
  const vao = { vaoNum: 1, data, ladoA: lado(), ladoB: lado() };
  vao.ladoA.canteiros[0] = [{ variedade: "Anastasia Fuego Dark", quantidade: "10" }];
  assert.equal(registrosDoCroqui([vao], 1)[0].data_plantio, data);
  const edicao = { ...vao, data: "2026-12-20", dataOriginal: "2026-12-20", ladoA: lado() };
  edicao.ladoA.canteiros[0] = [{ plantioId: "p1", dataOriginal: "2026-12-18", variedade: "Girassol", quantidade: "30" }];
  const registro = registrosDoCroqui([edicao], 1)[0];
  assert.equal(registro.id, "p1");
  assert.equal(registro.data_plantio, "2026-12-18");
  assert.throws(() => registrosDoCroqui([vao, vao], 1), /repetido/);
});

test("edição atual mantém ID e ajusta ocupação, sem apagar outros plantios", () => {
  const original = plantio({ id: "p1" });
  const plano = planejarEdicaoCroqui([{ ...original, quantidade: 150 }], [original], [canteiro()], [original]);
  assert.equal(plano.plantios[0].id, "p1");
  assert.equal(plano.canteiros[0].dados.total_mudas, 150);
  assert.equal(plano.plantios.length, 1);
});

test("edição permite adicionar variedade ao próprio ciclo e mantém IDs antigos", () => {
  const original = plantio({ id: "p1" });
  const plano = planejarEdicaoCroqui([original, plantio({ variedade: "Girassol", quantidade: 50 })], [original], [canteiro()], [original]);
  assert.equal(plano.plantios[0].id, "p1");
  assert.equal(plano.plantios[1].id, undefined);
  assert.equal(plano.canteiros[0].dados.total_mudas, 150);
});

test("remoção automática de registros é bloqueada", () => {
  const p1 = plantio({ id: "p1" });
  const p2 = plantio({ id: "p2", canteiro: 2 });
  assert.throws(() => planejarEdicaoCroqui([p1], [p1, p2], [canteiro()], [p1, p2]), /removeria plantios/);
});

test("edição de histórico antigo não limpa nem recria o ciclo atual", () => {
  const antigo = plantio({ id: "antigo", data_plantio: "2025-02-01" });
  const atual = plantio({ id: "atual" });
  const plano = planejarEdicaoCroqui([{ ...antigo, quantidade: 120 }], [antigo], [canteiro()], [antigo, atual]);
  assert.equal(plano.plantios[0].id, "antigo");
  assert.deepEqual(plano.canteiros, []);
  const movido = planejarEdicaoCroqui([{ ...antigo, estufa: 2 }], [antigo], [canteiro()], [antigo, atual]);
  assert.deepEqual(movido.canteiros, []);
});

test("edição bloqueia concorrência e novas datas que invadem ciclo atual", () => {
  const original = plantio({ id: "p1" });
  assert.throws(() => planejarEdicaoCroqui([original], [original], [canteiro()], [{ ...original, quantidade: 99 }]), /mudou no banco/);
  const antigo = plantio({ id: "p0", data_plantio: "2025-02-01" });
  assert.throws(() => planejarEdicaoCroqui([{ ...antigo, data_plantio: "2026-12-21" }], [antigo], [canteiro()], [antigo, original]), /invadiria o ciclo atual/);
});

test("mover estufa atual preserva IDs e ajusta fonte e destino, sem apagar históricos", () => {
  const original = plantio({ id: "p1" });
  const plano = planejarEdicaoCroqui([{ ...original, estufa: 2 }], [original], [canteiro(), vazio({ id: "c2", estufa: 2 })], [original]);
  assert.equal(plano.plantios[0].id, "p1");
  assert.equal(plano.plantios[0].dados.estufa, 2);
  assert.deepEqual(plano.canteiros.map(c => [c.id, c.dados.total_mudas]), [["c1", 0], ["c2", 100]]);
  const destinoOcupado = canteiro({ id: "c2", estufa: 2, lado: "B", numero: 3 });
  assert.throws(() => planejarEdicaoCroqui([{ ...original, estufa: 2 }], [original], [canteiro(), destinoOcupado], [original]), /outro ciclo ativo/);
});

test("fechamento soma apenas período e variedades do ciclo atual sem alterar históricos", () => {
  const p = plantio();
  const c = canteiro();
  const colheitas = [
    { ...p, data_colheita: "2026-12-19", cestos: 100, pressas: 5000 },
    { ...p, data_colheita: "2026-12-21", cestos: 2, pressas: 100 },
    { ...p, data_colheita: "2026-12-24", cestos: 100, pressas: 5000 },
    { ...p, lado: "B", data_colheita: "2026-12-21", cestos: 100 },
  ];
  const descartes = [{ ...p, data_descarte: "2026-12-19", quantidade: 99 }, { ...p, data_descarte: "2026-12-22", quantidade: 7 }];
  const original = JSON.stringify({ c, colheitas, descartes });
  const dados = prepararFechamentoCanteiro(c, [p], colheitas, descartes, "2026-12-23");
  assert.equal(dados.total_colhido_cestos, 2);
  assert.equal(dados.total_colhido_pressas, 100);
  assert.equal(dados.total_descartado, 7);
  assert.equal(dados.total_mudas, 0);
  assert.equal(Object.hasOwn(dados, "total_colhido_hastes"), false);
  assert.equal(JSON.stringify({ c, colheitas, descartes }), original);
});

test("fechamento não encerra contínuas nem Área 5; canteiro misto preserva contínuas", () => {
  const continua = canteiro({ variedades: [{ nome: "Sinzii White", quantidade: 500 }] });
  assert.throws(() => prepararFechamentoCanteiro(continua, [], [], []), /Flores contínuas/);
  assert.throws(() => prepararFechamentoCanteiro(canteiro({ estufa: 5 }), [], [], []), /Área 5/);
  const misto = canteiro({ variedades: [...canteiro().variedades, ...continua.variedades], total_mudas: 600 });
  const dados = prepararFechamentoCanteiro(misto, [plantio()], [{ ...plantio({ variedade: "Sinzii White" }), data_colheita: "2026-12-21", cestos: 20 }], [], "2026-12-23");
  assert.deepEqual(dados.variedades, continua.variedades);
  assert.equal(dados.total_mudas, 500);
  assert.equal(dados.total_colhido_cestos, 0);
  assert.equal(dados.variedades_ultimo_ciclo[0].nome, "Anastasia Fuego Dark");
});

test("fechamento bloqueia falta de início seguro e calcula hastes legadas", () => {
  assert.throws(() => prepararFechamentoCanteiro(canteiro({ data_plantio_ultimo: null }), [], [], []), /início/);
  const c = canteiro({ variedades: [{ nome: "Girassol", quantidade: 100 }] });
  const dados = prepararFechamentoCanteiro(c, [], [{ ...plantio({ variedade: "Girassol" }), data_colheita: "2026-12-21", cestos: 2, destino: "Barracão" }], [], "2026-12-23");
  assert.equal(dados.total_colhido_pressas, 100);
});

function clienteFake(paginas) {
  const chamadas = [];
  return { chamadas, from(tabela) {
    chamadas.push(["from", tabela]);
    return { select(campo) { chamadas.push(["select", campo]); return this; },
      eq(campo, valor) { chamadas.push(["eq", campo, valor]); return this; },
      order(campo, ordem) { chamadas.push(["order", campo, ordem]); return this; },
      range(inicio, fim) { chamadas.push(["range", inicio, fim]); return Promise.resolve(paginas.shift()); },
    };
  } };
}

test("leitura confiável propaga erro e não usa cache ou resposta inválida", async () => {
  await assert.rejects(() => lerRegistrosPlantioConfiaveis(clienteFake([{ data: null, error: { message: "offline" } }]), "canteiros"), /offline/);
  await assert.rejects(() => lerRegistrosPlantioConfiaveis(clienteFake([{ data: null, error: null }]), "canteiros"), /Resposta inválida/);
});

test("leitura confiável pagina todos os registros e aplica filtros de localização", async () => {
  const primeira = Array.from({ length: 500 }, (_, id) => ({ id }));
  const cliente = clienteFake([{ data: primeira, error: null }, { data: [{ id: 500 }], error: null }]);
  const resultado = await lerRegistrosPlantioConfiaveis(cliente, "canteiros", { estufa: 1, vao: 1 });
  assert.equal(resultado.length, 501);
  assert.deepEqual(cliente.chamadas.filter(c => c[0] === "range"), [["range", 0, 499], ["range", 500, 999]]);
  assert.deepEqual(cliente.chamadas.find(c => c[0] === "eq"), ["eq", "estufa", 1]);
});

test("novo canteiro em edição continua bloqueado pelo ciclo de outro canteiro do mesmo vão", () => {
  const original = plantio({ id: "p1" });
  assert.throws(() => planejarEdicaoCroqui([original, plantio({ canteiro: 2 })], [original], [canteiro()], [original]), /outro ciclo ativo/);
});

test("adição de registro no histórico antigo preserva ciclo atual e aceita local histórico vazio", () => {
  const antigo = plantio({ id: "p1", data_plantio: "2025-01-01" });
  const atual = plantio({ id: "p2" });
  const plano = planejarEdicaoCroqui([antigo, plantio({ data_plantio: "2025-01-01", canteiro: 2 })], [antigo], [canteiro()], [antigo, atual]);
  assert.equal(plano.plantios.length, 2);
  assert.equal(plano.plantios[1].id, undefined);
  assert.deepEqual(plano.canteiros, []);
});

test("mover histórico para ciclo de outro canteiro na mesma data é bloqueado", () => {
  const antigo = plantio({ id: "p1", data_plantio: "2025-01-01" });
  const destino = canteiro({ id: "c2", estufa: 2, data_plantio_ultimo: "2024-12-01" });
  assert.throws(() => planejarEdicaoCroqui([{ ...antigo, estufa: 2 }], [antigo], [canteiro(), destino], [antigo]), /invadiria o ciclo atual/);
});

test("fechamento considera nova data de qualquer variedade como início do ciclo", () => {
  const c = canteiro({ data_plantio_ultimo: "2026-12-01" });
  const antigo = plantio({ data_plantio: "2026-12-01" });
  const maisRecente = plantio({ variedade: "Girassol", data_plantio: "2026-12-20" });
  const colheitas = [{ ...plantio(), data_colheita: "2026-12-10", pressas: 999 }, { ...plantio(), data_colheita: "2026-12-21", pressas: 100 }];
  const dados = prepararFechamentoCanteiro(c, [antigo, maisRecente], colheitas, [], "2026-12-23");
  assert.equal(dados.data_plantio_ultimo, "2026-12-20");
  assert.equal(dados.total_colhido_pressas, 100);
});

test("edição histórica não confia em data salva antiga diante de plantio mais recente", () => {
  const antigo = plantio({ id: "p1", data_plantio: "2026-12-01" });
  const atual = plantio({ id: "p2" });
  const plano = planejarEdicaoCroqui([{ ...antigo, quantidade: 90 }], [antigo], [canteiro({ data_plantio_ultimo: "2026-12-01" })], [antigo, atual]);
  assert.deepEqual(plano.canteiros, []);
});

test("template novo não duplica ciclos superados do canteiro na mesma semana", () => {
  const registros = [plantio({ id: "antigo", data_plantio: "2026-12-14" }),
    plantio({ id: "novo1", data_plantio: "2026-12-16" }),
    plantio({ id: "novo2", variedade: "Girassol", data_plantio: "2026-12-16" }),
    plantio({ id: "outro-canteiro", canteiro: 2, data_plantio: "2026-12-14" })];
  assert.deepEqual(new Set(selecionarUltimoCroqui(registros).map(p => p.id)), new Set(["novo1", "novo2", "outro-canteiro"]));
});

test("edição semanal não soma capacidade de dois ciclos de datas diferentes", () => {
  const antigo = plantio({ id: "p1", data_plantio: "2026-12-14", quantidade: 2000 });
  const atual = plantio({ id: "p2", data_plantio: "2026-12-16", quantidade: 2000 });
  const c = canteiro({ variedades: [{ nome: "Anastasia Fuego Dark", quantidade: 2000 }], total_mudas: 2000, data_plantio_ultimo: "2026-12-16" });
  const plano = planejarEdicaoCroqui([antigo, atual], [antigo, atual], [c], [antigo, atual]);
  assert.equal(plano.canteiros[0].dados.total_mudas, 2000);
  assert.equal(plano.plantios.length, 2);
});
