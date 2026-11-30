<#
.SYNOPSIS
  Deployment rehearsal (doc 17 §5): proves that a fresh database can be deployed with the documented roles and grants,
  and that `Pos.Cloud check-config` accepts the result. Used by CI; runnable locally.

.DESCRIPTION
  1. Creates a throwaway PostgreSQL cluster (initdb from PGBIN / POS_PG_BIN) in a temporary folder, on 127.0.0.1.
  2. As the bootstrap superuser (playing the provider's admin), creates the three roles the way a managed provider
     would: the schema owner `pos_owner` (NOT superuser), the runtime role `pos_app` (no BYPASSRLS) and the platform
     role `pos_platform` (BYPASSRLS, owns nothing), plus the database owned by `pos_owner`.
  3. As the schema owner: `Pos.Cloud migrate`, then the runtime grants (doc 15 §5) and `platform-grants` (doc 16 §4).
  4. Runs `check-config` with the runtime, migration and platform connections; requires exit 0, `platform_role=ok`
     and `name_uniqueness=enforced`.
  5. Stops the cluster and deletes the folder (always). Passwords are random, never printed.
#>
param(
    [ValidateSet('Debug', 'Release')][string]$Configuration = 'Debug'
)
$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot

function Find-PgBin {
    if ($env:POS_PG_BIN) { return $env:POS_PG_BIN }
    if ($env:PGBIN -and (Test-Path (Join-Path $env:PGBIN 'pg_ctl.exe'))) { return $env:PGBIN }
    $root = Join-Path $env:ProgramFiles 'PostgreSQL'
    $bin = Get-ChildItem $root -Directory -ErrorAction SilentlyContinue |
        Where-Object { Test-Path (Join-Path $_.FullName 'bin\pg_ctl.exe') } |
        Sort-Object { [int]($_.Name -replace '\D', '') } -Descending | Select-Object -First 1
    if (-not $bin) { throw 'PostgreSQL not found: set POS_PG_BIN (folder with initdb.exe, pg_ctl.exe, psql.exe).' }
    return Join-Path $bin.FullName 'bin'
}

function New-Bytes([int]$Count) {
    $bytes = New-Object byte[] $Count
    $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
    try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
    return ,$bytes
}

function New-Secret { -join ((New-Bytes 24) | ForEach-Object { '{0:x2}' -f $_ }) }

function Get-FreePort {
    $listener = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback, 0)
    $listener.Start(); $port = $listener.LocalEndpoint.Port; $listener.Stop(); return $port
}

$pg = Find-PgBin
$dll = Join-Path $repo "apps\cloud-api\Pos.Cloud\bin\$Configuration\net10.0\Pos.Cloud.dll"
if (-not (Test-Path $dll)) { throw "Build first: $dll not found (dotnet build PosSaaS.slnx -c $Configuration)." }

