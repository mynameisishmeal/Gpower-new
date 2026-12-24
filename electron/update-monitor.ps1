param(
    [Parameter(Mandatory = $true)]
    [string]$ConfigPath
)

$ErrorActionPreference = "SilentlyContinue"

$cfg = $null
try {
    if (Test-Path -LiteralPath $ConfigPath) {
        $raw = Get-Content -LiteralPath $ConfigPath -Raw -Encoding UTF8
        $cfg = $raw | ConvertFrom-Json
    }
} catch {
    $cfg = $null
}

if ($null -eq $cfg) {
    exit 1
}

$targetVersion        = [string]$cfg.targetVersion
$currentVersion       = [string]$cfg.currentVersion
$oldPid               = [int]$cfg.oldPid
$processName          = if ($cfg.processName) { [string]$cfg.processName } else { "Gpower CRM" }
$installDir           = [string]$cfg.installDir
$appExePath           = [string]$cfg.appExePath
$pendingInstallerPath = [string]$cfg.pendingInstallerPath
$autoRelaunch         = [bool]$cfg.autoRelaunch
$scriptPath           = [string]$cfg.scriptPath
$vbsPath              = [string]$cfg.vbsPath
$lockPath             = [string]$cfg.lockPath
$logPath              = [string]$cfg.logPath
$isTestMode           = [bool]$cfg.testMode
$testDurationSeconds  = if ($cfg.testDurationSeconds) { [int]$cfg.testDurationSeconds } else { 0 }

$pendingInstallerName = ""
if ($pendingInstallerPath) {
    $pendingInstallerName = [System.IO.Path]::GetFileNameWithoutExtension($pendingInstallerPath)
}

function Write-MonitorLog {
    param([string]$Message)
    if (-not $logPath) { return }
    try {
        $ts = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ss.fffZ")
        Add-Content -LiteralPath $logPath -Value "[$ts] [UpdateMonitor] $Message" -Encoding UTF8
    } catch {}
}

function Write-ActiveLock {
    param([string]$Phase)
    if (-not $lockPath) { return }
    try {
        $payload = @{
            monitorPid     = $PID
            targetVersion  = $targetVersion
            currentVersion = $currentVersion
            phase          = $Phase
            startedAt      = $startedAt.ToUniversalTime().ToString("o")
            updatedAt      = (Get-Date).ToUniversalTime().ToString("o")
        } | ConvertTo-Json -Compress
        [System.IO.File]::WriteAllText($lockPath, $payload, [System.Text.Encoding]::UTF8)
    } catch {}
}

function Remove-ActiveLock {
    if (-not $lockPath) { return }
    try {
        if (Test-Path -LiteralPath $lockPath) {
            Remove-Item -LiteralPath $lockPath -Force -ErrorAction SilentlyContinue
        }
    } catch {}
}

function Get-SafeStartTime {
    param($Proc)
    try {
        return $Proc.StartTime
    } catch {
        return $null
    }
}

function Get-InstalledPackageVersion {
    if (-not $installDir) { return $null }
    # Legacy unpacked layout (asar: false)
    $pkgPath = Join-Path $installDir "resources\app\package.json"
    if (Test-Path -LiteralPath $pkgPath) {
        try {
            $pkgRaw = Get-Content -LiteralPath $pkgPath -Raw -Encoding UTF8
            $pkgObj = $pkgRaw | ConvertFrom-Json
            if ($pkgObj -and $pkgObj.version) {
                return [string]$pkgObj.version
            }
        } catch {}
    }
    # Modern ASAR layout (asar: true) — read PE ProductVersion directly from Gpower CRM.exe
    if ($appExePath -and (Test-Path -LiteralPath $appExePath)) {
        try {
            $ver = (Get-Item -LiteralPath $appExePath -ErrorAction SilentlyContinue).VersionInfo.ProductVersion
            if ($ver) {
                $clean = ([string]$ver).Trim() -replace '[^0-9.].*$', ''
                if ($clean) { return $clean }
            }
        } catch {}
    }
    return $null
}

function Test-NewInstallFilesPresent {
    param([datetime]$Since)
    if (-not $installDir) { return $false }
    try {
        $asarPath = Join-Path $installDir "resources\app.asar"
        if (Test-Path -LiteralPath $asarPath) {
            $asarItem = Get-Item -LiteralPath $asarPath -ErrorAction SilentlyContinue
            if ($asarItem -and ($asarItem.CreationTime -gt $Since -or $asarItem.LastWriteTime -gt $Since)) {
                return $true
            }
        }
        $pkgPath = Join-Path $installDir "resources\app\package.json"
        if (Test-Path -LiteralPath $pkgPath) {
            $pkgItem = Get-Item -LiteralPath $pkgPath -ErrorAction SilentlyContinue
            if ($pkgItem -and ($pkgItem.CreationTime -gt $Since -or $pkgItem.LastWriteTime -gt $Since)) {
                return $true
            }
        }
        if ($appExePath -and (Test-Path -LiteralPath $appExePath)) {
            $exeItem = Get-Item -LiteralPath $appExePath -ErrorAction SilentlyContinue
            if ($exeItem -and ($exeItem.CreationTime -gt $Since -or $exeItem.LastWriteTime -gt $Since)) {
                return $true
            }
        }
    } catch {}
    return $false
}

function Format-Elapsed {
    param([int]$Seconds)
    if ($Seconds -lt 0) { $Seconds = 0 }
    $mins = [math]::Floor($Seconds / 60)
    $secs = $Seconds % 60
    return ("{0:00}:{1:00}" -f $mins, $secs)
}

