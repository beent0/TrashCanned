import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  Calibracao,
  Contentor,
  Prisma,
  RotaEstado,
  Sensor,
  SensorEstado,
  SensorTipo,
} from '@prisma/client';
import { isPrismaErrorCode } from '../prisma/erros-prisma';
import { PrismaService } from '../prisma/prisma.service';
import {
  CalibracaoCreateDto,
  CalibracaoDto,
  ContentorCreateDto,
  ContentorDependenciasDto,
  ContentorDto,
  ContentorPatchDto,
  PaginaDto,
  SensorCreateDto,
  SensorDto,
  SensorPatchDto,
} from './inventario.types';

const ROTAS_ATIVAS: RotaEstado[] = [
  RotaEstado.GERADA,
  RotaEstado.APROVADA,
  RotaEstado.EM_CURSO,
];

type ContentorComSensor = Contentor & { sensor?: { id: string } | null };

@Injectable()
export class SystemInventarioService {
  constructor(private readonly prisma: PrismaService) {}

  // =========================================================================
  // CONTENTORES
  // =========================================================================

  async listarContentores(filtros: {
    zona?: string;
    page?: string;
    limit?: string;
  }): Promise<PaginaDto<ContentorDto>> {
    const { page, limit, skip } = this.parsePaginacao(
      filtros.page,
      filtros.limit,
    );

    const where: Prisma.ContentorWhereInput = {};
    if (filtros.zona !== undefined && filtros.zona.trim() !== '') {
      where.zona = { contains: filtros.zona.trim(), mode: 'insensitive' };
    }

    const [total, registos] = await Promise.all([
      this.prisma.contentor.count({ where }),
      this.prisma.contentor.findMany({
        where,
        include: { sensor: { select: { id: true } } },
        orderBy: { id: 'asc' },
        skip,
        take: limit,
      }),
    ]);

    return {
      items: registos.map((c) => this.toContentorDto(c)),
      page,
      limit,
      total,
    };
  }

  async obterContentor(id: string): Promise<ContentorDto> {
    const contentor = await this.prisma.contentor.findUnique({
      where: { id },
      include: { sensor: { select: { id: true } } },
    });
    if (!contentor) {
      throw new NotFoundException('Contentor não encontrado.');
    }
    return this.toContentorDto(contentor);
  }

  async criarContentor(
    body: Partial<ContentorCreateDto>,
  ): Promise<ContentorDto> {
    if (!body || typeof body !== 'object') {
      throw new BadRequestException('Corpo do pedido inválido.');
    }

    const id = this.validarIdentificador(body.id, 'id');
    const zona = this.validarTextoObrigatorio(body.zona, 'zona', 80);
    const [latitude, longitude] = this.validarLocalizacao(body.localizacao);
    const capacidadeL = this.validarCapacidade(body.capacidade_l);
    const limiarAviso =
      body.limiar_aviso === undefined
        ? 80
        : this.validarLimiar(body.limiar_aviso, 'limiar_aviso', 1, 99);
    const limiarCritico =
      body.limiar_critico === undefined
        ? 95
        : this.validarLimiar(body.limiar_critico, 'limiar_critico', 2, 100);

    if (limiarCritico <= limiarAviso) {
      throw new BadRequestException(
        'limiar_critico tem de ser maior do que limiar_aviso.',
      );
    }

    try {
      const criado = await this.prisma.contentor.create({
        data: {
          id,
          zona,
          latitude,
          longitude,
          capacidadeL,
          limiarAviso,
          limiarCritico,
        },
        include: { sensor: { select: { id: true } } },
      });
      return this.toContentorDto(criado);
    } catch (err) {
      if (isPrismaErrorCode(err, 'P2002')) {
        throw new ConflictException(
          'Já existe um contentor com esse identificador.',
        );
      }
      throw err;
    }
  }

