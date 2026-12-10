import { RotaEstado } from '@prisma/client';
import { decidirGravacao } from './gravacao-rotas';

const PARAGENS = ['Dumpster_03', 'Dumpster_01', 'Dumpster_02'];

describe('decidirGravacao', () => {
  it('creates the route when the day has none', () => {
    expect(
      decidirGravacao({ existente: null, paragens: PARAGENS, pendentes: [] }),
    ).toEqual({ acao: 'criar', paragens: PARAGENS });
  });

  it('replaces a route that is still GERADA', () => {
    expect(
      decidirGravacao({
        existente: { id: 7, estado: RotaEstado.GERADA },
        paragens: PARAGENS,
        pendentes: [],
      }),
    ).toEqual({ acao: 'substituir', rotaId: 7, paragens: PARAGENS });
  });

  it('refuses to replace a GERADA route when asked to create only (the job)', () => {
    expect(
      decidirGravacao({
        existente: { id: 7, estado: RotaEstado.GERADA },
        paragens: PARAGENS,
        pendentes: [],
        substituir: false,
      }),
    ).toEqual({ acao: 'conflito', estado: RotaEstado.GERADA });
  });

  it.each([RotaEstado.APROVADA, RotaEstado.EM_CURSO, RotaEstado.CONCLUIDA])(
    'refuses when the day route is %s',
    (estado) => {
      expect(
        decidirGravacao({
          existente: { id: 7, estado },
          paragens: PARAGENS,
          pendentes: [],
        }),
      ).toEqual({ acao: 'conflito', estado });
    },
  );

  it.each([
    RotaEstado.GERADA,
    RotaEstado.APROVADA,
    RotaEstado.EM_CURSO,
    RotaEstado.CONCLUIDA,
  ])('replaces a %s route in test mode', (estado) => {
    expect(
      decidirGravacao({
        existente: { id: 7, estado },
        paragens: PARAGENS,
        pendentes: [],
        modoTeste: true,
      }),
    ).toEqual({ acao: 'substituir', rotaId: 7, paragens: PARAGENS });
  });

  it('still refuses to replace when asked to create only (the job) in test mode', () => {
    expect(
      decidirGravacao({
        existente: { id: 7, estado: RotaEstado.CONCLUIDA },
        paragens: PARAGENS,
        pendentes: [],
        substituir: false,
        modoTeste: true,
      }),
    ).toEqual({ acao: 'conflito', estado: RotaEstado.CONCLUIDA });
  });

  it('drops bins still waiting on an active route and keeps the order of the rest', () => {
    expect(
      decidirGravacao({
        existente: null,
        paragens: PARAGENS,
        pendentes: ['Dumpster_01'],
      }),
    ).toEqual({ acao: 'criar', paragens: ['Dumpster_03', 'Dumpster_02'] });
  });

  it('has nothing to save when every bin is pending elsewhere', () => {
    expect(
      decidirGravacao({
        existente: null,
        paragens: ['Dumpster_01'],
        pendentes: ['Dumpster_01'],
      }),
    ).toEqual({ acao: 'sem_contentores' });
  });
});
