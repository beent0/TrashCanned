import { type FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import type { Contentor, PerfilUtilizador } from '../types/trashcanned';
import { SeletorLocalizacaoMapa } from './SeletorLocalizacaoMapa';
import { listarTodasPaginas, PaginacaoNaoAutorizada } from '../paginacaoApi';

export interface UtilizadorAdmin {
  id: number;
  nome: string;
  email: string;
  role: PerfilUtilizador;
  ativo: boolean;
  empresa: { id: number; nome: string } | null;
}

interface EmpresaItem {
  id: number;
  nome: string;
}

interface AuditoriaItem {
  id: string;
  utilizador_id: number;
  utilizador_nome: string;
  acao: string;
  entidade: string;
  entidade_id: string;
  data: string;
}

interface ContentorAdminDto {
  id: string;
  zona: string;
  localizacao: [number, number];
  capacidade_l: number;
  limiar_aviso: number;
  limiar_critico: number;
  ultima_recolha: string | null;
  sensor_id: string | null;
  nivel_atual?: number;
  nivel_estado?: 'NORMAL' | 'AVISO' | 'CRITICO';
}

interface ContentorDependenciasDto {
  contentor_id: string;
  sensor_id: string | null;
  rotas_ativas: number[];
  pode_remover: boolean;
}

interface SensorAdminDto {
  id: string;
  tipo: 'VOLUME';
  contentor_id: string | null;
  estado: 'FUNCIONAL' | 'AVARIADO';
  ultima_comunicacao: string | null;
  ultima_calibracao: string | null;
  associado_em: string | null;
  mqtt_password?: string;
}

type AbaAdmin = 'UTILIZADORES' | 'CONTENTORES' | 'SENSORES';

interface Props {
  token: string;
  utilizadorAtualId: number | null;
  contentoresFallback: Contentor[];
  onSessaoExpirada: () => void;
  onContentoresAlterados: () => void;
}

const EMPRESAS_MOCK: EmpresaItem[] = [
  { id: 1, nome: 'EcoAçores Recolha Lda.' },
];

const UTILIZADORES_MOCK: UtilizadorAdmin[] = [
  {
    id: 1,
    nome: 'Administrador TrashCanned',
    email: 'admin@trashcanned.pt',
    role: 'ADMIN',
    ativo: true,
    empresa: null,
  },
  {
    id: 2,
    nome: 'Supervisor Operacional',
    email: 'supervisor@trashcanned.pt',
    role: 'SUPERVISOR',
    ativo: true,
    empresa: null,
  },
  {
    id: 3,
    nome: 'Operador de Recolha',
    email: 'operador@trashcanned.pt',
    role: 'OPERADOR',
    ativo: true,
    empresa: { id: 1, nome: 'EcoAçores Recolha Lda.' },
  },
  {
    id: 4,
    nome: 'Técnico de Manutenção',
    email: 'tecnico@trashcanned.pt',
    role: 'TECNICO',
    ativo: true,
    empresa: null,
  },
];

const SENSORES_MOCK: SensorAdminDto[] = [
  {
    id: 'SNS-SIM-001',
    tipo: 'VOLUME',
    contentor_id: 'CNT-MIR-001',
    estado: 'FUNCIONAL',
    ultima_comunicacao: '2026-12-08T10:15:00Z',
    ultima_calibracao: '2026-11-20T09:00:00Z',
    associado_em: '2026-01-01T00:00:00Z',
  },
  {
    id: 'SNS-SIM-002',
    tipo: 'VOLUME',
    contentor_id: 'CNT-MIR-002',
    estado: 'FUNCIONAL',
    ultima_comunicacao: '2026-12-08T10:14:00Z',
    ultima_calibracao: null,
    associado_em: '2026-01-01T00:00:00Z',
  },
  {
    id: 'SNS-SIM-003',
    tipo: 'VOLUME',
    contentor_id: 'CNT-MIR-003',
    estado: 'FUNCIONAL',
    ultima_comunicacao: '2026-12-08T10:12:00Z',
    ultima_calibracao: null,
    associado_em: '2026-01-01T00:00:00Z',
  },
];

async function extrairMensagemErro(res: Response, fallback: string): Promise<string> {
  try {
    const dados = (await res.json()) as { message?: string | string[] };
    if (Array.isArray(dados.message) && dados.message.length > 0) {
      return dados.message.join(', ');
    }
    if (typeof dados.message === 'string' && dados.message.trim().length > 0) {
      return dados.message;
    }
  } catch {
    // Corpo não-JSON: usa fallback.
  }
  return fallback;
}

function formatarDataHora(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('pt-PT', {
    dateStyle: 'short',
    timeStyle: 'short',
  });
}

function rotuloAcaoAuditoria(acao: string): string {
  switch (acao) {
    case 'CRIAR_UTILIZADOR':
      return 'Conta criada';
    case 'EDITAR_UTILIZADOR':
      return 'Conta editada';
    case 'ATIVAR_UTILIZADOR':
      return 'Conta ativada';
    case 'DESATIVAR_UTILIZADOR':
      return 'Conta desativada';
    default:
      return acao;
  }
}

function formatarNivel(nivel?: number | null): string {
  return typeof nivel === 'number' && Number.isFinite(nivel)
    ? `${nivel.toFixed(1).replace('.', ',')}%`
    : 'Sem leituras';
}

function formatarCoordenadas(loc?: [number, number] | null): string {
  return Array.isArray(loc) && loc.length >= 2
    ? `${Number(loc[0]).toFixed(4)}, ${Number(loc[1]).toFixed(4)}`
    : '—';
}

export function VistaAdmin({
  token,
  utilizadorAtualId,
  contentoresFallback,
  onSessaoExpirada,
  onContentoresAlterados,
}: Props) {
  const isOffline = token === 'modo-offline';

  const [aba, setAba] = useState<AbaAdmin>('UTILIZADORES');
  const [erro, setErro] = useState<string | null>(null);
  const [sucesso, setSucesso] = useState<string | null>(null);

  // =========================================================================
  // ESTADO: UTILIZADORES + EMPRESAS + AUDITORIA (Portátil 03)
  // =========================================================================
  const [utilizadores, setUtilizadores] = useState<UtilizadorAdmin[]>(UTILIZADORES_MOCK);
  const [empresas, setEmpresas] = useState<EmpresaItem[]>(EMPRESAS_MOCK);
  const [auditoria, setAuditoria] = useState<AuditoriaItem[]>([]);
  const [aCarregarUsers, setACarregarUsers] = useState(false);

  const [filtroRole, setFiltroRole] = useState<string>('TODOS');
  const [filtroAtivo, setFiltroAtivo] = useState<string>('TODOS');
  const [pesquisaUser, setPesquisaUser] = useState<string>('');

  // Modal Criar / Editar Utilizador
  const [modalUserAberto, setModalUserAberto] = useState(false);
  const [userEmEdicao, setUserEmEdicao] = useState<UtilizadorAdmin | null>(null);
  const [formUserNome, setFormUserNome] = useState('');
  const [formUserEmail, setFormUserEmail] = useState('');
  const [formUserPassword, setFormUserPassword] = useState('');
  const [formUserRole, setFormUserRole] = useState<PerfilUtilizador>('OPERADOR');
  const [formUserEmpresaId, setFormUserEmpresaId] = useState<string>('');
  const [novaEmpresaNome, setNovaEmpresaNome] = useState('');
  const [aCriarEmpresa, setACriarEmpresa] = useState(false);
  const [aGuardarUser, setAGuardarUser] = useState(false);

  // Modal Confirmação Ativar / Desativar Utilizador
  const [confirmarEstadoUser, setConfirmarEstadoUser] = useState<{
    utilizador: UtilizadorAdmin;
    novoAtivo: boolean;
  } | null>(null);
  const [aAlterarEstadoUser, setAAlterarEstadoUser] = useState(false);

  // =========================================================================
  // ESTADO: CONTENTORES (Portátil 05)
  // =========================================================================
  const [contentores, setContentores] = useState<ContentorAdminDto[]>(() =>
    contentoresFallback.map((c) => ({
      id: c.id,
      zona: c.zona,
      localizacao: [c.latitude, c.longitude],
      capacidade_l: c.capacidade_litros,
      limiar_aviso: c.limiar_aviso,
      limiar_critico: c.limiar_critico,
      ultima_recolha: null,
      sensor_id: c.sensor_id,
      nivel_atual: c.nivel_enchimento ?? undefined,
    })),
  );
  const [aCarregarContentores, setACarregarContentores] = useState(false);
  const [pesquisaContentor, setPesquisaContentor] = useState('');

  // Modal Criar / Editar Contentor
  const [modalContentorAberto, setModalContentorAberto] = useState(false);
  const [contentorEmEdicao, setContentorEmEdicao] = useState<ContentorAdminDto | null>(null);
  const [formCntId, setFormCntId] = useState('');
  const [formCntZona, setFormCntZona] = useState('');
  const [seletorMapaAberto, setSeletorMapaAberto] = useState(false);
  const [formCntLat, setFormCntLat] = useState('37.7400');
  const [formCntLon, setFormCntLon] = useState('-25.6680');
  const [formCntCapacidade, setFormCntCapacidade] = useState('1100');
  const [formCntAviso, setFormCntAviso] = useState('80');
  const [formCntCritico, setFormCntCritico] = useState('95');
  const [aGuardarContentor, setAGuardarContentor] = useState(false);

  // Modal Remover Contentor + Dependências
  const [confirmarRemoverCnt, setConfirmarRemoverCnt] = useState<{
    contentor: ContentorAdminDto;
    dependencias: ContentorDependenciasDto | null;
    aVerificar: boolean;
  } | null>(null);
  const [aRemoverContentor, setARemoverContentor] = useState(false);

  // =========================================================================
  // ESTADO: SENSORES (Portátil 06 + Modal password MQTT única)
  // =========================================================================
  const [sensores, setSensores] = useState<SensorAdminDto[]>(SENSORES_MOCK);
  const [aCarregarSensores, setACarregarSensores] = useState(false);
  const [filtroEstadoSensor, setFiltroEstadoSensor] = useState<string>('TODOS');
  const [pesquisaSensor, setPesquisaSensor] = useState('');

  // Modal Criar / Editar Sensor
  const [modalSensorAberto, setModalSensorAberto] = useState(false);
  const [sensorEmEdicao, setSensorEmEdicao] = useState<SensorAdminDto | null>(null);
  const [formSnsId, setFormSnsId] = useState('');
  const [formSnsContentorId, setFormSnsContentorId] = useState<string>('');
  const [formSnsEstado, setFormSnsEstado] = useState<'FUNCIONAL' | 'AVARIADO'>('FUNCIONAL');
  const [aGuardarSensor, setAGuardarSensor] = useState(false);

  // Modal Credenciais MQTT (exibida uma única vez após criar sensor)
  const [credenciaisCriadas, setCredenciaisCriadas] = useState<{
    sensorId: string;
    mqttPassword: string;
    copiado: boolean;
  } | null>(null);

  // Modal Remover Sensor
  const [confirmarRemoverSns, setConfirmarRemoverSns] = useState<SensorAdminDto | null>(null);
  const [aRemoverSensor, setARemoverSensor] = useState(false);

  // =========================================================================
  // CARREGAMENTO DA API
  // =========================================================================

  const carregarDadosUtilizadores = useCallback(async () => {
    if (isOffline) return;
    setACarregarUsers(true);
    try {
      const [listaUsers, resEmpresas, resAuditoria] = await Promise.all([
        listarTodasPaginas<UtilizadorAdmin>('/api/v1/exp/utilizadores', token, {
          onHttpError: async (res) => {
            throw new Error(await extrairMensagemErro(res, 'Erro ao carregar utilizadores.'));
          },
        }),
        fetch('/api/v1/exp/empresas', {
          headers: { Authorization: `Bearer ${token}` },
        }),
        fetch('/api/v1/exp/auditoria?limit=15', {
          headers: { Authorization: `Bearer ${token}` },
        }),
      ]);

      if (resEmpresas.status === 401 || resAuditoria.status === 401) {
        onSessaoExpirada();
        return;
      }

      setUtilizadores(listaUsers);

      if (resEmpresas.ok) {
        setEmpresas((await resEmpresas.json()) as EmpresaItem[]);
      }
      if (resAuditoria.ok) {
        setAuditoria((await resAuditoria.json()) as AuditoriaItem[]);
      }
      setErro(null);
    } catch (err) {
      if (err instanceof PaginacaoNaoAutorizada) {
        onSessaoExpirada();
        return;
      }
      setErro(
        err instanceof Error && err.message !== 'Failed to fetch'
          ? err.message
          : 'Sem ligação à API ao carregar utilizadores.',
      );
    } finally {
      setACarregarUsers(false);
    }
  }, [isOffline, token, onSessaoExpirada]);

  const carregarDadosContentores = useCallback(async () => {
    if (isOffline) return;
    setACarregarContentores(true);
    try {
      const items = await listarTodasPaginas<ContentorAdminDto>('/api/v1/exp/contentores', token, {
        onHttpError: async (res) => {
          throw new Error(await extrairMensagemErro(res, 'Erro ao carregar contentores.'));
        },
      });
      setContentores(items);
      setErro(null);
    } catch (err) {
      if (err instanceof PaginacaoNaoAutorizada) {
        onSessaoExpirada();
        return;
      }
      setErro(
        err instanceof Error && err.message !== 'Failed to fetch'
          ? err.message
          : 'Sem ligação à API ao carregar contentores.',
      );
    } finally {
      setACarregarContentores(false);
    }
  }, [isOffline, token, onSessaoExpirada]);

  const carregarDadosSensores = useCallback(async () => {
    if (isOffline) return;
    setACarregarSensores(true);
    try {
      const items = await listarTodasPaginas<SensorAdminDto>('/api/v1/exp/sensores', token, {
        onHttpError: async (res) => {
          throw new Error(await extrairMensagemErro(res, 'Erro ao carregar sensores.'));
        },
      });
      setSensores(items);
      setErro(null);
    } catch (err) {
      if (err instanceof PaginacaoNaoAutorizada) {
        onSessaoExpirada();
        return;
      }
      setErro(
        err instanceof Error && err.message !== 'Failed to fetch'
          ? err.message
          : 'Sem ligação à API ao carregar sensores.',
      );
    } finally {
      setACarregarSensores(false);
    }
  }, [isOffline, token, onSessaoExpirada]);

  useEffect(() => {
    void carregarDadosUtilizadores();
    void carregarDadosContentores();
    void carregarDadosSensores();
  }, [carregarDadosUtilizadores, carregarDadosContentores, carregarDadosSensores]);

  // =========================================================================
  // HANDLERS: UTILIZADORES
  // =========================================================================

  function abrirModalCriarUser() {
    setErro(null);
    setSucesso(null);
    setUserEmEdicao(null);
    setFormUserNome('');
    setFormUserEmail('');
    setFormUserPassword('');
    setFormUserRole('OPERADOR');
    setFormUserEmpresaId(empresas[0] ? String(empresas[0].id) : '');
    setNovaEmpresaNome('');
    setModalUserAberto(true);
  }

  function abrirModalEditarUser(u: UtilizadorAdmin) {
    setErro(null);
    setSucesso(null);
    setUserEmEdicao(u);
    setFormUserNome(u.nome);
    setFormUserEmail(u.email);
    setFormUserPassword('');
    setFormUserRole(u.role);
    setFormUserEmpresaId(u.empresa ? String(u.empresa.id) : '');
    setNovaEmpresaNome('');
    setModalUserAberto(true);
  }

  async function handleCriarEmpresaRapida() {
    const nomeLimpo = novaEmpresaNome.trim();
    if (!nomeLimpo) return;

    if (isOffline) {
      const nova: EmpresaItem = {
        id: Math.max(0, ...empresas.map((e) => e.id)) + 1,
        nome: nomeLimpo,
      };
      setEmpresas((prev) => [...prev, nova]);
      setFormUserEmpresaId(String(nova.id));
      setNovaEmpresaNome('');
      return;
    }

    setACriarEmpresa(true);
    try {
      const res = await fetch('/api/v1/exp/empresas', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ nome: nomeLimpo }),
      });
      if (res.status === 401) {
        onSessaoExpirada();
        return;
      }
      if (!res.ok) {
        setErro(await extrairMensagemErro(res, 'Erro ao criar empresa.'));
        return;
      }
      const criada = (await res.json()) as EmpresaItem;
      setEmpresas((prev) => [...prev, criada].sort((a, b) => a.nome.localeCompare(b.nome)));
      setFormUserEmpresaId(String(criada.id));
      setNovaEmpresaNome('');
    } catch {
      setErro('Sem ligação à API ao criar empresa.');
    } finally {
      setACriarEmpresa(false);
    }
  }

  async function handleGuardarUtilizador(e: FormEvent) {
    e.preventDefault();
    setErro(null);
    setSucesso(null);

    const empresaSelecionada =
      formUserRole === 'OPERADOR' && formUserEmpresaId !== ''
        ? Number(formUserEmpresaId)
        : null;

    if (isOffline) {
      const empObj =
        empresaSelecionada !== null
          ? empresas.find((emp) => emp.id === empresaSelecionada) ?? null
          : null;

      if (userEmEdicao) {
        setUtilizadores((prev) =>
          prev.map((u) =>
            u.id === userEmEdicao.id
              ? {
                  ...u,
                  nome: formUserNome.trim(),
                  email: formUserEmail.trim().toLowerCase(),
                  role: formUserRole,
                  empresa: empObj,
                }
              : u,
          ),
        );
        setAuditoria((prev) => [
          {
            id: String(Date.now()),
            utilizador_id: 1,
            utilizador_nome: 'Administrador (Simulação)',
            acao: 'EDITAR_UTILIZADOR',
            entidade: 'UTILIZADOR',
            entidade_id: String(userEmEdicao.id),
            data: new Date().toISOString(),
          },
          ...prev,
        ]);
        setSucesso('Utilizador atualizado com sucesso.');
      } else {
        const novoId = Math.max(0, ...utilizadores.map((u) => u.id)) + 1;
        setUtilizadores((prev) => [
          ...prev,
          {
            id: novoId,
            nome: formUserNome.trim(),
            email: formUserEmail.trim().toLowerCase(),
            role: formUserRole,
            ativo: true,
            empresa: empObj,
          },
        ]);
        setAuditoria((prev) => [
          {
            id: String(Date.now()),
            utilizador_id: 1,
            utilizador_nome: 'Administrador (Simulação)',
            acao: 'CRIAR_UTILIZADOR',
            entidade: 'UTILIZADOR',
            entidade_id: String(novoId),
            data: new Date().toISOString(),
          },
          ...prev,
        ]);
        setSucesso('Utilizador criado com sucesso.');
      }
      setModalUserAberto(false);
      return;
    }

    setAGuardarUser(true);
    try {
      const payload: Record<string, unknown> = {
        nome: formUserNome.trim(),
        email: formUserEmail.trim(),
        role: formUserRole,
        empresa_id: empresaSelecionada,
      };
      if (formUserPassword.trim().length > 0) {
        payload.password = formUserPassword;
      }

      const url = userEmEdicao
        ? `/api/v1/exp/utilizadores/${userEmEdicao.id}`
        : '/api/v1/exp/utilizadores';
      const method = userEmEdicao ? 'PATCH' : 'POST';

      const res = await fetch(url, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      });

      if (res.status === 401) {
        onSessaoExpirada();
        return;
      }
      if (!res.ok) {
        setErro(
          await extrairMensagemErro(
            res,
            userEmEdicao ? 'Erro ao atualizar utilizador.' : 'Erro ao criar utilizador.',
          ),
        );
        return;
      }

      setModalUserAberto(false);
      setSucesso(
        userEmEdicao
          ? 'Utilizador atualizado e registado na auditoria.'
          : 'Utilizador criado e registado na auditoria.',
      );
      await carregarDadosUtilizadores();
    } catch {
      setErro('Sem ligação à API ao guardar utilizador.');
    } finally {
      setAGuardarUser(false);
    }
  }

  async function handleConfirmarToggleEstadoUser() {
    if (!confirmarEstadoUser) return;
    const { utilizador: alvo, novoAtivo } = confirmarEstadoUser;
    setErro(null);
    setSucesso(null);

    if (isOffline) {
      setUtilizadores((prev) =>
        prev.map((u) => (u.id === alvo.id ? { ...u, ativo: novoAtivo } : u)),
      );
      setAuditoria((prev) => [
        {
          id: String(Date.now()),
          utilizador_id: 1,
          utilizador_nome: 'Administrador (Simulação)',
          acao: novoAtivo ? 'ATIVAR_UTILIZADOR' : 'DESATIVAR_UTILIZADOR',
          entidade: 'UTILIZADOR',
          entidade_id: String(alvo.id),
          data: new Date().toISOString(),
        },
        ...prev,
      ]);
      setConfirmarEstadoUser(null);
      setSucesso(
        novoAtivo
          ? `Conta de ${alvo.nome} reativada.`
          : `Conta de ${alvo.nome} desativada (dados preservados).`,
      );
      return;
    }

    setAAlterarEstadoUser(true);
    try {
      const res = await fetch(`/api/v1/exp/utilizadores/${alvo.id}`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ ativo: novoAtivo }),
      });

      if (res.status === 401) {
        onSessaoExpirada();
        return;
      }
      if (!res.ok) {
        setErro(
          await extrairMensagemErro(res, 'Erro ao alterar estado da conta do utilizador.'),
        );
        setConfirmarEstadoUser(null);
        return;
      }

      setConfirmarEstadoUser(null);
      setSucesso(
        novoAtivo
          ? `Conta de ${alvo.nome} reativada e registada na auditoria.`
          : `Conta de ${alvo.nome} desativada e registada na auditoria.`,
      );
      await carregarDadosUtilizadores();
    } catch {
      setErro('Sem ligação à API ao alterar estado do utilizador.');
      setConfirmarEstadoUser(null);
    } finally {
      setAAlterarEstadoUser(false);
    }
  }

  // =========================================================================
  // HANDLERS: CONTENTORES
  // =========================================================================

  function abrirModalCriarContentor() {
    setErro(null);
    setSucesso(null);
    setContentorEmEdicao(null);
    setFormCntId('');
    setFormCntZona('');
    setFormCntLat('37.7400');
    setFormCntLon('-25.6680');
    setFormCntCapacidade('1100');
    setFormCntAviso('80');
    setFormCntCritico('95');
    setModalContentorAberto(true);
  }

  function abrirModalEditarContentor(c: ContentorAdminDto) {
    setErro(null);
    setSucesso(null);
    setContentorEmEdicao(c);
    setFormCntId(c.id);
    setFormCntZona(c.zona);
    setFormCntLat(String(c.localizacao[0]));
    setFormCntLon(String(c.localizacao[1]));
    setFormCntCapacidade(String(c.capacidade_l));
    setFormCntAviso(String(c.limiar_aviso));
    setFormCntCritico(String(c.limiar_critico));
    setModalContentorAberto(true);
  }

  async function handleGuardarContentor(e: FormEvent) {
    e.preventDefault();
    setErro(null);
    setSucesso(null);

    const latitude = Number(formCntLat);
    const longitude = Number(formCntLon);
    const capacidadeL = Number(formCntCapacidade);
    const limiarAviso = Number(formCntAviso);
    const limiarCritico = Number(formCntCritico);

    if (isOffline) {
      if (contentorEmEdicao) {
        setContentores((prev) =>
          prev.map((c) =>
            c.id === contentorEmEdicao.id
              ? {
                  ...c,
                  zona: formCntZona.trim(),
                  localizacao: [latitude, longitude],
                  capacidade_l: capacidadeL,
                  limiar_aviso: limiarAviso,
                  limiar_critico: limiarCritico,
                }
              : c,
          ),
        );
        setSucesso(`Contentor ${contentorEmEdicao.id} atualizado.`);
      } else {
        const novoId = formCntId.trim();
        setContentores((prev) => [
          ...prev,
          {
            id: novoId,
            zona: formCntZona.trim(),
            localizacao: [latitude, longitude],
            capacidade_l: capacidadeL,
            limiar_aviso: limiarAviso,
            limiar_critico: limiarCritico,
            ultima_recolha: null,
            sensor_id: null,
            nivel_atual: 0,
          },
        ]);
        setSucesso(`Contentor ${novoId} criado.`);
      }
      setModalContentorAberto(false);
      return;
    }

    setAGuardarContentor(true);
    try {
      const payload = contentorEmEdicao
        ? {
            zona: formCntZona.trim(),
            localizacao: [latitude, longitude],
            capacidade_l: capacidadeL,
            limiar_aviso: limiarAviso,
            limiar_critico: limiarCritico,
          }
        : {
            id: formCntId.trim(),
            zona: formCntZona.trim(),
            localizacao: [latitude, longitude],
            capacidade_l: capacidadeL,
            limiar_aviso: limiarAviso,
            limiar_critico: limiarCritico,
          };

      const url = contentorEmEdicao
        ? `/api/v1/exp/contentores/${encodeURIComponent(contentorEmEdicao.id)}`
        : '/api/v1/exp/contentores';
      const method = contentorEmEdicao ? 'PATCH' : 'POST';

      const res = await fetch(url, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      });

      if (res.status === 401) {
        onSessaoExpirada();
        return;
      }
      if (!res.ok) {
        setErro(
          await extrairMensagemErro(
            res,
            contentorEmEdicao ? 'Erro ao atualizar contentor.' : 'Erro ao criar contentor.',
          ),
        );
        return;
      }

      setModalContentorAberto(false);
      setSucesso(
        contentorEmEdicao
          ? `Contentor ${contentorEmEdicao.id} atualizado.`
          : `Contentor ${formCntId.trim()} criado.`,
      );
      await carregarDadosContentores();
      onContentoresAlterados();
    } catch {
      setErro('Sem ligação à API ao guardar contentor.');
    } finally {
      setAGuardarContentor(false);
    }
  }

  async function iniciarRemocaoContentor(c: ContentorAdminDto) {
    setErro(null);
    setSucesso(null);

    if (isOffline) {
      setConfirmarRemoverCnt({
        contentor: c,
        dependencias: {
          contentor_id: c.id,
          sensor_id: c.sensor_id,
          rotas_ativas: [],
          pode_remover: c.sensor_id === null,
        },
        aVerificar: false,
      });
      return;
    }

    setConfirmarRemoverCnt({
      contentor: c,
      dependencias: null,
      aVerificar: true,
    });

    try {
      const res = await fetch(
        `/api/v1/exp/contentores/${encodeURIComponent(c.id)}/dependencias`,
        {
          headers: { Authorization: `Bearer ${token}` },
        },
      );
      if (res.status === 401) {
        onSessaoExpirada();
        return;
      }
      if (!res.ok) {
        setConfirmarRemoverCnt(null);
        setErro(
          await extrairMensagemErro(res, 'Erro ao verificar dependências do contentor.'),
        );
        return;
      }
      const deps = (await res.json()) as ContentorDependenciasDto;
      setConfirmarRemoverCnt({
        contentor: c,
        dependencias: deps,
        aVerificar: false,
      });
    } catch {
      setConfirmarRemoverCnt(null);
      setErro('Sem ligação à API ao verificar dependências.');
    }
  }

  async function handleConfirmarRemoverContentor() {
    if (!confirmarRemoverCnt) return;
    const alvo = confirmarRemoverCnt.contentor;
    setErro(null);
    setSucesso(null);

    if (isOffline) {
      setContentores((prev) => prev.filter((c) => c.id !== alvo.id));
      setConfirmarRemoverCnt(null);
      setSucesso(`Contentor ${alvo.id} removido.`);
      return;
    }

    setARemoverContentor(true);
    try {
      const res = await fetch(
        `/api/v1/exp/contentores/${encodeURIComponent(alvo.id)}`,
        {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${token}` },
        },
      );
      if (res.status === 401) {
        onSessaoExpirada();
        return;
      }
      if (!res.ok) {
        setErro(await extrairMensagemErro(res, 'Não foi possível remover o contentor.'));
        setConfirmarRemoverCnt(null);
        return;
      }
      setConfirmarRemoverCnt(null);
      setSucesso(`Contentor ${alvo.id} removido.`);
      await carregarDadosContentores();
      onContentoresAlterados();
    } catch {
      setErro('Sem ligação à API ao remover contentor.');
      setConfirmarRemoverCnt(null);
    } finally {
      setARemoverContentor(false);
    }
  }

  // =========================================================================
  // HANDLERS: SENSORES
  // =========================================================================

  function abrirModalCriarSensor() {
    setErro(null);
    setSucesso(null);
    setSensorEmEdicao(null);
    setFormSnsId('');
    setFormSnsContentorId('');
    setFormSnsEstado('FUNCIONAL');
    setModalSensorAberto(true);
  }

  function abrirModalEditarSensor(s: SensorAdminDto) {
    setErro(null);
    setSucesso(null);
    setSensorEmEdicao(s);
    setFormSnsId(s.id);
    setFormSnsContentorId(s.contentor_id ?? '');
    setFormSnsEstado(s.estado);
    setModalSensorAberto(true);
  }

  async function handleGuardarSensor(e: FormEvent) {
    e.preventDefault();
    setErro(null);
    setSucesso(null);

    const contentorAlvo = formSnsContentorId === '' ? null : formSnsContentorId;

    if (isOffline) {
      if (sensorEmEdicao) {
        setSensores((prev) =>
          prev.map((s) =>
            s.id === sensorEmEdicao.id
              ? {
                  ...s,
                  contentor_id: contentorAlvo,
                  estado: formSnsEstado,
                  associado_em: contentorAlvo ? new Date().toISOString() : null,
                }
              : s,
          ),
        );
        setContentores((prev) =>
          prev.map((c) => {
            if (c.sensor_id === sensorEmEdicao.id && c.id !== contentorAlvo) {
              return { ...c, sensor_id: null };
            }
            if (c.id === contentorAlvo) {
              return { ...c, sensor_id: sensorEmEdicao.id };
            }
            return c;
          }),
        );
        setModalSensorAberto(false);
        setSucesso(`Sensor ${sensorEmEdicao.id} atualizado.`);
      } else {
        const novoId = formSnsId.trim();
        setSensores((prev) => [
          ...prev,
          {
            id: novoId,
            tipo: 'VOLUME',
            contentor_id: contentorAlvo,
            estado: 'FUNCIONAL',
            ultima_comunicacao: null,
            ultima_calibracao: null,
            associado_em: contentorAlvo ? new Date().toISOString() : null,
          },
        ]);
        if (contentorAlvo) {
          setContentores((prev) =>
            prev.map((c) => (c.id === contentorAlvo ? { ...c, sensor_id: novoId } : c)),
          );
        }
        setModalSensorAberto(false);
        setCredenciaisCriadas({
          sensorId: novoId,
          mqttPassword: `sim-${Math.random().toString(36).slice(2, 14)}`,
          copiado: false,
        });
      }
      return;
    }

    setAGuardarSensor(true);
    try {
      const payload = sensorEmEdicao
        ? {
            contentor_id: contentorAlvo,
            estado: formSnsEstado,
          }
        : {
            id: formSnsId.trim(),
            contentor_id: contentorAlvo,
          };

      const url = sensorEmEdicao
        ? `/api/v1/exp/sensores/${encodeURIComponent(sensorEmEdicao.id)}`
        : '/api/v1/exp/sensores';
      const method = sensorEmEdicao ? 'PATCH' : 'POST';

      const res = await fetch(url, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      });

      if (res.status === 401) {
        onSessaoExpirada();
        return;
      }
      if (!res.ok) {
        setErro(
          await extrairMensagemErro(
            res,
            sensorEmEdicao ? 'Erro ao atualizar sensor.' : 'Erro ao registar sensor.',
          ),
        );
        return;
      }

      const dados = (await res.json()) as SensorAdminDto;
      setModalSensorAberto(false);

      if (!sensorEmEdicao && dados.mqtt_password) {
        setCredenciaisCriadas({
          sensorId: dados.id,
          mqttPassword: dados.mqtt_password,
          copiado: false,
        });
      } else {
        setSucesso(`Sensor ${dados.id} atualizado.`);
      }

      await Promise.all([carregarDadosSensores(), carregarDadosContentores()]);
      onContentoresAlterados();
    } catch {
      setErro('Sem ligação à API ao guardar sensor.');
    } finally {
      setAGuardarSensor(false);
    }
  }

  async function handleConfirmarRemoverSensor() {
    if (!confirmarRemoverSns) return;
    const alvo = confirmarRemoverSns;
    setErro(null);
    setSucesso(null);

    if (isOffline) {
      setSensores((prev) => prev.filter((s) => s.id !== alvo.id));
      setContentores((prev) =>
        prev.map((c) => (c.sensor_id === alvo.id ? { ...c, sensor_id: null } : c)),
      );
      setConfirmarRemoverSns(null);
      setSucesso(`Sensor ${alvo.id} removido.`);
      return;
    }

    setARemoverSensor(true);
    try {
      const res = await fetch(
        `/api/v1/exp/sensores/${encodeURIComponent(alvo.id)}`,
        {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${token}` },
        },
      );
      if (res.status === 401) {
        onSessaoExpirada();
        return;
      }
      if (!res.ok) {
        setErro(await extrairMensagemErro(res, 'Erro ao remover sensor.'));
        setConfirmarRemoverSns(null);
        return;
      }
      setConfirmarRemoverSns(null);
      setSucesso(`Sensor ${alvo.id} removido e credenciais MQTT revogadas.`);
      await Promise.all([carregarDadosSensores(), carregarDadosContentores()]);
      onContentoresAlterados();
    } catch {
      setErro('Sem ligação à API ao remover sensor.');
      setConfirmarRemoverSns(null);
    } finally {
      setARemoverSensor(false);
    }
  }

  async function copiarPasswordMqtt() {
    if (!credenciaisCriadas) return;
    try {
      await navigator.clipboard.writeText(credenciaisCriadas.mqttPassword);
      setCredenciaisCriadas({ ...credenciaisCriadas, copiado: true });
    } catch {
      // Fallback silencioso se clipboard não estiver disponível.
    }
  }

  // =========================================================================
  // LISTAS FILTRADAS
  // =========================================================================

  const utilizadoresFiltrados = useMemo(() => {
    const termo = pesquisaUser.trim().toLowerCase();
    return utilizadores.filter((u) => {
      if (filtroRole !== 'TODOS' && u.role !== filtroRole) return false;
      if (filtroAtivo === 'ATIVOS' && !u.ativo) return false;
      if (filtroAtivo === 'INATIVOS' && u.ativo) return false;
      if (
        termo &&
        !u.nome.toLowerCase().includes(termo) &&
        !u.email.toLowerCase().includes(termo)
      ) {
        return false;
      }
      return true;
    });
  }, [utilizadores, filtroRole, filtroAtivo, pesquisaUser]);

  const contentoresFiltrados = useMemo(() => {
    const termo = pesquisaContentor.trim().toLowerCase();
    if (!termo) return contentores;
    return contentores.filter(
      (c) =>
        c.id.toLowerCase().includes(termo) || c.zona.toLowerCase().includes(termo),
    );
  }, [contentores, pesquisaContentor]);

  const sensoresFiltrados = useMemo(() => {
    const termo = pesquisaSensor.trim().toLowerCase();
    return sensores.filter((s) => {
      if (filtroEstadoSensor !== 'TODOS' && s.estado !== filtroEstadoSensor) {
        return false;
      }
      if (
        termo &&
        !s.id.toLowerCase().includes(termo) &&
        !(s.contentor_id ?? '').toLowerCase().includes(termo)
      ) {
        return false;
      }
      return true;
    });
  }, [sensores, filtroEstadoSensor, pesquisaSensor]);

  const contentoresDisponiveisParaSensor = useMemo(() => {
    return contentores.filter(
      (c) =>
        c.sensor_id === null ||
        (sensorEmEdicao !== null && c.id === sensorEmEdicao.contentor_id),
    );
  }, [contentores, sensorEmEdicao]);

  // =========================================================================
  // RENDER
  // =========================================================================

  return (
    <div
      style={{
        maxWidth: '1100px',
        margin: '0 auto',
        display: 'flex',
        flexDirection: 'column',
        gap: '16px',
      }}
    >
      {/* Navegação entre os 3 ecrãs de Administração (Portátil 03, 05, 06) */}
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: '12px',
        }}
      >
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
          <button
            type="button"
            className={aba === 'UTILIZADORES' ? 'tc-btn-primary' : 'tc-btn-secondary'}
            style={{ padding: '10px 18px', fontSize: '13px' }}
            onClick={() => {
              setAba('UTILIZADORES');
              setErro(null);
              setSucesso(null);
            }}
          >
            Utilizadores ({utilizadores.length})
          </button>
          <button
            type="button"
            className={aba === 'CONTENTORES' ? 'tc-btn-primary' : 'tc-btn-secondary'}
            style={{ padding: '10px 18px', fontSize: '13px' }}
            onClick={() => {
              setAba('CONTENTORES');
              setErro(null);
              setSucesso(null);
            }}
          >
            Contentores ({contentores.length})
          </button>
          <button
            type="button"
            className={aba === 'SENSORES' ? 'tc-btn-primary' : 'tc-btn-secondary'}
            style={{ padding: '10px 18px', fontSize: '13px' }}
            onClick={() => {
              setAba('SENSORES');
              setErro(null);
              setSucesso(null);
            }}
          >
            Sensores ({sensores.length})
          </button>
        </div>

        <span style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
          {isOffline ? 'Modo de simulação local' : 'Ligado à API de administração'}
        </span>
      </div>

      {/* Banners de feedback */}
      {erro && (
        <div
          role="alert"
          className="tc-card"
          style={{
            borderColor: 'rgba(248, 113, 113, 0.45)',
            backgroundColor: 'rgba(127, 29, 29, 0.45)',
            color: '#fecaca',
            fontSize: '14px',
          }}
        >
          <strong>Erro:</strong> {erro}
        </div>
      )}

      {sucesso && (
        <div
          role="status"
          className="tc-card"
          style={{
            borderColor: 'rgba(184, 225, 122, 0.45)',
            backgroundColor: 'rgba(41, 59, 39, 0.9)',
            color: 'var(--accent-lime)',
            fontSize: '14px',
          }}
        >
          {sucesso}
        </div>
      )}

      {/* =====================================================================
          ECRÃ 03: GESTÃO DE UTILIZADORES (desativar, sem apagar + auditoria)
         ===================================================================== */}
      {aba === 'UTILIZADORES' && (
        <>
          <div
            className="tc-card"
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              gap: '12px',
              justifyContent: 'space-between',
              alignItems: 'center',
            }}
          >
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', flex: 1 }}>
              <input
                className="tc-input"
                type="search"
                placeholder="Pesquisar por nome ou e-mail..."
                value={pesquisaUser}
                onChange={(e) => setPesquisaUser(e.target.value)}
                style={{ maxWidth: '280px', padding: '9px 12px' }}
              />
              <select
                value={filtroRole}
                onChange={(e) => setFiltroRole(e.target.value)}
                className="tc-input"
                style={{ width: 'auto', padding: '9px 12px' }}
              >
                <option value="TODOS" style={{ background: 'var(--bg-dark)' }}>
                  Perfil: Todos
                </option>
                <option value="ADMIN" style={{ background: 'var(--bg-dark)' }}>
                  ADMIN
                </option>
                <option value="SUPERVISOR" style={{ background: 'var(--bg-dark)' }}>
                  SUPERVISOR
                </option>
                <option value="OPERADOR" style={{ background: 'var(--bg-dark)' }}>
                  OPERADOR
                </option>
                <option value="TECNICO" style={{ background: 'var(--bg-dark)' }}>
                  TECNICO
                </option>
              </select>
              <select
                value={filtroAtivo}
                onChange={(e) => setFiltroAtivo(e.target.value)}
                className="tc-input"
                style={{ width: 'auto', padding: '9px 12px' }}
              >
                <option value="TODOS" style={{ background: 'var(--bg-dark)' }}>
                  Estado: Todos
                </option>
                <option value="ATIVOS" style={{ background: 'var(--bg-dark)' }}>
                  Ativos
                </option>
                <option value="INATIVOS" style={{ background: 'var(--bg-dark)' }}>
                  Inativos
                </option>
              </select>
            </div>

            <button
              type="button"
              className="tc-btn-primary"
              onClick={abrirModalCriarUser}
              style={{ whiteSpace: 'nowrap' }}
            >
              + Novo utilizador
            </button>
          </div>

          <div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
            As contas de utilizador nunca são apagadas para preservar o histórico operacional e de auditoria — utilize <strong>Desativar</strong> para revogar o acesso.
          </div>

          {aCarregarUsers ? (
            <div className="tc-card">
              <p style={{ margin: 0, color: 'var(--text-secondary)' }}>
                A carregar utilizadores...
              </p>
            </div>
          ) : utilizadoresFiltrados.length === 0 ? (
            <div className="tc-card">
              <p style={{ margin: 0, color: 'var(--text-secondary)' }}>
                Nenhum utilizador encontrado com os filtros atuais.
              </p>
            </div>
          ) : (
            utilizadoresFiltrados.map((u) => {
              const eProprio = utilizadorAtualId !== null && u.id === utilizadorAtualId;
              return (
                <div
                  key={u.id}
                  className="tc-card"
                  style={{
                    display: 'flex',
                    flexWrap: 'wrap',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: '12px',
                    opacity: u.ativo ? 1 : 0.72,
                  }}
                >
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                      <strong style={{ fontSize: '15px' }}>{u.nome}</strong>
                      <span
                        style={{
                          fontSize: '11px',
                          fontWeight: 700,
                          padding: '2px 8px',
                          borderRadius: '6px',
                          background: 'var(--bg-dark)',
                          color: 'var(--accent-lime)',
                        }}
                      >
                        {u.role}
                      </span>
                      <span
                        style={{
                          fontSize: '11px',
                          fontWeight: 700,
                          padding: '2px 8px',
                          borderRadius: '6px',
                          background: u.ativo
                            ? 'rgba(156, 211, 94, 0.18)'
                            : 'rgba(239, 68, 68, 0.2)',
                          color: u.ativo ? 'var(--status-normal)' : '#fca5a5',
                        }}
                      >
                        {u.ativo ? 'Ativo' : 'Inativo'}
                      </span>
                    </div>

                    <div style={{ fontSize: '13px', color: 'var(--text-secondary)' }}>
                      {u.email}
                      {u.role === 'OPERADOR' && (
                        <> · Empresa: {u.empresa ? u.empresa.nome : 'Sem empresa associada'}</>
                      )}
                    </div>
                  </div>

                  <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                    <button
                      type="button"
                      className="tc-btn-dark"
                      onClick={() => abrirModalEditarUser(u)}
                    >
                      Editar
                    </button>
                    <button
                      type="button"
                      className="tc-btn-dark"
                      disabled={eProprio}
                      title={
                        eProprio
                          ? 'Não é possível desativar a própria conta de administrador'
                          : undefined
                      }
                      style={{
                        color: u.ativo ? '#fca5a5' : 'var(--accent-lime)',
                        opacity: eProprio ? 0.45 : 1,
                        cursor: eProprio ? 'not-allowed' : 'pointer',
                      }}
                      onClick={() =>
                        setConfirmarEstadoUser({
                          utilizador: u,
                          novoAtivo: !u.ativo,
                        })
                      }
                    >
                      {u.ativo ? 'Desativar' : 'Ativar'}
                    </button>
                  </div>
                </div>
              );
            })
          )}

          {/* Painel de Auditoria de Utilizadores */}
          <div className="tc-card" style={{ marginTop: '8px' }}>
            <strong style={{ display: 'block', fontSize: '14px', marginBottom: '10px', color: 'var(--accent-lime)' }}>
              Registo de auditoria (últimas ações)
            </strong>
            {auditoria.length === 0 ? (
              <div style={{ fontSize: '13px', color: 'var(--text-secondary)' }}>
                Sem registos de auditoria recentes.
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                {auditoria.map((item) => (
                  <div
                    key={item.id}
                    style={{
                      fontSize: '12px',
                      color: 'var(--text-secondary)',
                      display: 'flex',
                      justifyContent: 'space-between',
                      flexWrap: 'wrap',
                      gap: '8px',
                      borderBottom: '1px solid var(--border-subtle)',
                      paddingBottom: '4px',
                    }}
                  >
                    <span>
                      <strong style={{ color: '#fff' }}>{rotuloAcaoAuditoria(item.acao)}</strong> ·{' '}
                      {item.entidade} #{item.entidade_id} · por {item.utilizador_nome}
                    </span>
                    <span style={{ fontVariantNumeric: 'tabular-nums' }}>
                      {formatarDataHora(item.data)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </>
      )}

      {/* =====================================================================
          ECRÃ 05: GESTÃO DE CONTENTORES
         ===================================================================== */}
      {aba === 'CONTENTORES' && (
        <>
          <div
            className="tc-card"
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              gap: '12px',
              justifyContent: 'space-between',
              alignItems: 'center',
            }}
          >
            <input
              className="tc-input"
              type="search"
              placeholder="Pesquisar por ID ou zona..."
              value={pesquisaContentor}
              onChange={(e) => setPesquisaContentor(e.target.value)}
              style={{ maxWidth: '340px', padding: '9px 12px' }}
            />

            <button
              type="button"
              className="tc-btn-primary"
              onClick={abrirModalCriarContentor}
              style={{ whiteSpace: 'nowrap' }}
            >
              + Novo contentor
            </button>
          </div>

          {aCarregarContentores ? (
            <div className="tc-card">
              <p style={{ margin: 0, color: 'var(--text-secondary)' }}>
                A carregar contentores...
              </p>
            </div>
          ) : contentoresFiltrados.length === 0 ? (
            <div className="tc-card">
              <p style={{ margin: 0, color: 'var(--text-secondary)' }}>
                Nenhum contentor encontrado.
              </p>
            </div>
          ) : (
            contentoresFiltrados.map((c) => (
              <div
                key={c.id}
                className="tc-card"
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: '12px',
                }}
              >
                <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                    <strong style={{ fontSize: '15px', color: 'var(--accent-lime)' }}>
                      {c.id}
                    </strong>
                    <span style={{ fontSize: '14px', fontWeight: 600 }}>{c.zona}</span>
                  </div>

                  <div
                    style={{
                      fontSize: '13px',
                      color: 'var(--text-secondary)',
                      fontVariantNumeric: 'tabular-nums',
                    }}
                  >
                    Coordenadas: {formatarCoordenadas(c.localizacao)} ·
                    Capacidade: {c.capacidade_l} L · Limiares: {c.limiar_aviso}% / {c.limiar_critico}%
                  </div>

                  <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
                    Sensor: {c.sensor_id ?? 'Sem sensor associado'}
                    {c.nivel_atual !== undefined && (
                      <> · Nível atual: {formatarNivel(c.nivel_atual)}%</>
                    )}
                  </div>
                </div>

                <div style={{ display: 'flex', gap: '8px' }}>
                  <button
                    type="button"
                    className="tc-btn-dark"
                    onClick={() => abrirModalEditarContentor(c)}
                  >
                    Editar
                  </button>
                  <button
                    type="button"
                    className="tc-btn-dark"
                    style={{ color: '#fca5a5' }}
                    onClick={() => void iniciarRemocaoContentor(c)}
                  >
                    Remover
                  </button>
                </div>
              </div>
            ))
          )}
        </>
      )}

      {/* =====================================================================
          ECRÃ 06: GESTÃO DE SENSORES (provisionamento + credenciais MQTT)
         ===================================================================== */}
      {aba === 'SENSORES' && (
        <>
          <div
            className="tc-card"
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              gap: '12px',
              justifyContent: 'space-between',
              alignItems: 'center',
            }}
          >
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', flex: 1 }}>
              <input
                className="tc-input"
                type="search"
                placeholder="Pesquisar por ID do sensor ou contentor..."
                value={pesquisaSensor}
                onChange={(e) => setPesquisaSensor(e.target.value)}
                style={{ maxWidth: '300px', padding: '9px 12px' }}
              />
              <select
                value={filtroEstadoSensor}
                onChange={(e) => setFiltroEstadoSensor(e.target.value)}
                className="tc-input"
                style={{ width: 'auto', padding: '9px 12px' }}
              >
                <option value="TODOS" style={{ background: 'var(--bg-dark)' }}>
                  Estado: Todos
                </option>
                <option value="FUNCIONAL" style={{ background: 'var(--bg-dark)' }}>
                  FUNCIONAL
                </option>
                <option value="AVARIADO" style={{ background: 'var(--bg-dark)' }}>
                  AVARIADO
                </option>
              </select>
            </div>

            <button
              type="button"
              className="tc-btn-primary"
              onClick={abrirModalCriarSensor}
              style={{ whiteSpace: 'nowrap' }}
            >
              + Novo sensor
            </button>
          </div>

          {aCarregarSensores ? (
            <div className="tc-card">
              <p style={{ margin: 0, color: 'var(--text-secondary)' }}>
                A carregar sensores...
              </p>
            </div>
          ) : sensoresFiltrados.length === 0 ? (
            <div className="tc-card">
              <p style={{ margin: 0, color: 'var(--text-secondary)' }}>
                Nenhum sensor encontrado.
              </p>
            </div>
          ) : (
            sensoresFiltrados.map((s) => (
              <div
                key={s.id}
                className="tc-card"
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: '12px',
                }}
              >
                <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                    <strong style={{ fontSize: '15px', color: 'var(--accent-lime)' }}>
                      {s.id}
                    </strong>
                    <span
                      style={{
                        fontSize: '11px',
                        fontWeight: 700,
                        padding: '2px 8px',
                        borderRadius: '6px',
                        background:
                          s.estado === 'FUNCIONAL'
                            ? 'rgba(156, 211, 94, 0.18)'
                            : 'rgba(239, 68, 68, 0.2)',
                        color:
                          s.estado === 'FUNCIONAL'
                            ? 'var(--status-normal)'
                            : '#fca5a5',
                      }}
                    >
                      {s.estado}
                    </span>
                    <span style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
                      Tipo: {s.tipo}
                    </span>
                  </div>

                  <div style={{ fontSize: '13px', color: 'var(--text-secondary)' }}>
                    Contentor associado:{' '}
                    <strong style={{ color: '#fff' }}>
                      {s.contentor_id ?? 'Não associado'}
                    </strong>
                    {s.associado_em && <> · Desde {formatarDataHora(s.associado_em)}</>}
                  </div>

                  <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
                    Última comunicação: {formatarDataHora(s.ultima_comunicacao)} · Última
                    calibração: {formatarDataHora(s.ultima_calibracao)}
                  </div>
                </div>

                <div style={{ display: 'flex', gap: '8px' }}>
                  <button
                    type="button"
                    className="tc-btn-dark"
                    onClick={() => abrirModalEditarSensor(s)}
                  >
                    Associar / Editar
                  </button>
                  <button
                    type="button"
                    className="tc-btn-dark"
                    style={{ color: '#fca5a5' }}
                    onClick={() => setConfirmarRemoverSns(s)}
                  >
                    Remover
                  </button>
                </div>
              </div>
            ))
          )}
        </>
      )}

      {/* =====================================================================
          MODAL: CRIAR / EDITAR UTILIZADOR
         ===================================================================== */}
      {modalUserAberto && (
        <div
          onClick={() => setModalUserAberto(false)}
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0,0,0,0.6)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '16px',
            zIndex: 2500,
          }}
        >
          <div
            className="tc-card"
            onClick={(e) => e.stopPropagation()}
            style={{
              width: '100%',
              maxWidth: '520px',
              background: 'var(--bg-main)',
              padding: '24px',
            }}
          >
            <h3 style={{ marginTop: 0, color: 'var(--accent-lime)' }}>
              {userEmEdicao ? `Editar utilizador · ${userEmEdicao.nome}` : 'Novo utilizador'}
            </h3>

            <form
              onSubmit={(e) => void handleGuardarUtilizador(e)}
              style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}
            >
              <div>
                <label style={{ display: 'block', fontSize: '13px', marginBottom: '6px' }}>
                  Nome completo
                </label>
                <input
                  className="tc-input"
                  type="text"
                  value={formUserNome}
                  onChange={(e) => setFormUserNome(e.target.value)}
                  required
                />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '13px', marginBottom: '6px' }}>
                  E-mail profissional
                </label>
                <input
                  className="tc-input"
                  type="email"
                  value={formUserEmail}
                  onChange={(e) => setFormUserEmail(e.target.value)}
                  required
                />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '13px', marginBottom: '6px' }}>
                  {userEmEdicao
                    ? 'Nova palavra-passe (deixar em branco para manter)'
                    : 'Palavra-passe inicial (mín. 6 caracteres)'}
                </label>
                <input
                  className="tc-input"
                  type="password"
                  value={formUserPassword}
                  onChange={(e) => setFormUserPassword(e.target.value)}
                  required={!userEmEdicao}
                  minLength={6}
                />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '13px', marginBottom: '6px' }}>
                  Perfil (Role)
                </label>
                <select
                  className="tc-input"
                  value={formUserRole}
                  onChange={(e) => setFormUserRole(e.target.value as PerfilUtilizador)}
                >
                  <option value="ADMIN" style={{ background: 'var(--bg-dark)' }}>
                    ADMIN — Administrador
                  </option>
                  <option value="SUPERVISOR" style={{ background: 'var(--bg-dark)' }}>
                    SUPERVISOR — Supervisor Operacional
                  </option>
                  <option value="OPERADOR" style={{ background: 'var(--bg-dark)' }}>
                    OPERADOR — Operador de Recolha
                  </option>
                  <option value="TECNICO" style={{ background: 'var(--bg-dark)' }}>
                    TECNICO — Técnico de Manutenção
                  </option>
                </select>
              </div>

              {formUserRole === 'OPERADOR' && (
                <div
                  style={{
                    background: 'var(--bg-card-darker)',
                    padding: '12px',
                    borderRadius: '10px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '10px',
                  }}
                >
                  <label style={{ display: 'block', fontSize: '13px' }}>
                    Empresa de recolha (operador)
                  </label>
                  <select
                    className="tc-input"
                    value={formUserEmpresaId}
                    onChange={(e) => setFormUserEmpresaId(e.target.value)}
                  >
                    <option value="" style={{ background: 'var(--bg-dark)' }}>
                      Sem empresa associada
                    </option>
                    {empresas.map((emp) => (
                      <option key={emp.id} value={emp.id} style={{ background: 'var(--bg-dark)' }}>
                        {emp.nome}
                      </option>
                    ))}
                  </select>

                  <div style={{ display: 'flex', gap: '8px' }}>
                    <input
                      className="tc-input"
                      type="text"
                      placeholder="Nova empresa (ex: EcoAçores Lda.)"
                      value={novaEmpresaNome}
                      onChange={(e) => setNovaEmpresaNome(e.target.value)}
                      style={{ padding: '8px 12px', fontSize: '13px' }}
                    />
                    <button
                      type="button"
                      className="tc-btn-dark"
                      disabled={aCriarEmpresa || !novaEmpresaNome.trim()}
                      onClick={() => void handleCriarEmpresaRapida()}
                      style={{ whiteSpace: 'nowrap' }}
                    >
                      {aCriarEmpresa ? 'A criar...' : '+ Empresa'}
                    </button>
                  </div>
                </div>
              )}

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '6px' }}>
                <button
                  type="button"
                  className="tc-btn-secondary"
                  onClick={() => setModalUserAberto(false)}
                >
                  Cancelar
                </button>
                <button type="submit" className="tc-btn-primary" disabled={aGuardarUser}>
                  {aGuardarUser ? 'A guardar...' : 'Guardar'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* =====================================================================
          MODAL: CONFIRMAÇÃO ATIVAR / DESATIVAR UTILIZADOR
         ===================================================================== */}
      {confirmarEstadoUser && (
        <div
          onClick={() => setConfirmarEstadoUser(null)}
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0,0,0,0.6)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '16px',
            zIndex: 2500,
          }}
        >
          <div
            className="tc-card"
            onClick={(e) => e.stopPropagation()}
            style={{
              width: '100%',
              maxWidth: '460px',
              background: 'var(--bg-main)',
              padding: '24px',
            }}
          >
            <h3 style={{ marginTop: 0, color: 'var(--accent-lime)' }}>
              {confirmarEstadoUser.novoAtivo
                ? 'Confirmar reativação de conta'
                : 'Confirmar desativação de conta'}
            </h3>
            <p style={{ fontSize: '14px', lineHeight: 1.5 }}>
              {confirmarEstadoUser.novoAtivo ? (
                <>
                  Pretende reativar a conta de{' '}
                  <strong>{confirmarEstadoUser.utilizador.nome}</strong> (
                  {confirmarEstadoUser.utilizador.email})? O utilizador voltará a poder
                  autenticar-se na plataforma.
                </>
              ) : (
                <>
                  Pretende desativar a conta de{' '}
                  <strong>{confirmarEstadoUser.utilizador.nome}</strong> (
                  {confirmarEstadoUser.utilizador.email})? O acesso será revogado de
                  imediato, mantendo o registo histórico e de auditoria.
                </>
              )}
            </p>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '16px' }}>
              <button
                type="button"
                className="tc-btn-secondary"
                onClick={() => setConfirmarEstadoUser(null)}
              >
                Cancelar
              </button>
              <button
                type="button"
                className="tc-btn-primary"
                disabled={aAlterarEstadoUser}
                onClick={() => void handleConfirmarToggleEstadoUser()}
              >
                {aAlterarEstadoUser
                  ? 'A processar...'
                  : confirmarEstadoUser.novoAtivo
                  ? 'Confirmar ativação'
                  : 'Confirmar desativação'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* =====================================================================
          MODAL: CRIAR / EDITAR CONTENTOR
         ===================================================================== */}
      {modalContentorAberto && seletorMapaAberto && (
        <SeletorLocalizacaoMapa
          latInicial={formCntLat}
          lonInicial={formCntLon}
          contentores={contentores.filter((c) => c.id !== contentorEmEdicao?.id)}
          onConfirmar={(lat, lon) => {
            setFormCntLat(String(lat));
            setFormCntLon(String(lon));
            setSeletorMapaAberto(false);
          }}
          onCancelar={() => setSeletorMapaAberto(false)}
        />
      )}

      {modalContentorAberto && (
        <div
          onClick={() => setModalContentorAberto(false)}
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0,0,0,0.6)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '16px',
            zIndex: 2500,
          }}
        >
          <div
            className="tc-card"
            onClick={(e) => e.stopPropagation()}
            style={{
              width: '100%',
              maxWidth: '520px',
              background: 'var(--bg-main)',
              padding: '24px',
            }}
          >
            <h3 style={{ marginTop: 0, color: 'var(--accent-lime)' }}>
              {contentorEmEdicao
                ? `Editar contentor · ${contentorEmEdicao.id}`
                : 'Novo contentor'}
            </h3>

            <form
              onSubmit={(e) => void handleGuardarContentor(e)}
              style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}
            >
              <div>
                <label style={{ display: 'block', fontSize: '13px', marginBottom: '6px' }}>
                  Identificador do contentor
                </label>
                <input
                  className="tc-input"
                  type="text"
                  placeholder="Ex: Dumpster_04"
                  value={formCntId}
                  onChange={(e) => setFormCntId(e.target.value)}
                  disabled={Boolean(contentorEmEdicao)}
                  required
                />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '13px', marginBottom: '6px' }}>
                  Zona
                </label>
                <input
                  className="tc-input"
                  type="text"
                  placeholder="Ex: Ponta Delgada - Portas da Cidade"
                  value={formCntZona}
                  onChange={(e) => setFormCntZona(e.target.value)}
                  required
                />
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '13px', marginBottom: '6px' }}>
                    Latitude (Açores)
                  </label>
                  <input
                    className="tc-input"
                    type="number"
                    step="any"
                    value={formCntLat}
                    onChange={(e) => setFormCntLat(e.target.value)}
                    required
                  />
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: '13px', marginBottom: '6px' }}>
                    Longitude (Açores)
                  </label>
                  <input
                    className="tc-input"
                    type="number"
                    step="any"
                    value={formCntLon}
                    onChange={(e) => setFormCntLon(e.target.value)}
                    required
                  />
                </div>
              </div>
              <div>
                <button type="button" className="tc-btn-dark" onClick={() => setSeletorMapaAberto(true)}>
                  Selecionar no mapa
                </button>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '10px' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '13px', marginBottom: '6px' }}>
                    Capacidade (L)
                  </label>
                  <input
                    className="tc-input"
                    type="number"
                    min="1"
                    step="any"
                    value={formCntCapacidade}
                    onChange={(e) => setFormCntCapacidade(e.target.value)}
                    required
                  />
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: '13px', marginBottom: '6px' }}>
                    Limiar aviso (%)
                  </label>
                  <input
                    className="tc-input"
                    type="number"
                    min="1"
                    max="99"
                    value={formCntAviso}
                    onChange={(e) => setFormCntAviso(e.target.value)}
                    required
                  />
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: '13px', marginBottom: '6px' }}>
                    Limiar crítico (%)
                  </label>
                  <input
                    className="tc-input"
                    type="number"
                    min="2"
                    max="100"
                    value={formCntCritico}
                    onChange={(e) => setFormCntCritico(e.target.value)}
                    required
                  />
                </div>
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '6px' }}>
                <button
                  type="button"
                  className="tc-btn-secondary"
                  onClick={() => setModalContentorAberto(false)}
                >
                  Cancelar
                </button>
                <button type="submit" className="tc-btn-primary" disabled={aGuardarContentor}>
                  {aGuardarContentor ? 'A guardar...' : 'Guardar'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* =====================================================================
          MODAL: CONFIRMAÇÃO REMOVER CONTENTOR (COM DEPENDÊNCIAS)
         ===================================================================== */}
      {confirmarRemoverCnt && (
        <div
          onClick={() => setConfirmarRemoverCnt(null)}
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0,0,0,0.6)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '16px',
            zIndex: 2500,
          }}
        >
          <div
            className="tc-card"
            onClick={(e) => e.stopPropagation()}
            style={{
              width: '100%',
              maxWidth: '480px',
              background: 'var(--bg-main)',
              padding: '24px',
            }}
          >
            <h3 style={{ marginTop: 0, color: 'var(--accent-lime)' }}>
              Remover contentor · {confirmarRemoverCnt.contentor.id}
            </h3>

            {confirmarRemoverCnt.aVerificar ? (
              <p style={{ fontSize: '14px', color: 'var(--text-secondary)' }}>
                A verificar dependências (sensores associados e rotas ativas)...
              </p>
            ) : confirmarRemoverCnt.dependencias &&
              !confirmarRemoverCnt.dependencias.pode_remover ? (
              <>
                <p style={{ fontSize: '14px', color: '#fecaca', lineHeight: 1.5 }}>
                  Este contentor não pode ser removido enquanto tiver dependências ativas:
                </p>
                <ul style={{ fontSize: '13px', color: 'var(--text-secondary)' }}>
                  {confirmarRemoverCnt.dependencias.sensor_id && (
                    <li>
                      Sensor associado:{' '}
                      <strong>{confirmarRemoverCnt.dependencias.sensor_id}</strong> (desassocie-o
                      primeiro no separador Sensores).
                    </li>
                  )}
                  {confirmarRemoverCnt.dependencias.rotas_ativas.length > 0 && (
                    <li>
                      Rotas ativas:{' '}
                      <strong>
                        #{confirmarRemoverCnt.dependencias.rotas_ativas.join(', #')}
                      </strong>
                      .
                    </li>
                  )}
                </ul>
                <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '16px' }}>
                  <button
                    type="button"
                    className="tc-btn-primary"
                    onClick={() => setConfirmarRemoverCnt(null)}
                  >
                    Fechar
                  </button>
                </div>
              </>
            ) : (
              <>
                <p style={{ fontSize: '14px', lineHeight: 1.5 }}>
                  Sem sensores ou rotas ativas associadas. Tem a certeza de que pretende remover
                  permanentemente o contentor{' '}
                  <strong>{confirmarRemoverCnt.contentor.id}</strong> (
                  {confirmarRemoverCnt.contentor.zona})?
                </p>
                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '16px' }}>
                  <button
                    type="button"
                    className="tc-btn-secondary"
                    onClick={() => setConfirmarRemoverCnt(null)}
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    className="tc-btn-primary"
                    disabled={aRemoverContentor}
                    onClick={() => void handleConfirmarRemoverContentor()}
                  >
                    {aRemoverContentor ? 'A remover...' : 'Confirmar remoção'}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* =====================================================================
          MODAL: CRIAR / EDITAR SENSOR
         ===================================================================== */}
      {modalSensorAberto && (
        <div
          onClick={() => setModalSensorAberto(false)}
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0,0,0,0.6)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '16px',
            zIndex: 2500,
          }}
        >
          <div
            className="tc-card"
            onClick={(e) => e.stopPropagation()}
            style={{
              width: '100%',
              maxWidth: '500px',
              background: 'var(--bg-main)',
              padding: '24px',
            }}
          >
            <h3 style={{ marginTop: 0, color: 'var(--accent-lime)' }}>
              {sensorEmEdicao ? `Configurar sensor · ${sensorEmEdicao.id}` : 'Novo sensor'}
            </h3>

            <form
              onSubmit={(e) => void handleGuardarSensor(e)}
              style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}
            >
              <div>
                <label style={{ display: 'block', fontSize: '13px', marginBottom: '6px' }}>
                  Identificador do sensor (cliente MQTT)
                </label>
                <input
                  className="tc-input"
                  type="text"
                  placeholder="Ex: SNS-AZR-004"
                  value={formSnsId}
                  onChange={(e) => setFormSnsId(e.target.value)}
                  disabled={Boolean(sensorEmEdicao)}
                  required
                />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '13px', marginBottom: '6px' }}>
                  Contentor associado (opcional)
                </label>
                <select
                  className="tc-input"
                  value={formSnsContentorId}
                  onChange={(e) => setFormSnsContentorId(e.target.value)}
                >
                  <option value="" style={{ background: 'var(--bg-dark)' }}>
                    Sem contentor associado
                  </option>
                  {contentoresDisponiveisParaSensor.map((c) => (
                    <option key={c.id} value={c.id} style={{ background: 'var(--bg-dark)' }}>
                      {c.id} · {c.zona}
                    </option>
                  ))}
                </select>
              </div>

              {sensorEmEdicao && (
                <div>
                  <label style={{ display: 'block', fontSize: '13px', marginBottom: '6px' }}>
                    Estado operacional
                  </label>
                  <select
                    className="tc-input"
                    value={formSnsEstado}
                    onChange={(e) =>
                      setFormSnsEstado(e.target.value as 'FUNCIONAL' | 'AVARIADO')
                    }
                  >
                    <option value="FUNCIONAL" style={{ background: 'var(--bg-dark)' }}>
                      FUNCIONAL
                    </option>
                    <option value="AVARIADO" style={{ background: 'var(--bg-dark)' }}>
                      AVARIADO
                    </option>
                  </select>
                </div>
              )}

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '6px' }}>
                <button
                  type="button"
                  className="tc-btn-secondary"
                  onClick={() => setModalSensorAberto(false)}
                >
                  Cancelar
                </button>
                <button type="submit" className="tc-btn-primary" disabled={aGuardarSensor}>
                  {aGuardarSensor ? 'A guardar...' : 'Guardar'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* =====================================================================
          MODAL: CREDENCIAIS MQTT ÚNICAS (após criação de sensor)
         ===================================================================== */}
      {credenciaisCriadas && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0,0,0,0.68)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '16px',
            zIndex: 2600,
          }}
        >
          <div
            className="tc-card"
            style={{
              width: '100%',
              maxWidth: '500px',
              background: 'var(--bg-main)',
              padding: '24px',
              borderColor: 'rgba(184, 225, 122, 0.5)',
            }}
          >
            <h3 style={{ marginTop: 0, color: 'var(--accent-lime)' }}>
              Sensor registado · Credenciais MQTT
            </h3>
            <p style={{ fontSize: '13px', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
              Guarde a palavra-passe abaixo para configurar o dispositivo físico. Por motivos de
              segurança, <strong>não voltará a ser apresentada</strong>.
            </p>

            <div
              style={{
                background: 'var(--bg-dark)',
                padding: '14px',
                borderRadius: '10px',
                fontFamily: 'monospace',
                fontSize: '13px',
                display: 'flex',
                flexDirection: 'column',
                gap: '8px',
              }}
            >
              <div>
                <span style={{ color: 'var(--text-muted)' }}>Username: </span>
                <strong>{credenciaisCriadas.sensorId}</strong>
              </div>
              <div>
                <span style={{ color: 'var(--text-muted)' }}>Password: </span>
                <strong style={{ color: 'var(--accent-lime)', wordBreak: 'break-all' }}>
                  {credenciaisCriadas.mqttPassword}
                </strong>
              </div>
            </div>

            <div style={{ display: 'flex', justifyContent: 'space-between', gap: '10px', marginTop: '18px' }}>
              <button
                type="button"
                className="tc-btn-secondary"
                onClick={() => void copiarPasswordMqtt()}
              >
                {credenciaisCriadas.copiado ? 'Copiado ✓' : 'Copiar password'}
              </button>
              <button
                type="button"
                className="tc-btn-primary"
                onClick={() => setCredenciaisCriadas(null)}
              >
                Concluir
              </button>
            </div>
          </div>
        </div>
      )}

      {/* =====================================================================
          MODAL: CONFIRMAÇÃO REMOVER SENSOR
         ===================================================================== */}
      {confirmarRemoverSns && (
        <div
          onClick={() => setConfirmarRemoverSns(null)}
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0,0,0,0.6)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '16px',
            zIndex: 2500,
          }}
        >
          <div
            className="tc-card"
            onClick={(e) => e.stopPropagation()}
            style={{
              width: '100%',
              maxWidth: '460px',
              background: 'var(--bg-main)',
              padding: '24px',
            }}
          >
            <h3 style={{ marginTop: 0, color: 'var(--accent-lime)' }}>
              Remover sensor · {confirmarRemoverSns.id}
            </h3>
            <p style={{ fontSize: '14px', lineHeight: 1.5 }}>
              Tem a certeza de que pretende remover o sensor{' '}
              <strong>{confirmarRemoverSns.id}</strong>? As suas credenciais MQTT serão
              imediatamente revogadas no broker.
            </p>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '16px' }}>
              <button
                type="button"
                className="tc-btn-secondary"
                onClick={() => setConfirmarRemoverSns(null)}
              >
                Cancelar
              </button>
              <button
                type="button"
                className="tc-btn-primary"
                disabled={aRemoverSensor}
                onClick={() => void handleConfirmarRemoverSensor()}
              >
                {aRemoverSensor ? 'A remover...' : 'Confirmar remoção'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}