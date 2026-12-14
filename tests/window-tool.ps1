# Ferramenta de teste para apps gerados: acha a janela "JsNativeWnd", envia cliques de mouse,
# opcionalmente salva uma captura (PNG) e imprime o título da janela. Depois fecha a janela.
#   -Clicks "x,y;x,y"  coordenadas na área cliente
#   -Png caminho.png   captura da janela (PrintWindow)
#   -Keys "65;37"      teclas virtuais (keydown + keyup), na ordem; antes dos cliques
#   -Moves "x,y;x,y"   movimentos do mouse (WM_MOUSEMOVE) na area cliente, antes dos cliques
#   -Pixels "x,y;x,y"  imprime a cor (RRGGBB) de pontos da área cliente, uma por linha, após o título
#   -Script "click:x,y;text:abc;key:8;wait:200"  ações em ordem (depois de -Keys e -Clicks): clique, texto (WM_CHAR por caractere),
#                      tecla virtual (keydown + keyup) e espera em ms
param([string]$Clicks = "", [string]$Png = "", [string]$Pixels = "", [int]$SettleMs = 400, [string]$Keys = "", [string]$Moves = "", [string]$Script = "")

Add-Type -AssemblyName System.Drawing
Add-Type -TypeDefinition @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class W {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr FindWindowW(string c, string t);
  [DllImport("user32.dll")] public static extern IntPtr SendMessageW(IntPtr h, uint m, IntPtr w, IntPtr l);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowTextW(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr h, out RECT r);
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
  [DllImport("user32.dll")] public static extern bool ClientToScreen(IntPtr h, ref POINT p);
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr hdc, uint flags);
  public static string Title(IntPtr h) { var sb = new StringBuilder(256); GetWindowTextW(h, sb, 256); return sb.ToString(); }
}
"@

$win = [IntPtr]::Zero
for ($i = 0; $i -lt 100 -and $win -eq [IntPtr]::Zero; $i++) {
  $win = [W]::FindWindowW("JsNativeWnd", [NullString]::Value)
  if ($win -eq [IntPtr]::Zero) { Start-Sleep -Milliseconds 100 }
}
if ($win -eq [IntPtr]::Zero) { Write-Error "janela nao encontrada"; exit 1 }
Start-Sleep -Milliseconds $SettleMs

foreach ($m in ($Moves -split ";" | Where-Object { $_ })) {
  $xy = $m -split ","
  $lp = [IntPtr](([int]$xy[1] -shl 16) -bor [int]$xy[0])
  [void][W]::SendMessageW($win, 0x0200, [IntPtr]::Zero, $lp)   # WM_MOUSEMOVE
}
foreach ($k in ($Keys -split ";" | Where-Object { $_ })) {
  [void][W]::SendMessageW($win, 0x0100, [IntPtr][int]$k, [IntPtr]1)             # WM_KEYDOWN
  [void][W]::SendMessageW($win, 0x0101, [IntPtr][int]$k, [IntPtr]0xC0000001)   # WM_KEYUP
}
foreach ($c in ($Clicks -split ";" | Where-Object { $_ })) {
  $xy = $c -split ","
  $lp = [IntPtr](([int]$xy[1] -shl 16) -bor [int]$xy[0])
  [void][W]::SendMessageW($win, 0x0201, [IntPtr]1, $lp)        # WM_LBUTTONDOWN
  [void][W]::SendMessageW($win, 0x0202, [IntPtr]::Zero, $lp)   # WM_LBUTTONUP
}
foreach ($a in ($Script -split ";" | Where-Object { $_ })) {
  $kind, $arg = $a -split ":", 2
  if ($kind -eq "click") {
    $xy = $arg -split ","
    $lp = [IntPtr](([int]$xy[1] -shl 16) -bor [int]$xy[0])
    [void][W]::SendMessageW($win, 0x0201, [IntPtr]1, $lp)
    [void][W]::SendMessageW($win, 0x0202, [IntPtr]::Zero, $lp)
  } elseif ($kind -eq "text") {
    foreach ($ch in $arg.ToCharArray()) { [void][W]::SendMessageW($win, 0x0102, [IntPtr][int]$ch, [IntPtr]1) }   # WM_CHAR
  } elseif ($kind -eq "key") {
    [void][W]::SendMessageW($win, 0x0100, [IntPtr][int]$arg, [IntPtr]1)
    [void][W]::SendMessageW($win, 0x0101, [IntPtr][int]$arg, [IntPtr]0xC0000001)
  } elseif ($kind -eq "wait") {
    Start-Sleep -Milliseconds ([int]$arg)
  }
}
Start-Sleep -Milliseconds $SettleMs

$title = [W]::Title($win)
$pixelOut = @()
if ($Png -or $Pixels) {
  $r = New-Object W+RECT
  [void][W]::GetWindowRect($win, [ref]$r)
  $w = $r.Right - $r.Left; $h = $r.Bottom - $r.Top
  $bmp = New-Object System.Drawing.Bitmap $w, $h
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $hdc = $g.GetHdc()
  [void][W]::PrintWindow($win, $hdc, 2)   # PW_RENDERFULLCONTENT
  $g.ReleaseHdc($hdc); $g.Dispose()
  if ($Png) { $bmp.Save($Png, [System.Drawing.Imaging.ImageFormat]::Png) }
  $origin = New-Object W+POINT
  [void][W]::ClientToScreen($win, [ref]$origin)
  $ox = $origin.X - $r.Left; $oy = $origin.Y - $r.Top
  foreach ($p in ($Pixels -split ";" | Where-Object { $_ })) {
    $xy = $p -split ","
    $c = $bmp.GetPixel($ox + [int]$xy[0], $oy + [int]$xy[1])
    $pixelOut += ("{0:X2}{1:X2}{2:X2}" -f $c.R, $c.G, $c.B)
  }
  $bmp.Dispose()
}

[void][W]::SendMessageW($win, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero)   # WM_CLOSE
Write-Output $title
$pixelOut | ForEach-Object { Write-Output $_ }
