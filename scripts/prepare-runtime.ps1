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
$modelUrl = 'https://huggingface.co/Xenova/paraphrase-multilingual-MiniLM-L12-v2/resolve/2c4055b12046f11709e9df2c122e59ffbdc2f900'
Save-Verified "$modelUrl/config.json" (Join-Path $model 'config.json') '05B570BFF786FAA5C4604152AA16F19F77ED6DFC31E47DD0F3DD987078693AC7'
Save-Verified "$modelUrl/tokenizer.json" (Join-Path $model 'tokenizer.json') 'B60B6B43406A48BF3638526314F3D232D97058BC93472FF2DE930D43686FA441'
Save-Verified "$modelUrl/tokenizer_config.json" (Join-Path $model 'tokenizer_config.json') '3F5961B9AC86288CCCDB97F32FB848D6187C78E1603958C53F3EA1F296B7D8A2'
Save-Verified "$modelUrl/special_tokens_map.json" (Join-Path $model 'special_tokens_map.json') '06E405A36DFE4B9604F484F6A1E619AF1A7F7D09E34A8555EB0B77B66318067F'
Save-Verified "$modelUrl/onnx/model_quantized.onnx" (Join-Path $model 'onnx/model_quantized.onnx') '66FC00F5F29AFCAFF34092E1BDD20008CA3918265A82FB9695A551E510CC4EBC'
