# 用 GitHub REST API 把本仓库推上去 —— 不需要装 git。
#
#   $env:GH_TOKEN = "ghp_xxx"            # classic token（勾 repo）或 fine-grained（Contents + Administration 读写）
#   node .\tools\push-github.ps1 -DryRun
#   .\tools\push-github.ps1              # 建仓库（已存在就跳过）并推送一个提交
#
# 只推 site/ tools/ docs/ 和根下的说明、部署脚本；backups/ 与临时文件不进仓库。

[CmdletBinding()]
param(
  [string]$Token = $env:GH_TOKEN,
  [string]$Owner = '',                       # 留空 = 令牌所属账号
  [string]$Repo  = 'labs-portal',
  [string]$Branch = 'main',
  [string]$Message = '',
  [string]$Description = '航母 / 机器人 / 蜂群 / 雷达 四套可玩实验室 + 门户首页（纯静态，无构建）',
  [switch]$Private,
  [switch]$DryRun
)

$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$Root = Split-Path -Parent $PSScriptRoot          # tools/ 的上一级
$Root = (Resolve-Path $Root).Path
$Api  = 'https://api.github.com'

function Send ([string]$Method, [string]$Url, $Body) {
  $headers = @{
    'Authorization'        = "Bearer $Token"
    'Accept'               = 'application/vnd.github+json'
    'X-GitHub-Api-Version' = '2022-11-28'
    'User-Agent'           = 'labs-portal-pusher'
  }
  $req = @{ Method = $Method; Uri = $Url; Headers = $headers; TimeoutSec = 60 }
  if ($null -ne $Body) {
    $json = if ($Body -is [string]) { $Body } else { $Body | ConvertTo-Json -Depth 8 -Compress }
    $req['Body'] = [System.Text.Encoding]::UTF8.GetBytes($json)
    $req['ContentType'] = 'application/json; charset=utf-8'
  }
  try {
    return Invoke-RestMethod @req
  } catch {
    $resp = $_.Exception.Response
    if ($resp) {
      $code = [int]$resp.StatusCode
      $reader = New-Object System.IO.StreamReader($resp.GetResponseStream())
      $text = $reader.ReadToEnd()
      throw "HTTP $code 于 $Method $Url`n$text"
    }
    throw
  }
}

