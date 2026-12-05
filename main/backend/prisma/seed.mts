import 'dotenv/config';
import { PrismaClient, Role, SensorEstado, SensorTipo } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';

const adapter = new PrismaPg({
  connectionString: process.env.DATABASE_URL!,
});
const prisma = new PrismaClient({ adapter });

async function main() {
  const empresa = await prisma.empresa.upsert({
    where: { nome: 'EcoAçores Recolha Lda.' },
    update: {},
    create: {
      nome: 'EcoAçores Recolha Lda.',
    },
  });

  // shortcut: same fake bcrypt hash for every user, nobody can log in; replace when auth lands (KAN-26).
  const passwordHashPlaceholder =
    '$2b$10$CwTycUXWue0Thq9StjUM0uJ8.1m4n9x8Z2Q7V6Y5X4W3V2U1T0S9R';

  const utilizadores = [
    {
      nome: 'Administrador TrashCanned',
      email: 'admin@trashcanned.pt',
      role: Role.ADMIN,
      empresaId: null,
    },
    {
      nome: 'Supervisor Operacional',
      email: 'supervisor@trashcanned.pt',
      role: Role.SUPERVISOR,
      empresaId: null,
    },
    {
      nome: 'Operador de Recolha',
      email: 'operador@trashcanned.pt',
      role: Role.OPERADOR,
      empresaId: empresa.id,
    },
    {
      nome: 'Técnico de Manutenção',
      email: 'tecnico@trashcanned.pt',
      role: Role.TECNICO,
      empresaId: null,
    },
  ];

  for (const u of utilizadores) {
    await prisma.utilizador.upsert({
      where: { email: u.email },
      update: { nome: u.nome, role: u.role, empresaId: u.empresaId },
      create: {
        nome: u.nome,
        email: u.email,
        passwordHash: passwordHashPlaceholder,
        role: u.role,
        ativo: true,
        empresaId: u.empresaId,
      },
    });
  }

  const contentoresAzores = [
    {
      id: 'Dumpster_01',
      sensorId: 'SNS-SIM-001',
      zona: 'Ponta Delgada - Portas da Cidade',
      latitude: 37.739612,
      longitude: -25.668739,
      capacidadeL: 1100.0,
    },
    {
      id: 'Dumpster_02',
      sensorId: 'SNS-SIM-002',
      zona: 'Ponta Delgada - Avenida Infante D. Henrique',
      latitude: 37.73845,
      longitude: -25.66412,
      capacidadeL: 1100.0,
    },
    {
      id: 'Dumpster_03',
      sensorId: 'SNS-SIM-003',
      zona: 'Lagoa - Zona Balnear',
      latitude: 37.74389,
      longitude: -25.57314,
      capacidadeL: 800.0,
    },
  ];

  // Databases seeded before KAN-27 hold Sensor_01..03 on the same containers (unique contentor_id); free them first.
  const antigos = ['Sensor_01', 'Sensor_02', 'Sensor_03'];
  await prisma.copiaContentor.updateMany({
    where: { sensorId: { in: antigos } },
    data: { sensorId: null },
  });
  await prisma.sensor.updateMany({
    where: { id: { in: antigos } },
    data: { contentorId: null },
  });

  // Fixed past date so simulator readings are never "before the association" (KAN-27).
  const associadoEm = new Date('2026-01-01T00:00:00Z');

  for (const c of contentoresAzores) {
    await prisma.contentor.upsert({
      where: { id: c.id },
      update: {
        zona: c.zona,
        latitude: c.latitude,
        longitude: c.longitude,
        capacidadeL: c.capacidadeL,
      },
      create: {
        id: c.id,
        zona: c.zona,
        latitude: c.latitude,
        longitude: c.longitude,
        capacidadeL: c.capacidadeL,
        limiarAviso: 80.0,
        limiarCritico: 95.0,
      },
    });

    await prisma.sensor.upsert({
      where: { id: c.sensorId },
      update: { contentorId: c.id, associadoEm },
      create: {
        id: c.sensorId,
        tipo: SensorTipo.VOLUME,
        contentorId: c.id,
        associadoEm,
        estado: SensorEstado.FUNCIONAL,
      },
    });

    await prisma.copiaContentor.upsert({
      where: { contentorId: c.id },
      update: {
        sensorId: c.sensorId,
        sensorAssociadoEm: associadoEm,
        zona: c.zona,
        latitude: c.latitude,
        longitude: c.longitude,
      },
      create: {
        contentorId: c.id,
        sensorId: c.sensorId,
        sensorAssociadoEm: associadoEm,
        zona: c.zona,
        latitude: c.latitude,
        longitude: c.longitude,
        limiarAviso: 80.0,
        limiarCritico: 95.0,
        nivelAtual: 0,
      },
    });
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });