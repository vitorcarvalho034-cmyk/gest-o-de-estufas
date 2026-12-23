import assert from "node:assert/strict";
import fs from "node:fs";
import { prepararFechamentoCanteiro } from "../src/lib/regrasPlantio.js";

const canteiroMisto = {
  id: 1,
  estufa: 2,
  lado: "A",
  vao: 18,
  numero: 1,
  tipo_cultura: "fixo",
  variedades: [
    { nome: "Sinzii White", quantidade: 500 },
    { nome: "Girassol", quantidade: 100 },
  ],
  total_mudas: 600,
};

const plantios = [
  { estufa: 2, lado: "A", vao: 18, canteiro: 1, variedade: "Sinzii White", quantidade: 500, data_plantio: "2026-11-01" },
  { estufa: 2, lado: "A", vao: 18, canteiro: 1, variedade: "Girassol", quantidade: 100, data_plantio: "2026-11-01" },
];

function fechar(canteiro = canteiroMisto, colheitas = [], descartes = []) {
  return prepararFechamentoCanteiro(canteiro, plantios, colheitas, descartes, "2026-12-23");
}

{
  const payload = fechar();
  assert.deepEqual(payload.variedades, [{ nome: "Sinzii White", quantidade: 500 }]);
  assert.equal(payload.total_mudas, 500);
  assert.deepEqual(payload.variedades_ultimo_ciclo, [{ nome: "Girassol", quantidade: 100 }]);
  assert.equal(payload.data_finalizacao, "2026-12-23");
}

{
  const payload = fechar(canteiroMisto, [
    { estufa: 2, lado: "A", vao: 18, canteiro: 1, variedade: "Girassol", cestos: 3, hastes: 24, data_colheita: "2026-12-01" },
    { estufa: 2, lado: "A", vao: 18, canteiro: 1, variedade: "Sinzii White", cestos: 2, hastes: 12, data_colheita: "2026-12-01" },
  ], [
    { estufa: 2, lado: "A", vao: 18, canteiro: 1, variedade: "Girassol", quantidade: 7, data_descarte: "2026-12-02" },
  ]);
  assert.equal(payload.total_colhido_cestos, 3);
  assert.equal(payload.total_colhido_pressas, 24);
  assert.equal(payload.total_descartado, 7);
  assert.deepEqual(payload.variedades, [{ nome: "Sinzii White", quantidade: 500 }]);
}

{
  const puroContinuo = { ...canteiroMisto, variedades: [{ nome: "Sinzii White", quantidade: 500 }], total_mudas: 500 };
  assert.throws(() => fechar(puroContinuo), /não tem ciclo/);
}

{
  const source = fs.readFileSync(new URL("../src/components/CanteiroDialog.jsx", import.meta.url), "utf8");
  assert.match(source, /prepararFechamentoCanteiro\(/);
  assert.doesNotMatch(source, /variedades:\s*\[\],\s*\n\s*total_mudas:\s*0/);
  assert.doesNotMatch(source, /enqueue\(['"]Canteiro['"]/);
  assert.match(source, /async function finalizarVao\(\)\s*\{[\s\S]*?if \(!navigator\.onLine\)/);
  assert.match(source, /Nenhuma finalização foi gravada; seus lançamentos offline continuam preservados/);
}

console.log("test-finalizacao-canteiro: OK (misto preserva contínuas; ciclo é arquivado sem zerar ocupação)");