function Enable-DoubleBuffer {
    param($Control)
    try {
        $prop = $Control.GetType().GetProperty("DoubleBuffered", [System.Reflection.BindingFlags]"Instance,NonPublic")
        if ($prop) { $prop.SetValue($Control, $true, $null) }
    } catch {}
}

$startedAt = Get-Date
Write-MonitorLog "Monitor started (PID=$PID, current=$currentVersion, target=$targetVersion, oldPid=$oldPid, autoRelaunch=$autoRelaunch)"
Write-ActiveLock -Phase "closing"

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

try {
    Add-Type -TypeDefinition '
using System;
using System.Runtime.InteropServices;
public static class GpowerWin32 {
    [DllImport("user32.dll")]
    public static extern bool SetForegroundWindow(IntPtr hWnd);
    [DllImport("user32.dll")]
    public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
    [DllImport("user32.dll")]
    public static extern bool IsWindowVisible(IntPtr hWnd);
}
'
} catch {}

[System.Windows.Forms.Application]::EnableVisualStyles()

# Colors (Gpower CRM dark slate + emerald palette)
$colBg          = [System.Drawing.Color]::FromArgb(15, 23, 42)
$colCard        = [System.Drawing.Color]::FromArgb(30, 41, 59)
$colBorder      = [System.Drawing.Color]::FromArgb(51, 65, 85)
$colTextMain    = [System.Drawing.Color]::FromArgb(248, 250, 252)
$colTextMuted   = [System.Drawing.Color]::FromArgb(148, 163, 184)
$colTextDim     = [System.Drawing.Color]::FromArgb(100, 116, 139)
$colEmerald     = [System.Drawing.Color]::FromArgb(16, 185, 129)
$colEmeraldDark = [System.Drawing.Color]::FromArgb(6, 78, 59)
$colSky         = [System.Drawing.Color]::FromArgb(56, 189, 248)
$colSkyDark     = [System.Drawing.Color]::FromArgb(12, 74, 110)
$colAmber       = [System.Drawing.Color]::FromArgb(245, 158, 11)
$colAmberDark   = [System.Drawing.Color]::FromArgb(120, 53, 15)

$form = New-Object System.Windows.Forms.Form
$versionLabel = if ($targetVersion) { "v$targetVersion" } else { "Update" }
$form.Text = "Gpower CRM - Updating ($versionLabel)"
$form.ClientSize = New-Object System.Drawing.Size(500, 336)
$form.StartPosition = [System.Windows.Forms.FormStartPosition]::CenterScreen
$form.FormBorderStyle = [System.Windows.Forms.FormBorderStyle]::FixedSingle
$form.MaximizeBox = $false
$form.MinimizeBox = $true
$form.ControlBox = $true
$form.ShowInTaskbar = $true
$form.TopMost = $true
$form.BackColor = $colBg
$form.ForeColor = $colTextMain
$form.Font = New-Object System.Drawing.Font("Segoe UI", 9.5)
Enable-DoubleBuffer $form

# Top colored accent bar
$accentBar = New-Object System.Windows.Forms.Panel
$accentBar.Location = New-Object System.Drawing.Point(0, 0)
$accentBar.Size = New-Object System.Drawing.Size(500, 4)
$accentBar.BackColor = $colEmerald
$form.Controls.Add($accentBar)

# Header Title
$titleLabel = New-Object System.Windows.Forms.Label
$titleLabel.Text = if ($targetVersion) { "Installing Gpower CRM v$targetVersion" } else { "Installing Gpower CRM Update" }
$titleLabel.Font = New-Object System.Drawing.Font("Segoe UI", 13.5, [System.Drawing.FontStyle]::Bold)
$titleLabel.ForeColor = $colTextMain
$titleLabel.AutoSize = $false
$titleLabel.Location = New-Object System.Drawing.Point(22, 18)
$titleLabel.Size = New-Object System.Drawing.Size(318, 28)
$form.Controls.Add($titleLabel)

# Status Badge Pill (top-right)
$badgeLabel = New-Object System.Windows.Forms.Label
$badgeLabel.Text = "STARTING"
$badgeLabel.Font = New-Object System.Drawing.Font("Segoe UI", 8, [System.Drawing.FontStyle]::Bold)
$badgeLabel.ForeColor = $colSky
$badgeLabel.BackColor = $colSkyDark
$badgeLabel.TextAlign = [System.Drawing.ContentAlignment]::MiddleCenter
$badgeLabel.AutoSize = $false
$badgeLabel.Location = New-Object System.Drawing.Point(346, 20)
$badgeLabel.Size = New-Object System.Drawing.Size(132, 24)
$form.Controls.Add($badgeLabel)

# Subtitle
$subtitleLabel = New-Object System.Windows.Forms.Label
$subtitleLabel.Text = "Background update is running. Please wait - Gpower CRM will reopen automatically once complete."
$subtitleLabel.Font = New-Object System.Drawing.Font("Segoe UI", 9)
$subtitleLabel.ForeColor = $colTextMuted
$subtitleLabel.AutoSize = $false
$subtitleLabel.Location = New-Object System.Drawing.Point(22, 50)
$subtitleLabel.Size = New-Object System.Drawing.Size(456, 34)
$form.Controls.Add($subtitleLabel)

