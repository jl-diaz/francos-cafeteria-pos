import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const BACKEND_DIST = path.join(ROOT_DIR, 'backend', 'dist');
const BACKEND_NODE_MODULES = path.join(ROOT_DIR, 'backend', 'node_modules');
const FRONTEND_DIST = path.join(ROOT_DIR, 'frontend', 'dist');
const OUTPUT_ROOT = path.join(ROOT_DIR, 'release-usb', 'Francos-Cafeteria-POS');

function assertExists(targetPath, hint) {
  if (!fs.existsSync(targetPath)) {
    throw new Error(`No existe "${targetPath}". ${hint}`);
  }
}

function writeBatch(filePath, content) {
  const crlf = content.replace(/\r?\n/g, '\r\n');
  fs.writeFileSync(filePath, crlf, 'utf8');
}

function buildIcoFromPng(pngBuffer) {
  const width = pngBuffer.readUInt32BE(16);
  const height = pngBuffer.readUInt32BE(20);
  const header = Buffer.alloc(22);
  header.writeUInt16LE(0, 0); // Reserved
  header.writeUInt16LE(1, 2); // Icon type
  header.writeUInt16LE(1, 4); // Image count
  header.writeUInt8(width >= 256 ? 0 : width, 6);
  header.writeUInt8(height >= 256 ? 0 : height, 7);
  header.writeUInt8(0, 8); // Palette
  header.writeUInt8(0, 9); // Reserved
  header.writeUInt16LE(1, 10); // Color planes
  header.writeUInt16LE(32, 12); // Bits per pixel
  header.writeUInt32LE(pngBuffer.length, 14);
  header.writeUInt32LE(22, 18); // Offset to PNG payload
  return Buffer.concat([header, pngBuffer]);
}

