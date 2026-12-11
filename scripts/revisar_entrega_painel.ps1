[CmdletBinding()]
param(
  [Parameter(Mandatory)][ValidatePattern('^[0-9]{14}$')][string]$VersaoBanco
)

$ErrorActionPreference = 'Stop'
$painel = Join-Path $PSScriptRoot '..'
$head = git -C $painel rev-parse HEAD
if ($LASTEXITCODE -ne 0) { throw 'Falha ao ler o checkout do painel.' }
$remote = git -C $painel ls-remote --exit-code origin refs/heads/main
if ($LASTEXITCODE -ne 0) { throw 'Falha ao consultar origin/main.' }
$publicada = Invoke-RestMethod -Uri ('https://estoqueagrolico.netlify.app/versao.json?v=' + [guid]::NewGuid())
if (-not $publicada.deploy -or -not $publicada.commit) { throw 'Metadados do deploy indisponíveis.' }
$main = ($remote -split '\s+')[0]
[pscustomobject]@{
  ConferidoEm = [DateTimeOffset]::UtcNow.ToString('o')
  Checkout = $head
  OriginMain = $main
  Publicado = $publicada.commit
  Deploy = $publicada.deploy
  MigracaoConferidaNoSupabase = $VersaoBanco
  Alinhado = $head -eq $main -and $head -eq $publicada.commit
}
if ($head -ne $main -or $head -ne $publicada.commit) { exit 1 }
