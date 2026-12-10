import { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import { arredondarCoordenada, centroInicial, type Coordenadas } from '../coordenadas';

interface Props {
  latInicial: string;
  lonInicial: string;
  // Containers shown as grey context markers (the one being edited is excluded by the caller).
  contentores: { id: string; localizacao: [number, number] }[];
  onConfirmar: (lat: number, lon: number) => void;
  onCancelar: () => void;
}

export function SeletorLocalizacaoMapa({ latInicial, lonInicial, contentores, onConfirmar, onCancelar }: Props) {
  const dialogoRef = useRef<HTMLDivElement | null>(null);
  const mapaDivRef = useRef<HTMLDivElement | null>(null);
  const [inicio] = useState(() => centroInicial(latInicial, lonInicial));
  const [pino, setPino] = useState<Coordenadas | null>(inicio.valido ? inicio.centro : null);
  const mapRef = useRef<L.Map | null>(null);
  const pinoLayerRef = useRef<L.CircleMarker | null>(null);

  useEffect(() => {
    dialogoRef.current?.focus();
    if (!mapaDivRef.current) return;

    const map = L.map(mapaDivRef.current).setView(inicio.centro, inicio.zoom);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
    }).addTo(map);
    for (const c of contentores) {
      L.circleMarker(c.localizacao, { radius: 7, color: '#374151', fillColor: '#9ca3af', fillOpacity: 0.9 })
        .bindTooltip(c.id)
        .addTo(map);
    }
    map.on('click', (e: L.LeafletMouseEvent) => setPino([e.latlng.lat, e.latlng.lng]));
    mapRef.current = map;
    // The modal has just been laid out; without this tiles render partially.
    setTimeout(() => map.invalidateSize(), 0);

    return () => {
      map.remove();
      mapRef.current = null;
      pinoLayerRef.current = null;
    };
    // Runs once on open: props are only the initial snapshot.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !pino) return;
    if (pinoLayerRef.current) {
      pinoLayerRef.current.setLatLng(pino);
    } else {
      pinoLayerRef.current = L.circleMarker(pino, {
        radius: 10,
        color: '#111827',
        fillColor: '#9cd35e',
        fillOpacity: 1,
        weight: 3,
      }).addTo(map);
    }
  }, [pino]);

  return (
    <div
      onClick={onCancelar}
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(0,0,0,0.6)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '16px',
        zIndex: 2600,
      }}
    >
      <div
        ref={dialogoRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="seletor-localizacao-titulo"
        tabIndex={-1}
        className="tc-card"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation();
            onCancelar();
          }
        }}
        style={{
          width: '100%',
          maxWidth: '720px',
          background: 'var(--bg-main)',
          padding: '24px',
          outline: 'none',
        }}
      >
        <h3 id="seletor-localizacao-titulo" style={{ marginTop: 0, color: 'var(--accent-lime)' }}>
          Selecionar localização
        </h3>
        <p style={{ fontSize: '13px', marginTop: 0 }}>Clique no mapa para colocar ou mover o pino.</p>
        <div ref={mapaDivRef} style={{ height: '360px', width: '100%', borderRadius: '8px' }} />
        <p style={{ fontSize: '13px' }} aria-live="polite">
          {pino
            ? `Latitude: ${arredondarCoordenada(pino[0])} · Longitude: ${arredondarCoordenada(pino[1])}`
            : 'Nenhuma localização escolhida.'}
        </p>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
          <button type="button" className="tc-btn-secondary" onClick={onCancelar}>
            Cancelar
          </button>
          <button
            type="button"
            className="tc-btn-primary"
            disabled={!pino}
            onClick={() => pino && onConfirmar(arredondarCoordenada(pino[0]), arredondarCoordenada(pino[1]))}
          >
            Confirmar
          </button>
        </div>
      </div>
    </div>
  );
}
