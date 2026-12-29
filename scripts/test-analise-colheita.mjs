import assert from 'node:assert/strict';
import { construirAnaliseColheita, construirCiclosPrimeiraColheita, classificarCultura, AREA_M2_POR_CANTEIRO } from '../src/lib/dadosColheita.js';
const loc = { estufa: 1, lado: 'A', vao: 1, canteiro: 1 };
const p = (id, data_plantio, variedade, quantidade) => ({ ...loc, id, data_plantio, variedade, quantidade });
const h = (id, data_colheita, variedade, hastes, extra = {}) => ({ ...loc, id, data_colheita, variedade, hastes, ...extra });
const plantios = [p('p1','2026-01-01','Cal.Pink',1000), p('p2','2026-01-01','Vespa White',1000), p('p3','2026-04-01','Vespa White',2000),p('p4','2026-07-01','Calimero Pink',2000)];
const colheitas = [h('h1','2026-01-10','Calimero Pink',300),h('h2','2026-01-17','CAL.PINK',200),h('h3','2026-04-10','Calimero Pink',50),h('h4','2026-07-10','Calimero Pink',600),h('h5','2026-01-10','Sinzii White',200),h('h6','2026-01-10','Girassol — Área 5',75,{estufa:5,lado:'Quadra 1',vao:null,canteiro:null}),h('h7','2026-01-10','IVONE',120,{estufa:5,lado:'Quadra 2',vao:null,canteiro:null}),h('h8','2026-01-10','Nome desconhecido',25)];
const descartes = [{...loc,id:'d1',data_descarte:'2026-01-10',variedade:'Cal.Pink',quantidade:100}];
const before = JSON.stringify({plantios,colheitas,descartes});
let total=0;
function check(nome,fn){fn(); total++; console.log(`OK ${nome}`);}
const all = construirAnaliseColheita(colheitas,descartes,{ano:2026},plantios);
const cris = all.porVariedade.find(r=>r.variedade==='Calimero Pink');
check('Girassol Área 5 mantém cultura Girassol',()=>assert.equal(classificarCultura(colheitas[5]),'girassol'));
check('Área 5 folhagem e flores contínuas reconhecidas',()=>{assert.equal(classificarCultura(colheitas[6]),'folhagens');assert.equal(classificarCultura('Macarron Blue'),'statice');assert.equal(classificarCultura('Klara Skylight'),'limonium');});
check('Zembla Green e Dutchmaster confirmadas são crisântemos, incluindo aliases',()=>{
  for (const nome of ['Zembla Green','ZEMBLA GREEN','zembla green','ZEMBLA GREEN N','Dutchmaster','DUTCHMASTER','dutchmaster','DUTSMASTER','DUTCHAMASTER','DUTCHUMASTER','DTCHUMASTER']) assert.equal(classificarCultura(nome),'crisantemo',nome);
});
check('Macarron continua flor fixa e nomes desconhecidos não viram crisântemo',()=>{
  for (const nome of ['Macarron Pink','Macarron Scarlat','Macarron Deep Blue','Macarron White','Macarron Rose','Macarron Blue']) assert.equal(classificarCultura(nome),'statice',nome);
  assert.equal(classificarCultura('Nome desconhecido'),'nao_classificada');
});
check('Semana 53 inclui as duas confirmações no crisântemo sem somar a Macarron',()=>{
  const previsoes = [{semana:53,ano:2026,variedade:'Vespa White',pressas_previstas:24500},{semana:53,ano:2026,variedade:'Zembla Green',pressas_previstas:1500},{semana:53,ano:2026,variedade:'DUTCHMASTER',pressas_previstas:1800},{semana:53,ano:2026,variedade:'MACARRON WHITE',pressas_previstas:6000}];
  const soma = (itens) => itens.reduce((s,p)=>s+Number(p.hastes_previstas??p.pressas_previstas),0);
  assert.equal(soma(previsoes),33800);
  assert.equal(soma(previsoes.filter(p=>classificarCultura(p)==='crisantemo')),27800);
  assert.equal(soma(previsoes.filter(p=>classificarCultura(p)==='statice')),6000);
});
check('Alias consolidado sem apagar registro',()=>assert.equal(all.porVariedade.filter(r=>r.variedade==='Calimero Pink').length,1));
check('Nova variedade impede associar ciclo histórico errado',()=>assert.equal(all.validacoes.colheitas_sem_plantio[0].id,'h3'));
check('Área rateada e novo ciclo contado novamente',()=>assert.ok(Math.abs(cris.area_m2 - AREA_M2_POR_CANTEIRO*1.5)<1e-9));
check('Denominador plantado dos dois ciclos é único',()=>{assert.equal(cris.plantado,3000);assert.equal(cris.ciclos,2);});
check('Volume órfão preservado, mas fora do numerador da produtividade',()=>{assert.equal(cris.hastes_colhidas,1150);assert.equal(cris.hastes_associadas,1100);assert.equal(cris.hastes_com_area,1100);});
check('Outras culturas não distorcem produtividade geral por m²',()=>assert.equal(all.resumo.produtividade_m2,1100/cris.area_m2));
check('Sem inventar pés ou m² de culturas contínuas',()=>{const s=all.porVariedade.find(r=>r.cultura==='statice');assert.equal(s.produtividade_pe,null);assert.equal(s.produtividade_m2,null);assert.equal(s.colhido_plantado_pct,null);});
check('Origem permanece separada no relatório',()=>assert.ok(all.porOrigem.find(r=>r.origem==='Área 5 · Quadra 2' && r.hastes_colhidas===120)));
check('Filtro de semanas é múltiplo',()=>{const r=construirAnaliseColheita(colheitas,descartes,{ano:2026,semana:[2,3],cultura:'crisantemo'},plantios);assert.equal(r.resumo.hastes_colhidas,500);});
check('Filtro de local Área 5 e cultura',()=>{const r=construirAnaliseColheita(colheitas,[],{ano:2026,estufa:'5',local:'Quadra 1',cultura:'girassol'},plantios);assert.equal(r.resumo.hastes_colhidas,75);assert.equal(r.resumo.produtividade_m2,null);});
check('Ciclo até primeira colheita não cruza replantio e soma só uma vez',()=>{const c=construirCiclosPrimeiraColheita(plantios,colheitas,{ano:2026,cultura:'crisantemo'});assert.equal(c.ciclos.length,2);assert.deepEqual(c.ciclos.map(r=>r.dias),[9,9]);});
check('Filtro ciclo aplica-se à análise e à primeira colheita',()=>{const id=all.ciclosDisponiveis[0].id;assert.equal(construirAnaliseColheita(colheitas,[],{ano:2026,ciclo:id},plantios).resumo.hastes_colhidas,500);assert.equal(construirCiclosPrimeiraColheita(plantios,colheitas,{ano:2026,ciclo:id}).ciclos.length,1);});
check('Desconhecidos não desaparecem da validação',()=>assert.equal(all.validacoes.colheitas_nao_classificadas[0].id,'h8'));
check('Nenhum registro mutado durante os cálculos',()=>assert.equal(JSON.stringify({plantios,colheitas,descartes}),before));
check('Bases vazias não inventam taxa de descarte de 100%',()=>{const r=construirAnaliseColheita([],[],{},[]);assert.equal(r.resumo.descarte_pct,null);assert.equal(r.resumo.produtividade_m2,null);});
check('Mensal preserva total e não atribui m² a Statice',()=>{assert.equal(all.porMes.reduce((s,r)=>s+r.hastes_colhidas,0),all.resumo.hastes_colhidas);assert.equal(construirAnaliseColheita(colheitas,[],{ano:2026,cultura:'statice'},plantios).porMes[0].produtividade_m2,null);});
check('Tipo inesperado de coleção não quebra o relatório',()=>assert.equal(construirAnaliseColheita({},null,{},{}).resumo.hastes_colhidas,0));
console.log(`${total} testes passaram. Nenhum acesso ao Supabase.`);
