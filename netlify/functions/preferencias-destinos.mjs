import { getStore } from '@netlify/blobs';
import { listarVariedadesConsulta, nomeVariedadeConsulta } from '../../src/lib/consultaDestinos.js';

const CHAVE = 'melhores-v1';
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
const catalogo = new Map(listarVariedadesConsulta().map(v => [v.nome, v]));

export function validarSelecoes(selecoes) {
  if (!selecoes || typeof selecoes !== 'object' || Array.isArray(selecoes)) throw new Error('Seleção inválida.');
  const resultado = Object.create(null);
  if (Object.keys(selecoes).length > catalogo.size) throw new Error('Seleção muito grande.');
  for (const [nome, valor] of Object.entries(selecoes)) {
    const canonico = nomeVariedadeConsulta(nome);
    const variedade = catalogo.get(canonico);
    if (!variedade || !valor || typeof valor !== 'object' || Array.isArray(valor)
      || typeof valor.oferta !== 'boolean' || typeof valor.mercado !== 'boolean') throw new Error('Variedade ou marcação inválida.');
    if (Object.keys(valor).some(campo => campo !== 'oferta' && campo !== 'mercado')) throw new Error('Marcação contém campo inválido.');
    if ((valor.oferta && !variedade.oferta) || (valor.mercado && !variedade.mercado)) throw new Error(`Destino não permitido para ${canonico}.`);
    if (valor.oferta || valor.mercado) resultado[canonico] = { oferta: valor.oferta, mercado: valor.mercado };
  }
  return resultado;
}

export function criarHandler({ abrirStore = () => getStore({ name: 'flores-preferencias-destinos', consistency: 'strong' }), chaveEdicao = () => process.env.FLORES_DESTINOS_EDITOR_KEY || '' } = {}) {
  return async function handler(request) {
    if (!['GET', 'POST'].includes(request.method)) return json({ mensagem: 'Método não permitido.' }, 405);
    try {
      const store = abrirStore();
      if (request.method === 'GET') {
        const salvo = await store.getWithMetadata(CHAVE, { type: 'json', consistency: 'strong' });
        const selecoes = salvo === null ? {} : validarSelecoes(salvo?.data?.selecoes);
        return json({ selecoes, atualizadoEm: salvo?.data?.atualizadoEm || null, etag: salvo?.etag || null, edicaoDisponivel: !!chaveEdicao() });
      }
      const origin = request.headers.get('origin');
      if (origin && origin !== new URL(request.url).origin) return json({ mensagem: 'Origem não permitida.' }, 403);
      if (!chaveEdicao()) return json({ mensagem: 'A edição compartilhada ainda precisa ser ativada pelo responsável.' }, 503);
      if (request.headers.get('authorization') !== `Bearer ${chaveEdicao()}`) return json({ mensagem: 'Código de edição incorreto.' }, 403);
      if (Number(request.headers.get('content-length') || 0) > 32768) return json({ mensagem: 'Seleção muito grande.' }, 413);
      const texto = await request.text();
      if (texto.length > 32768) return json({ mensagem: 'Seleção muito grande.' }, 413);
      let body;
      try { body = JSON.parse(texto); } catch (_) { return json({ mensagem: 'Seleção inválida.' }, 400); }
      if (!body || typeof body !== 'object' || Array.isArray(body)) return json({ mensagem: 'Seleção inválida.' }, 400);
      if (!(body.etag === null || typeof body.etag === 'string')) return json({ mensagem: 'Atualize a consulta antes de salvar.' }, 400);
      let selecoes;
      try { selecoes = validarSelecoes(body.selecoes); } catch (error) { return json({ mensagem: error.message }, 400); }
      const atualizadoEm = new Date().toISOString();
      const resultado = await store.setJSON(CHAVE, { selecoes, atualizadoEm }, body.etag === null ? { onlyIfNew: true } : { onlyIfMatch: body.etag });
      if (!resultado.modified) return json({ mensagem: 'Outra edição foi salva. Atualize a consulta antes de tentar novamente.' }, 409);
      return json({ selecoes, atualizadoEm, etag: resultado.etag, edicaoDisponivel: true });
    } catch (_) {
      return json({ mensagem: 'Não foi possível confirmar as preferências compartilhadas. Atualize a consulta antes de reenviar.' }, 503);
    }
  };
}

export default criarHandler();
