$ErrorActionPreference = 'Stop'
Push-Location $PSScriptRoot
try {
    $postgresBin = Join-Path $env:ProgramFiles 'PostgreSQL\18\bin'
    $databaseFolder = Join-Path $PSScriptRoot '.local-postgres'
    $databaseAddress = @('-h', '127.0.0.1', '-p', '55432')

    if (-not (Test-Path -LiteralPath (Join-Path $databaseFolder 'PG_VERSION'))) {
        throw 'The local PostgreSQL database folder is missing.'
    }

    & "$postgresBin\pg_isready.exe" @databaseAddress -q
    if ($LASTEXITCODE -ne 0) {
        $databaseProcess = Start-Process -FilePath "$postgresBin\postgres.exe" `
            -ArgumentList '-D .local-postgres -h 127.0.0.1 -p 55432' `
            -WorkingDirectory $PSScriptRoot -WindowStyle Hidden -PassThru `
            -RedirectStandardError (Join-Path $PSScriptRoot '.local-postgres.log')
        for ($attempt = 0; $attempt -lt 20; $attempt++) {
            & "$postgresBin\pg_isready.exe" @databaseAddress -q
            if ($LASTEXITCODE -eq 0) { break }
            if ($databaseProcess.HasExited) { break }
            Start-Sleep -Milliseconds 500
        }
        if ($LASTEXITCODE -ne 0) { throw 'PostgreSQL did not start. See .local-postgres.log.' }
    }

    npm.cmd start
    exit $LASTEXITCODE
} finally {
    Pop-Location
}