# ---------------------------------------------------------------- 收集文件
$skipDirs = @('backups', '.git', 'node_modules')
$files = Get-ChildItem -Path $Root -Recurse -File | Where-Object {
  $rel = $_.FullName.Substring($Root.Length + 1)
  $top = ($rel -split '\\')[0]
  ($skipDirs -notcontains $top) -and
  ($rel -notmatch '(^|\\)(backups|\.git|node_modules)(\\|$)') -and
  ($rel -notmatch '\.(tmp|log)$') -and
  ($rel -notmatch '(^|\\)__[^\\]*$')                     # 调试用的 __xxx 临时页
} | ForEach-Object {
  [pscustomobject]@{
    Path = $_.FullName.Substring($Root.Length + 1).Replace('\', '/')
    Full = $_.FullName
    Size = $_.Length
  }
} | Sort-Object Path

$total = ($files | Measure-Object -Property Size -Sum).Sum
$ownerLabel = if ($Owner) { $Owner } else { '（令牌归属账号）' }
Write-Host ("仓库: {0}/{1}  分支: {2}  文件 {3} 个 / {4:N0} 字节" -f $ownerLabel, $Repo, $Branch, $files.Count, $total)
if ($DryRun) {
  $files | ForEach-Object { Write-Host ("  {0,10:N0}  {1}" -f $_.Size, $_.Path) }
  if (-not $Message) { $Message = 'update' }
  Write-Host "DRY RUN：没有访问 GitHub。将创建（或复用）仓库，然后一次提交 $( $files.Count ) 个文件。"
  return
}

if (-not $Token) { throw '缺少令牌：设置 $env:GH_TOKEN 或传 -Token。' }
if (-not $Message) { $Message = "更新 labs-portal（$(Get-Date -Format 'yyyy-MM-dd HH:mm')）" }

# ---------------------------------------------------------------- 令牌 / 账号
$me = Send 'GET' "$Api/user"
Write-Host "令牌属于: $($me.login)"
if (-not $Owner) { $Owner = $me.login }
if ($Owner -ne $me.login) { Write-Warning "令牌账号是 $($me.login)，但目标是 $Owner 的仓库（组织仓库需要相应权限）。" }

# ---------------------------------------------------------------- 仓库（不存在就建）
$existing = $null
try {
  $existing = Send 'GET' "$Api/repos/$Owner/$Repo"
  Write-Host "仓库已存在: $($existing.html_url)  ($([int]$existing.size) KB)"
} catch {
  if ($_.Exception.Message -match 'HTTP 404') {
    $created = Send 'POST' "$Api/user/repos" @{
      name = $Repo; description = $Description; private = [bool]$Private; auto_init = $false
    }
    Write-Host "已创建仓库: $($created.html_url)"
  } else { throw }
}

# ---------------------------------------------------------------- 上一次提交（有就接上）
$parents = @()
try {
  $ref = Send 'GET' "$Api/repos/$Owner/$Repo/git/ref/heads/$Branch"
  $parents = @($ref.object.sha)
  Write-Host "接在 $($ref.object.sha.Substring(0,7)) 之后"
} catch {
  if ($_.Exception.Message -match 'HTTP 40[49]') { Write-Host "空仓库，这是第一个提交" }
  else { throw }
}

# 全空的仓库在 GitHub 那边还没有 git 对象，写 blob 会 409 —— 先用 Contents API
# 放一个占位文件把仓库初始化、把分支建出来，后面那次提交的 tree 会整体覆盖它。
if ($parents.Count -eq 0) {
  $init = [Convert]::ToBase64String([System.Text.Encoding]::UTF8.GetBytes("# placeholder`n"))
  Send 'PUT' "$Api/repos/$Owner/$Repo/contents/.gitignore" @{
    message = 'chore: initialize repository'
    content = $init
    branch  = $Branch
  } | Out-Null
  $ref = Send 'GET' "$Api/repos/$Owner/$Repo/git/ref/heads/$Branch"
  $parents = @($ref.object.sha)
  Write-Host "已初始化仓库，接在 $($ref.object.sha.Substring(0,7)) 之后"
}

# ---------------------------------------------------------------- 逐个文件写 blob
$tree = New-Object System.Collections.ArrayList
$i = 0
foreach ($f in $files) {
  $i++
  $b64 = [Convert]::ToBase64String([System.IO.File]::ReadAllBytes($f.Full))
  $blob = Send 'POST' "$Api/repos/$Owner/$Repo/git/blobs" @{ content = $b64; encoding = 'base64' }
  [void]$tree.Add(@{ path = $f.Path; mode = '100644'; type = 'blob'; sha = $blob.sha })
  Write-Host ("  [{0,2}/{1}] {2}" -f $i, $files.Count, $f.Path)
}

# ---------------------------------------------------------------- tree → commit → ref
$treeObj = Send 'POST' "$Api/repos/$Owner/$Repo/git/trees" @{ tree = @($tree) }
$commit = Send 'POST' "$Api/repos/$Owner/$Repo/git/commits" @{
  message = $Message
  tree    = $treeObj.sha
  parents = $parents
}
if ($parents.Count -eq 0) {
  Send 'POST' "$Api/repos/$Owner/$Repo/git/refs" @{ ref = "refs/heads/$Branch"; sha = $commit.sha } | Out-Null
} else {
  Send 'PATCH' "$Api/repos/$Owner/$Repo/git/refs/heads/$Branch" @{ sha = $commit.sha; force = $false } | Out-Null
}

Write-Host ""
Write-Host "完成 ✔"
Write-Host "  提交   $($commit.sha.Substring(0,7))  $Message"
Write-Host "  仓库   https://github.com/$Owner/$Repo"
Write-Host "  下载   https://github.com/$Owner/$Repo/archive/refs/heads/$Branch.zip"