// Which of the three deployments this process is (Fase 3, decisão 2); core when SERVICE is unset.
export const servicoAtual = (): string => process.env.SERVICE ?? 'core';