  async atualizarContentor(
    id: string,
    body: Partial<ContentorPatchDto>,
  ): Promise<ContentorDto> {
    if (!body || typeof body !== 'object') {
      throw new BadRequestException('Corpo do pedido inválido.');
    }

    const existente = await this.prisma.contentor.findUnique({
      where: { id },
      include: { sensor: { select: { id: true } } },
    });
    if (!existente) {
      throw new NotFoundException('Contentor não encontrado.');
    }

    const data: Prisma.ContentorUpdateInput = {};
    let temAlteracoes = false;

    if (body.zona !== undefined) {
      data.zona = this.validarTextoObrigatorio(body.zona, 'zona', 80);
      temAlteracoes = true;
    }

    if (body.localizacao !== undefined) {
      const [lat, lng] = this.validarLocalizacao(body.localizacao);
      data.latitude = lat;
      data.longitude = lng;
      temAlteracoes = true;
    }

    if (body.capacidade_l !== undefined) {
      data.capacidadeL = this.validarCapacidade(body.capacidade_l);
      temAlteracoes = true;
    }

    const novoAviso =
      body.limiar_aviso !== undefined
        ? this.validarLimiar(body.limiar_aviso, 'limiar_aviso', 1, 99)
        : Number(existente.limiarAviso);

    const novoCritico =
      body.limiar_critico !== undefined
        ? this.validarLimiar(body.limiar_critico, 'limiar_critico', 2, 100)
        : Number(existente.limiarCritico);

    if (body.limiar_aviso !== undefined || body.limiar_critico !== undefined) {
      if (novoCritico <= novoAviso) {
        throw new BadRequestException(
          'limiar_critico tem de ser maior do que limiar_aviso.',
        );
      }
      if (body.limiar_aviso !== undefined) {
        data.limiarAviso = novoAviso;
      }
      if (body.limiar_critico !== undefined) {
        data.limiarCritico = novoCritico;
      }
      temAlteracoes = true;
    }

    if (body.ultima_recolha !== undefined) {
      if (body.ultima_recolha === null) {
        data.ultimaRecolha = null;
      } else if (typeof body.ultima_recolha === 'string') {
        const dt = new Date(body.ultima_recolha);
        if (Number.isNaN(dt.getTime())) {
          throw new BadRequestException('ultima_recolha inválida.');
        }
        data.ultimaRecolha = dt;
      } else {
        throw new BadRequestException('ultima_recolha inválida.');
      }
      temAlteracoes = true;
    }

    if (!temAlteracoes) {
      throw new BadRequestException(
        'Pelo menos um campo tem de ser fornecido para atualização.',
      );
    }

    const atualizado = await this.prisma.contentor.update({
      where: { id },
      data,
      include: { sensor: { select: { id: true } } },
    });

    return this.toContentorDto(atualizado);
  }

  async obterDependenciasContentor(
    id: string,
  ): Promise<ContentorDependenciasDto> {
    const contentor = await this.prisma.contentor.findUnique({
      where: { id },
      include: {
        sensor: { select: { id: true } },
        paragens: {
          where: { rota: { estado: { in: ROTAS_ATIVAS } } },
          select: { rotaId: true },
        },
      },
    });

    if (!contentor) {
      throw new NotFoundException('Contentor não encontrado.');
    }

    const rotasAtivas = Array.from(
      new Set(contentor.paragens.map((p) => p.rotaId)),
    ).sort((a, b) => a - b);

    return {
      contentor_id: contentor.id,
      sensor_id: contentor.sensor?.id ?? null,
      rotas_ativas: rotasAtivas,
      pode_remover: rotasAtivas.length === 0,
    };
  }

  async removerContentor(
    id: string,
  ): Promise<{ sensorIdDesassociado: string | null }> {
    return this.prisma.$transaction(async (tx) => {
      const contentor = await tx.contentor.findUnique({
        where: { id },
        include: { sensor: { select: { id: true } } },
      });

      if (!contentor) {
        throw new NotFoundException('Contentor não encontrado.');
      }

      const paragensAtivas = await tx.paragem.count({
        where: {
          contentorId: id,
          rota: { estado: { in: ROTAS_ATIVAS } },
        },
      });
      if (paragensAtivas > 0) {
        throw new ConflictException(
          'Não é possível remover o contentor porque pertence a uma rota ativa.',
        );
      }

      const paragensHistoricas = await tx.paragem.count({
        where: { contentorId: id },
      });
      if (paragensHistoricas > 0) {
        throw new ConflictException(
          'Não é possível remover o contentor porque possui histórico de paragens/recolhas.',
        );
      }

      const sensorIdDesassociado = contentor.sensor?.id ?? null;
      if (sensorIdDesassociado) {
        await tx.sensor.update({
          where: { id: sensorIdDesassociado },
          data: { contentorId: null },
        });
      }

      await tx.contentor.delete({ where: { id } });

      return { sensorIdDesassociado };
    });
  }

  // =========================================================================
  // SENSORES
  // =========================================================================

