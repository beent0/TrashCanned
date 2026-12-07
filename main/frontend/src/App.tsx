import { type FormEvent, useCallback, useEffect, useState } from 'react';
import {
  type AlertaEvento,
  type NivelAtualizadoEvento,
  useEventosTempoReal,
} from './useEventosTempoReal';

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
  capacidade_l: number;
  nivel_atual: number | null;
  nivel_estado: 'NORMAL' | 'AVISO' | 'CRITICO' | null;
  limiar_aviso: number;
  limiar_critico: number;
  sensor_id: string | null;
}

// Same rule (>=) as the backend's nivel_estado and the fill-level alerts (decisão 17).
function comNivel(c: Contentor, e: NivelAtualizadoEvento): Contentor {
  const nivel = e.nivel_enchimento;
  const estado =
    nivel >= c.limiar_critico ? 'CRITICO' : nivel >= c.limiar_aviso ? 'AVISO' : 'NORMAL';
  return { ...c, nivel_atual: nivel, nivel_estado: estado };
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
  // shortcut: só os alertas recebidos com a página aberta; carregar os abertos quando a KAN-82 der GET /exp/alertas.
  const [alertas, setAlertas] = useState<AlertaEvento[]>([]);

  const sessaoExpirada = useCallback(() => {
    localStorage.removeItem(TOKEN_KEY);
    setToken(null);
  }, []);

  // shortcut: só a primeira página (máx. 100 contentores); paginar quando a KAN-22 fizer o mapa.
  const carregarContentores = useCallback(() => {
    if (!token) return;
    fetch('/api/v1/exp/contentores?limit=100', {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then(async (res) => {
        if (res.status === 401) return sessaoExpirada();
        if (!res.ok) return setErro('Erro ao carregar os contentores.');
        const pagina = (await res.json()) as { items: Contentor[] };
        setContentores(pagina.items);
        setErro(null);
      })
      .catch(() => setErro('Erro de ligação ao servidor.'));
  }, [token, sessaoExpirada]);

  useEffect(() => {
    if (!token) {
      setUtilizador(null);
      setContentores([]);
      setAlertas([]);
      return;
    }

    fetch('/api/v1/exp/me', { headers: { Authorization: `Bearer ${token}` } })
      .then(async (res) => {
        if (res.status === 401) return sessaoExpirada();
        if (res.ok) setUtilizador((await res.json()) as Utilizador);
      })
      .catch(() => setErro('Erro de ligação ao servidor.'));

    carregarContentores();
  }, [token, sessaoExpirada, carregarContentores]);

  useEventosTempoReal(token, {
    nivelAtualizado: (e) =>
      setContentores((atuais) =>
        atuais.map((c) => (c.id === e.contentor_id ? comNivel(c, e) : c)),
      ),
    alerta: (a) =>
      setAlertas((atuais) => [a, ...atuais.filter((x) => x.id !== a.id)]),
    religado: carregarContentores,
    sessaoExpirada,
  });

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
    setAlertas([]);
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

      {alertas.length > 0 && (
        <section style={{ marginBottom: '1.5rem' }}>
          <h2>Alertas</h2>
          {alertas.map((a) => (
            <p
              key={a.id}
              style={{
                margin: '0 0 0.5rem',
                padding: '0.5rem 0.75rem',
                borderRadius: '6px',
                background: a.estado === 'RESOLVIDO' ? '#eee' : '#fdecea',
                color: a.estado === 'RESOLVIDO' ? '#666' : 'crimson',
              }}
            >
              <strong>{a.estado}</strong> · {a.descricao}
            </p>
          ))}
        </section>
      )}

      <h2>Contentores ({contentores.length})</h2>
      {erro && <p style={{ color: 'crimson' }}>{erro}</p>}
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
          <p><strong>Capacidade:</strong> {c.capacidade_l} L</p>
          <p>
            <strong>Nível:</strong>{' '}
            {c.nivel_atual === null
              ? 'sem leituras'
              : `${c.nivel_atual} % (${c.nivel_estado})`}
          </p>
          <p><strong>Sensor:</strong> {c.sensor_id ?? 'Sem sensor'}</p>
        </div>
      ))}
    </main>
  );
}

export default App;