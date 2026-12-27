import { execFile } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, win32 } from 'node:path';
import type { Lock } from './local';

export type Owner = { listeners: { address: string; pid: number }[]; path: string; signature: string; signer: string; version?: string };

// Values arrive through the environment, never as script text.
const SCRIPT = `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$listeners = @(Get-NetTCPConnection -State Listen -LocalPort ([int]$env:CLIMBLOOP_PORT) |
  ForEach-Object { @{ address = [string]$_.LocalAddress; pid = [int]$_.OwningProcess } })
# League hides its path from fuller process queries. 0x1000 is the limited-information right.
Add-Type -Namespace ClimbLoop -Name Native -MemberDefinition @'
[DllImport("kernel32.dll")] public static extern IntPtr OpenProcess(uint access, bool inherit, int pid);
[DllImport("kernel32.dll", CharSet = CharSet.Unicode)] public static extern bool QueryFullProcessImageName(IntPtr handle, int flags, System.Text.StringBuilder name, ref int size);
[DllImport("kernel32.dll")] public static extern bool CloseHandle(IntPtr handle);
'@
$target = if ($env:CLIMBLOOP_PID) { [int]$env:CLIMBLOOP_PID } else { $listeners[0].pid }
$handle = [ClimbLoop.Native]::OpenProcess(0x1000, $false, $target)
$name = New-Object Text.StringBuilder 32768
$size = $name.Capacity
$found = [ClimbLoop.Native]::QueryFullProcessImageName($handle, 0, $name, [ref]$size)
[void][ClimbLoop.Native]::CloseHandle($handle)
if (-not $found) { throw 'No process path' }
$path = $name.ToString()
$sig = Get-AuthenticodeSignature -LiteralPath $path
$signer = if ($sig.SignerCertificate) { $sig.SignerCertificate.GetNameInfo('SimpleName', $false) } else { '' }
ConvertTo-Json -Compress -Depth 3 @{ listeners = $listeners; path = $path; signature = [string]$sig.Status; signer = [string]$signer;
  version = [string](Get-Item -LiteralPath $path).VersionInfo.FileVersion }
`;

const CLIENT = 'LeagueClient.exe', GAME = 'Game\\League of Legends.exe';

/** Null when the port belongs to this signed League program in this folder, else the reason. */
export function rejectOwner(owner: Owner, { pid }: Pick<Lock, 'pid'>, folder: string, program = CLIENT): string | null {
  const expected = win32.join(win32.resolve(folder), program).toLowerCase();
  if (!owner.listeners.length || owner.listeners.some(l => l.pid !== pid)) return 'the port belongs to another program';
  if (win32.normalize(owner.path).toLowerCase() !== expected) return `the program is not ${program} in the League folder`;
  if (owner.signature !== 'Valid' || owner.signer !== 'Riot Games, Inc.') return 'the program is not signed by Riot Games';
  return null;
}

async function identify(port: number, pid?: number): Promise<Owner> {
  const system = process.env.SystemRoot ?? 'C:\\Windows';
  const output = await new Promise<string>((resolve, reject) => {
    execFile(join(system, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
      ['-NoProfile', '-NonInteractive', '-Command', SCRIPT],
      { timeout: 20_000, windowsHide: true,
        env: { SystemRoot: system, TEMP: tmpdir(), TMP: tmpdir(),
          CLIMBLOOP_PORT: String(port), CLIMBLOOP_PID: pid === undefined ? '' : String(pid) } },
      (error, stdout) => error ? reject(new Error('Could not identify the League program')) : resolve(stdout));
  });
  return JSON.parse(output) as Owner;
}

export async function verifyLeague(lock: Lock, folder: string): Promise<void> {
  const reason = rejectOwner(await identify(lock.port, lock.pid), lock, folder);
  if (reason) throw new Error('Refusing to connect: ' + reason);
}

/** Checks the running game the same way and returns its build number, such as 16.24.123.4567. */
export async function verifyGame(port: number, folder: string): Promise<string> {
  const owner = await identify(port);
  const reason = rejectOwner(owner, { pid: owner.listeners[0]?.pid ?? 0 }, folder, GAME);
  if (reason) throw new Error('Refusing to connect: ' + reason);
  return owner.version ?? '';
}