# Custom Animated Progress Bar Panel
$script:progressPct = 10
$script:shimmerX = -80
$script:barColor = $colEmerald
$script:isAnimating = $true

# Cached GDI+ objects to avoid allocating per-frame on every paint
$script:trackBrush = New-Object System.Drawing.SolidBrush($colCard)
$script:borderPen  = New-Object System.Drawing.Pen($colBorder, 1)
$script:shimBrush  = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(75, 255, 255, 255))
$script:fillBrushColor = $colEmerald
$script:fillBrush = New-Object System.Drawing.SolidBrush($colEmerald)

$progressPanel = New-Object System.Windows.Forms.Panel
$progressPanel.Location = New-Object System.Drawing.Point(22, 92)
$progressPanel.Size = New-Object System.Drawing.Size(456, 14)
$progressPanel.BackColor = $colCard
Enable-DoubleBuffer $progressPanel
$progressPanel.Add_Paint({
    param($sender, $e)
    $g = $e.Graphics
    $w = $sender.Width
    $h = $sender.Height
    $g.FillRectangle($script:trackBrush, 0, 0, $w, $h)

    if ($script:fillBrushColor -ne $script:barColor) {
        $script:fillBrush.Dispose()
        $script:fillBrush = New-Object System.Drawing.SolidBrush($script:barColor)
        $script:fillBrushColor = $script:barColor
    }

    $fillW = [int]([math]::Max(18, [math]::Min($w, ($w * $script:progressPct / 100.0))))
    $g.FillRectangle($script:fillBrush, 0, 0, $fillW, $h)

    if ($script:isAnimating -and $fillW -gt 24) {
        $shimRect = New-Object System.Drawing.Rectangle($script:shimmerX, 0, 72, $h)
        $g.SetClip((New-Object System.Drawing.Rectangle(0, 0, $fillW, $h)))
        $g.FillRectangle($script:shimBrush, $shimRect)
        $g.ResetClip()
    }

    $g.DrawRectangle($script:borderPen, 0, 0, $w - 1, $h - 1)
})
$form.Controls.Add($progressPanel)

# Live status text + elapsed timer row
$liveDetailLabel = New-Object System.Windows.Forms.Label
$liveDetailLabel.Text = "Closing previous Gpower CRM session..."
$liveDetailLabel.Font = New-Object System.Drawing.Font("Segoe UI", 8.75, [System.Drawing.FontStyle]::Bold)
$liveDetailLabel.ForeColor = $colSky
$liveDetailLabel.AutoSize = $false
$liveDetailLabel.Location = New-Object System.Drawing.Point(22, 114)
$liveDetailLabel.Size = New-Object System.Drawing.Size(356, 20)
$form.Controls.Add($liveDetailLabel)

$elapsedLabel = New-Object System.Windows.Forms.Label
$elapsedLabel.Text = "Elapsed: 00:00"
$elapsedLabel.Font = New-Object System.Drawing.Font("Consolas", 8.75)
$elapsedLabel.ForeColor = $colTextMuted
$elapsedLabel.TextAlign = [System.Drawing.ContentAlignment]::MiddleRight
$elapsedLabel.AutoSize = $false
$elapsedLabel.Location = New-Object System.Drawing.Point(380, 114)
$elapsedLabel.Size = New-Object System.Drawing.Size(98, 20)
$form.Controls.Add($elapsedLabel)

# 4-Stage Live Detection Card
$stageCard = New-Object System.Windows.Forms.Panel
$stageCard.Location = New-Object System.Drawing.Point(22, 144)
$stageCard.Size = New-Object System.Drawing.Size(456, 122)
$stageCard.BackColor = $colCard
$stageCard.Add_Paint({
    param($sender, $e)
    $pen = New-Object System.Drawing.Pen($colBorder, 1)
    $e.Graphics.DrawRectangle($pen, 0, 0, $sender.Width - 1, $sender.Height - 1)
    $pen.Dispose()
})
$form.Controls.Add($stageCard)

$stepNames = @(
    $(if ($currentVersion) { "Close previous Gpower CRM (v$currentVersion)" } else { "Close previous Gpower CRM window" }),
    "Remove old program files in background",
    $(if ($targetVersion) { "Extract & install Gpower CRM v$targetVersion" } else { "Extract & install new program files" }),
    $(if ($autoRelaunch) { "Reopen Gpower CRM automatically" } else { "Finish background installation" })
)

$fontStepRegular = New-Object System.Drawing.Font("Segoe UI", 9, [System.Drawing.FontStyle]::Regular)
$fontStepBold    = New-Object System.Drawing.Font("Segoe UI", 9, [System.Drawing.FontStyle]::Bold)

$stepLabels = @()
for ($i = 0; $i -lt 4; $i++) {
    $lbl = New-Object System.Windows.Forms.Label
    $lbl.Text = "  [ ]  " + $stepNames[$i]
    $lbl.Font = $fontStepRegular
    $lbl.ForeColor = $colTextDim
    $lbl.AutoSize = $false
    $lbl.Location = New-Object System.Drawing.Point(12, (12 + ($i * 25)))
    $lbl.Size = New-Object System.Drawing.Size(432, 22)
    $stageCard.Controls.Add($lbl)
    $stepLabels += $lbl
}