  async listarSensores(filtros: {
    estado?: string;
    contentor_id?: string;
    page?: string;
    limit?: string;
  }): Promise<PaginaDto<SensorDto>> {
    const { page, limit, skip } = this.parsePaginacao(
      filtros.page,
      filtros.limit,
    );

    const where: Prisma.SensorWhereInput = {};
    if (filtros.estado !== undefined && filtros.estado !== '') {
      if (
        filtros.estado !== SensorEstado.FUNCIONAL &&
        filtros.estado !== SensorEstado.AVARIADO
      ) {
        throw new BadRequestException('Estado de sensor inválido.');
      }
      where.estado = filtros.estado;
    }

    if (
      filtros.contentor_id !== undefined &&
      filtros.contentor_id.trim() !== ''
    ) {
      where.contentorId = filtros.contentor_id.trim();
    }

    const [total, registos] = await Promise.all([
      this.prisma.sensor.count({ where }),
      this.prisma.sensor.findMany({
        where,
        orderBy: { id: 'asc' },
        skip,
        take: limit,
      }),
    ]);

    return {
      items: registos.map((s) => this.toSensorDto(s)),
      page,
      limit,
      total,
    };
  }

  async obterSensor(id: string): Promise<SensorDto> {
    const sensor = await this.prisma.sensor.findUnique({ where: { id } });
    if (!sensor) {
      throw new NotFoundException('Sensor não encontrado.');
    }
    return this.toSensorDto(sensor);
  }

  async criarSensor(body: Partial<SensorCreateDto>): Promise<SensorDto> {
    if (!body || typeof body !== 'object') {
      throw new BadRequestException('Corpo do pedido inválido.');
    }

    const id = this.validarIdentificador(body.id, 'id');
    let contentorId: string | null = null;
    let associadoEm: Date | null = null;

    if (body.contentor_id !== undefined && body.contentor_id !== null) {
      contentorId = this.validarIdentificador(
        body.contentor_id,
        'contentor_id',
      );
      const contentor = await this.prisma.contentor.findUnique({
        where: { id: contentorId },
        include: { sensor: { select: { id: true } } },
      });
      if (!contentor) {
        throw new NotFoundException('Contentor de destino não encontrado.');
      }
      if (contentor.sensor) {
        throw new ConflictException(
          'O contentor indicado já possui um sensor associado.',
        );
      }
      associadoEm = new Date();
    }

    try {
      const criado = await this.prisma.sensor.create({
        data: {
          id,
          tipo: SensorTipo.VOLUME,
          contentorId,
          estado: SensorEstado.FUNCIONAL,
          associadoEm,
        },
      });
      return this.toSensorDto(criado);
    } catch (err) {
      if (isPrismaErrorCode(err, 'P2002')) {
        throw new ConflictException(
          'Sensor já registado ou contentor já ocupado.',
        );
      }
      throw err;
    }
  }

  async atualizarSensor(
    id: string,
    body: Partial<SensorPatchDto>,
  ): Promise<{ sensor: SensorDto; contentorAnteriorId: string | null }> {
    if (!body || typeof body !== 'object') {
      throw new BadRequestException('Corpo do pedido inválido.');
    }

    const existente = await this.prisma.sensor.findUnique({ where: { id } });
    if (!existente) {
      throw new NotFoundException('Sensor não encontrado.');
    }

    const data: Prisma.SensorUpdateInput = {};
    let temAlteracoes = false;

    if (body.estado !== undefined) {
      if (
        body.estado !== SensorEstado.FUNCIONAL &&
        body.estado !== SensorEstado.AVARIADO
      ) {
        throw new BadRequestException('Estado de sensor inválido.');
      }
      data.estado = body.estado;
      temAlteracoes = true;
    }

    if (body.contentor_id !== undefined) {
      if (body.contentor_id === null) {
        if (existente.contentorId !== null) {
          data.contentor = { disconnect: true };
          data.associadoEm = null;
        }
      } else {
        const novoContentorId = this.validarIdentificador(
          body.contentor_id,
          'contentor_id',
        );
        const contentor = await this.prisma.contentor.findUnique({
          where: { id: novoContentorId },
          include: { sensor: { select: { id: true } } },
        });
        if (!contentor) {
          throw new NotFoundException('Contentor de destino não encontrado.');
        }
        if (contentor.sensor && contentor.sensor.id !== id) {
          throw new ConflictException(
            'O contentor indicado já possui outro sensor associado.',
          );
        }
        if (existente.contentorId !== novoContentorId) {
          data.contentor = { connect: { id: novoContentorId } };
          data.associadoEm = new Date();
        }
      }
      temAlteracoes = true;
    }

    if (!temAlteracoes) {
      throw new BadRequestException(
        'Pelo menos um campo tem de ser fornecido para atualização.',
      );
    }

    try {
      const atualizado = await this.prisma.sensor.update({
        where: { id },
        data,
      });
      return {
        sensor: this.toSensorDto(atualizado),
        contentorAnteriorId: existente.contentorId,
      };
    } catch (err) {
      if (isPrismaErrorCode(err, 'P2002')) {
        throw new ConflictException(
          'O contentor indicado já possui outro sensor associado.',
        );
      }
      throw err;
    }
  }

