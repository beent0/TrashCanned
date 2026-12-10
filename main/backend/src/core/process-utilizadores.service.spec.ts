import { CoreMqttService } from './core-mqtt.service';
import { ProcessUtilizadoresService } from './process-utilizadores.service';

describe('ProcessUtilizadoresService', () => {
  let fetchSpy: jest.SpyInstance;
  let publicarUtilizadorAtualizado: jest.Mock;
  let service: ProcessUtilizadoresService;

  beforeEach(() => {
    fetchSpy = jest.spyOn(global, 'fetch');
    publicarUtilizadorAtualizado = jest.fn().mockResolvedValue(undefined);
    service = new ProcessUtilizadoresService({
      publicarUtilizadorAtualizado,
    } as unknown as CoreMqttService);
  });

  afterEach(() => fetchSpy.mockRestore());

  it('publica eventos/utilizador/atualizado quando ativo é alterado', async () => {
    fetchSpy.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          id: 3,
          nome: 'Operador',
          email: 'operador@trashcanned.pt',
          role: 'OPERADOR',
          ativo: false,
          empresa: null,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    await service.atualizarUtilizador(3, { ativo: false }, '1');

    expect(publicarUtilizadorAtualizado).toHaveBeenCalledWith({
      utilizador_id: 3,
      ativo: false,
    });
  });

  it('não publica evento MQTT quando ativo não faz parte da alteração', async () => {
    fetchSpy.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          id: 3,
          nome: 'Novo Nome',
          email: 'operador@trashcanned.pt',
          role: 'OPERADOR',
          ativo: true,
          empresa: null,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    await service.atualizarUtilizador(3, { nome: 'Novo Nome' }, '1');

    expect(publicarUtilizadorAtualizado).not.toHaveBeenCalled();
  });

  it('não falha o pedido HTTP se a publicação MQTT falhar após persistência', async () => {
    fetchSpy.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          id: 3,
          nome: 'Operador',
          email: 'operador@trashcanned.pt',
          role: 'OPERADOR',
          ativo: false,
          empresa: null,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    publicarUtilizadorAtualizado.mockRejectedValueOnce(
      new Error('broker down'),
    );

    await expect(
      service.atualizarUtilizador(3, { ativo: false }, '1'),
    ).resolves.toMatchObject({ id: 3, ativo: false });
  });
});
