<#
.SYNOPSIS
  Phase 2.3 (doc 21): builds the Windows installer Setup.exe (POS + branch gateway service + WebView2 Runtime bootstrapper).
.DESCRIPTION
  1. Builds the React UI, publishes the POS and the gateway (Release, self-contained win-x64).
  2. Downloads the Microsoft Edge WebView2 evergreen bootstrapper (cached; its Microsoft signature is verified).
  3. Builds the MSI and the Burn bundle with the WiX Toolset 5 SDK (NuGet, no global install).
  4. Optionally signs everything (Authenticode): our executables and DLLs, the MSI, the bundle engine and the bundle.
  5. Writes release\PosSaaS-Setup-<version>[-dev][-unsigned].exe and its SHA-256.

  Development builds (default) need no certificate: they are named "-dev-unsigned" and show "Développement" as their
  edition (Programs and Features, setup wizard). -Production requires a code-signing certificate and refuses otherwise.
  No credential is embedded in the installer.
.PARAMETER Version
  Product version (MSI: major.minor.build). Defaults to the <Version> of apps\Directory.Build.props.
.PARAMETER CertificateThumbprint
  Code-signing certificate in Cert:\CurrentUser\My or Cert:\LocalMachine\My (or set POS_SIGN_THUMBPRINT).
.PARAMETER PfxPath
  Code-signing certificate file (or POS_SIGN_PFX); its password comes from POS_SIGN_PFX_PASSWORD (never a parameter).
.PARAMETER TimestampUrl
  RFC 3161 timestamp server (recommended for production signatures), or POS_SIGN_TIMESTAMP_URL.
.EXAMPLE
  .\scripts\package.ps1
  .\scripts\package.ps1 -Version 0.3.1
  .\scripts\package.ps1 -Production -CertificateThumbprint 0123… -TimestampUrl http://timestamp.digicert.com
#>
param(
    [string]$Version,
    [switch]$Production,
    [string]$CertificateThumbprint = $env:POS_SIGN_THUMBPRINT,
    [string]$PfxPath = $env:POS_SIGN_PFX,
    [string]$TimestampUrl = $env:POS_SIGN_TIMESTAMP_URL,
    [switch]$SkipWebBuild
)

. "$PSScriptRoot\common.ps1"

if (-not $Version) {
    $Version = ([xml](Get-Content (Join-Path $RepoRoot 'apps\Directory.Build.props'))).Project.PropertyGroup.Version | Where-Object { $_ } | Select-Object -First 1
}
if ($Version -notmatch '^\d{1,3}\.\d{1,3}\.\d{1,5}$') { throw "Version invalide : $Version (attendu : majeur.mineur.build, ex. 0.3.1)." }

# ---------------------------------------------------------------- signing certificate (optional)
$certificate = $null
if ($CertificateThumbprint) {
    $certificate = Get-ChildItem Cert:\CurrentUser\My, Cert:\LocalMachine\My -CodeSigningCert |
        Where-Object Thumbprint -eq $CertificateThumbprint.Replace(' ', '').ToUpperInvariant() | Select-Object -First 1
    if (-not $certificate) { throw "Certificat de signature introuvable : $CertificateThumbprint" }
}
elseif ($PfxPath) {
    $password = if ($env:POS_SIGN_PFX_PASSWORD) { ConvertTo-SecureString $env:POS_SIGN_PFX_PASSWORD -AsPlainText -Force } else { $null }
    $certificate = Get-PfxCertificate -FilePath $PfxPath -Password $password
}
$signed = $null -ne $certificate
if ($Production -and -not $signed) { throw 'Une version de production doit être signée : -CertificateThumbprint ou -PfxPath (POS_SIGN_PFX).' }

$suffix = if ($Production) { '' } else { '-dev' }
$displayVersion = "$Version$suffix"
$edition = if ($Production) { 'Production' } elseif ($signed) { 'Développement (signée)' } else { 'Développement (non signée)' }
$productName = if ($Production) { 'PosSaaS Caisse' } else { 'PosSaaS Caisse (développement)' }
$fileName = "PosSaaS-Setup-$displayVersion$(if (-not $signed) { '-unsigned' }).exe"