# Footer hint + action buttons
$footerHint = New-Object System.Windows.Forms.Label
$footerHint.Text = "Typical update time: 1-5 minutes. You may minimize this window while waiting."
$footerHint.Font = New-Object System.Drawing.Font("Segoe UI", 8)
$footerHint.ForeColor = $colTextDim
$footerHint.AutoSize = $false
$footerHint.Location = New-Object System.Drawing.Point(22, 286)
$footerHint.Size = New-Object System.Drawing.Size(346, 32)
$form.Controls.Add($footerHint)

$minimizeBtn = New-Object System.Windows.Forms.Button
$minimizeBtn.Text = "Minimize"
$minimizeBtn.Font = New-Object System.Drawing.Font("Segoe UI", 8.5, [System.Drawing.FontStyle]::Bold)
$minimizeBtn.ForeColor = $colTextMain
$minimizeBtn.BackColor = $colCard
$minimizeBtn.FlatStyle = [System.Windows.Forms.FlatStyle]::Flat
$minimizeBtn.FlatAppearance.BorderColor = $colBorder
$minimizeBtn.Location = New-Object System.Drawing.Point(384, 284)
$minimizeBtn.Size = New-Object System.Drawing.Size(94, 32)
$minimizeBtn.Cursor = [System.Windows.Forms.Cursors]::Hand
$minimizeBtn.Add_Click({
    $form.WindowState = [System.Windows.Forms.FormWindowState]::Minimized
})
$form.Controls.Add($minimizeBtn)

# Recovery / Action buttons (hidden until stalled or complete-without-relaunch)
$retryBtn = New-Object System.Windows.Forms.Button
$retryBtn.Text = "Run Installer Now"
$retryBtn.Font = New-Object System.Drawing.Font("Segoe UI", 8.75, [System.Drawing.FontStyle]::Bold)
$retryBtn.ForeColor = [System.Drawing.Color]::White
$retryBtn.BackColor = $colEmerald
$retryBtn.FlatStyle = [System.Windows.Forms.FlatStyle]::Flat
$retryBtn.FlatAppearance.BorderSize = 0
$retryBtn.Location = New-Object System.Drawing.Point(22, 284)
$retryBtn.Size = New-Object System.Drawing.Size(156, 32)
$retryBtn.Cursor = [System.Windows.Forms.Cursors]::Hand
$retryBtn.Visible = $false
$form.Controls.Add($retryBtn)

$openAppBtn = New-Object System.Windows.Forms.Button
$openAppBtn.Text = "Open Gpower CRM"
$openAppBtn.Font = New-Object System.Drawing.Font("Segoe UI", 8.75, [System.Drawing.FontStyle]::Bold)
$openAppBtn.ForeColor = $colTextMain
$openAppBtn.BackColor = $colCard
$openAppBtn.FlatStyle = [System.Windows.Forms.FlatStyle]::Flat
$openAppBtn.FlatAppearance.BorderColor = $colBorder
$openAppBtn.Location = New-Object System.Drawing.Point(188, 284)
$openAppBtn.Size = New-Object System.Drawing.Size(156, 32)
$openAppBtn.Cursor = [System.Windows.Forms.Cursors]::Hand
$openAppBtn.Visible = $false
$form.Controls.Add($openAppBtn)

$closeBtn = New-Object System.Windows.Forms.Button
$closeBtn.Text = "Close"
$closeBtn.Font = New-Object System.Drawing.Font("Segoe UI", 8.75, [System.Drawing.FontStyle]::Bold)
$closeBtn.ForeColor = $colTextMuted
$closeBtn.BackColor = $colBg
$closeBtn.FlatStyle = [System.Windows.Forms.FlatStyle]::Flat
$closeBtn.FlatAppearance.BorderColor = $colBorder
$closeBtn.Location = New-Object System.Drawing.Point(384, 284)
$closeBtn.Size = New-Object System.Drawing.Size(94, 32)
$closeBtn.Cursor = [System.Windows.Forms.Cursors]::Hand
$closeBtn.Visible = $false
$form.Controls.Add($closeBtn)

# State machine variables
$script:phase = "closing"
$script:allowUserClose = $false
$script:everSawInstaller = $false
$script:sawUninstallGap = $false
$script:newVersionDetected = $false
$script:installerEndedAt = $null
$script:relaunchTriggered = $false
$script:launchPhaseStartedAt = $null
$script:completedAt = $null
$script:lastLockPhase = "closing"

function Update-StepChecklist {
    param([int]$ActiveStep, [bool]$AllDone = $false, [bool]$IsStalled = $false)
    for ($i = 0; $i -lt 4; $i++) {
        $lbl = $stepLabels[$i]
        if ($AllDone -or $i -lt $ActiveStep) {
            $lbl.Text = "  [OK]  " + $stepNames[$i]
            $lbl.ForeColor = $colEmerald
            $lbl.Font = $fontStepRegular
        } elseif ($i -eq $ActiveStep) {
            if ($IsStalled) {
                $lbl.Text = "  [!]   " + $stepNames[$i]
                $lbl.ForeColor = $colAmber
                $lbl.Font = $fontStepBold
            } else {
                $lbl.Text = "  [>>]  " + $stepNames[$i]
                $lbl.ForeColor = $colTextMain
                $lbl.Font = $fontStepBold
            }
        } else {
            $lbl.Text = "  [ ]   " + $stepNames[$i]
            $lbl.ForeColor = $colTextDim
            $lbl.Font = $fontStepRegular
        }
    }
}

function Set-Badge {
    param([string]$Text, $FgColor, $BgColor)
    $badgeLabel.Text = $Text
    $badgeLabel.ForeColor = $FgColor
    $badgeLabel.BackColor = $BgColor
    $accentBar.BackColor = $FgColor
}

