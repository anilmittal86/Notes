$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$buildDir = Join-Path $projectRoot 'build'
if (-not (Test-Path $buildDir)) {
  New-Item -ItemType Directory -Path $buildDir | Out-Null
}

$pngPath = Join-Path $buildDir 'icon.png'
$icoPath = Join-Path $buildDir 'app.ico'

Add-Type -AssemblyName System.Drawing

function New-RoundedRectPath([float]$x, [float]$y, [float]$w, [float]$h, [float]$r) {
  $path = New-Object System.Drawing.Drawing2D.GraphicsPath
  $d = $r * 2
  $path.AddArc($x, $y, $d, $d, 180, 90)
  $path.AddArc($x + $w - $d, $y, $d, $d, 270, 90)
  $path.AddArc($x + $w - $d, $y + $h - $d, $d, $d, 0, 90)
  $path.AddArc($x, $y + $h - $d, $d, $d, 90, 90)
  $path.CloseFigure()
  return $path
}

function Render-IconBitmap([int]$size) {
  $bmp = New-Object System.Drawing.Bitmap($size, $size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
  $g.Clear([System.Drawing.Color]::Transparent)

  $s = $size / 256.0

  $paperBg = [System.Drawing.ColorTranslator]::FromHtml('#FAF8F5')
  $paperBorder = [System.Drawing.ColorTranslator]::FromHtml('#DDD4C7')
  $inkColor = [System.Drawing.ColorTranslator]::FromHtml('#1C1917')
  $accentColor = [System.Drawing.ColorTranslator]::FromHtml('#9A4D2E')

  $cardPath = New-RoundedRectPath (8 * $s) (8 * $s) (240 * $s) (240 * $s) (52 * $s)
  $bgBrush = New-Object System.Drawing.SolidBrush($paperBg)
  $borderPen = New-Object System.Drawing.Pen($paperBorder, [Math]::Max(1.0, 9 * $s))
  $g.FillPath($bgBrush, $cardPath)
  $g.DrawPath($borderPen, $cardPath)
  $cardPath.Dispose()
  $bgBrush.Dispose()
  $borderPen.Dispose()

  $inkPen = New-Object System.Drawing.Pen($inkColor, [Math]::Max(1.2, 10 * $s))
  $inkPen.LineJoin = [System.Drawing.Drawing2D.LineJoin]::Round

  $leftPage = New-Object System.Drawing.Drawing2D.GraphicsPath
  $leftPage.AddArc((70 * $s), (60 * $s), (32 * $s), (32 * $s), 180, 90)
  $leftPage.AddLine((86 * $s), (60 * $s), (128 * $s), (60 * $s))
  $leftPage.AddLine((128 * $s), (60 * $s), (128 * $s), (188 * $s))
  $leftPage.AddLine((128 * $s), (188 * $s), (86 * $s), (188 * $s))
  $leftPage.AddArc((70 * $s), (156 * $s), (32 * $s), (32 * $s), 90, 90)
  $leftPage.CloseFigure()
  $g.DrawPath($inkPen, $leftPage)
  $leftPage.Dispose()

  $rightPage = New-Object System.Drawing.Drawing2D.GraphicsPath
  $rightPage.AddLine((128 * $s), (60 * $s), (170 * $s), (60 * $s))
  $rightPage.AddArc((154 * $s), (60 * $s), (32 * $s), (32 * $s), 270, 90)
  $rightPage.AddArc((154 * $s), (156 * $s), (32 * $s), (32 * $s), 0, 90)
  $rightPage.AddLine((170 * $s), (188 * $s), (128 * $s), (188 * $s))
  $rightPage.CloseFigure()
  $g.DrawPath($inkPen, $rightPage)
  $rightPage.Dispose()
  $inkPen.Dispose()

  $nibPoints = [System.Drawing.PointF[]]@(
    (New-Object System.Drawing.PointF((128 * $s), (92 * $s))),
    (New-Object System.Drawing.PointF((146 * $s), (136 * $s))),
    (New-Object System.Drawing.PointF((128 * $s), (164 * $s))),
    (New-Object System.Drawing.PointF((110 * $s), (136 * $s)))
  )
  $inkBrush = New-Object System.Drawing.SolidBrush($inkColor)
  $holeBrush = New-Object System.Drawing.SolidBrush($paperBg)
  $accentBrush = New-Object System.Drawing.SolidBrush($accentColor)

  $g.FillPolygon($inkBrush, $nibPoints)
  $g.FillEllipse($holeBrush, [float](120 * $s), [float](128 * $s), [float](16 * $s), [float](16 * $s))
  $g.FillEllipse($accentBrush, [float](119 * $s), [float](67 * $s), [float](18 * $s), [float](18 * $s))

  $inkBrush.Dispose()
  $holeBrush.Dispose()
  $accentBrush.Dispose()
  $g.Dispose()
  return $bmp
}

# Save 512x512 PNG for Electron/tray/about
$hiBmp = Render-IconBitmap 512
$hiBmp.Save($pngPath, [System.Drawing.Imaging.ImageFormat]::Png)
$hiBmp.Dispose()

# Build multi-resolution .ico (16, 32, 48, 64, 128, 256)
$sizes = @(16, 32, 48, 64, 128, 256)
$entries = @()
foreach ($sz in $sizes) {
  $b = Render-IconBitmap $sz
  $ms = New-Object System.IO.MemoryStream
  $b.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
  $b.Dispose()
  $bytes = $ms.ToArray()
  $ms.Dispose()
  $entries += [PSCustomObject]@{ Size = $sz; Bytes = $bytes }
}

$fs = [System.IO.File]::Create($icoPath)
$bw = New-Object System.IO.BinaryWriter($fs)
$bw.Write([uint16]0)                  # reserved
$bw.Write([uint16]1)                  # icon type
$bw.Write([uint16]$entries.Count)     # image count

$offset = 6 + (16 * $entries.Count)
foreach ($e in $entries) {
  $dimByte = if ($e.Size -ge 256) { [byte]0 } else { [byte]$e.Size }
  $bw.Write($dimByte)
  $bw.Write($dimByte)
  $bw.Write([byte]0)                  # color palette
  $bw.Write([byte]0)                  # reserved
  $bw.Write([uint16]1)                # planes
  $bw.Write([uint16]32)               # bpp
  $bw.Write([uint32]$e.Bytes.Length)  # size
  $bw.Write([uint32]$offset)          # offset
  $offset += $e.Bytes.Length
}
foreach ($e in $entries) {
  $bw.Write($e.Bytes)
}
$bw.Close()
$fs.Close()

Write-Host "Generated $pngPath and multi-resolution $icoPath"
