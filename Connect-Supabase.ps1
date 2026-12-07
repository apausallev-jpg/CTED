param(
    [string]$ConnectionUri,
    [string]$CertificatePath
)

$ErrorActionPreference = 'Stop'
Push-Location $PSScriptRoot
try {
    if (-not $ConnectionUri) {
        $ConnectionUri = Read-Host 'Paste the Session pooler URI with the original [YOUR-DATABASE-PASSWORD] placeholder'
    }
    $connection = $ConnectionUri.Trim()
    if ($connection -notmatch '^postgres(?:ql)?://(?<user>postgres\.[a-z0-9]+):\[YOUR-DATABASE-PASSWORD\]@(?<server>[a-z0-9.-]+\.pooler\.supabase\.com):5432/postgres(?:\?[^\s]*)?$') {
        throw 'Copy the full URI from Connect > Direct > Session pooler, with the password placeholder intact.'
    }
    $env:DB_HOST = $Matches['server']
    $env:DB_USER = $Matches['user']

    if (-not $CertificatePath) {
        $CertificatePath = Read-Host 'Paste the full path to the downloaded database CA certificate'
    }
    $certificate = $CertificatePath.Trim().Trim('"')
    if (-not (Test-Path -LiteralPath $certificate -PathType Leaf)) {
        throw 'Certificate file not found. Download the database CA certificate and use Copy as path in File Explorer.'
    }
    $env:DB_SSL_CA_FILE = (Resolve-Path -LiteralPath $certificate).Path
    $env:DB_PORT = '5432'
    $env:DB_NAME = 'postgres'
    $env:DB_SSL = 'true'
    $env:PORT = '8001'
    $env:DB_PASS = [System.Net.NetworkCredential]::new('', (Read-Host 'Supabase database password' -AsSecureString)).Password

    $check = @'
const { pool } = require('./src/config/db');
pool.query("SELECT EXISTS (SELECT 1 FROM attendance.users WHERE student_id = 'ADMIN-001' AND role = 'admin' AND is_active AND status = 'active') AS has_admin")
  .then(({ rows: [row] }) => console.log(row.has_admin ? 'admin-ready' : 'admin-needed'))
  .catch(error => { console.error(error.message); process.exitCode = 1; })
  .finally(() => pool.end());
'@
    $adminState = $check | node
    if ($LASTEXITCODE -ne 0) { throw 'Supabase connection check failed.' }
    Write-Host 'Connected to the CTED schema on Supabase.'

    if ($adminState -eq 'admin-needed') {
        $env:CTED_ADMIN_ID = 'ADMIN-001'
        $env:CTED_ADMIN_PASSWORD = [System.Net.NetworkCredential]::new('', (Read-Host 'Choose a portal admin password (at least 12 characters)' -AsSecureString)).Password
        node .\src\seedAdmin.js
        Remove-Item Env:CTED_ADMIN_PASSWORD
        if ($LASTEXITCODE -ne 0) { throw 'Admin setup failed.' }
    }

    Write-Host 'Open http://localhost:8001/portal and sign in as ADMIN-001.'
    npm.cmd start
    exit $LASTEXITCODE
} finally {
    Remove-Item Env:DB_PASS, Env:CTED_ADMIN_PASSWORD -ErrorAction SilentlyContinue
    Pop-Location
}