function Show-RecoveryButtons {
    param([bool]$ShowRetry)
    $footerHint.Visible = $false
    $minimizeBtn.Visible = $false
    $retryBtn.Visible = $ShowRetry -and $pendingInstallerPath -and (Test-Path -LiteralPath $pendingInstallerPath)
    $openAppBtn.Visible = $appExePath -and (Test-Path -LiteralPath $appExePath)
    if (-not $retryBtn.Visible -and $openAppBtn.Visible) {
        $openAppBtn.Location = New-Object System.Drawing.Point(22, 284)
        $openAppBtn.BackColor = $colEmerald
        $openAppBtn.ForeColor = [System.Drawing.Color]::White
        $openAppBtn.FlatAppearance.BorderSize = 0
    } else {
        $openAppBtn.Location = New-Object System.Drawing.Point(188, 284)
    }
    $closeBtn.Visible = $true
    $script:allowUserClose = $true
}

$retryBtn.Add_Click({
    if ($pendingInstallerPath -and (Test-Path -LiteralPath $pendingInstallerPath)) {
        try {
            Write-MonitorLog "User clicked Run Installer Now: $pendingInstallerPath"
            Start-Process -FilePath $pendingInstallerPath -ArgumentList "--updated"
            $script:phase = "installing"
            $script:everSawInstaller = $true
            $script:installerEndedAt = $null
            $script:allowUserClose = $false
            $script:isAnimating = $true
            $script:barColor = $colEmerald
            $retryBtn.Visible = $false
            $openAppBtn.Visible = $false
            $closeBtn.Visible = $false
            $footerHint.Visible = $true
            $minimizeBtn.Visible = $true
            $subtitleLabel.Text = "Installer launched. Follow any on-screen prompt or wait for installation to finish."
            $liveDetailLabel.Text = "Installer launched - waiting for v$targetVersion..."
            $liveDetailLabel.ForeColor = $colEmerald
            Set-Badge -Text "INSTALLING" -FgColor $colEmerald -BgColor $colEmeraldDark
            Write-ActiveLock -Phase "installing"
        } catch {
            Write-MonitorLog "Failed to start installer manually: $($_.Exception.Message)"
        }
    }
})

$openAppBtn.Add_Click({
    if ($appExePath -and (Test-Path -LiteralPath $appExePath)) {
        try {
            Write-MonitorLog "User clicked Open Gpower CRM: $appExePath"
            Remove-ActiveLock
            Start-Process -FilePath $appExePath
            $script:allowUserClose = $true
            $form.Close()
        } catch {
            Write-MonitorLog "Failed to launch Gpower CRM: $($_.Exception.Message)"
        }
    }
})

$closeBtn.Add_Click({
    $script:allowUserClose = $true
    $form.Close()
})

# Prevent accidental X close while actively installing - minimize to taskbar instead
$form.Add_FormClosing({
    param($sender, $e)
    if (-not $script:allowUserClose -and $e.CloseReason -eq [System.Windows.Forms.CloseReason]::UserClosing) {
        $e.Cancel = $true
        $form.WindowState = [System.Windows.Forms.FormWindowState]::Minimized
    }
})

$form.Add_Shown({
    try {
        $form.Activate()
        [GpowerWin32]::SetForegroundWindow($form.Handle) | Out-Null
        $vis = [GpowerWin32]::IsWindowVisible($form.Handle)
        Write-MonitorLog "Window shown (Handle=$($form.Handle), IsWindowVisible=$vis, Bounds=$($form.Bounds))"
    } catch {
        Write-MonitorLog "Window shown (basic WinForms activation)"
    }
})

# Lightweight shimmer animation timer (220ms keeps UI smooth with negligible CPU)
$animTimer = New-Object System.Windows.Forms.Timer
$animTimer.Interval = 220
$animTimer.Add_Tick({
    if ($script:isAnimating -and $form.WindowState -ne [System.Windows.Forms.FormWindowState]::Minimized) {
        $script:shimmerX += 32
        if ($script:shimmerX -gt 480) {
            $script:shimmerX = -80
        }
        $progressPanel.Invalidate()
    }
})

# Targeted process patterns so we never enumerate all ~250 OS processes every tick
$watchedProcessNames = @(
    $processName,
    "Gpower-CRM-Setup*",
    "old-uninstaller*",
    "Uninstall Gpower CRM*",
    "Au_*",
    "elevate"
)
if ($pendingInstallerName -and ($watchedProcessNames -notcontains $pendingInstallerName)) {
    $watchedProcessNames += $pendingInstallerName
}

