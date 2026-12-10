import { ForbiddenException } from '@nestjs/common';
import { Role, SensorEstado, SensorTipo } from '@prisma/client';
import { ExperienceInventarioService } from './experience-inventario.service';
import { ExperienceSensoresController } from './sensores.controller';

describe('ExperienceInventarioService & ExperienceSensoresController', () => {
  let service: ExperienceInventarioService;
  let sensoresController: ExperienceSensoresController;
  let fetchSpy: jest.SpyInstance;

  beforeEach(() => {
    service = new ExperienceInventarioService();
    sensoresController = new ExperienceSensoresController(service);
    fetchSpy = jest.spyOn(global, 'fetch');
  });

  afterEach(() => {
    fetchSpy.mockRestore();
  });

  it('combina inventário do core com nível e estado da monitorização em GET /exp/contentores', async () => {
    fetchSpy
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () =>
          Promise.resolve({
            items: [
              {
                id: 'Dumpster_01',
                zona: 'Ponta Delgada',
                localizacao: [37.74, -25.67],
                capacidade_l: 1000,
                limiar_aviso: 80,
                limiar_critico: 95,
                ultima_recolha: null,
                sensor_id: 'SNS-SIM-001',
              },
            ],
            page: 1,
            limit: 20,
            total: 1,
          }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () =>
          Promise.resolve([
            {
              id: 'Dumpster_01',
              nivel_atual: 88.5,
              nivel_estado: 'AVISO',
              sensor_id: 'SNS-SIM-001',
            },
          ]),
      });

    const res = await service.listarContentores({});
    expect(res.total).toBe(1);
    expect(res.items[0]).toMatchObject({
      id: 'Dumpster_01',
      nivel_atual: 88.5,
      nivel_estado: 'AVISO',
    });
  });

  describe('filtro por zona em GET /exp/contentores (KAN-96)', () => {
    const contentorCentro = (id: string) => ({
      id,
      zona: 'Centro',
      localizacao: [37.74, -25.67],
      capacidade_l: 1000,
      limiar_aviso: 80,
      limiar_critico: 95,
      ultima_recolha: null,
      sensor_id: null,
    });

    const niveis = [
      {
        id: 'Dumpster_01',
        zona: 'Centro',
        nivel_atual: 97,
        nivel_estado: 'CRITICO',
        sensor_id: null,
      },
      {
        id: 'Dumpster_02',
        zona: 'Centro',
        nivel_atual: 40,
        nivel_estado: 'NORMAL',
        sensor_id: null,
      },
      {
        id: 'Dumpster_09',
        zona: 'Lagoa',
        nivel_atual: 99,
        nivel_estado: 'CRITICO',
        sensor_id: null,
      },
    ];

    const resposta = (corpo: unknown) => ({
      ok: true,
      status: 200,
      json: () => Promise.resolve(corpo),
    });

    // Core casa a zona por "contém, sem maiúsculas". A monitorização falsa
    // ainda filtra por igualdade exata, como antes do KAN-96: se a experience
    // voltar a enviar a zona, os níveis desaparecem e estes testes falham.
    beforeEach(() => {
      fetchSpy.mockImplementation((input: string) => {
        const url = new URL(input);
        if (url.pathname.endsWith('/process/contentores')) {
          const items = [
            contentorCentro('Dumpster_01'),
            contentorCentro('Dumpster_02'),
          ];
          return Promise.resolve(
            resposta({ items, page: 1, limit: 100, total: items.length }),
          );
        }
        if (url.pathname.endsWith('/process/monitorizacao/contentores')) {
          const zona = url.searchParams.get('zona');
          return Promise.resolve(
            resposta(
              zona === null ? niveis : niveis.filter((n) => n.zona === zona),
            ),
          );
        }
        return Promise.reject(new Error(`URL inesperado: ${input}`));
      });
    });

    const pedidosMonitorizacao = () =>
      fetchSpy.mock.calls
        .map(([input]) => new URL(input as string))
        .filter((url) =>
          url.pathname.endsWith('/process/monitorizacao/contentores'),
        );

    it('zona=centro devolve os contentores do Centro com os seus níveis', async () => {
      const res = await service.listarContentores({ zona: 'centro' });

      expect(res.items).toEqual([
        expect.objectContaining({
          id: 'Dumpster_01',
          nivel_atual: 97,
          nivel_estado: 'CRITICO',
        }),
        expect.objectContaining({
          id: 'Dumpster_02',
          nivel_atual: 40,
          nivel_estado: 'NORMAL',
        }),
      ]);
      expect(pedidosMonitorizacao()).not.toHaveLength(0);
      for (const url of pedidosMonitorizacao()) {
        expect(url.searchParams.has('zona')).toBe(false);
      }
    });

    it('zona=centro&estado=CRITICO devolve só os contentores críticos do Centro', async () => {
      const res = await service.listarContentores({
        zona: 'centro',
        estado: 'CRITICO',
      });

      expect(res.total).toBe(1);
      expect(res.items).toEqual([
        expect.objectContaining({
          id: 'Dumpster_01',
          nivel_atual: 97,
          nivel_estado: 'CRITICO',
        }),
      ]);
      expect(pedidosMonitorizacao()).not.toHaveLength(0);
      for (const url of pedidosMonitorizacao()) {
        expect(url.searchParams.has('zona')).toBe(false);
      }
    });
  });

  it('bloqueia TECNICO de alterar contentor_id em PATCH /exp/sensores/:id (403)', () => {
    expect(() =>
      sensoresController.atualizar(
        'SNS-SIM-001',
        { contentor_id: 'Dumpster_02' },
        { sub: 4, email: 'tecnico@trashcanned.pt', role: Role.TECNICO },
      ),
    ).toThrow(ForbiddenException);
  });

  it('permite TECNICO alterar apenas o estado do sensor', async () => {
    fetchSpy.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: () =>
        Promise.resolve({
          id: 'SNS-SIM-001',
          tipo: SensorTipo.VOLUME,
          contentor_id: 'Dumpster_01',
          estado: SensorEstado.AVARIADO,
          ultima_comunicacao: null,
          ultima_calibracao: null,
          associado_em: null,
        }),
    });

    const res = await sensoresController.atualizar(
      'SNS-SIM-001',
      { estado: SensorEstado.AVARIADO },
      { sub: 4, email: 'tecnico@trashcanned.pt', role: Role.TECNICO },
    );

    expect(res.estado).toBe(SensorEstado.AVARIADO);
  });
});
