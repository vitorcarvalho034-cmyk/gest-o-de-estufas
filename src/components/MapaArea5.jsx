import { useState } from "react";
import { AlertTriangle } from "lucide-react";

// Posições em porcentagem da imagem integral. Referência visual, não geográfica.
// Centros dos pinos azuis verificados no mapa original do PDF (1452 × 1290).
const PINOS_AREA5 = [
  { setor: "Quadra 1", x: 32.92, y: 92.02 },
  { setor: "Quadra 2", x: 30.58, y: 61.55 },
  { setor: "Quadra 3", x: 20.87, y: 28.99 },
  { setor: "Quadra 4", x: 37.19, y: 6.36 },
  { setor: "Quadra 5", x: 54.13, y: 41.55 },
  { setor: "Quadra 6", x: 52.75, y: 23.18 },
  { setor: "Quadra 7", x: 70.52, y: 37.98 },
  { setor: "Quadra 8", x: 67.29, y: 24.03 },
  { setor: "Quadra 9", x: 84.16, y: 40.16 },
  { setor: "Telado", x: 24.17, y: 46.82 },
  { setor: "Viveiro", x: 52.2, y: 62.87 },
  { setor: "Estufa 5", x: 35.4, y: 22.48 },
];

const formatar = (valor) => Number(valor || 0).toLocaleString("pt-BR");
const compacto = (valor) => Number(valor || 0).toLocaleString("pt-BR", {
  notation: "compact", maximumFractionDigits: 1,
});

function corVolume(volume, maximo) {
  if (!(volume > 0) || !(maximo > 0)) return "border-slate-300 bg-slate-100 text-slate-700";
  const proporcao = volume / maximo;
  if (proporcao <= 1 / 3) return "border-emerald-400 bg-emerald-100 text-emerald-950";
  if (proporcao <= 2 / 3) return "border-emerald-600 bg-emerald-500 text-white";
  return "border-emerald-900 bg-emerald-800 text-white";
}

export default function MapaArea5({ porSetor = [], setorSelecionado = null, onSelecionar, indisponivel = false }) {
  const [imagemPronta, setImagemPronta] = useState(false);
  const [erroImagem, setErroImagem] = useState(false);
  const volumes = new Map(porSetor.map((linha) => [linha.setor, linha]));
  const maximo = Math.max(0, ...PINOS_AREA5.map(({ setor }) => Number(volumes.get(setor)?.hastes_colhidas || 0)));

  return <div className="min-w-0 space-y-3">
    <p className="text-sm text-muted-foreground">Toque em um setor para consultar sua produção. Os números sobre o mapa são hastes colhidas no período filtrado.</p>
    {erroImagem && <div role="alert" className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900"><AlertTriangle className="h-5 w-5 shrink-0" /><p>Não foi possível abrir a imagem de referência. Os dados e detalhes continuam disponíveis no comparativo por setor abaixo.</p></div>}
    <div className="max-w-full overflow-x-auto rounded-xl border bg-slate-50" role="region" aria-label="Mapa dos setores da Área 5" tabIndex={0}>
      {!erroImagem && <div className="relative mx-auto w-full min-w-[560px] max-w-[1452px]">
        <img
          src="/area5-mapa-referencia.webp"
          alt="Mapa de referência da Área 5"
          width={1452}
          height={1290}
          className="block h-auto w-full"
          draggable={false}
          onLoad={() => { setImagemPronta(true); setErroImagem(false); }}
          onError={() => { setImagemPronta(false); setErroImagem(true); }}
        />
        {imagemPronta && PINOS_AREA5.map(({ setor, x, y }) => {
          const linha = volumes.get(setor);
          const volume = linha?.hastes_colhidas || 0;
          const selecionado = setorSelecionado === setor;
          return <button
            key={setor}
            type="button"
            aria-label={`Ver setor ${setor}`}
            aria-pressed={selecionado}
            aria-haspopup="dialog"
            disabled={indisponivel}
            title={indisponivel ? `${setor}: dados indisponíveis` : `${setor} · ${formatar(volume)} hastes colhidas · ${formatar(linha?.hastes_descartadas)} descartadas`}
            onClick={() => onSelecionar(setor)}
            className={`absolute flex h-11 w-11 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 text-[10px] font-bold shadow-md transition-transform hover:scale-110 focus-visible:z-10 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-blue-500 focus-visible:ring-offset-2 disabled:cursor-wait ${indisponivel ? "border-slate-300 bg-slate-100 text-slate-500" : corVolume(volume, maximo)} ${selecionado ? "z-10 ring-4 ring-blue-500 ring-offset-2" : ""}`}
            style={{ left: `${x}%`, top: `${y}%` }}
          >
            <span aria-hidden="true">{indisponivel ? "—" : compacto(volume)}</span>
          </button>;
        })}
      </div>}
    </div>
    <p className="text-xs text-muted-foreground sm:hidden">Deslize o mapa na horizontal para acessar todos os setores.</p>
    <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-muted-foreground" aria-label="Legenda de hastes colhidas">
      <span className="font-medium text-foreground">Volume de hastes colhidas:</span>
      <span className="flex items-center gap-2"><span className="h-3 w-3 rounded-full border border-slate-300 bg-slate-100" />Sem colheita</span>
      <span className="flex items-center gap-2"><span className="h-3 w-3 rounded-full border border-emerald-400 bg-emerald-100" />Até ⅓ do maior volume</span>
      <span className="flex items-center gap-2"><span className="h-3 w-3 rounded-full bg-emerald-500" />Até ⅔</span>
      <span className="flex items-center gap-2"><span className="h-3 w-3 rounded-full bg-emerald-800" />Acima de ⅔</span>
    </div>
    <p className="text-xs leading-relaxed text-muted-foreground">Referência visual do PDF, sem medição de área ou polígonos georreferenciados. A cor compara apenas os setores identificados no mapa, não a produtividade em m². Os rótulos originais da imagem foram preservados.</p>
  </div>;
}
