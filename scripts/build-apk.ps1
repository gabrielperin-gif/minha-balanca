# Gera o APK do app Android (versão de testes/debug) em dist\MinhaBalanca.apk
#   powershell -ExecutionPolicy Bypass -File scripts\build-apk.ps1
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

# Java 21 (instalado pelo winget) e Android SDK
if (-not $env:JAVA_HOME -or -not (Test-Path "$env:JAVA_HOME\bin\java.exe")) {
  $jdk = Get-ChildItem 'C:\Program Files\Microsoft' -Directory -Filter 'jdk-21*' | Select-Object -First 1
  if (-not $jdk) { throw 'JDK 21 não encontrado. Instale com: winget install Microsoft.OpenJDK.21' }
  $env:JAVA_HOME = $jdk.FullName
}
$env:Path = "$env:JAVA_HOME\bin;$env:Path"
if (-not $env:ANDROID_HOME) { $env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk" }
if (-not (Test-Path 'android\local.properties')) {
  'sdk.dir=' + ($env:ANDROID_HOME -replace '\\', '\\') | Out-File -Encoding ascii 'android\local.properties'
}

# O Java no Windows não cria seus "sockets" internos em pastas com nome curto
# (C:\Users\GABRIE~1\...), que é o TEMP padrão quando o usuário tem espaço no nome.
$jt = 'C:\Users\Public\jt'
New-Item -ItemType Directory -Force $jt | Out-Null
$env:JAVA_TOOL_OPTIONS = "-Djdk.net.unixdomain.tmpdir=$jt"

npm run sync
if ($LASTEXITCODE) { throw 'Falha no cap sync' }
Push-Location android
try {
  .\gradlew.bat assembleDebug --console=plain --no-daemon
  if ($LASTEXITCODE) { throw 'Falha no build do Gradle' }
} finally { Pop-Location }

New-Item -ItemType Directory -Force dist | Out-Null
Copy-Item 'android\app\build\outputs\apk\debug\app-debug.apk' 'dist\MinhaBalanca.apk' -Force
Write-Host "APK pronto: $root\dist\MinhaBalanca.apk"
