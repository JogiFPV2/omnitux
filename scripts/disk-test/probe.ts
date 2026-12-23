import { writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { NATIVE_PS } from '../../src/main/disknative'
writeFileSync('C:\\probe.ps1', '\uFEFF' + `$ErrorActionPreference='Stop'
${NATIVE_PS}
foreach ($style in 'GPT','MBR') {
$f="C:\\pr$style.vhdx"
Set-Content C:\\pr.txt "create vdisk file=\`"$f\`" maximum=2000 type=expandable\`r\`nselect vdisk file=\`"$f\`"\`r\`nattach vdisk"
diskpart /s C:\\pr.txt | Out-Null
$n=(Get-Disk | ? Location -eq $f).Number
Initialize-Disk $n -PartitionStyle $style
$off=200MB; $size=1GB
function Hsh($t){ $x=@(); foreach($o in 0,1MB,16MB,512MB,($size-1MB)){ $b=[OmxDisk]::Read($n,$off+$o,1MB); $z=0; foreach($i in 0..2047){ if($b[$i*512]-ne 0 -or $b[$i*512+3] -ne 0){$z++}}; $x+=[BitConverter]::ToString([Security.Cryptography.MD5]::Create().ComputeHash($b)).Substring(0,8)+"/$z" }; "$style $t  "+($x -join ' ') }
$p=New-Partition -DiskNumber $n -Offset $off -Size $size; $g=$p.Guid; $ty=$p.GptType
$p|Format-Volume -FileSystem NTFS -Confirm:$false|Out-Null
$p|Add-PartitionAccessPath -AssignDriveLetter
$l=(Get-Partition -DiskNumber $n|? Offset -eq $off).DriveLetter
[IO.File]::WriteAllBytes("\${l}:\\x.bin",(New-Object byte[] 30MB)); Set-Content "\${l}:\\a.txt" 'ala'
Write-VolumeCache $l; Start-Sleep 2; Hsh 'przed'
Get-Partition -DiskNumber $n|? Offset -eq $off|Remove-Partition -Confirm:$false; Hsh 'po Remove'
[OmxDisk]::AddEntry($n,$off,$size,"$(if($ty){$ty}else{[guid]::Empty})","$g",7); Update-Disk $n; Start-Sleep 2; Hsh 'po AddEntry'
Get-Partition -DiskNumber $n|? Offset -eq $off|%{ "$($_.Size) $($_.Guid) $($_|Get-Volume|select -exp FileSystemType) '$($_.DriveLetter)'" }
Get-Partition -DiskNumber $n|? Offset -eq $off|Remove-Partition -Confirm:$false; Hsh 'po Remove 2'
$p=New-Partition -DiskNumber $n -Offset $off -Size $size; Hsh 'po New-Partition'
}
`)
console.log(execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', 'C:\\probe.ps1'], { encoding: 'utf8' }))
