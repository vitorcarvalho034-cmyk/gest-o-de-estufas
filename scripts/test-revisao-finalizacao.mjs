import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import test from "node:test";
import { parse } from "@babel/parser";
import moment from "moment";
import { normalizarVariedade } from "../src/lib/coresVariedades.js";
import { isFlorContinua, lerRegistrosPlantioConfiaveis, prepararFechamentoCanteiro } from "../src/lib/regrasPlantio.js";

// Não importar o componente nem supabaseClient: extrair suas funções e executar
// em VM com APIs/cliente exclusivamente sintéticos. Nenhuma rede ou banco real.
const source = fs.readFileSync(new URL("../src/components/CanteiroDialog.jsx", import.meta.url), "utf8");
const ast = parse(source, { sourceType: "module", plugins: ["jsx"] });
const nodes = [];
function visitar(node) {
  if (!node || typeof node !== "object") return;
  if (node.type) nodes.push(node);
  for (const value of Object.values(node)) {
    if (Array.isArray(value)) value.forEach(visitar);
    else if (value && typeof value === "object") visitar(value);
  }
}
visitar(ast.program);
function funcao(nome) {
  const node = nodes.find(n => n.type === "FunctionDeclaration" && n.id?.name === nome);
  assert.ok(node, `Função ${nome} deve existir no componente`);
  return source.slice(node.start, node.end);
}
const auxiliares = ["nomeVariedade", "chaveVariedade", "dataValida"].map(nome => {
  const node = nodes.find(n => n.type === "VariableDeclarator" && n.id?.name === nome);
  assert.ok(node, `Auxiliar ${nome} deve existir`);
  return `const ${source.slice(node.start, node.end)};`;
}).join("\n");
const codigo = `${auxiliares}\n${funcao("assinaturaOcupacaoFinalizacao")}\n${funcao("isFixo")}\n${funcao("finalizarVao")}\n({ finalizarVao, isFixo, dataValida });`;
const clone = value => value == null ? value : JSON.parse(JSON.stringify(value));
const canteiroBase = {
  id: "canteiro-mock-1", estufa: 2, lado: "A", vao: 18, numero: 1,
  tipo_cultura: "fixo", total_mudas: 600, data_plantio: "2026-11-01",
  variedades: [{ id: "continua-1", nome: "Sinzii White", quantidade: 500 }, { id: "anual-1", nome: "Girassol", quantidade: 100 }],
};
const local = { estufa: 2, lado: "A", vao: 18, canteiro: 1 };
const base = {
  plantios: [
    { id: "plantio-1", ...local, variedade: "Sinzii White", quantidade: 500, data_plantio: "2026-11-01" },
    { id: "plantio-2", ...local, variedade: "Girassol", quantidade: 100, data_plantio: "2026-11-01" },
  ],
  colheitas: [
    { id: "colheita-1", ...local, variedade: "Girassol", cestos: 3, hastes: 24, data_colheita: "2026-12-01" },
    { id: "colheita-2", ...local, variedade: "Sinzii White", cestos: 2, hastes: 12, data_colheita: "2026-12-01" },
  ],
  descartes: [{ id: "descarte-1", ...local, variedade: "Girassol", quantidade: 7, data_descarte: "2026-12-02" }],
};

