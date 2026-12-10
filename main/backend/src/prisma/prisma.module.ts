import { Global, Module } from '@nestjs/common';
import { PrismaService } from './prisma.service';
import { VerificacaoBaseDados } from './verificacao-base-dados';

@Global()
@Module({
  providers: [PrismaService, VerificacaoBaseDados],
  exports: [PrismaService, VerificacaoBaseDados],
})
export class PrismaModule {}
