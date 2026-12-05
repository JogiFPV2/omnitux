/**
 * Wpis w menu startowym UEFI (zmienne Boot#### i BootOrder), skladany w Node i zapisywany z PowerShell.
 * Format EFI_LOAD_OPTION: atrybuty, dlugosc listy sciezek, opis (UTF-16 z zerem), sciezka urzadzenia.
 */

/** GUID w kolejnosci bajtow EFI (pierwsze trzy pola little-endian), tak jak .NET Guid.ToByteArray(). */
export function guidBytes(guid: string): Buffer {
  const h = guid.replace(/[{}-]/g, '')
  if (!/^[0-9a-f]{32}$/i.test(h)) throw new Error(`Nieprawidłowy GUID: ${guid}`)
  const b = Buffer.from(h, 'hex')
  const out = Buffer.alloc(16)
  out.writeUInt32LE(b.readUInt32BE(0), 0)
  out.writeUInt16LE(b.readUInt16BE(4), 4)
  out.writeUInt16LE(b.readUInt16BE(6), 6)
  b.copy(out, 8, 8, 16)
  return out
}

export interface EfiPartitionRef {
  /** Numer partycji na dysku (od 1). */
  number: number
  /** Poczatek i rozmiar w sektorach (LBA). */
  startLba: bigint
  sizeLba: bigint
  /** Unikalny GUID partycji GPT. */
  guid: string
}

/** Sciezka urzadzenia: HD(...) + plik + koniec. */
export function devicePath(part: EfiPartitionRef, file: string): Buffer {
  if (!/^\\[\\A-Za-z0-9._-]+$/.test(file)) throw new Error(`Nieprawidłowa ścieżka pliku EFI: ${file}`)
  const hd = Buffer.alloc(42)
  hd.writeUInt8(4, 0) // MEDIA_DEVICE_PATH
  hd.writeUInt8(1, 1) // HARDDRIVE
  hd.writeUInt16LE(42, 2)
  hd.writeUInt32LE(part.number, 4)
  hd.writeBigUInt64LE(part.startLba, 8)
  hd.writeBigUInt64LE(part.sizeLba, 16)
  guidBytes(part.guid).copy(hd, 24)
  hd.writeUInt8(2, 40) // GPT
  hd.writeUInt8(2, 41) // podpis typu GUID
  const name = Buffer.from(file + '\0', 'utf16le')
  const fp = Buffer.alloc(4 + name.length)
  fp.writeUInt8(4, 0) // MEDIA_DEVICE_PATH
  fp.writeUInt8(4, 1) // FILEPATH
  fp.writeUInt16LE(fp.length, 2)
  name.copy(fp, 4)
  const end = Buffer.from([0x7f, 0xff, 0x04, 0x00])
  return Buffer.concat([hd, fp, end])
}

/** Pelna wartosc zmiennej Boot####. */
export function loadOption(description: string, part: EfiPartitionRef, file: string): Buffer {
  const dp = devicePath(part, file)
  const head = Buffer.alloc(6)
  head.writeUInt32LE(1, 0) // LOAD_OPTION_ACTIVE
  head.writeUInt16LE(dp.length, 4)
  return Buffer.concat([head, Buffer.from(description + '\0', 'utf16le'), dp])
}

/**
 * Skrypt PowerShell: wlacza uprawnienie do zmiennych firmware, szuka wolnego numeru Boot####,
 * zapisuje wpis i dopisuje go NA KONCU BootOrder (Windows zostaje domyslny).
 * Wejscie: zmienna $hex (wartosc Boot####). Wyjscie: "@@BOOT XXXX" albo blad.
 */
