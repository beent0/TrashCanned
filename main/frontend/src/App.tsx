import { useEffect, useState } from 'react';

interface Contentor {
  id: string;
  zona: string;
  latitude: string;
  longitude: string;
  capacidadeL: string;
  limiarAviso: string;
  limiarCritico: string;
  sensor?: {
    id: string;
    estado: string;
  } | null;
}

export function App() {
  const [apiOk, setApiOk] = useState(false);
  const [contentor, setContentor] = useState<Contentor | null>(null);

  useEffect(() => {
    fetch('/api/v1/health')
      .then((res) => setApiOk(res.ok))
      .catch(() => setApiOk(false));

    fetch('/api/v1/contentores')
      .then((res) => res.json())
      .then((lista: Contentor[]) => {
        if (lista.length > 0) {
          setContentor(lista[0]);
        }
      })
      .catch((err) => console.error('Erro ao carregar contentores:', err));
  }, []);

  return (
    <main style={{ fontFamily: 'sans-serif', padding: '2rem', maxWidth: '500px' }}>
      <h1>TrashCanned</h1>
      <p>
        <strong>API:</strong> {apiOk ? 'ligada' : 'desligada'}
      </p>

      {contentor ? (
        <div
          style={{
            marginTop: '1.5rem',
            padding: '1rem',
            border: '1px solid #ccc',
            borderRadius: '8px',
          }}
        >
          <h2>{contentor.id}</h2>
          <p><strong>Zona:</strong> {contentor.zona}</p>
          <p><strong>Capacidade:</strong> {contentor.capacidadeL} L</p>
          <p>
            <strong>Coordenadas:</strong> {contentor.latitude}, {contentor.longitude}
          </p>
          <p>
            <strong>Sensor:</strong>{' '}
            {contentor.sensor
              ? `${contentor.sensor.id} (${contentor.sensor.estado})`
              : 'Sem sensor'}
          </p>
        </div>
      ) : (
        <p>A carregar contentor da base de dados...</p>
      )}
    </main>
  );
}

export default App;