  async removerSensor(
    id: string,
  ): Promise<{ contentorAnteriorId: string | null }> {
    const existente = await this.prisma.sensor.findUnique({ where: { id } });
    if (!existente) {
      throw new NotFoundException('Sensor não encontrado.');
    }

    const calibracoes = await this.prisma.calibracao.count({
      where: { sensorId: id },
    });
    if (calibracoes > 0) {
      throw new ConflictException(
        'Não é possível remover o sensor porque possui calibrações registadas.',
      );
    }

    try {
      await this.prisma.sensor.delete({ where: { id } });
      return { contentorAnteriorId: existente.contentorId };
    } catch (err) {
      if (isPrismaErrorCode(err, 'P2003')) {
        throw new ConflictException(
          'Não é possível remover o sensor devido a registos históricos associados.',
        );
      }
      throw err;
    }
  }

  // =========================================================================
  // HELPERS DE VALIDAÇÃO E CONVERSÃO
  // =========================================================================

  private parsePaginacao(
    rawPage?: string,
    rawLimit?: string,
  ): { page: number; limit: number; skip: number } {
    const page = rawPage === undefined ? 1 : Number(rawPage);
    const limit = rawLimit === undefined ? 20 : Number(rawLimit);

    if (!Number.isInteger(page) || page < 1) {
      throw new BadRequestException('Parâmetro page inválido.');
    }
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
      throw new BadRequestException('Parâmetro limit inválido (1..100).');
    }

