# Membuat ikon aplikasi (public/icons/*.png) dari gambar logo sumber.
# Dijalankan sekali saat logo berubah (Windows PowerShell):
#   powershell -ExecutionPolicy Bypass -File packages/web/scripts/make-icons.ps1
# Hasilnya ikut di-commit, jadi build tidak bergantung pada skrip ini.
#
# Empat ikon, karena tiap platform meminta bentuk berbeda:
#   icon-192, icon-512        sudut membulat, luar sudut transparan (Android, desktop)
#   icon-maskable-512         memenuhi kotak; Android memotongnya jadi lingkaran, jadi logo
#                             dikecilkan ke dalam lingkaran aman berdiameter 80%
#   apple-touch-icon (180)    memenuhi kotak tanpa sudut membulat; iOS membulatkannya sendiri
param(
  [string]$Source = (Join-Path $PSScriptRoot "..\assets\logo.jpeg"),
  [string]$OutDir = (Join-Path $PSScriptRoot "..\public\icons")
)
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Drawing

$src = [System.Drawing.Bitmap]::FromFile((Resolve-Path $Source))
$bg = $src.GetPixel(8, 8) # warna kertas di sudut gambar

# Kotak pembatas logo: piksel yang cukup berbeda dari warna kertas.
$minX = $src.Width; $minY = $src.Height; $maxX = 0; $maxY = 0
for ($y = 0; $y -lt $src.Height; $y += 4) {
  for ($x = 0; $x -lt $src.Width; $x += 4) {
    $p = $src.GetPixel($x, $y)
    if ([Math]::Abs($p.R - $bg.R) + [Math]::Abs($p.G - $bg.G) + [Math]::Abs($p.B - $bg.B) -gt 90) {
      if ($x -lt $minX) { $minX = $x }; if ($x -gt $maxX) { $maxX = $x }
      if ($y -lt $minY) { $minY = $y }; if ($y -gt $maxY) { $maxY = $y }
    }
  }
}
$boxW = $maxX - $minX; $boxH = $maxY - $minY
$cx = ($minX + $maxX) / 2; $cy = ($minY + $maxY) / 2
Write-Host "Latar: $($bg.R),$($bg.G),$($bg.B)  kotak logo: $minX,$minY - $maxX,$maxY"

function New-Icon([string]$File, [int]$Size, [double]$Fill, [double]$CornerRadius, [bool]$Circle) {
  # Fill: bagian ikon yang ditempati sisi terpanjang logo. Circle: ukur dengan diagonal (zona aman bulat).
  $extent = if ($Circle) { [Math]::Sqrt($boxW * $boxW + $boxH * $boxH) } else { [Math]::Max($boxW, $boxH) }
  $scale = $Fill * $Size / $extent
  $bmp = New-Object System.Drawing.Bitmap $Size, $Size, ([System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
  $g.Clear([System.Drawing.Color]::Transparent)

  $path = New-Object System.Drawing.Drawing2D.GraphicsPath
  if ($CornerRadius -gt 0) {
    $d = $CornerRadius * $Size * 2
    $path.AddArc(0, 0, $d, $d, 180, 90); $path.AddArc($Size - $d, 0, $d, $d, 270, 90)
    $path.AddArc($Size - $d, $Size - $d, $d, $d, 0, 90); $path.AddArc(0, $Size - $d, $d, $d, 90, 90)
    $path.CloseFigure()
  } else { $path.AddRectangle((New-Object System.Drawing.RectangleF 0, 0, $Size, $Size)) }
  $brush = New-Object System.Drawing.SolidBrush $bg
  $g.FillPath($brush, $path)
  $g.SetClip($path)

  # Gambar seluruh sumber, digeser agar tengah kotak logo jatuh di tengah ikon.
  $w = $src.Width * $scale; $h = $src.Height * $scale
  $dest = New-Object System.Drawing.RectangleF ($Size / 2 - $cx * $scale), ($Size / 2 - $cy * $scale), $w, $h
  $attr = New-Object System.Drawing.Imaging.ImageAttributes
  $attr.SetWrapMode([System.Drawing.Drawing2D.WrapMode]::TileFlipXY) # tepi tetap warna kertas, tanpa garis
  $g.DrawImage($src, [System.Drawing.Rectangle]::Round($dest), 0, 0, $src.Width, $src.Height, [System.Drawing.GraphicsUnit]::Pixel, $attr)
  $g.Dispose()
  $bmp.Save((Join-Path $OutDir $File), [System.Drawing.Imaging.ImageFormat]::Png)
  $bmp.Dispose()
}

New-Item -ItemType Directory -Force $OutDir | Out-Null
New-Icon "icon-192.png" 192 0.86 0.22 $false
New-Icon "icon-512.png" 512 0.86 0.22 $false
New-Icon "icon-maskable-512.png" 512 0.78 0 $true
New-Icon "apple-touch-icon.png" 180 0.86 0 $false
$src.Dispose()
Write-Host "Ikon ditulis ke $OutDir"