function main() {
  assertExists(BACKEND_DIST, 'Ejecuta primero: npm run build');
  assertExists(FRONTEND_DIST, 'Ejecuta primero: npm run build');
  assertExists(BACKEND_NODE_MODULES, 'Ejecuta primero: npm --prefix backend install');

  console.log('Preparando paquete portable USB en:', OUTPUT_ROOT);
  fs.rmSync(OUTPUT_ROOT, { recursive: true, force: true });
  fs.mkdirSync(OUTPUT_ROOT, { recursive: true });

  // 1. Copy Node runtime matching the compiled better_sqlite3 native binding ABI + app icon
  const runtimeDir = path.join(OUTPUT_ROOT, 'runtime');
  fs.mkdirSync(runtimeDir, { recursive: true });
  const nodeBinName = process.platform === 'win32' ? 'node.exe' : 'node';
  fs.copyFileSync(process.execPath, path.join(runtimeDir, nodeBinName));
  const logoPngPath = path.join(ROOT_DIR, 'frontend', 'public', 'francos-logo.png');
  if (fs.existsSync(logoPngPath)) {
    const icoBuffer = buildIcoFromPng(fs.readFileSync(logoPngPath));
    fs.writeFileSync(path.join(runtimeDir, 'francos.ico'), icoBuffer);
  }

  // 2. Copy compiled backend + production dependencies
  const outBackend = path.join(OUTPUT_ROOT, 'backend');
  fs.mkdirSync(outBackend, { recursive: true });
  fs.cpSync(BACKEND_DIST, path.join(outBackend, 'dist'), { recursive: true });
  fs.copyFileSync(
    path.join(ROOT_DIR, 'backend', 'package.json'),
    path.join(outBackend, 'package.json')
  );
  const backendLock = path.join(ROOT_DIR, 'backend', 'package-lock.json');
  if (fs.existsSync(backendLock)) {
    fs.copyFileSync(backendLock, path.join(outBackend, 'package-lock.json'));
  }

  console.log('Copiando node_modules del backend y podando dependencias de desarrollo...');
  fs.cpSync(BACKEND_NODE_MODULES, path.join(outBackend, 'node_modules'), { recursive: true });

  const pruneResult =
    process.platform === 'win32'
      ? spawnSync('cmd.exe', ['/c', 'npm', 'prune', '--omit=dev', '--offline'], {
          cwd: outBackend,
          encoding: 'utf8',
          windowsHide: true,
        })
      : spawnSync('npm', ['prune', '--omit=dev', '--offline'], {
          cwd: outBackend,
          encoding: 'utf8',
        });
  if (pruneResult.status !== 0) {
    console.warn('Advertencia al podar devDependencies:', pruneResult.stderr || pruneResult.stdout);
  }

  // Ensure data, backups & bin directories exist cleanly (copying bundled cloudflared.exe if present)
  fs.mkdirSync(path.join(outBackend, 'data'), { recursive: true });
  fs.mkdirSync(path.join(outBackend, 'backups'), { recursive: true });
  const srcBinDir = path.join(ROOT_DIR, 'backend', 'bin');
  const outBinDir = path.join(outBackend, 'bin');
  fs.mkdirSync(outBinDir, { recursive: true });
  const cloudflaredBin = path.join(srcBinDir, process.platform === 'win32' ? 'cloudflared.exe' : 'cloudflared');
  if (fs.existsSync(cloudflaredBin)) {
    fs.copyFileSync(cloudflaredBin, path.join(outBinDir, path.basename(cloudflaredBin)));
    console.log('Incluido cloudflared portable en backend/bin/');
  } else {
    console.warn('Aviso: no se encontró cloudflared en backend/bin/. El túnel móvil requerirá instalarlo en la PC.');
  }

  // 3. Copy compiled frontend static bundle
  const outFrontend = path.join(OUTPUT_ROOT, 'frontend');
  fs.mkdirSync(outFrontend, { recursive: true });
  fs.cpSync(FRONTEND_DIST, path.join(outFrontend, 'dist'), { recursive: true });

  // 4. Copy .env.example and create default .env
  fs.copyFileSync(path.join(ROOT_DIR, '.env.example'), path.join(OUTPUT_ROOT, '.env.example'));
  fs.writeFileSync(
    path.join(OUTPUT_ROOT, '.env'),
    [
      '# Configuracion local de Franco\'s Cafeteria POS',
      'PORT=3000',
      'NODE_ENV=production',
      'TZ=America/El_Salvador',
      '# BACKUP_DIR=C:\\Users\\Caja\\Google Drive\\RespaldosFrancosPOS',
      '',
    ].join('\r\n'),
    'utf8'
  );

  // 5. Create double-click Windows launchers
  writeBatch(
    path.join(OUTPUT_ROOT, '1-Iniciar-POS.bat'),
    `@echo off
chcp 65001 >nul
setlocal
set "BASE=%~dp0"
set "NODE_BIN=%BASE%runtime\\node.exe"
if not exist "%NODE_BIN%" set "NODE_BIN=node"

title Franco's Cafeteria POS
cd /d "%BASE%backend"

if not exist "%BASE%backend\\data\\francos-pos.sqlite" (
  echo Inicializando base de datos limpia...
  "%NODE_BIN%" --env-file-if-exists="%BASE%.env" "%BASE%backend\\dist\\db\\cli.js" init
  if errorlevel 1 (
    echo Error al inicializar SQLite.
    pause
    exit /b 1
  )
)

echo Iniciando Franco's Cafeteria POS...
echo Esperando a que el servidor quede listo (puede tardar unos segundos desde USB)...
echo NO CIERRES esta ventana mientras uses la caja.
start "" powershell -NoProfile -WindowStyle Hidden -Command "for ($i=0; $i -lt 60; $i++) { try { $r = Invoke-WebRequest -Uri 'http://127.0.0.1:3000/api/health' -UseBasicParsing -TimeoutSec 1; if ($r.StatusCode -eq 200) { $u='http://localhost:3000'; $pf=[Environment]::GetFolderPath('ProgramFiles'); $pf86=[Environment]::GetFolderPath('ProgramFilesX86'); $lad=[Environment]::GetFolderPath('LocalApplicationData'); $prof=Join-Path $lad 'FrancosPOS\\BrowserProfile'; $e=@((Join-Path $pf 'Microsoft\\Edge\\Application\\msedge.exe'),(Join-Path $pf86 'Microsoft\\Edge\\Application\\msedge.exe')) | Where-Object { Test-Path $_ } | Select-Object -First 1; $c=@((Join-Path $pf 'Google\\Chrome\\Application\\chrome.exe'),(Join-Path $pf86 'Google\\Chrome\\Application\\chrome.exe'),(Join-Path $lad 'Google\\Chrome\\Application\\chrome.exe')) | Where-Object { Test-Path $_ } | Select-Object -First 1; $browser = if ($e) { $e } elseif ($c) { $c } else { $null }; if ($browser) { Start-Process $browser -ArgumentList '--app=http://localhost:3000','--start-fullscreen','--no-first-run','--no-default-browser-check',\"--user-data-dir=$prof\" -Wait; try { Invoke-RestMethod -Method Post -Uri 'http://127.0.0.1:3000/api/system/shutdown' -TimeoutSec 3 | Out-Null } catch {} } else { Start-Process $u }; break } } catch {}; Start-Sleep -Milliseconds 500 }"
"%NODE_BIN%" --env-file-if-exists="%BASE%.env" "%BASE%backend\\dist\\index.js"
if errorlevel 1 (
  echo.
  echo El servidor se detuvo con un error. Revisa si el puerto 3000 ya estaba en uso.
  pause
)
`
  );

  writeBatch(
    path.join(OUTPUT_ROOT, '2-Iniciar-POS-Con-Datos-Prueba.bat'),
    `@echo off
chcp 65001 >nul
setlocal
set "BASE=%~dp0"
set "NODE_BIN=%BASE%runtime\\node.exe"
if not exist "%NODE_BIN%" set "NODE_BIN=node"

title Franco's Cafeteria POS (Modo Prueba)
cd /d "%BASE%backend"

if not exist "%BASE%backend\\data\\francos-pos.sqlite" (
  echo Cargando menu y familias de prueba...
  "%NODE_BIN%" --env-file-if-exists="%BASE%.env" "%BASE%backend\\dist\\db\\cli.js" seed
  if errorlevel 1 (
    echo Error al poblar datos de prueba.
    pause
    exit /b 1
  )
) else (
  echo Ya existe una base de datos en backend\\data\\francos-pos.sqlite. Usando datos existentes.
)

echo Iniciando Franco's Cafeteria POS...
echo Esperando a que el servidor quede listo (puede tardar unos segundos desde USB)...
echo NO CIERRES esta ventana mientras uses la caja.
start "" powershell -NoProfile -WindowStyle Hidden -Command "for ($i=0; $i -lt 60; $i++) { try { $r = Invoke-WebRequest -Uri 'http://127.0.0.1:3000/api/health' -UseBasicParsing -TimeoutSec 1; if ($r.StatusCode -eq 200) { $u='http://localhost:3000'; $pf=[Environment]::GetFolderPath('ProgramFiles'); $pf86=[Environment]::GetFolderPath('ProgramFilesX86'); $lad=[Environment]::GetFolderPath('LocalApplicationData'); $prof=Join-Path $lad 'FrancosPOS\\BrowserProfile'; $e=@((Join-Path $pf 'Microsoft\\Edge\\Application\\msedge.exe'),(Join-Path $pf86 'Microsoft\\Edge\\Application\\msedge.exe')) | Where-Object { Test-Path $_ } | Select-Object -First 1; $c=@((Join-Path $pf 'Google\\Chrome\\Application\\chrome.exe'),(Join-Path $pf86 'Google\\Chrome\\Application\\chrome.exe'),(Join-Path $lad 'Google\\Chrome\\Application\\chrome.exe')) | Where-Object { Test-Path $_ } | Select-Object -First 1; $browser = if ($e) { $e } elseif ($c) { $c } else { $null }; if ($browser) { Start-Process $browser -ArgumentList '--app=http://localhost:3000','--start-fullscreen','--no-first-run','--no-default-browser-check',\"--user-data-dir=$prof\" -Wait; try { Invoke-RestMethod -Method Post -Uri 'http://127.0.0.1:3000/api/system/shutdown' -TimeoutSec 3 | Out-Null } catch {} } else { Start-Process $u }; break } } catch {}; Start-Sleep -Milliseconds 500 }"
"%NODE_BIN%" --env-file-if-exists="%BASE%.env" "%BASE%backend\\dist\\index.js"
if errorlevel 1 (
  echo.
  echo El servidor se detuvo con un error. Revisa si el puerto 3000 ya estaba en uso.
  pause
)
`
  );

  writeBatch(
    path.join(OUTPUT_ROOT, '3-Respaldar-BD.bat'),
    `@echo off
chcp 65001 >nul
setlocal
set "BASE=%~dp0"
set "NODE_BIN=%BASE%runtime\\node.exe"
if not exist "%NODE_BIN%" set "NODE_BIN=node"

cd /d "%BASE%backend"
"%NODE_BIN%" --env-file-if-exists="%BASE%.env" "%BASE%backend\\dist\\db\\cli.js" backup
pause
`
  );

  writeBatch(
    path.join(OUTPUT_ROOT, '4-Copiar-al-PC-y-Crear-Acceso-Directo.bat'),
    `@echo off
chcp 65001 >nul
setlocal
set "SRC=%~dp0"
if "%SRC:~-1%"=="\\" set "SRC=%SRC:~0,-1%"
set "DEST=C:\\FrancosPOS"

echo Copiando Franco's Cafeteria POS a %DEST% (instalacion limpia sin datos de prueba)...
robocopy "%SRC%" "%DEST%" /E /XD "%SRC%\\backend\\data" "%SRC%\\backend\\backups" /R:1 /W:1 /NFL /NDL /NJH /NJS >nul
if %errorlevel% GEQ 8 (
  echo Error al copiar archivos a %DEST%. Verifica permisos de administrador.
  pause
  exit /b 1
)

if not exist "%DEST%\\backend\\data" mkdir "%DEST%\\backend\\data"
if not exist "%DEST%\\backend\\backups" mkdir "%DEST%\\backend\\backups"

powershell -NoProfile -ExecutionPolicy Bypass -Command "$ws = New-Object -ComObject WScript.Shell; $desktop = [Environment]::GetFolderPath('Desktop'); $sc = $ws.CreateShortcut((Join-Path $desktop 'Francos Cafeteria POS.lnk')); $sc.TargetPath = '%DEST%\\1-Iniciar-POS.bat'; $sc.WorkingDirectory = '%DEST%'; $sc.Description = 'Abrir Franco''s Cafeteria POS'; if (Test-Path '%DEST%\\runtime\\francos.ico') { $sc.IconLocation = '%DEST%\\runtime\\francos.ico,0' }; $sc.WindowStyle = 7; $sc.Save()"
echo.
echo Listo! Se instalo limpio en %DEST% y se creo el acceso directo en el Escritorio.
echo De aqui en adelante abre el acceso directo del Escritorio (o 1-Iniciar-POS.bat).
pause
`
  );

  fs.writeFileSync(
    path.join(OUTPUT_ROOT, 'LEEME-USB.txt'),
    [
      "FRANCO'S CAFETERIA Y CATERING - PAQUETE PORTABLE USB",
      '====================================================',
      '',
      '1. COMO PROBAR DIRECTO DESDE LA USB:',
      '   - Conecta la USB en la Mini PC (Windows 64-bit).',
      '   - Haz doble clic en "2-Iniciar-POS-Con-Datos-Prueba.bat".',
      '   - No necesitas instalar Node.js ni internet: se abrira automaticamente',
      '     http://localhost:3000 con 15 productos, 3 familias y ordenes de ejemplo.',
      '   - PIN inicial de Administrador: 1234 (cambialo en Reportes -> Cambiar PIN).',
      '',
      '2. COMO DEJARLO INSTALADO EN EL DISCO DE LA MINI PC:',
      '   - Haz doble clic en "4-Copiar-al-PC-y-Crear-Acceso-Directo.bat".',
      '   - Se instalara LIMPIO (sin los datos de prueba de la USB) en C:\\FrancosPOS',
      '     y creara el acceso directo "Francos Cafeteria POS" en el Escritorio.',
      '   - De ahi en adelante usa siempre ese acceso directo (o 1-Iniciar-POS.bat).',
      '',
      '3. RESPALDOS LOCALES Y EN LA NUBE:',
      '   - Puedes respaldar desde Reportes -> "Respaldar BD Ahora" o ejecutando',
      '     "3-Respaldar-BD.bat".',
      '   - Para sincronizar respaldos en la nube con Google Drive o OneDrive:',
      '     edita el archivo .env y apunta BACKUP_DIR a tu carpeta sincronizada.',
      '',
      '4. TUNEL PARA TELEFONO (WHATSAPP DE SABADOS):',
      '   - cloudflared.exe ya va incluido en backend\\bin\\cloudflared.exe.',
      '   - Entra a Reportes (PIN Admin) -> Acceso desde Telefono:',
      '     * Por Wi-Fi local funciona directo escaneando el QR sin internet.',
      '     * Con internet en la PC, pulsa "Crear Tunel HTTPS" y escanea el QR.',
      '',
    ].join('\r\n'),
    'utf8'
  );

  console.log('Paquete USB generado correctamente en:', OUTPUT_ROOT);
}

main();