function montar(opcoes = {}) {
  const eventos = [];
  const updates = [];
  const avisos = [];
  const toasts = [];
  const savings = [];
  let preparacoes = 0;
  let salvo = 0;
  let fechado = 0;
  const canteiro = clone(opcoes.prop ?? canteiroBase);
  const atual = opcoes.atual === undefined ? clone(canteiro) : clone(opcoes.atual);
  const dados = clone(opcoes.dados ?? base);
  const navigator = { onLine: opcoes.online ?? true };
  const trava = { current: false };
  const cliente = {
    from(tabela) {
      const filtros = {};
      return {
        select(campos) { assert.equal(campos, "*"); return this; },
        eq(campo, valor) { filtros[campo] = valor; return this; },
        order(campo, config) { assert.equal(campo, "id"); assert.equal(config.ascending, true); return this; },
        async range(inicio, fim) {
          eventos.push({ tipo: "leitura", tabela, filtros: clone(filtros), inicio, fim });
          if (opcoes.aoLer) await opcoes.aoLer(tabela, inicio, navigator);
          if (opcoes.falhaTabela === tabela && inicio >= (opcoes.falhaAPartir ?? 0)) {
            return { data: null, error: { message: "Falha sintética de releitura" } };
          }
          if (opcoes.invalidaTabela === tabela) return { data: null, error: null };
          const filtrados = dados[tabela].filter(item => Object.entries(filtros).every(([campo, valor]) => item[campo] === valor));
          return { data: clone(filtrados.slice(inicio, fim + 1)), error: null };
        },
      };
    },
  };
  const api = {
    async get(id) {
      eventos.push({ tipo: "get", id });
      if (opcoes.aoGet) await opcoes.aoGet(navigator);
      if (opcoes.falhaGet) throw new Error("Falha sintética ao reler canteiro");
      return clone(atual);
    },
    async update(id, payload) {
      eventos.push({ tipo: "update", id });
      updates.push({ id, payload: clone(payload) });
      if (opcoes.falhaUpdate) throw new Error("Falha sintética de gravação");
      return { id, ...clone(payload) };
    },
    list() { throw new Error("Fallback/cache é proibido neste teste"); },
  };
  const contexto = {
    moment, normalizarVariedade, isFlorContinua, navigator, canteiro,
    // Dados exibidos propositalmente incorretos: não podem autorizar fechamento.
    dadosLidos: { plantios: [], colheitas: [], descartes: [] },
    canteirosAPI: api, supabase: cliente, lerRegistrosPlantioConfiaveis,
    finalizacaoEmCurso: trava,
    prepararFechamentoCanteiro(...args) {
      preparacoes += 1;
      eventos.push({ tipo: "preparar" });
      return prepararFechamentoCanteiro(...args, "2026-12-23");
    },
    obsFinalizacao: opcoes.observacao ?? "",
    setAvisoFinalizacao: valor => avisos.push(valor),
    setSaving: valor => savings.push(valor),
    setShowFinalizarConfirm: () => {},
    onSaved: () => { salvo += 1; }, onClose: () => { fechado += 1; },
    toast: Object.fromEntries(["warning", "success", "error"].map(tipo => [tipo, texto => toasts.push({ tipo, texto })])),
  };
  const funcoes = vm.runInNewContext(codigo, contexto);
  return { ...funcoes, eventos, updates, avisos, toasts, savings, navigator, canteiro, trava,
    get preparacoes() { return preparacoes; }, get salvo() { return salvo; }, get fechado() { return fechado; } };
}
function semGravacao(h) {
  assert.equal(h.updates.length, 0);
  assert.equal(h.salvo, 0);
  assert.equal(h.fechado, 0);
  assert.ok(!h.toasts.some(t => t.tipo === "success"));
  assert.equal(h.trava.current, false);
}

test("ocupação contínua 500 → 700 bloqueia antes do cálculo e update", async () => {
  const atual = clone(canteiroBase);
  atual.variedades[0].quantidade = 700;
  atual.total_mudas = 800;
  const h = montar({ atual });
  await h.finalizarVao();
  semGravacao(h);
  assert.equal(h.preparacoes, 0);
  assert.deepEqual(h.eventos, [{ tipo: "get", id: canteiroBase.id }]);
  assert.match(h.avisos.at(-1), /ocupação.*mudou.*Atualize/);
});

test("identidade, localização, ciclo ou variedades alterados exigem atualização", async () => {
  for (const alterar of [
    c => { c.id = "outro-id"; }, c => { c.vao = 19; }, c => { c.numero = 2; },
    c => { c.data_plantio = "2026-11-02"; }, c => { c.data_finalizacao = "2026-12-20"; },
    c => { c.tipo_cultura = "ciclo"; }, c => { c.variedades[1].nome = "Outra variedade"; },
    c => { c.variedades[0].id = "outro-id-de-variedade"; }, c => { c.variedades[1].quantidade = 99; },
  ]) {
    const atual = clone(canteiroBase); alterar(atual);
    const h = montar({ atual }); await h.finalizarVao(); semGravacao(h);
    assert.equal(h.preparacoes, 0);
    assert.match(h.avisos.at(-1), /Atualize/);
  }
});

