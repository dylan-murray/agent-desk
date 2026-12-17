$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$version = python -c "import tomllib; print(tomllib.load(open('pyproject.toml','rb'))['project']['version'])"
$stage = "desktop/out/preview"
New-Item -ItemType Directory -Path $stage -Force | Out-Null
Copy-Item desktop/node_modules/electron/dist/* $stage -Recurse
Rename-Item "$stage/electron.exe" AgentDeskPreview.exe
Remove-Item "$stage/resources/default_app.asar"
$bundle = "$stage/resources/app"
New-Item -ItemType Directory -Path "$bundle/windows","$bundle/src" | Out-Null
Copy-Item desktop/windows/*.cjs "$bundle/windows"
Copy-Item desktop/windows/node_modules "$bundle/windows" -Recurse
Copy-Item desktop/src/http.cjs,desktop/src/security.cjs "$bundle/src"
Copy-Item agent_desk/static "$stage/resources/static" -Recurse
Copy-Item (Get-Command node.exe).Source "$stage/resources/node.exe"
@{name='agent-desk-preview'; main='windows/main.cjs';version=$version} | ConvertTo-Json | Set-Content "$bundle/package.json"
& "${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe" /Qp "/DVersion=$version" desktop/windows/preview.iss
$installer = "desktop/out/AgentDeskTerminalPreview.exe"
$digest = (Get-FileHash $installer -Algorithm SHA256).Hash
$install = Join-Path $env:RUNNER_TEMP "Fictional Desk ü"
function Run-Setup($exe, $options) {
  $result = Start-Process $exe -Wait -PassThru -ArgumentList "/VERYSILENT /SUPPRESSMSGBOXES /NORESTART $options"
  if ($result.ExitCode -ne 0) { throw "Installer exited with $($result.ExitCode)" }
}
Run-Setup $installer "/DIR=`"$install`""
try {
  node tests/windows-conpty/installed.cjs "$install/AgentDeskPreview.exe"
} finally {
  Run-Setup "$install/unins000.exe" ""
  if (Test-Path "$install/AgentDeskPreview.exe") {throw "App still installed"}
}
if ((Get-FileHash $installer -Algorithm SHA256).Hash -ne $digest) { throw "Installer changed during testing" }
"$digest  AgentDeskTerminalPreview.exe" | Set-Content -Encoding ascii "$installer.sha256"
