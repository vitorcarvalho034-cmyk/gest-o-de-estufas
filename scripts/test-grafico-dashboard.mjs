import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {performance} from 'node:perf_hooks';
import moment from 'moment';
import {build} from 'esbuild';
const raiz=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const bundle=await build({stdin:{contents:"export * from './src/lib/graficoDashboard.js'; export {classificarCultura} from './src/lib/dadosColheita.js'; export {getHastesColheita} from './src/lib/colheitaHastes.js';",resolveDir:raiz},bundle:true,write:false,format:'esm',platform:'node',logLevel:'error',plugins:[{name:'sem-api',setup(b){b.onResolve({filter:/supabase|(?:^|\/)api\//i},a=>({errors:[{text:'API proibida: '+a.path}]}));b.onResolve({filter:/^@\//},a=>({path:path.join(raiz,'src',a.path.slice(2)+'.js')}));}}]});
const {construirGraficoCulturas:novo,classificarCultura,getHastesColheita}=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));
const culturas=['crisantemo','statice','limonium','girassol','folhagens'];
const antigo=(semanas,colheitas)=>semanas.map(s=>{const r=colheitas.filter(x=>{const d=x.data_colheita?moment(x.data_colheita):null;return d?.isValid()&&d.isoWeek()===s.numero&&d.isoWeekYear()===s.ano;});const ponto={semana:s.label};culturas.forEach(c=>ponto[c]=r.filter(x=>classificarCultura(x)===c).reduce((v,x)=>v+getHastesColheita(x),0));return ponto;});
function semanas(q,data='2026-12-23'){return Array.from({length:q},(_,i)=>{const d=moment(data).subtract(q-1-i,'weeks');return{numero:d.isoWeek(),ano:d.isoWeekYear(),label:'S'+d.isoWeek()};});}
const colheitas=[
 {id:'1',data_colheita:'2026-12-22',variedade:'Cal.Pink',hastes:350},
 {id:'2',data_colheita:'2026-12-21',variedade:'Sinzii White',hastes:80},
 {id:'3',data_colheita:'2026-12-22',variedade:'Klara Skylight',pressas:90},
 {id:'4',data_colheita:'2026-12-22',variedade:'Girrassol',cestos:3,destino:'Barracão'},
 {id:'5',data_colheita:'2026-12-21',variedade:'IVONE',estufa:5,lado:'Quadra 1',hastes:70},
 {id:'6',data_colheita:'2026-12-14',variedade:'Calimero Pink',hastes:140},
 {id:'7',data_colheita:'2026-02-30',variedade:'Calimero Pink',hastes:999},
 {id:'8',data_colheita:null,variedade:'Sinzii White',hastes:999},
 {id:'9',data_colheita:'2026-12-22',variedade:'desconhecida',hastes:999},
 {id:'10',data_colheita:'2025-12-29',variedade:'Calimero Pink',hastes:60},
 {id:'11',data_colheita:'2026-01-01',variedade:'Girassol — Área 5',estufa:5,hastes:40},
];
const antes=JSON.stringify(colheitas);let total=0;
for(const q of [4,8,12,24])for(const data of ['2026-12-23','2026-01-02'])for(const c of ['all',...culturas]){const filtradas=colheitas.filter(r=>c==='all'||classificarCultura(r)===c);assert.deepEqual(novo(semanas(q,data),filtradas),antigo(semanas(q,data),filtradas));total++;}
assert.equal(JSON.stringify(colheitas),antes);assert.deepEqual(novo(semanas(12),[]),antigo(semanas(12),[]));assert.deepEqual(novo([],colheitas),[]);
console.log('OK '+total+' combinações: séries iguais, aliases, origens, semanas ISO, datas inválidas, cestos/hastes e imutabilidade');
const arquivo='/tmp/flores-ui/base-real.json';
if(fs.existsSync(arquivo)){
 const reais=JSON.parse(fs.readFileSync(arquivo,'utf8')).colheitas;const s=semanas(12);
 assert.deepEqual(novo(s,reais),antigo(s,reais));
 const a=[],b=[];for(let i=0;i<3;i++){let t=performance.now();antigo(s,reais);a.push(performance.now()-t);t=performance.now();novo(s,reais);b.push(performance.now()-t);}
 a.sort((x,y)=>x-y);b.sort((x,y)=>x-y);const resultado={registros:reais.length,antes_mediana_ms:a[1],depois_mediana_ms:b[1],reducao_pct:(1-b[1]/a[1])*100};
 console.log('BENCHMARK REAL '+JSON.stringify(resultado));fs.writeFileSync('/tmp/flores-ui/grafico-desempenho.json',JSON.stringify(resultado,null,2)+'\n');
}
