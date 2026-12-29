// Fila offline: conteúdo inválido permanece intocado para recuperação manual.
const ENTITIES = ['Colheita', 'Descarte', 'PrevisaoColheita'];
const key = (entity) => `offline_queue_${entity}`;

function erroFila(entityName, codigo, causa) {
  const erro = Object.assign(new Error(codigo === 'FILA_INVALIDA'
    ? `Fila de ${entityName} inválida. Os dados locais foram preservados; recupere a fila antes de salvar ou sincronizar.`
    : `Não foi possível acessar a fila de ${entityName}. Os dados locais não foram alterados.`), { code: codigo, entityName });
  if (causa) erro.cause = causa;
  return erro;
}

function validarEntidade(entityName) {
  if (!ENTITIES.includes(entityName)) throw new Error(`Entidade offline não suportada: ${entityName}`);
}

function avisarFalha() {
  // Permite que o banner sinalize uma falha de enqueue mesmo com storage bloqueado.
  try { window.dispatchEvent(new Event('offline-queue-updated')); } catch (_) {}
}

export function getQueue(entityName) {
  validarEntidade(entityName);
  let raw;
  try { raw = localStorage.getItem(key(entityName)); }
  catch (causa) { throw erroFila(entityName, 'STORAGE_INDISPONIVEL', causa); }
  if (raw === null) return [];
  let queue;
  try { queue = JSON.parse(raw); }
  catch (causa) { throw erroFila(entityName, 'FILA_INVALIDA', causa); }
  if (!Array.isArray(queue) || !queue.every(item => item && typeof item === 'object'
    && !Array.isArray(item) && typeof item._offlineId === 'string' && item._offlineId.trim())) {
    throw erroFila(entityName, 'FILA_INVALIDA');
  }
  return queue;
}

function salvarFila(entityName, queue) {
  try { localStorage.setItem(key(entityName), JSON.stringify(queue)); }
  catch (causa) { throw erroFila(entityName, 'STORAGE_INDISPONIVEL', causa); }
}

export function enqueue(entityName, data) {
  try {
    const queue = getQueue(entityName); // Nunca substituir uma fila que não foi validada.
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Registro offline inválido.');
    queue.push({ ...data, _offlineId: `${Date.now()}_${Math.random()}` });
    salvarFila(entityName, queue);
  } catch (erro) {
    avisarFalha();
    throw erro;
  }
}

export function removeFromQueue(entityName, offlineId) {
  try {
    const queue = getQueue(entityName);
    salvarFila(entityName, queue.filter(item => item._offlineId !== offlineId));
  } catch (erro) {
    avisarFalha();
    throw erro;
  }
}

// Leitura segura para UI: falha não é confundida com fila vazia.
export function getQueueStatus(entityName) {
  try {
    const queue = getQueue(entityName);
    return { entityName, valido: true, quantidade: queue.length, erro: null };
  } catch (erro) {
    return { entityName, valido: false, quantidade: null, erro: erro.message, codigo: erro.code };
  }
}

export function getQueueErrors() {
  return ENTITIES.map(getQueueStatus).filter(status => !status.valido);
}

export function getTotalPending() {
  return ENTITIES.reduce((sum, entityName) => sum + (getQueueStatus(entityName).quantidade ?? 0), 0);
}

export { ENTITIES };
