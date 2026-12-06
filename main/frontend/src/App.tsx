import { type FormEvent, useEffect, useState } from 'react';

const TOKEN_KEY = 'trashcanned_access_token';

interface Utilizador {
  id: number;
  nome: string;
  email: string;
  role: 'ADMIN' | 'SUPERVISOR' | 'OPERADOR' | 'TECNICO';
  ativo: boolean;
  empresa: { id: number; nome: string } | null;
}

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
  const [token, setToken] = useState<string | null>(() =>
    localStorage.getItem(TOKEN_KEY),
  );
  const [email, setEmail] = useState('admin@trashcanned.pt');
  const [password, setPassword] = useState('trashcanned');
  const [erro, setErro] = useState<string | null>(null);
  const [aCarregar, setACarregar] = useState(false);

  const [utilizador, setUtilizador] = useState<Utilizador | null>(null);
  const [contentores, setContentores] = useState<Contentor[]>([]);

  useEffect(() => {
    if (!token) {
      setUtilizador(null);
      setContentores([]);
      return;
    }

    const headers = { Authorization: `Bearer ${token}` };

    Promise.all([
      fetch('/api/v1/exp/me', { headers }),
      fetch('/api/v1/exp/contentores', { headers }),
    ])
      .then(async ([resMe, resContentores]) => {
        if (resMe.status === 401 || resContentores.status === 401) {
          localStorage.removeItem(TOKEN_KEY);
          setToken(null);
          return;
        }
        if (resMe.ok) {
          setUtilizador((await resMe.json()) as Utilizador);
        }
        if (resContentores.ok) {
          setContentores((await resContentores.json()) as Contentor[]);
        }
      })
      .catch(() => setErro('Erro de ligação ao servidor.'));
  }, [token]);

  async function handleLogin(e: FormEvent) {
    e.preventDefault();
    setErro(null);
    setACarregar(true);

    try {
      const res = await fetch('/api/v1/exp/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });

      const dados = (await res.json()) as {
        access_token?: string;
        message?: string | string[];
      };

      if (!res.ok || !dados.access_token) {
        const msg = Array.isArray(dados.message)
          ? dados.message.join(', ')
          : dados.message;
        setErro(msg ?? 'Credenciais inválidas.');
        return;
      }

      localStorage.setItem(TOKEN_KEY, dados.access_token);
      setToken(dados.access_token);
    } catch {
      setErro('Não foi possível contactar o servidor.');
    } finally {
      setACarregar(false);
    }
  }

  function handleLogout() {
    localStorage.removeItem(TOKEN_KEY);
    setToken(null);
    setUtilizador(null);
    setContentores([]);
    setErro(null);
  }

  if (!token) {
    return (
      <main style={{ fontFamily: 'sans-serif', padding: '2rem', maxWidth: '400px' }}>
        <h1>TrashCanned — Entrar</h1>
        <form onSubmit={handleLogin} style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
          <label>
            E-mail
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              style={{ display: 'block', width: '100%', padding: '0.4rem', marginTop: '0.25rem' }}
            />
          </label>
          <label>
            Palavra-passe
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              style={{ display: 'block', width: '100%', padding: '0.4rem', marginTop: '0.25rem' }}
            />
          </label>
          {erro && <p style={{ color: 'crimson', margin: 0 }}>{erro}</p>}
          <button type="submit" disabled={aCarregar} style={{ padding: '0.5rem' }}>
            {aCarregar ? 'A entrar...' : 'Entrar'}
          </button>
        </form>
      </main>
    );
  }

  return (
    <main style={{ fontFamily: 'sans-serif', padding: '2rem', maxWidth: '640px' }}>
      <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <h1>TrashCanned</h1>
        <button type="button" onClick={handleLogout}>
          Terminar sessão
        </button>
      </header>

      {utilizador && (
        <section style={{ padding: '1rem', border: '1px solid #ccc', borderRadius: '8px', marginBottom: '1.5rem' }}>
          <strong>Sessão iniciada:</strong> {utilizador.nome} ({utilizador.email}) —{' '}
          <code>{utilizador.role}</code>
          {utilizador.empresa && <span> · Empresa: {utilizador.empresa.nome}</span>}
        </section>
      )}

      <h2>Contentores ({contentores.length})</h2>
      {contentores.map((c) => (
        <div
          key={c.id}
          style={{
            marginBottom: '1rem',
            padding: '1rem',
            border: '1px solid #ccc',
            borderRadius: '8px',
          }}
        >
          <h3 style={{ marginTop: 0 }}>{c.id}</h3>
          <p><strong>Zona:</strong> {c.zona}</p>
          <p><strong>Capacidade:</strong> {c.capacidadeL} L</p>
          <p>
            <strong>Sensor:</strong>{' '}
            {c.sensor ? `${c.sensor.id} (${c.sensor.estado})` : 'Sem sensor'}
          </p>
        </div>
      ))}
    </main>
  );
}

export default App;