# Real-time system detection timer (2500ms keeps installer CPU headroom near 100%)
$pollTimer = New-Object System.Windows.Forms.Timer
$pollTimer.Interval = 2500
$pollTimer.Add_Tick({
    $now = Get-Date
    $elapsed = [int]($now - $startedAt).TotalSeconds
    $elapsedLabel.Text = "Elapsed: $(Format-Elapsed $elapsed)"

    # Optional self-test mode (for live verification without modifying installed app)
    if ($isTestMode -and $testDurationSeconds -gt 0) {
        if ($elapsed -lt [math]::Max(1, [int]($testDurationSeconds * 0.25))) {
            Update-StepChecklist -ActiveStep 0
            $script:progressPct = 18
            $liveDetailLabel.Text = "Test mode: closing previous session..."
            Set-Badge -Text "CLOSING APP" -FgColor $colSky -BgColor $colSkyDark
        } elseif ($elapsed -lt [math]::Max(2, [int]($testDurationSeconds * 0.55))) {
            Update-StepChecklist -ActiveStep 1
            $script:progressPct = 45
            $liveDetailLabel.Text = "Test mode: removing old program files..."
            Set-Badge -Text "INSTALLING" -FgColor $colEmerald -BgColor $colEmeraldDark
        } elseif ($elapsed -lt [math]::Max(3, [int]($testDurationSeconds * 0.85))) {
            Update-StepChecklist -ActiveStep 2
            $script:progressPct = 78
            $liveDetailLabel.Text = "Test mode: extracting v$targetVersion..."
            Set-Badge -Text "INSTALLING" -FgColor $colEmerald -BgColor $colEmeraldDark
        } else {
            Update-StepChecklist -ActiveStep 3 -AllDone $true
            $script:progressPct = 100
            $script:isAnimating = $false
            $liveDetailLabel.Text = "Test mode complete!"
            Set-Badge -Text "READY" -FgColor $colEmerald -BgColor $colEmeraldDark
            $progressPanel.Invalidate()
        }
        if ($elapsed -ge $testDurationSeconds) {
            Write-MonitorLog "Test mode completed cleanly after ${elapsed}s"
            $script:allowUserClose = $true
            $pollTimer.Stop()
            $animTimer.Stop()
            $form.Close()
        }
        return
    }

    $procs = Get-Process -Name $watchedProcessNames -ErrorAction SilentlyContinue

    # 1. Detect old vs new Gpower CRM processes
    $oldAppProcs = @()
    $newAppProcs = @()
    $newAppVisible = $null
    foreach ($p in $procs) {
        if ($p.ProcessName -eq $processName) {
            $st = Get-SafeStartTime $p
            if ($p.Id -eq $oldPid -or ($null -ne $st -and $st -le $startedAt.AddSeconds(2))) {
                $oldAppProcs += $p
            } elseif ($null -ne $st -and $st -gt $startedAt.AddSeconds(2)) {
                $newAppProcs += $p
                if ($p.MainWindowHandle -ne [IntPtr]::Zero -and $null -eq $newAppVisible) {
                    $newAppVisible = $p
                }
            }
        }
    }
    $oldAppRunning = ($oldAppProcs.Count -gt 0)
    $newAppRunning = ($newAppProcs.Count -gt 0)

    # 2. Detect active NSIS installer / uninstaller background processes
    $installerProc = $null
    $uninstallerProc = $null
    foreach ($p in $procs) {
        $pn = $p.ProcessName
        if ($pn -like "old-uninstaller*" -or $pn -like "Uninstall Gpower CRM*" -or $pn -like "Au_*") {
            $uninstallerProc = $p
        } elseif (
            $pn -like "Gpower-CRM-Setup*" -or
            ($pendingInstallerName -and $pn -eq $pendingInstallerName) -or
            $pn -eq "elevate"
        ) {
            $installerProc = $p
        }
    }
    $anyInstallerRunning = ($null -ne $installerProc) -or ($null -ne $uninstallerProc)

    if ($anyInstallerRunning) {
        if (-not $script:everSawInstaller) {
            $detectedName = if ($installerProc) { "$($installerProc.ProcessName) (PID $($installerProc.Id))" } else { "$($uninstallerProc.ProcessName) (PID $($uninstallerProc.Id))" }
            Write-MonitorLog "Detected background installer active: $detectedName"
        }
        $script:everSawInstaller = $true
        $script:installerEndedAt = $null
    } elseif ($script:everSawInstaller -and $null -eq $script:installerEndedAt) {
        $script:installerEndedAt = $now
        Write-MonitorLog "Background installer process exited after ${elapsed}s"
    }

    # 3. Lightweight O(1) install directory & package.json version detection
    $installedVer = Get-InstalledPackageVersion
    if ($null -eq $installedVer -and $elapsed -ge 3) {
        $script:sawUninstallGap = $true
    }
    if ($targetVersion -and $installedVer -eq $targetVersion) {
        if (-not $script:newVersionDetected) {
            Write-MonitorLog "Verified new version v$targetVersion on disk at ${elapsed}s"
        }
        $script:newVersionDetected = $true
    } elseif ($script:sawUninstallGap -and (Test-NewInstallFilesPresent -Since $startedAt)) {
        $script:newVersionDetected = $true
    }

    # 4. Handle completion when new Gpower CRM window is visibly open!
    if ($newAppVisible -and $elapsed -ge 4 -and -not $anyInstallerRunning) {
        if ($script:phase -ne "complete") {
            $script:phase = "complete"
            $script:completedAt = $now
            $script:progressPct = 100
            $script:isAnimating = $false
            $script:barColor = $colEmerald
            Remove-ActiveLock
            Update-StepChecklist -ActiveStep 3 -AllDone $true
            Set-Badge -Text "COMPLETE" -FgColor $colEmerald -BgColor $colEmeraldDark
            $liveDetailLabel.Text = "Gpower CRM $versionLabel is ready!"
            $liveDetailLabel.ForeColor = $colEmerald
            $form.Text = "Gpower CRM - Update Complete"
            $progressPanel.Invalidate()
            Write-MonitorLog "New Gpower CRM window detected (PID=$($newAppVisible.Id)). Closing monitor."
        }
        if ((($now - $script:completedAt).TotalSeconds) -ge 1.5) {
            $script:allowUserClose = $true
            $pollTimer.Stop()
            $animTimer.Stop()
            $form.Close()
        }
        return
    }

    # 5. State machine transitions
    if ($script:phase -eq "stalled") {
        # Stay in recovery mode unless installer starts up again (e.g., user ran it)
        if ($anyInstallerRunning) {
            $script:phase = "installing"
            $script:allowUserClose = $false
            $script:isAnimating = $true
            $script:barColor = $colEmerald
            $retryBtn.Visible = $false
            $openAppBtn.Visible = $false
            $closeBtn.Visible = $false
            $footerHint.Visible = $true
            $minimizeBtn.Visible = $true
            Write-ActiveLock -Phase "installing"
        } else {
            return
        }
    }

    # Installer finished (or new version confirmed & installer no longer running)
    $installerFinished = ($script:newVersionDetected -and -not $anyInstallerRunning) -or
                         ($script:everSawInstaller -and -not $anyInstallerRunning -and $null -ne $script:installerEndedAt -and (($now - $script:installerEndedAt).TotalSeconds -ge 3) -and $script:newVersionDetected)

    if ($installerFinished) {
        if ($script:phase -ne "launching") {
            $script:phase = "launching"
            $script:launchPhaseStartedAt = $now
            Remove-ActiveLock
            if ($form.WindowState -eq [System.Windows.Forms.FormWindowState]::Minimized) {
                $form.WindowState = [System.Windows.Forms.FormWindowState]::Normal
            }
            Write-MonitorLog "Entered launching phase (autoRelaunch=$autoRelaunch, newAppRunning=$newAppRunning)"
        }

        if (-not $autoRelaunch) {
            # User had manually closed the app (autoInstallOnAppQuit)
            Update-StepChecklist -ActiveStep 3 -AllDone $true
            $script:progressPct = 100
            $script:isAnimating = $false
            $script:barColor = $colEmerald
            Set-Badge -Text "UPDATED" -FgColor $colEmerald -BgColor $colEmeraldDark
            $titleLabel.Text = "Gpower CRM Updated to $versionLabel"
            $subtitleLabel.Text = "Background installation finished cleanly. You can reopen Gpower CRM anytime."
            $liveDetailLabel.Text = "Update $versionLabel installed successfully!"
            $liveDetailLabel.ForeColor = $colEmerald
            $form.Text = "Gpower CRM - Updated ($versionLabel)"
            Show-RecoveryButtons -ShowRetry $false
            $progressPanel.Invalidate()
            if ((($now - $script:launchPhaseStartedAt).TotalSeconds) -ge 10) {
                $script:allowUserClose = $true
                $pollTimer.Stop()
                $animTimer.Stop()
                $form.Close()
            }
            return
        }

        Update-StepChecklist -ActiveStep 3
        $script:progressPct = 95
        $script:barColor = $colSky
        Set-Badge -Text "RELAUNCHING" -FgColor $colSky -BgColor $colSkyDark
        $form.Text = "Gpower CRM - Reopening ($versionLabel)"

        $launchElapsed = ($now - $script:launchPhaseStartedAt).TotalSeconds
        if ($newAppRunning) {
            $liveDetailLabel.Text = "Gpower CRM $versionLabel is starting up..."
            $liveDetailLabel.ForeColor = $colSky
        } elseif ($launchElapsed -ge 7 -and -not $script:relaunchTriggered) {
            $script:relaunchTriggered = $true
            if ($appExePath -and (Test-Path -LiteralPath $appExePath)) {
                Write-MonitorLog "NSIS did not reopen Gpower CRM within 7s - auto-launching $appExePath"
                $liveDetailLabel.Text = "Opening Gpower CRM $versionLabel..."
                try {
                    Start-Process -FilePath $appExePath -ArgumentList "--updated"
                } catch {
                    Write-MonitorLog "Auto-launch failed: $($_.Exception.Message)"
                }
            }
        } else {
            $liveDetailLabel.Text = "Update $versionLabel verified - reopening Gpower CRM..."
            $liveDetailLabel.ForeColor = $colSky
        }

        # Fallback button if startup takes >45s
        if ($launchElapsed -ge 45) {
            $subtitleLabel.Text = "Update $versionLabel is installed! Click below if Gpower CRM has not appeared yet."
            Show-RecoveryButtons -ShowRetry $false
        }
        $progressPanel.Invalidate()
        return
    }

    # Check for stalled / aborted silent installer (no installer running, old app closed, version unchanged!)
    $installerAborted = ($script:everSawInstaller -and -not $anyInstallerRunning -and $null -ne $script:installerEndedAt -and (($now - $script:installerEndedAt).TotalSeconds -ge 7) -and -not $script:newVersionDetected)
    $installerNeverStarted = (-not $script:everSawInstaller -and -not $oldAppRunning -and $elapsed -ge 22 -and -not $script:newVersionDetected)

    if ($installerAborted -or $installerNeverStarted) {
        $script:phase = "stalled"
        $script:isAnimating = $false
        $script:barColor = $colAmber
        Remove-ActiveLock
        if ($form.WindowState -eq [System.Windows.Forms.FormWindowState]::Minimized) {
            $form.WindowState = [System.Windows.Forms.FormWindowState]::Normal
        }
        Update-StepChecklist -ActiveStep 2 -IsStalled $true
        Set-Badge -Text "ACTION NEEDED" -FgColor $colAmber -BgColor $colAmberDark
        $shownVer = if ($installedVer) { "v$installedVer" } elseif ($currentVersion) { "v$currentVersion" } else { "previous version" }
        $subtitleLabel.Text = "The background update did not finish automatically (still on $shownVer). Click 'Run Installer Now' to complete the update."
        $liveDetailLabel.Text = "Background installer stopped before applying $versionLabel."
        $liveDetailLabel.ForeColor = $colAmber
        $form.Text = "Gpower CRM - Update Needs Attention"
        Show-RecoveryButtons -ShowRetry $true
        $progressPanel.Invalidate()
        Write-MonitorLog "Detected stalled/aborted update (everSawInstaller=$script:everSawInstaller, installedVer=$installedVer, elapsed=${elapsed}s)"
        return
    }

    # Active installation phases
    if ($oldAppRunning -and -not $anyInstallerRunning) {
        $script:phase = "closing"
        Update-StepChecklist -ActiveStep 0
        $script:progressPct = [math]::Min(18, 8 + $elapsed)
        $script:barColor = $colSky
        Set-Badge -Text "CLOSING APP" -FgColor $colSky -BgColor $colSkyDark
        $liveDetailLabel.Text = "Closing previous Gpower CRM session..."
        $liveDetailLabel.ForeColor = $colSky
        $form.Text = "Gpower CRM - Closing to Update ($versionLabel)"
    } elseif ($null -ne $uninstallerProc -or ($script:sawUninstallGap -and -not $script:newVersionDetected -and -not (Test-NewInstallFilesPresent -Since $startedAt))) {
        $script:phase = "uninstalling"
        Update-StepChecklist -ActiveStep 1
        $script:progressPct = [math]::Min(44, 22 + [int]($elapsed / 5))
        $script:barColor = $colEmerald
        Set-Badge -Text "UNINSTALLING" -FgColor $colEmerald -BgColor $colEmeraldDark
        $liveDetailLabel.Text = "Background installer active - removing old files..."
        $liveDetailLabel.ForeColor = $colEmerald
        $form.Text = "Gpower CRM - Updating ($versionLabel) [Removing Old Files]"
    } elseif ($anyInstallerRunning -or $script:newVersionDetected) {
        $script:phase = "installing"
        if ($script:newVersionDetected -or (Test-NewInstallFilesPresent -Since $startedAt)) {
            Update-StepChecklist -ActiveStep 2
            $script:progressPct = [math]::Min(90, 50 + [int]($elapsed / 6))
            $liveDetailLabel.Text = "Background installer active - installing $versionLabel..."
            $form.Text = "Gpower CRM - Installing $versionLabel"
        } elseif ($elapsed -lt 40) {
            Update-StepChecklist -ActiveStep 1
            $script:progressPct = [math]::Min(42, 20 + [int]($elapsed / 2))
            $liveDetailLabel.Text = "Background installer active - preparing upgrade..."
            $form.Text = "Gpower CRM - Updating ($versionLabel)"
        } else {
            Update-StepChecklist -ActiveStep 2
            $script:progressPct = [math]::Min(86, 44 + [int](($elapsed - 40) / 5))
            $liveDetailLabel.Text = "Background installer active - extracting $versionLabel files..."
            $form.Text = "Gpower CRM - Installing $versionLabel"
        }
        $script:barColor = $colEmerald
        Set-Badge -Text "INSTALLING" -FgColor $colEmerald -BgColor $colEmeraldDark
        $liveDetailLabel.ForeColor = $colEmerald
    } else {
        # Hand-off moment right after old app closed, waiting a few seconds for NSIS to appear
        $script:phase = "closing"
        Update-StepChecklist -ActiveStep 0
        $script:progressPct = [math]::Min(22, 12 + $elapsed)
        $script:barColor = $colSky
        Set-Badge -Text "STARTING" -FgColor $colSky -BgColor $colSkyDark
        $liveDetailLabel.Text = "Starting background installer for $versionLabel..."
        $liveDetailLabel.ForeColor = $colSky
    }

    if ($script:phase -ne $script:lastLockPhase) {
        $script:lastLockPhase = $script:phase
        Write-ActiveLock -Phase $script:phase
    }

    # Footer hint updated to reflect fast ASAR installs
    if ($elapsed -ge 900) {
        Write-MonitorLog "Reached 15-minute safety timeout. Exiting monitor."
        Remove-ActiveLock
        $script:allowUserClose = $true
        $pollTimer.Stop()
        $animTimer.Stop()
        $form.Close()
        return
    }

    $progressPanel.Invalidate()
})

Update-StepChecklist -ActiveStep 0
$animTimer.Start()
$pollTimer.Start()

try {
    [void]$form.ShowDialog()
} finally {
    try { $animTimer.Stop(); $animTimer.Dispose() } catch {}
    try { $pollTimer.Stop(); $pollTimer.Dispose() } catch {}
    try { $script:trackBrush.Dispose() } catch {}
    try { $script:borderPen.Dispose() } catch {}
    try { $script:shimBrush.Dispose() } catch {}
    try { $script:fillBrush.Dispose() } catch {}
    Remove-ActiveLock
    Write-MonitorLog "Monitor exiting cleanly."

    foreach ($tmpFile in @($ConfigPath, $vbsPath, $scriptPath)) {
        if ($tmpFile -and (Test-Path -LiteralPath $tmpFile)) {
            Remove-Item -LiteralPath $tmpFile -Force -ErrorAction SilentlyContinue
        }
    }
}
