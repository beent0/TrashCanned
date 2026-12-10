import { useEffect, useRef } from 'react';
import L from 'leaflet';
import type { Contentor } from '../types/trashcanned';
import { CENTRO_PADRAO } from '../coordenadas';

interface Props {
  contentores: Contentor[];
  selecionadoId: string | null;
  onSelecionar: (contentor: Contentor) => void;
}

export function corDoContentor(c: Contentor): string {
  if (c.nivel_enchimento === null) return '#9ca3af'; // Cinza
  if (c.nivel_enchimento >= c.limiar_critico) return '#ef4444'; // Vermelho
  if (c.nivel_enchimento >= c.limiar_aviso) return '#facc15';   // Amarelo
  return '#9cd35e';                                             // Verde Lima
}

export function IconeContentorSvg({ cor, tamanho = 32 }: { cor: string; tamanho?: number }) {
  return (
    <svg width={tamanho} height={tamanho} viewBox="0 0 64 64" fill="none">
      {/* Tampa cinza escura */}
      <rect x="14" y="10" width="36" height="6" rx="2" fill="#4b5563" stroke="#111827" strokeWidth="3" />
      <rect x="10" y="16" width="44" height="6" rx="2" fill="#6b7280" stroke="#111827" strokeWidth="3" />
      {/* Corpo colorido */}
      <rect x="13" y="22" width="38" height="28" rx="3" fill={cor} stroke="#111827" strokeWidth="3.5" />
      {/* Detalhes verticais */}
      <line x1="21" y1="42" x2="21" y2="50" stroke="#111827" strokeWidth="3" strokeLinecap="round" />
      <line x1="43" y1="42" x2="43" y2="50" stroke="#111827" strokeWidth="3" strokeLinecap="round" />
      {/* Rodas */}
      <circle cx="19" cy="54" r="4.5" fill="#4b5563" stroke="#111827" strokeWidth="3" />
      <circle cx="45" cy="54" r="4.5" fill="#4b5563" stroke="#111827" strokeWidth="3" />
    </svg>
  );
}

function criarDivIcon(cor: string, selecionado: boolean): L.DivIcon {
  const size = selecionado ? 42 : 34;
  return L.divIcon({
    className: 'tc-dumpster-marker',
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
    html: `
      <div style="filter: drop-shadow(0 2px 4px rgba(0,0,0,0.45)); transform: ${selecionado ? 'scale(1.12)' : 'scale(1)'}; transition: transform 0.15s;">
        <svg width="${size}" height="${size}" viewBox="0 0 64 64" fill="none">
          <rect x="14" y="10" width="36" height="6" rx="2" fill="#4b5563" stroke="#111827" stroke-width="3" />
          <rect x="10" y="16" width="44" height="6" rx="2" fill="#6b7280" stroke="#111827" stroke-width="3" />
          <rect x="13" y="22" width="38" height="28" rx="3" fill="${cor}" stroke="#111827" stroke-width="3.5" />
          <line x1="21" y1="42" x2="21" y2="50" stroke="#111827" stroke-width="3" stroke-linecap="round" />
          <line x1="43" y1="42" x2="43" y2="50" stroke="#111827" stroke-width="3" stroke-linecap="round" />
          <circle cx="19" cy="54" r="4.5" fill="#4b5563" stroke="#111827" stroke-width="3" />
          <circle cx="45" cy="54" r="4.5" fill="#4b5563" stroke="#111827" stroke-width="3" />
        </svg>
      </div>
    `,
  });
}

export function MapaContentores({ contentores, selecionadoId, onSelecionar }: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerGroupRef = useRef<L.LayerGroup | null>(null);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = L.map(containerRef.current).setView(CENTRO_PADRAO, 14);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
    }).addTo(map);

    layerGroupRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;

    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, []);

  useEffect(() => {
    const group = layerGroupRef.current;
    if (!group) return;
    group.clearLayers();

    contentores.forEach((c) => {
      const cor = corDoContentor(c);
      const isSelecionado = c.id === selecionadoId;

      const marker = L.marker([c.latitude, c.longitude], {
        icon: criarDivIcon(cor, isSelecionado),
      });

      const textoNivel =
        c.nivel_enchimento === null ? 'sem leituras' : `${c.nivel_enchimento.toFixed(1)}%`;
      marker.bindTooltip(`<strong>${c.id}</strong> · ${textoNivel}`);
      marker.on('click', () => onSelecionar(c));
      marker.addTo(group);
    });
  }, [contentores, selecionadoId, onSelecionar]);

  return (
    <div
      ref={containerRef}
      style={{
        width: '100%',
        height: '100%',
        minHeight: '420px',
        borderRadius: '14px',
        overflow: 'hidden',
      }}
    />
  );
}