$root = Join-Path ([IO.Path]::GetTempPath()) ("pos-pg-test-deploy-" + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory $root | Out-Null
$data = Join-Path $root 'data'
$port = Get-FreePort
$superPassword = New-Secret; $ownerPassword = New-Secret; $appPassword = New-Secret; $platformPassword = New-Secret
$database = 'pos_cloud'
$started = $false

function Invoke-Psql([string]$User, [string]$Password, [string]$Db, [string]$Sql) {
    $env:PGPASSWORD = $Password
    try {
        $Sql | & (Join-Path $pg 'psql.exe') -X -q -v ON_ERROR_STOP=1 -h 127.0.0.1 -p $port -U $User -d $Db -f - | Out-Null
        if ($LASTEXITCODE -ne 0) { throw "psql failed as $User (exit $LASTEXITCODE)" }
    } finally { Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue }
}

function Connection([string]$User, [string]$Password) {
    "Host=127.0.0.1;Port=$port;Username=$User;Password=$Password;Database=$database;Timeout=15"
}

function Invoke-Cloud([hashtable]$Environment, [string[]]$Arguments) {
    $saved = @{}
    foreach ($k in $Environment.Keys) { $saved[$k] = [Environment]::GetEnvironmentVariable($k); [Environment]::SetEnvironmentVariable($k, $Environment[$k]) }
    $ErrorActionPreference = 'Continue' # Windows PowerShell 5.1: native stderr must not become a terminating error
    try {
        $output = & dotnet $dll @Arguments 2>&1 | ForEach-Object { "$_" }
        return [pscustomobject]@{ Exit = $LASTEXITCODE; Output = ($output -join "`n") }
    } finally {
        foreach ($k in $saved.Keys) { [Environment]::SetEnvironmentVariable($k, $saved[$k]) }
    }
}

try {
    # 1. Throwaway cluster.
    $pwFile = Join-Path $root 'pw.txt'
    Set-Content -Path $pwFile -Value $superPassword -NoNewline -Encoding ascii
    & (Join-Path $pg 'initdb.exe') -D $data -U postgres -A scram-sha-256 "--pwfile=$pwFile" -E UTF8 --locale=C | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'initdb failed' }
    Remove-Item $pwFile
    # Files, not a pipe: postgres inherits pg_ctl's handles, so a pipe would never close on Windows. WaitForExit (not
    # -Wait, which also waits for the server it leaves running).
    $ctlArgs = @('-D', "`"$data`"", '-o', "`"-p $port -c listen_addresses=127.0.0.1`"", '-l', "`"$(Join-Path $root 'postgres.log')`"", '-w', 'start')
    $ctl = Start-Process -FilePath (Join-Path $pg 'pg_ctl.exe') -ArgumentList $ctlArgs -NoNewWindow -PassThru `
        -RedirectStandardOutput (Join-Path $root 'pg_ctl.out') -RedirectStandardError (Join-Path $root 'pg_ctl.err')
    $null = $ctl.Handle
    $ctl.WaitForExit()
    if ($ctl.ExitCode -ne 0) { throw "pg_ctl start failed: $(Get-Content (Join-Path $root 'postgres.log') -Raw -ErrorAction SilentlyContinue)" }
    $started = $true
    Write-Host "[deploy-check] cluster up (port $port)"

    # 2. Provider admin: roles and database. The schema owner is NOT a superuser (managed PostgreSQL).
    Invoke-Psql postgres $superPassword postgres @"
CREATE ROLE pos_owner LOGIN PASSWORD '$ownerPassword' NOSUPERUSER NOCREATEDB NOCREATEROLE;
CREATE ROLE pos_app LOGIN PASSWORD '$appPassword' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
CREATE ROLE pos_platform LOGIN PASSWORD '$platformPassword' BYPASSRLS NOSUPERUSER NOCREATEDB NOCREATEROLE;
CREATE DATABASE $database OWNER pos_owner;
"@
    Invoke-Psql postgres $superPassword $database @"
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT CONNECT ON DATABASE $database TO pos_app;
GRANT CONNECT ON DATABASE $database TO pos_platform;
"@
    Write-Host '[deploy-check] roles: pos_owner (schema owner), pos_app (runtime), pos_platform (BYPASSRLS)'

    $owner = Connection pos_owner $ownerPassword
    $common = @{ POS_CLOUD_MIGRATION_DB = $owner }

    # 3. Schema owner: migrate, runtime grants, platform grants.
    $migrate = Invoke-Cloud $common @('migrate')
    if ($migrate.Exit -ne 0) { throw "migrate failed:`n$($migrate.Output)" }
    Write-Host '[deploy-check] migrate ok'
    Invoke-Psql pos_owner $ownerPassword $database @'
GRANT USAGE ON SCHEMA public TO pos_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO pos_app;
REVOKE INSERT, UPDATE, DELETE ON "__EFMigrationsHistory" FROM pos_app;
REVOKE UPDATE, DELETE ON auth_audit_events FROM pos_app;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO pos_app;
'@
    $grants = Invoke-Cloud @{} @('platform-grants', '--role', 'pos_platform')
    if ($grants.Exit -ne 0) { throw "platform-grants failed:`n$($grants.Output)" }
    Invoke-Psql pos_owner $ownerPassword $database $grants.Output
    Write-Host '[deploy-check] runtime and platform grants applied'

    # 4. check-config as the runtime role, with every connection configured.
    $certificate = Join-Path $root 'cloud.pfx'
    New-Item -ItemType Directory (Join-Path $root 'mail') | Out-Null
    $key = 'ci1:' + [Convert]::ToBase64String((New-Bytes 32))
    $runtime = @{
        POS_CLOUD_DB = Connection pos_app $appPassword
        POS_CLOUD_MIGRATION_DB = $owner
        POS_CLOUD_ADMIN_DB = Connection pos_platform $platformPassword
        POS_CLOUD_CERT_PASSWORD = New-Secret
        POS_CLOUD_PUBLIC_ORIGIN = 'https://127.0.0.1:8443'
        POS_CLOUD_MAIL_DIR = (Join-Path $root 'mail')
        POS_CLOUD_DATA_KEYS = $key
    }
    $cert = Invoke-Cloud $runtime @('dev-cert', '--out', $certificate, '--host', '127.0.0.1')
    if ($cert.Exit -ne 0) { throw "dev-cert failed:`n$($cert.Output)" }
    $check = Invoke-Cloud $runtime @('check-config', '--listen', 'https://127.0.0.1:8443', '--certificate', $certificate)
    $check.Output -split "`n" | Where-Object { $_ -match '^[a-z_]+=' } | ForEach-Object { Write-Host "[deploy-check] $_" }
    if ($check.Exit -ne 0) { throw "check-config refused the deployment (exit $($check.Exit)):`n$($check.Output)" }
    foreach ($expected in 'platform_role=ok', 'name_uniqueness=enforced') {
        if ($check.Output -notmatch [regex]::Escape($expected)) { throw "check-config did not report $expected`n$($check.Output)" }
    }
    Write-Host '[deploy-check] PASS'
}
finally {
    if ($started) { & (Join-Path $pg 'pg_ctl.exe') -D $data -m fast -w stop | Out-Null }
    Remove-Item -Recurse -Force $root -ErrorAction SilentlyContinue
}