test("falha, ausência ou resposta incompleta do canteiro não escrevem", async () => {
  for (const opcoes of [{ falhaGet: true }, { atual: null }, { atual: { id: canteiroBase.id } }, { prop: { ...canteiroBase, id: null } }]) {
    const h = montar(opcoes); await h.finalizarVao(); semGravacao(h);
    assert.equal(h.preparacoes, 0);
  }
});

test("falha em qualquer histórico não vira [] e não escreve", async () => {
  for (const tabela of ["plantios", "colheitas", "descartes"]) {
    const h = montar({ falhaTabela: tabela }); await h.finalizarVao(); semGravacao(h);
    assert.equal(h.preparacoes, 0);
    assert.match(h.avisos.at(-1), /Falha sintética de releitura/);
  }
});

test("resposta nula de qualquer histórico não é um servidor vazio válido", async () => {
  for (const tabela of ["plantios", "colheitas", "descartes"]) {
    const h = montar({ invalidaTabela: tabela }); await h.finalizarVao(); semGravacao(h);
    assert.equal(h.preparacoes, 0);
    assert.match(h.avisos.at(-1), /Resposta inválida/);
  }
});

test("cenário íntegro usa dados atuais, preserva contínuas, IDs, snapshot e payload legado", async () => {
  const h = montar({ observacao: "Observação sintética" });
  const original = clone(h.canteiro);
  await h.finalizarVao();
  assert.equal(h.updates.length, 1);
  assert.equal(h.updates[0].id, canteiroBase.id);
  assert.deepEqual(h.updates[0].payload, {
    variedades: [clone(canteiroBase.variedades[0])], total_mudas: 500,
    data_finalizacao: "2026-12-23", data_plantio_ultimo: "2026-11-01",
    data_corte_luz_ultimo: "2026-11-26", data_previsao_colheita_ultimo: "2027-01-24",
    total_colhido_cestos: 3, total_colhido_pressas: 24, total_descartado: 7,
    variedades_ultimo_ciclo: [clone(canteiroBase.variedades[1])], observacao_finalizacao: "Observação sintética",
  });
  assert.deepEqual(h.canteiro, original);
  assert.equal(h.preparacoes, 1);
  assert.equal(h.salvo, 1); assert.equal(h.fechado, 1);
  assert.ok(h.toasts.some(t => t.tipo === "success" && /contínuas preservadas/.test(t.texto)));
  assert.deepEqual(h.savings, [true, false]);
  const leituras = h.eventos.filter(e => e.tipo === "leitura");
  assert.equal(leituras.length, 3);
  for (const leitura of leituras) assert.deepEqual(leitura.filtros, local);
  assert.equal(h.eventos[0].tipo, "get");
  assert.deepEqual(h.eventos.slice(-2).map(e => e.tipo), ["preparar", "update"]);
});

test("históricos completos ultrapassam 500 registros e filtram a localização", async () => {
  const dados = clone(base);
  dados.colheitas = Array.from({ length: 501 }, (_, i) => ({ id: `mock-${i}`, ...local, variedade: "Girassol", hastes: 1, data_colheita: "2026-12-01" }));
  dados.colheitas.push({ ...dados.colheitas[0], id: "fora-local", canteiro: 2, hastes: 9999 });
  const h = montar({ dados }); await h.finalizarVao();
  assert.equal(h.updates[0].payload.total_colhido_pressas, 501);
  assert.deepEqual(h.eventos.filter(e => e.tabela === "colheitas").map(e => [e.inicio, e.fim]), [[0, 499], [500, 999]]);
});

test("falha da segunda página não permite fechar com a primeira página parcial", async () => {
  const dados = clone(base);
  dados.colheitas = Array.from({ length: 501 }, (_, i) => ({ id: `mock-${i}`, ...local, variedade: "Girassol", hastes: 1, data_colheita: "2026-12-01" }));
  const h = montar({ dados, falhaTabela: "colheitas", falhaAPartir: 500 });
  await h.finalizarVao(); semGravacao(h); assert.equal(h.preparacoes, 0);
});

