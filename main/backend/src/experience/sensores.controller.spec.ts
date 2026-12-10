import { Role } from '@prisma/client';
import { ROLES_KEY } from '../auth/decorators';
import { ExperienceInventarioService } from './experience-inventario.service';
import { ExperienceSensoresController } from './sensores.controller';

describe('ExperienceSensoresController (calibrações)', () => {
  let fetchSpy: jest.SpyInstance;
  const controller = new ExperienceSensoresController(
    new ExperienceInventarioService(),
  );

  beforeEach(() => {
    fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ id: 1 }), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
  });

  afterEach(() => fetchSpy.mockRestore());

  it('envia o tecnico_id do JWT e ignora o do corpo', async () => {
    await controller.criarCalibracao(
      'SNS-1',
      {
        data: '2026-12-08T10:00:00.000Z',
        leitura_referencia: 50,
        correcao_pp: 1,
        tecnico_id: 99,
      } as never,
      { sub: 15, email: 't@trashcanned.pt', role: Role.TECNICO },
    );

    const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect(new URL(url).pathname).toBe(
      '/api/v1/process/sensores/SNS-1/calibracoes',
    );
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body as string)).toMatchObject({ tecnico_id: 15 });
  });

  it('POST só para TECNICO; GET para ADMIN e TECNICO', () => {
    const roles = (metodo: 'criarCalibracao' | 'listarCalibracoes') =>
      Reflect.getMetadata(
        ROLES_KEY,
        Object.getOwnPropertyDescriptor(
          ExperienceSensoresController.prototype,
          metodo,
        )?.value as object,
      ) as Role[];
    expect(roles('criarCalibracao')).toEqual([Role.TECNICO]);
    expect(roles('listarCalibracoes')).toEqual([Role.ADMIN, Role.TECNICO]);
  });
});
