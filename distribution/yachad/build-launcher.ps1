param([Parameter(Mandatory=$true)][string]$Out)
$ErrorActionPreference='Stop'
Push-Location $PSScriptRoot
try{
 & "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /target:winexe /codepage:65001 /r:System.IO.Compression.FileSystem.dll /r:System.Windows.Forms.dll /resource:public.xml,public.xml "/out:$Out\Yachad.exe" Yachad.cs Updates.cs
 if($LASTEXITCODE){throw 'Failed to build launcher'}
}finally{Pop-Location}
