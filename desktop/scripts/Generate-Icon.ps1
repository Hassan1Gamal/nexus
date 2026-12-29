<#
.SYNOPSIS
    Generates a museum-grade, multi-resolution Obsidian Matte Windows icon (nexus.ico)
    for Project Nexus using GDI+ vector drawing.
#>
param(
    [string]$OutPath = (Join-Path $PSScriptRoot '..\assets\nexus.ico'),
    [string]$PngPreviewPath = (Join-Path $PSScriptRoot '..\assets\nexus-256.png')
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

$outDir = Split-Path -Parent $OutPath
if (!(Test-Path $outDir)) {
    New-Item -ItemType Directory -Force -Path $outDir | Out-Null
}

function New-RoundedRectPath {
    param([float]$X, [float]$Y, [float]$Width, [float]$Height, [float]$Radius)
    $path = New-Object System.Drawing.Drawing2D.GraphicsPath
    $d = $Radius * 2.0
    $path.AddArc($X, $Y, $d, $d, 180, 90)
    $path.AddArc($X + $Width - $d, $Y, $d, $d, 270, 90)
    $path.AddArc($X + $Width - $d, $Y + $Height - $d, $d, $d, 0, 90)
    $path.AddArc($X, $Y + $Height - $d, $d, $d, 90, 90)
    $path.CloseFigure()
    return $path
}

function Render-NexusBitmap {
    param([int]$Size)

    $bmp = New-Object System.Drawing.Bitmap($Size, $Size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    $g.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality
    $g.Clear([System.Drawing.Color]::Transparent)

    $s = [float]$Size
    $pad = [float]($s * 0.055)
    $box = [float]($s - ($pad * 2.0))
    $radius = [float]($box * 0.24)

    # 1. Deep Obsidian Matte squircle base (#15161D -> #09090C)
    $bgPath = New-RoundedRectPath -X $pad -Y $pad -Width $box -Height $box -Radius $radius
    $bgBrush = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
        [System.Drawing.PointF]::new($pad, ($pad - 2.0)),
        [System.Drawing.PointF]::new(($pad + $box), ($pad + $box + 2.0)),
        [System.Drawing.Color]::FromArgb(255, 22, 23, 30),
        [System.Drawing.Color]::FromArgb(255, 8, 8, 11)
    )
    $g.FillPath($bgBrush, $bgPath)

    # 2. Subtle Obsidian ambient top spotlight & indigo bottom-right depth
    $g.SetClip($bgPath)
    $glowPath = New-Object System.Drawing.Drawing2D.GraphicsPath
    $glowPath.AddEllipse([System.Drawing.RectangleF]::new(([float]($s * -0.15)), ([float]($s * -0.25)), ([float]($s * 1.15)), ([float]($s * 1.15))))
    $glowBrush = New-Object System.Drawing.Drawing2D.PathGradientBrush($glowPath)
    $glowBrush.CenterPoint = [System.Drawing.PointF]::new(([float]($s * 0.30)), ([float]($s * 0.18)))
    $glowBrush.CenterColor = [System.Drawing.Color]::FromArgb(46, 56, 189, 248)
    $glowBrush.SurroundColors = @([System.Drawing.Color]::FromArgb(0, 8, 8, 11))
    $g.FillPath($glowBrush, $glowPath)

    $glow2Path = New-Object System.Drawing.Drawing2D.GraphicsPath
    $glow2Path.AddEllipse([System.Drawing.RectangleF]::new(([float]($s * 0.12)), ([float]($s * 0.18)), ([float]($s * 1.10)), ([float]($s * 1.10))))
    $glow2Brush = New-Object System.Drawing.Drawing2D.PathGradientBrush($glow2Path)
    $glow2Brush.CenterPoint = [System.Drawing.PointF]::new(([float]($s * 0.78)), ([float]($s * 0.82)))
    $glow2Brush.CenterColor = [System.Drawing.Color]::FromArgb(36, 99, 102, 241)
    $glow2Brush.SurroundColors = @([System.Drawing.Color]::FromArgb(0, 8, 8, 11))
    $g.FillPath($glow2Brush, $glow2Path)
    $g.ResetClip()

    # 3. Crisp specular metallic rim
    $rimWidth = [float][Math]::Max(1.0, $s * 0.018)
    $rimBrush = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
        [System.Drawing.PointF]::new($pad, ($pad - 2.0)),
        [System.Drawing.PointF]::new($pad, ($pad + $box + 2.0)),
        [System.Drawing.Color]::FromArgb(110, 255, 255, 255),
        [System.Drawing.Color]::FromArgb(24, 148, 163, 184)
    )
    $rimPen = New-Object System.Drawing.Pen($rimBrush, $rimWidth)
    $g.DrawPath($rimPen, $bgPath)

    # 4. Futuristic Geometric "N" glyph (extended gradient bounds prevent cap-wrap artifacts)
    $leftX = [float]($s * 0.305)
    $rightX = [float]($s * 0.695)
    $topY = [float]($s * 0.285)
    $botY = [float]($s * 0.715)
    $stroke = [float][Math]::Max(1.8, $s * 0.082)
    $ext = [float]($stroke * 1.5)

    # Soft cyan ambient glow behind diagonal
    $diagGlowPath = New-Object System.Drawing.Drawing2D.GraphicsPath
    $diagGlowPath.AddEllipse([System.Drawing.RectangleF]::new(([float]($s * 0.18)), ([float]($s * 0.18)), ([float]($s * 0.64)), ([float]($s * 0.64))))
    $diagGlowBrush = New-Object System.Drawing.Drawing2D.PathGradientBrush($diagGlowPath)
    $diagGlowBrush.CenterPoint = [System.Drawing.PointF]::new(([float]($s * 0.50)), ([float]($s * 0.50)))
    $diagGlowBrush.CenterColor = [System.Drawing.Color]::FromArgb(44, 56, 189, 248)
    $diagGlowBrush.SurroundColors = @([System.Drawing.Color]::FromArgb(0, 8, 8, 11))
    $g.FillPath($diagGlowBrush, $diagGlowPath)

    # Left & Right brushed titanium pillars
    $pillarBrush = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
        [System.Drawing.PointF]::new(0.0, ($topY - $ext)),
        [System.Drawing.PointF]::new(0.0, ($botY + $ext)),
        [System.Drawing.Color]::FromArgb(255, 248, 250, 252),
        [System.Drawing.Color]::FromArgb(255, 162, 174, 192)
    )
    $pillarBrush.WrapMode = [System.Drawing.Drawing2D.WrapMode]::TileFlipXY
    $pillarPen = New-Object System.Drawing.Pen($pillarBrush, $stroke)
    $pillarPen.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
    $pillarPen.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
    $g.DrawLine($pillarPen, $leftX, $botY, $leftX, $topY)
    $g.DrawLine($pillarPen, $rightX, $botY, $rightX, $topY)

    # Diagonal luminous nexus bridge (crisp white -> electric cyan)
    $diagBrush = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
        [System.Drawing.PointF]::new(($leftX - $ext), ($topY - $ext)),
        [System.Drawing.PointF]::new(($rightX + $ext), ($botY + $ext)),
        [System.Drawing.Color]::FromArgb(255, 255, 255, 255),
        [System.Drawing.Color]::FromArgb(255, 56, 189, 248)
    )
    $diagBrush.WrapMode = [System.Drawing.Drawing2D.WrapMode]::TileFlipXY
    $diagPen = New-Object System.Drawing.Pen($diagBrush, $stroke)
    $diagPen.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
    $diagPen.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
    $g.DrawLine($diagPen, $leftX, $topY, $rightX, $botY)

    # 5. Soft radial-glow emerald live status dot at top-right node
    if ($Size -ge 24) {
        $dotR = [float]($s * 0.044)
        $dotHaloR = [float]($dotR * 3.1)
        $dotHaloPath = New-Object System.Drawing.Drawing2D.GraphicsPath
        $dotHaloPath.AddEllipse([System.Drawing.RectangleF]::new(($rightX - $dotHaloR), ($topY - $dotHaloR), ($dotHaloR * 2.0), ($dotHaloR * 2.0)))
        $dotHaloBrush = New-Object System.Drawing.Drawing2D.PathGradientBrush($dotHaloPath)
        $dotHaloBrush.CenterPoint = [System.Drawing.PointF]::new($rightX, $topY)
        $dotHaloBrush.CenterColor = [System.Drawing.Color]::FromArgb(145, 52, 211, 153)
        $dotHaloBrush.SurroundColors = @([System.Drawing.Color]::FromArgb(0, 52, 211, 153))
        $g.FillPath($dotHaloBrush, $dotHaloPath)

        $dotBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 52, 211, 153))
        $g.FillEllipse($dotBrush, ($rightX - $dotR), ($topY - $dotR), ($dotR * 2.0), ($dotR * 2.0))

        $dotSpecR = [float]($dotR * 0.42)
        $dotSpecBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(210, 220, 255, 240))
        $g.FillEllipse($dotSpecBrush, ($rightX - $dotSpecR * 1.1), ($topY - $dotSpecR * 1.1), ($dotSpecR * 1.4), ($dotSpecR * 1.4))

        $dotSpecBrush.Dispose()
        $dotBrush.Dispose()
        $dotHaloBrush.Dispose()
        $dotHaloPath.Dispose()
    }

    $diagPen.Dispose(); $diagBrush.Dispose()
    $pillarPen.Dispose(); $pillarBrush.Dispose()
    $diagGlowBrush.Dispose(); $diagGlowPath.Dispose()
    $rimPen.Dispose(); $rimBrush.Dispose()
    $glow2Brush.Dispose(); $glow2Path.Dispose()
    $glowBrush.Dispose(); $glowPath.Dispose()
    $bgBrush.Dispose(); $bgPath.Dispose()
    $g.Dispose()
    return $bmp
}

