import fs from 'node:fs';
import { backupDatabase, DEFAULT_DB_PATH, openDatabase } from './connection.js';
import { seedDemoDataWithRealCatalog, seedRealCatalog } from './catalog.js';

const command = process.argv[2] || 'init';

async function main() {
  const dbPath = process.env.DB_PATH || DEFAULT_DB_PATH;

  if (command === 'reset') {
    for (const suffix of ['', '-wal', '-shm']) {
      const target = `${dbPath}${suffix}`;
      if (fs.existsSync(target)) {
        fs.unlinkSync(target);
      }
    }
    const db = openDatabase(dbPath);
    const result = seedDemoDataWithRealCatalog(db);
    db.close();
    console.log('Base de datos reiniciada y poblada:', { dbPath, ...result });
    return;
  }

  const db = openDatabase(dbPath);

  if (command === 'init') {
    const productsCount = seedRealCatalog(db);
    console.log('Esquema SQLite y catálogo inicializados correctamente en:', { dbPath, productsCount });
  } else if (command === 'seed') {
    const result = seedDemoDataWithRealCatalog(db);
    console.log('Datos de prueba con catálogo real listos:', { dbPath, ...result });
  } else if (command === 'backup') {
    const dest = await backupDatabase(db);
    console.log('Respaldo creado en:', dest);
  } else {
    console.error(`Comando desconocido: ${command}. Usa: init | seed | reset | backup`);
    process.exitCode = 1;
  }

  db.close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