    return { page, limit, skip: (page - 1) * limit };
  }

  async listarCalibracoes(sensorId: string): Promise<CalibracaoDto[]> {
    await this.obterSensor(sensorId);
    const registos = await this.prisma.calibracao.findMany({
      where: { sensorId },
      include: { tecnico: { select: { nome: true } } },
      orderBy: [{ data: 'desc' }, { id: 'desc' }],
    });
    return registos.map((c) => this.toCalibracaoDto(c));
  }

  async criarCalibracao(
    sensorId: string,
    body: Partial<CalibracaoCreateDto>,
  ): Promise<CalibracaoDto> {
    if (!body || typeof body !== 'object') {
      throw new BadRequestException('Corpo do pedido inválido.');
    }

    // ISO date-time only (contract): Date() alone would accept '2026' or '1'.
    const iso =
      typeof body.data === 'string' &&
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(body.data);
    const data = new Date(iso ? (body.data as string) : Number.NaN);
    if (Number.isNaN(data.getTime())) {
      throw new BadRequestException('Campo data inválido.');
    }
    const leituraReferencia = this.validarIntervalo(
      body.leitura_referencia,
      'leitura_referencia',
      0,
      100,
    );
    const correcaoPp = this.validarIntervalo(
      body.correcao_pp,
      'correcao_pp',
      -100,
      100,
    );
    if (
      body.observacoes !== undefined &&
      body.observacoes !== null &&
      typeof body.observacoes !== 'string'
    ) {
      throw new BadRequestException('Campo observacoes inválido.');
    }
    const novoEstado = body.novo_estado ?? SensorEstado.FUNCIONAL;
    if (
      novoEstado !== SensorEstado.FUNCIONAL &&
      novoEstado !== SensorEstado.AVARIADO
    ) {
      throw new BadRequestException('Estado de sensor inválido.');
    }
    const tecnicoId = body.tecnico_id;
    if (
      typeof tecnicoId !== 'number' ||
      !Number.isInteger(tecnicoId) ||
      tecnicoId <= 0
    ) {
      throw new BadRequestException('Campo tecnico_id inválido.');
    }

    await this.obterSensor(sensorId);

    try {
      const [criada] = await this.prisma.$transaction([
        this.prisma.calibracao.create({
          data: {
            sensorId,
            tecnicoId,
            data,
            leituraReferencia,
            correcaoPp,
            observacoes: body.observacoes ?? null,
            novoEstado,
          },
          include: { tecnico: { select: { nome: true } } },
        }),
        this.prisma.sensor.update({
          where: { id: sensorId },
          data: { ultimaCalibracao: data, estado: novoEstado },
        }),
      ]);
      return this.toCalibracaoDto(criada);
    } catch (err) {
      if (isPrismaErrorCode(err, 'P2003')) {
        throw new BadRequestException('Técnico não encontrado.');
      }
      throw err;
    }
  }

  private validarIntervalo(
    valor: unknown,
    campo: string,
    min: number,
    max: number,
  ): number {
    if (typeof valor !== 'number' || !(valor >= min && valor <= max)) {
      throw new BadRequestException(
        `Campo ${campo} obrigatório (entre ${min} e ${max}).`,
      );
    }
    return valor;
  }

  private toCalibracaoDto(
    c: Calibracao & { tecnico: { nome: string } },
  ): CalibracaoDto {
    return {
      id: c.id,
      sensor_id: c.sensorId,
      tecnico_id: c.tecnicoId,
      tecnico_nome: c.tecnico.nome,
      data: c.data.toISOString(),
      leitura_referencia: Number(c.leituraReferencia),
      correcao_pp: Number(c.correcaoPp),
      observacoes: c.observacoes,
      novo_estado: c.novoEstado,
    };
  }

  private validarIdentificador(valor: unknown, campo: string): string {
    if (
      typeof valor !== 'string' ||
      !valor.trim() ||
      valor.trim().length > 30
    ) {
      throw new BadRequestException(
        `Campo ${campo} obrigatório (máx. 30 caracteres).`,
      );
    }
    return valor.trim();
  }

  private validarTextoObrigatorio(
    valor: unknown,
    campo: string,
    maxLen: number,
  ): string {
    if (
      typeof valor !== 'string' ||
      !valor.trim() ||
      valor.trim().length > maxLen
    ) {
      throw new BadRequestException(
        `Campo ${campo} obrigatório (máx. ${maxLen} caracteres).`,
      );
    }
    return valor.trim();
  }

  private validarLocalizacao(valor: unknown): [number, number] {
    if (!Array.isArray(valor) || valor.length !== 2) {
      throw new BadRequestException(
        'localizacao deve ser um par [latitude, longitude].',
      );
    }
    const lat = Number(valor[0]);
    const lng = Number(valor[1]);
    if (
      !Number.isFinite(lat) ||
      !Number.isFinite(lng) ||
      lat < -90 ||
      lat > 90 ||
      lng < -180 ||
      lng > 180
    ) {
      throw new BadRequestException('Coordenadas WGS84 inválidas.');
    }
    return [lat, lng];
  }

  private validarCapacidade(valor: unknown): number {
    const n = Number(valor);
    if (!Number.isFinite(n) || n <= 0) {
      throw new BadRequestException('capacidade_l deve ser maior que 0.');
    }
    return n;
  }

  private validarLimiar(
    valor: unknown,
    campo: string,
    min: number,
    max: number,
  ): number {
    const n = Number(valor);
    if (!Number.isFinite(n) || n < min || n > max) {
      throw new BadRequestException(
        `${campo} deve estar entre ${min} e ${max}.`,
      );
    }
    return n;
  }

  private toContentorDto(c: ContentorComSensor): ContentorDto {
    return {
      id: c.id,
      zona: c.zona,
      localizacao: [Number(c.latitude), Number(c.longitude)],
      capacidade_l: Number(c.capacidadeL),
      limiar_aviso: Number(c.limiarAviso),
      limiar_critico: Number(c.limiarCritico),
      ultima_recolha: c.ultimaRecolha ? c.ultimaRecolha.toISOString() : null,
      sensor_id: c.sensor?.id ?? null,
    };
  }

  private toSensorDto(s: Sensor): SensorDto {
    return {
      id: s.id,
      tipo: s.tipo,
      contentor_id: s.contentorId,
      estado: s.estado,
      ultima_comunicacao: null,
      ultima_calibracao: s.ultimaCalibracao
        ? s.ultimaCalibracao.toISOString()
        : null,
      associado_em: s.associadoEm ? s.associadoEm.toISOString() : null,
    };
  }
}
