$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$runtime = Join-Path $root 'runtime'
$model = Join-Path $runtime 'model'
New-Item -ItemType Directory -Force -Path $runtime, (Join-Path $model 'onnx') | Out-Null

function Save-Verified([string]$Url, [string]$Destination, [string]$Hash) {
    function FileHash([string]$File) {
        $sha = [System.Security.Cryptography.SHA256]::Create()
        $stream = [System.IO.File]::OpenRead($File)
        try { return [BitConverter]::ToString($sha.ComputeHash($stream)).Replace('-', '') }
        finally { $stream.Dispose(); $sha.Dispose() }
    }
    if ((Test-Path -LiteralPath $Destination) -and (FileHash $Destination) -eq $Hash) { return }
    $temp = "$Destination.download"
    Invoke-WebRequest -Uri $Url -OutFile $temp -TimeoutSec 300
    if ((FileHash $temp) -ne $Hash) { throw "SHA-256 mismatch: $Destination" }
    Move-Item -LiteralPath $temp -Destination $Destination -Force
}

Save-Verified 'https://nodejs.org/dist/v22.15.1/win-x64/node.exe' (Join-Path $runtime 'node.exe') 'B3191CC083480282F1EDAA3324002C320704A00D7564CF1F7C48B610D1C060B6'
