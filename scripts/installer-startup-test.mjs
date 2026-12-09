import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { globSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

// Compile the actual installer hook with its two registry I/O operations
// redirected to an isolated INI file. Never touch the PC's real Run key.
const source = readFileSync('build/installer.nsh', 'utf8');
const registry = 'HKCU "Software\\Microsoft\\Windows\\CurrentVersion\\Run" "cn.xike.desktop"';
assert.equal(source.split(`ReadRegStr $0 ${registry}`).length, 2);
assert.equal(source.split(`WriteRegStr ${registry}`).length, 2);
const mock = source.replace(`ReadRegStr $0 ${registry}`, 'ReadINIStr $0 "$EXEDIR\\startup.ini" "Run" "cn.xike.desktop"')
  .replace(`WriteRegStr ${registry}`, 'WriteINIStr "$EXEDIR\\startup.ini" "Run" "cn.xike.desktop"');
assert.ok(!/\b(?:Read|Write|Delete)Reg\w*\b/.test(mock));
const directory = resolve('.test-profile/installer-startup');
mkdirSync(directory, { recursive: true });
const installer = join(directory, 'fixture.exe');
const script = join(directory, 'fixture.nsi');
const command = '"C:\\Program Files\\息刻\\息刻.exe" --background';
writeFileSync(script, '\uFEFF' + `
Unicode true
!include "LogicLib.nsh"
!define APP_EXECUTABLE_FILENAME "息刻.exe"
Name "Xike simulated startup migration"
OutFile "${installer}"
RequestExecutionLevel user
SilentInstall silent
${mock}
Section
  StrCpy $INSTDIR "C:\\Program Files\\息刻"
  !insertmacro customInstall
SectionEnd
`);
const compilers = [...globSync('nsis-*/**/Bin/makensis.exe', {
  cwd: join(process.env.LOCALAPPDATA, 'electron-builder', 'Cache'),
})];
assert.ok(compilers.length, 'Build an installer first to populate the NSIS compiler cache.');
const compiler = join(process.env.LOCALAPPDATA, 'electron-builder', 'Cache', compilers[0]);
execFileSync(compiler, ['/V2', script], { windowsHide: true, timeout: 30_000 });
const ini = join(directory, 'startup.ini');
for (const existing of [null, '', '"C:\\old unpacked\\息刻.exe" --background', command]) {
  for (const approval of ['enabled', 'disabled']) {
    writeFileSync(ini, '\uFEFF[Run]\r\n' + (existing === null ? '' : `cn.xike.desktop=${existing}\r\n`)
      + `other-app=leave-alone\r\n[StartupApproved]\r\ncn.xike.desktop=${approval}\r\n`, 'utf16le');
    execFileSync(installer, [], { windowsHide: true, timeout: 10_000 });
    const result = readFileSync(ini, 'utf16le');
    const run = result.split('[StartupApproved]')[0];
    const value = /^cn\.xike\.desktop=(.*)$/m.exec(run)?.[1].trim();
    assert.equal(value, existing ? command : existing === null ? undefined : '');
    assert.ok(result.includes('other-app=leave-alone'));
    assert.ok(result.includes(`[StartupApproved]\r\ncn.xike.desktop=${approval}`));
  }
}
console.log('PASS: 8 compiled NSIS migration cases with simulated registry I/O; no opt-in, quoted Unicode path, unrelated entries and disabled state preserved.');
