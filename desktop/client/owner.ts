import { execFile } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, win32 } from 'node:path';
import type { Lock } from './local';

export type Owner = { listeners: { address: string; pid: number }[]; path: string; signature: string; signer: string };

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
$handle = [ClimbLoop.Native]::OpenProcess(0x1000, $false, [int]$env:CLIMBLOOP_PID)
$name = New-Object Text.StringBuilder 32768
$size = $name.Capacity
$found = [ClimbLoop.Native]::QueryFullProcessImageName($handle, 0, $name, [ref]$size)
[void][ClimbLoop.Native]::CloseHandle($handle)
if (-not $found) { throw 'No process path' }
$path = $name.ToString()
$sig = Get-AuthenticodeSignature -LiteralPath $path
$signer = if ($sig.SignerCertificate) { $sig.SignerCertificate.GetNameInfo('SimpleName', $false) } else { '' }
ConvertTo-Json -Compress -Depth 3 @{ listeners = $listeners; path = $path; signature = [string]$sig.Status; signer = [string]$signer }
`;

/** Null when the port belongs to the signed League program in this folder, else the reason. */
export function rejectOwner(owner: Owner, { pid }: Lock, folder: string): string | null {
  const expected = win32.join(win32.resolve(folder), 'LeagueClient.exe').toLowerCase();
  if (!owner.listeners.length || owner.listeners.some(l => l.pid !== pid)) return 'the port belongs to another program';
  if (win32.normalize(owner.path).toLowerCase() !== expected) return 'the program is not LeagueClient.exe in the League folder';
  if (owner.signature !== 'Valid' || owner.signer !== 'Riot Games, Inc.') return 'the program is not signed by Riot Games';
  return null;
}

export async function verifyLeague(lock: Lock, folder: string): Promise<void> {
  const system = process.env.SystemRoot ?? 'C:\\Windows';
  const output = await new Promise<string>((resolve, reject) => {
    execFile(join(system, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
      ['-NoProfile', '-NonInteractive', '-Command', SCRIPT],
      { timeout: 20_000, windowsHide: true,
        env: { SystemRoot: system, TEMP: tmpdir(), TMP: tmpdir(),
          CLIMBLOOP_PORT: String(lock.port), CLIMBLOOP_PID: String(lock.pid) } },
      (error, stdout) => error ? reject(new Error('Could not identify the League program')) : resolve(stdout));
  });
  const reason = rejectOwner(JSON.parse(output) as Owner, lock, folder);
  if (reason) throw new Error('Refusing to connect: ' + reason);
}
