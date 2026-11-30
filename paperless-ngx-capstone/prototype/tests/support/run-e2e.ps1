param(
  [string]$PlaywrightArgsJson = '[]'
)

$ErrorActionPreference = 'Stop'
$exitCode = 1
$testRunnerStarted = $false
$securePassword = $null
$passwordPointer = [IntPtr]::Zero

try {
  $username = $env:E2E_KEYCLOAK_USERNAME
  if ([string]::IsNullOrWhiteSpace($username)) {
    if ($env:CI) { throw 'Set E2E_KEYCLOAK_USERNAME and E2E_KEYCLOAK_PASSWORD in the CI secret store.' }
    $username = Read-Host 'Keycloak test username'
  }

  $password = $env:E2E_KEYCLOAK_PASSWORD
  if ([string]::IsNullOrEmpty($password)) {
    if ($env:CI) { throw 'Set E2E_KEYCLOAK_USERNAME and E2E_KEYCLOAK_PASSWORD in the CI secret store.' }
    $securePassword = Read-Host 'Keycloak test password' -AsSecureString
    $passwordPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($securePassword)
    $password = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($passwordPointer)
  }

  if ([string]::IsNullOrWhiteSpace($username) -or [string]::IsNullOrEmpty($password)) {
    throw 'A Keycloak test username and password are required.'
  }

  $env:E2E_KEYCLOAK_USERNAME = $username
  $env:E2E_KEYCLOAK_PASSWORD = $password
  $playwrightCli = Join-Path $PSScriptRoot '..\node_modules\@playwright\test\cli.js'
  $testArgs = @('test', '--config', 'playwright.config.ts') + @(ConvertFrom-Json -InputObject $PlaywrightArgsJson)
  $testRunnerStarted = $true
  & node $playwrightCli @testArgs
  $exitCode = $LASTEXITCODE
}
catch {
  [Console]::Error.WriteLine($_.Exception.Message)
}
finally {
  Remove-Item Env:E2E_KEYCLOAK_USERNAME, Env:E2E_KEYCLOAK_PASSWORD -ErrorAction SilentlyContinue
  if ($passwordPointer -ne [IntPtr]::Zero) {
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($passwordPointer)
  }
  if ($securePassword) { $securePassword.Dispose() }
}

if ($testRunnerStarted) {
  & node (Join-Path $PSScriptRoot 'generate-summary.mjs')
  if ($LASTEXITCODE -ne 0 -and $exitCode -eq 0) { $exitCode = $LASTEXITCODE }
}
exit $exitCode
