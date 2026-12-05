#requires -Version 5.1
[CmdletBinding()]
param(
    [string]$OutputDirectory = (Join-Path $env:LOCALAPPDATA 'ExpiryManagerBuild')
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (!(Test-Path -LiteralPath $compiler -PathType Leaf)) {
    throw 'The x64 .NET Framework 4.8 C# compiler (csc.exe) is required.'
}

$sdkVersion = '1.0.4370.26'
$sdkHash = '1C0DACAC84B70109B3FD42F90C53A0BA942ABC3A87590D7A4E0CCD86E4A06CF4'
$packageName = "microsoft.web.webview2.$sdkVersion.nupkg"
$sdkUrl = "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/$sdkVersion/$packageName"
$buildRoot = (New-Item -ItemType Directory -Path (Join-Path $env:LOCALAPPDATA 'ExpiryManagerBuild') -Force).FullName
$outputRoot = (New-Item -ItemType Directory -Path $OutputDirectory -Force).FullName
$runId = [Guid]::NewGuid().ToString('N')
$staging = (New-Item -ItemType Directory -Path (Join-Path $buildRoot "staging-$runId")).FullName
$distribution = (New-Item -ItemType Directory -Path (Join-Path $staging 'ExpiryManager')).FullName
$pendingZip = Join-Path $outputRoot "ExpiryManager-Windows-x64-$runId.tmp"
$outputZip = Join-Path $outputRoot 'ExpiryManager-Windows-x64.zip'

try {
    $sdkFile = Join-Path $buildRoot $packageName
    if (!(Test-Path -LiteralPath $sdkFile -PathType Leaf) -or (Get-FileHash -LiteralPath $sdkFile -Algorithm SHA256).Hash -ne $sdkHash) {
        $download = Join-Path $staging $packageName
        Invoke-WebRequest -Uri $sdkUrl -OutFile $download -UseBasicParsing -TimeoutSec 60
        if ((Get-FileHash -LiteralPath $download -Algorithm SHA256).Hash -ne $sdkHash) {
            throw "WebView2 SDK $sdkVersion checksum did not match."
        }
        Move-Item -LiteralPath $download -Destination $sdkFile -Force
    }

    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $redistributables = [ordered]@{
        'lib/net462/Microsoft.Web.WebView2.Core.dll' = 'Microsoft.Web.WebView2.Core.dll'
        'lib/net462/Microsoft.Web.WebView2.WinForms.dll' = 'Microsoft.Web.WebView2.WinForms.dll'
        'build/native/x64/WebView2Loader.dll' = 'WebView2Loader.dll'
        'LICENSE.txt' = 'Microsoft.Web.WebView2.LICENSE.txt'
        'NOTICE.txt' = 'Microsoft.Web.WebView2.NOTICE.txt'
    }
    $sdk = [IO.Compression.ZipFile]::OpenRead($sdkFile)
    try {
        foreach ($entryName in $redistributables.Keys) {
            $entry = $sdk.GetEntry($entryName)
            if ($null -eq $entry) {
                throw "WebView2 SDK package is missing $entryName."
            }
            [IO.Compression.ZipFileExtensions]::ExtractToFile($entry, (Join-Path $distribution $redistributables[$entryName]))
        }
    }
    finally {
        $sdk.Dispose()
    }

    $compilerArgs = @('/nologo', '/utf8output', '/codepage:65001', '/langversion:5', '/platform:x64', '/warnaserror+', '/optimize+')
    $policy = Join-Path $PSScriptRoot 'HostPolicy.cs'
    $tones = Join-Path $PSScriptRoot 'AlertTones.cs'
    $testSource = Join-Path $PSScriptRoot 'HostPolicy.Tests.cs'
    $testExe = Join-Path $staging 'HostPolicy.Tests.exe'
    & $compiler @compilerArgs /target:exe "/out:$testExe" /reference:System.Web.Extensions.dll $policy $tones $testSource
    if ($LASTEXITCODE -ne 0) { throw "Host test compilation failed with exit code $LASTEXITCODE." }
    & $testExe
    if ($LASTEXITCODE -ne 0) { throw "Host tests failed with exit code $LASTEXITCODE." }

    $exe = Join-Path $distribution 'ExpiryManager.exe'
    $viewCore = Join-Path $distribution 'Microsoft.Web.WebView2.Core.dll'
    $viewWinForms = Join-Path $distribution 'Microsoft.Web.WebView2.WinForms.dll'
    $manifest = Join-Path $PSScriptRoot 'ExpiryManager.manifest'
    $hostSource = Join-Path $PSScriptRoot 'ExpiryManager.cs'
    $localCatalog = Join-Path $PSScriptRoot 'LocalDrugCatalog.cs'
    $startup = Join-Path $PSScriptRoot 'DesktopStartup.cs'
    $embedded = Join-Path $PSScriptRoot 'EmbeddedHost.cs'
    & $compiler @compilerArgs /target:winexe "/out:$exe" "/win32manifest:$manifest" /reference:System.Drawing.dll /reference:System.Windows.Forms.dll /reference:System.Web.Extensions.dll /reference:System.IO.Compression.dll /reference:System.IO.Compression.FileSystem.dll "/reference:$viewCore" "/reference:$viewWinForms" $policy $tones $hostSource $localCatalog $startup $embedded
    if ($LASTEXITCODE -ne 0) { throw "Windows app compilation failed with exit code $LASTEXITCODE." }

    $catalogRoot = Join-Path (Split-Path -Parent $PSScriptRoot) 'catalog'
    $shards = @(Get-ChildItem -LiteralPath $catalogRoot -File -Filter '*.json' | Where-Object { $_.Name -cmatch '\A[0-9]{7}\.json\z' } | Sort-Object Name)
    if ($shards.Count -eq 0) { throw 'No drug catalog JSON shards found.' }
    $catalogZip = Join-Path $distribution 'DrugCatalog.zip'
    $catalog = [IO.Compression.ZipFile]::Open($catalogZip, [IO.Compression.ZipArchiveMode]::Create)
    try {
        foreach ($shard in $shards) {
            [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($catalog, $shard.FullName, $shard.Name, [IO.Compression.CompressionLevel]::Optimal)
        }
    }
    finally {
        $catalog.Dispose()
    }

    Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'ExpiryManager.exe.config') -Destination $distribution
    $readme = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'GettingStarted.txt'))
    [IO.File]::WriteAllText((Join-Path $distribution 'GettingStarted.txt'), $readme, [Text.UTF8Encoding]::new($true))
    [IO.Compression.ZipFile]::CreateFromDirectory($distribution, $pendingZip, [IO.Compression.CompressionLevel]::Optimal, $true)
    Move-Item -LiteralPath $pendingZip -Destination $outputZip -Force
    Get-Item -LiteralPath $outputZip
}
finally {
    if (Test-Path -LiteralPath $pendingZip -PathType Leaf) {
        Remove-Item -LiteralPath $pendingZip -Force
    }
    $resolvedStaging = (Resolve-Path -LiteralPath $staging).ProviderPath
    if ([IO.Directory]::GetParent($resolvedStaging).FullName -eq $buildRoot) {
        Remove-Item -LiteralPath $resolvedStaging -Recurse -Force
    }
}
