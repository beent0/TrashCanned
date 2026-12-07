import { ForbiddenException } from '@nestjs/common';
import { Role, SensorEstado, SensorTipo } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { MonitorizacaoContentoresController } from '../monitorizacao/monitorizacao-contentores.controller';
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

  it('deriva nivel_estado na monitorização (NORMAL, AVISO, CRITICO)', async () => {
    const prisma = {
      copiaContentor: {
        findMany: jest.fn().mockResolvedValue([
          {
            contentorId: 'C1',
            sensorId: 'S1',
            zona: 'Z1',
            latitude: 37.7,
            longitude: -25.6,
            limiarAviso: 80,
            limiarCritico: 95,
            nivelAtual: 79.9,
            ultimaComunicacao: null,
          },
          {
            contentorId: 'C2',
            sensorId: 'S2',
            zona: 'Z1',
            latitude: 37.7,
            longitude: -25.6,
            limiarAviso: 80,
            limiarCritico: 95,
            nivelAtual: 80,
            ultimaComunicacao: null,
          },
          {
            contentorId: 'C3',
            sensorId: 'S3',
            zona: 'Z1',
            latitude: 37.7,
            longitude: -25.6,
            limiarAviso: 80,
            limiarCritico: 95,
            nivelAtual: 96,
            ultimaComunicacao: null,
          },
        ]),
      },
    } as unknown as PrismaService;

    const controller = new MonitorizacaoContentoresController(prisma);
    const all = await controller.listar();
    expect(all.map((c) => c.nivel_estado)).toEqual([
      'NORMAL',
      'AVISO',
      'CRITICO',
    ]);
  });
});
