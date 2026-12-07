import { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type { Contentor } from '../types/trashcanned';

interface Props {
  contentores: Contentor[];
  selecionadoId: string | null;
  onSelecionar: (contentor: Contentor) => void;
}

function corDoContentor(c: Contentor): string {
  if (c.nivel_enchimento >= c.limiar_critico) return '#dc2626'; // Vermelho
  if (c.nivel_enchimento >= c.limiar_aviso) return '#f59e0b';   // Amarelo/Laranja
  return '#16a34a';                                             // Verde
}

export function MapaContentores({ contentores, selecionadoId, onSelecionar }: Props) {
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerGroupRef = useRef<L.LayerGroup | null>(null);

  // 1. Inicializa o mapa uma única vez centrado nos Açores
  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;

    const map = L.map(mapContainerRef.current).setView([37.8396, -25.7942], 15);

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

  // 2. Desenha/atualiza os círculos sempre que os contentores ou seleção mudam
  useEffect(() => {
    const group = layerGroupRef.current;
    if (!group) return;

    group.clearLayers();

    contentores.forEach((c) => {
      const cor = corDoContentor(c);
      const isSelecionado = c.id === selecionadoId;

      const marker = L.circleMarker([c.latitude, c.longitude], {
        radius: isSelecionado ? 14 : 10,
        fillColor: cor,
        color: isSelecionado ? '#111827' : '#ffffff',
        weight: isSelecionado ? 3 : 2,
        opacity: 1,
        fillOpacity: 0.9,
      });

      marker.bindTooltip(`<strong>${c.id}</strong>: ${c.nivel_enchimento.toFixed(1)}%`);
      marker.on('click', () => onSelecionar(c));
      marker.addTo(group);
    });
  }, [contentores, selecionadoId, onSelecionar]);

  return (
    <div
      ref={mapContainerRef}
      style={{ width: '100%', height: '100%', minHeight: '480px', borderRadius: '8px' }}
    />
  );
}