$sizes = @(256, 128, 64, 48, 32, 16)
$pngFrames = New-Object System.Collections.Generic.List[byte[]]

foreach ($sz in $sizes) {
    $bmp = Render-NexusBitmap -Size $sz
    if ($sz -eq 256 -and $PngPreviewPath) {
        $bmp.Save($PngPreviewPath, [System.Drawing.Imaging.ImageFormat]::Png)
    }
    $ms = New-Object System.IO.MemoryStream
    $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
    $pngFrames.Add($ms.ToArray())
    $ms.Dispose()
    $bmp.Dispose()
}

# Write standard multi-resolution PNG-compressed ICO container
$fs = New-Object System.IO.FileStream($OutPath, [System.IO.FileMode]::Create, [System.IO.FileAccess]::Write)
$bw = New-Object System.IO.BinaryWriter($fs)

$bw.Write([UInt16]0)
$bw.Write([UInt16]1)
$bw.Write([UInt16]$sizes.Count)

$offset = 6 + (16 * $sizes.Count)
for ($i = 0; $i -lt $sizes.Count; $i++) {
    $sz = $sizes[$i]
    $data = $pngFrames[$i]
    $dimByte = if ($sz -ge 256) { [byte]0 } else { [byte]$sz }
    $bw.Write($dimByte)
    $bw.Write($dimByte)
    $bw.Write([byte]0)
    $bw.Write([byte]0)
    $bw.Write([UInt16]1)
    $bw.Write([UInt16]32)
    $bw.Write([UInt32]$data.Length)
    $bw.Write([UInt32]$offset)
    $offset += $data.Length
}

foreach ($data in $pngFrames) {
    $bw.Write($data)
}

$bw.Flush()
$bw.Dispose()
$fs.Dispose()

Write-Host "Generated icon: $OutPath ($((Get-Item $OutPath).Length) bytes)"
