import { AlertaEstado, AlertaTipo } from '@prisma/client';
import {
  continuaPendente,
  copiaContentor,
  criarPrismaTeste,
  segurarEmTransacao,
  truncar,
} from '../prisma/db-test';
import { AlertasController } from './alertas.controller';

const prisma = criarPrismaTeste();
const publicar = jest.fn().mockResolvedValue(undefined);
const controller = new AlertasController(prisma, {
  publicar,
});

async function criarAlerta(estado: AlertaEstado = AlertaEstado.ATIVO) {
  await prisma.copiaContentor.create({ data: copiaContentor('CTN-1') });
  return prisma.alerta.create({
    data: {
      contentorId: 'CTN-1',
      tipo: AlertaTipo.CONTENTOR_CHEIO,
      estado,
      descricao: 'Contentor CTN-1 atingiu 96.0%.',
      ...(estado === AlertaEstado.RECONHECIDO && { reconhecidoPorId: 2 }),
    },
  });
}

// A pickup closing the alert in another transaction, still holding the row lock.
function recolhaAResolver(alertaId: number) {
  return segurarEmTransacao(`
    UPDATE monitorizacao.alertas
    SET estado = 'RESOLVIDO', resolvido_por_id = NULL
    WHERE id = ${alertaId}`);
}

beforeEach(async () => {
  publicar.mockClear();
  await truncar(prisma);
});

afterAll(() => prisma.$disconnect());

describe('AlertasController (Monitorizacao, Postgres)', () => {
  it('reconhecer de um alerta resolvido entretanto devolve 422 e deixa-o RESOLVIDO', async () => {
    const alerta = await criarAlerta();
    const libertar = await recolhaAResolver(alerta.id);

    const reconhecer = controller.reconhecer(alerta.id, { utilizador_id: 2 });
    expect(await continuaPendente(reconhecer)).toBe(true);
    await libertar();

    await expect(reconhecer).rejects.toMatchObject({
      status: 422,
      message: 'Alerta no estado RESOLVIDO não pode ser reconhecido.',
    });
    const depois = await prisma.alerta.findUniqueOrThrow({
      where: { id: alerta.id },
    });
    expect(depois.estado).toBe('RESOLVIDO');
    expect(depois.reconhecidoPorId).toBeNull();
    expect(publicar).not.toHaveBeenCalled();
  });

  it('resolver de um alerta resolvido entretanto devolve 422 sem o reescrever', async () => {
    const alerta = await criarAlerta();
    const libertar = await recolhaAResolver(alerta.id);

    const resolver = controller.resolver(alerta.id, { utilizador_id: 3 });
    expect(await continuaPendente(resolver)).toBe(true);
    await libertar();

    await expect(resolver).rejects.toMatchObject({
      status: 422,
      message: 'Alerta já se encontra resolvido.',
    });
    const depois = await prisma.alerta.findUniqueOrThrow({
      where: { id: alerta.id },
    });
    expect(depois.estado).toBe('RESOLVIDO');
    expect(depois.resolvidoPorId).toBeNull();
    expect(publicar).not.toHaveBeenCalled();
  });

  it('reconhece um alerta ATIVO e grava quem o reconheceu', async () => {
    const alerta = await criarAlerta();

    const evento = await controller.reconhecer(alerta.id, { utilizador_id: 2 });

    expect(evento).toMatchObject({
      id: alerta.id,
      estado: 'RECONHECIDO',
      reconhecido_por_id: 2,
    });
    expect(
      await prisma.alerta.findUniqueOrThrow({ where: { id: alerta.id } }),
    ).toMatchObject({ estado: 'RECONHECIDO', reconhecidoPorId: 2 });
  });

  it('resolve um alerta RECONHECIDO e mantém quem o reconheceu', async () => {
    const alerta = await criarAlerta(AlertaEstado.RECONHECIDO);

    const evento = await controller.resolver(alerta.id, { utilizador_id: 3 });

    expect(evento).toMatchObject({
      estado: 'RESOLVIDO',
      reconhecido_por_id: 2,
      resolvido_por_id: 3,
    });
    expect(
      await prisma.alerta.findUniqueOrThrow({ where: { id: alerta.id } }),
    ).toMatchObject({
      estado: 'RESOLVIDO',
      reconhecidoPorId: 2,
      resolvidoPorId: 3,
    });
  });
});
