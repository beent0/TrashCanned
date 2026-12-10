// Added sensors survive restarts (KAN-113): one small JSON file, written atomically because it holds MQTT passwords.
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

// Missing file is normal; a corrupt one is reported but must not stop the environment sensors from starting.
export function lerSensores(ficheiro, erro = console.error) {
  let texto;
  try {
    texto = readFileSync(ficheiro, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return [];
    erro(`${ficheiro}: não foi possível ler os sensores guardados: ${err.message}`);
    return [];
  }
  try {
    const lista = JSON.parse(texto);
    if (!Array.isArray(lista)) throw new Error('não é uma lista');
    return lista;
  } catch (err) {
    erro(`${ficheiro}: sensores guardados inválidos, ignorados: ${err.message}`);
    return [];
  }
}

export function guardarSensores(ficheiro, lista) {
  mkdirSync(dirname(ficheiro), { recursive: true });
  const temp = `${ficheiro}.tmp`;
  rmSync(temp, { force: true }); // mode only applies on create, so a leftover temp must go first
  writeFileSync(temp, JSON.stringify(lista, null, 2), { mode: 0o600 });
  renameSync(temp, ficheiro);
}