$work = Join-Path $RepoRoot "artifacts\package\$displayVersion"
$staging = Join-Path $work 'staging'
$caisse = Join-Path $staging 'Caisse'
$passerelle = Join-Path $staging 'Passerelle'
$release = Join-Path $RepoRoot 'release'
if (Test-Path $work) { Remove-Item -Recurse -Force $work }
New-Item -ItemType Directory -Force $caisse, $passerelle, $release | Out-Null

Write-Host "PosSaaS $displayVersion — $edition" -ForegroundColor Cyan

# ---------------------------------------------------------------- build and publish
if (-not $SkipWebBuild) {
    Push-Location $WebDir
    try {
        if (-not (Test-Path 'node_modules')) { Invoke-Step 'npm ci' { npm ci } }
        Invoke-Step 'Build React UI' { npm run build }
    }
    finally { Pop-Location }
}

$publishArgs = @('-c', 'Release', '-r', 'win-x64', '--self-contained', 'true', "-p:Version=$Version", "-p:InformationalVersion=$displayVersion",
    '-p:IncludeSourceRevisionInInformationalVersion=false', '-p:DebugType=none', '-p:GenerateDocumentationFile=false')
Invoke-Step 'Publish POS (self-contained)' {
    dotnet publish (Join-Path $RepoRoot 'apps\windows-pos\Pos.Desktop\Pos.Desktop.csproj') @publishArgs -o $caisse
}
Invoke-Step 'Publish gateway (self-contained)' {
    dotnet publish (Join-Path $RepoRoot 'apps\branch-gateway\Pos.Gateway\Pos.Gateway.csproj') @publishArgs -o $passerelle
}
foreach ($required in (Join-Path $caisse 'Pos.Desktop.exe'), (Join-Path $caisse 'wwwroot\index.html'), (Join-Path $passerelle 'Pos.Gateway.exe'), (Join-Path $passerelle 'kds\index.html'), (Join-Path $passerelle 'waiter\index.html')) {
    if (-not (Test-Path $required)) { throw "Fichier attendu absent de la publication : $required" }
}
# Nothing secret may ship: no settings files, keys or databases in the published folders.
$suspicious = Get-ChildItem $staging -Recurse -File -Include *.pfx, *.pem, *.key, *.db, *.sqlite, appsettings*.json, *.env
if ($suspicious) { throw "Fichiers interdits dans le paquet : $($suspicious.FullName -join ', ')" }

# ---------------------------------------------------------------- WebView2 evergreen bootstrapper
$cache = Join-Path $RepoRoot 'artifacts\cache'
New-Item -ItemType Directory -Force $cache | Out-Null
$webView2 = Join-Path $cache 'MicrosoftEdgeWebview2Setup.exe'
if (-not (Test-Path $webView2)) {
    Write-Host "`n==> Download WebView2 bootstrapper" -ForegroundColor Cyan
    Invoke-WebRequest -Uri 'https://go.microsoft.com/fwlink/p/?LinkId=2124703' -OutFile $webView2 -UseBasicParsing
}
$wvSignature = Get-AuthenticodeSignature $webView2
if ($wvSignature.Status -ne 'Valid' -or $wvSignature.SignerCertificate.Subject -notmatch 'O=Microsoft Corporation') {
    Remove-Item -Force $webView2
    throw "Signature Microsoft invalide sur le bootstrapper WebView2 ($($wvSignature.Status)) : fichier supprimé."
}

