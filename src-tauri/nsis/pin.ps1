param([Parameter(Mandatory)][string]$Path)
$ErrorActionPreference = "SilentlyContinue"
if (-not (Test-Path -LiteralPath $Path)) { exit 0 }
$shell = New-Object -ComObject Shell.Application
$folder = $shell.NameSpace((Split-Path -LiteralPath $Path))
if ($null -eq $folder) { exit 0 }
$item = $folder.ParseName((Split-Path -LiteralPath $Path -Leaf))
if ($null -eq $item) { exit 0 }
$verbs = $item.Verbs()
if ($null -eq $verbs) { exit 0 }
for ($i = 0; $i -lt $verbs.Count; $i++) {
  $verb = $verbs.Item($i)
  $name = [string]$verb.Name
  if ($name -match "taskbar|barre des t") {
    $verb.DoIt()
    exit 0
  }
}
exit 0
