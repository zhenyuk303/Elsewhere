[CmdletBinding()]
param(
    [string]$BuildRoot = (Join-Path $PSScriptRoot '.work'),
    [string]$ResumeStage,
    [switch]$SkipInstaller,
    [switch]$SkipPortable
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
if ($env:OS -ne 'Windows_NT' -or ![Environment]::Is64BitOperatingSystem) { throw 'Windows x64 is required.' }

function Invoke-Checked([string]$Program, [string[]]$Arguments) {
    & $Program @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$Program failed with exit code $LASTEXITCODE." }
}

function Download([string]$Url, [string]$Name, [long]$ExpectedSize = 0, [string]$Sha256 = '') {
    $file = Join-Path $downloadDir $Name
    $part = "$file.resume"
    if (Test-Path -LiteralPath $file) {
        $size = (Get-Item -LiteralPath $file).Length
        $sizeMatches = $size -gt 0 -and ($ExpectedSize -eq 0 -or $size -eq $ExpectedSize)
        if ($sizeMatches -and (!$Sha256 -or (Get-FileHash -LiteralPath $file).Hash -eq $Sha256)) { return $file }
        if ($size -gt 0 -and !(Test-Path -LiteralPath $part)) {
            Move-Item -LiteralPath $file -Destination $part
        }
    }
    Write-Host "Downloading $Name"
    for ($attempt = 1; $attempt -le 5; $attempt++) {
        & curl.exe --fail --show-error --silent --location --connect-timeout 15 --speed-limit 4096 --speed-time 25 `
            --max-time 120 --continue-at - --output $part $Url
        if ($LASTEXITCODE -eq 0) {
            Move-Item -LiteralPath $part -Destination $file -Force
            return $file
        }
        if ((Test-Path -LiteralPath $part) -and $Sha256 -and (Get-FileHash -LiteralPath $part).Hash -eq $Sha256) {
            Move-Item -LiteralPath $part -Destination $file -Force
            return $file
        }
        if (Test-Path -LiteralPath $part) {
            Write-Host ("Retained {0:N1} MiB of {1} after attempt {2}." -f ((Get-Item -LiteralPath $part).Length / 1MB),$Name,$attempt)
        }
    }
    throw "Download did not finish: $Name. Partial data is retained in $downloadDir."
}

function Check-Hash([string]$File, [string]$Expected, [string]$Algorithm = 'SHA256') {
    if ($Expected -notmatch '^[0-9a-fA-F]+$' -or (Get-FileHash -LiteralPath $File -Algorithm $Algorithm).Hash -ne $Expected) {
        throw "Checksum mismatch for $File. Replace this cached archive with the official download."
    }
}

function Expand-Zip([string]$File, [string]$Destination) {
    New-Item -ItemType Directory -Path $Destination -Force | Out-Null
    Invoke-Checked 'tar.exe' @('-xf', $File, '-C', $Destination)
}

$root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$BuildRoot = [IO.Path]::GetFullPath($BuildRoot)
$downloadDir = Join-Path $BuildRoot 'downloads'
$stage = Join-Path $BuildRoot ('build-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + "-$PID")
if ($ResumeStage) {
    $stage = (Resolve-Path -LiteralPath $ResumeStage).Path
    if ((Split-Path $stage -Parent) -ne $BuildRoot -or (Split-Path $stage -Leaf) -notmatch '^build-\d{8}-\d{6}-\d+$') {
        throw 'ResumeStage must be an existing build directory directly inside BuildRoot.'
    }
}
$appDir = Join-Path $stage 'app'
$payload = Join-Path $appDir 'payload'
$outputDir = Join-Path $stage 'output'
$env:TEMP = Join-Path $BuildRoot 'temp'
$env:TMP = $env:TEMP
$env:npm_config_cache = Join-Path $BuildRoot 'npm-cache'
$env:ELECTRON_CACHE = Join-Path $BuildRoot 'electron-cache'
$env:ELECTRON_BUILDER_CACHE = Join-Path $BuildRoot 'electron-builder-cache'
$env:ELECTRON_SKIP_BINARY_DOWNLOAD = '1'
$env:MAVEN_OPTS = '-Xms32m -Xmx512m -XX:ActiveProcessorCount=2'
$env:UV_THREADPOOL_SIZE = '2'
$env:RAYON_NUM_THREADS = '2'
New-Item -ItemType Directory -Path $downloadDir,$payload,$outputDir,$env:TEMP -Force | Out-Null

if (!$ResumeStage) {
    Write-Host 'Building the frontend and backend from the release source list.'
    Invoke-Checked 'node.exe' @((Join-Path $PSScriptRoot 'copy-release-source.cjs'), $root, $stage)
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'backend/DesktopRuntime.java') -Destination (Join-Path $stage 'backend/src/main/java/com/elsewhere')
    Push-Location (Join-Path $stage 'frontend')
    try {
        Invoke-Checked 'npm.cmd' @('ci','--prefer-offline','--no-audit','--no-fund')
        Remove-Item Env:VITE_AMAP_KEY -ErrorAction SilentlyContinue
        Invoke-Checked 'npm.cmd' @('run','build','--','--outDir',(Join-Path $payload 'web'))
    } finally { Pop-Location }
    Push-Location (Join-Path $stage 'backend')
    try { Invoke-Checked 'mvn.cmd' @('-B','-DskipTests','package') } finally { Pop-Location }
    $jar = Get-ChildItem -LiteralPath (Join-Path $stage 'backend/target') -Filter 'elsewhere-backend-*.jar' -File | Select-Object -First 1
    if (!$jar) { throw 'Spring Boot JAR missing.' }
    $entries = & jar.exe tf $jar.FullName
    if ($LASTEXITCODE -ne 0 -or $entries -notcontains 'org/springframework/boot/loader/launch/JarLauncher.class' -or
        $entries -notcontains 'BOOT-INF/classes/com/elsewhere/DesktopRuntime.class') { throw 'Invalid Spring Boot release JAR.' }
    Copy-Item -LiteralPath $jar.FullName -Destination (Join-Path $payload 'backend.jar')
} elseif (!(Test-Path -LiteralPath (Join-Path $payload 'backend.jar')) -or
    !(Test-Path -LiteralPath (Join-Path $payload 'web/index.html'))) {
    throw 'The selected stage must already contain the compiled backend and frontend.'
}

Write-Host 'Preparing the pinned Electron, Java and MySQL distributions.'
$electronVersion = '45.6.1'
$electronBase = "https://github.com/electron/electron/releases/download/v$electronVersion"
$electronName = "electron-v$electronVersion-win32-x64.zip"
$electronSum = 'e7677a96d51a3c6f4eb6b3d9fc68600f50720e31b9d9ce2f5afab1bbe091348d'
$electronZip = Download "$electronBase/$electronName" $electronName -Sha256 $electronSum
Check-Hash $electronZip $electronSum

$javaName = 'OpenJDK21U-jre_x64_windows_hotspot_21.0.13_9.zip'
$javaBase = 'https://github.com/adoptium/temurin21-binaries/releases/download/jdk-21.0.13%2B9'
$javaSum = '2332c0b4cff6bed722da3567c91d5e47568bcba863fa4945d0a8d6fc76158628'
$javaZip = Download "$javaBase/$javaName" $javaName -Sha256 $javaSum
Check-Hash $javaZip $javaSum
if (!(Test-Path -LiteralPath (Join-Path $payload 'java/bin/java.exe'))) {
    Expand-Zip $javaZip (Join-Path $stage 'java')
    $javaHome = Get-ChildItem -LiteralPath (Join-Path $stage 'java') -Directory | Select-Object -First 1
    Move-Item -LiteralPath $javaHome.FullName -Destination (Join-Path $payload 'java')
}

$mysqlVersion = '8.4.13'
$mysqlName = "mysql-$mysqlVersion-winx64.zip"
$mysqlZip = Download "https://cdn.mysql.com/Downloads/MySQL-8.4/$mysqlName" $mysqlName 281154912
Check-Hash $mysqlZip '7b94489d5524dea9b27097068bea25a8' 'MD5'
Expand-Zip $mysqlZip (Join-Path $stage 'mysql')
$mysqlHome = Join-Path $stage "mysql/mysql-$mysqlVersion-winx64"
$mysqlPayload = Join-Path $payload 'mysql'
$mysqlBin = Join-Path $mysqlPayload 'bin'
New-Item -ItemType Directory -Path $mysqlBin -Force | Out-Null
Copy-Item -LiteralPath (Join-Path $mysqlHome 'LICENSE'),(Join-Path $mysqlHome 'README') -Destination $mysqlPayload
Copy-Item -LiteralPath (Join-Path $mysqlHome 'share'),(Join-Path $mysqlHome 'lib') -Destination $mysqlPayload -Recurse
Copy-Item -LiteralPath (Join-Path $mysqlHome 'bin/mysqld.exe') -Destination $mysqlBin
Get-ChildItem -LiteralPath (Join-Path $mysqlHome 'bin') -Filter '*.dll' | Copy-Item -Destination $mysqlBin
Get-ChildItem -LiteralPath (Join-Path $payload 'java/bin') -File | Where-Object { $_.Name -match '^(vcruntime|msvcp)140.*\.dll$' } |
    Where-Object { !(Test-Path -LiteralPath (Join-Path $mysqlBin $_.Name)) } | Copy-Item -Destination $mysqlBin
foreach ($dll in @('msvcp140.dll','vcruntime140.dll','vcruntime140_1.dll')) {
    if (!(Test-Path -LiteralPath (Join-Path $mysqlBin $dll))) { throw "App-local MySQL runtime is missing $dll." }
}
Invoke-Checked (Join-Path $mysqlBin 'mysqld.exe') @('--no-defaults','--version')
Invoke-Checked (Join-Path $payload 'java/bin/java.exe') @('-version')

Write-Host 'Building the Windows application.'
foreach ($file in @('package.json','main.cjs','gateway.cjs','services.cjs','ai-ssh.cjs','builder.cjs')) {
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot $file) -Destination $appDir
}
$lock = Join-Path $PSScriptRoot 'package-lock.json'
if (Test-Path -LiteralPath $lock) { Copy-Item -LiteralPath $lock -Destination $appDir }
foreach ($file in @('services.properties.example','WINDOWS.md','import-services.ps1')) {
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot $file) -Destination $payload
}
& (Join-Path $PSScriptRoot 'build-icon.ps1') -Source (Join-Path $root 'src/assets/brand/elsewhere-logo.png') -Destination (Join-Path $payload 'elsewhere.ico')
$env:ELSEWHERE_ELECTRON_DIST = Join-Path $stage 'electron'
Expand-Zip $electronZip $env:ELSEWHERE_ELECTRON_DIST
$env:ELSEWHERE_INSTALLER_OUTPUT = $outputDir

Push-Location $appDir
try {
    if (!(Test-Path -LiteralPath 'package-lock.json')) {
        Invoke-Checked 'npm.cmd' @('install','--package-lock-only','--ignore-scripts','--no-audit','--no-fund')
    }
    Invoke-Checked 'npm.cmd' @('ci','--no-audit','--no-fund','--ignore-scripts')
    $targets = @()
    if (!$SkipInstaller) { $targets += 'nsis' }
    if (!$SkipPortable) { $targets += 'zip' }
    if (!$targets.Count) { $targets += 'dir' }
    Invoke-Checked 'node.exe' (@('node_modules/electron-builder/cli.js','--config','builder.cjs','--win') + $targets + @('--x64','--publish','never'))
} finally { Pop-Location }

$artifacts = @(Get-ChildItem -LiteralPath $outputDir -File | Where-Object { $_.Name -in 'Elsewhere-Setup.exe','Elsewhere-Portable.zip' })
$artifactNames = @($artifacts | ForEach-Object Name)
if ((!$SkipInstaller -and $artifactNames -notcontains 'Elsewhere-Setup.exe') -or
    (!$SkipPortable -and $artifactNames -notcontains 'Elsewhere-Portable.zip')) { throw 'A requested Windows artifact is missing.' }
if ($artifacts.Count) {
    $artifacts | ForEach-Object { "{0}  {1}" -f (Get-FileHash -LiteralPath $_.FullName).Hash.ToLowerInvariant(), $_.Name } |
        Set-Content -LiteralPath (Join-Path $outputDir 'SHA256SUMS.txt') -Encoding ascii
}
Write-Host "Desktop output: $outputDir"
