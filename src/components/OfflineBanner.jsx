import { useState, useEffect, useRef } from "react";
import { colheitasAPI, descartesAPI, previsaoColheitaAPI } from "@/api/supabaseClient";
import { WifiOff, Wifi, RefreshCw } from "lucide-react";
import { getTotalPending, getQueue, getQueueErrors, removeFromQueue, ENTITIES } from "@/lib/offlineQueue";
import { toast } from "sonner";

const API_MAP = {
  Colheita: colheitasAPI,
  Descarte: descartesAPI,
  PrevisaoColheita: previsaoColheitaAPI,
};

export default function OfflineBanner() {
  const [isOnline, setIsOnline] = useState(navigator.onLine);
  const [pending, setPending] = useState(() => getTotalPending());
  const [queueErrors, setQueueErrors] = useState(() => getQueueErrors());
  const [syncing, setSyncing] = useState(false);
  const syncingRef = useRef(false);

  const refreshPending = () => {
    setPending(getTotalPending());
    setQueueErrors(getQueueErrors());
  };

  async function sync() {
    if (syncingRef.current || !navigator.onLine) return;
    const errors = getQueueErrors();
    if (errors.length > 0) {
      setQueueErrors(errors);
      toast.error("Fila local indisponível ou inválida. Dados preservados; recupere a fila antes de sincronizar.");
      return;
    }
    syncingRef.current = true;
    setSyncing(true);
    let synced = 0;
    let failed = 0;
    try {
      for (const entityName of ENTITIES) {
        let queue;
        try { queue = getQueue(entityName); }
        catch (e) {
          console.warn(`Leitura da fila falhou para ${entityName}:`, e);
          failed++;
          continue;
        }
        const api = API_MAP[entityName];
        if (!api || queue.length === 0) continue;
        for (const item of queue) {
          const { _offlineId, ...data } = item;
          try {
            await api.create(data);
            removeFromQueue(entityName, _offlineId);
            synced++;
          } catch (e) {
            console.warn(`Sync failed for ${entityName}:`, e);
            failed++;
          }
        }
      }
    } finally {
      syncingRef.current = false;
      setSyncing(false);
      refreshPending();
    }
    if (synced > 0) toast.success(`${synced} registro(s) sincronizado(s) com sucesso`);
    if (failed > 0) toast.error(`${failed} registro(s) não puderam ser sincronizados; fila local preservada`);
  }

  useEffect(() => {
    const timers = new Set();
    const scheduleSync = (delay) => {
      const timer = setTimeout(() => { timers.delete(timer); void sync(); }, delay);
      timers.add(timer);
    };
    const handleOnline = () => {
      setIsOnline(true);
      refreshPending();
      if (getQueueErrors().length === 0) scheduleSync(500);
    };
    const handleOffline = () => setIsOnline(false);
    const handleQueueUpdated = () => {
      refreshPending();
      if (navigator.onLine && getQueueErrors().length === 0 && !syncingRef.current) scheduleSync(300);
    };
    const handleStorage = () => refreshPending();

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    window.addEventListener('offline-queue-updated', handleQueueUpdated);
    window.addEventListener('storage', handleStorage);
    if (navigator.onLine && getTotalPending() > 0 && getQueueErrors().length === 0) scheduleSync(1000);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('offline-queue-updated', handleQueueUpdated);
      window.removeEventListener('storage', handleStorage);
      timers.forEach(clearTimeout);
    };
  }, []);

  const hasQueueError = queueErrors.length > 0;
  if (isOnline && pending === 0 && !hasQueueError) return null;

  return (
    <div role={hasQueueError ? "alert" : "status"} className={`flex items-center gap-3 px-4 py-2.5 text-sm font-medium ${
      hasQueueError ? 'bg-red-700 text-white' : !isOnline ? 'bg-amber-500 text-white' : 'bg-blue-500 text-white'
    }`}>
      {!isOnline || hasQueueError ? (
        <WifiOff className="w-4 h-4 shrink-0" />
      ) : (
        <Wifi className="w-4 h-4 shrink-0 animate-pulse" />
      )}
      <span className="flex-1">
        {hasQueueError
          ? `Fila local indisponível ou inválida (${queueErrors.map(error => error.entityName).join(', ')}). Dados preservados; recupere a fila antes de salvar ou sincronizar. A quantidade total é desconhecida.`
          : !isOnline
            ? `Sem conexão — ${pending} registro(s) serão salvos quando houver internet`
            : syncing
              ? `Sincronizando ${pending} registro(s) pendente(s)...`
              : `${pending} registro(s) aguardando sincronização`}
      </span>
      {isOnline && pending > 0 && !hasQueueError && (
        <button
          onClick={sync}
          disabled={syncing}
          className="flex items-center gap-1 text-xs bg-white/20 hover:bg-white/30 rounded px-2 py-1 transition-colors disabled:opacity-60"
        >
          <RefreshCw className={`w-3 h-3 ${syncing ? 'animate-spin' : ''}`} />
          {syncing ? 'Sincronizando...' : 'Sincronizar agora'}
        </button>
      )}
    </div>
  );
}
