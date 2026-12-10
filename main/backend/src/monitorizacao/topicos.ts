export const TOPICO_ERROS_LEITURAS = 'erros/leituras';
export const TOPICO_NIVEL_ATUALIZADO = 'eventos/nivel/atualizado';
export const TOPICO_ALERTA_CRIADO = 'eventos/alerta/criado';
export const TOPICO_ALERTA_ATUALIZADO = 'eventos/alerta/atualizado';
export const SUBSCRICAO_LEITURAS = '$share/monitorizacao/sensores/+/leitura';
export const TOPICO_RECOLHA_REGISTADA = 'eventos/recolha/registada';
export const TOPICO_ROTA_GERADA = 'eventos/rota/gerada';
export const TOPICO_ROTA_ATUALIZADA = 'eventos/rota/atualizada';
export const TOPICO_UTILIZADOR_ATUALIZADO = 'eventos/utilizador/atualizado';
export const SUBSCRICAO_RECOLHAS = `$share/monitorizacao/${TOPICO_RECOLHA_REGISTADA}`;
export const TOPICO_LEITURA = /^sensores\/([^/]+)\/leitura$/;
export const TOPICO_CONTENTOR_ATUALIZADO = 'eventos/contentor/atualizado';
export const SUBSCRICAO_CONTENTORES =
  '$share/monitorizacao/eventos/contentor/#';