test("arrays vazios válidos do servidor permitem a regra de fechamento com início no canteiro", async () => {
  const h = montar({ dados: { plantios: [], colheitas: [], descartes: [] } });
  await h.finalizarVao();
  assert.equal(h.updates.length, 1);
  assert.equal(h.updates[0].payload.total_colhido_pressas, 0);
  assert.equal(h.updates[0].payload.total_descartado, 0);
  assert.equal(h.updates[0].payload.total_mudas, 500);
});

test("offline não lê nem escreve e preserva mensagem sobre lançamentos offline", async () => {
  const h = montar({ online: false }); await h.finalizarVao(); semGravacao(h);
  assert.equal(h.eventos.length, 0);
  assert.equal(h.preparacoes, 0);
  assert.match(h.avisos.at(-1), /Nenhuma finalização foi gravada; seus lançamentos offline continuam preservados/);
});

test("perda de conexão durante releitura do canteiro ou históricos impede cálculo e update", async () => {
  for (const opcoes of [
    { aoGet: async navigator => { navigator.onLine = false; } },
    { aoLer: async (_tabela, _inicio, navigator) => { navigator.onLine = false; } },
  ]) {
    const h = montar(opcoes);
    await h.finalizarVao(); semGravacao(h);
    assert.equal(h.preparacoes, 0);
    assert.match(h.avisos.at(-1), /conexão foi interrompida/);
  }
});

test("somente contínuas não podem ser finalizadas, mas exibem snapshot arquivado", async () => {
  const prop = { ...clone(canteiroBase), variedades: [clone(canteiroBase.variedades[0])], total_mudas: 500,
    data_finalizacao: "2026-12-23", variedades_ultimo_ciclo: [clone(canteiroBase.variedades[1])] };
  const h = montar({ prop }); await h.finalizarVao(); semGravacao(h);
  assert.equal(h.isFixo(prop), true);
  assert.match(h.avisos.at(-1), /não tem ciclo/);
  const banner = nodes.find(n => n.type === "LogicalExpression" && n.right?.type === "JSXElement" && source.slice(n.right.start, n.right.end).includes("Último Ciclo Finalizado"));
  assert.ok(banner, "Banner de snapshot deve existir");
  assert.equal(vm.runInNewContext(source.slice(banner.left.start, banner.left.end), { canteiro: prop, dataValida: h.dataValida, fixo: true }), true);
  assert.match(source, /onClick=\{finalizarVao\} disabled=\{saving \|\| fixo\}/);
  assert.match(source, /\{fixo \? \([\s\S]*?Botão Finalizar \(apenas ciclo\)/);
});

test("reordenação e representação numérica equivalente não bloqueiam o canteiro íntegro", async () => {
  const atual = clone(canteiroBase);
  atual.variedades.reverse(); atual.total_mudas = "600";
  atual.variedades.forEach(v => { v.quantidade = String(v.quantidade); });
  const h = montar({ atual }); await h.finalizarVao();
  assert.equal(h.updates.length, 1);
  assert.equal(h.updates[0].payload.total_mudas, 500);
  assert.equal(h.updates[0].payload.variedades[0].quantidade, "500");
});

test("falha de update mock nunca anuncia sucesso e libera trava", async () => {
  const h = montar({ falhaUpdate: true }); await h.finalizarVao();
  assert.equal(h.updates.length, 1);
  assert.ok(!h.toasts.some(t => t.tipo === "success"));
  assert.equal(h.salvo, 0); assert.equal(h.fechado, 0);
  assert.equal(h.trava.current, false); assert.equal(h.savings.at(-1), false);
});

test("reentrância não duplica leitura nem update", async () => {
  const h = montar(); await Promise.all([h.finalizarVao(), h.finalizarVao()]);
  assert.equal(h.eventos.filter(e => e.tipo === "get").length, 1);
  assert.equal(h.updates.length, 1); assert.equal(h.salvo, 1);
});
