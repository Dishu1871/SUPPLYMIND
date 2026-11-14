$ErrorActionPreference = "Stop"

$projectRoot = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
$envFile = Join-Path $projectRoot "backend\.env"
if (Test-Path -LiteralPath $envFile) {
  throw "backend/.env already exists. Setup stopped without changing it. Back up and edit that file yourself, or remove it if you intend to regenerate local settings."
}

$postgresBin = Join-Path $env:ProgramFiles "PostgreSQL"
$supportedVersions = @("18", "17", "16", "15")
$psql = $null
foreach ($version in $supportedVersions) {
  $candidate = Join-Path $postgresBin "$version\bin\psql.exe"
  if (Test-Path -LiteralPath $candidate) {
    $psql = $candidate
    break
  }
}
if (-not $psql) {
  throw "Could not find PostgreSQL psql.exe under $postgresBin. Install PostgreSQL command-line tools and retry."
}

$portInput = Read-Host "PostgreSQL port [5433]"
$port = 5433
if (-not [string]::IsNullOrWhiteSpace($portInput)) {
  $parsedPort = 0
  if (-not [int]::TryParse($portInput, [ref]$parsedPort) -or $parsedPort -lt 1 -or $parsedPort -gt 65535) {
    throw "Enter a valid TCP port number."
  }
  $port = $parsedPort
}

$adminUserInput = Read-Host "PostgreSQL administrator username [postgres]"
$adminUser = if ([string]::IsNullOrWhiteSpace($adminUserInput)) { "postgres" } else { $adminUserInput.Trim() }
$securePassword = Read-Host "PostgreSQL administrator password" -AsSecureString
$passwordPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($securePassword)
$adminPassword = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($passwordPointer)
$env:PGPASSWORD = $adminPassword

function Invoke-AdminQuery {
  param([Parameter(Mandatory = $true)][string]$Sql)
  $arguments = @(
    "-h", "127.0.0.1",
    "-p", "$script:port",
    "-U", "$script:adminUser",
    "-d", "postgres",
    "-w",
    "-v", "ON_ERROR_STOP=1",
    "-tAc", $Sql
  )
  $output = & $script:psql @arguments
  if ($LASTEXITCODE -ne 0) {
    throw "PostgreSQL setup query failed. Check that the server is running on port $script:port and the administrator credentials are correct."
  }
  return ($output | Out-String).Trim()
}

function New-HexSecret {
  $bytes = New-Object byte[] 32
  $generator = [Security.Cryptography.RandomNumberGenerator]::Create()
  try {
    $generator.GetBytes($bytes)
  } finally {
    $generator.Dispose()
  }
  return -join ($bytes | ForEach-Object { $_.ToString("x2") })
}

$createdRole = $false
try {
  $roleExists = Invoke-AdminQuery "SELECT 1 FROM pg_roles WHERE rolname = 'supplymind_app'"
  $databaseExists = Invoke-AdminQuery "SELECT 1 FROM pg_database WHERE datname = 'supplymind_app'"
  if ($roleExists -or $databaseExists) {
    throw "A role or database named supplymind_app already exists. Setup did not change it. Choose another database name or inspect it in pgAdmin."
  }

  $appPassword = New-HexSecret
  $jwtSecret = New-HexSecret
  Invoke-AdminQuery "CREATE ROLE supplymind_app LOGIN PASSWORD '$appPassword'" | Out-Null
  $createdRole = $true
  Invoke-AdminQuery "CREATE DATABASE supplymind_app OWNER supplymind_app" | Out-Null

  $databaseUrl = "postgresql://supplymind_app:$appPassword@127.0.0.1:$port/supplymind_app"
  $envContent = @"
NODE_ENV=development
PORT=4000
FRONTEND_ORIGIN=http://localhost:5173
DATABASE_URL=$databaseUrl
JWT_SECRET=$jwtSecret
"@
  [IO.File]::WriteAllText($envFile, $envContent, [Text.UTF8Encoding]::new($false))
  Write-Output "Created a fresh supplymind_app database and backend/.env. No existing database was reused."
} catch {
  if ($createdRole) {
    Write-Warning "The new app role was created, but the database or local config was not completed. No older database was changed."
  }
  throw
} finally {
  Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($passwordPointer)
  $adminPassword = $null
  $appPassword = $null
  $jwtSecret = $null
}
