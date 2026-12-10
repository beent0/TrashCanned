import { HttpException } from '@nestjs/common';
import { Role, SensorEstado } from '@prisma/client';
import { criarPrismaTeste } from '../prisma/db-test';
import { SystemInventarioService } from './system-inventario.service';

const prisma = criarPrismaTeste();
const inventario = new SystemInventarioService(prisma);

const TECNICO = 15;
const SENSOR = 'SNS-CAL-1';
const VALIDO = {
  data: '2026-12-08T10:00:00.000Z',
  leitura_referencia: 50,
  correcao_pp: -1.5,
  tecnico_id: TECNICO,
};

beforeEach(async () => {
  await prisma.$executeRawUnsafe(
    `TRUNCATE core.calibracoes, core.sensores, core.contentores, core.utilizadores
     RESTART IDENTITY CASCADE`,
  );
  await prisma.utilizador.create({
    data: {
      id: TECNICO,
      nome: 'Tiago Técnico',
      email: 'tecnico@trashcanned.test',
      passwordHash: 'x',
      role: Role.TECNICO,
    },
  });
  await prisma.sensor.create({ data: { id: SENSOR } });
});

afterAll(() => prisma.$disconnect());

async function estado(corpo: object): Promise<number> {
  try {
    await inventario.criarCalibracao(SENSOR, corpo);
  } catch (err) {
    return (err as HttpException).getStatus();
  }
  return 201;
}

describe('SystemInventarioService calibrações (Postgres)', () => {
  it('grava a calibração com o técnico e devolve a forma do contrato', async () => {
    const res = await inventario.criarCalibracao(SENSOR, {
      ...VALIDO,
      observacoes: 'Limpeza',
      novo_estado: SensorEstado.AVARIADO,
    });

    expect(res).toEqual({
      id: expect.any(Number) as number,
      sensor_id: SENSOR,
      tecnico_id: TECNICO,
      tecnico_nome: 'Tiago Técnico',
      data: '2026-12-08T10:00:00.000Z',
      leitura_referencia: 50,
      correcao_pp: -1.5,
      observacoes: 'Limpeza',
      novo_estado: 'AVARIADO',
    });
  });

  it('atualiza ultima_calibracao e estado do sensor; estado por omissão FUNCIONAL', async () => {
    await prisma.sensor.update({
      where: { id: SENSOR },
      data: { estado: SensorEstado.AVARIADO },
    });

    const res = await inventario.criarCalibracao(SENSOR, VALIDO);

    expect(res.novo_estado).toBe('FUNCIONAL');
    expect(res.observacoes).toBeNull();
    const sensor = await prisma.sensor.findUniqueOrThrow({
      where: { id: SENSOR },
    });
    expect(sensor.estado).toBe(SensorEstado.FUNCIONAL);
    expect(sensor.ultimaCalibracao?.toISOString()).toBe(
      '2026-12-08T10:00:00.000Z',
    );
  });

  it('lista da mais recente para a mais antiga', async () => {
    await inventario.criarCalibracao(SENSOR, VALIDO);
    await inventario.criarCalibracao(SENSOR, {
      ...VALIDO,
      data: '2026-12-09T10:00:00.000Z',
    });
    await inventario.criarCalibracao(SENSOR, {
      ...VALIDO,
      data: '2026-12-07T10:00:00.000Z',
    });

    const lista = await inventario.listarCalibracoes(SENSOR);

    expect(lista.map((c) => c.data)).toEqual([
      '2026-12-09T10:00:00.000Z',
      '2026-12-08T10:00:00.000Z',
      '2026-12-07T10:00:00.000Z',
    ]);
  });

  it('devolve 404 para sensor desconhecido', async () => {
    await expect(
      inventario.criarCalibracao('NAO-EXISTE', VALIDO),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      inventario.listarCalibracoes('NAO-EXISTE'),
    ).rejects.toMatchObject({ status: 404 });
  });

  it.each([
    ['sem data', { ...VALIDO, data: undefined }],
    ['data inválida', { ...VALIDO, data: 'ontem' }],
    ['data sem hora (não ISO date-time)', { ...VALIDO, data: '2026' }],
    ['sem leitura_referencia', { ...VALIDO, leitura_referencia: undefined }],
    ['leitura_referencia > 100', { ...VALIDO, leitura_referencia: 101 }],
    ['leitura_referencia < 0', { ...VALIDO, leitura_referencia: -1 }],
    ['sem correcao_pp', { ...VALIDO, correcao_pp: undefined }],
    ['correcao_pp > 100', { ...VALIDO, correcao_pp: 100.5 }],
    ['correcao_pp < -100', { ...VALIDO, correcao_pp: -101 }],
    ['correcao_pp em texto', { ...VALIDO, correcao_pp: '1' }],
    ['observacoes não texto', { ...VALIDO, observacoes: 5 }],
    ['novo_estado inválido', { ...VALIDO, novo_estado: 'PARTIDO' }],
    ['sem tecnico_id', { ...VALIDO, tecnico_id: undefined }],
    ['tecnico_id <= 0', { ...VALIDO, tecnico_id: 0 }],
    ['tecnico_id decimal', { ...VALIDO, tecnico_id: 1.5 }],
  ])('devolve 400: %s', async (_nome, corpo) => {
    expect(await estado(corpo)).toBe(400);
    expect(await prisma.calibracao.count()).toBe(0);
  });

  it('aceita observacoes nulo', async () => {
    expect(await estado({ ...VALIDO, observacoes: null })).toBe(201);
  });
});
