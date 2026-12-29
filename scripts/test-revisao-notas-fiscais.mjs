import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import moment from 'moment';
import { dataCivilValida } from '../src/lib/calendarioISO.js';
import { lerRegistrosPlantioConfiaveis, planejarNovoPlantio, validarLotePlantio } from '../src/lib/regrasPlantio.js';

const source=fs.readFileSync(new URL('../src/components/NotaFiscalDialog.jsx',import.meta.url),'utf8');
function method(name,next){return source.slice(source.indexOf(`async function ${name}()`),source.indexOf(`function ${next}()`)).trim();}
const extract=method('handleExtract','addAllocation');
const confirm=method('handleConfirm','handleClose');
function context(overrides={}){
 const state={loading:false,saving:false,step:'upload',erro:[],sucesso:[],escritas:[],leituras:0};
 const ctx={navigator:{onLine:true},loading:false,saving:false,files:[{}],fornecedores:['Muda Flor'],dataPlantio:'2026-12-29',items:[{variedade:'Sinzii White',allocations:[{estufa:2,lado:'A',vao:13,canteiro:1,quantidade:50}]}],operacaoEmCurso:{current:false},dataCivilValida,validarLotePlantio,planejarNovoPlantio,lerRegistrosPlantioConfiaveis,getWeekNumber:d=>moment(d).isoWeek(),toast:{error:m=>state.erro.push(m),success:m=>state.sucesso.push(m)},setLoading:v=>state.loading=v,setSaving:v=>state.saving=v,setStep:v=>state.step=v,setItems:v=>state.items=v,onSaved:()=>{},base44:{integrations:{Core:{UploadFile:async()=>({file_url:'mock://arquivo'}),InvokeLLM:async()=>({itens:[{variedade:'SINZII WHITE',quantidade:50}]})}}},plantiosAPI:{create:async data=>{state.escritas.push({tipo:'plantio',data});return data;}},canteirosAPI:{create:async data=>{state.escritas.push({tipo:'canteiro-create',data});return data;},update:async(id,data)=>{state.escritas.push({tipo:'canteiro-update',id,data});return data;}}};
 ctx.supabase={from:()=>{state.leituras++;const q={select:()=>q,eq:()=>q,order:()=>q,range:async()=>({data:[],error:null})};return q;}};
 Object.assign(ctx,overrides);return {ctx,state};
}
async function run(code,ctx,name){await vm.runInNewContext(`${code}; ${name}();`,ctx);}
{
 const {ctx,state}=context();await run(extract,ctx,'handleExtract');assert.equal(state.step,'alloc');assert.equal(state.loading,false);assert.equal(state.items[0].total,50);assert.deepEqual(state.escritas,[]);
}
{
 const {ctx,state}=context({base44:{integrations:{Core:{UploadFile:async()=>{throw Error('Falha simulada');}}}}});await run(extract,ctx,'handleExtract');assert.equal(state.step,'upload');assert.equal(state.loading,false);assert.match(state.erro[0],/integração/);assert.deepEqual(state.escritas,[]);
}
{
 const {ctx,state}=context({navigator:{onLine:false}});await run(confirm,ctx,'handleConfirm');assert.equal(state.leituras,0);assert.deepEqual(state.escritas,[]);assert.match(state.erro[0],/internet/);
}
{
 const {ctx,state}=context({dataPlantio:''});await run(confirm,ctx,'handleConfirm');assert.equal(state.leituras,0);assert.deepEqual(state.escritas,[]);assert.equal(state.saving,false);assert.match(state.erro[0],/data/);
}
{
 const {ctx,state}=context();ctx.supabase.from=()=>{state.leituras++;const q={select:()=>q,eq:()=>q,order:()=>q,range:async()=>({data:null,error:{message:'Failed to fetch'}})};return q;};await run(confirm,ctx,'handleConfirm');assert.deepEqual(state.escritas,[]);assert.equal(state.saving,false);assert.match(state.erro[0],/verificar/);
}
{
 const {ctx,state}=context();ctx.supabase.from=()=>{state.leituras++;const q={select:()=>q,eq:()=>q,order:()=>q,range:async()=>({data:[{id:'ciclo',estufa:2,lado:'B',vao:13,numero:1,variedades:[{nome:'Girassol',quantidade:100}],total_mudas:100}],error:null})};return q;};await run(confirm,ctx,'handleConfirm');assert.deepEqual(state.escritas,[]);assert.match(state.erro[0],/ciclo ativo/);assert.equal(state.saving,false);
}
{
 const {ctx,state}=context();await run(confirm,ctx,'handleConfirm');assert.equal(state.escritas.length,2);assert.equal(state.escritas[0].tipo,'plantio');assert.equal(state.escritas[1].data.total_mudas,50);assert.equal(state.step,'done');assert.equal(state.saving,false);
}
{
 const {ctx,state}=context();ctx.canteirosAPI.create=async()=>{throw Error('Falha simulada após plantio');};await run(confirm,ctx,'handleConfirm');assert.equal(state.escritas.length,1);assert.equal(state.saving,false);assert.match(state.erro[0],/gravação parcial/);assert.equal(state.sucesso.length,0);
}
{
 const {ctx,state}=context({onSaved:async()=>{throw Error('Falha apenas da tela');}});await run(confirm,ctx,'handleConfirm');assert.equal(state.escritas.length,2);assert.equal(state.step,'done');assert.match(state.erro[0],/Plantio salvo/);
}
console.log('9 regressões de notas fiscais aprovadas. Upload, extração e gravações exclusivamente mockados; sem rede.');
