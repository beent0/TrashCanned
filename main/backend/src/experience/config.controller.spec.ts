import { IS_PUBLIC_KEY } from '../auth/decorators';
import { ConfigController } from './config.controller';

describe('ConfigController', () => {
  afterEach(() => delete process.env.SIMULADOR_OPERADOR);

  it('liga o simulador do operador só com SIMULADOR_OPERADOR=true', () => {
    process.env.SIMULADOR_OPERADOR = 'true';
    expect(new ConfigController().config()).toEqual({
      simulador_operador: true,
    });
  });

  it.each(['false', 'TRUE', '1', undefined])('desliga-o com %s', (valor) => {
    if (valor !== undefined) process.env.SIMULADOR_OPERADOR = valor;
    expect(new ConfigController().config()).toEqual({
      simulador_operador: false,
    });
  });

  it('é pública: o frontend lê-a antes do login', () => {
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, ConfigController)).toBe(true);
  });
});
