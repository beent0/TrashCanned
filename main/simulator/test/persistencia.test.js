import assert from 'node:assert/strict';
import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { lerSensores, guardarSensores } from '../persistencia.js';

async function comDir(fn) {
  const dir = await mkdtemp(join(tmpdir(), 'sim-pers-'));
  try {
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

const lista = [{ sensor_id: 'SNS-9', password: 'p', zona: 'residencial', taxa_pct_h: 4 }];

test('guardar e ler devolve a mesma lista, criando a pasta em falta', () =>
  comDir(async (dir) => {
    const f = join(dir, 'novo', 'sensores.json');
    guardarSensores(f, lista);
    assert.deepEqual(lerSensores(f), lista);
  }));

test('ficheiro em falta dá lista vazia', () =>
  comDir((dir) => assert.deepEqual(lerSensores(join(dir, 'nada.json')), [])));

test('ficheiro corrompido dá lista vazia e regista o erro', () =>
  comDir(async (dir) => {
    const f = join(dir, 's.json');
    await writeFile(f, '{nao é json');
    const erros = [];
    assert.deepEqual(lerSensores(f, (m) => erros.push(m)), []);
    assert.equal(erros.length, 1);
  }));

test('o ficheiro fica com modo 0600', () =>
  comDir(async (dir) => {
    const f = join(dir, 's.json');
    guardarSensores(f, lista);
    assert.equal((await stat(f)).mode & 0o777, 0o600);
  }));

test('um temporário deixado com modo 0644 não afeta o modo final', () =>
  comDir(async (dir) => {
    const f = join(dir, 's.json');
    await writeFile(`${f}.tmp`, 'velho', { mode: 0o644 });
    guardarSensores(f, lista);
    assert.equal((await stat(f)).mode & 0o777, 0o600);
  }));
