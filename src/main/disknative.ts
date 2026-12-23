/**
 * Maly pomocnik C# dla PowerShell: czytanie surowych bajtow dysku (rozpoznanie systemow plikow Linuxa,
 * kopia tablicy partycji) i proba zablokowania woluminu, zeby wykryc otwarte pliki. Niczego nie zapisuje.
 * Kompilator w Windows PowerShell 5.1 zna tylko C# 5.
 */
export const NATIVE_PS = String.raw`
if (-not ('OmxDisk' -as [type])) {
Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.IO;
using System.Runtime.InteropServices;
using Microsoft.Win32.SafeHandles;
public static class OmxDisk {
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern SafeFileHandle CreateFileW(string n, uint a, uint s, IntPtr p, uint d, uint f, IntPtr t);
  [DllImport("kernel32.dll", SetLastError = true)]
  static extern bool DeviceIoControl(SafeFileHandle h, uint c, IntPtr i, int il, IntPtr o, int ol, out int r, IntPtr v);
  [DllImport("kernel32.dll", SetLastError = true)]
  static extern bool FlushFileBuffers(SafeFileHandle h);
  public static byte[] Read(int disk, long offset, int length) {
    using (SafeFileHandle h = CreateFileW("\\\\.\\PhysicalDrive" + disk, 0x80000000, 3, IntPtr.Zero, 3, 0, IntPtr.Zero)) {
      if (h.IsInvalid) throw new Win32Exception(Marshal.GetLastWin32Error());
      using (FileStream f = new FileStream(h, FileAccess.Read, 4096)) {
        f.Seek(offset, SeekOrigin.Begin);
        byte[] b = new byte[length];
        int n = 0;
        while (n < length) { int k = f.Read(b, n, length - n); if (k <= 0) break; n += k; }
        return b;
      }
    }
  }
  public static bool CanLock(string volume) {
    using (SafeFileHandle h = CreateFileW(volume.TrimEnd('\\'), 0xC0000000, 3, IntPtr.Zero, 3, 0, IntPtr.Zero)) {
      if (h.IsInvalid) return false;
      FlushFileBuffers(h);
      int r;
      return DeviceIoControl(h, 0x00090018, IntPtr.Zero, 0, IntPtr.Zero, 0, out r, IntPtr.Zero);
    }
  }
}
'@
}
`

/** Rozpoznaje system plikow, ktorego Windows nie zna. Zwraca @{ fs; label; free } albo $null. */
export const SNIFF_PS = String.raw`
function Get-OmxFs($disk, $offset) {
  try { $b = [OmxDisk]::Read($disk, $offset, 69632) } catch { return $null }
  $a = [Text.Encoding]::ASCII
  if ($b[1080] -eq 0x53 -and $b[1081] -eq 0xEF) {
    $bs = 1024 * [Math]::Pow(2, [BitConverter]::ToUInt32($b, 1048))
    $compat = [BitConverter]::ToUInt32($b, 1116); $incompat = [BitConverter]::ToUInt32($b, 1120)
    $free = [double][BitConverter]::ToUInt32($b, 1036)
    if ($incompat -band 0x80) { $free += 4294967296.0 * [BitConverter]::ToUInt32($b, 1368) }
    $name = $(if ($incompat -band 0x40) { 'ext4' } elseif ($compat -band 4) { 'ext3' } else { 'ext2' })
    return @{ fs = $name; label = [Text.Encoding]::UTF8.GetString($b, 1144, 16).Trim([char]0); free = [long]($free * $bs) }
  }
  if ($a.GetString($b, 65600, 8) -eq '_BHRfS_M') { return @{ fs = 'btrfs'; label = [Text.Encoding]::UTF8.GetString($b, 65835, 32).Trim([char]0); free = $null } }
  if ($a.GetString($b, 0, 4) -eq 'XFSB') { return @{ fs = 'xfs'; label = $a.GetString($b, 108, 12).Trim([char]0); free = $null } }
  if ($a.GetString($b, 4086, 10) -eq 'SWAPSPACE2') { return @{ fs = 'swap'; label = $a.GetString($b, 1052, 16).Trim([char]0); free = $null } }
  if ($a.GetString($b, 0, 4) -eq 'LUKS') { return @{ fs = 'LUKS'; label = ''; free = $null } }
  return $null
}
`