# ---------------------------------------------------------------- signing helper
$signtool = $env:POS_SIGNTOOL
if (-not $signtool) {
    $signtool = Get-ChildItem "${env:ProgramFiles(x86)}\Windows Kits\10\bin\*\x64\signtool.exe" -ErrorAction SilentlyContinue |
        Sort-Object FullName -Descending | Select-Object -First 1 -ExpandProperty FullName
}
function Set-PosSignature([string[]]$Files) {
    if (-not $signed) { return }
    foreach ($file in $Files) {
        if ($signtool -and $certificate.Thumbprint -and (Test-Path "Cert:\CurrentUser\My\$($certificate.Thumbprint)")) {
            $tsArgs = if ($TimestampUrl) { @('/tr', $TimestampUrl, '/td', 'sha256') } else { @() }
            & $signtool sign /sha1 $certificate.Thumbprint /fd sha256 @tsArgs $file | Out-Null
            if ($LASTEXITCODE -ne 0) { throw "Échec de signature : $file" }
        }
        else {
            $ts = if ($TimestampUrl) { @{ TimestampServer = $TimestampUrl } } else { @{} }
            $result = Set-AuthenticodeSignature -FilePath $file -Certificate $certificate -HashAlgorithm SHA256 @ts
            if ($result.Status -notin 'Valid', 'UnknownError') { throw "Échec de signature : $file ($($result.Status) $($result.StatusMessage))" }
        }
    }
}

if ($signed) {
    Write-Host "`n==> Sign binaries ($($certificate.Subject))" -ForegroundColor Cyan
    Set-PosSignature (Get-ChildItem $caisse, $passerelle -File -Include 'Pos.*.exe', 'Pos.*.dll' -Recurse | ForEach-Object FullName)
}

# ---------------------------------------------------------------- MSI, then bundle
$msiOut = Join-Path $work 'msi'
Invoke-Step 'Build MSI (WiX 5)' {
    dotnet build (Join-Path $RepoRoot 'installer\Package\PosSaaS.Package.wixproj') -c Release -o $msiOut `
        "-p:ProductName=$productName" "-p:ProductVersion=$Version" "-p:DisplayVersion=$displayVersion" "-p:Edition=$edition" `
        "-p:CaisseDir=$caisse" "-p:PasserelleDir=$passerelle" "-p:BaseIntermediateOutputPath=$work\obj-msi\\"
}
$msi = Join-Path $msiOut 'PosSaaS.msi'
Set-PosSignature @($msi)

$bundleOut = Join-Path $work 'bundle'
Invoke-Step 'Build Setup.exe (Burn)' {
    dotnet build (Join-Path $RepoRoot 'installer\Bundle\PosSaaS.Bundle.wixproj') -c Release -o $bundleOut `
        "-p:ProductName=$productName" "-p:ProductVersion=$Version" "-p:DisplayVersion=$displayVersion" `
        "-p:MsiPath=$msi" "-p:WebView2Bootstrapper=$webView2" "-p:BaseIntermediateOutputPath=$work\obj-bundle\\"
}
$bundle = Join-Path $bundleOut 'PosSaaS-Installer.exe'

if ($signed) {
    # Burn: sign the engine first (detach / sign / reattach), then the whole bundle.
    $wix = Get-ChildItem "$env:USERPROFILE\.nuget\packages\wixtoolset.sdk\5.0.2\tools\net472\x64\wix.exe" | Select-Object -First 1 -ExpandProperty FullName
    $engine = Join-Path $work 'engine.exe'
    Invoke-Step 'Detach bundle engine' { & $wix burn detach $bundle -engine $engine }
    Set-PosSignature @($engine)
    $reattached = Join-Path $work 'PosSaaS-Installer-signed.exe'
    Invoke-Step 'Reattach signed engine' { & $wix burn reattach $bundle -engine $engine -o $reattached }
    Set-PosSignature @($reattached)
    $bundle = $reattached
}

$final = Join-Path $release $fileName
Copy-Item -Force $bundle $final
$hash = (Get-FileHash -Algorithm SHA256 $final).Hash
Set-Content -Encoding ascii -Path "$final.sha256" -Value "$hash  $fileName"

$signature = Get-AuthenticodeSignature $final
Write-Host "`nSetup.exe : $final" -ForegroundColor Green
Write-Host "Taille    : $([Math]::Round((Get-Item $final).Length / 1MB, 1)) Mo"
Write-Host "SHA-256   : $hash"
Write-Host "Édition   : $edition"
Write-Host "Signature : $($signature.Status)$(if ($signature.SignerCertificate) { ' — ' + $signature.SignerCertificate.Subject })"
