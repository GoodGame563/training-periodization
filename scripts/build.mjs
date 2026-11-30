import { cp, lstat, mkdir, readdir, rm, stat } from 'node:fs/promises';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const output = resolve(projectRoot, 'dist');

function assertInsideRoot(path) {
  const rel = relative(projectRoot, path);
  if (!rel || rel === '..' || rel.startsWith(`..${sep}`) || resolve(projectRoot, rel) !== path) {
    throw new Error(`Путь выходит за корень проекта: ${path}`);
  }
}

async function copyTree(source, destination) {
  const info = await lstat(source);
  if (info.isSymbolicLink()) throw new Error(`Символические ссылки не поддерживаются: ${source}`);
  assertInsideRoot(source);
  if (info.isDirectory()) {
    await mkdir(destination, { recursive: true });
    for (const name of await readdir(source)) await copyTree(join(source, name), join(destination, name));
  } else if (info.isFile()) {
    await mkdir(dirname(destination), { recursive: true });
    await cp(source, destination);
  } else {
    throw new Error(`Необычный тип файла не поддерживается: ${source}`);
  }
}

try {
  const index = join(projectRoot, 'index.html');
  const source = join(projectRoot, 'src');
  if (!(await stat(index).catch(() => null))?.isFile()) throw new Error('Не найден файл index.html в корне проекта.');
  if (!(await stat(source).catch(() => null))?.isDirectory()) throw new Error('Не найдена папка src в корне проекта.');
  assertInsideRoot(output);
  if (relative(projectRoot, output) !== 'dist') throw new Error('Вывод сборки должен быть строго в корне проекта/dist.');
  await rm(output, { recursive: true, force: true });
  await mkdir(output, { recursive: true });
  await copyTree(index, join(output, 'index.html'));
  await copyTree(source, join(output, 'src'));
  const assets = join(projectRoot, 'assets');
  if (await stat(assets).then((s) => s.isDirectory()).catch(() => false)) await copyTree(assets, join(output, 'assets'));
  console.log('Сборка готова: dist/');
} catch (error) {
  console.error(`Сборка не выполнена: ${error.message}`);
  process.exitCode = 1;
}