export const EFI_PS = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class OmnituxFw {
  [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
  public static extern uint GetFirmwareEnvironmentVariableExW(string name, string guid, byte[] buf, uint size, out uint attr);
  [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
  public static extern bool SetFirmwareEnvironmentVariableExW(string name, string guid, byte[] buf, uint size, uint attr);
  [DllImport("advapi32.dll", SetLastError = true)]
  static extern bool OpenProcessToken(IntPtr h, uint access, out IntPtr token);
  [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
  static extern bool LookupPrivilegeValueW(string sys, string name, out long luid);
  [StructLayout(LayoutKind.Sequential, Pack = 4)]
  struct TokPriv { public int Count; public long Luid; public int Attr; }
  [DllImport("advapi32.dll", SetLastError = true)]
  static extern bool AdjustTokenPrivileges(IntPtr token, bool disableAll, ref TokPriv state, int len, IntPtr prev, IntPtr retLen);
  [DllImport("kernel32.dll")]
  static extern IntPtr GetCurrentProcess();
  public static bool Enable() {
    IntPtr tok; long luid;
    if (!OpenProcessToken(GetCurrentProcess(), 0x28, out tok)) return false;
    if (!LookupPrivilegeValueW(null, "SeSystemEnvironmentPrivilege", out luid)) return false;
    TokPriv tp = new TokPriv { Count = 1, Luid = luid, Attr = 2 };
    return AdjustTokenPrivileges(tok, false, ref tp, 0, IntPtr.Zero, IntPtr.Zero) && Marshal.GetLastWin32Error() == 0;
  }
}
"@
$G = '{8BE4DF61-93CA-11D2-AA0D-00E098032B8C}'
if (-not [OmnituxFw]::Enable()) { throw 'Brak uprawnienia SeSystemEnvironmentPrivilege (uruchom jako administrator).' }
$buf = New-Object byte[] 4096
$attr = 0
$n = [OmnituxFw]::GetFirmwareEnvironmentVariableExW('BootOrder', $G, $buf, 4096, [ref]$attr)
if ($n -eq 0) {
  $e = [Runtime.InteropServices.Marshal]::GetLastWin32Error()
  if ($e -eq 1) { throw 'Ten komputer nie uruchamia się w trybie UEFI. Instalacja na dysk wymaga UEFI.' }
  throw "Nie mogę odczytać BootOrder (błąd $e)."
}
$order = New-Object System.Collections.Generic.List[uint16]
for ($i = 0; $i -lt $n; $i += 2) { $order.Add([BitConverter]::ToUInt16($buf, $i)) }
$val = [byte[]]::new($hex.Length / 2)
for ($i = 0; $i -lt $val.Length; $i++) { $val[$i] = [Convert]::ToByte($hex.Substring($i * 2, 2), 16) }
# Ten sam wpis juz jest? Uzywamy go ponownie.
$id = -1
foreach ($o in $order) {
  $name = 'Boot{0:X4}' -f $o
  $m = [OmnituxFw]::GetFirmwareEnvironmentVariableExW($name, $G, $buf, 4096, [ref]$attr)
  if ($m -eq $val.Length) {
    $same = $true
    for ($i = 0; $i -lt $m; $i++) { if ($buf[$i] -ne $val[$i]) { $same = $false; break } }
    if ($same) { $id = $o; break }
  }
}
if ($id -lt 0) {
  for ($c = 0; $c -lt 0xFFFF; $c++) {
    $name = 'Boot{0:X4}' -f $c
    $m = [OmnituxFw]::GetFirmwareEnvironmentVariableExW($name, $G, $buf, 4096, [ref]$attr)
    if ($m -eq 0 -and [Runtime.InteropServices.Marshal]::GetLastWin32Error() -eq 203) { $id = $c; break }
  }
  if ($id -lt 0) { throw 'Brak wolnego numeru wpisu Boot####.' }
  if (-not [OmnituxFw]::SetFirmwareEnvironmentVariableExW(('Boot{0:X4}' -f $id), $G, $val, $val.Length, 7)) {
    throw ("Nie udało się zapisać wpisu startowego (błąd {0})." -f [Runtime.InteropServices.Marshal]::GetLastWin32Error())
  }
}
if (-not $order.Contains([uint16]$id)) {
  $order.Add([uint16]$id)
  $ob = New-Object byte[] ($order.Count * 2)
  for ($i = 0; $i -lt $order.Count; $i++) { [BitConverter]::GetBytes($order[$i]).CopyTo($ob, $i * 2) }
  if (-not [OmnituxFw]::SetFirmwareEnvironmentVariableExW('BootOrder', $G, $ob, $ob.Length, 7)) {
    throw ("Nie udało się zapisać BootOrder (błąd {0})." -f [Runtime.InteropServices.Marshal]::GetLastWin32Error())
  }
}
Write-Output ('@@BOOT {0:X4}' -f $id)
`
