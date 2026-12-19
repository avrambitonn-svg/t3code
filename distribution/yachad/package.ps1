param([Parameter(Mandatory=$true)][string]$Web,[Parameter(Mandatory=$true)][string]$Out)
$ErrorActionPreference="Stop"
Add-Type -AssemblyName System.IO.Compression.FileSystem
$root=(Resolve-Path $Web).Path
if(!(Test-Path "$root\index.html") -or !(Test-Path "$root\assets")){throw 'Expected a built web application'}
if(!(Test-Path $Out)){New-Item -ItemType Directory -Path $Out | Out-Null}
$dest=(Resolve-Path $Out).Path
$zip=Join-Path $dest "Yachad-Web.zip"
[IO.Compression.ZipFile]::CreateFromDirectory($root,$zip)
$version=[DateTime]::UtcNow.ToString("yyyyMMddHHmmss")
$body=$version+" "+(Get-FileHash $zip -Algorithm SHA256).Hash
$csp=New-Object Security.Cryptography.CspParameters(24)
$csp.KeyContainerName='Yachad.Release.v1'
$csp.Flags=[Security.Cryptography.CspProviderFlags]::UseNonExportableKey
$rsa=New-Object Security.Cryptography.RSACryptoServiceProvider(3072,$csp)
$public=$rsa.ToXmlString($false)
if((Test-Path "$PSScriptRoot\public.xml") -and [IO.File]::ReadAllText("$PSScriptRoot\public.xml") -ne $public){throw "Signing key does not match pinned public key"}
[IO.File]::WriteAllText("$PSScriptRoot\public.xml",$public)
$signature=$rsa.SignData([Text.Encoding]::ASCII.GetBytes($body),"SHA256")
[IO.File]::WriteAllText("$dest\version",$version)
[IO.File]::WriteAllText("$dest\channel.txt",$body+" "+[Convert]::ToBase64String($signature))
$rsa.Dispose()
Write-Output "Upload Yachad-Web.zip to release yachad-$version before publishing channel.txt on shared-rooms."
