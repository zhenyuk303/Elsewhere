[CmdletBinding()]
param(
    [string]$DataDir,
    [string]$SourceEnvFile,
    [switch]$FromEnvironment
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

if (!$SourceEnvFile -and !$FromEnvironment) {
    throw 'Select an input with -SourceEnvFile, -FromEnvironment, or both.'
}
if (!$DataDir) {
    $DataDir = if ($env:ELSEWHERE_DATA_DIR) { $env:ELSEWHERE_DATA_DIR } else { Join-Path $env:LOCALAPPDATA 'Elsewhere' }
}
if (![IO.Path]::IsPathRooted($DataDir)) {
    throw 'DataDir must be an absolute path.'
}

function Read-Entries([string]$Contents) {
    $entries = @{}
    $pending = ''
    foreach ($line in (($Contents + "`n") -split '\r?\n')) {
        if (!$pending -and $line -match '^\s*[#!]') { continue }
        $entry = $pending + $line.TrimStart()
        if ($entry -match '(?<!\\)(?:\\\\)*\\$') {
            $pending = $entry.Substring(0, $entry.Length - 1)
            continue
        }
        $pending = ''
        if ($entry -match '^(?:export\s+)?([A-Za-z_][A-Za-z0-9_.-]*)(?=\s|[:=]|$)\s*(?:[:=]\s*)?(.*)$') {
            $entries[$Matches[1]] = $Matches[2]
        }
    }
    return $entries
}

function Format-Property([string]$Value) {
    return [regex]::Replace($Value, '[^\x20-\x7e]|\\', {
        param($part)
        if ($part.Value -ceq '\') { return '\\' }
        return '\u{0:x4}' -f [int][char]$part.Value
    })
}

$supported = [ordered]@{
    ELSEWHERE_PLANNER_MODEL_URL  = @()
    ELSEWHERE_PLANNER_MODEL_ID   = @()
    ELSEWHERE_PLANNER_MODEL_KEY  = @()
    ELSEWHERE_SEARCH_MODEL_URL   = @()
    ELSEWHERE_SEARCH_MODEL_ID    = @()
    ELSEWHERE_SEARCH_MODEL_KEY   = @()
    ELSEWHERE_PRIVATE_AI_KEY     = @()
    DEEPSEEK_ELSE_API_KEY        = @()
    ELSEWHERE_DEEPSEEK_MODEL     = @()
    ELSEWHERE_WEB_SEARCH_API_KEY = @('TAVILY_API_KEY')
    AMAP_JS_KEY                  = @('VITE_AMAP_KEY')
    AMAP_SECURITY_JS_CODE        = @('AMAP_JS_SECURITY_CODE')
    AMAP_WEB_KEY                 = @()
    CLIENT_ID_GOOGLE             = @()
    CLIENT_SECRET_GOOGLE         = @()
    CLIENT_ID_GITHUB             = @()
    CLIENT_SECRET_GITHUB         = @()
}

$source = @{}
if ($SourceEnvFile) {
    $sourcePath = (Resolve-Path -LiteralPath $SourceEnvFile).ProviderPath
    $source = Read-Entries ([IO.File]::ReadAllText($sourcePath))
}
$destination = [IO.Path]::Combine([IO.Path]::GetFullPath($DataDir), 'services.properties')
$hasSettings = [IO.File]::Exists($destination)
$contents = if ($hasSettings) { [IO.File]::ReadAllText($destination) } else { '' }
$saved = Read-Entries $contents

$newEntries = @(
    foreach ($key in $supported.Keys) {
        if (![string]::IsNullOrWhiteSpace($saved[$key])) { continue }
        $savedAlias = $supported[$key] | Where-Object { ![string]::IsNullOrWhiteSpace($saved[$_]) } | Select-Object -First 1
        if ($savedAlias) {
            "$key=$($saved[$savedAlias])"
            continue
        }
        foreach ($name in (@($key) + $supported[$key])) {
            $value = if ($FromEnvironment) { [Environment]::GetEnvironmentVariable($name, 'Process') } else { $null }
            if (![string]::IsNullOrWhiteSpace($value)) {
                "$key=$(Format-Property $value.Trim())"
                break
            }
            if (![string]::IsNullOrWhiteSpace($source[$name])) {
                "$key=$($source[$name])"
                break
            }
        }
    }
)

if (!$newEntries.Count) {
    Write-Host 'No missing desktop integration settings were found.'
    return
}

$directory = [IO.Path]::GetDirectoryName($destination)
[IO.Directory]::CreateDirectory($directory) | Out-Null
$temp = Join-Path $directory ('.services-import-' + [guid]::NewGuid().ToString('N'))
$eol = [Environment]::NewLine
$prefix = if ($contents) { $contents + $eol + $eol } else { '' }
try {
    [IO.File]::WriteAllText($temp, $prefix + ($newEntries -join $eol) + $eol, [Text.UTF8Encoding]::new($false))
    if ($hasSettings) {
        if ([IO.File]::ReadAllText($destination) -cne $contents) {
            throw 'Desktop settings changed during the import. Run the import again.'
        }
        [IO.File]::Replace($temp, $destination, [NullString]::Value)
    } else {
        [IO.File]::Move($temp, $destination)
    }
} finally {
    if ([IO.File]::Exists($temp)) { [IO.File]::Delete($temp) }
}

Write-Host "Imported $($newEntries.Count) integration settings into $destination. Restart Elsewhere to load them."
